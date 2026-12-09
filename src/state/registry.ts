// Current tool definitions from every connected upstream.
import { buildCatalog, type Catalog, type ToolDefinition } from '../core/catalog.js';
import type { Logger } from '../obs/logger.js';
import type { Upstream } from '../pipeline/ports.js';

export class Registry {
  private readonly upstreams = new Map<string, Upstream>();
  private readonly tools = new Map<string, readonly ToolDefinition[]>();
  /** Chains refreshes per upstream so an older list can never overwrite a newer one. */
  private readonly pending = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private current: Catalog = buildCatalog([]);

  constructor(
    /** Upstream ids in config order, which fixes the order of the tool list. */
    private readonly order: readonly string[],
    private readonly log: Logger,
  ) {}

  get catalog(): Catalog {
    return this.current;
  }

  upstream(id: string): Upstream | undefined {
    return this.upstreams.get(id);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async add(upstream: Upstream): Promise<void> {
    this.upstreams.set(upstream.id, upstream);
    upstream.onToolsChanged(() => void this.refresh(upstream));
    upstream.onClose(() => {
      this.log.error('upstream disconnected', { upstream: upstream.id });
      this.upstreams.delete(upstream.id);
      this.tools.delete(upstream.id);
      this.rebuild();
    });
    await this.refresh(upstream);
  }

  private refresh(upstream: Upstream): Promise<void> {
    const next = (this.pending.get(upstream.id) ?? Promise.resolve()).then(async () => {
      try {
        const tools = await upstream.listTools();
        if (this.upstreams.get(upstream.id) !== upstream) return;
        this.tools.set(upstream.id, tools);
      } catch (error) {
        // Fail closed: definitions we cannot confirm are not offered.
        this.log.error('could not list tools', { upstream: upstream.id, error: String(error) });
        this.tools.delete(upstream.id);
      }
      this.rebuild();
    });
    this.pending.set(upstream.id, next);
    return next;
  }

  private rebuild(): void {
    const before = JSON.stringify([...this.current.entries]);
    this.current = buildCatalog(
      this.order.flatMap((id) => {
        const tools = this.tools.get(id);
        return tools ? [[id, tools] as const] : [];
      }),
    );
    if (JSON.stringify([...this.current.entries]) === before) return;
    for (const warning of this.current.warnings) this.log.warn(warning);
    for (const listener of this.listeners) listener();
  }
}
