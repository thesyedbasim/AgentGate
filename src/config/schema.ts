import { z } from 'zod';

// Every object is strict: a misspelled key must be an error, never silently ignored.

// No "_" in ids, so the "server__tool" namespace (FR-4) can always be split unambiguously.
const upstreamId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'use lowercase letters, digits and "-" only');

export const gatewaySchema = z.strictObject({
  version: z.literal(1),
  dataDir: z.string().min(1).default('../data'),
  logging: z
    .strictObject({ level: z.enum(['debug', 'info', 'warn', 'error']).default('info') })
    .prefault({}),
});

const upstreamSchema = z.strictObject({
  id: upstreamId,
  transport: z.literal('stdio'),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  /** Names of environment variables passed through to the server. Values never go in YAML. */
  env: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'give a variable name, not NAME=value')).default([]),
  /** Working directory for the server, relative to the config directory. */
  cwd: z.string().min(1).default('.'),
  trust: z.enum(['trusted', 'semi-trusted', 'untrusted']),
  taintOnResult: z.boolean().optional(),
  startupTimeoutMs: z.int().positive().default(10_000),
  callDeadlineMs: z.int().positive().default(60_000),
});

export const upstreamsSchema = z.strictObject({
  version: z.literal(1),
  upstreams: z.array(upstreamSchema).min(1, 'list at least one upstream server'),
});

// Minimal rule shape. Argument and session conditions arrive with the policy engine in M2.
const ruleSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().optional(),
  match: z.strictObject({
    upstream: upstreamId,
    tool: z.string().min(1),
  }),
  verdict: z.enum(['allow', 'deny', 'require-approval']),
  reason: z.string().min(1),
});

export const policySchema = z.strictObject({
  version: z.literal(1),
  rules: z.array(ruleSchema).default([]),
});

export type GatewayConfig = z.infer<typeof gatewaySchema>;
export type UpstreamConfig = z.infer<typeof upstreamSchema>;
export type PolicyConfig = z.infer<typeof policySchema>;
