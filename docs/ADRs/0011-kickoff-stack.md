# ADR-11: Kickoff answers and stack (2026-12-09)

Design accepted by Basim on 2026-12-09. This records answers to PRD Section 13.

## Decisions

| Item | Decision |
|---|---|
| Q1 runtime | TypeScript 7.0.2 on Node 24, strict |
| Q2 storage | SQLite and YAML. Driver not chosen yet (needed in M2) |
| Q3 session id | Assigned by the gateway per host connection |
| Q4 first host | Scripted test agent, then Claude Desktop |
| Q5 approvals | Local web page on loopback (not "terminal first": a host-spawned stdio gateway has no terminal) |
| Q6 demo model | Replayed decisions for tests, a few live runs for the demo |
| Q7 repo | Local only until name and license are chosen |
| Q8 OS | macOS first |
| Q9 date | Not set |
| MCP SDK | v2 split packages, `@modelcontextprotocol/server` and `client` 2.5.0, pinned |
| Tests | Vitest |
| Dependency rule | Checked by a test (`test/hygiene.test.ts`), not a lint tool |

## Protocol revision

Third-party sources say the v2 SDK implements the 2026-07-28 spec and still serves the 2025-era
protocol over stdio by default. The installed type definitions confirm the `legacy: 'serve'`
default of `serveStdio`. We found no official confirmation that Claude Desktop speaks 2026-07-28
to local servers, so the gateway must serve both.

## Checked during M1 (by test, `test/proxy.test.ts`)

- A proxy can forward tool definitions and results through the SDK's low-level `Client` and
  `Server` with loose result schemas. The one loss seen: extra keys inside content blocks.
- The gateway serves both the 2025-era protocol and 2026-07-28 to the official SDK client,
  including list-changed. Upstream connections have only been tested on the 2025-era protocol.
- The SDK adds a few default variables (such as `PATH`, `HOME`) to the env allowlist. Accepted.
- Differences from the architecture doc: upstreams gained a `cwd` setting (default: the config
  directory), and FR-6 (resources and prompts, P1) is not done.

## Still to verify

- Which protocol revision Claude Desktop negotiates (logged as `host listing tools`).
- How long Claude Desktop waits on a tool call (matters for approvals in M4).
