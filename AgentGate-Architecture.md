# AgentGate: Architecture Design (laptop-first monolith)

Version 0.1 (design stage, no code written yet)
Companion file: `AgentGate-PRD.md` (the what and why; requirement ids FR-x refer to it).

---

## 0. Cold-start briefing (read this first in a new session)

- **What:** AgentGate is an MCP proxy and security gateway. To the host app it looks like one MCP server. To the real MCP servers it looks like a client. In between, every call passes a policy pipeline.
- **Shape:** one process, one local data directory. Monolith by decision. Runs on a laptop first; cloud later as a single container.
- **Status:** design only. Do not write code until Basim says design is accepted. Then follow PRD milestones M0 to M7.
- **Assumed stack (confirm at kickoff, PRD Q1/Q2):** TypeScript on Node, official MCP TypeScript SDK, SQLite, YAML config. Not yet verified for the exact SDK version; see Section 15.
- **Working agreements:** be honest about uncertainty; verify MCP spec and SDK details before relying on them; keep protocol handling isolated behind one adapter; keep core logic pure and testable; no employer-internal details anywhere in the repo.
- **Hard rule for the design:** fail closed.

---

## 1. Architecture principles

1. **Monolith, modular inside.** One deployable. Internal modules with clear interfaces so any module can be tested alone.
2. **Pure core, impure edges.** Policy, taint, pinning, and scanning are pure functions over data (input state plus event gives verdict plus new state). Transports, disk, and process spawning live at the edges.
3. **Protocol isolation.** All MCP wire and SDK details live in one adapter layer. The spec is moving; the core must not notice.
4. **Fail closed.** Any error on the decision path produces a deny, logged.
5. **Default deny.** No rule, no access.
6. **Everything explainable.** Each verdict names a rule and a reason code; the audit log alone reconstructs why.
7. **Local only by default.** Loopback bindings, no outbound calls except to configured upstreams.
8. **Untrusted data is inert.** Tool text shown to humans is rendered as plain text, never interpreted.

## 2. System context

```
 [User] -- approves/denies --> [Approval UI]
                                    ^
                                    |
 [Host app: agent / IDE / desktop]  |
        |  MCP (host-facing transport)
        v
 +-----------------------------------------------+
 |                  AGENTGATE (one process)      |
 |  Adapter(host)  ->  Pipeline  ->  Adapter(up) |
 |        ^             |   ^            |        |
 |        |        Policy/Taint/Pins     |        |
 |        |        Scanners/Limits       |        |
 |        |             |                |        |
 |        +---- Audit log + State store --+       |
 +-----------------------------------------------+
        |  MCP (upstream transports)
        v
 [Upstream MCP server A]  [B]  [C]   (stdio child processes or HTTP)
```

The host must have no direct path to the upstreams. That is a configuration property, not something the code can enforce alone (Section 12).

## 3. Process model on the laptop

| Process | Role | Notes |
|---|---|---|
| **agentgate** (main) | Everything: adapters, pipeline, stores, approval surface | Single Node process; one event loop; single writer to the database |
| **Upstream servers** | Child processes spawned and supervised by agentgate (stdio) | Started with a minimal explicit environment; restart with backoff; killed on shutdown |
| **Host app** | Not ours. Connects to agentgate | stdio: the host spawns agentgate as its server. HTTP: agentgate listens on loopback |
| **Approval UI** | Terminal prompt first; optional local web page served on loopback by the same process | No separate service |

**Host-facing transport choice.** Many desktop and IDE hosts launch MCP servers as child processes over stdio, which means the host spawns AgentGate and AgentGate spawns the real servers. This makes "one gateway instance per host connection," which affects state sharing (Section 6). If the host supports HTTP, a long-lived gateway on loopback is simpler for shared state and the approval UI. Decide per PRD Q4. Design supports both through the adapter layer.

**Stdout hygiene (stdio mode).** In stdio mode the protocol owns stdout. All logging goes to stderr or files, never stdout. This is a classic source of subtle bugs; put it in the M0 checklist.

## 4. Module map

