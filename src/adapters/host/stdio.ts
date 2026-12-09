// Server side of the gateway: looks like a single MCP server to the host app.
import { ProtocolError, ProtocolErrorCode, Server } from '@modelcontextprotocol/server';
import { serveStdio, type StdioServerHandle } from '@modelcontextprotocol/server/stdio';
import type { Logger } from '../../obs/logger.js';
import { UnknownToolError, type Pipeline } from '../../pipeline/pipeline.js';

/** Protocol bookkeeping that belongs to one connection and must not be relayed to another. */
function forwardedMeta(meta: Record<string, unknown> | undefined) {
  const kept = Object.entries(meta ?? {}).filter(
    ([key]) => key !== 'progressToken' && !key.startsWith('io.modelcontextprotocol/'),
  );
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

function toWireError(error: unknown): unknown {
  if (error instanceof ProtocolError) return error; // the upstream's own error, passed on
  if (error instanceof UnknownToolError) {
    return new ProtocolError(ProtocolErrorCode.InvalidParams, error.message);
  }
  return new ProtocolError(ProtocolErrorCode.InternalError, 'AgentGate could not complete the call');
}

export function serveHost(pipeline: Pipeline, log: Logger): StdioServerHandle {
  return serveStdio(
    () => {
      const server = new Server(
        { name: 'agentgate', version: '0.0.0' },
        { capabilities: { tools: { listChanged: true } } },
      );

      // Logged at the first list because 2026-07-28 connections have no "initialized" step.
      let announced = false;
      server.setRequestHandler('tools/list', async () => {
        if (!announced) {
          announced = true;
          log.info('host listing tools', {
            client: server.getClientVersion(),
            protocol: server.getNegotiatedProtocolVersion(),
          });
        }
        return { tools: (await pipeline.listTools()) as never };
      });

      server.setRequestHandler('tools/call', async (request, ctx) => {
        const { name, arguments: args, _meta } = request.params;
        const meta = forwardedMeta(_meta);
        const progressToken = _meta?.progressToken;
        try {
          const result = await pipeline.callTool(
            { name, ...(args && { arguments: args }), ...(meta && { _meta: meta }) },
            {
              signal: ctx.mcpReq.signal,
              ...(progressToken !== undefined && {
                onProgress: (progress) =>
                  void ctx.mcpReq.notify({
                    method: 'notifications/progress',
                    params: { ...progress, progressToken } as never,
                  }),
              }),
            },
          );
          return result as never;
        } catch (error) {
          log.warn('tool call failed', { tool: name, error: String(error) });
          throw toWireError(error);
        }
      });

      const unsubscribe = pipeline.onToolsChanged(() => {
        server.sendToolListChanged().catch((error: unknown) => {
          log.debug('could not notify host of tool change', { error: String(error) });
        });
      });
      server.onclose = () => void unsubscribe();
      return server;
    },
    { onerror: (error) => log.warn('host connection error', { error: error.message }) },
  );
}
