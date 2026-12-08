# User-Intent Trace Audit: Antigravity Agent Traces vs Live Lion Codebase

This report models the user's grounded engineering intent across all **210** Antigravity brain directories (**66** Lion primary conversations, **105** Lion subagent conversations, **2** non-Lion primary conversations excluded for privacy, **12** non-Lion subagent conversations excluded, **25** directories without transcripts, **125,540** JSONL lines scanned, **733** human user turns = **661** substantive + **72** ack/status) and compares that chronological Lion model against Lion's live repository at commit `7732a9e1`.

Every claim is persisted in Lion's single research model (`research/steps/20261208-160000-uit-frame.json`, `20261208-160001-uit-sources.json`, `20261208-160002-uit-lion.json`), backed by **12** deterministic offline live capability probes (`research/probes/capabilities/user-intent-trace-audit.json`), **10** kernel-verified formal proofs (`research/probes/uit-formal-proofs.json`, `proof/valid? = true`), and a **42/42** 4-level recursive define-then-enumerate comprehensiveness proof (`research/probes/uit-comprehensiveness-proof.json`, `comprehensive = true`, `unexamined_adoption = 0`).

## 1. Grounded Antigravity Trace Universe (Privacy-Filtered)

| Level / Stratum | Count | Disposition |
|---|---:|---|
| Brain directories total | 210 | Partitioned exhaustively (`66 + 105 + 2 + 12 + 25 = 210`, 0 unclassified) |
| Lion primary conversations | 66 | All 66 contain `<USER_REQUEST>` tags; 0 unlinked subagents |
| Lion subagent conversations | 105 | Browser/research workers spawned by Lion sessions |
| Non-Lion primary conversations | 2 | Excluded for privacy (zero private text archived) |
| Non-Lion subagent conversations | 12 | Excluded for privacy |
| No-transcript directories | 25 | Empty or artifact-only brain directories |
| Human user turns total | 733 | `661` substantive (read verbatim) + `72` ack/status (`661 + 72 = 733`) |

No API keys, bearer tokens, credentials, or non-Lion conversation contents appear anywhere in `research/sources/uit-*.txt`.

## 2. Five Chronological Intent Reversals (Why Static Scraping Fails)

Lion's temporal Datalog supersession model (`research/probes/uit-formal-proofs.json`) proves that naive flat keyword extraction produces **5** domain contradictions while chronological `supersedes` ordering resolves all **5** domains into **5** unique active `current_intent` directives with **0** ambiguities (`proof/valid? = true`):

1. **Agent runner & model policy:** `claude -p` (2026-11-26) -> `agy` (2026-12-04) -> ban on Claude Code and Claude models, Antigravity/agy and Gemini 4 Neon only (2026-12-05) -> maximum parallelism and Lion Agent runner with zero timeout (2026-12-08).
2. **Announcements & site navigation:** chat marketing materials (2026-12-04) -> live website blog posts only (2026-12-04) -> single consolidated `Updates` view covering blog, research, improvement, and changelog (2026-12-07).
3. **Landing page copy:** technical acronyms and feature counts (2026-12-02) -> plain English with acronyms and hardcoded numbers removed across the landing page; technical details reserved for documentation (2026-12-02).
4. **Autonomy, HITL & CLI surface:** staged HITL reviews and USD spend caps (2026-12-04) -> zero HITL with immediate merge to `main` (2026-12-05) -> selective UI/CLI-only video QA (2026-12-06) -> automatic memory storage without approval clicks, zero manual chore buttons, zero USD spend caps, and moving to Mission Control only with minimal `package.json` scripts (2026-12-07 to 2026-12-08).
5. **Backwards compatibility & consolidation:** no legacy code left behind (2026-12-04) -> one blessed way across all packages (2026-12-05) -> continuous zero-loss consolidation hill-climbing Power Density and unifying proof engines (2026-12-08) -> hard ban on backwards compatibility in `AGENTS.md` Goal #16 (2026-12-08).