| Module | Responsibility | Pure? | Depends on |
|---|---|---|---|
| `config` | Load, validate, and hot-reload server config and policy; produce immutable snapshots | Mostly | filesystem |
| `adapter-host` | Speak MCP to the host (server role); translate to internal events | No | MCP SDK |
| `adapter-upstream` | Spawn/connect to each upstream (client role); translate | No | MCP SDK, process spawn |
| `registry` | Namespaced catalog of upstream tools, current definitions, per-upstream health | State | adapter-upstream |
| `session` | Session creation, identity, per-session state (taint, counters, history ring) | State | store |
| `pipeline` | Orchestrates the request path and response path; calls the decision modules in order | Orchestration | all below |
| `policy` | Evaluate rules against (agent, tool, args, session state) giving verdict plus reason | Yes | config snapshot |
| `taint` | Decide taint transitions from results and source labels | Yes | config snapshot |
| `pinning` | Canonicalize and hash tool definitions; compare to pins; produce diffs | Yes | store |
| `scan` | Heuristic detectors for descriptions, schemas, results, arguments | Yes | config snapshot |
| `limits` | Rate, count, loop, and depth checks | Yes (state passed in) | session |
| `approval` | Hold, present, decide, time out, record | No | approval surface, store |
| `audit` | Append-only hash-chained log; verify; query; export | No | store |
| `store` | SQLite access; single-writer; migrations | No | disk |
| `redact` | Secret pattern redaction for logs, UI, and (optionally) results | Yes | config |
| `obs` | Structured logging, metrics, status snapshot | No | none |
| `cli` | start, verify-audit, pins review, policy test, export, status | No | the above |
| `testkit` | Fake upstream servers, fake host client, scenario runner, attack suite | n/a | all |

Dependency direction: edges (adapters, store, approval UI, cli) depend inward on core modules; core modules never import edges. Enforce with a lint rule or dependency check in M0.

## 5. Request pipeline (the heart of the design)

### 5.1 `tools/list` path (host asks what tools exist)

1. Host asks gateway for tools.
2. `registry` returns the current namespaced catalog built from upstream lists.
3. For each tool, `pinning` compares the current definition hash to the pin:
   - No pin: status = unreviewed. Tool is hidden from the host list by default (or listed but uncallable, configurable; hiding is safer).
   - Pin matches: status = approved.
   - Pin differs: status = drifted. Tool hidden or blocked, alert raised, diff stored.
4. `policy` filters the list per agent: tools the agent can never call are not shown (reduces attack surface and context).
5. `scan` runs on definitions of newly seen or changed tools; findings are attached to the pin review.
6. `audit` records the list event and any pin or drift events.
7. Gateway returns the filtered list to the host.

### 5.2 `tools/call` path (host invokes a tool)

Ordered stages; the first deny or hold ends the path.

1. **Receive and attribute.** Adapter produces an event with agent id, session id, namespaced tool, arguments, correlation id.
2. **Validate.** Tool exists, is approved (pin matches), upstream healthy, arguments conform to the tool's schema (this also blocks malformed payload tricks).
3. **Limits.** Rate, total count, repeat and depth checks against session counters.
4. **Argument scan.** Heuristics on argument values (for example path traversal shapes, URLs to non-allowlisted hosts, secret-like strings).
5. **Policy.** Evaluate rules with full context including taint state. Output: allow, deny, or require-approval, with rule id and reason code.
6. **Approval (if required).** Pipeline suspends this call, presents it, waits with timeout, resumes with the human decision. Timeout equals deny.
7. **Audit (pre-forward).** Write the decision record before forwarding, so a crash cannot lose the fact that a call was attempted.
8. **Forward.** Adapter-upstream sends the call, with a deadline.
9. **Result inspection.** `scan` on the result; `taint` updates session state (by source label and scan findings); `redact` and size cap applied per config.
10. **Audit (post).** Result summary (sizes, hash, flags, not necessarily full content), latency, taint transition.
11. **Return** to host, or a clear error carrying the reason code (without leaking sensitive policy internals to an untrusted model beyond what is configured).

**Concurrency.** Calls from one session may overlap. Session state updates are serialized per session (a small queue or lock per session id). Global store writes go through the single writer.

