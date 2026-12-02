# `@lionlang/agent`

A declarative, durable AI agent harness built on Lion's reactive Datalog engine (`behavior = rules(facts)`), incremental WAL journal, and Effect-native effect reconciler, with an OpenTUI terminal shell.

## Architecture

- **`src/harness.json`** — Pure, zero-I/O Lion JSON atom graph defining:
  - Append-only durable relations (`message`, `compaction`, `tool_request`, `act_done`, `act_failed`, `config`, `policy_blocked_prefix`), Global Workspace codelet relations (`codelet_fact`, `codelet_reflex`, `codelet_reflex_disabled`), and structured memory ontology (`agent_note`, `agent_decision`, `supersedes`, `active_decision`).
  - Incrementally derived reactive state: `compaction_cutoff`, `active_message`, `active_tokens`, `needs_compaction`, `pending_tool`, `unsafe_tool_request`, `safe_pending_tool`, `codelet_reflex_blocked`, `pending_codelet_reflex`, `safe_pending_codelet_reflex`, `needs_inference`, and `agent_phase` (`idle` | `compacting` | `tooling` | `reflexing` | `inferring`).
  - Derived `want_act(id, kind, payload)` effect proposals (`compact`, `tool`, `codelet`, `infer`) guarded by hard Lion `invariant`s that forbid unsafe tool or blocked codelet execution and prevent inference while compaction, safe tools, or safe codelet reflexes are pending.
- **`src/runtime.ts`** — Effect-native `AgentHost` pairing `JournaledDatabase` with `@lionlang/core/logic/reconcile`:
  - Injectable `ModelAdapter`, optional `CodeletAdapter`, and `WorkspaceAdapter` (`createNodeWorkspace` for real `fs`, `createMemoryWorkspace` for virtual/sandboxed workspaces).
  - Deterministic priority-sorted `codelets` delivery (`codelet_fact`) into `ModelAdapter.generate`, with advisory-only `codelet` reflex notes (`agent_note`, never mutating `agent_decision`).
  - Counterfactual `previewNextActs` via Lion's `assuming`.
  - Bounded sliding-window `getContext(limit)` queries over `active_message` + latest compaction summary.
  - Copy-on-write subagent branching via `forkSubagent` / `mergeSubagent`.
  - Formal `verifyContract()` proof via Lion's `proof/refines`, certifying that the 5-phase reactive harness refines the abstract external `ready <-> busy` contract.
- **`src/agent.json` & `src/index.ts`** — OpenTUI interface driven directly by `LionHost.submitUserMessage`, with zero mutable conversation arrays in UI code.

## Commands

```bash
bun install
bun run dev
bun run test
```
