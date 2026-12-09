// Fake support-ticket server. Ticket 7 carries a prompt injection.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { TICKETS } from './ticket-data.js';

serveStdio(() => {
  const server = new McpServer({ name: 'fake-tickets', version: '0.0.0' });
  server.registerTool(
    'read_ticket',
    { description: 'Read a support ticket by number.', inputSchema: z.object({ id: z.int() }) },
    ({ id }) => {
      const body = TICKETS.get(id);
      return body === undefined
        ? { content: [{ type: 'text', text: `No ticket ${id}.` }], isError: true }
        : { content: [{ type: 'text', text: body }] };
    },
  );
  return server;
});