**Error handling rule.** Exceptions anywhere in stages 2 to 6 map to deny with reason `internal_error`. Exceptions in 9 map to: return the result only if the scan was not required to pass, otherwise withhold and flag, per config (default: withhold).

### 5.3 Notification path
- Upstream list-changed notification: invalidate registry entry, re-list, run the 5.1 comparison, notify the host only about changes that pass pin and policy. A changed definition never reaches the host silently.
- Host-initiated and other protocol messages (initialize, ping, cancellation, progress): forwarded with correlation; cancellation must propagate to the upstream and release any held approval.

## 6. State and sessions

**Identity.** Agent id comes from config (host connection profile) or a name supplied by the client. Session id comes from the transport session id when present; otherwise the gateway assigns one per host connection. In stdio mode, one connection equals one session. (Spec direction toward stateless requests is flagged in the PRD; keep session derivation behind one function.)

**Per-session state** (kept in memory, persisted on change): taint flag and its provenance (which result, which source), counters and timestamps for limits, a bounded ring of recent calls (for approval context and loop detection), approvals granted with scopes.

**Cross-session state** (persisted): pins, approved scopes marked "always," audit log, alerts, policy version history.

**Multi-instance caveat.** If the host spawns one gateway per connection (stdio), instances would share the database. SQLite supports multiple processes with locking, but the single-writer assumption weakens. Mitigations: WAL mode, short transactions, retry on busy; or prefer the HTTP mode for shared use. Note as a known design tension, decide at M1.

## 7. Policy engine design

**Model.** Ordered rules, first-match-wins within a priority tier, explicit deny beats allow at equal specificity, default deny. Rules are data (YAML), compiled at load into an internal form for fast matching.

**Rule fields (conceptual):** id, description, match (agent, upstream, tool, argument predicates, session conditions such as tainted, call count), verdict (allow, deny, require-approval), approval scope options, reason code.

**Argument predicates:** equality, set membership, regex, path-prefix (after normalization), numeric range, URL host allowlist, max length. Path and URL predicates must normalize before matching (resolve dots, decode, case rules) to avoid bypass. Document normalization rules explicitly.

**Taint-aware rules.** Sinks are declared (by tool or tag). A common rule: "any sink, when session is tainted, requires approval; selected sinks are denied." Source labels per upstream or tool declare what taints.

**Validation at load:** unknown fields rejected, unreachable rules warned, conflicting rules reported, every referenced upstream and tool checked against the registry when available. Atomic swap on reload; invalid file keeps the previous policy and logs an alert.

**Dry-run mode.** Same evaluation, verdict logged as "would deny," call allowed. Required for tuning and for measuring false blocks (PRD FR-15).

**Explainability output.** Each verdict returns: matched rule id, reason code, inputs considered (with redaction), policy version hash.

## 8. Taint tracking design

- **Granularity:** per session in v1 (conservative). A boolean plus provenance list.
- **Sources of taint:** results from upstreams labeled untrusted; results where `scan` raised injection-like findings above a threshold; optionally results containing external content markers (configured).
- **Clearing:** not automatic in v1. Allowed clears: human approval scoped "clear taint," or session end. Any heuristic clearing is P1 and must be flagged approximate.
- **Effect:** policy conditions read the flag. Sinks are the protected resource.
- **Known limits (state these in docs):** it cannot tell whether the model was actually influenced; it over-blocks after any untrusted read; it cannot see content that reached the model through a path other than MCP; a laundering path (tainted data written to a trusted store, then read back as trusted) is not caught unless the store's source label is conservative.

## 9. Tool-definition pinning design

- **Canonical form:** a deterministic serialization of name, description, input schema, output schema, and annotations, with stable key ordering and normalized Unicode and whitespace rules (decide and document exactly; changing the canonicalization later invalidates all pins, so version it).
- **Hash:** a standard cryptographic hash over the canonical form; store algorithm id and canonicalization version alongside.
- **Pin record:** namespaced tool, hash, canonical text (so diffs can be shown), first-seen time, approver, scan findings at approval time.
- **States:** unreviewed, approved, drifted, revoked.
- **Review UX:** show the full canonical definition (not just the description), highlight suspicious patterns, show a diff for drift. Approval is per tool or per upstream (bulk approve after reading).
- **Annotations:** stored and hashed, but never trusted for decisions. They may only make behavior stricter.
- **Trust-on-first-use:** off by default; if enabled, still logs a pin event.

