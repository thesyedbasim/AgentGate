import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config/load.js';

const valid = {
  'gateway.yaml': 'version: 1\n',
  'upstreams.yaml':
    'version: 1\nupstreams:\n  - id: tickets\n    transport: stdio\n    command: node\n    trust: untrusted\n',
  'policy.yaml': 'version: 1\n',
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function configDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'agentgate-'));
  dirs.push(dir);
  await Promise.all(Object.entries(files).map(([f, text]) => writeFile(path.join(dir, f), text)));
  return dir;
}

async function problems(files: Record<string, string>): Promise<string> {
  const error: unknown = await loadConfig(await configDir(files)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConfigError);
  return (error as ConfigError).message;
}

describe('loadConfig', () => {
  it('loads the shipped example', async () => {
    const config = await loadConfig(fileURLToPath(new URL('../config.example', import.meta.url)));
    expect(config.upstreams.map((u) => u.id)).toEqual(['tickets', 'email']);
  });

  it('applies defaults and returns an immutable snapshot', async () => {
    const config = await loadConfig(await configDir(valid));
    expect(config.gateway.logging.level).toBe('info');
    expect(config.policy.rules).toEqual([]);
    expect(Object.isFrozen(config.upstreams[0])).toBe(true);
  });

  it('names the file, line and field of a bad value', async () => {
    const message = await problems({
      ...valid,
      'upstreams.yaml': valid['upstreams.yaml'].replace('untrusted', 'maybe'),
    });
    expect(message).toMatch(/upstreams\.yaml:6 upstreams\[0\]\.trust: /);
  });

  it('rejects misspelled keys', async () => {
    const message = await problems({ ...valid, 'gateway.yaml': 'version: 1\nloging: {}\n' });
    expect(message).toContain('loging');
  });

  it('reports problems from several files at once', async () => {
    const message = await problems({ 'gateway.yaml': 'version: 2\n', 'policy.yaml': 'version: [\n' });
    expect(message).toContain('gateway.yaml:1 version');
    expect(message).toContain('upstreams.yaml: not found');
    expect(message).toMatch(/policy\.yaml:\d+/);
  });

  it('rejects duplicate upstream ids and rules for unknown upstreams', async () => {
    const entry = '  - id: tickets\n    transport: stdio\n    command: node\n    trust: trusted\n';
    const message = await problems({
      ...valid,
      'upstreams.yaml': `version: 1\nupstreams:\n${entry}${entry}`,
      'policy.yaml':
        'version: 1\nrules:\n  - id: r\n    match: { upstream: nope, tool: x }\n    verdict: allow\n    reason: why\n',
    });
    expect(message).toContain('duplicate upstream id "tickets"');
    expect(message).toContain('no upstream called "nope"');
  });

  it('rejects ids that would make tool namespacing ambiguous', async () => {
    const message = await problems({
      ...valid,
      'upstreams.yaml': valid['upstreams.yaml'].replace('id: tickets', 'id: my__tickets'),
    });
    expect(message).toContain('upstreams[0].id');
  });
});
