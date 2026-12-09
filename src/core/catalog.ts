// Builds the single namespaced tool list shown to the host (FR-4). Pure.

/** A tool definition exactly as the upstream sent it. Only `name` is interpreted here. */
export type ToolDefinition = Readonly<Record<string, unknown>> & { readonly name: string };

export interface CatalogEntry {
  readonly upstreamId: string;
  /** The name the upstream knows the tool by. */
  readonly toolName: string;
  /** The upstream definition with only `name` replaced by the namespaced one. */
  readonly definition: ToolDefinition;
}

export interface Catalog {
  readonly entries: ReadonlyMap<string, CatalogEntry>;
  readonly warnings: readonly string[];
}

// Upstream ids cannot contain "_", so "<id>__<tool>" can only be read one way.
export const namespaced = (upstreamId: string, toolName: string): string =>
  `${upstreamId}__${toolName}`;

// The strictest tool-name rule we know of among model APIs. Longer or odd names are still listed.
const portableName = /^[A-Za-z0-9_-]{1,64}$/;

export function buildCatalog(
  tools: Iterable<readonly [upstreamId: string, tools: readonly ToolDefinition[]]>,
): Catalog {
  const entries = new Map<string, CatalogEntry>();
  const warnings: string[] = [];
  for (const [upstreamId, definitions] of tools) {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const { name } of definitions) (seen.has(name) ? repeated : seen).add(name);
    // Two definitions under one name: we cannot know which would run, so expose neither.
    for (const name of repeated) {
      warnings.push(`${upstreamId} lists "${name}" more than once; it is hidden`);
    }
    for (const definition of definitions) {
      if (repeated.has(definition.name)) continue;
      const name = namespaced(upstreamId, definition.name);
      if (!portableName.test(name)) {
        warnings.push(`"${name}" may be rejected by some hosts (over 64 characters or unusual symbols)`);
      }
      entries.set(name, {
        upstreamId,
        toolName: definition.name,
        definition: { ...definition, name },
      });
    }
  }
  return { entries, warnings };
}
