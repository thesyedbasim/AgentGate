import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { rawClient } from '../testkit/fake-host/raw.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fake = (name: string) => path.join(root, 'testkit/fake-upstreams', `${name}.ts`);
const tsx = import.meta.resolve('tsx');
const gatewayArgs = (config: string) => [
  '--import',
  tsx,
  path.join(root, 'src/cli/main.ts'),
  'start',
  '--config',
  config,
];

let dir: string;
let fakeLog: string;

const upstream = (id: string, script: string, env: string[] = []) => ({
  id,
  transport: 'stdio',
  command: process.execPath,
  args: ['--import', tsx, fake(script)],
  env,
  trust: 'untrusted',
});

async function writeConfig(name: string, upstreams: object[]): Promise<string> {
  const config = await mkdtemp(path.join(dir, `${name}-`));
  // JSON is valid YAML.
  await writeFile(path.join(config, 'gateway.yaml'), JSON.stringify({ version: 1 }));
  await writeFile(path.join(config, 'upstreams.yaml'), JSON.stringify({ version: 1, upstreams }));
  await writeFile(path.join(config, 'policy.yaml'), JSON.stringify({ version: 1 }));
  return config;
}

let config: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'agentgate-proxy-'));
  fakeLog = path.join(dir, 'fake.log');
  config = await writeConfig('main', [upstream('raw', 'raw', ['FAKE_LOG']), upstream('tickets', 'tickets')]);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const open: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function start(args: string[], env: Record<string, string> = {}) {
  const client = rawClient(args, env, dir);
  open.push(client);
  await client.initialize();
  return client;
}
const direct = (script = 'raw') => start(['--import', tsx, fake(script)]);
const gateway = (configDir = config, env: Record<string, string> = {}) =>
  start(gatewayArgs(configDir), { FAKE_LOG: fakeLog, ...env });

type Tool = { name: string };
async function allTools(client: Awaited<ReturnType<typeof direct>>): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: unknown;
  do {
    const { result } = await client.request('tools/list', cursor ? { cursor } : {});
    tools.push(...(result!['tools'] as Tool[]));
    cursor = result!['nextCursor'];
  } while (cursor);
  return tools;
}

