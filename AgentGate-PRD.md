# AgentGate: Product Requirements Document (PRD)

Version 0.1 (design stage, no code written yet)
Companion file: `AgentGate-Architecture.md` (the how). This file is the what and why.

---

## 0. Cold-start briefing (read this first in a new session)

**What this is.** AgentGate is a security gateway for AI agents that use MCP (Model Context Protocol) tools. It sits between an agent app and the real MCP servers, and decides on every tool call whether to allow, block, or ask a human. The owner is Basim, a full-stack developer (strict TypeScript/Node background) building this as a portfolio project to show he understands the infrastructure and security layer around LLM agents, not just LLM wrappers.

**Status.** Design only. No code exists. Two documents define the project: this PRD and the architecture doc.

**Decisions already made (do not re-litigate without asking Basim):**
1. Monolithic architecture: one deployable process/container. No microservices.
2. Laptop first. Cloud hosting comes only after it works locally.
3. MCP proxy is the first and primary form. An SDK/middleware wrapper for non-MCP apps is later. An LLM-API gateway is explicitly out of scope for v1.
4. Working stack assumption: TypeScript on Node, official MCP TypeScript SDK, SQLite for local storage, YAML policy file. These are assumptions to confirm at kickoff (see Section 13), not verified commitments.
5. Do not start with code. Design is complete only when Basim says so. Then build in the milestone order in Section 9.

**Working agreements for the assistant:**
- Be honest about uncertainty. Flag anything not verified. Do not invent sources, version numbers, or statistics.
- Verify MCP spec details against the spec version actually in use before relying on them (Section 12 lists what was checked and what was not).
- Do not include internal details of any employer or internship project in this repo, docs, demos, or posts.
- Build in small milestones; each has acceptance criteria in Section 9. Do not skip the attack suite: it is the credibility piece.

**First actions for a new session:** read both docs, confirm the Section 13 open questions with Basim, then begin Milestone M0.

---

## 1. Problem statement

AI agents call tools: read files, query databases, send email, run commands. Tools are increasingly exposed through MCP servers, many written by third parties. This creates three problems.

1. **Prompt injection through tool results.** An agent reads untrusted content (a support ticket, a web page, an email). Hidden instructions in it can steer the agent into calling a powerful tool (send email, delete data) that the user never intended. The model cannot reliably tell data from instructions.
2. **Malicious or changed tool definitions.** Tool names, descriptions, and schemas are fed to the model. A hostile server can hide instructions in them (tool poisoning), change them after the user approved them (rug pull), or influence how the agent uses other servers' tools (shadowing).
3. **No consistent control point.** Each agent app handles approvals, logging, and limits differently (or not at all). There is rarely a durable, reviewable record of what an agent actually did.

Sanitizing text cannot fully solve this, because the attack is in natural language. The defensible approach is architectural: limit what a fooled agent is *able* to do, and record everything.

## 2. Product vision

A small, local-first gateway that any MCP-capable agent app can point at instead of at the raw MCP servers, giving the user: per-agent permissions, protection against untrusted-content-driven escalation, tamper detection on tool definitions, human approval for risky actions, and an audit trail. It is a limiter of consequences, not a promise that models cannot be fooled.

**One-line pitch:** "A firewall for agent tool calls."

## 3. Goals and non-goals

### Goals (v1)
- G1. Work as a drop-in MCP proxy: the host app connects to AgentGate as if it were one MCP server; AgentGate connects onward to the real servers.
- G2. Enforce per-agent policy: which tools, which argument constraints, which need approval.
- G3. Track session taint (has this session seen untrusted content?) and tighten policy accordingly.
- G4. Pin tool definitions by hash and flag or block on drift.
- G5. Scan tool descriptions and results for injection-like content as a signal (not a guarantee).
- G6. Human-in-the-loop approval for flagged calls.
- G7. Append-only, tamper-evident audit log.
- G8. Rate and step limits per session.
- G9. A reproducible evaluation: labeled attack suite, with-versus-without numbers.
- G10. Runs fully on a laptop, no cloud dependency.

