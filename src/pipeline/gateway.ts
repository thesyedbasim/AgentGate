// Wires config, upstreams, pipeline and host connection into a running gateway.
import { serveHost } from '../adapters/host/stdio.js';
import { connectStdioUpstream } from '../adapters/upstream/stdio.js';
import type { ConfigSnapshot } from '../config/load.js';
import type { Logger } from '../obs/logger.js';
import { Registry } from '../state/registry.js';
import { Pipeline } from './pipeline.js';
import type { Upstream } from './ports.js';

export function startGateway(config: ConfigSnapshot, log: Logger): { close(): Promise<void> } {
  const registry = new Registry(
    config.upstreams.map((u) => u.id),
    log,
  );
  const connected: Upstream[] = [];
  let closed = false;

  // One server failing to start must not take the others down; its tools are simply absent.
  const ready = Promise.all(
    config.upstreams.map(async (upstreamConfig) => {
      try {
        const upstream = await connectStdioUpstream(upstreamConfig);
        if (closed) return await upstream.close();
        connected.push(upstream);
        await registry.add(upstream);
      } catch (error) {
        log.error('upstream failed to start', { upstream: upstreamConfig.id, error: String(error) });
      }
    }),
  );

  const host = serveHost(new Pipeline(registry, ready), log);

  return {
    async close() {
      closed = true;
      await host.close();
      await Promise.all(connected.map((u) => u.close()));
    },
  };
}
