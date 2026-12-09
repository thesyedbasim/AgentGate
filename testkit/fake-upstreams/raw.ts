// Hand-written JSON-RPC server, so tests control every byte: unknown fields, paging, errors,
// progress, cancellation and list changes. FAKE_LOG, if set, records what it receives.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;

const send = (message: Json) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const record = (entry: Json) => {
  const file = process.env['FAKE_LOG'];
  if (file) appendFileSync(file, `${JSON.stringify(entry)}\n`);
};

const tool = (name: string, extra: Json = {}) => ({
  name,
  inputSchema: { type: 'object' },
  ...extra,
});

const pages = [
  [
    tool('echo', {
      title: 'Echo',
      description: 'Returns its arguments. Unicode: café ✓ ​',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', 'x-custom': true } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      'x-vendor': { kept: true },
    }),
    tool('rich', { outputSchema: { type: 'object', properties: { n: { type: 'number' } } } }),
  ],
  [tool('fail'), tool('boom'), tool('slow'), tool('progress'), tool('add_tool'), tool('env'), tool('die'), tool('extra')],
];
let added = false;

const text = (value: string) => ({ content: [{ type: 'text', text: value }] });

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line) as { id?: number | string; method: string; params?: Json };
  const { id, method, params = {} } = message;
  record({ method, params });
  const reply = (result: Json) => send({ id, result });

  if (method === 'initialize') {
    reply({
      protocolVersion: params['protocolVersion'],
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'raw', version: '1' },
    });
  } else if (method === 'tools/list') {
    if (params['cursor'] === 'p2') {
      reply({ tools: added ? [...pages[1]!, tool('newcomer')] : pages[1] });
    } else {
      reply({ tools: pages[0], nextCursor: 'p2' });
    }
  } else if (method === 'tools/call') {
    const name = params['name'];
    if (name === 'echo') {
      reply(text(JSON.stringify(params['arguments'] ?? null)));
    } else if (name === 'rich') {
      reply({
        content: [
          { type: 'text', text: 'one', annotations: { priority: 1 } },
          { type: 'image', data: 'aGk=', mimeType: 'image/png' },
          { type: 'resource_link', uri: 'file:///tmp/a', name: 'a' },
        ],
        structuredContent: { n: 1, nested: { deep: [null, 'x'] } },
        _meta: { 'example.com/trace': 'abc' },
        'x-vendor': 'kept',
      });
    } else if (name === 'extra') {
      reply({ content: [{ type: 'text', text: 'one', 'x-extra': 1 }] });
    } else if (name === 'fail') {
      reply({ ...text('it failed'), isError: true });
    } else if (name === 'boom') {
      send({ id, error: { code: -32050, message: 'kaboom', data: { why: 'test' } } });
    } else if (name === 'progress') {
      const token = (params['_meta'] as Json | undefined)?.['progressToken'];
      send({ method: 'notifications/progress', params: { progressToken: token, progress: 1, total: 2 } });
      setTimeout(() => reply(text('done')), 20);
    } else if (name === 'add_tool') {
      added = true;
      send({ method: 'notifications/tools/list_changed' });
      reply(text('added'));
    } else if (name === 'env') {
      reply(text(Object.keys(process.env).sort().join(',')));
    } else if (name === 'die') {
      process.exit(1);
    } else if (name !== 'slow') {
      send({ id, error: { code: -32602, message: `Tool ${String(name)} not found` } });
    }
  } else if (id !== undefined) {
    send({ id, error: { code: -32601, message: 'Method not found' } });
  }
});
