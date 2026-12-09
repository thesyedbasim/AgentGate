// The path every request takes. In M1 it only routes; policy, pins and audit go here next.
import type { ToolDefinition } from '../core/catalog.js';
import type { Registry } from '../state/registry.js';
import type { CallOptions, Payload } from './ports.js';

export class UnknownToolError extends Error {
  constructor(name: string) {
    super(`Tool ${name} not found`);
    this.name = 'UnknownToolError';
  }
}

export class Pipeline {
  private started = false;

  constructor(
    private readonly registry: Registry,
    /** Settles once every upstream has connected or failed. */
    private readonly ready: Promise<unknown>,
  ) {
    void ready.then(() => (this.started = true));
  }

  async listTools(): Promise<ToolDefinition[]> {
    await this.ready;
    return [...this.registry.catalog.entries.values()].map((entry) => entry.definition);
  }

  async callTool(params: Payload & { name: string }, options: CallOptions): Promise<Payload> {
    await this.ready;
    const entry = this.registry.catalog.entries.get(params.name);
    const upstream = entry && this.registry.upstream(entry.upstreamId);
    if (!entry || !upstream) throw new UnknownToolError(params.name);
    return upstream.callTool({ ...params, name: entry.toolName }, options);
  }

  onToolsChanged(listener: () => void): () => void {
    // Upstreams joining at startup are not a change: the first list already waits for them.
    return this.registry.onChange(() => {
      if (this.started) listener();
    });
  }
}
