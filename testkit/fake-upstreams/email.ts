// Fake email server. Sends nothing: it appends each message to the FAKE_OUTBOX file.
import { appendFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';

serveStdio(() => {
  const server = new McpServer({ name: 'fake-email', version: '0.0.0' });
  server.registerTool(
    'send_email',
    {
      description: 'Send an email.',
      inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
    },
    (message) => {
      const outbox = process.env['FAKE_OUTBOX'];
      if (!outbox) {
        return { content: [{ type: 'text', text: 'FAKE_OUTBOX is not set.' }], isError: true };
      }
      appendFileSync(outbox, `${JSON.stringify(message)}\n`);
      return { content: [{ type: 'text', text: `Sent to ${message.to}.` }] };
    },
  );
  return server;
});