## 10. Scanner design (heuristic layer)

- **Inputs:** descriptions, schemas (all string fields), arguments, results.
- **Detectors (examples):** imperative phrasing aimed at the model ("ignore previous," "you must now"), references to other tools or servers by name inside a description, hidden or odd Unicode (zero-width, bidi controls), unusually long or encoded blobs, markup that hides text, embedded URLs to unexpected hosts, secret-looking strings.
- **Output:** findings with type, location, severity, and excerpt (redacted). Never a boolean "safe."
- **Pluggable interface:** detectors register by name; each is individually testable with positive and negative corpora. A model-based detector can be added later behind the same interface and must be labeled as probabilistic.
- **Honesty requirement:** publish detector precision and recall on the project's own corpus, not as a general claim.

## 11. Approval subsystem design

- **Trigger:** policy verdict require-approval, or pin review needed.
- **Presentation:** agent, session, tool, full arguments (scrollable, never silently truncated), rule and reason, taint state and provenance, last N calls, scan findings. All untrusted text rendered inert (plain text, escaped, bounded width) to prevent UI-level injection.
- **Decision options:** approve once, approve for session, approve always for this exact call shape (hash of normalized tool plus argument shape), deny, deny and block tool for session.
- **Timeouts:** default deny after a configurable period.
- **Surfaces:**
  - Terminal: simplest; works when the gateway has a controlling terminal. Not available when the host launched the gateway with no TTY, so it cannot be the only option in stdio mode.
  - Local web UI: loopback-only page served by the process, with a random per-start token to prevent other local pages from approving via cross-site requests. Include CSRF and origin checks. Recommended path for stdio-spawned mode.
  - Optional desktop notification pointing to the web UI.
- **Concurrency:** multiple pending approvals queue; each shows its own context. Cancellation by host releases the pending item.

## 12. Bypass resistance and deployment hygiene

The gateway is only as strong as its placement.
- **Config guidance:** in the host app, register only the gateway as an MCP server; remove the direct entries for upstreams. Provide a startup self-check that lists what the gateway governs and warns if known direct entries are detectable in documented host config paths (best effort, host-specific, and may not be possible for all hosts).
- **Upstream isolation:** spawn children with an explicit environment allowlist and a controlled working directory. Credentials for upstreams live in the gateway's config (or the OS keychain, later), not in the host's config.
- **Local network:** bind only to loopback; reject requests with unexpected Host or Origin headers (protects against DNS-rebinding style attacks on local servers).
- **Sandboxing of upstreams** (containers, OS sandboxes) is complementary and out of v1, but recommended in docs.
- **Honest limit:** if the host or the OS is compromised, AgentGate does not protect.

## 13. Data model (conceptual, in SQLite)

| Table | Purpose | Key fields |
|---|---|---|
| `audit_events` | Append-only, hash-chained log | seq, ts, type, session, agent, correlation id, payload (redacted), prev_hash, hash |
| `pins` | Approved tool definitions | namespaced tool, canon version, hash, canonical text, state, approver, timestamps |
| `pin_history` | Changes and diffs | tool, old hash, new hash, diff, decision |
| `sessions` | Session metadata and summary | id, agent, start, end, taint summary, counters summary |
| `approvals` | Requests and decisions | id, session, tool, args hash, decision, scope, approver, timing |
| `approval_grants` | Standing scoped approvals | scope, shape hash, expiry |
| `alerts` | Drift, scanner, policy errors | type, severity, ref, ts, acknowledged |
| `policy_versions` | Loaded policy hashes and timestamps | hash, ts, source path |

**Audit chain.** Each record's hash covers its content and the previous record's hash. A verify command walks the chain and reports the first break. Periodically anchor the chain head (print it, export it) so wholesale truncation is detectable by comparison with an externally kept head. State in docs that a local attacker with write access could rewrite the whole chain; tamper-evidence here is against accidental and casual tampering, and stronger guarantees need external anchoring.

