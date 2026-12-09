import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src', import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
const read = (f: string) => readFileSync(path.join(src, f), 'utf8');

describe('source rules', () => {
  it('never writes to stdout, which the MCP protocol owns', () => {
    const offenders = files.filter((f) => /console\.(log|info|debug)|process\.stdout/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it('keeps core free of imports from the edges', () => {
    const offenders = files
      .filter((f) => f.startsWith(`core${path.sep}`))
      .flatMap((f) =>
        [...read(f).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)]
          .map((m) => m[1]!)
          .filter((spec) => {
            if (spec.startsWith('.')) {
              return !path.resolve(src, path.dirname(f), spec).startsWith(path.join(src, 'core') + path.sep);
            }
            return spec.startsWith('@modelcontextprotocol/') || /^node:(fs|child_process|net|http)/.test(spec);
          })
          .map((spec) => `${f} imports ${spec}`),
      );
    expect(offenders).toEqual([]);
  });
});
