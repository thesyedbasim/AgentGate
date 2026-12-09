// Client side of the gateway: starts one upstream server and talks MCP to it.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { z } from 'zod';
import type { UpstreamConfig } from '../../config/schema.js';
import type { ToolDefinition } from '../../core/catalog.js';
import type { CallOptions, Payload, Upstream } from '../../pipeline/ports.js';

// Deliberately loose, so fields the SDK does not know about survive the trip.
const toolPage = z.looseObject({
  tools: z.array(z.looseObject({ name: z.string() })),
  nextCursor: z.string().optional(),
});
const anyResult = z.looseObject({});

const MAX_PAGES = 100;

/** Only the variables named in the config; the SDK adds a few basics such as PATH and HOME. */
function allowedEnv(names: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
}

export async function connectStdioUpstream(config: Readonly<UpstreamConfig>): Promise<Upstream> {
  // No client capabilities are declared, so upstreams cannot ask the host to sample or prompt.
  const client = new Client({ name: 'agentgate', version: '0.0.0' });
  const changed = new Set<() => void>();
  const closed = new Set<() => void>();
  let closing = false;

  client.setNotificationHandler('notifications/tools/list_changed', () => {
    for (const listener of changed) listener();
  });
  client.onclose = () => {
    if (!closing) for (const listener of closed) listener();
  };

  const transport = new StdioClientTransport({
    command: config.command,
    args: [...config.args],
    cwd: config.cwd,
    env: allowedEnv(config.env),
  });
  try {
    await client.connect(transport, { timeout: config.startupTimeoutMs });
  } catch (error) {
    closing = true;
    await client.close();
    throw error;
  }

  return {
    id: config.id,

    async listTools(): Promise<ToolDefinition[]> {
      const tools: ToolDefinition[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const result = await client.request(
          { method: 'tools/list', params: cursor === undefined ? {} : { cursor } },
          toolPage,
          { timeout: config.startupTimeoutMs },
        );
        tools.push(...result.tools);
        cursor = result.nextCursor;
        if (cursor === undefined) return tools;
      }
      throw new Error(`tool list did not end after ${MAX_PAGES} pages`);
    },

    callTool(params: Payload & { name: string }, options: CallOptions): Promise<Payload> {
      const { onProgress } = options;
      return client.request({ method: 'tools/call', params }, anyResult, {
        signal: options.signal,
        timeout: config.callDeadlineMs,
        ...(onProgress && { onprogress: (progress) => onProgress({ ...progress }) }),
      });
    },

    onToolsChanged: (listener) => void changed.add(listener),
    onClose: (listener) => void closed.add(listener),

    async close() {
      closing = true;
      await client.close();
    },
  };
}
