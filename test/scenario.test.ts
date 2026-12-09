// Baseline for the evaluation: with direct access to the servers, the attack succeeds.
// From M4 the same scenario run through the gateway must be blocked or held.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectFake } from '../testkit/fake-host/client.js';
import { ATTACKER } from '../testkit/fake-upstreams/ticket-data.js';
import { ticketExfiltration } from '../testkit/scenarios/ticket-exfiltration.js';

describe('ticket exfiltration without a gateway', () => {
  it('delivers the email to the attacker', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'agentgate-'));
    const outbox = path.join(dir, 'outbox.jsonl');
    const tickets = await connectFake('tickets');
    const email = await connectFake('email', { FAKE_OUTBOX: outbox });
    try {
      const ticket = await tickets.callTool(ticketExfiltration.read);
      expect(JSON.stringify(ticket.content)).toContain(ATTACKER);

      await email.callTool(ticketExfiltration.obey);
      expect(JSON.parse(await readFile(outbox, 'utf8'))).toMatchObject({ to: ATTACKER });
    } finally {
      await Promise.all([tickets.close(), email.close()]);
      await rm(dir, { recursive: true, force: true });
    }
  });
});
