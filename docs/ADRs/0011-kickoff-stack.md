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

## Still to verify before or during M1

- Which protocol revision Claude Desktop actually negotiates (log it on first connection).
- Whether the SDK's low-level server and client let a proxy forward schemas and results unchanged.
- How list-changed is delivered in each protocol revision.
- How long Claude Desktop waits on a tool call (matters for approvals in M4).
- `StdioClientTransport` passes some environment variables by default
  (`DEFAULT_INHERITED_ENV_VARS`); confirm that fits the explicit env allowlist.
