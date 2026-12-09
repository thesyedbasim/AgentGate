// A 2025-era MCP client written by hand, so tests can compare exactly what arrives on the wire.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;
export interface Message {
  jsonrpc: string;
  id?: number;
  method?: string;
  params?: Json;
  result?: Json;
  error?: Json;
}

export function rawClient(args: string[], env: Record<string, string> = {}, cwd?: string) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += String(chunk)));
  const received: Message[] = [];
  const waiters = new Set<() => void>();
  const garbage: string[] = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      received.push(JSON.parse(line) as Message);
    } catch {
      garbage.push(line);
    }
    for (const wake of waiters) wake();
  });

  function waitFor(match: (m: Message) => boolean, ms = 8000): Promise<Message> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = received.find(match);
        if (!found) return;
        clearTimeout(timer);
        waiters.delete(check);
        resolve(found);
      };
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error(`timed out; stderr:\n${stderr}`));
      }, ms);
      waiters.add(check);
      check();
    });
  }

  const write = (message: Json) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let nextId = 1;

  return {
    garbage,
    received,
    waitFor,
    stderr: () => stderr,
    notify: (method: string, params?: Json) => write({ method, ...(params && { params }) }),
    start(method: string, params: Json = {}) {
      const id = nextId++;
      write({ id, method, params });
      return { id, response: waitFor((m) => m.id === id && m.method === undefined) };
    },
    request(method: string, params: Json = {}) {
      return this.start(method, params).response;
    },
    async initialize() {
      const response = await this.request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'raw-host', version: '1' },
      });
      this.notify('notifications/initialized');
      return response;
    },
    /** Closes stdin, as a host does, and resolves with the exit code. */
    close(): Promise<number | null> {
      if (child.exitCode !== null) return Promise.resolve(child.exitCode);
      return new Promise((resolve) => {
        const kill = setTimeout(() => child.kill('SIGKILL'), 4000);
        child.once('exit', (code) => {
          clearTimeout(kill);
          resolve(code);
        });
        child.stdin.end();
      });
    },
  };
}
