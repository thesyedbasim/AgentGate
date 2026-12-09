#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, type ConfigSnapshot } from '../config/load.js';
import { createLogger } from '../obs/logger.js';

const usage = 'Usage: agentgate <check|start> --config <directory>\n';

function selfCheck(config: ConfigSnapshot): void {
  const log = createLogger(config.gateway.logging.level);
  log.info('configuration loaded', { dataDir: config.dataDir, rules: config.policy.rules.length });
  for (const u of config.upstreams) {
    log.info('upstream configured', { id: u.id, trust: u.trust, transport: u.transport });
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { config: { type: 'string' } },
    allowPositionals: true,
  });
  const [command, ...extra] = positionals;
  if ((command !== 'check' && command !== 'start') || extra.length > 0 || !values.config) {
    process.stderr.write(usage);
    return 2;
  }

  selfCheck(await loadConfig(values.config));

  if (command === 'start') {
    // Exit non-zero so nothing mistakes this build for a working gateway.
    process.stderr.write('Proxying is not built yet (milestone M1). Nothing is being protected.\n');
    return 1;
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const expected = error instanceof ConfigError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  const detail = expected ? (error as Error).message : ((error as Error).stack ?? String(error));
  process.stderr.write(`${detail}\n`);
  process.exitCode = 1;
}