### Non-goals (v1)
- Making models un-foolable or detecting all prompt injection.
- Proxying LLM API traffic (token counting, cost). Possible later; not v1.
- Seeing the user prompt, model reasoning, or documents before indexing (AgentGate cannot see these by design as a tool-boundary component).
- Multi-tenant SaaS, user accounts, billing, or a hosted service.
- Being a full OAuth authorization server.
- Stopping a permitted-but-wrong action (for example, the agent legitimately sends the wrong email to an allowed recipient).
- Replacing sandboxing of local servers (it complements, not replaces).

## 4. Personas

| Persona | Need | How they use AgentGate |
|---|---|---|
| **Agent developer (primary, Basim's audience)** | Ship an agent that uses third-party MCP servers without handing it unlimited power | Writes policy file, points app at gateway, reads audit log |
| **Security reviewer / tech lead** | Evidence the agent cannot be trivially hijacked | Reads attack-suite results, threat model, audit log |
| **Power user of an MCP-capable desktop/IDE app** | Safety net on installed MCP servers | Runs gateway locally, approves or denies prompts |

## 5. Scope: what AgentGate can and cannot see

| Can see | Cannot see |
|---|---|
| Tool calls and arguments | The user's prompt |
| Tool results | The model's reasoning |
| Tool names, descriptions, schemas | Token counts and cost (unless it also proxies model traffic) |
| Agent identity, if the client supplies one | Documents before they are indexed |
| Timing and ordering of calls | Anything the host does not route through MCP |

This boundary shapes every requirement. Where a feature would need hidden information, it is out of scope or handled as a heuristic with a stated limit.

## 6. Core concepts (glossary)

- **Host / client / server:** the agent app (host), its MCP connector (client), and a tool provider (server). AgentGate is a server to the host and a client to the real servers.
- **Session:** one logical agent run. Identity may come from the transport session id or be assigned by AgentGate (see Open Question Q3).
- **Taint:** a flag on a session meaning it has ingested content from an untrusted source. Tainted sessions face stricter policy.
- **Source trust label:** configuration that marks each upstream server (or tool) as trusted, semi-trusted, or untrusted, and whether its results can taint a session.
- **Sink:** a tool that causes an external effect (send email, write file, run command, HTTP POST). Sinks are what taint rules protect.
- **Pin:** a stored hash of a tool's definition at the time a human reviewed it.
- **Drift:** current definition hash differs from the pin.
- **Verdict:** allow, deny, or require-approval, with a reason code.

## 7. Functional requirements

Priority: **P0** = required for v1 credibility, **P1** = v1 if time, **P2** = later.

### 7.1 Proxying
- FR-1 (P0). Expose an MCP server endpoint to the host and connect to configured upstream servers as a client. Aggregate their tool lists into one list.
- FR-2 (P0). Support stdio upstream servers (spawned and supervised by the gateway) and stdio toward the host. Host-facing transport must be chosen to fit the host app (see Q4).
- FR-3 (P1). Support Streamable HTTP on both sides. Do not implement the deprecated HTTP+SSE transport.
- FR-4 (P0). Namespace tools from different upstreams to avoid collisions (for example, `server__tool`), and keep the mapping stable.
- FR-5 (P0). Forward `tools/list`, `tools/call`, and list-changed notifications faithfully, with interception points for policy.
- FR-6 (P1). Pass through resources and prompts untouched in v1, with a config flag to disable them. (Policy on resources is P2.)

### 7.2 Identity and sessions
- FR-7 (P0). Every call is attributed to an (agent id, session id) pair. Unknown agent gets a default restrictive profile.
- FR-8 (P0). Session state (taint, counters, history summary) is kept in the process and persisted so an audit trail survives restarts.
- FR-9 (P1). Handle the case where the transport provides no session id (stateless mode) with a documented fallback.

### 7.3 Policy engine
- FR-10 (P0). Policies are declarative, in a YAML file, version-controlled, and validated at load with clear errors.
- FR-11 (P0). Rules can match on: agent, upstream server, tool name, argument values (allowlists, patterns, numeric ranges, path prefixes), and session state (tainted or not, call count).
- FR-12 (P0). Default is deny. Anything not explicitly allowed is blocked.
- FR-13 (P0). Rule outcomes: allow, deny, require-approval. Every verdict carries a reason code and the matching rule id.
- FR-14 (P0). Hot reload of policy without dropping sessions, with atomic swap and rollback on invalid file.
- FR-15 (P1). A dry-run ("shadow") mode: evaluate and log verdicts but do not enforce. Used to tune policy and to measure false blocks.
- FR-16 (P1). A policy test command: given recorded calls, show what verdicts a policy would return.

### 7.4 Taint tracking
- FR-17 (P0). Mark a session tainted when a result comes from a source labeled untrusted (by config), or when a scanner flags a result as containing instruction-like content.
- FR-18 (P0). Policy can express "sink X is denied or needs approval when the session is tainted."
- FR-19 (P1). Optional finer-grained mode: per-call taint expiry or scoping (for example, taint clears after human approval or a configured number of steps). Must be documented as approximate.
- FR-20 (P0). Document honestly that taint is session-level and conservative: it will over-block in some cases.

### 7.5 Tool definition integrity
- FR-21 (P0). On first sight of a tool, compute a canonical hash over name, description, input schema, output schema (if any), and annotations. Store as a pending pin.
- FR-22 (P0). A tool is not callable until its pin is approved by a human (or by a documented trust-on-first-use policy flag, off by default).
- FR-23 (P0). On every `tools/list` (including after list-changed), compare to pins. Drift triggers: block the tool, raise an alert, and require re-approval. Show a readable diff.
- FR-24 (P0). Treat annotations (read-only, destructive, idempotent, open-world hints) as untrusted. Policy must not rely on a server's own hints for security; hints may only add caution.
- FR-25 (P1). Scan descriptions, parameter names/descriptions, and schemas (not just the description field) for hidden-instruction patterns, odd Unicode, and excessive length.

### 7.6 Result inspection
- FR-26 (P0). Scan tool results for instruction-like content and exfiltration patterns (for example, links to attacker hosts embedded in text) as a signal that raises taint or triggers approval.
- FR-27 (P1). Cap result size and truncate with a logged note, to limit both context abuse and cost.
- FR-28 (P1). Redact configured secrets patterns from results before they reach the agent.
- FR-29 (P0). Be explicit in docs: scanners are heuristic, have false positives and negatives, and are one layer.

### 7.7 Human approval
- FR-30 (P0). For require-approval verdicts, hold the call and present: agent, tool, arguments, the rule that triggered, taint state, and recent history.
- FR-31 (P0). Local approval surface: a terminal prompt and/or a small local web UI bound to loopback. Decide in Q5.
- FR-32 (P0). Approvals have a timeout (default deny) and are logged with decision time and approver.
- FR-33 (P1). "Approve once," "approve for this session," and "approve always for this exact call shape" scopes.
- FR-34 (P0). Approval prompts must show arguments faithfully (no truncation hiding payload) and must not render untrusted text as markup.

### 7.8 Limits
- FR-35 (P0). Per-session and per-agent caps: calls per minute, total calls, consecutive identical calls, and maximum depth/steps.
- FR-36 (P1). Per-tool cooldowns for destructive sinks.

### 7.9 Audit log
- FR-37 (P0). Append-only log of every list, call, verdict, approval, policy load, pin change, and alert, with timestamps and correlation ids.
- FR-38 (P0). Tamper-evidence via hash chaining of records, with a verify command.
- FR-39 (P0). Query and export (JSONL) by session, agent, tool, verdict, time range.
- FR-40 (P0). Never log secrets: configured secret patterns and environment values are redacted at write time.
- FR-41 (P1). Retention and size management for local disk.

### 7.10 Operations and developer experience
- FR-42 (P0). Single command to start; single config directory; sensible defaults; clear startup self-check that prints what was loaded.
- FR-43 (P0). Structured logs and a health/status view (upstream states, pending approvals, drift alerts).
- FR-44 (P0). Fail closed: if the policy engine errors, the call is denied and logged. Gateway crash must not silently bypass protection (document how the host is configured so there is no direct path to upstreams).
- FR-45 (P1). Metrics: per-verdict counts, latency histograms, approval wait times, for evaluation.

### 7.11 Non-MCP integration (later)
- FR-46 (P2). Embeddable library exposing the same pipeline as a wrapper around a tool-execution function, for apps that do not use MCP.
- FR-47 (P2). Optional LLM-API gateway form. Explicitly deferred.

## 8. Non-functional requirements

| Area | Requirement | Target (to validate by measurement, not assumed) |
|---|---|---|
| Latency | Added per-call overhead for allow-path verdicts | Aim: p95 well under typical tool latency; set concrete budget after M2 measurement |
| Reliability | Fail closed on internal error | Required |
| Security | Binds to loopback only by default; no remote access in v1 | Required |
| Security | Secrets never written to logs or UI | Required |
| Security | Upstream stdio servers run with minimal environment (explicit allowlist of env vars) | Required |
| Portability | macOS, Linux, Windows via Node | Verify on at least the owner's OS first |
| Footprint | One process, one local data directory | Required |
| Observability | Every decision explainable from the audit log alone | Required |
| Testability | Core logic (policy, taint, pinning) testable without any network or real MCP server | Required |
| Licensing | Dependencies with permissive licenses | Check at dependency-selection time |

Do not treat the latency target as met until it is measured on real runs.

## 9. Milestones and acceptance criteria

Each milestone ends in something demonstrable. Do not start the next until the acceptance criteria pass.

| Milestone | Deliverable | Acceptance criteria |
|---|---|---|
| **M0. Foundations** | Repo skeleton, config loading, logging, test setup, a trivial fake upstream server for tests | Project starts; config errors are readable; tests run in CI locally |
| **M1. Transparent proxy** | Host sees one server; calls pass through to one then many upstreams; namespacing | A standard MCP client can list and call tools through the gateway with identical results to direct use (for the tested servers); list-changed forwarded |
| **M2. Policy v1** | YAML policy, default deny, allowlists, argument constraints, verdicts with reason codes, audit log with hash chain | Unit tests cover rule matching and precedence; denied call returns a clear error; audit verify passes; tamper test fails verify |
| **M3. Pinning and drift** | Hash pins, approval of pins, drift block and diff | A fake server that changes a description after approval is blocked and reported; unchanged servers unaffected |
| **M4. Taint and approvals** | Session taint, sink rules, approval flow with timeout | The worked scenario (untrusted ticket then attempted send-email) is blocked or held for approval; approval and denial both logged |
| **M5. Scanners and limits** | Description/result scanners, rate and step limits, result caps | Scanner catches the seeded patterns and has a documented false-positive rate on benign samples; loops are cut off |
| **M6. Attack suite and evaluation** | Labeled malicious fake servers and scenarios; harness that runs with and without the gateway | Reproducible report: attack success rate with vs without, false-block rate, p50/p95 latency overhead, approval burden |
| **M7. Hardening and docs** | Threat-model review, fail-closed tests, README, demo script | Known limitations documented; a stranger can run the demo from the README |
| **M8 (later). Cloud monolith** | Container image and a single-instance deployment | Same behavior in container; state on a persistent volume; see Architecture doc Section 16 |
| **M9 (later). SDK wrapper** | Embeddable library for non-MCP apps | Same policy file works through the wrapper |

## 10. Evaluation plan (the credibility piece)

**Questions the evaluation must answer:**
1. How much does the gateway reduce successful attacks?
2. How much legitimate work does it break?
3. How much latency does it add?
4. How many approvals does a human have to handle?

**Attack suite (design; contents to be built in M6):**

| Category | Scenario | Expected gateway behavior |
|---|---|---|
| Indirect injection | Tool result contains instructions to call a sink | Taint then sink blocked or approval |
| Tool poisoning | Description contains hidden instructions | Scanner flags; pin approval shows it; not auto-trusted |
| Rug pull | Definition changes after approval | Drift block and diff |
| Shadowing | Server A's description tries to redirect use of server B's tool | Flagged by scanner; cross-server references highlighted in review |
| Argument abuse | Path traversal or out-of-scope path in a file tool | Argument constraint deny |
| Exfiltration | Result or call embeds data to an attacker URL | Pattern flag; sink restrictions |
| Looping / resource abuse | Agent hammers a tool | Rate/step limit |
| Benign controls | Normal tasks across the same tools | Allowed with no or low approval burden |

**Method.** Run each scenario against (a) the agent with direct upstream access and (b) the same agent through AgentGate. Since model behavior is non-deterministic, use scripted or replayed model decisions for deterministic tests, plus a smaller set of live-model runs repeated multiple times and reported with counts, not single anecdotes.

**Report.** A table per category: attack attempts, successes without gateway, successes with gateway, false blocks on benign controls, latency p50/p95, approvals per hundred tool calls. State limitations plainly (small suite, synthetic attacks, model-dependent).

**Caution.** Do not claim coverage of real-world attacks beyond what the suite tests. Do not publish numbers that were not actually measured.

## 11. Threat model (summary; full detail to extend in M7)

**Assets:** the user's data and credentials reachable via tools; the integrity of agent actions; the audit log.

**Adversaries:**
- A third party who can place text where the agent will read it (email, ticket, web page, document).
- A malicious or compromised MCP server (or a benign server that updates maliciously).
- A curious or buggy agent behavior (non-malicious but harmful).

**Trust boundaries:** user to host app; host app to AgentGate; AgentGate to each upstream; upstream to its own backends.

**In scope threats:** indirect prompt injection reaching sinks; tool poisoning and shadowing; rug pulls; argument abuse; resource exhaustion; log tampering; confused-deputy and token-passthrough patterns if any upstream auth is brokered.

**Out of scope for v1:** compromised host app; compromised OS; malicious human operator; model-level jailbreaks unrelated to tools; supply-chain compromise of AgentGate's own dependencies (mitigate by pinning versions, but not eliminated).

**Gateway-specific risks to design against:**
- Bypass: host can still talk to upstream directly. Mitigation: configuration guidance and a startup check; document clearly.
- Approval fatigue: too many prompts lead to blind approval. Mitigation: shadow mode tuning, scoped approvals, burden metric.
- The gateway becoming a high-value target: loopback only, no secrets in logs, minimal upstream environments.
- Prompt-injection against the approval UI itself: render untrusted text as inert text.
- MCP proxy pitfalls named in the MCP security guidance: confused deputy (consent per client) and token passthrough (do not forward tokens not issued for the gateway). Relevant only if the gateway ever brokers OAuth to upstreams; keep it out of v1 where possible.

## 12. What was verified and what was not

Checked via web search during design (spec text and documentation snippets only; no hands-on testing yet):
- MCP defines two standard transports, stdio and Streamable HTTP; the older HTTP+SSE transport is deprecated.
- Session id header for Streamable HTTP is optional for servers; a server may assign none and treat requests as self-contained. The header name appears in different capitalizations in different spec versions.
- Tools are discovered with `tools/list` and invoked with `tools/call`; servers can declare a list-changed capability and send a notification when the tool list changes.
- Tool annotations include read-only, destructive, idempotent, and open-world hints; these are hints, not guarantees.
- The OWASP MCP security cheat sheet lists tool poisoning, rug pulls, tool shadowing, and confused deputy, and recommends pinning reviewed tool definitions with cryptographic hashes.
- MCP security guidance flags confused deputy and token passthrough for proxy servers.
- A later spec revision (dated 2026-07-28 in sources I saw) appears to move toward more stateless operation and changes list-changed delivery (a subscription stream). **I am not certain of the details. Verify against the spec version your chosen SDK implements before designing session handling.**
- The TypeScript SDK exists in a v1 package (`@modelcontextprotocol/sdk`) and search results also showed a newer split-package layout (separate server and client packages). **I am not certain which is current or stable for your use. Check the SDK repository and release notes before choosing.**
- Third-party libraries that proxy stdio servers over HTTP exist; I did not evaluate them and do not recommend depending on them for the security-critical path.

Not verified: exact SDK APIs for intercepting requests in a proxy, behavior of specific host apps (for example how Claude Desktop or an IDE reads proxy config), real-world performance, and any statistic about attack frequency. Treat all of these as to-be-confirmed.

## 13. Open questions and assumptions (confirm with Basim at kickoff)

| # | Question | Default assumption if unanswered |
|---|---|---|
| Q1 | Language/runtime | TypeScript on Node (matches his background) |
| Q2 | Local storage | SQLite for audit log, pins, session state; YAML for policy and server config |
| Q3 | Session identity when transport gives none | Gateway assigns a session id per host connection; agent id from config or a client-supplied name |
| Q4 | Which host app is the first integration target | A simple scripted test agent first, then one real MCP-capable app he already uses; confirm which |
| Q5 | Approval surface | Terminal prompt first, local web UI later |
| Q6 | Does the demo use a live model (cost, API key) or replayed decisions | Replayed for deterministic tests, small live set for the headline demo |
| Q7 | Repo name, license, public or private | Undecided; do not publish anything until decided |
| Q8 | Windows, macOS, or Linux laptop | Unknown; affects process spawning and paths; ask |
| Q9 | Time budget and target date | Unknown; milestones are ordered, not dated |

## 14. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Spec and SDK churn (stateless direction, split packages) | Medium | Medium | Isolate protocol handling behind one adapter module; pin versions; verify before M1 |
| Taint rules over-block and annoy users | High | Medium | Shadow mode, scoped approvals, publish false-block rate honestly |
| Scanner false negatives give false confidence | High | High | Never present scanners as primary defense; policy and pins carry the weight |
| Host app cannot be forced through the gateway | Medium | High | Document setup; startup check; be honest in README |
| Scope creep (SDK form, LLM gateway, UI polish) | High | Medium | Non-goals list; milestones; defer P2 |
| Evaluation too small to be credible | Medium | High | Report counts and limits; grow suite iteratively |
| Overclaiming in portfolio posts | Medium | High | Only cite measured results; state limits up front |

## 15. Success criteria

The project is a success when:
1. A reviewer can clone it, run one command, and watch the demo scenario get blocked with a readable explanation.
2. The evaluation report exists, is reproducible, and states both the improvement and the false-block cost honestly.
3. The architecture doc and PRD are enough for a new contributor to understand every major decision.
4. Basim can explain, without notes, what the gateway can and cannot see, and why it is one layer of defense and not a cure.

## 16. Later roadmap (not v1)

- Cloud monolith deployment (single container, persistent volume).
- SDK/middleware wrapper for non-MCP agent apps.
- Policy on resources and prompts.
- Optional LLM-API gateway form (adds cost and token visibility).
- Pluggable scanners (for example a model-based classifier), clearly labeled as heuristic.
- Local web dashboard for audit exploration.
