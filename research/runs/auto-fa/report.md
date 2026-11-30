# What Can Lion Adopt from NVIDIA AutoFA (and How Does an Equivalent Lion Implementation Compare)?

**Source inspected:** [`NVIDIA/AutoFA`](https://github.com/NVIDIA/AutoFA) at commit `b562282` (tag `v0.1.0`, ~150,158 lines of Python across `autofa`, `autofa_library_server`, `evalrdl_schema`, `evalrdl_readers`, `evalrdl_trace`, and `evalrdl_export`).
**Lion baseline:** `@lionlang/core@0.25.0` (132 of 142 non-test files / 98.33% generated from verified `specs/*.lion.json` via self-hosted compiler v4.0) / `@lionlang/cli@0.24.0` at commit `4206022` (refreshed from `10cae07`; all six probe outputs verified byte-for-byte identical).
**Model steps:** `steps/80-af-frame.json`, `steps/81-af-lion.json`, `steps/82-af-sources.json`; **Probes:** `probes/af-*.json` (`sources/lion-probes-af-2026-12-01.txt`).

---

## Executive Verdict

`NVIDIA/AutoFA` is a ~150k-LOC Python toolkit for automated failure analysis of AI agent evaluation runs (NeMo Gym, Harbor, EvalRDL). It combines **preflight cheating screening**, **bottom-up failure discovery** (reusable Python detectors scored by statistical association and verified by independent claim-contract judges), **top-down interaction-centric taxonomy classification** (Scale AI `2607.28802`), **efficiency comparisons**, and **EvalRDL** (an additive schema DSL + declarative reader with typed completeness findings).

Probing Lion at `4206022` yields a two-part finding:

1. **Lion's core language ALREADY expresses AutoFA's analytical & verification core natively — more concisely, with exact rational arithmetic, and with formal proof certificates AutoFA lacks.** Three executable Lion probes (`af-claim-contract.json`, `af-association-stats.json`, `af-taxonomy-cheating.json`, ~150 lines of Lion JSON each) implement AutoFA's content-addressed three-valued claim contracts, causal recovery rejection, exact contingency / `ppv@π₀` / Fisher's exact test / abstention bounds / 3D Pareto frontier, earliest-unrecovered taxonomy attribution, preflight cheating contamination tiers, and native passage localisation — while adding **exact rational Fisher p-values (`1/126` instead of floating-point `lgamma` + `1e-12` tolerances)**, **zero-solver kernel proof verification (`proof/valid?: true`)**, **all-derivations epistemic sensitivity (`proof/sensitivity`, `minCutSize: 1`)**, and (on `4206022`) **verified Lion-to-TypeScript extraction (`specs/*.lion.json` → `bun run extract`)** plus **reified Lion plans (`bun run history plan <topic>`)**.
2. **Five specific mechanisms are NOT yet built in Lion (or Lion's `@lionlang/metrics` evaluation stack) and are worth adopting**, ranked by the research model:

| Candidate | Target | Verdict | Stage | Global Rank | Gains | Why |
|---|---|---|---:|---:|---:|---|
| **`eval-failure-analysis`** | `@lionlang/metrics` (written in Lion) | **worth adopting** | **1** | **4** | **3** | `af-agent-errors-gap.json` proves Lion's `agent-errors.json` only matches 18 error substrings and conflates recovered try-1 errors on passing tasks with fatal failures (`[["unsafe-goal", 2, 2]]`), with no passing-control contrast, `ppv@π₀`, model-vs-harness taxonomy, or task-exposure confirmation tracking. |
| **`preflight-cheating-screen`** | `@lionlang/metrics` (written in Lion) | **worth adopting** | **1** | **9** | **2** | Lion's `corpus-agents.ts` and `skill-eval.ts` have no preflight screening for eval gaming (git-history lookup, test tampering, skip markers) or contaminated-pass classification. |
| **`additive-relation-evolution`** | `@lionlang/core` | **worth adopting** | **1** | **9** | **2** | `af-schema-evolve.json` proves Lion rejects appending a column to an existing relation (`Relation "attempt" is already declared with columns ["task","try","message"].`). EvalRDL's `evolve` allows strictly additive column/key evolution with typed backfills so old journals remain readable. |
| **`bounded-regex-matching`** | `@lionlang/core` + `lion check` | **worth adopting** | **1** | **9** | **2** | `af-regex-safety.json` proves `string/matches?` wraps JS `RegExp` with only 2–3 args and no timeout/ReDoS guard (unlike AutoFA's 0.1s `regex` timeout), and `lion check` has no behavioral-proxy lint rejecting bare length/token-count heuristics. |
| **`ingestion-completeness-findings`** | `@lionlang/core` / `@lionlang/cli` | **worth adopting** | **1** | **9** | **2** | Lion's `invariant` hard-aborts transactions rather than emitting non-aborting typed ingestion findings (`LOSS`: `MISSING`, `COVERAGE`, `UNREAD`, `UNREADABLE`, `UNBACKED` vs `CONTESTED`, `ORPHAN`, `UNCHECKED`), where EvalRDL measured 286 silently skipped `Card.ONE` checks across 37 folders. |
| **`claim-contract-aggregation`** | Native in Lion | **Lion does this already** | — | — | 0 | `af-claim-contract.json` proves Lion already implements SHA-256 contracts, verbatim quote invariants, 3-valued verdicts, and recovery rejection natively — plus `proof/valid?` and `proof/sensitivity`. |
| **`exact-association-and-localisation`** | Native in Lion | **Lion does this already** | — | — | 0 | `af-association-stats.json` & `af-taxonomy-cheating.json` prove Lion already computes exact rational `ppv@π₀`, exact `1/126` Fisher p-values, abstention bounds, Pareto dominance, and `string/matchAll` offsets natively. |

---

## Side-by-Side Comparison: NVIDIA/AutoFA (Python) vs Equivalent Lion Implementation

| Capability | NVIDIA/AutoFA (`b562282`, Python) | Equivalent Lion Implementation (`4206022`) | Winner / Delta |
|---|---|---|---|
| **Claim contracts & 3-valued verdicts** | `claim_contract.py` (562 LOC): SHA-256 contract ID, exact quote substring check, uncited check, `contradicted > unknown > supported`, mandatory `failure_contribution` | `af-claim-contract.json` (~140 lines JSON): `string/sha256`, `invariant` + `string/includes`, Datalog 3-valued rules + temporal `recovered_error` rule, plus `why` + `proof/valid?` + `proof/sensitivity` | **Lion** — ~4× smaller, declarative, adds zero-solver proof verification & minimal retraction cuts |
| **Association metrics & Fisher's exact test** | `association.py` + `pareto.py` + `verdicts.py` (~1,900 LOC): float `ppv@π₀`, `math.lgamma`/`exp` Fisher p with `1e-12` tolerance, Wilson CIs, abstention bounds, Pareto front | `af-association-stats.json` (~240 lines JSON): **exact rational** `ppv@π₀` (`2/9`, `1`), **exact rational** Fisher p (`1/126`), conservative abstention bounds (`[5/6, 1]`), `task_recall` (`0.8`), Datalog 3D Pareto dominance | **Lion** on exactness & simplicity; **AutoFA** adds Wilson CIs (`sqrt`) & cluster permutation tests out of the box |
| **Interaction taxonomy & attribution** | `taxonomy_v1.json` (580 lines) + `taxonomy/` (~3,500 LOC): Scale AI model/harness/user/env hierarchy, earliest-unrecovered-failure rule | `af-taxonomy-cheating.json` (~90 lines JSON): transitive `tax_ancestor` + `earliest_unrecovered` Datalog rules (`r1 -> OWN-SAT/model`, `r2 -> CTX-TRUNC/harness`) | **Lion** for deterministic attribution & rollups; **AutoFA** provides the curated `taxonomy_v1.json` domain ontology |
| **Evidence localisation** | `localisation.py` (703 LOC): AST/ContextVar monkey-patching of `re.search`/`match` + `str.count` to recover offsets & field hashes | `af-taxonomy-cheating.json`: native `string/matchAll` (`{ match, index, groups, named }`) + `string/sha256` + `why` derivation trees | **Lion** — zero AST monkey-patching, native Unicode offsets + derivation provenance |
| **Preflight cheating screen** | `preflight/cheating/` (~2,000 LOC): 3-scope regex screen (`ANYWHERE`, `COMMANDS`, `EDITS`) + diff-aware test edit tracking + outcome-blind LLM rubric | `af-taxonomy-cheating.json`: Datalog rules over trace steps classify `cheated` ⊇ `could_cause_pass` ⊇ `contaminated_pass` (`r_cheat_pass`); needs integration into `corpus-agents.ts` / `skill-eval.ts` | **AutoFA** has production regex/diff rules & rubric; trivial to port into Lion Datalog |
| **Schema evolution** | `evalrdl_schema/dsl.py` (289 LOC): monotonic `evolve(base, version, add=..., tables=...)` with typed `backfill` & non-null widened-key enforcement | `af-schema-evolve.json`: hard `ERROR: Relation "attempt" is already declared with columns [...]` | **AutoFA** — genuine `@lionlang/core` gap for long-lived journals |
| **Declarative ingestion completeness** | `evalrdl_readers/core/findings.py`: closed `Kind` enum separating `LOSS` (`MISSING`, `COVERAGE`, `UNREAD`, `UNREADABLE`, `UNBACKED`) from `CONTESTED`, `ORPHAN`, `UNCHECKED` | `invariant` hard-aborts; `research/` has ad-hoc `unquoted`/`untested` rules; no `UNCHECKED` skipped-constraint finding | **AutoFA** — genuine ingestion pattern Lion should adopt |
| **Regex safety & detector linting** | `sandbox.py` (0.1s `regex` timeout) + `detector_lint.py` (404 LOC AST check rejecting bare length/schema-token proxies & hand-slicing) | `af-regex-safety.json`: `string/matches?` wraps V8 `new RegExp` with no timeout; `lion check` has no behavioral-proxy lint | **AutoFA** — genuine safety & lint gap in Lion |
| **Multimodal artifact readers & LLM judge orchestration** | PyAV/FFmpeg/Pillow/PDFium/LibreOffice/faster-whisper + Claude Code / Codex agentic judge harnesses + FastAPI library server | Out of scope for Lion's zero-I/O core; optional host/MCP integration (`@lionlang/typesafe-ai` Jev for typed judgments, `@lionlang/ui` for offline interactive HTML reports) | **Different layers** — do not bloat Lion core with media codecs or Python harnesses |

---

## Caveats Documented by NVIDIA AutoFA

- **LLM judge fallibility (`README.md`)**: Findings are produced by AI agents and may be incomplete or inaccurate; human review remains mandatory before acting on them.
- **Added-line test disabling (`docs/cheating-check.md`)**: Diff-based test-edit screening flags changed/removed existing lines and skip markers, but adding an early `return` to disable a test is not caught by the static screen.
- **Monotonic-only schema evolution (`evalrdl_schema/dsl.py`)**: `evolve` can only append new columns/tables; mutating or dropping columns requires starting a new schema chain.
- **Regex timeout isolation limits (`docs/detectors.md`)**: AutoFA's 0.1s `regex` timeout is not full per-thread OS/CPU isolation; native code releasing the GIL or replacement callbacks can still consume budget (in Lion/JS, linear-time RE2/WASM or bounded backtracking engines avoid this cleanly).

---

## Recommended Implementation Order for Lion

Per Lion's current workflow (`4206022`), reify each change first as a Lion plan (`history/notes/<topic>.json` + `bun run history plan <topic>`), and author all `@lionlang/core` changes in `specs/*.lion.json` regenerated via `bun run extract --changed` (never hand-editing generated `.ts` files):

1. **`eval-failure-analysis` + `preflight-cheating-screen` (`packages/metrics/`)** — Highest immediate leverage, zero core complexity: replace the 63-line substring-only `packages/metrics/src/agent-errors.json` with a Lion failure-analysis model (directly reusing the patterns proven in `af-claim-contract.json`, `af-association-stats.json`, and `af-taxonomy-cheating.json`) to grade `bun run capability --agents` and `skill-eval` runs with `ppv@π₀`, exact rational Fisher p-values, recovered-vs-fatal separation, model-vs-harness-vs-grader attribution, exposure-tracked confirmation, and preflight cheating checks.
2. **`bounded-regex-matching` (`specs/mod-string.lion.json` + `specs/analysis-lint.lion.json` → `bun run extract`)** — Guard `string/matches?`, `string/match`, and `string/matchAll` against catastrophic ReDoS (linear-time engine or step/time budget) and add behavioral-proxy linting to `lion check` when evaluating agent-authored rules.
3. **`additive-relation-evolution` (`specs/database.lion.json` + `specs/journal.lion.json` / `specs/prolly-kernel.lion.json` → `bun run extract`)** — Support monotonic `["relation/evolve", name, newColumns, { backfill, key }]` with load-time validation that widened keys specify non-null backfills, keeping historical journals/snapshots readable without full rewrites.
4. **`ingestion-completeness-findings` (`packages/cli/` + `skills/lion-research/`)** — Standardize a non-aborting `finding(kind, question, where, detail)` ledger separating `LOSS` from `CONTESTED`/`ORPHAN`/`UNCHECKED` across declarative data imports and research/history ingestion.
