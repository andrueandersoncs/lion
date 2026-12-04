# `@lionlang/agent`

A declarative, durable AI agent harness built on Lion's reactive Datalog engine (`behavior = rules(facts)`), incremental WAL journal, and Effect-native effect reconciler, with an OpenTUI terminal shell.

## Architecture

- **`src/harness.json`** — Pure, zero-I/O Lion JSON atom graph defining:
  - Append-only durable relations (`message`, `compaction`, `tool_request`, `tool_result`, `reasoning_trace`, `usage_log`, `tool_output_spill`, `system_prompt`, `tool_schema`, `subagent_run`, `meta_optimization_run`, `context_omit`, `context_replace`, `overflow_compaction_requested`, `act_done`, `act_failed`, `config`, `policy_blocked_prefix`, `policy_blocked_command`, `policy_blocked_tool`), Global Workspace codelet relations (`codelet_fact`, `codelet_reflex`, `codelet_reflex_disabled`), and structured memory ontology (`agent_note`, `agent_decision`, `supersedes`, `active_decision`).
  - Incrementally derived reactive state: `compaction_cutoff`, curated `active_message` (projecting through `context_omit`/`context_replace` over immutable L2 `message`), `turn_history` (joining messages with emitted tool counts), `turn_tool_step_count` and `tool_step_limit_exceeded` (actively enforcing `config("max_tool_steps", N)` per user turn), `dangling_curated_tool`, `active_reasoning_trace`, `dangling_tool_call`, `active_tokens`, `needs_compaction` (`threshold` or `overflow_only` mode), `pending_tool`, `unsafe_tool_request` (blocking forbidden paths, shell command fragments, per-fork `policy_blocked_tool` least-privilege tool denials, and over-cap `max_tool_steps`), `safe_pending_tool`, `codelet_reflex_blocked`, `pending_codelet_reflex`, `safe_pending_codelet_reflex`, `needs_inference`, and `agent_phase` (`idle` | `compacting` | `tooling` | `reflexing` | `inferring`).
  - Derived `want_act(id, kind, payload)` effect proposals (`compact`, `tool`, `codelet`, `infer`) guarded by hard Lion `invariant`s that forbid unsafe tool execution, blocked codelets, and unpaired tool-call context omission (`dangling_curated_tool`), and prevent inference while compaction, safe tools, or safe codelet reflexes are pending.
- **`src/runtime-kernel.ts`** (extracted from `specs/agent/runtime-kernel.lion.json` with 10 kernel-checked Lion theorems) — Verified pure guards for token estimation, middle truncation, shell opt-in, compaction thresholds, `isBudgetPoolExceeded`, `canSpawnSubagentDepth`, `isToolStepLimitExceeded`, `shouldEmitContextWindowWarning`, and `hookEffectPrecedenceRank`.
- **`src/governance.ts`** (extracted from `specs/agent/governance.lion.json`, alongside `src/replay.ts`, `src/context-helpers.ts`, `src/meta-optimize.ts`, and `src/model-helpers.ts` from `specs/agent/*.lion.json`) — Governance, lifecycle hooks, structured input rendering, and ATIF export primitives:
  - Tree-wide atomic `BudgetPool` (`createBudgetPool`) enforcing shared cost/call caps across parent + subagent trees, fail-closed `ModelPricingUnavailableError` when cost-capped pricing is unknown, uncatchable `steers`-marked `BudgetPoolExhaustedError` / `RecursionLimitError` / fatal `HookAbortError`, and tail-only low-budget warnings.
  - Order-independent composable `AgentHook` / `HookEffect` pipeline (`composeHookEffects`, `runHooksForStage`) across `LLMQuery*`, `ToolExec*`, and `SubagentInvoke*` spans with verified `abort > raise > return > continue` precedence and explicit conflict detection (`InvalidEffectError`, `ReturnValueConflictError`, `LLMResponseConflictError`, `BlackboardWriteConflictError`).
  - Secret-redacting bounded `renderStructuredInput` and lossless `ATIF-v1.6` trajectory export (`exportAtifTrajectory`).
