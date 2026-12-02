# What Can Lion Copy or Learn from Strata?

**Verdict:** Yes — Lion should adopt **12 mechanisms** from [Strata](https://strata-lang.dev/) ([`anonx3247/strata`](https://github.com/anonx3247/strata), commit `f9f945e`, v0.5.x lab + `SPEC.md` rebuild spec), **not** its binary file format. Weighing **16 mechanisms** against Lion at commit `c63bac9` (`@lionlang/core` 0.25.0, `@lionlang/cli` 0.24.0) with 7 executable Lion probes (`research/probes/st-*.json`) and a CLI/host capability probe (`research/probes/strata-cli/run.mjs`), Lion **already covers 3** of them (`exact-rationals`, `checked-proofs`, and `action-properties`, whose two-state `was` invariants were confirmed live and restated from `false` to `true`), **1 conflicts with Lion's core JSON guarantee** (`binary-ast-storage`), and **12 are worth adopting at Stage 1** directly on top of Lion's JSON AST and exact solver.

The core strategic insight is asymmetric: **Strata had to invent a proprietary binary AST format (`.strata`) to get agent-native structural views, typed holes, checked definition-level editing, semantic search, and AST 3-way merges — paying the steep cost of broken GitHub diffs, custom git drivers, and bootstrap migration pain. Lion's programs are *already* valid JSON ASTs.** Lion can copy every single one of Strata's AST-native agent workflows and verification ergonomics *without* abandoning JSON.

---

## 1. Model-Derived Verdicts & Ranking (16 Mechanisms Weighed)

All verdicts, standings, stages, caveats, and precedents below come directly from querying `research/model.json` (rebuilt cleanly from 105 steps; 1,988/1,988 quotes verified verbatim; 0 `unquoted` numbers; 0 unread claims).

### Worth Adopting (12 Candidates, all Stage 1)

| Global Rank | Candidate | Gains | Publishers | Status in Strata | Summary for Lion |
|---:|---|---:|---:|---|---|
| 4 | **`typed-holes-and-pending-edits`** | 3 | 1 | Shipped (v0.5.x) | First-class `["hole", "name", Schema]` expressions (`lion holes` listing goal schema, context, obligations), pending-change refactoring holes (`?pending_N` + `done`/`abort`), and AST merge-conflict holes (`?conflict_N`). |
| 4 | **`progressive-ast-views-and-slices`** | 3 | 1 | Shipped (v0.5.x) | `lion view --level 0/1/2` (map / interfaces+contracts / full source), `slice:Name` dependency slicing, default proof-hiding views with proof-preserving edits, and semantic `lion find` / `lion refs` with hash-stamped JSON-pointer locations (`DEF@HASH#/path`). |
| 4 | **`checked-structural-editing`** | 3 | 1 | Shipped (v0.5.x) | Atomic check-before-write `lion edit` by definition/relation/schema name (saving rejected agent edits to `.lion/rejected/` for repair), semantic `lion rename` / `lion move`, and 3-way JSON-AST structural merge. |
| 4 | **`solver-fuzzer-graduated-verdicts`** | 3 | 1 | Shipped (v0.5.x) | Graduated per-definition verdicts (`proven`, `fuzzed`, `failed`, `incomplete`, `assumed`) with `--require proven`, automatic builder-stepper & solver-seeded fuzzing fallback on undecided goals, and always-on runtime cross-checking of proven functions. |
| 4 | **`unsat-core-proof-replay-and-certificates`** | 3 | 1 | Cache shipped; replay & `--certify` trialed/spec'd | Content-addressed proof cache split by `code_hash` vs callee `interface_hash`, unsat-core proof replay (**13%** of full solver cost in lab trial #644), and standalone replayable release certificates (`--certify` / `check-certificate`). |
| 4 | **`trait-models-and-auto-mocks`** | 3 | 1 | Shipped (v0.5.x) | Automatic contract-and-model-driven mock generation restricted strictly to tests, deterministic auto-advancing `VirtualClock` for timeout tests, and static single-step `shared` interface checking against read-then-write races. |
| 12 | **`typeclass-law-bundles`** *(shared with `lean-prover`)* | 2 | **2** | Trait laws shipped; reusable caller laws in `SPEC.md` | Law-carrying algebraic bundles pairing user merge lambdas with machine-checked ACI proofs for `relation { merge }` and CALM sync. Corroborated independently by **Lean 4** and **Strata**. |
| 16 | **`verified-check-elision`** | 2 | 1 | Shipped (v0.5.x) | Site-keyed static elision of proven runtime contract/schema checks in compiled evaluation & extracted specs (with dual checked/unchecked entry points) plus optional background `--verify-alongside` hot-swapping. |
| 16 | **`spec-meaning-and-prose-claim-lints`** | 2 | 1 | `--claims` shipped; triviality in `SPEC.md` | Flag tautological postconditions implied by schemas alone (alongside Lion's existing unsatisfiable-premise `vacuous` flag) + `lion check --claims` linting informal prose invariants in descriptions/docs. |
| 16 | **`single-file-agent-onboarding-and-docs-cli`** | 2 | 1 | Shipped (v0.5.x) | Single-file CI-verified executable `Learn Lion in Y minutes` onboarding program, offline `lion doc` ending every stdlib entry with a measured `Cost: O(...)` clause, and built-in `lion skill install`. |
| 16 | **`hash-consed-smt-and-rlimit`** | 2 | 1 | `rlimit` shipped; hash-consing trialed | Deterministic resource-unit solver budgets (`rlimit` instead of wall-clock timeouts) for reproducible caching + hash-consed symbolic term arenas (**−44%** solver bytes in lab trial `smt-terms`). |
| 28 | **`resource-linearity`** | 1 | 1 | Shipped (trial #750/#771) | Static must-close linear resource checking in `lion check` rejecting unclosed branch paths, loop-body closes of outer handles, and use-after-close. |

### Already in Lion (3 Candidates — Confirmed by Live Probes at `c63bac9`)

| Candidate | Verdict | Proof at Commit `c63bac9` |
|---|---|---|
| **`action-properties`** | **Lion does this already** *(restated `false` → `true`)* | `st-contracts-blame.json` verified `["invariant", ["and", ["was", ["epoch", "?k", "?old"]], ["epoch", "?k", "?new"], ["number/lessThan", "?new", "?old"]], {"assert": "none"}]`: advancing `5 → 7` succeeds, regressing `7 → 4` fails atomically and rolls back. |
| **`exact-rationals`** | **Lion does this already** | `st-exact-and-calc.json` confirmed `0.1 + 0.2 == 0.3` (`true`) and exact JSON serialization refusal on `1/3` (`ArithmeticError: 1/3 is a fraction no decimal writes, so JSON cannot hold it`), matching Strata's `Real` + `Real.fits_double()`. |
| **`checked-proofs`** | **Lion does this already** | `st-exact-and-calc.json` verified `proof/calc` (`calcProved: true`, `calcValid: true`), alongside Lion's existing 26-certificate-kind zero-solver kernel `proof/valid?` — whereas Strata's v0.5.x still has no shipped proof kernel (`SPEC.md` plans `kernel_core`, 1,350 lines, proven on 41/41 LLM goals in a lab trial). |

### Rejected by Lion's Guarantees (1 Candidate — Passed Over)

| Candidate | Verdict | Reason & Detail |
|---|---|---|
| **`binary-ast-storage`** | **Conflicts with what Lion guarantees** | Fails `every program is valid JSON` (`strata-binary-format.txt`: *"Nothing else reads text, and a .strata file that holds text is refused."*). Passed over automatically by the research model. |

---

## 2. Prioritized Build Recommendations for Lion

If implementing from this run, group the 12 adoptable candidates into four high-leverage waves that align directly with Lion's JSON-AST and self-hosted `specs/*.lion.json` architecture:

### Wave 1 — Highest Leverage: Agent-Native JSON-AST Editing & Views
1. **`typed-holes-and-pending-edits`**: Add `["hole", "name"]` / `["hole", "name", Schema]` as a first-class Lion form recognized by `lion check` and `lion holes` (printing expected schema, in-scope bindings, and enclosing lambda/invariant obligations). Right now, `lion check` exits `0` with `[]` on `["hole", "refund_policy", "Cents"]` and crashes at runtime (`st-typed-hole.json`, `lion-host-st-2026-12-02.txt`). This unlocks Strata's strongest agent workflow: a frontier model writes schemas, contracts, and invariants with holes, and smaller models fill holes one by one.
2. **`progressive-ast-views-and-slices`**: Add `lion view --level 0|1|2`, `slice:Name`, `--proofs` toggle, and `lion find` / `lion refs` with hash-stamped JSON-pointer locations (`DEF@HASH#/body/1`) over Lion programs and `specs/*.lion.json`. Today Lion has `lion inspect` (database tables) and `lion diff`, but zero progressive code views or semantic reference search across JSON programs/specs.
3. **`checked-structural-editing`**: Add `lion edit` (atomic check-before-write replacement by definition/relation/rule/schema name, saving rejected JSON edits to `.lion/rejected/edit-N.json` so agents never lose work), `lion rename` / `lion move`, and a JSON-AST 3-way semantic merge driver.

### Wave 2 — Verification Robustness & Trustworthy Fallbacks
4. **`solver-fuzzer-graduated-verdicts`**: Today, on `x^3 + 2x = 12` (`st-undecided-no-fuzz.json`), Lion's exact solver throws a `LogicError` (`"The solver cannot reason about number/multiply of two unknowns"`) even though `x = 2` is a trivial counterexample (`brokenCubicAt2: true`). Add a unified `lion verify` / graduated verdict layer (`proven`, `fuzzed`, `failed`, `incomplete`, `assumed`) with `--require proven`, automatic builder+stepper & solver-seeded fuzzing when undecided, explicit `assumed` tracking for host functions, and always-on cross-checking of proven functions (`--cross-check 20`).
5. **`spec-meaning-and-prose-claim-lints`**: `st-vacuity-vs-trivial.json` proved Lion flags unsatisfiable preconditions (`vacuousFlag: true`), but gives `trivialProved: true, trivialHasTrivialFlag: false` on a postcondition (`x >= 1`) implied solely by the input schema (`Positive`). Add tautological-postcondition detection (to catch agents weakening specs to make proofs pass, Strata Issue #10) and `lion check --claims` over relation descriptions/docstrings (currently exits `0` with `[]` on `"Balance is always non-negative and never fails"`).
6. **`unsat-core-proof-replay-and-certificates`** + **`hash-consed-smt-and-rlimit`**: Split proof cache keys into `code_hash` (docs stripped) and callee `interface_hash`, store minimal unsat cores for fast replay (**13%** of full solver work with 0 fallbacks in Strata lab trial #644), replace wall-clock limits with deterministic resource budgets (`rlimit`), hash-cons symbolic solver terms (**−44%** solver bytes in Strata's `smt-terms` trial), and add standalone replayable `--certify` / `check-certificate` bundles.

### Wave 3 — Performance & Lawful Interfaces
7. **`verified-check-elision`**: `st-contracts-blame.json` and `specs/sf-lambda.lion.json` confirm Lion checks lambda parameter and return contracts at runtime on every call without static elision (`sf_lambda_has_proven_contract_elision: false`). Add **AST-site-keyed** (never name-keyed!) elision of statically proven schema/contract checks in `eval-compiled` and `bun run extract`, with dual checked/unchecked entry points. (Also finish the remaining `clef` contract-blame gap: `callerErr` and `calleeErr` in `st-contracts-blame.json` still omit both function and caller names inside the caught error message.)
8. **`typeclass-law-bundles`**: `st-laws-and-merge.json` proves Lion still rejects user-defined ACI merge lambdas in `relation { merge }` (`"a merge combines values with an aggregate, such as \"aggregate/sum\" or \"aggregate/min\""`) even though `proof/prove` already proves `capAdd` commutative (`commProved: true, commValid: true`). Both Lean 4 and Strata corroborate law-carrying algebraic interfaces; Strata's `SPEC.md` §8.4 additionally makes proven laws reusable facts for callers.
9. **`trait-models-and-auto-mocks`**: Pair Lion's host/capability interfaces with automatic contract-and-model-driven test mocks (strictly banned outside tests), deterministic auto-advancing `VirtualClock` for `time/` tests, and static single-step `shared` interface race checking.

### Wave 4 — Agent Onboarding & Resource Safety
10. **`single-file-agent-onboarding-and-docs-cli`**: Today `docs/llms.txt` is 17 KB (prose overview), `docs/llms-full.txt` is 550 KB (too huge for one-shot context), `stdlib_cost_big_o_clauses_in_llms_full: 0`, and `subcommand_doc` / `subcommand_skill` are `false`. Ship a single CI-executed `Learn Lion in Y minutes` JSON program, an offline `lion doc` CLI command with runtime-checked `Cost: O(...)` clauses on every stdlib function, and `lion skill install`.
11. **`resource-linearity`**: Add opt-in static must-close linear resource checking in `lion check` for host handles, streams, and transactions (`st-resource-linearity.json` currently passes `lion check` with `[]` despite forgetting to close `h` on the `else` branch).

---

## 3. Hard-Won Lessons & Failure Modes to Avoid (from Strata's `ISSUES.md`, `BUGS.md`, and 28 Lab Trials)

Strata's open post-mortems are as valuable as its features. Every caveat recorded in the model comes straight from Strata's own empirical failures:

1. **Never elide proven checks by check name — key by AST site (`strata-issues.txt` #1):** In Strata v0.5.x, codegen removed proven checks by check name rather than site, so one proven `"index in range"` check stripped *every* bounds check in the function.
2. **Never allow "default-to-yes" catch-all arms in checkers or provers (`strata-issues.txt` #2, Rebuild Rule 10):** Strata's prototype had `unify` returning `true` when fuel ran out, `implements` ending in `_ => true`, and missing-type goals turning into `"true"` and stripping runtime checks.
3. **Never trust committed verdict summaries without proof terms (`strata-verification-ref.txt`):** Strata v0.5.x's committed `strata.proofs` only recorded verdicts, not proofs, trusting whoever committed it; `SPEC.md` §8.7–8.8 demoted `strata.proofs` to a `.gitignore`d local cache and introduced replayable `NAME.certificate` bundles.
4. **Never store lowered cross-definition expansions in AST files (`strata-rebuild.txt`):** Storing record defaults and `{ ..r, f: v }` lowered went silently stale whenever a record gained a field. Keep sugar-to-core local to single definitions.
5. **Do not generate contract-derived state graphs eagerly (`strata-about.txt`):** Strata's trial took `211 s` and `3.5 GB` on a task queue with mostly unknown moves and was shut off.
6. **Do not emit SMT terms as concatenated strings (`strata-issues.txt` #6):** Branch merges doubled formula text and caused a `41 GB` build; hash-consed term arenas cut solver scripts by **44%** (`59.3 MB → 33.5 MB`) and CPU by `2.4×`.
7. **Keep fuzzers away from `extern`/capabilities and respect abstract invariants (`strata-verification-ref.txt`, `strata-bugs.txt`):** Strata's fuzzer built impossible `SortedSet { root: Leaf, size: -325 }` values (risking false counterexamples), and `mock Database` failed when capability traits had complex `match` postconditions.
8. **Skip Z3 `:pattern` triggers and Z3 `(Seq T)` for element-wise list properties (`strata-rebuild.txt` #665):** Z3 sequences cost `1.8×` instructions, doubled `unknown` probes, and broke termination on `92` std functions; encoder-side per-instance quantifier instantiation cut quantified probes from `2,597 → 86` and quantified obligation instructions from `80% → 45%`.

---

## 4. Assumptions Tested, Restatements, and Epistemic Limits

### Assumptions Tested (7 total: 6 Overturned, 1 Confirmed, 0 Unsettled)

- **Confirmed (1):**
  - `st-strata-ships-typed-holes`: Confirmed — Strata ships typed holes (`?name`), `strata holes`, and pending-change refactoring in its working compiler (`st-c4`), not merely as a design spec.
- **Overturned by evidence (6):**
  - `st-binary-ast-fits-lion` (witness `st-c46`): Binary `.strata` storage refuses plain-text source files, directly violating Lion's `every program is valid JSON` guarantee.
  - `st-lion-has-typed-holes` (witness `st-l3`): `lion check` ignores `["hole", ...]` (`[]`) and runtime crashes with `"not a call"`.
  - `st-lion-has-fuzzer-fallback` (witness `st-l12`): `proof/prove` throws a `LogicError` on `x^3 + 2x = 12` instead of fuzzing to find `x = 2`.
  - `st-lion-flags-trivial-post` (witness `st-l20`): `proof/prove` flags vacuous premises (`vacuousFlag: true`) but does not flag tautological postconditions implied by schemas alone (`trivialHasTrivialFlag: false`).
  - `st-lion-elides-proven-contracts` (witness `st-l18`): `specs/sf-lambda.lion.json` performs no static proven-contract check elision.
  - `st-lion-checks-prose-claims` (witness `st-l21`): `lion check` exits `0` with `[]` on informal prose invariants in relation descriptions.

### Restatements & Model Updates

- **`action-properties` restated (`false` → `true`):** Earlier `tla-plus` probes (`2026-11-29`) recorded Lion as lacking two-state action invariants and monotonic transition enforcement on unmerged keyed relations. Fresh probes at commit `c63bac9` (`2026-12-02`, `st-contracts-blame.json`) proved Lion's `["was", ...]` invariants enforce monotonic epochs atomically with rollback, flipping `action-properties` across the whole research model to **`Lion does this already`**.

### Epistemic Limits

- **Single-publisher dependence:** All 14 external Strata sources (`strata-home`, `strata-about`, `strata-verification`, `strata-verification-ref`, `strata-tools`, `strata-tools-ref`, `strata-binary-format`, `strata-learn`, `strata-language`, `strata-language-ref`, `strata-spec`, `strata-rebuild`, `strata-issues`, `strata-bugs`) share one publisher (`Strata`). Consequently, 11 of the 12 `"worth adopting"` candidates currently rest on 1 external publisher (Strata's own docs, benchmarks, and post-mortems), whereas `typeclass-law-bundles` is independently corroborated by 2 publishers (`Lean 4` and `Strata`).
- **Pre-alpha prototype vs. rebuild spec:** Strata v0.5.x is a macOS Apple-silicon-only pre-alpha prototype currently undergoing a full rewrite (`SPEC.md` / `REBUILD.md`). Mechanisms marked `designed` (such as `NAME.certificate` release certificates, `SPEC.md` §8.2 tautological-postcondition checks, and `SPEC.md` §8.4 caller-reusable `law`s) have not yet been shipped end-to-end in the rebuild, though unsat-core replay (#644, **13%** cost), hash-consed SMT terms (**−44%** bytes), and the small dependent-type proof kernel (**41/41** LLM goals without Z3) were measured in Strata's lab trials.
- **Disputes in the global model:** None of the Strata run's own claims are disputed; the 11 global `disputed` rows in `model.json` are pre-existing across-run rows from earlier runs (e.g., `Lion` docs vs `Lion probes` before `overruled` filters them).

---

## 5. Artifacts & How to Inspect or Extend This Run

- **Interactive explorer:** Build and open `research/runs/strata/explorer.html` in any browser from disk (no server needed):
  ```bash
  cd research
  LION_CLI="node ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/replay.mjs
  LION_CLI="node ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/build-explorer.mjs model.json --page runs/strata/page.json --out runs/strata/explorer.html
  ```
- **Model files added:**
  - Steps: `research/steps/86-st-frame.json`, `research/steps/87-st-lion.json`, `research/steps/88-st-sources.json`
  - Notes: `research/notes/87-st-lion.json`, `research/notes/88-st-sources.json`
  - Probes: `research/probes/st-*.json` (7 programs) and `research/probes/strata-cli/run.mjs`
  - Saved sources: `research/sources/strata-*.txt` (22 archived primary pages/docs) + `research/sources/lion-probes-st-2026-12-02.txt` + `research/sources/lion-host-st-2026-12-02.txt`
  - Page plan & report: `research/runs/strata/page.json`, `research/runs/strata/report.md`
