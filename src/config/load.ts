import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { LineCounter, isNode, parseDocument, type Document } from 'yaml';
import type { z } from 'zod';
import {
  gatewaySchema,
  policySchema,
  upstreamsSchema,
  type GatewayConfig,
  type PolicyConfig,
  type UpstreamConfig,
} from './schema.js';

export interface ConfigSnapshot {
  readonly gateway: Readonly<GatewayConfig>;
  readonly upstreams: readonly Readonly<UpstreamConfig>[];
  readonly policy: Readonly<PolicyConfig>;
  /** Absolute path, resolved against the config directory. */
  readonly dataDir: string;
}

export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Configuration is invalid:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

interface Parsed<T> {
  data: T;
  /** Formats a problem with the file name, field and line number. */
  at(fieldPath: readonly PropertyKey[], message: string): string;
}

function locate(
  file: string,
  doc: Document,
  lines: LineCounter,
  fieldPath: readonly PropertyKey[],
  message: string,
): string {
  const field = fieldPath
    .map((k) => (typeof k === 'number' ? `[${k}]` : `.${String(k)}`))
    .join('')
    .replace(/^\./, '');
  // A missing field has no node of its own, so fall back to the nearest parent.
  let line: number | undefined;
  for (let end = fieldPath.length; end >= 0 && line === undefined; end--) {
    const node = end === 0 ? doc.contents : doc.getIn(fieldPath.slice(0, end), true);
    if (isNode(node) && node.range) line = lines.linePos(node.range[0]).line;
  }
  const where = line === undefined ? file : `${file}:${line}`;
  return field ? `${where} ${field}: ${message}` : `${where}: ${message}`;
}

async function parseFile<S extends z.ZodType>(
  dir: string,
  file: string,
  schema: S,
  problems: string[],
): Promise<Parsed<z.output<S>> | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(dir, file), 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    problems.push(
      code === 'ENOENT'
        ? `${file}: not found in ${dir}`
        : `${file}: could not be read (${code ?? String(error)})`,
    );
    return undefined;
  }

  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  if (doc.errors.length > 0 || doc.warnings.length > 0) {
    for (const e of [...doc.errors, ...doc.warnings]) {
      problems.push(`${file}:${lines.linePos(e.pos[0]).line}: ${e.message}`);
    }
    return undefined;
  }

  let value: unknown;
  try {
    value = doc.toJS();
  } catch (error) {
    problems.push(`${file}: ${(error as Error).message}`);
    return undefined;
  }

  const result = schema.safeParse(value);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(locate(file, doc, lines, issue.path, issue.message));
    }
    return undefined;
  }
  return { data: result.data, at: (p, m) => locate(file, doc, lines, p, m) };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Loads all three files and reports every problem at once. Throws ConfigError. */
export async function loadConfig(configDir: string): Promise<ConfigSnapshot> {
  const dir = path.resolve(configDir);
  const problems: string[] = [];
  const gateway = await parseFile(dir, 'gateway.yaml', gatewaySchema, problems);
  const upstreams = await parseFile(dir, 'upstreams.yaml', upstreamsSchema, problems);
  const policy = await parseFile(dir, 'policy.yaml', policySchema, problems);

  const known = new Set<string>();
  upstreams?.data.upstreams.forEach((u, i) => {
    if (known.has(u.id)) {
      problems.push(upstreams.at(['upstreams', i, 'id'], `duplicate upstream id "${u.id}"`));
    }
    known.add(u.id);
  });

  const ruleIds = new Set<string>();
  policy?.data.rules.forEach((rule, i) => {
    if (ruleIds.has(rule.id)) {
      problems.push(policy.at(['rules', i, 'id'], `duplicate rule id "${rule.id}"`));
    }
    ruleIds.add(rule.id);
    if (upstreams && !known.has(rule.match.upstream)) {
      problems.push(
        policy.at(['rules', i, 'match', 'upstream'], `no upstream called "${rule.match.upstream}"`),
      );
    }
  });

  if (problems.length > 0 || !gateway || !upstreams || !policy) {
    throw new ConfigError(problems);
  }

  return deepFreeze({
    gateway: gateway.data,
    upstreams: upstreams.data.upstreams.map((u) => ({ ...u, cwd: path.resolve(dir, u.cwd) })),
    policy: policy.data,
    dataDir: path.resolve(dir, gateway.data.dataDir),
  });
}
