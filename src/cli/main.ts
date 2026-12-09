#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, type ConfigSnapshot } from '../config/load.js';
import { createLogger, type Logger } from '../obs/logger.js';
import { startGateway } from '../pipeline/gateway.js';

const usage = 'Usage: agentgate <check|start> --config <directory>\n';

function selfCheck(config: ConfigSnapshot, log: Logger): void {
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

  const config = await loadConfig(values.config);
  const log = createLogger(config.gateway.logging.level);
  selfCheck(config, log);
  if (command === 'check') return 0;

  log.warn('PASS-THROUGH ONLY: no policy, approvals or audit yet. Tool calls are not protected.');
  const gateway = startGateway(config, log);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void gateway.close().finally(() => process.exit(0));
  };
  process.stdin.once('end', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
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