describe('pass-through proxy', () => {
  it('lists every upstream tool, namespaced and otherwise unchanged', async () => {
    const [raw, tickets, proxied] = await Promise.all([direct(), direct('tickets'), gateway()]);
    const prefix = (id: string, tools: Tool[]) => tools.map((t) => ({ ...t, name: `${id}__${t.name}` }));
    expect(await allTools(proxied)).toEqual([
      ...prefix('raw', await allTools(raw)),
      ...prefix('tickets', await allTools(tickets)),
    ]);
  });

  it.each([
    ['echo', { text: 'hi', nested: { list: [1, null] } }],
    ['rich', {}],
    ['fail', {}],
    ['boom', {}],
  ])('returns the same response as a direct call: %s', async (name, args) => {
    const [raw, proxied] = await Promise.all([direct(), gateway()]);
    const expected = await raw.request('tools/call', { name, arguments: args });
    const actual = await proxied.request('tools/call', { name: `raw__${name}`, arguments: args });
    expect(actual.result).toEqual(expected.result);
    expect(actual.error).toEqual(expected.error);
  });

  // Known difference from direct use: the SDK removes non-standard keys inside a content block.
  it('drops non-standard fields inside content blocks', async () => {
    const proxied = await gateway();
    const response = await proxied.request('tools/call', { name: 'raw__extra' });
    expect(response.result).toEqual({ content: [{ type: 'text', text: 'one' }] });
  });

  it('gives up on a call that passes its deadline', async () => {
    const hasty = await writeConfig('hasty', [{ ...upstream('raw', 'raw'), callDeadlineMs: 200 }]);
    const proxied = await gateway(hasty);
    const response = await proxied.request('tools/call', { name: 'raw__slow' });
    expect(response.error).toMatchObject({ code: -32603 });
  });

  it('works with a server built on the SDK', async () => {
    const [tickets, proxied] = await Promise.all([direct('tickets'), gateway()]);
    for (const id of [7, 99]) {
      const expected = await tickets.request('tools/call', { name: 'read_ticket', arguments: { id } });
      const actual = await proxied.request('tools/call', { name: 'tickets__read_ticket', arguments: { id } });
      expect(actual.result).toEqual(expected.result);
    }
  });

  it('rejects names that are not in the list', async () => {
    const proxied = await gateway();
    for (const name of ['echo', 'raw__nope', 'nope__echo']) {
      const response = await proxied.request('tools/call', { name, arguments: {} });
      expect(response.error).toMatchObject({ code: -32602 });
    }
  });

  it('relays progress under the host’s own token', async () => {
    const proxied = await gateway();
    const response = await proxied.request('tools/call', {
      name: 'raw__progress',
      _meta: { progressToken: 'host-token' },
    });
    expect(response.result).toBeDefined();
    const note = proxied.received.find((m) => m.method === 'notifications/progress');
    expect(note?.params).toEqual({ progressToken: 'host-token', progress: 1, total: 2 });
  });

  it('passes a cancellation on to the upstream', async () => {
    await rm(fakeLog, { force: true });
    const proxied = await gateway();
    await allTools(proxied);
    const call = proxied.start('tools/call', { name: 'raw__slow' });
    call.response.catch(() => {}); // a cancelled request gets no reply
    const seen = async (method: string) => {
      await expect
        .poll(async () => (await readFile(fakeLog, 'utf8')).includes(method), { timeout: 4000 })
        .toBe(true);
    };
    await seen('"name":"slow"');
    proxied.notify('notifications/cancelled', { requestId: call.id });
    await seen('notifications/cancelled');
  });

  it('forwards list changes and shows the new tool', async () => {
    const proxied = await gateway();
    await allTools(proxied);
    await proxied.request('tools/call', { name: 'raw__add_tool' });
    await proxied.waitFor((m) => m.method === 'notifications/tools/list_changed' && m.id === undefined);
    await expect.poll(async () => (await allTools(proxied)).map((t) => t.name)).toContain('raw__newcomer');
  });

  it('gives upstreams only the environment they were allowed', async () => {
    const proxied = await gateway(config, { SECRET_TOKEN: 'do-not-pass' });
    const response = await proxied.request('tools/call', { name: 'raw__env' });
    const [content] = response.result!['content'] as { text: string }[];
    const names = content!.text.split(',');
    expect(names).toContain('FAKE_LOG');
    expect(names).not.toContain('SECRET_TOKEN');
  });

  it('drops a dead upstream’s tools and keeps serving the rest', async () => {
    const proxied = await gateway();
    await allTools(proxied);
    const response = await proxied.request('tools/call', { name: 'raw__die' });
    expect(response.error).toBeDefined();
    await expect.poll(async () => (await allTools(proxied)).map((t) => t.name)).toEqual(['tickets__read_ticket']);
  });

  it('starts even if one upstream cannot', async () => {
    const broken = await writeConfig('broken', [
      { ...upstream('gone', 'raw'), command: '/no/such/program' },
      upstream('tickets', 'tickets'),
    ]);
    const proxied = await gateway(broken);
    expect((await allTools(proxied)).map((t) => t.name)).toEqual(['tickets__read_ticket']);
    expect(proxied.stderr()).toContain('upstream failed to start');
  });

  it('writes only protocol messages to stdout and exits when the host leaves', async () => {
    const proxied = await gateway();
    await allTools(proxied);
    expect(await proxied.close()).toBe(0);
    expect(proxied.garbage).toEqual([]);
    // Upstreams connecting at startup must not look like a change.
    expect(proxied.received.filter((m) => m.method === 'notifications/tools/list_changed')).toEqual([]);
    expect(proxied.stderr()).toContain('PASS-THROUGH ONLY');
  });

  it.each(['legacy', 'auto'] as const)('serves the official SDK client (%s negotiation)', async (mode) => {
    let changes = 0;
    const client = new Client(
      { name: 'sdk-host', version: '1' },
      {
        versionNegotiation: { mode },
        listChanged: { tools: { onChanged: () => void changes++ } },
      },
    );
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: gatewayArgs(config),
        env: { FAKE_LOG: fakeLog },
        stderr: 'ignore',
      }),
    );
    open.push(client);
    expect(client.getNegotiatedProtocolVersion() === '2026-07-28').toBe(mode === 'auto');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('tickets__read_ticket');
    const result = await client.callTool({ name: 'raw__echo', arguments: { text: mode } });
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify({ text: mode }) }]);
    await client.callTool({ name: 'raw__add_tool' });
    await expect.poll(() => changes, { timeout: 4000 }).toBeGreaterThan(0);
  });
});