## 3. Verified Aligned Baseline at `7732a9e1` (`Lion does this already`)

Live inspection confirms six user-intent pillars are already aligned and shipped (`uit-verified-aligned-user-intent-pillars`):

- **Max-parallelism Lion Agent defaults:** `packages/metrics/ops.ts` and `packages/metrics/worker.ts` default to `MAX_AUTO_WORKER_CONCURRENCY`.
- **Auto-land research charter with zero USD spend caps:** `research/charter.json` runs `branch_isolated_auto_land`, `allowAutoMergeToMain: true`, `autoPromoteToQueue: true`, with zero USD cent caps.
- **Plain-English landing page & `Updates` navigation:** `docs/index.html` links `Updates`, uses plain English and `npx skills add`, and omits Fold Map.
- **Core Typed Holes & solver parity:** `packages/core/src/evaluation/incomplete.ts`, e-graph saturation, and EPR `CounterSatisfiable` are live in `@lionlang/core`.
- **Rex Wave 5 streaming & federation:** `packages/rex/src/pty-stream-kernel.ts`, `pty-stream-transport.ts`, `federation-kernel.ts`, and `federation-registry.ts` are shipped.
- **Biome JSON exclusion & safe worker branch pruning:** `biome.jsonc` excludes `**/*.json` and `pruneSupersededWorkerBranches` guards active worktrees.

## 4. Live Codebase Divergences & Recommended Cleanup / Consolidation Roadmap

Every recommended option below adds **0** runtime bloat to `@lionlang/core` (the solver unification reduces core module fragmentation) and carries explicit caveats and mitigations (`unexamined_adoption = 0`):

