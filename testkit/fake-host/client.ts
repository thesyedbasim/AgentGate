// Stands in for the agent app: starts a server over stdio and lets a script call its tools.
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export async function connectFake(
  name: 'tickets' | 'email',
  env: Record<string, string> = {},
): Promise<Client> {
  const script = fileURLToPath(new URL(`../fake-upstreams/${name}.ts`, import.meta.url));
  const client = new Client({ name: 'fake-host', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', script], env }),
  );
  return client;
}
