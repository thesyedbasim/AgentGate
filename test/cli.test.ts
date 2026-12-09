import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli/main.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
  });

describe('cli', () => {
  it('check passes on the example config and keeps stdout clean', () => {
    const result = run('check', '--config', 'config.example');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('upstream configured');
  });

  it('prints a readable error, without a stack trace, for a missing config', () => {
    const result = run('check', '--config', 'does-not-exist');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('gateway.yaml: not found');
    expect(result.stderr).not.toContain('    at ');
  });

  it('start refuses to pretend it is protecting anything yet', () => {
    const result = run('start', '--config', 'config.example');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Nothing is being protected');
  });
});