| Stage | Candidate | Live Measurement at `7732a9e1` | Target Packages | Gate / Mitigation |
|---:|---|---|---|---|
| 1 | `uit-zero-compat-legacy-elimination` | **76** grandfathered unused kernel exports, **9** legacy tooling file ceilings, **46** frozen lessons in **421**-line `policy/friction.json` alongside **147** modular friction files, unused `LEGACY_UTC_SHIMS` (**0** step callers), **2** dead ops flags (`with-roadmap`, `autonomy`) + **3** redundant positive worker flags (`auto-push`, `drain-merge-queue`, `strict-procedure`), and **1,005** legacy `set-prop!`/`set-index!` calls in `specs/` (`[137, 1142]` total deletions/migrations) | `@lionlang/metrics`, `policy/`, `skills/lion-research/`, `specs/` | Single deterministic AST codemod + `bun run extract --check` + `bun run policy` + `bun run test` atomically |
| 1 | `uit-remove-legacy-claude-runner-paths` | `packages/metrics/src/agent-runner.ts` accepts `"claude"`; `specs/metrics/proc-eval-engine.lion.json` advertises `agy\|claude\|cmd` | `@lionlang/metrics`, `specs/metrics/` | Remove `"claude"` from internal worker/eval runners while keeping external user CLI hook adapters cleanly scoped |
| 1 | `uit-autonomy-loop-self-healing-closure` | Git-tracked `research/inbox.json` mutated by `research-runner.ts`; `qa-video-capture.ts` opens `file://` URLs causing **6** false-positive `qa-fix-*` tasks; `extractTaskIdFromMergeItem` ignores `mq-auto-` leaving **3** tasks quarantined (`[9, 14]` total anomalies including **5** HITL buttons); `hot-reload.ts` does not rebuild `dist/` on crash retries | `@lionlang/metrics` (inbox move active in `worker-1`) | Ephemeral `127.0.0.1:0` HTTP server in `try/finally`; runtime inbox state in `.cache/project-db` SQLite WAL |
| 1 | `uit-zero-hitl-ops-ui-and-command-parsimony` | **51** root `package.json` scripts (duplicates `bench`/`bwc`, `scale`/`scaling`, `capability`/`efficacy`); **5** residual HITL approval buttons (`approve-brief`, `approve-child`, `approve-proposal`, `deny-child`, `reject-proposal`) out of **58** buttons in `packages/metrics/ops/app.lion.json` | `package.json`, `@lionlang/metrics` (scripts coordinated with `#audit_cli_commands`) | Keep intent steering, QA video review, inspection, and emergency stops; remove manual operational approvals |
| 1 | `uit-autonomous-trace-memory-distillation` | **0** active Conductor trace-memory hooks in `packages/metrics/src/ops-zero-click-autonomy.ts` | `@lionlang/metrics`, `@lionlang/agent` | Filter strictly to Lion workspaces, skip non-Lion traces, scrub secrets before persistence, and apply chronological `supersedes` |
| 1 | `uit-live-docs-atlas-and-roadmap-truthfulness` | `packages/examples/capability-atlas.json` claims `11` blog posts (actual **114**), `457` history notes (actual **588**), `37` runs (actual **48**), `branch_isolated_hitl`, and `agy/claude/cmd workers`; open roadmap has **64** items with **10** unexamined and **17** lacking live probes | `packages/examples/`, `packages/site-runtime/`, `research/` | Generate `capability-atlas.json` during `bun run docs`; backfill read-only `repo/*` capability probes |
| 1 | `uit-core-solver-unification-and-monolith-extraction` | **31** proof/solver files in `packages/core/src/logic/` (**53,445** core LOC, **166**/**178** generated, **1,157** core host LOC); monorepo spec extraction is **722**/**786** (**91.86%** vs **96.67%** ceiling) leaving **64** host TS files (**25,267** LOC) and **7** host monoliths over **1,000** LOC (`[7, 38]` consolidation targets) | `@lionlang/core` specs, outer host packages (coordinated with `#start_mission_control`) | Gate every solver deletion on `bun run measure`/`bench`/`scale`, `proof/valid?` parity, and **0** dropped capabilities |
| 2 | `uit-continuous-intent-alignment-policy-gate` | Builds on Stage-1 legacy elimination and Claude runner removal to prevent regression | `policy/invariants/`, `@lionlang/metrics` | Scope checks strictly to live code, flag tables, and live atlas JSON (never immutable historical sources/notes) |

## 5. Assumptions Overturned by Live Evidence

1. **`uit-a-zero-legacy-claude-runner-paths` (overturned):** `agent-runner.ts` and `proc-eval-engine.lion.json` still accept legacy `claude` runner paths despite the 2026-12-05 ban.
2. **`uit-a-legacy-utc-shims-still-needed` (overturned):** `LEGACY_UTC_SHIMS` in `skills/lion-research/scripts/replay.mjs` has **0** callers across all `research/steps/`.
3. **`uit-a-capability-atlas-up-to-date` (overturned):** `packages/examples/capability-atlas.json` is stale across blog posts (**114**), history notes (**588**), research runs (**48**), charter mode, and worker runners.
4. **`uit-a-ops-ui-zero-hitl-buttons` (overturned):** `packages/metrics/ops/app.lion.json` still wires **5** manual HITL approval buttons (`approve-brief`, `approve-child`, `approve-proposal`, `deny-child`, `reject-proposal`).

## 6. Guardrails & Formal Verification Summary

- **Deferred (`defer (breaks composability)`):** `uit-backwards-compatibility-shims-and-aliases` — retaining deprecated flags, shims, and grandfathered lists breaks single-path semantics.
- **Deferred (`defer (high complexity)`):** `uit-flat-unversioned-trace-bag-without-supersession` — naive trace scraping yields **5** active domain contradictions.
- **Rejected (`conflicts with what Lion guarantees`):** `uit-antigravity-trace-scanner-in-core` — filesystem trace scanning and external git/Playwright checks violate `@lionlang/core`'s in-memory guarantee.
- **Kernel-certified proofs:** **42/42** recursive comprehensiveness items (`8` `proof/prove` theorems + `3` counterfactual `assuming` retraction checks) and **10/10** standalone formal proofs (`proof/valid? = true`).
