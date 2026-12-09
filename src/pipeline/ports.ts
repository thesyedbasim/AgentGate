// What the pipeline needs from an upstream server. Adapters implement it.
import type { ToolDefinition } from '../core/catalog.js';

export type Payload = Record<string, unknown>;

export interface CallOptions {
  signal: AbortSignal;
  onProgress?: (progress: Payload) => void;
}

export interface Upstream {
  readonly id: string;
  listTools(): Promise<ToolDefinition[]>;
  /** `params.name` is the upstream's own tool name. Returns the result untouched. */
  callTool(params: Payload & { name: string }, options: CallOptions): Promise<Payload>;
  onToolsChanged(listener: () => void): void;
  onClose(listener: () => void): void;
  close(): Promise<void>;
}
