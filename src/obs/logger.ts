// In stdio mode the MCP protocol owns stdout, so every log line goes to stderr.

const order = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type LogLevel = keyof typeof order;

export type Logger = Record<LogLevel, (message: string, fields?: Record<string, unknown>) => void>;

export function createLogger(
  level: LogLevel,
  write: (line: string) => void = (line) => void process.stderr.write(line),
): Logger {
  const emit =
    (at: LogLevel) =>
    (message: string, fields: Record<string, unknown> = {}) => {
      if (order[at] < order[level]) return;
      write(`${JSON.stringify({ ...fields, ts: new Date().toISOString(), level: at, message })}\n`);
    };
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error') };
}