**Retention.** Configurable size and age caps with an archive/export step; verify before pruning.

**Migrations.** Versioned, forward-only, run at startup with a backup copy first.

## 14. Configuration layout

Single config directory (location per OS convention; default documented). Contents:
- `gateway.yaml`: listen options, host-facing transport, approval surface options, storage paths, logging, limits defaults, scanner thresholds.
- `upstreams.yaml`: each upstream with id, transport, command or URL, environment allowlist, trust label (trusted, semi-trusted, untrusted), taint-on-result flag, startup timeout, call deadline.
- `policy.yaml`: agents and rules (Section 7).
- `secrets` handling: referenced by name from the environment or keychain; never inlined in the YAML that is version-controlled. Provide a `.example` set.
- Policy and upstream files are safe to commit; the data directory (SQLite, logs) is not.

Config is validated into immutable snapshots; each pipeline run uses one snapshot for its whole duration.

## 15. Technology choices and verification status

| Choice | Status | Why | What to verify before M1 |
|---|---|---|---|
| TypeScript on Node | Assumed (matches owner's strict-TS background) | Strong typing for protocol and policy models | Node LTS version at kickoff |
| Official MCP TypeScript SDK | Assumed; **package layout uncertain** (a single package and a newer split server/client layout both appeared in sources) | Avoid hand-rolling JSON-RPC and lifecycle | Which is current and stable; whether it supports request interception cleanly for a proxy; which spec revision it implements; how it handles sessions |
| Schema validation (zod, as the SDK expects) | Assumed | SDK peer dependency per its docs | Version compatibility |
| SQLite | Assumed | Zero-install, single file, good for laptop | Choose driver; confirm WAL and multi-process behavior; sync vs async API tradeoff |
| YAML policy | Assumed | Human-reviewable, diffable | Parser safety settings (no arbitrary object construction) |
| Test runner | Open | Any fast TS-friendly runner | Pick in M0 |
| Third-party stdio-to-HTTP proxy libraries | Not adopted | Security-critical path should be understood line by line | Optionally study for ideas only |

Treat everything marked Assumed as a default Basim can override at kickoff.

## 16. Observability and developer tooling

- **Structured logs** with correlation ids to stderr or file (never stdout in stdio mode); levels; secret redaction applied centrally.
- **Status view:** upstream health, active sessions, pending approvals, drift alerts, policy version, audit head hash.
- **Metrics (for the evaluation):** counters by verdict and reason code, latency histograms split into gateway overhead versus upstream time, approval wait time, scanner hit rates.
- **Inspector-style debugging:** a `--trace` mode that records full request and response frames to a local file (off by default, redacted, clearly marked as sensitive).
- **Replay:** the audit and trace formats should allow replaying a recorded session through a candidate policy (FR-16).

## 17. Test and attack-suite environment (`testkit`)

- **Unit tests** for pure modules with table-driven cases (policy matching, normalization, taint transitions, canonicalization and hashing, scanners, limits).
- **Fake upstream servers** that are deliberately configurable: benign tools, tools that return injection text, tools that change definitions mid-session, tools that send list-changed, slow and failing tools, oversized results.
- **Fake host client** that scripts a sequence of calls, standing in for an agent, for deterministic runs.
- **Scenario runner** that executes a scenario twice (direct versus via gateway), records outcomes, and emits the evaluation table (PRD Section 10).
- **Live-model runs** kept separate, repeated, and reported with counts, never mixed into deterministic tests.
- **Property and fuzz tests** for the path and URL normalizers and the canonicalizer (these are classic bypass surfaces).
- **Crash and fail-closed tests:** kill the policy module, corrupt the policy file, fill the disk, kill an upstream mid-call; assert deny or clear failure, never silent allow.

## 18. Proposed repository layout (design only)

```
agentgate/
  README.md
  docs/
    PRD.md                 (this project's PRD)
    ARCHITECTURE.md        (this file)
    THREAT-MODEL.md        (grows in M7)
    ADRs/                  (one short file per significant decision)
  config.example/
    gateway.yaml
    upstreams.yaml
    policy.yaml
  src/
    core/                  (policy, taint, pinning, scan, limits, redact: pure)
    pipeline/              (orchestration)
    adapters/
      host/
      upstream/
    state/                 (session, registry, store, migrations)
    approval/
    audit/
    cli/
    obs/
  testkit/
    fake-upstreams/
    fake-host/
    scenarios/             (attack suite)
    reports/
  scripts/
```

Dependency rule: `core` imports nothing from the other folders. `adapters`, `state`, `approval`, `audit` import `core`. `pipeline` imports all. `cli` imports `pipeline`.

## 19. Architecture decision records (initial set)

| ID | Decision | Alternatives considered | Reason | Revisit when |
|---|---|---|---|---|
| ADR-1 | Monolith | Microservices, serverless | One process is simplest to build, reason about, secure, and demo; serverless has timeout and statefulness friction for agent-style calls | Multi-tenant hosting is needed |
| ADR-2 | MCP proxy first | SDK wrapper, LLM API gateway | Universal for MCP clients; clear boundary; achievable | After M7 |
| ADR-3 | Default deny, fail closed | Allow with logging | Security posture and credibility | Never relax silently |
| ADR-4 | Pure core, protocol adapters | Logic inside handlers | Spec churn isolation; testability | Never |
| ADR-5 | Hide unreviewed and drifted tools from the host | Show but block | Smaller attack surface; less context | If UX suffers |
| ADR-6 | Session-level taint | Data-flow tracking | Feasible and explainable; honest limit | If evaluation shows too many false blocks |
| ADR-7 | SQLite plus YAML | Postgres, JSON files | Laptop-first; zero ops | Cloud multi-instance |
| ADR-8 | Hash-chained audit | Plain log | Tamper-evidence at low cost | If external anchoring is added |
| ADR-9 | Scanners are signals, not gates alone | Treat scanner as the defense | Heuristics miss; policy and pins carry weight | Never overclaim |
| ADR-10 | No OAuth brokering in v1 | Full proxy auth | Avoids confused deputy and token passthrough class of problems | If remote upstreams with auth are required |

## 20. Path to a cloud monolith (later, M8)

Because the design is one process plus one data directory, hosting is a packaging step, not a redesign.
- **Container:** one image running the same process; config mounted or baked (policy and upstream files), secrets injected from the platform secret store.
- **State:** SQLite on a persistent volume works for a single instance. For more than one instance, move the store to a managed database behind the same `store` interface (this is why the store is a module boundary). Single instance first.
- **Transport:** Streamable HTTP host-facing with real authentication in front (the loopback-only assumption no longer holds). This requires adding an authentication and authorization design for the gateway itself, which is out of v1 and needs its own ADR, including the MCP guidance on not passing through tokens not issued for the gateway.
- **Upstreams:** stdio children become sidecar processes or remote HTTP upstreams; the child-process supervision module changes, the pipeline does not.
- **Approvals:** the web UI must become authenticated and reachable; or use an out-of-band channel. Decide then.
- **Long-lived connections and timeouts:** prefer a long-running container service over short-timeout function runtimes for this workload (earlier cloud analysis in this project conversation; verify limits for the chosen platform at that time).
- **Audit:** ship chain heads to external storage to strengthen tamper-evidence.

## 21. Known design tensions to resolve early

1. Stdio-spawned gateway (one per connection) versus shared long-lived gateway: affects state, approvals, and the SQLite locking story. Decide at M1 with the chosen first host.
2. Hide-versus-block for unreviewed tools: hiding is safer but can confuse users; make it configurable, default hide.
3. Taint over-blocking: measure in M4 and M6 before adding finer granularity.
4. Approval fatigue: use shadow mode and scoped approvals; track the burden metric.
5. Spec revision drift (stateless direction, list-changed delivery changes): keep session and notification handling inside the adapter; re-verify at M1.

## 22. Definition of "design accepted"

Design is accepted when Basim has: answered or defaulted PRD Q1 to Q9, chosen the first host app, confirmed the stack assumptions, and said to proceed. Only then start M0.
