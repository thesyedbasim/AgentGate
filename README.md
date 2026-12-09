# AgentGate

A firewall for agent tool calls: an MCP proxy that decides whether each call is allowed, blocked,
or held for a human.

**Status: milestone M0 (foundations). It does not proxy or protect anything yet.**

Design: [PRD](AgentGate-PRD.md) · [Architecture](AgentGate-Architecture.md) ·
[Kickoff decisions](docs/ADRs/0011-kickoff-stack.md)

## Run

Needs Node 24.

```bash
npm install
```

```bash
npm run check-config
```

```bash
npm run ci
```

`ci` type-checks, runs the tests and builds. It runs locally; there is no hosted CI yet.

## What exists

| Path | Contents |
|---|---|
| `src/config/` | Loads and validates `gateway.yaml`, `upstreams.yaml`, `policy.yaml` |
| `src/obs/` | JSON logs to stderr |
| `src/cli/` | `check` and `start` |
| `config.example/` | Example configuration for the demo |
| `testkit/` | Fake ticket and email servers, a scripted host, and the injection scenario |

`test/scenario.test.ts` shows the attack succeeding with no gateway. That is the baseline the
gateway has to beat.
