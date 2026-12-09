# AgentGate

A firewall for agent tool calls: an MCP proxy that decides whether each call is allowed, blocked,
or held for a human.

**Status: milestone M1 (pass-through proxy). It forwards tool calls but does not protect
anything yet.**

Design: [PRD](AgentGate-PRD.md) · [Architecture](AgentGate-Architecture.md) ·
[Kickoff decisions](docs/ADRs/0011-kickoff-stack.md) ·
[Claude Desktop setup](docs/claude-desktop.md)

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
| `src/adapters/` | MCP toward the host and toward each upstream server (stdio) |
| `src/core/`, `src/state/` | Namespaced tool catalog (`server__tool`) and the live registry |
| `src/pipeline/` | The path every request takes; policy plugs in here in M2 |
| `src/cli/` | `check` and `start` |
| `config.example/` | Example configuration for the demo |
| `testkit/` | Fake servers, fake hosts, and the injection scenario |

## How the proxy differs from direct use

- Tool names gain a `server__` prefix.
- Non-standard fields inside a result's content blocks are removed by the MCP SDK.
- Upstream `instructions`, resources and prompts are not passed on.
- Upstreams cannot ask the host for sampling, roots or user input.
- An upstream that crashes is not restarted; its tools disappear until the gateway restarts.
- Only stdio is supported (Streamable HTTP is FR-3, later).

`test/scenario.test.ts` shows the attack succeeding with no gateway. That is the baseline the
gateway has to beat.
