# `@lionlang/agent`

A declarative, durable AI agent harness built on Lion's reactive Datalog engine (`behavior = rules(facts)`), incremental WAL journal, and Effect-native effect reconciler, with an OpenTUI terminal shell.

## Architecture

- **`src/harness.json`** — Pure, zero-I/O Lion JSON atom graph defining:
  - Append-only durable relations (`message`, `compaction`, `tool_request`, `tool_result`, `reasoning_trace`, `usage_log`, `tool_output_spill`, `context_omit`, `context_replace`, `overflow_compaction_requested`, `act_done`, `act_failed`, `config`, `policy_blocked_prefix`, `policy_blocked_command`), Global Workspace codelet relations (`codelet_fact`, `codelet_reflex`, `codelet_reflex_disabled`), and structured memory ontology (`agent_note`, `agent_decision`, `supersedes`, `active_decision`).
  - Incrementally derived reactive state: `compaction_cutoff`, curated `active_message` (projecting through `context_omit`/`context_replace` over immutable L2 `message`), `dangling_curated_tool`, `active_reasoning_trace`, `dangling_tool_call`, `active_tokens`, `needs_compaction` (`threshold` or `overflow_only` mode), `pending_tool`, `unsafe_tool_request` (blocking forbidden paths and shell command fragments), `safe_pending_tool`, `codelet_reflex_blocked`, `pending_codelet_reflex`, `safe_pending_codelet_reflex`, `needs_inference`, and `agent_phase` (`idle` | `compacting` | `tooling` | `reflexing` | `inferring`).
  - Derived `want_act(id, kind, payload)` effect proposals (`compact`, `tool`, `codelet`, `infer`) guarded by hard Lion `invariant`s that forbid unsafe tool execution, blocked codelets, and unpaired tool-call context omission (`dangling_curated_tool`), and prevent inference while compaction, safe tools, or safe codelet reflexes are pending.
- **`src/models.ts`** — Unified AI SDK v7 (`ai@7`, `@ai-sdk/subquadratic@3`, `@ai-sdk/fireworks@3`) provider adapters:
  - Strict-mode `AGENT_TOOL_SCHEMAS` exposing all 15 always-available in-memory tools (including `lion-eval`, `context-curate`, `memory-query`, `log-*`, and `sessions-*`), opt-in `SHELL_EXEC_TOOL_SCHEMA`, capability-tier profiles (`AGENT_TIER_PROFILES`: `frontier-minimal` vs `guided-scaffold`), concise descriptive `DEFAULT_AGENT_SYSTEM_PROMPT`, and tail-positioned `formatResourceMeterLine` (preserving byte-0 KV prompt-cache prefix stability and omitting `$` when pricing is unknown).
  - `createSubqModelAdapter` for SubQ Savant (`subq-savant-1.4` pinned to its separate rate-limit pool) with prefix-stable `instructions`, paired `tool_calls`/`tool_call_id` + synthetic policy-denial replies, opaque `rt1.*` encrypted `reasoning_content` pass-through, Effect `Semaphore` concurrency caps (`<= 10` requests, `<= 5M` concurrent input tokens), jittered exponential backoff (`429`/`502`/`503`/`504`/`529`), `finish_reason="length"` recovery, and `reasoning_effort: "low"` compaction.
  - `resolveAgentModelFromEnv` auto-selects SubQ Savant (`frontier-minimal`, `overflow_only`, `compactThreshold: 256_000`, `contextLimit: 200`) when `SUBQ_API_KEY` / `SUBQUADRATIC_API_KEY` or `LION_AGENT_PROVIDER=subq` is set, falling back to Fireworks (`guided-scaffold`, `threshold`, `compactThreshold: 4000`, `contextLimit: 40`), with explicit `LION_AGENT_TIER` override.
- **`src/runtime.ts`** — Effect-native `AgentHost` pairing `JournaledDatabase` with `@lionlang/core/logic/reconcile`:
  - Injectable `ModelAdapter`, optional `CodeletAdapter`, optional env-scrubbed `ShellAdapter` (`createNodeShellAdapter`, `filterShellEnv`), and `WorkspaceAdapter` (`createNodeWorkspace` for real `fs`, `createMemoryWorkspace` for virtual/sandboxed workspaces).
  - Uniform head+tail middle truncation (`truncateMiddleWithSpill`) with FIFO-bounded `tool_output_spill` storage across all tools including `read-file`, declarative `curateContext` / `requestOverflowCompaction`, and `getResourceMeter()`.
  - Deterministic priority-sorted `codelets` delivery (`codelet_fact`) into `ModelAdapter.generate`, with advisory-only `codelet` reflex notes (`agent_note`, never mutating `agent_decision`).
  - Epoch-frozen L0 memory snapshots + mid-epoch deltas for KV prompt-cache prefix stability, plus `getUsageSummary()` over durable `usage_log` facts.
  - Counterfactual `previewNextActs` via Lion's `assuming`.
  - Bounded sliding-window `getContext(limit)` queries over `active_message` + latest compaction summary.
  - Copy-on-write subagent branching via `forkSubagent` / `mergeSubagent`.
  - Formal `verifyContract()` proof via Lion's `proof/refines`, certifying that the 5-phase reactive harness (including `transient_retry`) refines the abstract external `ready <-> busy` contract.
- **`src/agent.json` & `src/index.ts`** — OpenTUI interface driven directly by `LionHost.submitUserMessage`, with zero mutable conversation arrays in UI code.

## Environment Variables

- `SUBQ_API_KEY` (or `SUBQUADRATIC_API_KEY`) — Enables SubQ Savant (`subq-savant-1.4`) automatically.
- `LION_AGENT_PROVIDER` — Optional override: `"subq"` or `"fireworks"`.
- `SUBQ_MODEL_ID` — Optional model ID override (default `subq-savant-1.4`).
- `SUBQ_REASONING_EFFORT` — Optional session reasoning effort: `"low" | "high" | "max"` (default `"high"`).
- `FIREWORKS_API_KEY` / `FIREWORKS_MODEL_ID` — Fireworks fallback configuration.

## Commands

```bash
bun install
bun run dev
bun run test
```