- **`src/models.ts`** — Unified AI SDK v7 (`ai@7`, `@ai-sdk/subquadratic@3`, `@ai-sdk/fireworks@3`) provider adapters and replay tooling:
  - Strict-mode `AGENT_TOOL_SCHEMAS` exposing all 16 always-available in-memory tools (including `subagent-invoke`, `lion-eval`, `context-curate`, `memory-query`, `log-*`, and `sessions-*`), opt-in `SHELL_EXEC_TOOL_SCHEMA`, capability-tier profiles (`AGENT_TIER_PROFILES`: `frontier-minimal` vs `guided-scaffold`), concise descriptive `DEFAULT_AGENT_SYSTEM_PROMPT`, and tail-positioned `formatResourceMeterLine` + `tailWarnings` (preserving byte-0 KV prompt-cache prefix stability and omitting `$` when pricing is unknown).
  - `createRecordingModelAdapter`, prefix-resumable `createReplayModelAdapter` (canonical SHA-256 request fingerprinting, wildcard `"*"` journal/ATIF replay support with `strictHashes` opt-in, `stopAtStep` live handoff, `ReplayDriftError` / `switch-to-live` drift handling), plus lossless `extractRecordedTurnsFromJournal`, `atifToRecordedTurns`, and `diffAtifTrajectories`.
  - `createSubqModelAdapter` for SubQ Savant (`subq-savant-1.4` pinned to its separate rate-limit pool) with prefix-stable `instructions`, paired `tool_calls`/`tool_call_id` + synthetic policy-denial replies, opaque `rt1.*` encrypted `reasoning_content` pass-through, Effect `Semaphore` concurrency caps (`<= 10` requests, `<= 5M` concurrent input tokens), jittered exponential backoff (`429`/`502`/`503`/`504`/`529`), `finish_reason="length"` recovery, and `reasoning_effort: "low"` compaction.
  - `resolveAgentModelFromEnv` auto-selects SubQ Savant (`frontier-minimal`, `overflow_only`, `compactThreshold: 256_000`, `contextLimit: 200`) when `SUBQ_API_KEY` / `SUBQUADRATIC_API_KEY` or `LION_AGENT_PROVIDER=subq` is set, falling back to Fireworks (`guided-scaffold`, `threshold`, `compactThreshold: 4000`, `contextLimit: 40`), with explicit `LION_AGENT_TIER` override.
- **`src/runtime.ts`** — Effect-native `AgentHost` pairing `JournaledDatabase` with `@lionlang/core/logic/reconcile`:
  - Injectable `ModelAdapter`, optional `CodeletAdapter`, optional env-scrubbed `ShellAdapter` (`createNodeShellAdapter`, `filterShellEnv`), `WorkspaceAdapter`, `BudgetPool`, `AgentHook`s, `ContextWindowWarning`, Lion `returnSchema` / `validateReturn` bounded retry guard (`schema/fits?` + `schema/problems`), and `rejectFinishOnUnobservedOutput`.
  - Reified `system_prompt`, `tool_schema`, `turn_history`, `subagent_run`, and `meta_optimization_run` journal introspection readable via `lion-eval`, lossless `exportAtif()` / `exportReplayTurns()`, and unified JAZ telemetry (`budgetSnapshot`, `persistedHelperCount`, `subagentRuns`, `systemPromptEpoch`, `toolSchemaCount`) in `exportDiagnosticBundle()`.
  - Model-callable recursive `subagent-invoke` tool (with per-subagent `allowedTools` / `blockedTools` least-privilege scoping), `invokeSubagent`, bounded-concurrency `invokeSubagentsParallel` (order-preserving with fail-fast `steers` error propagation), `forkSubagent` / `mergeSubagent` over isolated CoW branches with per-fork model/prompt/schema/helper/tool-policy overrides and shared `BudgetPool` + `maxDepth` + concurrency semaphore, plus outer-package `makeAgentBindings(host)` (`agent/invoke`, `agent/query`, `agent/status`) strictly outside `@lionlang/core` and `safeStdlib`.
  - Guarded multi-round in-loop self-improvement via `metaOptimize` (and `consolidateMemory` / `listPersistedHelpers`): static pre-validation of candidate Lion `define` helpers (`analyze` + `lint` + throwaway CoW-fork dry-run before spending LLM tokens), multi-seed `roundsPerTask` evaluation with `requireNonRegressionPerSeed` / `minHeldOutPassRate` / `maxCostRatio` gates, automatic `meta_optimization_run` provenance logging on promotion, and immediate journal-driven `system_prompt` epoch resolution.
  - Uniform head+tail middle truncation (`truncateMiddleWithSpill`) with FIFO-bounded `tool_output_spill` storage across all tools including `read-file`, declarative `curateContext` / `requestOverflowCompaction`, and `getResourceMeter()`.
  - Deterministic priority-sorted `codelets` delivery (`codelet_fact`) into `ModelAdapter.generate`, with advisory-only `codelet` reflex notes (`agent_note`, never mutating `agent_decision`).
  - Epoch-frozen L0 memory snapshots + mid-epoch deltas for KV prompt-cache prefix stability, plus `getUsageSummary()` over durable `usage_log` facts.
  - Counterfactual `previewNextActs` via Lion's `assuming`, bounded sliding-window `getContext(limit)`, and formal `verifyContract()` proof via Lion's `proof/refines` certifying that the 5-phase reactive harness (including `invoke_subagent`, `return_schema_retry`, `budget_abort`, and `transient_retry`) refines the abstract external `ready <-> busy` contract.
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
