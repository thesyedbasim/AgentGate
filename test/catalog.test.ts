import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/core/catalog.js';

describe('buildCatalog', () => {
  it('keeps same-named tools from different upstreams apart', () => {
    const { entries } = buildCatalog([
      ['a', [{ name: 'read' }]],
      ['b', [{ name: 'read' }]],
    ]);
    expect([...entries.keys()]).toEqual(['a__read', 'b__read']);
    expect(entries.get('b__read')).toMatchObject({ upstreamId: 'b', toolName: 'read' });
  });

  it('hides a name an upstream lists twice', () => {
    const { entries, warnings } = buildCatalog([['a', [{ name: 'x' }, { name: 'x' }, { name: 'y' }]]]);
    expect([...entries.keys()]).toEqual(['a__y']);
    expect(warnings).toHaveLength(1);
  });

  it('warns about names some hosts would reject', () => {
    const { warnings } = buildCatalog([['a', [{ name: 'x'.repeat(70) }]]]);
    expect(warnings[0]).toContain('over 64');
  });
});
