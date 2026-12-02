<!-- Written by `bun run history write` from the project record in history/. Change the record, not this file. -->

# Changelog

## Unreleased

### Added

- docs-model/schema.json defines the Diátaxis ontology and Datalog violation rules (doc_violation) enforcing non-empty pages, example coverage for special forms, stdlib functions, and form options, Reference coverage for all symbols, CLI commands, MCP tools, and HTTP routes, and release coverage. (`lion-diataxis-docs-model` added)
- docs-model/render-repo.json computes README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md from Lion facts, while bun run docs evaluates every live example and @lionlang/ui widget block to emit docs/docs.html, docs/llms.txt, docs/llms-full.txt, README.md, packages/core/README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md. (`lion-ui-docs-blocks` added)
- Provide composable skill packs unifying anthropics/frontend-design, emilkowalski/skills, nextlevelbuilder/ui-ux-pro-max, and pbakaus/impeccable (motion durations/curves/no-scale-zero/GPU-only/reduced-motion, tinted neutrals, concentric nested radii, AI-slop detection, dual-theme contrast, emoji-icon ban, placeholder-only input detection, and stratified-Datalog stale-waiver governance) with SMT consistency proving and good/bad example calibration (@lionlang/ui/skills), proof-gated compilers targeting both zero-runtime React TSX+CSS and standalone static or Lion-runtime HTML (@lionlang/ui/compile), a Lion-driven fuzz generator and generic browser physics/trace oracle using proof/trace (@lionlang/ui/oracle), four new closed-algebra UI primitives (ui/dialog, ui/nav, ui/form, ui/island), invariant-guarded runtime sessions, and lion ui verify|compile|calibrate CLI commands. (`ui-ux-formal-verification` added)
- Adds `Idempotency-Key` header support, `GET /v1/commits/:key`, `POST /v1/preview-acts`, and Lion-supervisor-backed hierarchical actor threads (`POST /v1/threads`, `GET /v1/threads`, `GET /v1/threads/:id/lineage`, `POST /v1/threads/:id/merge`) with copy-on-write state forking and atomic parent-invariant merging to `lion serve`, `TenantHost`, and `LionClient`. (`cli-idempotent-commits-and-actor-threads` added)
- Adds `@lionlang/core/logic/reconcile` with pure-to-effectful declarative action reconciliation (`listProposedActs`, `previewActs` via counterfactual `assuming`, `reconcileOnce`, `reconcileUntilIdle`, and `watchQuery`-driven `startReconciler`) alongside `checkTrajectory` and deterministic `replayTrajectory` for verifying actor trajectories. (`declarative-effect-reconciler` added)
- Upgrades `@lionlang/agent` to a declarative reactive atom-graph harness (`harness.json` + Effect-native `ModelAdapter` and `WorkspaceAdapter` in `runtime.ts`) featuring rule-driven context compaction, policy-blocked unsafe tool invariants, counterfactual act previews, CoW subagent fork/merge, and kernel-verified `proof/refines` contract certification. (`declarative-reactive-agent-harness` added)
- Adds durable `idempotencyKey` commit deduplication and `getReceipt(key)` lookup to `JournaledDatabase` and `ReadReplica` (surviving compaction and cold reopen, rejecting mismatched programs with `ConflictError`), plus bounded O(N log K) stable top-K selection in `applyQueryOptions` for ordered paged queries. (`journal-idempotency-and-topk-paging` added)
- Add verified Lion spec specs/ui-vdom-kernel.lion.json (5 kernel-checked theorems, proof/valid? = true) extracted to packages/ui/src/vdom-kernel.ts (reconcileOp, canReuseDomNode, shouldSyncInputValue, isSafeHrefProtocol, isVoidHtmlTag). (`ui-vdom-verified-kernel` added)
- db/as-of (`db/as-of` added)
- db/excisions (`db/excisions` added)
- db/filter (`db/filter` added)
- db/history (`db/history` added)
- db/pull (`db/pull` added)
- db/since (`db/since` added)
- db/tx-data (`db/tx-data` added)
- db/tx-log (`db/tx-log` added)
- db/tx-range (`db/tx-range` added)
- Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards. (`generated-index-html` added; `unified-studio-building-blocks` added)
- Every public page on lionlang.dev shares one consistent navigation graph with zero dead anchors, standalone artifacts link cleanly back to Home, All Artifacts, Docs, and Live Studio, docs/index.html is generated and freshness-checked by bun run docs --check with zero Web Worker boot overhead, and all 19 interactive apps (7 Lion-Only Proofs, 4 Building Blocks, 6 Graph-as-Code blueprints, 2 Protocol & Ontology studios) run on one unified formally verified Studio runtime. (`unified-site-navigation` added)
- Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. (`ui-grid-cell-text-fit-proof` added)
- Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule. (`ui-oracle-container-overflow-rule` added)
- First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. (`ui-responsive-grid-and-fluid-metric-css` added)
- db/search (`db/search` added)

### Changed

- db/filter (`datomic-predicate-filter-view` is `works`)
- Every Datomic/DataScript capability integrates deeply with Lion's existing n-ary typed relations, declared `references` foreign keys, `find`, `query`, `assuming`, and `safeStdlib` (`datomic-pull-projection` is `works`)
- opt-in `query` `{"stats": true}` (`datomic-query-stats-option` is `works`)
- selective range queries run in O(log N + k) (`datomic-range-index-pushdown` is `works`)
- Present-time queries pay zero history penalty (`datomic-reified-tx-and-temporal` is `works`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission. (`extract-spec-call-arity-guard` is `checked`)
- Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`. (`history-pages-linear-indexing` is `indexed`; `pre-commit-shared-reach-and-serial-turbo` is `configured`)
- Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`). (`probes-resilient-to-ts-renames` is `resilient`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints. (`extract-bare-global-guard` is `checked`)
- Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`. (`history-git-merge-head` is `merge-aware`)
- Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map. (`reach-map-sync-and-status` is `synced`)
- Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted. (`regen-resolve-generated` is `supported`)
- Corrupted Prolly blocks fail loudly on SHA-256 mismatch; GC supports atomic manifest `retired` records, grace windows, orphan protection, dry-run, and `_COMMIT`-first deletion (`kosha-block-integrity-and-grace-gc` is `works`)
- `db/search` adds BM25, Levenshtein fuzzy matching, and hybrid RRF (`kosha-bm25-fuzzy-rrf-search` is `works`)
- `bun run policy` mechanically verifies `docs-model/pages/reference/guarantees.json` against server defaults and error retryability (`kosha-code-checked-guarantees` is `works`)
- named durability failpoints, seeded interleaving schedules, and byte-corruption property tests guard the write path (`kosha-durability-failpoints-and-fuzz` is `works`)
- `lion serve` enforces fair deficit-round-robin tenant admission, body caps, fail-closed non-loopback auth, scoped hashed API keys with non-escalating delegation, and a unified `{ error, code, retryable, retry_after_ms?, request_id, details }` error contract (`kosha-fair-admission-and-error-contract` is `works`)
- `lion.mjs`, `replay.mjs`, and `affected.json` eliminate the research workflow friction (`kosha-research-tooling-improvements` is `works`)
- `CachedBlockStore` uses scan-resistant SIEVE/S3-FIFO with active-read pinning and per-tenant fair shares alongside a non-authoritative `DiskCachedObjectStore` with decayed warm-set preloading (`kosha-sieve-cache-and-disk-tier` is `works`)
- `LsmSpine` skips non-matching runs via Bloom filters and min/max zone maps (`kosha-spine-bloom-and-zone-maps` is `works`)
- `ReadReplica` supports `strong`/`eventual`/`maxStalenessMs` with `consistencyFallback` (`kosha-strong-replica-consistency` is `works`)

### Documentation

- Running docs-model Datalog checks immediately surfaced two previously undocumented Reference form options (define persist and retract where) and verified Wave 2 proof docs and a new proof-kernel-and-solvers Explanation page. (`proof-kernel-and-solvers-explanation` added)
- Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`). (`guidelines-document-resilient-probes` is `documented`)
- Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics. (`docs-cpu-time-budget` is `cpu-gated`)

### Decided

- added frame-based IC3/PDR with Farkas interpolation (pdr.ts), symbolic ranking liveness and symbolic unbounded refinement (symbolic-temporal.ts), Lean-style proof/calc (calc.ts), conditional/certified proof/simp (simp.ts), SMT bit-vectors/ADTs/extensionality/Skolemization/E-graph E-matching (smt-theories.ts), general LTL Büchi model checking (ltl.ts), and runtime/WAL trace validation proof/trace (trace.ts). (`lean-tla-wave2-verification-engine`: `in-memory-kernel-checked-lean-tla-wave2` over `external-z3-or-tlc-binaries`, `unchecked-heuristic-verifiers`)
- All Lion documentation is authored as Lion programs in docs-model/ organized under the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). (`docs-source-format`: `lion-programs-diataxis` over `hand-edited-html-and-markdown`)
- Fixed all five kernel/Prolly soundness gaps with property tests, enforced a pure-kernel-boundary rule in policy/repo-invariants.json, built a verified Lion-to-TypeScript compiler (`bun run extract`) that refuses codegen unless every declared theorem proves and passes `proof/valid?`, migrated 13 core modules (`exact-math`, `certificate-kernel`, `calc-ops`, `calc-kernel`, `proof-kernel`, `trace-kernel`, `ltl-kernel`, `euf-kernel`, `polynomial-ops`, `quorum-core`, `autofix-patch`, `lion-meta-eval`, and `lion-compiler`, 61 kernel-checked theorems total) into `specs/*.lion.json`, and self-hosted the compiler itself with an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (`bun run extract --bootstrap`). (`verified-lion-to-typescript-self-hosting`: `lion-specs-proved-with-proof-valid-and-self-hosted-ts-compiler` over `hand-written-unverified-kernel-typescript`, `reverse-extracting-semantics-from-typescript`)
- Added `proveConjunction` in `packages/core/src/logic/proof.ts` so top-level conjunction goals assemble kernel-verifiable `{ kind: "cases", cases: [...] }` certificates when every conjunct proves and passes `proof/valid?`; fixed `dynamicTypes` return-coercion in both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` to preserve TypeScript `value is T` type predicates; and specified, formally verified, extracted, and wired five new zero-I/O kernel modules (`sat-kernel`, `smt-theory-kernel`, `temporal-kernel`, `simp-kernel`, and `calm-kernel`), bringing the verified self-hosted suite to 18 specs and 78 kernel-checked theorems while maintaining an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (86,925 bytes). (`conjunction-cases-proofs-and-full-verified-proof-kernel`: `prove-top-level-conjunctions-into-cases-and-extract-remaining-5-proof-kernels` over `leave-sat-smt-temporal-simp-calm-kernels-hand-written`, `work-around-uncheckable-conjunction-proofs-per-spec`)
- Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with static type-skipping (`alreadyTypedAs`, `isAtomicReturnOfType`), a shared `__get` helper for `dynamicTypes` 3-arg `object/get`, and literal property keys on `object/set`; extended `proveConjunction` in `packages/core/src/logic/proof.ts` to handle 1-element simplified `and` forms; and specified, formally verified, extracted, and wired four new zero-I/O kernels (`sos-kernel`, `dpll-t-kernel`, `invariant-cert-kernel`, and `wire-kernel`), bringing the verified suite to 22 specs and 92 kernel-checked theorems with an exact Stage-1 === Stage-2 bootstrap fixed point at 70,495 bytes (down 18.9% from 86,925 bytes). (`lean-lion-ts-codegen-and-full-kinded-verifier-extraction`: `static-cast-elision-shared-get-helper-and-extract-sos-dpll-t-invariant-wire-kernels` over `verbose-inline-dynamic-casts-and-ternaries`, `leaving-sos-dpll-t-invariant-and-wire-verifiers-hand-written`)
- Added parameter-type tracking (`paramTypes` / `paramMatchesType`) to both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json`; specified, formally proved, extracted, and wired `sandbox-kernel`, `envelope-kernel`, and `calendar-kernel` (including an unbounded 400-year Gregorian era theorem of 146,097 days and 7-periodicity of `floorMod`, reaching 25 verified specs and 100 kernel-checked theorems with exact Stage-1 === Stage-2 bootstrap fixed point at 71,861 bytes); and consolidated duplicate BFS path reconstruction, calendar math, opaque/value predicate wrappers, `optionsObjectError`, and `show` helpers across `@lionlang/core`. (`hundred-verified-theorems-typed-params-and-core-deduplication`: `extract-sandbox-envelope-calendar-kernels-and-consolidate-cross-file-duplicates` over `keeping-duplicate-calendar-and-bfs-implementations`, `emitting-casts-on-typed-parameters`)
- Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with `number/min`/`number/max`, thousands-separator formatting (`groupThousands`), sound expression/local/sibling type inference (`inferExprType`, `fnReturns`, `emitBlockBody` local types), and single-variable tail-call `+=`/`-=` compaction (exact Stage-1 === Stage-2 bootstrap fixed point at 76,185 bytes matching Stage 0 across 26 specs / 103 kernel-checked theorems); extracted and wired `specs/prolly-kernel.lion.json` -> `packages/core/src/logic/prolly-kernel.ts` (3 unbounded/algebraic theorems); and consolidated structural duplicates across `prolly.ts`, `symbolic.ts`, `symbols.ts`, `induction.ts`, `proof.ts`, `inclusion.ts`, `errors/evaluation.ts` (`asLogicFailure`), `journal.ts`, and `object-store.ts`. (`prolly-kernel-type-aware-codegen-and-core-consolidation`: `upgrade-compiler-type-inference-extract-prolly-kernel-and-consolidate-logic-duplicates` over `keeping-redundant-dynamic-casts-in-generated-kernels`, `leaving-duplicate-logic-helpers-across-core`)
- Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with consecutive guard merging and De Morgan normalization (`emitCondStatements`/`joinMergedCond`/`flushNegRun`), `bigint`-aware dynamic numeric casts (`numericDynType`), and `asSearchArray` receiver casts for `array/includes?`/`array/indexOf` (exact Stage-1 === Stage-2 bootstrap fixed point at 81,942 bytes matching Stage 0 across 29 specs / 112 kernel-checked theorems); extracted and wired `specs/magic-kernel.lion.json`, `specs/query-options-kernel.lion.json`, and `specs/pdr-kernel.lion.json` (+9 theorems) into `magic.ts`, `calm.ts`, `weights.ts`, `model.ts`, `database.ts`, `query-options.ts`, and `pdr.ts`; and compacted `@lionlang/core` across 21 `logic/` modules via local context bundles (`InductionProblem`, `DpllTState`, `BmcStepEnv`, `PdrEnv`, etc.) and cross-file deduplication (`isNonTrivialScc`, `findFairnessViolation`, `fitsUniformContainer`, `optionalFunctionField`, `isPlainObject`, `formDefName`). (`verified-kernels-below-main-baseline`: `merge-guards-in-compiler-extract-three-kernels-and-compact-core-below-main` over `growing-core-lines-while-adding-verified-kernels`, `leaving-repeated-state-and-duplicate-helpers-across-logic-modules`)
- Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with shared `ownGet` import reuse, boolean `cond` expression flattening (`compileCondExpr`), and `fnParamTypes` sibling-call argument coercion (exact Stage-1 === Stage-2 bootstrap fixed point at 84,781 bytes matching Stage 0 across 33 specs / 124 kernel-checked theorems); upgraded `isNonNegativeInt` in `specs/query-options-kernel.lion.json` to a `value is number` type predicate; extracted, proved, and wired `specs/quantity-kernel.lion.json`, `specs/spine-kernel.lion.json`, `specs/aggregate-kernel.lion.json`, and `specs/graph-kernel.lion.json` (+12 kernel-checked theorems, registered as `pure_kernel_file` in `policy/repo-invariants.json`) into `modules/quantity.ts`, `logic/symbolic.ts`, `logic/spine.ts`, `logic/spine-pushdown.ts`, `logic/aggregates.ts`, and `modules/graph.ts` (and reused `validCivilDate` in `modules/time.ts` and `isNonNegativeInt` in `modules/graph.ts`); and consolidated shared helpers (`ownGet`, `pushMap`, `addMapSet`, `getMapMap` in `logic/terms.ts`; `errorMessage` in `errors/evaluation.ts`; `withDb` in `modules/proof.ts`; `onPattern` in `modules/string.ts`; `isObject` in `modules/object.ts`; `applyRupClause` in `logic/sat.ts`; `HOLDS_FORMS` in `logic/model.ts`; `tryStore` in `logic/object-store.ts`; and shared symbolic/quorum/weights/compile/database helpers). (`verified-kernels-complexity-below-main`: `upgrade-compiler-extract-four-kernels-and-consolidate-core-below-main` over `emitting-per-file-object-get-helpers-and-nested-boolean-conds`, `leaving-paths-and-nesting-above-main-while-expanding-verified-kernels`)
- Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with simultaneous tuple destructuring `[a, b] = [e1, e2]` for multi-variable tail recursion, `array/make` unwrapping inside `array/concat`, flat boolean `cond` elimination (`isFlatBoolCond`) + `compileCondExpr` identity simplification, and `dynamicTypes` numeric casts for `number/min`/`number/max` (2-stage bootstrap fixed point converged at `Stage 1 (85,544 bytes) === Stage 2 (85,544 bytes)` matching Stage 0 across 37 specs / 138 kernel-checked theorems); authored, proved (`proof/valid?`), registered as `pure_kernel_file`, and wired `specs/journal-kernel.lion.json`, `specs/ontology-kernel.lion.json`, `specs/edit-distance-kernel.lion.json`, and `specs/weights-kernel.lion.json` (+14 unbounded kernel-checked theorems) into `journal.ts`, `ontology.ts`, `primitive.ts`, `checks.ts`, and `weights.ts`; reused verified `isCyclicScc` in `evaluation/profile.ts`, `valueAtPointer` in `analysis/lint.ts` (deleting duplicate `termAt`), and `isNonNegativeInt` in `bmc.ts` and `smt-theories.ts`; and consolidated `JournalView` + `executeTx` in `journal.ts`, extra-obligation loops + `decodeWitnessPair` in `bmc.ts`/`symbolic-temporal.ts`, `isTaggedArray` + `BITWISE_GATES` in `smt-theories.ts`, `assignId` + `cannotDecide` in `inclusion.ts`, and dispatch tables/helpers in `json-schema.ts`, `autofix.ts`, `checks.ts`, `ontology.ts`, `snapshot.ts`, `strata.ts`, and `weights.ts`. (`verified-kernels-37-specs-bootstrap-and-core-below-main`: `upgrade-tail-and-concat-codegen-extract-four-kernels-and-consolidate-core` over `keeping-next-temp-tail-shuffles-and-redundant-concat-spreads`, `growing-core-complexity-above-main-when-adding-four-kernels`)
- Added a randomized property-based live `proof/trace` + `proof/valid?` runtime conformance test for `logic/weights.ts` in `packages/core/src/logic/tests/runtime-conformance.test.ts` (completing all four core engines), and executed behavior-preserving consolidation across 50+ modules of `@lionlang/core` (unifying `BUILTINS` and lazy `boolMode` in `symbolic.ts`, sharing `sortsFor` + `intBoundConstraint` in `solver.ts`, sharing `rewriteInventedUnknowns` across `model.ts`/`weights.ts`, sharing `reachableFrom` across `strata.ts`/`maintain.ts`/`magic.ts`/`database.ts`, unifying `loadTransitionSystem`/`callBoolPredicate` in `temporal.ts`, sharing `bytesToBase64`/`base64ToBytes` across `encoding.ts`/`envelope.ts`, consolidating `evalFitAndGoals`/`subConsOf`/`appendProofCerts` in `induction.ts`, `applyJournalEntries` in `journal.ts`, `mergeEncodedEntries` in `spine.ts`, `goalProofForm` in `modules/proof.ts`, and removing trivial `Effect.gen` frames while preserving hot paths, public exports, verbatim error messages, and the `<= 14` core complexity ceiling). (`runtime-conformance-and-core-consolidation`: `complete-weights-proof-trace-conformance-and-consolidate-core-cleanly` over `over-abstracting-hand-written-typescript-before-compiler-upgrade`)
- Upgraded both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with v3 lowering for mutable containers (`Map`, `Set`, `WeakMap`, `array/push!`/`pop!`/`set!`/`sort-by`), structured statements (`let`/`set!`/`set-prop!`/`set-index!`, `if`/`else if`, `while`, `for-of`, `for-range`, `try`, `return`, `throw`, `continue`, `break`), `Effect` combinators (`effect/gen`, `yield*`, `succeed`/`fail`/`map`/`flatMap`/`forEach`/`try`/`sync`/`suspend`/`void`), host interop (`as`, `??`, `in-op`, `instanceof`, `typeof`, `new`, `regex`, `.`, `?.`, `.call`, `index`, `spread`, `template`, `object/spread` with `when`/`unless`), typed lambda parameters, optional/default parameters, `private:` interfaces/types, `reExports`, and `runtimeOnly` declarations (allowing pure helpers and kernel-checked theorems in the same spec to verify inside Lion while emitting the full module). (`compiler-v3-and-wave1-whole-modules`: `upgrade-self-hosted-compiler-to-v3-and-generate-whole-core-modules` over `restrict-extraction-to-small-pure-kernel-sidecars`)
- Extended both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with `afterFunctions` module constants, `global` references, bare `catch` blocks, rest parameter lowering, and compound assignment (`*=`, `||=`, `&&=`) shorthands, then generated 10 complete production `@lionlang/core` modules directly from verified Lion specs: `logic/reasons.ts`, `logic/watch.ts`, `logic/algorithms.ts`, `evaluation/wire.ts`, `logic/snapshot.ts`, `logic/aggregates.ts`, `logic/spine-pushdown.ts`, `logic/inclusion.ts`, `logic/strata.ts`, and `logic/polynomial.ts`. (`wave2-whole-core-modules`: `generate-10-core-algorithmic-and-runtime-modules-from-lion` over `stop-whole-module-generation-after-wave1`)
- Executed behavior-preserving structural consolidations across all 4 core clusters: unified SMT/SAT boolean Tseitin encoding and EUF E-matching (`sat.ts`, `euf.ts`, `smt-theories.ts`, `smt.ts`), unified symbolic value predicates, list/record fitting, and solver certificate/scaling helpers (`symbolic.ts`, `symbols.ts`, `solver.ts`, `certificate.ts`), unified solver step execution, binding-form direction tables, single-pass `testEach`, shared net-delta counters, and `TupleSet` cold-path compaction (`model.ts`, `compile.ts`, `database.ts`, `weights.ts`, `explain.ts`, `maintain.ts`), and eliminated boilerplate across proof/induction/BMC/PDR/simp, analysis (`lint.ts`, `analyze.ts`, `checks.ts`), evaluation `resolveLogic`, storage `Effect.gen({ self: this })` + `ObjectStore` JSON helpers, `json-schema.ts`, `modules/object.ts`, and `modules/time.ts`. (`core-consolidation-before-wave3`: `consolidate-all-four-core-clusters-before-wave3-lion-generation` over `port-unconsolidated-modules-directly-into-lion-specs`, `delete-exported-pure-kernel-sidecar-files`)
- Upgraded both Stage 0 (`packages/metrics/src/extract-ts-core.ts`) and Stage 1 (`specs/lion-compiler.lion.json`) to compiler v4.0 while preserving the exact byte-for-byte 3-stage bootstrap fixed point (Stage 1 === Stage 2 === Stage 0). (`self-hosted-compiler-v4-full-core-generation`: `generate-98-percent-of-core-from-verified-lion-specs-via-compiler-v4` over `stop-at-zero-class-modules-only`, `generate-minimal-ts-host-boundary-tags-and-schemas`)
- switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite) (`commit-hook-tests`: `picked-on-all-branches` over `picked-on-agent-branches`, `every-test-every-commit`, was `picked-on-agent-branches`)
- Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json` (`honest-spec-verification-tiers`: `explicit-tiers-with-policy-ratchet` over `placeholder-tautologies-on-runtime-specs`)
- Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`. (`plans-as-executable-lion-records`: `reify-plans-in-history-notes-with-probes` over `ad-hoc-markdown-plans`)
- Extend @lionlang/ui with a unified pure-JSON UiUxSpec IR verified across two strictly separated layers: (1) a Hard Formal Layer inside Lion's Datalog, SMT (proof/smt), optimization (proof/optimize), inductive invariant (proof/invariant), BMC (proof/bmc), and TLA+ liveness (proof/liveness) proof kernel checked by proof/valid? and optionally sealed in an Ed25519 ProofEnvelope; and (2) an explicitly separated Soft Empirical Layer powered by @lionlang/typesafe-ai with why provenance and proof/sensitivity that never overrides hard pass/fail. (`ui-ux-formal-verification-architecture`: `two-layer-proof-gated-ir` over `post-hoc-manual-playwright`, `blended-heuristic-proof-verdict`)
- Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values. (`chase-same-premise-verification`: `allow-well-formed-existential-unknown-same-pairs` over `unconditional-same-acceptance`, `reflexive-only-same-rejection`)
- Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget). (`smt-fof-epr-quantifier-engine`: `predicates-functional-skolem-multitrigger-epr-in-dpllt` over `separate-superposition-prover`)
- Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints. (`smt-sound-unknown-and-ematch-pruning`: `sound-unknown-with-pruned-triggers-and-guarded-nelson-oppen` over `optimistic-sat-on-incomplete-theories`)
- Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`. (`bounded-egraph-equality-saturation-for-ueq`: `bidirectional-egraph-saturation-with-axiom-bound-certificates` over `separate-superposition-prover`, `unbound-rewrite-ruledefs`)
- Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding. (`complete-epr-finite-herbrand-decision`: `exhaustive-herbrand-grounding-for-function-free-epr` over `always-unknown-on-forall`, `separate-mace4-model-finder`)
- monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`) (`additive-relation-evolution-syntax`: `relation-backfill-option` over `separate-relation-evolve-special-form`)
- add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts` (`autofa-metrics-in-lion`: `lion-native-failure-analysis-and-cheating-screen` over `typescript-only-error-counters`, `substring-only-agent-errors`)
- add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json` (`bounded-regex-and-proxy-lint`: `verified-static-redos-kernel-and-maxlength-option` over `worker-thread-regex-timeout`)
- add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`) (`declarative-ingestion-findings`: `non-aborting-typed-findings-relation` over `hard-aborting-invariants-only`)
- Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`. (`deep-query-in-assuming-and-ergonomic-diagnostics`: `emit-question-for-query-plus-aggregate-lint-cross-module-suggestions-and-refines-arity-check` over `lint-only-warning-for-query-in-assuming`)
- Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`. (`fast-deterministic-verification-loops`: `cached-commit-sources-batched-invariants-warmed-docs-and-shared-reach-map` over `removing-browser-budget-or-rebuilding-from-scratch`)
- Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures. (`hardened-atomic-extraction-and-diagnostics`: `atomic-syntax-checked-extraction-with-statement-roots-and-enclosing-names` over `unchecked-in-place-overwrite-with-anonymous-complexity-reports`)
- Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task. (`regen-workflow-glob-probes-and-friction-feedback`: `one-command-regen-glob-repo-files-and-agents-friction-prompt` over `dropping-committed-docs-from-main`)
- Expose Datomic and DataScript database capabilities through a cohesive `db/*` standard library module (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`), opt-in `query` `{"stats": true}`, per-relation `{"history": false}`, and transparent engine/journal upgrades (`datomic-datascript-architecture`: `db-stdlib-plus-transparent-engine-upgrades` over `universal-eavt-replacement`, `new-special-forms`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission. (`extract-spec-call-arity-validation`: `validate-local-and-imported-spec-call-arities-before-emit` over `rely-only-on-tsc-after-emit`)
- Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`. (`linear-history-outputs-and-shared-pre-commit-hook`: `from-entries-sort-partition-and-pre-indexed-topic-tables-in-lion-plus-shared-reach-pre-commit` over `rewrite-pages-in-typescript`)
- Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`). (`resilient-behavioral-and-structural-probes`: `regex-and-structural-probes-documented-in-guidelines` over `verbatim-multiline-ts-snippet-probes`)
- Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors. (`unified-site-navigation-and-generated-landing`: `shared-site-catalog-generated-index-and-single-studio-runtime` over `hand-edited-index-html-with-divergent-navbars`, `separate-landing-page-ui-stage-runtime`)
- Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics. (`docs-cpu-time-budget`: `cpu-usage-budget-with-hard-wall-cap` over `loadavg-heuristic-or-raised-wall-threshold`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints. (`extract-bare-global-constructor-guard`: `reject-unshadowed-bare-js-global-heads-before-emit` over `wait-for-stage2-bootstrap-failure`)
- Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`. (`history-merge-head-support`: `union-head-and-merge-head-during-in-progress-merge` over `walk-only-head`)
- Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map. (`reach-map-newest-sync-and-status`: `select-newest-map-sync-to-common-dir-and-expose-status` over `always-prefer-local-map-without-sync`)
- Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted. (`regen-resolve-generated-conflicts`: `spec-derived-regen-cli-with-resolve-generated-flag` over `manual-checkout-of-generated-files-during-merges`)
- Close the overflow class across all three layers of @lionlang/ui. First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule. (`ui-grid-cell-overflow-proof-and-containment`: `responsive-grid-css-plus-static-cell-fit-proof-and-container-overflow-oracle` over `patching-single-metric-label-only`, `silently-truncating-metrics-with-ellipsis`)
- Implement all eight Kosha hardening opportunities and all four research-tooling improvements across `@lionlang/core` specs (`object-store`, `prolly`, `journal`, `spine-kernel`, `spine`, `search-index-kernel`, `search-index`, `mod-db`), `@lionlang/cli` (`admission.ts`, `server.ts`, `storage.ts`, `mcp.ts`), `@lionlang/metrics` (`policy.ts`, `affected.json`), `docs-model/` (`reference/guarantees.json`, `reference/standard-library.json`), and `skills/lion-research/scripts/` (`lion.mjs`, `replay.mjs`). (`kosha-hardening`: `zero-cluster-storage-hardening-and-db-search` over `mandatory-external-postgres-control-plane`, `multiple-separate-search-stdlib-functions`)

### Rules

- Exclude generated TS (`packages/core/src/**` except the 10 handwritten boundary files and tests, plus `packages/metrics/src/lion-compiler.ts`) from `biome.jsonc` and remove per-file `spawnSync` Biome formatting from `extract-ts.ts` so the self-hosted compiler emits deterministic TS in-process. (rule `generated-ts-not-linted-by-biome`)
- Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json`, upgrade `specs/lion-compiler.lion.json` with universal theorems, and add a property-based differential test harness (`packages/metrics/src/tests/kernel-differential.test.ts`) cross-checking pure extracted kernel functions against Lion evaluation. (rule `honest-verified-specs`)
- Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`. (rule `plans-evaluated-in-lion`)
- Add incremental extraction (`--changed` and `--spec <path>`), fix `extract-ts.test.ts` to run whole-repo drift and bootstrap checks once instead of inside `it.effect.prop`, teach `packages/metrics/src/affected.ts` to map `specs/*.lion.json` changes to their generated targets, gate pre-commit `docs --check` on staged doc/runtime files, update `.husky/commit-msg` to check `docs-model/`, switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite), and add `extract --check`, `extract --bootstrap`, `oracle`, `capability`, and `variants` to `.github/workflows/ci.yml`. (rule `tiered-verified-gates`)
- Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values. (rule `proof-valid-verifies-chase-existential-same`)
- Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints. (rule `smt-never-false-sat-on-incomplete-theories`)
- Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget). (rule `smt-supports-fof-predicates-skolem-multitrigger-epr`)
- Add property-based tests and a permanent `packages/metrics/suites/tptp/` capability suite covering CNF, EPR (`PUZ001+1`), FOF (`SYN387+1` and Horn transitivity), TFA/SWV, and KRS existential chase, and document the new capabilities in `docs-model/`. (rule `tptp-suite-tracked-in-capability`)
- Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding. (rule `smt-decides-function-free-epr-sat-and-unsat`)
- Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`. (rule `smt-ueq-equality-saturation-axiom-bound`)
- Add property-based tests, expand `packages/metrics/suites/tptp/` with EPR FNT and UEQ `GRP001-1` tasks, and update `docs-model/`. (rule `tptp-suite-covers-fnt-and-ueq`)
- add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`) (rule `declarative-ingestion-completeness-findings`)
- add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts` (rule `metrics-statistical-failure-analysis`)
- monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`) (rule `monotonic-additive-relation-evolution`)
- add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json` (rule `regex-redos-guard-and-proxy-lint`)
- Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures. (rule `extract-validates-syntax-and-complexity-before-atomic-write`)
- Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`. (rule `fast-verification-loops-and-shared-reach-map`)
- Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`. (rule `query-in-assuming-and-diagnostic-ergonomics`)
- Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task. (rule `regen-glob-probes-and-agents-friction-reflection`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission. (rule `extract-validates-spec-call-arity`)
- Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`. (rule `history-pages-and-pre-commit-fast-paths`)
- Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`). (rule `probes-avoid-brittle-verbatim-ts-snippets`)
- Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards. (rule `landing-page-generated-from-catalog`)
- Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors. (rule `site-navigation-matches-live-anchors`)
- Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics. (rule `docs-speed-check-uses-cpu-time`)
- Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints. (rule `extract-rejects-bare-js-global-heads`)
- Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`. (rule `history-reads-merge-head-during-merge`)
- Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map. (rule `reach-map-picks-newest-and-syncs-shared`)
- Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted. (rule `regen-resolves-generated-merge-conflicts`)
- First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. (rule `ui-css-prevents-metric-card-overflow`)
- Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule. (rule `ui-oracle-checks-container-overflow`)
- Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. (rule `ui-verify-checks-grid-cell-text-fit`)
- Corrupted Prolly blocks fail loudly on SHA-256 mismatch; GC supports atomic manifest `retired` records, grace windows, orphan protection, dry-run, and `_COMMIT`-first deletion (rule `kosha-block-integrity-verified`)
- `bun run policy` mechanically verifies `docs-model/pages/reference/guarantees.json` against server defaults and error retryability (rule `kosha-guarantees-checked-by-policy`)

## 2026-11-29 — @lionlang/core 0.25.0, @lionlang/cli 0.24.0, @lionlang/ui 0.2.0

Ships `@lionlang/core` 0.25.0, `@lionlang/cli` 0.24.0, and `@lionlang/ui` 0.2.0: adds universally quantified `forall` E-matching (`forall-inst` certificates) to `proof/smt`, CTI-guided PDR-lite invariant strengthening (`strengthen: true`) to `proof/invariant`, and kernel-verified linear & mixed-integer symbolic optimization (`proof/optimize`) with `__bound__` Farkas/Chvátal-Gomory/split tamper-binding verified by `proof/valid?`; lowers `@lionlang/core` complexity ceiling from 17 to 14 (182 stdlib functions, 0 unread message rules); expands `@lionlang/ui` to 36 pure JSON primitives with non-overlapping dynamic `ui/graph` layout, editorial instrument design system (Obsidian Dark & Editorial Paper), standalone single-file public HTML export (`buildPublicArtifactHtml`, `mountLionArtifact`, and `lion artifact`), and an upgraded `ui/proof` inspector rendering live SMT counterexample models, optimization witnesses, liveness lassos, and expandable DPLL(T)/PDR theory lemma cards; and publishes 14 live interactive public HTML artifacts (including 6 flagship Lion-only business-value proof apps) plus the gallery-first Studio on `lionlang.dev`.

### Changed

- Added kernel-verified linear and mixed-integer symbolic optimization (`proof/optimize`) to @lionlang/core with Farkas, Chvatal-Gomory, and Omega split bound binding (`__bound__`) so `proof/valid?` rejects any tampered `optimal`, `direction`, or `inclusive` field and verifies bound claims. (`proof-optimize` is `duality-certified-symbolic-and-milp-optimization-with-tamper-bound-verification`)
- Upgraded `ui/proof` in @lionlang/ui to display live SMT/SAT counterexample models, `proof/optimize` optimal values and witness strips, `proof/liveness` and `proof/refines` state counts and lasso counterexamples, and collapsible DPLL(T)/PDR theory lemma cards (`forall-inst`, `array-axiom`, `congruence`, `linear`, `rup`, `sos`). (`ui-proof-inspector` is `live-models-optima-witnesses-lassos-and-expandable-dpll-t-lemmas`)

### Fixed

- Fixed ui/graph SVG layout to dynamically size node bounding boxes and viewBox dimensions, clip arrows to node perimeters with tone-colored arrowheads, draw pill-backed edge labels, and arch skip-layer/counterfactual edges cleanly above intermediate layers — backed by a property test proving zero node overlap for arbitrary layered and radial graphs. (`ui-graph-non-overlapping-layout` is `never-overlaps-nodes-or-clips-arrows`)

### Documentation

- Expanded the public Lion UI showcase to all 8 Omnigraph/Graph-as-Code blueprints (adding Company Brain, Engineering Dev Graph, Hardware Program, Research Evidence Graph, and Beads-style Agent Work Queue alongside Agent Knowledge Graph, Verified Escrow, and Governed Ontology), added ui/section visual chapters, ego-network highlighting in ui/graph, clickable linked rows in ui/table, metric captions, progress bar styling, and a gallery-first Playground Studio with a collapsible Lion JSON code drawer. (`public-lion-ui-artifact-gallery` is `eight-linked-blueprints-with-visual-hierarchy`)
- Redesigned @lionlang/ui, all 8 standalone public HTML artifacts, and the Artifact Gallery Studio with editorial Instrument Serif + Inter + JetBrains Mono typography, obsidian-dark and warm editorial-paper themes, open-air heroes, hairline-accented sculptural metrics, dot-grid SVG drafting canvases with status dots and animated warning arcs, pill-segmented tabs, and glassmorphic Lion [ ] Studio chrome. (`editorial-craft-ui-design-system` is `distinctive-editorial-obsidian-and-paper-themes`)
- Added 4 flagship Lion-only business-value proof applications to packages/examples/, docs/artifacts/, and the top of docs/playground.html: Autonomous Promo & Margin Guardrail Prover (unbounded SMT over stackable pricing rules), Zero-Trust IAM & Single-Point-of-Failure Auditor (graph/dominators + transitive IAM why() + CDCL SAT RUP seal), Treasury & Double-Entry Conservation Verifier (exact rationals, unbounded proof/invariant, QF_AUFLIA array frame isolation, and live proof/bmc fault injection), and Multi-Jurisdiction Compliance & Policy Deadlock Prover (GDPR/HIPAA/AI Act Datalog + SAT Catch-22 deadlock prover). (`lion-only-business-value-proof-apps` is `four-flagship-formal-proof-and-datalog-artifacts`)
- Added Consensus Liveness & WAL Refinement Verifier (`proof/liveness` + `proof/refines`), SLA-Verified Cloud Cost Optimizer (`proof/optimize` MILP), wired live `proof/optimize` optimal discount cap into Promo & Margin Guardrail, and showcased all 6 flagship Lion-only proof apps and the Studio on `docs/index.html`. (`six-flagship-lion-only-proof-apps-and-homepage-studio` is `six-interactive-formal-proof-apps-wired-into-index-and-playground`)

### Decided

- Implemented five coordinated upgrades: (1) added trigger-guided forall E-matching with kernel-verified forall-inst certificates in packages/core/src/logic/smt.ts and proof.ts, plus CTI-guided PDR-lite automatic invariant strengthening (strengthen: true) in packages/core/src/logic/bmc.ts; (2) refactored all 31 functions over complexity 14 across @lionlang/core and tightened complexity_ceiling in policy/repo-invariants.json from 17 to 14; (3) expanded @lionlang/ui from 25 to 35 elements (adding accordion, checkbox, graph, hero, kv, link, list, split, tabs, textarea) with record-row table unpacking and XSS-safe rendering, plus pure buildPublicArtifactHtml (@lionlang/ui/artifact) and mountLionArtifact (@lionlang/ui/browser-runtime); (4) added the lion artifact CLI subcommand to package any Lion JSON program into an offline single-file public HTML artifact; and (5) shipped three flagship Omnigraph/Graph-as-Code examples in packages/examples/, pre-built public artifacts in docs/artifacts/*.html, an interactive Lion Playground & Artifact Studio in docs/playground.html, and updated runnable docs guides. (`smt-forall-pdr-complexity-14-and-public-ui-artifacts`: `forall-ematching-pdr-strengthening-ceiling-14-and-standalone-lion-ui-artifacts` over `separate-ui-dsl-and-manual-invariant-strengthening`)

## 2026-11-29 — @lionlang/core 0.24.0, @lionlang/cli 0.23.0

Lion reaches 79/79 passing capability tasks across six suites (`public` 61/61, `openrulebench` 4/4, `sv-comp` 3/3, `tla-plus` 4/4, new `smt-comp` 4/4, and new `ontology` 3/3), 181 standard library functions, 390/390 message-rule coverage (0 unread, 0 to unify), hardest function complexity 17 (statically enforced by Lion repo policy), and 0 strict `tsc --noEmit` errors across `@lionlang/core` 0.24.0 and `@lionlang/cli` 0.23.0. Core ships native lazy DPLL(T) SMT (`proof/smt`, `@lionlang/core/logic/smt`) combining 1-UIP CDCL SAT, exact LIA/LRA, multivariate polynomial cancellation and sum-of-squares (`sos`), EUF congruence closure with bidirectional Nelson-Oppen equality sharing, and McCarthy's Theory of Arrays & Records (`select`/`store`, `object/get`/`object/set`) with kernel-checked `array-axiom` certificates; automated `k`-induction in `proof/invariant` with kernel-checked `k-induction` certificates; unified declarative Lion Datalog join-fanout lint with zero false positives on `exists`-quantified calls and quoted terms; and canonical exported `FORM_OPTION_NAMES` in `@lionlang/core/logic/query-options`. `@lionlang/cli` 0.23.0 and the monorepo add the interactive Proof & SMT Inspector in `@lionlang/repl` (rendering `dpll-t` learned lemmas, `proof/valid?` kernel badges, and step-by-step `proof/bmc` counterexample traces), persistent on-disk `LsmSpine` reach-map queries (`out/reach/spine/`, `hydratedSpines === 0`), live workspace MCP brain (`bun run mcp:repo` + `.mcp.json`), and strict pre-commit/commit-msg/CI enforcement of typecheck, declarative Lion repo policy (`policy/repo-invariants.json` including `core-complexity-ceiling` <= 17 and `unread-message-rule`), dynamic CLI/MCP/HTTP route coverage, per-release runnable website examples, and `feat:` runnable-example gates.

### Decided

- Implemented all six dogfooding tracks in sequence: (1) added declarative repository policy invariants in policy/repo-invariants.json evaluated via bun run policy (and wired into CI) with kernel-checked why proofs and assuming counterfactual diffs; (2) annotated message-rules.json, research/steps/00-core.json, and history/research/steps/01-frame.src.json with governed ontology metadata and built bun run mcp:repo with a session completion invariant and Apache Ossie YAML export; (3) added executable Lion proofs of Quorum WAL Election Safety, WF election liveness, buffered log refinement, OCC commitWithRetry monotonicity and stale-write BMC detection, LsmSpine Z-set weight conservation, and Z-set rewrite/3-node quorum RUP SAT in packages/core/src/logic/tests/protocol-verification.test.ts; (4) replaced the imperative TypeScript join-fanout detector in packages/core/src/analysis/lint.ts with declarative Lion Datalog rules inside LINT_RULES; (5) built out-of-core LsmSpine reach-map pushdown (hydratedSpines === 0) and declarative Lion loop diff in packages/metrics; and (6) upgraded packages/agent with JournaledDatabase memory, assuming counterfactual preview, and static lion check with RFC 6902 auto-fix. (`lion-dogfooding-policy-mcp-protocols-lint-spine-agent`: `declarative-lion-rules-for-policy-lint-protocols-mcp-and-agent-memory` over `imperative-typescript-policy-and-join-fanout-scripts`)
- Fixed all four in sequence: (1) added @lionlang/core workspace dependency to @lionlang/metrics, migrated metrics imports and scaling.ts to pass 14/14 turbo typecheck tasks, and added bun run typecheck, bun run policy, and bun run --cwd packages/site-runtime docs --check to .husky/pre-commit and CI; (2) authored runnable website guides (verify-protocols.html, govern-ontologies.html, releases.html), documented missing CLI commands and MCP tools (diff, schema, ossie, lion_schema, lion_search, lion_answerable) in cli.html, and statically enforced special forms, stdlib functions, relation options, CLI subcommands, MCP tools, and every shipped release version in both build-docs.ts and policy/repo-invariants.json; (3) persisted the LsmSpine reach index to out/reach/spine/ via FsObjectStore + saveSpineToObjectStore/loadSpineFromObjectStore (cold-loading with hydratedSpines === 0) and added .mcp.json pointing to bun run mcp:repo; and (4) implemented packages/core/src/logic/smt.ts (proof/smt) combining 1-UIP CDCL SAT, exact LIA/LRA arithmetic, multivariate polynomial cancellation and sum-of-squares (sos) certificates, and EUF congruence closure with Nelson-Oppen equality sharing, wired dpll-t and sos into proof/valid?, and connected DPLL(T) fallback into proof/invariant and proof/bmc. (`dpllt-smt-strict-typecheck-docs-gates-disk-spine`: `native-dpllt-smt-precommit-typecheck-and-static-docs-coverage-gates` over `ci-only-typecheck-and-unverified-docs-coverage`)
- Implemented all five cleanly and cut @lionlang/core@0.24.0 and @lionlang/cli@0.23.0: (1) unified quoted_term and exists-binder rules in packages/core/src/analysis/lint.ts, eliminating false positives across all 1,182 repo programs; (2) added McCarthy Read-over-Write array/record axioms with kernel-checked array-axiom certificates, distinct literal collision refutation, and bidirectional Nelson-Oppen (LIA <-> EUF) in packages/core/src/logic/smt.ts, plus incremental k-induction with kernel-checked k-induction certificates in packages/core/src/logic/bmc.ts and proof.ts; (3) added packages/metrics/suites/smt-comp (4 tasks) and packages/metrics/suites/ontology (3 tasks), bringing capability corpus coverage to 79/79; (4) built the interactive Proof & SMT Inspector (packages/repl/src/editor/proof-inspector.tsx) with independent verifyProof badges, DPLL(T) lemma cards, step-by-step counterexample trace navigation, and one-click proof presets; and (5) added core-complexity-ceiling (<= 17) and unread-message-rule invariants to policy/repo-invariants.json and packages/metrics/src/policy.ts. (`smt-arrays-kinduction-proof-inspector-policy-ceiling`: `kernel-checked-arrays-kinduction-proof-inspector-and-complexity-policy-gate` over `manual-array-encoding-and-unverified-complexity-drift`)

## 2026-11-29 — @lionlang/core 0.23.0, @lionlang/cli 0.22.0

Lion expands to 72/72 passing capability tasks, 180 standard library functions, 389/389 message-rule coverage (0 unread, 0 to unify), and 0 strict `tsc --noEmit` errors across `@lionlang/core` 0.23.0 and `@lionlang/cli` 0.22.0. Core ships major verification, storage, and semantic-ontology milestones: Lean 4-style EUF congruence closure (`@lionlang/core/logic/euf`), `proof/prove { using }` lemma chaining, and strong remainder + 2-arg lexicographic induction; TLA+-style temporal liveness (`proof/liveness` under WF/SF), stuttering-invariant refinement (`proof/refines`), and symmetry reduction; TLAPS-style symbolic inductive invariant verification (`proof/invariant`), Apalache-style symbolic bounded model checking (`proof/bmc`), directed term rewriting (`proof/simp`), and 1-UIP CDCL SAT solving with kernel-checked RUP UNSAT certificates (`proof/sat`); crash-durable Quorum WAL persistence + Prolly-backed `InstallSnapshot`; out-of-core `RelationSpine` iterative semi-join pushdown (`@lionlang/core/logic/spine-pushdown`); deterministic aggregate join-fanout lint (`findJoinFanouts`); and governed relation ontology metadata (`description`, `synonyms`, `certified`, `references`) with zero-I/O FK discovery, join-path BFS, semantic search, answerability grading, and empty-result filter probing (`@lionlang/core/logic/ontology`). `@lionlang/cli` 0.22.0 exposes live join-fanout lints in `lion check`/`lion_check`, automatic empty-result diagnostics in `lion_eval`/`POST /v1/eval`, MCP tools `lion_search` and `lion_answerable`, HTTP `/v1/ontology/*` and `/v1/quorum/{snapshot,compact}`, Apache Ossie 3-file YAML bundle export/import (`lion ossie export|import`), typed `LionClient` ontology & Ossie SDK methods, and the interactive `Ontology` & Guardrails tab in the bundled `@lionlang/repl` Fold Map graph editor.

### Decided

- Added a proof-producing E-graph and trusted kernel checker (`@lionlang/core/logic/euf` — `EGraph`, `CongruenceCertificate`, `checkCongruenceCertificate`) and integrated uninterpreted function variables (`?f` in call-head position inside closed solver steps) via Nelson-Oppen Ackermann congruence closure across `query`, `proof/prove`, `why`, `invariant`, and `assuming`. (`euf-congruence-closure-and-lemma-chaining`: `ackermann-nelson-oppen-plus-weakmap-lemma-chaining` over `separate-euf-solver`, `unverified-json-lemma-trust`)
- Liveness reuses Lion's iterative Tarjan SCC (`stronglyConnected` in `strata.ts`) with Emerson-Lei fair-cycle elimination under TLA+ stuttering semantics (`⟨A⟩_vars` requires a state change), emitting either a kernel-verifiable `liveness` certificate (re-checked independently by `proof/valid?`) or an exact lasso counterexample (`prefix`, `cycle`). (`tla-liveness-fairness-and-refinement`: `emerson-lei-scc-fair-cycles-with-kernel-certificates` over `bounded-k-step-liveness-unrolling`, `unchecked-liveness-booleans`)
- Added a zero-I/O `QuorumStateStore` interface (`MemoryQuorumStateStore` and `ObjectStoreQuorumStateStore` backed by `ObjectStore`) and `QuorumNode.open()` to persist and recover Raft `term`, `votedFor`, log entries, `commitIndex`, and Prolly snapshot pointers on every consensus state transition (including durable `handleRequestVoteDurable`). (`quorum-durability-and-prolly-install-snapshot`: `object-store-quorum-state-and-prolly-install-snapshot` over `ephemeral-in-memory-quorum-metadata`, `custom-snapshot-wire-format`)
- The hardest function complexity across the entire `@lionlang/core` codebase dropped from 23 to 17, nesting-weighted decisions dropped by 13, core messages dropped by 5 with 100% message-rule coverage (0 unread, 0 to unify), and all 1,654 research model claims verify with verbatim quotes against the updated Lean 4 and TLA+ probe runs. (`hotspot-simplification-and-message-rule-coverage`: `simplify-top-hotspots-and-zero-unread-messages` over `deferring-message-rules-and-complexity-cleanup`)
- Implemented all four tracks across `@lionlang/core` and `@lionlang/cli`: (A) deterministic aggregate join-fanout lint (`findJoinFanouts`) in `@lionlang/core/analysis/lint` combining declared keys and live database uniqueness profiling, wired into `lion check` and `lion_check`; (B) automatic empty-result single-filter probing (`probeEmptyQuery`) in `@lionlang/core/logic/ontology` surfacing case mismatches, type mismatches, numeric bounds, sample values, and conjunction-only emptiness, wired into `lion_eval` / `POST /v1/eval`; (C) governed relation ontology metadata (`description`, `synonyms`, `certified`, `references`) persisted losslessly across snapshots and Prolly trees, plus zero-I/O `profileRelationUniqueness`, `discoverForeignKeys` (with dense 0..16 domain guard), `findJoinPath`, `searchOntology`, and `checkAnswerable`, exposed via MCP tools `lion_search` and `lion_answerable` and HTTP `/v1/ontology/*`; (D) zero-dependency Apache Ossie 3-file YAML bundle export/import (`packages/cli/src/ossie.ts`) wired into `lion ossie export|import` and `/v1/ontology/ossie*`. (`auto-ontology-guardrails-and-semantic-layer`: `first-class-relation-ontology-guardrails-and-ossie-interchange` over `external-sidecar-catalog-only`)
- Implemented all four tracks in sequence: (1) added typed searchOntology, checkAnswerable, discoverForeignKeys, findJoinPath, exportOssie, importOssie, quorumCompact, and eval diagnostics to LionClient and fixed all tsc --noEmit errors across core, cli, and repl; (2) built the Ontology & Guardrails tab (packages/repl/src/editor/ontology-tab.tsx) and inline empty-result/fanout diagnostic cards in LiveServerPanel; (3) added proof/invariant and proof/bmc (packages/core/src/logic/bmc.ts), proof/simp (packages/core/src/logic/simp.ts), and proof/sat with 1-UIP CDCL and RUP certificates (packages/core/src/logic/sat.ts), all independently verified by proof/valid?; and (4) replaced single-atom ground lookup in database.ts with full iterative semi-join pushdown (packages/core/src/logic/spine-pushdown.ts) over LsmSpine. (`symbolic-verification-frontiers-and-spine-pushdown`: `native-kernel-certified-invariant-bmc-simp-sat-and-spine-semijoin-pushdown` over `external-smt-binaries-and-full-spine-hydration`)

## 2026-11-29 — @lionlang/core 0.22.0, @lionlang/cli 0.21.0

Lion expands to 71/71 passing capability tasks (61/61 public, 4/4 OpenRuleBench, 3/3 SV-COMP, and a new 3/3 TLA+ suite) across `@lionlang/core` 0.22.0 and `@lionlang/cli` 0.21.0. Core ships four language and engine milestones plus consensus and constrained decoding: lambda return contracts with symmetric caller/callee blame, solver-certified user-defined ACI merge lambdas unlocking CALM confluence and monotone recursion for custom CRDTs, TLA+-style two-state action invariants via `["was", goal]` in `invariant` and `assuming`, Worst-Case Optimal Generic Join intersection (`2.78x` on 100k sparse-closing bow-tie joins), Draft 2020-12 constrained-decoding Lion program JSON Schemas (`lionProgramJsonSchema`), and in-memory Raft-style Quorum WAL consensus (`@lionlang/core/logic/quorum`). `@lionlang/cli` 0.21.0 exposes `lion schema`, `GET /v1/schema`, and the `lion_schema` MCP tool, adds HTTP Quorum WAL RPCs (`/v1/quorum/*`, `--quorum-node`, `--quorum-peer`) and read-only O(diff) Prolly Merkle diff (`POST /v1/prolly/diff`) to `lion serve` and `LionClient`, and ships the interactive `Sync & Diff` tab and Draft 2020-12 JSON Schema inspector in the bundled `@lionlang/repl` Fold Map graph editor.

### Decided

- Keyed relations' `merge` option accepts two-argument lambdas `["lambda", ["a", "b"], ...]` alongside built-in `aggregate/*` strings; Lion's symbolic solver automatically checks associativity, commutativity, and idempotence (ACI) over declared parameter/column schemas (or monomorphic scalar sorts), certifying proved ACI merges as CALM-confluent and eligible for monotone recursion while classifying uncertified merges as coordinated. (`custom-relation-merge-lambdas`: `solver-certified-aci` over `trusted-user-flag`, `built-in-aggregates-only`)
- `lambda` accepts an optional fourth element `returnSchema` (on both parameter-array and rest-parameter lambdas) that checks the returned value with `schema/assert` before leaving the function, blaming the callee first (`(in "callee", called from "caller")`), and is verified symbolically by `proof/prove`. (`lambda-return-contracts`: `optional-fourth-element-callee-blame` over `caller-site-wrapping`, `no-return-contracts`)
- Contiguous multi-way positive relation joins (4+ atoms, ternary+ relations, or asymmetric 3-way joins) run variable-at-a-time Generic Join intersection using `TupleSet` hash indexes and preserve canonical slot order. (`multi-way-join-execution`: `generic-join-variable-intersection` over `binary-lookahead-only`)
- A new special form `["was", goal]` evaluates `goal` against the pre-change database state (`model.before`) inside `invariant` (expressing TLA+ two-state action properties `[][A]_v` with atomic rollback and stuttering semantics when declared) and inside `assuming` (observing counterfactual diffs). (`two-state-action-invariants`: `was-goal-form` over `separate-action-invariant-form`, `single-state-invariants-only`)
- Added `lionProgramJsonSchema` to `@lionlang/core/logic/json-schema` emitting a Draft 2020-12 JSON Schema for valid Lion programs in `full`, `query`, and `mutation` modes—enforcing exact arities for all 28 special forms, enumerating valid library function names to forbid hallucinated `module/fn` calls, and generating exact-arity call schemas for every declared database relation and schema. (`constrained-decoding-program-schema`: `dynamic-database-aware-json-schema` over `static-schema-file`, `fact-tuples-only`)
- Added an in-memory, zero-I/O Raft-style Quorum WAL consensus module (`@lionlang/core/logic/quorum`) wrapping `JournaledDatabase` with a pluggable `QuorumTransport`, enforcing election safety, log matching, conflict truncation, stale-leader fencing, majority quorum ack before advancing `commitIndex`, and copy-on-write preview validation so invalid transactions fail without polluting the WAL. (`quorum-wal-consensus`: `in-memory-raft-over-journal-with-pluggable-transport` over `single-writer-only`, `io-coupled-raft-library`)

## 2026-11-28 — @lionlang/core 0.21.0, @lionlang/cli 0.20.0

Lion reaches 57/57 (100%) on the public capability corpus (plus 4/4 OpenRuleBench and 3/3 SV-COMP) across `@lionlang/core` 0.21.0 and `@lionlang/cli` 0.20.0. Core adds three-valued Well-Founded Semantics (Van Gelder's alternating fixpoint) for pure recursive `not` in plain Datalog strata—integrating cleanly with downstream rules, `find`, `why` undecided explanations, incremental `maintain`/`assuming`, and CALM analysis—and extends structural induction over unbounded `schema/arrayOf` lists with list-returning helpers, two-lookahead list constructors, snoc-fold induction for `array/reduce` (proving insertion sort sorted for every length), and bounded list counterexample search, alongside a core hotspot complexity reduction pass and `bun run scaling` benchmarks. `@lionlang/cli` 0.20.0 adds CORS and unauthenticated `OPTIONS` preflight support to `lion serve`, fixes browser `window.fetch` binding in `@lionlang/cli/client` (`LionClient`), fixes post-commit revision reporting in SSE `/v1/watch` delta frames, and ships the Live Lion Server drawer in the bundled Fold Map Graph Editor (`@lionlang/repl`) with live commits, reactive SSE watches, copy-on-write branching, CALM/Prolly Merkle inspection, and server-aware static scope.

### Changed

- For universal proofs over unbounded `schema/arrayOf` lists, structural induction now supports list-returning recursive helpers, two-lookahead list constructors (`[]`, `[h]`, `[h1, h2 | t2]`), snoc-fold induction for pure `array/reduce` folds with nested structural induction on the accumulator, and bounded list counterexample search up to length 8. (`list-snoc-fold-induction` is `supported`)
- Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata (`negation-through-recursion` is `accepted`)
- Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes (`lion-serve-cors` is `supported`)
- add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette for connecting (`baseUrl`, optional `tenantId` and in-memory bearer token), evaluating or committing the current document, streaming live SSE `watch` deltas, forking/merging/deleting branches, and inspecting CALM monotonicity and Prolly Merkle roots. (`repl-live-server` is `supported`)

### Fixed

- SSE watch delta frames from `lion serve` now report the post-commit revision (`target.revision + 1` on writers), the Fold Map Graph Editor injects connected server relations and schemas into its static analyzer so incremental commits show zero false unbound-name warnings, and `@lionlang/cli` typechecks cleanly under Effect v4 with zero errors. (`live-server-scope-and-sse-revision` is `fixed`)

### Decided

- Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint) (`negation-through-recursion`: `well-founded-semantics` over `stratified-only`, `unrestricted-questions`)
- Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes, fix `LionClient` to wrap `globalThis.fetch` and invoke `fetchFn` unbound so browser `window.fetch` works natively, and add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette (`repl-live-server-transport`: `cors-direct-client` over `nitro-proxy`, `cli-workspace-dep`)

### Rules

- Under `stratified-questions`, every question—including a goal under `not`—was refused through recursion (rule `stratified-questions` withdrawn)
- Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint): positive atoms read the definitely-true set `T`, `not` reads the complement of the possibly-true upper bound `U`, and cyclic tuples in `U \ T` remain undecided. (rule `well-founded-negation`)

## 2026-11-28 — @lionlang/core 0.20.0, @lionlang/cli 0.19.0

Lion ships the complete distributed scaling architecture across `@lionlang/core` 0.20.0 and `@lionlang/cli` 0.19.0. Core adds history-independent SHA-256 Prolly trees (`@lionlang/core/logic/prolly`) with localized prefix reuse, bounded LRU `CachedBlockStore`, O(log N + K) `scanProllyRange`, crash-atomic O(diff) `syncProllyTrees`, and incremental Prolly checkpoints (`snapshotDatabaseToProlly` / `loadDatabaseFromProlly`); a SlateDB-inspired `ObjectStoreJournalStore` (`@lionlang/core/logic/object-store`) with numbered CAS manifests, `writerEpoch` zombie-writer fencing, snapshot pinning, global mark-and-sweep GC (`sweepUnreferencedBlocks`), zero-copy prefix cloning, `ObjectStoreBlockStore`, and `DurableObjectObjectStore`; batched WAL group commit (`commitBatch`), 21.6x faster multi-form `begin` commits, 13.5x faster CoW `fork()`, and SWMR `ReadReplica`; static CALM monotonicity analysis and coordination-free lattice delta sync (`@lionlang/core/logic/calm`); and out-of-core paged LSM Z-set relation spines (`@lionlang/core/logic/spine`) integrated transparently into Datalog (`spillRelation`, persistent manifests, direct indexed `query`/`find` lookups without full hydration). `@lionlang/cli` adds zero-dependency `FsObjectStore`, `S3ObjectStore` (Web Crypto SigV4 + `If-None-Match` CAS), and `SqliteObjectStore` (`bun:sqlite` / `node:sqlite`), durable `--store` / `--replica` / `--multi-tenant` actor hibernation (`TenantHost`), WAL group commit (`--group-commit-ms`), auto-compaction (`--compact-every`), `--spill-threshold`, background Prolly anti-entropy gossip (`--peer`), bearer-token auth (`--auth-token`), and the typed HTTP+SSE `@lionlang/cli/client` SDK (`LionClient`).

### Added

- Adds static CALM monotonicity analysis (`analyzeCalm`) and coordination-free lattice delta synchronization (`extractMonotonicDelta`, `mergeMonotonicDelta`) in `@lionlang/core/logic/calm`, partitioning relations into confluent monotonic/lattice strata vs. non-monotonic points of order (`not`, unmerged keyed upserts, non-lattice aggregates, `assuming`, opaque host calls, and invariants). (`calm-monotonicity-analysis-and-lattice-sync` added)
- Eliminates upfront full-snapshot serialization on multi-form `begin` commits and `JournaledDatabase.fork()` by rolling back from the journal only on partial-mutation failure and using copy-on-write `ForkedJournalStore` overlays with direct in-memory cloning (~36x faster multi-form `begin` commits and ~9.5x faster `fork()` at 20,000 facts). (`fast-journal-rollback-and-cow-fork` added)
- Adds SlateDB-inspired object-store journaling (`@lionlang/core/logic/object-store`) with a pluggable `ObjectStore`/`MemoryObjectStore` contract, numbered CAS manifests, `writerEpoch` zombie-writer fencing, reader snapshot pinning (`pinSnapshot`/`unpinSnapshot`) with safe garbage collection (`gc`), and zero-copy prefix clones (`cloneToPrefix`), alongside single-writer multi-reader `ReadReplica` (`openReadReplica` in `@lionlang/core/logic/journal`) with incremental WAL tailing. (`object-store-journal-fencing-and-swmr-replicas` added)
- Adds content-addressed Probabilistic B-Trees (`@lionlang/core/logic/prolly`) with history-independent key-defined chunking, pluggable `BlockStore`/`MemoryBlockStore`, incremental copy-on-write mutations (`applyProllyMutations`), O(diff) Merkle subtree-skipping diffs (`diffProllyTrees`), and order-independent database Merkle snapshots (`snapshotDatabaseToProlly`) integrable with `createProofEnvelope({ modelHash })`. (`prolly-tree-snapshots-and-merkle-diffs` added)
- Wires durable `--store`, SWMR read-only `--replica` (with optional `--sync-ms` background WAL tailing), CALM inspection (`GET /v1/calm`, `lion_calm`), peer-to-peer monotonic delta sync (`GET`/`POST /v1/delta`, `lion_sync`), Prolly Merkle root inspection (`GET /v1/merkle`), compaction & GC (`POST /v1/compact`, `lion_compact`), and zero-copy prefix cloning (`POST /v1/clone`) into `lion serve` and `lion mcp`. (`durable-store-swmr-replica-and-calm-sync-server` added)
- Adds concrete zero-dependency `ObjectStore` adapters in `@lionlang/cli`: `FsObjectStore` (local directory with atomic temp-rename puts and POSIX `wx` create-exclusive CAS) and `S3ObjectStore` (Web Crypto AWS SigV4 + `If-None-Match: *` CAS for S3, R2, MinIO, Tigris, and GCS), plus `openStoreFromSpec` for `file://`, local paths, and `s3://bucket/prefix`. (`fs-and-s3-object-store-adapters` added)
- Upgrades `applyProllyMutations` in `@lionlang/core/logic/prolly` with localized untouched-prefix leaf pointer reuse (preserving bit-for-bit history independence) and caches `merkleRoot()` per database revision on `JournaledDatabase` and `ReadReplica` for O(1) repeated `ProofEnvelope` hashing. (`incremental-prolly-splice-and-cached-merkle-root` added)
- Adds an out-of-core paged LSM Z-set relation spine (`LsmSpine`, `spillDatabaseRelation`, `hydrateRelationSlice`) in `@lionlang/core/logic/spine` backed by immutable Prolly SST runs, a bounded LRU block cache, lazy paged secondary column indexes, and tiered weight compaction. (`out-of-core-paged-lsm-relation-spine` added)
- Adds O(diff) Prolly Merkle range-sync (`syncProllyTrees`, `extractProllyDeltaFacts`, `scanProllyRange`, and bounded LRU `CachedBlockStore`) to `@lionlang/core/logic/prolly`, plus `ObjectStoreBlockStore` and `DurableObjectObjectStore` in `@lionlang/core/logic/object-store`. (`prolly-merkle-range-sync-and-durable-object-store` added)
- Adds zero-dependency `SqlObjectStore` / `SqliteObjectStore` (`sqlite://` via `bun:sqlite` or `node:sqlite`), multi-tenant actor hibernation (`TenantHost`, `lion serve --multi-tenant`, `/v1/tenants/:id/...`), and HTTP/MCP Prolly range-sync (`POST /v1/prolly/blocks`, `POST /v1/sync/prolly`, `lion_sync` `action='prolly'`) to `@lionlang/cli`. (`sqlite-store-multitenant-hibernation-and-prolly-sync-server` added)
- Adds incremental content-addressed Prolly checkpoints (`loadDatabaseFromProlly`, `ObjectStoreJournalStore.blockStore`) and batched WAL group commit (`commitBatch`, `appendBatch`, `--group-commit-ms`, `--compact-every`) so compaction uploads only changed Prolly blocks and concurrent commits coalesce into a single object-store PUT. (`incremental-prolly-checkpoints-and-wal-group-commit` added)
- Adds bearer-token authentication (`--auth-token` / `LION_AUTH_TOKEN`), background Prolly anti-entropy gossip (`--peer`, `--peer-sync-ms`), updated CLI and TypeScript API docs (`docs/docs.html`, `README.md`), and a runnable Cloudflare Workers Durable Object example host (`packages/examples/cloudflare-do.ts`). (`peer-gossip-auth-docs-and-cloudflare-do-example` added)
- Integrates `LsmSpine` transparently into `LogicDatabase` (`spillRelation`, `evictSpilledRelations`, `ensureSpinesHydrated`): direct indexed queries read O(log N + K) spine blocks without full hydration, rules and queries hydrate on demand, mutations mirror into attached spines after invariants pass, and Prolly snapshots match in-memory databases. (`transparent-paged-relations-in-datalog` added)
- Adds crash-atomic bottom-up internal block commits in `syncProllyTrees`, persistent `LsmSpine` manifests (`saveManifest`, `loadManifest`, `saveSpineToObjectStore`, `loadSpineFromObjectStore`), multi-atom and `find` demand-slice queries without full hydration, and `--spill-threshold` auto-spilling in `lion serve`. (`persistent-spines-and-crash-atomic-prolly-sync` added)
- Adds reachability mark-and-sweep GC for obsolete checkpoints and unreachable content-addressed Prolly `blocks/` (`collectProllyBlockHashes`, `sweepUnreferencedBlocks`, `ObjectStoreJournalStore.gc()`) respecting pinned snapshots, zero-copy clones, and persisted spines. (`prolly-block-mark-and-sweep-gc` added)
- Exports a zero-dependency typed HTTP + SSE client SDK (`@lionlang/cli/client`, `LionClient`) with lossless wire encoding, automatic `commitWithRetry` OCC retries, `.tenant(id)` scoping, streaming SSE `watch()`, and fault-injection chaos property tests covering split-brain races, mid-commit crashes, and 3-node partition-heal convergence. (`typed-lion-client-sdk-and-chaos-tests` added)

## 2026-11-26 — @lionlang/core 0.19.0, @lionlang/cli 0.18.0, @lionlang/ui 0.1.0

Lion ships the production agent-platform runtime across `@lionlang/core` 0.19.0, `@lionlang/cli` 0.18.0, and the inaugural `@lionlang/ui` 0.1.0 release. Core adds sandboxed execution (`safeStdlib`, `ExecutionMeter`, `ExecutionLimits`, `DatabasePermissions`, `runWithMetrics`, uncatchable `ResourceLimitError`/`PermissionError`), lossless rational wire encoding (`encodeWire`/`decodeWire`), a WAL-backed `JournaledDatabase` with compaction, point-in-time `checkout()`, optimistic concurrency (`ConflictError`), and `fork()`/`merge()`, Draft 2020-12 JSON Schema export (`schemaToJsonSchema`), RFC 6902 lint autofixes (`autofixChecks`, `applyJsonPatch`), cryptographic Ed25519 + SHA-256 `ProofEnvelope` signing and trusted-kernel verification (`createProofEnvelope`/`verifyProofEnvelope`), query planner/profiler helpers (`explainPlan`, `profileRun`), and pure synchronous `string/sha256`, `string/base64-encode`, and `string/base64-decode`. `@lionlang/cli` adds native `lion mcp` (JSON-RPC 2.0 MCP server) and `lion serve` (HTTP+SSE server with reactive `/v1/watch`). `@lionlang/ui` ships declarative JSON UI bindings (`ui/card`, `ui/slider`, `ui/why`, `ui/proof`, plus deliverable primitives `ui/chart`, `ui/timeline`, `ui/diff`, and `ui/source`), stateful/streaming `createUiSession()`, and a zero-dependency DOM renderer.

### Added

- Redesigns `lionlang.dev` into a calm, agent-friendly landing page with a one-click agent prompt bar and a unified gallery of four live interactive and streaming `@lionlang/ui` examples (streaming agent/research feed, dynamic form & pricing, verifiable auth & formal proofs, and live knowledge-graph topology), each leading with rendered UI and a `View / edit Lion JSON` toggle. (`agent-friendly-ui-landing-page` added)
- Adds the `@lionlang/ui` package with pure JSON-serializable UI bindings (`ui/stack`, `ui/row`, `ui/grid`, `ui/card`, `ui/metric`, `ui/alert`, `ui/table`, `ui/progress`, `ui/slider`, `ui/input`, `ui/select`, `ui/toggle`, `ui/button`, `ui/why`, `ui/proof`, and `ui/node?`), stateful and streaming `createUiSession()` backed by one `LogicDatabase`, and a zero-dependency XSS-safe DOM patcher (`@lionlang/ui/dom`). (`lionlang-ui-package` added)
- `@lionlang/site-runtime` generates and checks `docs/llms.txt` and `docs/llms-full.txt` alongside `docs/docs.html` from the same Diátaxis documents and live-evaluated examples, giving coding agents a verified machine-readable reference at `https://lionlang.dev/llms.txt`. (`site-llms-txt` added)
- `@lionlang/ui` adds a themeable default stylesheet (`@lionlang/ui/styles.css`) driven by `--lion-ui-*` CSS variables with a built-in `light` preset, per-slot `classes` / `unstyled` and per-node `className` overrides in `renderUi()`, and replaces native `<select>` with a custom accessible dropdown menu. (`lionlang-ui-customizable-css` added)
- Separates landing-page copy from live `@lionlang/ui` output on `lionlang.dev` by moving example intros onto the page background and framing evaluated output inside a labeled dot-grid `Lion output` viewport. (`site-framed-lion-output` added)
- Adds incremental WAL journaling (`@lionlang/core/logic/journal`) with `JournalStore`/`MemoryJournalStore`, `JournaledDatabase` whole-transaction atomicity, checkpoint compaction (`compact`), historical time-travel (`checkout`), optimistic concurrency control (`expectedRevision` with `ConflictError`), and persistent copy-on-write branching (`fork` and `merge`). (`incremental-journal-branching-occ` added)
- Adds LLM authoring and agent transport primitives: Draft 2020-12 JSON Schema export (`@lionlang/core/logic/json-schema`), machine-applicable RFC 6902 JSON Patch quick-fixes (`@lionlang/core/analysis/autofix`), first-class MCP JSON-RPC 2.0 and HTTP+SSE servers (`lion mcp` and `lion serve` in `@lionlang/cli` with real-time `/v1/watch` delta streams), and a zero-dependency Python client SDK (`clients/python/`) with exact `Fraction` wire support. (`json-schema-autofix-mcp-http-python` added)
- Adds sandboxed evaluation in `@lionlang/core`: capability-scoped `safeStdlib` omitting host JS reflection and console I/O, cooperative execution limits (`maxSteps`, `maxDurationMs`, `maxFacts`) and `runWithMetrics`/`onMetrics` metering, fine-grained `DatabasePermissions` (`readOnly`, per-mutation flags, and `writableRelations` while still allowing `assuming`), and lossless JSON wire encoding (`encodeWire`/`decodeWire`/`stringifyWire`/`parseWire`) for exact rationals and large integers. (`sandbox-limits-permissions-wire` added)
- Adds portable signed proof and audit envelopes (`@lionlang/core/logic/envelope`) using Web Crypto SHA-256 + Ed25519 alongside Lion's trusted `verifyProof` kernel, plus database dependency plan inspection and execution profiling (`@lionlang/core/evaluation/profile`). (`signed-proof-envelopes-and-profiler` added)
- Adds pure synchronous `string/sha256`, `string/base64-encode`, and `string/base64-decode` to the standard library, and extends `@lionlang/ui` with XSS-safe deliverable components `ui/chart`, `ui/timeline`, `ui/diff`, and inline quote-highlighting `ui/source`. (`string-sha256-base64-and-ui-deliverables` added)

## 2026-11-25 — @lionlang/core 0.18.0, @lionlang/cli 0.17.0

Lion adds first-class formal proof-building and research-KB primitives across the logic layer and symbolic solver. `proof/prove` proves universal (`["not", ["exists", ...]]`) or empirical database goals in one call, returning kernel-verifiable certificates, induction proofs, grounded `why` provenance (`facts` and `assumptions`), or concrete `counterexample` witnesses. `proof/bounds` computes exact tight `[min, max]` intervals with endpoint witnesses and kernel-checkable certificates across continuous linear (Fourier-Motzkin), integer and mixed-integer linear (Omega + branch-and-bound), linear-fractional ratios `num / den` (continuous Charnes-Cooper and integer Dinkelbach iteration), univariate quadratic and coupled bilinear `x * y` objectives (2D polygon projection, interior edge stationary points, and integer slicing), symbolic `time/` (`time/add`, `time/diff`, `time/fromParts`), and relational database constraints. `proof/valid?` rejects forged `{check: true}` objects, verifies `proof/bounds` results directly, tightens `why` derivation checks, and adds 2-argument claim-bound verification (`atLeast`, `above`, `atMost`, `below`, `min`, `max`, `unsat`, relation names, and ground atoms). `proof/rules` handles research-grade frames with single-column schema invariants, nested pattern destructuring, `in`/`schema/fits?` filters, sound aggregate output domains, and anonymous column pruning. The logic layer also adds pattern- and goal-driven atomic retraction (`retract ... {"where": goal}` at top level and inside `assuming`), `graph/influence` for exact cumulative weighted multi-hop path propagation, `proof/sensitivity` for all-derivations epistemic fragility and minimal cut sets, model-persisted top-level helper definitions (`define ... {"persist": true}` saved across snapshots, `--database` runs, and `lion check --database`), and expanded Lion-in-Lion lints in `lion check`.

### Added

- Standard library adds `proof/bounds` to compute exact tight `[min, max]` intervals with endpoint witnesses and kernel-checkable `minProof` / `maxProof` certificates across continuous linear, integer, Charnes-Cooper linear-fractional ratio, and relational database constraints. (`proof-bounds-exact-intervals` added)
- Standard library adds `proof/prove` to prove universal (`["not", ["exists", ...]]`) or empirical database goals in one call, returning kernel-verifiable certificates, induction proofs, `why` provenance trees with `facts` and `assumptions`, or concrete `counterexample` witnesses when a universal claim fails. (`proof-prove-and-counterexample-synthesis` added)
- `proof/rules` handles research-grade frames: single-column schema invariants, nested pattern destructuring in atom columns, `in` and `schema/fits?` rule filters, sound abstract output domains for `count`/`countUnique`/`sum`/`mean`/`median`/`unique`/`collect`/`argMin`/`argMax`, and pruning of unused anonymous schema columns. (`proof-rules-research-frames` added)
- The symbolic solver supports exact linear-fractional ratios (`num / den` with symbolic linear denominators, splitting positive and negative denominator signs and optimizing ratios via Charnes-Cooper transformation). (`symbolic-linear-fractional-ratios` added)
- The symbolic solver interprets `time/add`, `time/diff`, and `time/fromParts` (with concrete calendar dates and symbolic clock/offset parts) as exact linear expressions over UTC milliseconds. (`symbolic-time-reasoning` added)
- `retract` (at top level and inside `assuming`) accepts an optional trailing `{"where": goal}` record to atomically retract every row matching one or more patterns whose variables satisfy `goal`, while preserving plain ground-only `retract`. (`conditional-retract-where` added)
- Standard library adds `graph/influence` for exact cumulative weighted path propagation across arbitrary depth (topological DP on DAGs, cycle-avoiding simple-path enumeration on cyclic graphs) and `proof/sensitivity` for all-derivations epistemic fragility (`holds`, `critical`, `redundant`, `resilient`, `minCutSize`, `minimalCuts`). (`graph-influence-and-proof-sensitivity` added)
- Top-level `define` accepts an optional `{"persist": true}` fourth argument to save snapshot-writable helper bindings in the logic database across `--database` runs and snapshots, and `lion check` adds Lion-in-Lion lints for multi-goal `find`/`query` calls and bare logic variables in top-level `fact` forms. (`persisted-define-and-expanded-lints` added)
- `proof/bounds` extends exact interval optimization to mixed-integer linear programs (branch-and-bound), integer and mixed-integer linear-fractional ratios (Dinkelbach iteration), and univariate quadratic and coupled bilinear (`x * y`) objectives (2D Fourier-Motzkin polygon projection, interior edge stationary points, and integer slicing). (`proof-bounds-milp-dinkelbach-bilinear` added)
- `proof/valid?` rejects forged `{check: true}` objects, verifies `proof/bounds` results directly, tightens `why` derivation checks, and accepts an optional second `claim` argument (`{"atLeast": ...}`, `{"above": ...}`, `{"atMost": ...}`, `{"below": ...}`, `{"min": ...}`, `{"max": ...}`, `{"unsat": true}`, relation name, or ground atom) for claim-bound verification. (`sound-claim-bound-proof-valid` added)

### Changed

- `proof/bounds` computes exact tight `[min, max]` intervals, endpoint witnesses, and `proof/valid?` certificates across continuous linear, integer, linear-fractional ratio, and database constraints. (`proof-bounds-exact-intervals` is `works`)
- `proof/prove` returns kernel-verifiable certificates for valid universal claims, concrete counterexample witnesses for failing universal claims, and grounded `why` provenance (`facts` and `assumptions`) for empirical database goals. (`proof-prove-and-counterexample-synthesis` is `works`)
- `proof/rules` proves schema preservation over relations with single-column schema invariants, nested record patterns, `in`/`schema/fits?` filters, and aggregate heads. (`proof-rules-research-frames` is `works`)
- Symbolic division by a linear expression handles both positive and negative denominators with exact sign flips and proves or refutes coupled ratio inequalities. (`symbolic-linear-fractional-ratios` is `works`)
- `proof/prove` and `proof/bounds` reason symbolically over `time/add`, `time/diff`, and `time/fromParts` for exact UTC interval proofs and SLA checks. (`symbolic-time-reasoning` is `works`)
- `retract` with `{"where": goal}` atomically retracts all matching rows at top level and inside `assuming` without affecting plain `retract`. (`conditional-retract-where` is `works`)
- `graph/influence` computes exact cumulative weighted path propagation over multi-hop graphs and `proof/sensitivity` computes exact single-point-of-failure facts and minimal cut sets across all derivations. (`graph-influence-and-proof-sensitivity` is `works`)
- `define` with `{"persist": true}` persists helper definitions across snapshots and database runs while leaving plain 3-argument `define` ephemeral. (`persisted-define-and-expanded-lints` is `works`)
- `proof/bounds` computes exact tight `[min, max]` bounds and endpoint witnesses for integer linear-fractional ratios (via Dinkelbach) and coupled bilinear products (including interior edge stationary points). (`proof-bounds-milp-dinkelbach-bilinear` is `works`)
- `proof/valid?` rejects forged `{check: true}` objects, validates `proof/bounds` records directly, and checks optional 2-argument claim bindings. (`sound-claim-bound-proof-valid` is `works`)

## 2026-11-24 — @lionlang/core 0.17.0, @lionlang/cli 0.16.0

Lion proves universal properties by structural, numeric, and rule induction (`proof/rules`) with a zero-solver proof kernel (`proof/valid?`), decides `schema/includes?` across every value kind and recursive named schemas, and extends the symbolic solver to exact multivariate polynomials, univariate quadratics, division/rounding/remainder, bounded recursive lambdas, and idiomatic object, array, boolean, aggregate, and quantity operations. `why` is now a first-class composable question across `query`, `find`, `rule`, `cond`, `invariant`, and `assuming`, paired with `proof/facts` and `proof/assumptions` for ground provenance extraction. The standard library adds the deterministic UTC `time` module (`time/parse`, `time/fromParts`, `time/format`, `time/parts`, `time/diff`, `time/add`), Unicode regex and quote normalization (`string/matches?`, `string/match`, `string/matchAll`, `string/normalize`), string/value ordering and structural `array/includes?`, everyday array/string/object helpers (`array/filter`, `array/reverse`, `array/sort`, `array/at`, `array/indexOf`, `array/find`, `string/chars`, `string/trim`, `string/toLowerCase`, `string/toUpperCase`, `string/replaceAll`, `object/json-parse`, `object/entries`, `object/fromEntries`, `object/merge`), `aggregate/median`, `aggregate/argMin`/`argMax`, and six ontology and knowledge-graph algorithms (`graph/cycles`, `graph/transitiveReduction`, `graph/betweenness`, `graph/lca`, `graph/simplePaths`, `graph/dominators`). Recursive and mutually recursive lambdas close and snapshot cleanly in rules, and static analysis catches wrong-arity calls and unsafe declarations with runtime messages. `@lionlang/cli` adds `--eval`, stdin `-`, `--bind`/`--bind-file`, multi-file atomic runs, `--read-only`, `lion check --database`, `lion inspect [--derived]`, and `lion diff [--derived]` with read-only `--apply` counterfactual preview.

### Added

- `array/filter` keeps items of a list for which a boolean predicate gives `true`, in plain code, waiting rules, and the symbolic solver: `["array/filter", ["array/make", 1, 5, 2], ["lambda", ["x"], ["number/greaterThan", "x", 2]]]` gives `[5]`. (`array/filter` added)
- `array/reverse` reverses a list in plain code, waiting rules, and the symbolic solver: `["array/reverse", ["array/make", 1, 2, 3]]` gives `[3, 2, 1]`. (`array/reverse` added)
- `array/sort` sorts a list in ascending canonical order or stably by an optional two-argument boolean comparator, in plain code, waiting rules, and the symbolic solver: `["array/sort", ["array/make", 3, 1, 2]]` gives `[1, 2, 3]`. (`array/sort` added)
- The `lion` and `lion check` commands accept `--eval` (`-e`) for inline JSON programs and `-` (or piped stdin) for standard input, and `lion check --database <file>` loads a saved database read-only so its relations and schemas are in scope without modifying the file. (`cli-eval-stdin-check-database` added)
- `schema/includes?` decides inclusion across all value kinds (`value/number?`, `value/integer?`, `value/string?`, `value/array?`, `value/object?`, `value/function?`, `value/symbol?`, `value/promise?`, `value/unknown?`, `value/undefined?`, `value/any?`), open records and lists (`schema/open` without rest), and unbounded collections (`schema/arrayOf` without `most`, `schema/recordOf`), e.g. `["schema/includes?", "value/number?", "value/integer?"]` gives `false` and `["schema/includes?", "value/string?", "value/number?"]` gives `false`. (`schema-inclusion-across-kinds` added)
- The symbolic solver runs full Lion expressions inside lambdas (`=`, `and`, `or`, `not`, `in`, `begin` with local `define`, `match`, `schema/fits?`, `[]`, `array/slice`, `array/zip`), suspended closures referencing logic variables, and recursive functions over bounded inputs with dead-branch pruning and Shannon-decomposed negation, proving recursive sorts such as insertion sort and merge sort over `["schema/arrayOf", "value/integer?", 4]`. (`solver-full-forms-and-recursion` added)
- The symbolic solver decides `number/floor`, `number/ceiling`, `number/round` (with optional constant places), `number/remainder` by any known non-zero divisor, and `value/integer?` on arbitrary real expressions via exact Skolem integer variables, e.g. `["query", ["not", ["exists", ["?n"], ["and", ["schema/fits?", "?n", "value/integer?"], ["=", ["number/remainder", "?n", 2], 0], ["not", ["value/integer?", ["number/divide", "?n", 2]]]]]]]` proves every even integer halves to an integer (`[{}]`). (`solver-rounding-and-remainder` added)
- Static analysis (`analyze`, `lion check`, and the graph editor) reports wrong-arity calls to standard library functions, declared relations, declared schemas, immediate lambdas, and unmutated single-site defined lambdas with the exact runtime arity message. (`static-arity-diagnostics` added)
- `string/chars` splits a string into its Unicode characters in order, keeping astral characters whole: `["string/chars", "a𝄞b"]` gives `["a", "𝄞", "b"]`. (`string/chars` added)
- Added CIC-inspired recursive schema inclusion (`schema/includes?` over recursive and mutually recursive named schemas, uninhabited recursive schemas, and least-fixed-point loops), structural and numeric induction with CIC purity and termination guard verification plus exact polynomial cancellation, rule induction over rule-defined relations (`proof/rules`), Omega integer split certificates (`kind: "split"`), and a zero-solver trusted proof kernel (`proof/valid?`). (`cic-induction-and-proofs` added)
- The `lion` and `lion check` commands accept repeatable `--bind` (`-b`) `name=<json>` and `--bind-file` `name=<path>` flags that inject top-level JSON bindings while preserving exact numbers. (`cli-bind-and-bind-file` added)
- Standard library adds `object/json-parse` (with exact numbers), `object/entries`, `object/fromEntries`, `object/merge`, `string/trim`, `string/toLowerCase`, `string/toUpperCase`, `string/replaceAll`, `array/at` (with negative indices and optional fallback), `array/indexOf` (structural equality), and `array/find` (with optional fallback), integrated across plain code, logic waiting, and the interop grid. (`everyday-stdlib-helpers` added)
- Self-recursive and mutually recursive lambdas are closed into self-contained blocks when a rule is written, so redefining a name later does not change the rule, and a snapshot writes a rule holding a recursive or mutually recursive lambda as a self-contained block that reloads, deduplicates, and retracts cleanly. (`recursive-lambda-snapshots` added)
- The symbolic solver reasons over idiomatic Lion expressions: `object/set`, `object/remove`, `object/merge`, `object/keys`, `object/values`, `object/entries`, `object/fromEntries`, `object/get-path`, `boolean/xor`, `boolean/nand`, `boolean/nor`, `boolean/equals?`, all `value/*` predicates plus `value/identity`, concrete and symbolic `func/partial`, guarded `schema/assert` and contracted lambdas, `array/at` (including symbolic indices), `array/indexOf`, `array/find`, `array/range`, `aggregate/*`, and `quantity/*`. (`solver-idiomatic-lion` added)
- The symbolic solver represents exact multivariate polynomials (including `number/power` with non-negative integer literal exponents) to cancel higher-degree terms automatically and decides univariate quadratic equations and inequalities over reals and integers via exact rational discriminant roots and BigInt integer root bracketing, closing corpus gap `induction-sum-of-odd-numbers`. (`solver-polynomials-and-quadratics` added)
- Static analysis (`analyze`, `lion check`, and the graph editor) shares runtime validation helpers to flag invalid `relation`, `query`, and `invariant` declarations and options, anonymous or unsafe `rule` heads, unsafe top-level `find` templates, and logic variables in ground `fact`s with exact runtime error messages, and warns on duplicate lambda parameters, unreachable `cond` branches after unshadowed `else`, and near-miss unbound bare call heads. (`static-declaration-and-safety-checks` added)
- Aggregate module adds `aggregate/median` (exact rational middle or midpoint, preserving match multiplicity in rules) and `aggregate/argMin` / `aggregate/argMax` (value of the `[key, value]` pair with least or greatest numeric or string key, breaking ties deterministically by smaller value), integrated across plain code, rules, incremental maintenance, and the symbolic solver. (`aggregate-median-and-arg-extrema` added)
- The `lion` CLI adds `lion inspect [--derived]` to summarize a saved database's ontology (relations, columns, keys, merges, schemas, invariants, and counts) as JSON, accepts multiple program files executed atomically in one invocation, skips rewriting an existing `--database` when no committed changes occurred, and adds `--read-only` (`-r`) to run exploratory programs without touching disk. (`cli-inspect-multifile-readonly` added)
- `why` is a first-class question obeying Lion's asking and waiting rules: inside a `query`, `find`, `rule`, `cond`, `invariant`, or `assuming`, `["why", fact]` waits for its variables to be bound and explains the row against the current (or assumed) database, snapshots cleanly, and re-derives when underlying facts change. (`composable-why` added)
- Graph module adds `graph/cycles` (non-throwing canonical shortest directed cycle per cyclic strongly connected component, including self-loops), `graph/transitiveReduction` (unique minimal Hasse DAG edges), and `graph/betweenness` (Brandes's directed betweenness centrality, supporting optional non-negative edge weights). (`graph-ontology-algorithms` added)
- Standard library adds `string/lessThan`, `string/greaterThan`, `string/lessThanOrEqualTo`, `string/greaterThanOrEqualTo` (code-unit order matching `query` `"order"` and `array/sort`), `value/equals?`, and `value/compare` (-1, 0, 1 total order, with symbolic solver support), and unifies `array/includes?` on Lion's structural `sameValue` equality (matching `array/indexOf`, `=`, and `in`). (`string-order-value-compare-and-structural-includes` added)
- The `lion` CLI adds `lion diff` to compute deterministic semantic diffs between two saved databases or preview the in-memory impact of `--apply` / `--eval` steps without touching disk, including derived conclusion deltas with `--derived`; `@lionlang/metrics` adds `bun run efficacy [--against <ref>]` to benchmark Lion's efficacy for AI agents building deep research knowledge bases, ontologies, and graphs. (`cli-semantic-diff-and-kb-efficacy-benchmark` added)
- Graph module adds `graph/lca` (lowest common ancestors and shortest hop distances in any DAG), `graph/simplePaths` (all cycle-free directed paths up to `maxHops` with optional weights), and `graph/dominators` (immediate dominator tree rooted at `start`). (`graph-lca-simplepaths-dominators` added)
- Proof module adds `proof/facts` and `proof/assumptions` to extract deduplicated, canonically sorted ground (`given: true`) facts and leaf closed-world absences from any `why` explanation tree. (`proof-provenance-extractors` added)
- String module adds Unicode regular expression matching and extraction (`string/matches?`, `string/match`, `string/matchAll` with stateless flags from `i`, `m`, `s` and pure JSON match records) and canonical quote/entity normalization (`string/normalize`). (`string-regex-and-normalize` added)
- Standard library adds the deterministic proleptic Gregorian UTC `time` module (`time/parse`, `time/fromParts`, `time/format`, `time/parts`, `time/diff`, `time/add`) operating on exact integer UTC epoch milliseconds with zero host-timezone dependency. (`utc-time-module` added)

### Changed

- `schema/includes?` gives `false` for `value/number?` in `value/integer?`, `value/string?` in `value/number?`, and open records in exact records, and `true` when an unbounded `schema/arrayOf` is covered by a `schema/anyOf` of empty and open lists. (`schema-includes-across-kinds` is `decided`)
- The symbolic solver evaluates `begin` with local `define`, `match`, `=`, `and`, `or`, `not`, `in`, `schema/fits?`, and recursive functions over bounded lists. (`solver-recursive-lambda-bounded-lists` is `decided`)
- The symbolic solver decides `number/remainder` by a known non-zero divisor, `number/floor`, `number/ceiling`, `number/round`, and `value/integer?` on arbitrary numbers. (`solver-remainder-known-divisor` is `decided`)
- proof/valid? verifies linear refutation certificates, Omega integer split trees, case splits, induction proofs, lemma compositions, and `why` derivation trees using plain arithmetic without invoking the solver, and rejects forged or empty proofs. (`proof-kernel-valid-and-splits` is `valid-and-rejects-forged`)
- proof/rules proves universally over all databases whose base relations fit their declared schemas that every row derived by a relation or mutually recursive relations (including element-preserving `aggregate/min` and `aggregate/max` rules) fits a target schema, returning a kernel-checkable induction proof. (`proof-rules-induction` is `proved-and-valid`)
- schema/includes? decides inclusion between recursive and mutually recursive named schemas by strong structural induction, treats structurally uninhabited recursive schemas as empty, and interprets unguarded loops by least fixed point. (`recursive-schema-inclusion` is `decided`)
- The symbolic solver proves universal claims (`["not", ["exists", ...]]`) over recursive named schemas, unbounded `schema/arrayOf`, and lower-bounded integers by structural and numeric induction when the recursive functions pass purity and termination guard checks, with exact polynomial cancellation for nonlinear terms. (`solver-structural-and-numeric-induction` is `decided`)
- The 11 everyday standard library helpers (`object/json-parse`, `object/entries`, `object/fromEntries`, `object/merge`, `string/trim`, `string/toLowerCase`, `string/toUpperCase`, `string/replaceAll`, `array/at`, `array/indexOf`, `array/find`) work in plain code and logic rules with exact JSON numbers and structural equality. (`everyday-stdlib-helpers` is `works`)
- The symbolic solver decides proofs using `object/set`, `func/partial`, guarded contracted lambdas and `schema/assert`, `array/at`/`indexOf`/`find`/`range`, `aggregate/*`, and `quantity/*`. (`solver-idiomatic-operations` is `decided`)
- The symbolic solver cancels higher-degree polynomial terms and decides univariate quadratic equations and inequalities over integers and reals. (`solver-univariate-quadratic` is `decided`)
- `aggregate/median`, `aggregate/argMin`, and `aggregate/argMax` agree across plain lists, rule heads, and the symbolic solver. (`aggregate-median-and-arg-extrema` is `works`)
- `why` inside `query`, `find`, `rule`, and `assuming` explains rows against the current or assumed database, matching top-level `why`. (`composable-why` is `works`)
- `graph/cycles`, `graph/transitiveReduction`, and `graph/betweenness` run deterministically over base and derived edge relations. (`graph-ontology-algorithms` is `works`)
- `string/lessThan`..`greaterThanOrEqualTo`, `value/equals?`, `value/compare`, and structural `array/includes?` agree with `=`, `in`, `array/indexOf`, and `array/sort`. (`string-order-value-compare-and-structural-includes` is `works`)
- `graph/lca`, `graph/simplePaths`, and `graph/dominators` run deterministically over base and derived edge relations. (`graph-lca-simplepaths-dominators` is `works`)
- `proof/facts` and `proof/assumptions` compose with `why` across rules, queries, `find`, and `assuming` to derive ground evidence lineage and negative dependencies. (`proof-provenance-extractors` is `works`)
- `string/matches?`, `string/match`, `string/matchAll`, and `string/normalize` extract structured matches and canonicalize typographic quotes, dashes, ellipses, and whitespace inside plain code and Datalog rules. (`string-regex-and-normalize` is `works`)
- `time/parse`, `time/fromParts`, `time/format`, `time/parts`, `time/diff`, and `time/add` normalize timezones, reject impossible dates, round-trip ISO-8601 UTC strings, and compute exact durations. (`utc-time-module` is `works`)

### Fixed

- Self-recursive and mutually recursive lambdas are closed into self-contained blocks when a rule is written, so redefining a name later does not change the rule (`recursive-lambda-name-in-rule` is `closed`, was `looked-up-each-run`)
- a snapshot writes a rule holding a recursive or mutually recursive lambda as a self-contained block that reloads, deduplicates, and retracts cleanly. (`snapshot-rule-holding-recursive-lambda` is `written`, was `error`)

### Decided

- Detect strongly connected cycles of lambdas (including cycles passing through `func/partial`, arrays, records, or aliases) when closing values for rules, invariants, and snapshots, and rewrite each cycle into a lexically hygienic self-contained block `[[lambda, outerNames, [begin, [define, ...], ..., root]], ...outerValues]`. (`recursive-lambda-closing`: `scoped-scc-block` over `unclosed-dynamic-lookup`, `top-level-defines`)

## 2026-11-22 — @lionlang/core 0.16.0, @lionlang/cli 0.15.0

Every number is exact, as Scheme's exact numbers are: a number a program writes is the value its digits write, arithmetic, sums, and means are exact, `["number/add", 0.1, 0.2]` is 0.3, no sum or product overflows past 2^53, and `["number/divide", 1, 3]` is the fraction 1/3, which `number/toString` writes as `1/3`; so what the solver proves about numbers holds of what plain code computes. `array/zip` pairs up lists, `number/round` takes decimal places, `func/apply` spreads its last list as Scheme's `apply` does, a lambda written with one name in place of its parameters takes any number of arguments, and `and` and `or` of no goals and `number/add` and `number/multiply` of no arguments give Scheme's results. `lion check` also runs lints written in Lion, the first of which warns of a list written as a bare array in a rule, a find, or a query. Each rule a message states is told in one wording wherever it is broken, a relation goal finds its rows through the later goal with fewer rows when that is cheaper, and a message shows a value a host function gives that JSON cannot hold as its kind, such as `<Map>` or `<bigint>`, where a bigint made the message fail before. Breaking: integers past 2^53 - 1 and decimals compute exactly instead of failing or rounding, a fraction no decimal writes has no JSON text, and `array/head` and `array/tail` fail on an empty list.

### Breaking

- Integers past 2^53 - 1 are no longer refused, and no sum or product overflows. (`aggregate-sum-non-finite` is `exact`, was `error`; `float-arithmetic-past-exact-range` is `exact`, was `rounded`; `number-overflow` is `exact`, was `error`)
- Arithmetic, sums, and means are exact: `["number/add", 0.1, 0.2]` is 0.3, `["number/add", 9007199254740991, 2]` is 9007199254740993, and `["number/divide", 1, 3]` is the fraction 1/3. (`decimal-sum` is `exact`, was `rounded`; `integer-arithmetic-past-exact-range` is `exact`, was `error`; `integer-division-fraction` is `exact`, was `rounded`)
- A number written in a program or a database is the exact value its digits write, so 0.1 is one tenth and 9007199254740993 is itself; a JavaScript number a host passes stands for the decimal its shortest digits write. (`integer-literal-past-exact-range` is `exact`, was `error`)
- A sum is the exact sum in any order, which replaces the sum rounded once. (`sum-exactly-rounded` is `exact`, was `nearest`)
- `["func/apply", f, null, 1, ["array/make", 2, 3]]` calls `f` with 1, 2, and 3 (`r7rs-6.10-apply-spreads-last-argument` is `spread`, was `error`)
- an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].` (`r7rs-6.4-car-of-empty-list` is `error`, was `null`)
- `array/head` and `array/tail` take a list with an item in it, and an empty list fails (`r7rs-6.4-cdr-of-empty-list` is `error`, was `empty-list`)

### Added

- The research model weighs how Lion should make its numbers exact, so that what its solver proves holds of what its code computes, and how provers such as Lean prove arithmetic no procedure decides. Its page, `research/runs/exact-numbers/`, ranks first of everything left to build making every number exact: integers of any size and fractions, each number read as the value its digits write, which a model of exact numbers estimates would make Lion's adding of decimals take 1.7 times as long. Its probes found that the solver proves that no number between 0 and 1 changes when 0.2 is added and taken away, and that no integer from 2^53 up is unchanged by adding 1, while Lion's own code breaks both, and that Lion rounds 2^53 + 1 without a word. After exact numbers it orders polynomial identities, nonlinear facts from products of hypotheses, and proofs as values a small checker accepts; induction over recursive functions can start now. (`research-exact-numbers` added)
- `bun run history check` counts the rules in force that no probe of Lion checks, beside what the model holds, and `["untested", "?rule"]` lists them (`untested-rules` added)
- `bun run affected` says which test files, checks, and mutations the changes since a commit can reach, picked by Lion rules from a map of what each test file reached when it last ran, and `--run` runs them (`affected-command` added)
- `bun run affected --replay 30` says what picking would have run for each of the last 30 commits, beside everything (`affected-replay` added)
- `bun run mutate --affected` checks only the mutations the changes since HEAD can reach: those in a changed file, and those whose tests a changed file reaches (`mutate-affected` added)
- `bun run affected --map` runs every package's tests once with a setup file that records the source files whose functions each test file ran, the files it read, and whether it ran git (`reach-map` added)
- `bun run capability` grades the corpus and prints how many of each pillar's tasks are passed, and `--solutions` grades a folder of programs in place of the reference programs (`capability` added)
- `packages/metrics/corpus/` holds Lion's public capability corpus: tasks of general computation, logic programming, and formal proofs, each a JSON record {id, pillar, statement, inputs, check, tags, origin} whose check is a Lion lambda that judges what a program gives, with a reference program for each task Lion can do (`capability-corpus` added)
- `LION_HELD_OUT` names a folder outside the repository with the corpus's layout, whose tasks are graded beside the public ones; a folder inside the repository is refused (`held-out-corpus` added)
- Each number has one form: the JavaScript number whose shortest digits write it, when one does, and otherwise an exact rational kept once for each value, in `packages/core/src/numbers/exact.ts`, so equality is identity and hosts mostly see plain numbers. (`numbers/exact` added)
- The research model records Lion with exact numbers built, in step `research/steps/51-en-built.json`: the run's programs run again, and the time to add decimals measured beside main. The solver's two proofs now hold of plain code, every number idea the run weighed is one Lion does already, adding a hundred thousand decimals takes 1.9 times as long against the model's estimate of 1.7, and the proof ideas no longer wait for exact numbers, with induction over recursive functions ranked first of them. (`research-exact-numbers-built-step` added)
- `array/zip` pairs up the items of one or more lists: a list of the first items, then of the second, up to the end of the shortest list. (`array/zip` added)
- Experiments on Lion are recorded in `improvement/` (`improvement-record` added)
- `bun run loop observe` runs every measuring tool through the skill's `see.mjs` and records each line the scoreboard prints, word for word (`loop-command` added)
- The scoreboard runs its tools cheapest first, and with `--fail-fast` stops at the first requirement that is not met (`loop-fail-fast` added)
- give the skill `words/first`, the first item of a list or null, written in plain Lion so that it works on every published CLI (`words/first` added)
- what caused the tries that failed, by the rules in `agent-errors.json` (`agent-error-causes` added)
- `bun run capability --agents` has a headless `claude -p` session work each task of the corpus in a folder of its own outside the repository, with the task's statement, Lion's documentation, `./lion`, and `./try`, and grades what the agents wrote as a suite of its own (`capability-agents` added)
- `./try` runs `solution.json` the way the grader does, with the inputs bound, and prints its value, or why it failed (`corpus-try` added)
- `bun run pairs` runs the interop grid over pairs of its rows: each kind of expression written where another has its variable, in each place the grid has, held to the grid's rule that it gives what plain code gives (`grid-pairs` added)
- --agents            also have agents write a program for each corpus (`loop-agents` added)
- surprising pairs, grid (`loop-pairs` added)
- `bun run loop status` builds the record's model again from its steps before it asks (`loop-status-replays` added)
- `bun run capability --graded <run folder>`: an agents' run that finished, graded again at no cost (`capability-graded` added)
- How often did the loop's predictions come true, for scores, for requirements, and for other questions? (`loop-calibration` added)
- What is the loop's rate: capability tasks gained, per hour of checks and per dollar agents spent? (`loop-rate` added)
- When the map holds the named functions each test ran, a script whose changed lines are all in named functions, or in imports, types, comments, and constants of its own, picks only the tests that ran one of those functions. (`affected-by-function` added)
- The commit hook's `bun run affected --run` logs each check it runs to `out/telemetry.jsonl`: the check, the git tree of the staged files, its seconds, and whether it passed. (`check-telemetry` added)
- Run `self-improvement` (2026-11-21), steps `52-si-frame`, `53-si-lion`, and `54-si-precedents`, at commit 7d623a7 (core 0.15.0). It weighs the nine mechanisms of `plan.md` §5 as ideas in the shared research model (`research-run-self-improvement` added)
- --tasks a,b works only those, as a suite of its own (`loop-agents-tasks` added)
- `bun run measure --messages` groups the messages `bun run measure` counts by the rule each states, with a Lion program, `packages/metrics/src/message-rules.json`, that reads each message as a rule and is given the source's messages as facts: it lists the rules stated in several wordings, the ones kept so on purpose and why, each topic's rules and messages, and the messages no reading covers yet. (`measure-messages-by-rule` added)
- `bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs (`scale-hub-join` added)
- solver disagreements, oracle (`loop-oracle` added)
- `bun run oracle` checks the solver against plain code: goals on one number, bounded and typed by a schema, that the solver decides, run again by plain code at sample points inside the bounds (`solver-oracle` added)
- It also runs lints written in Lion: rules over the program read as data, one fact for each term with its JSON pointer. (`lion-check-lints` added)
- Asks the lints `lion check` runs, Lion rules over a program read as data in [`packages/core/src/analysis/lint.ts`](../core/src/analysis/lint.ts), of every Lion program the repository holds (`variants` added)
- `bun run affected` also names the rules of the project record a change puts at risk, before it is committed. (`affected-at-risk` added)
- `bun run stale` replays the model and lists the evidence a later change to Lion made stale (`research-stale` added)
- which of its present answers rest on them, by the rule `stale_answer` of step `58-si-stale` (`research-stale-answer` added)
- Each folder of [`../suites/`](../suites/) holds a suite with this layout, its tasks drawn from a benchmark of another field, so that Lion is measured by what others measure their tools with and not only by tasks written for it. (`outside-suites` added)
- `openrulebench` | transitive closure with no argument bound and with the first bound, Join1, and DBLP (`suite-openrulebench` added)
- `sv-comp` | `loop-acceleration/simple_1`, `diamond_1`, and `count_by_1` (`suite-sv-comp` added)

### Changed

- A value is written as JSON with each number's digits, and a fraction no decimal writes, such as 1/3, has no JSON text: writing it fails with `ArithmeticError`, as Racket's JSON library refuses it, and `number/toString` writes it as `1/3`, which `number/fromString` reads back. (`json-of-fraction` is `error`)
- `number/toString` writes it as `1/3`, which `number/fromString` reads back. (`number-from-string-past-exact-range` is `exact`, was `null`; `number-to-string-fraction` is `fraction-text`)
- `number/round` takes a number of decimal places. (`number-round-places` is `half-up`)
- The solver reads numbers through the same rationals, so what it proves about numbers holds of what plain code computes. (`solver-proof-holds-of-plain-code` is `holds`, was `rounds`)
- so `(and 1 2)`, `(or #f 3)`, and `(not 3)` fail where Scheme gives 2, 3, and #f (`r7rs-4.2.1-and-gives-last-value` is `error`; `r7rs-4.2.1-or-gives-first-true-value` is `error`; `r7rs-6.3-not-of-non-boolean` is `error`)
- A `cond` case is a condition and one result (`r7rs-4.2.1-cond-clause-sequence` is `error`)
- Forcing a promise while it is being forced fails (`r7rs-4.2.5-force-reentrant` is `error`)
- `func/catch` gives its handler a record of the failure (`r7rs-4.2.7-raise-handler-gets-raised-object` is `record`)
- `object/set` gives a new one (`r7rs-5.5-record-modifier-mutates` is `unchanged`)
- A continuation resumes once (`r7rs-6.10-continuation-resumed-twice` is `error`)
- `array/map` takes one list and the function (`r7rs-6.10-map-several-lists` is `error`)
- A string's positions and length count UTF-16 code units (`r7rs-6.7-string-length-counts-characters` is `two`)
- `and` of no goals holds and `or` of no goals does not (`r7rs-4.2.1-and-no-arguments` is `true`, was `error`; `r7rs-4.2.1-or-no-arguments` is `false`, was `error`)
- none gives what combining nothing gives: 0, 1, "", and [] (`r7rs-6.2.6-add-no-arguments` is `zero`, was `error`; `r7rs-6.2.6-multiply-no-arguments` is `one`, was `error`; `r7rs-6.4-append-no-arguments` is `empty-list`, was `error`; `r7rs-6.7-string-append-no-arguments` is `empty-string`, was `error`)
- The skill's versions now leave out a task folder's own files wherever the folder is, as they always left out `.lion/` (`reasoning-task-folder-in-versions` is `left-out`)
- the commit hook builds the workspace and runs `bun run affected --run`: the test files and checks the change since HEAD can reach (`pre-commit-hook-agent-branch` is `picked-tests`)
- A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them. (`r7rs-4.1.4-lambda-rest-parameter` is `list`, was `error`)
- It stops starting tasks before what it spent could pass --budget (`capability-agents-budget` is `stops-before-the-budget`)
- A gap is a task Lion cannot express yet, so no agent works it. (`capability-agents-gaps` is `not-worked`)
- Held-out tasks keep their runs in their own folder, so nothing of them reaches the repository. (`capability-agents-held-out-runs` is `outside-the-repository`)
- A pair's cell that is an exception where neither of its rows has one in that place is a surprise (`grid-pair-surprises` is `none`)
- the inner row's own variables and the relations it declares are renamed apart from the outer row's words (`grid-pairs-hygiene` is `renamed-apart`)
- `paid_off` then names the problem's question, and a direction's misses, its patience, and its place in "Where should the next experiment go?" count both kinds of payoff (`reasoning-fix-pays-off` is `paid-off`)
- A run of some of the tasks answers another question than a run of all of them, so its suite says how many it chose. (`capability-agents-subset-suite` is `named-by-its-count`)
- a workload past the limit is timed again, and counts only when it is past the limit both times: a real regression shows in both, and noise seldom does (`loop-scale-past-the-limit` is `timed-again`)
- The experiment function-reach stopped after scale: the workload of a rule that invents grew as n^1.3 under a load of 14, with no change to @lionlang/core (`loop-scale-under-load` is `noisy`)
- A run that fails runs again, and the tasks that fail then are the ones that count: one test's time can pass a limit under the machine's load, and a real failure fails twice. (`loop-failed-tests` is `run-again`)
- Both runs go to the telemetry, so a run that failed once and passed once is a flaky check there, not a version that breaks a constraint. (`loop-tests-telemetry` is `logged`)
- A changed line belongs to the innermost named function around it, which a test reaches whenever it reaches the anonymous ones inside (`affected-changed-line` is `innermost-named-function`)
- a changed constant of the file's own touches the named functions that mention it (`affected-private-constant` is `functions-that-mention-it`)
- A function no test ran is read as its whole file. (`affected-unran-function` is `whole-file`)
- A check that passed and failed on the same tree is flaky, since the files did not decide its outcome. `bun run loop flaky` lists them, and the scoreboard counts them as `flaky checks, telemetry`. (`flaky-check` is `passed-and-failed-on-one-tree`)
- A filter that fails whatever ?x is, such as the tail of an empty list, is refused when the invariant is declared, before the facts or after them. (`invariant-failing-filter-order` is `refused-either-way`)
- The corpus is first of everything left to build, across every run. (`research-to-build-first` is `capability-corpus`)
- a lambda that takes its arguments as a list gave its own body back as data when one of its arguments was a relation call, found by the pairs of the interop grid (`rest-parameter-goal-argument-before` is `body-as-data`)
- Every cause the rules know is printed, 0 where no try failed so, so a cause that went away answers its question. (`loop-agent-cause-absent` is `zero`)
- The message of a goal that cannot run says so when it holds such a call: `["in", ["?a", "?b"], ["quote", [[1, 2], [3, 4]]]]` is refused with `["?a","?b"] calls "?a", since an array is always a call. To match a list, write ["array/make","?a","?b"].` (`unsafe-goal-list-written-as-call` is `says-how-to-write-the-list`)
- With every number exact, Newton's square root of 1,000,000 from the guess 1 took 4 seconds, its fractions doubling their digits each step, as exact numbers do in Scheme; the reference program rounds each guess to 12 places and takes milliseconds (`newton-square-root-exact` is `rounds-each-guess`)
- number/add and number/multiply keep Scheme's results for no arguments, 0 and 1, over exact numbers (`number-add-of-none-exact` is `zero`)
- The probe si-number-gap, run again after the merge, finds plain code agrees with the solver: (0.1 + 0.2) - 0.2 is 0.1, and 2^53 + 1 is not 2^53, so the research model now calls the solver checked against plain code worth adopting (`research-differential-oracles` is `worth-adopting`)
- A relation goal finds its rows through an index on the values it knows, or, when a later relation goal holds every variable it binds and has fewer rows for the answer, through that goal's rows (`join-through-later-goal` is `fewest-rows`)
- It changes what an answer costs, never which answers come or the order they come in. (`join-through-later-goal-answers` is `unchanged`)
- A filter between the two still runs on every answer of the goals before it (`join-through-later-goal-past-filter` is `not-read-early`)
- A `fact` or `retract` form among the changes of `assuming` says what the form says on its own of what is no relation call, `fact expects relation calls, but found 5.`, and an `assuming` with no change or no expression is told as any form of the wrong shape is: `["assuming",true] is not a well-formed assuming form: assuming takes one or more fact, retract, and rule forms, then an expression, ...` (`assuming-change-not-a-call-message` is `same-as-the-form`, was `own-wording`)
- A fact and a rule for a relation a graph algorithm computes are told the same thing: `["graph/pageRank","road"] is computed from its inputs, so a rule cannot add to it.` (`computed-relation-added-to-message` is `one-wording`, was `two-wordings`)
- `exists` in a rule head and `some` in a goal, given an expression that computes with a variable they own, say it in one wording: `... computes with a variable that "exists" owns. An unknown can stand as an argument, or inside a record or list, but nothing can compute with it.` (`computes-with-unknown-message` is `one-wording`, was `two-wordings`)
- A rule head that invents and aggregates is told what a rule that invents for a relation whose rules aggregate is told: `Rule head ... invents a value for "c", whose rules aggregate. A rule that invents values cannot give a row of a relation that aggregates.` (`existential-rule-aggregate-message` is `one-wording`, was `two-wordings`)
- A goal of a rule or query that gives neither true nor false says what a condition of `cond` says in plain code: `A condition must be true or false, but ["string/indexOf","apple","a"] is 0.`, where it said `A filter must be true or false, ...`. (`filter-not-truth-message` is `same-as-cond`, was `own-wording`)
- `in` over a value that is not a list says one thing in plain code and in a rule, naming the expression and its value: `["begin", ["define", "xs", 5], ["in", 1, "xs"]]` fails with `"in" expects a list, but "xs" is 5.`, as a rule whose `?xs` is 5 fails with `"in" expects a list, but "?xs" is 5.` (`in-over-non-list-message` is `names-expression-and-value`, was `value-only-in-plain-code`)
- A key or a merge that names a column the relation lacks is told in one wording: `Relation "r" has no column "c" for its key. Its columns are ["a","b"].` (`missing-column-message` is `one-wording`, was `two-wordings`)
- A `find`, a rule, and a query that give something other than data say so in the same words: `... produced a value that is not data: ...`, where the query said it produced an answer and the `find` that it found a value. (`not-data-message` is `one-wording`, was `three-wordings`)
- `exists` and `some` whose goal does not mention the variable they own say it the same way: `exists owns "?q", but its goal does not mention it: ["m","a","?r"].` (`owned-variable-unmentioned-message` is `one-wording`, was `two-wordings`)
- A question asked while its own rows are being derived ends in the sentence a rule that asks through recursion ends in: `A question, such as a goal under "not", cannot go through recursion.` (`question-through-recursion-message` is `one-sentence`, was `two-sentences`)
- A relation whose columns or key repeat a name names the column: `Relation "r" repeats the column "a" in its key.` (`repeated-column-message` is `names-column`, was `no-column-named`)
- A schema declared again differently is told as a relation is: `Schema "S" is already declared with the shape "value/number?".` (`schema-declared-again-message` is `same-as-relation`, was `own-wording`)
- A schema that cannot stand for each value it allows gives a listing and the solver the same reason, from one module, `logic/reasons.ts`: a predicate, a schema that names itself, `schema/open` without the schema of its rest, `schema/arrayOf` without the most items, and a shape `schema/open` cannot use. (`schema-standing-reasons` is `one-wording`, was `two-wordings`)
- The solver says of a division by zero what plain code says, that it `has no finite result`, of a list of unknown length that it goes `over` one, and of a call of a function no goal binds that it is `a call of a function no goal binds`. (`solver-refusal-wordings` is `one-wording`, was `own-wordings`)
- A call in a rule whose function waited for a variable that is not a function says what a call says, and names the call: `5 is not a function, so it cannot be called in [5,1].` (`waiting-call-not-a-function-message` is `same-as-plain-code`, was `own-wording`)
- A case disagrees when the solver proves that no value meets the goal and plain code finds a sample that does, or when a value the solver gives is one plain code refuses. (`solver-disagreements` is `none`)
- The model now calls the solver check, telemetry, the improvement record, and pair coverage things Lion does already, and picking tests by function has left what is to build. (`research-self-improvement-after-build` is `recorded`)
- or tried with `./try`, which logs each try's program (`corpus-try-logs-program` is `logged`)
- the words the program's message says when it runs (`lint-and-message-wording` is `one-function`)
- The one lint so far finds a list written as a bare array inside a rule, a find, or a query, which Lion reads as a call of its first item. (`lint-list-written-as-call` is `warned`)
- so the rule protects the paths those name: a file, a folder, or the folder a command runs in, and Lion's core for a probe that names none (`rule-protects` is `paths-its-probes-name`)
- the source is stale when those changed since (`probe-source-stale` is `after-a-change-to-what-it-ran-on`)
- `--agents` works the public and held-out tasks only, so an agents' run costs what it did. (`agents-work-outside-suites` is `never`)
- `bun run capability` grades each suite by its reference programs and prints its score beside the public tasks'. (`capability-grades-outside-suites` is `by-reference-programs`)
- The properties in `src/tests/capability.test.ts` make the reference programs of the public tasks and of every outside suite a ratchet (`outside-suite-references-gated` is `by-a-property`)
- `sv-comp/gaps.json` says why `diamond_1` has no reference program yet, since Lion's solver cannot reason about the remainder of an unknown. (`solver-remainder-of-unknown` is `refused`)
- so does a file the map's commit did not hold, since no test could have reached it, even where some test ran its package's built code (`picking-file-newer-than-the-map` is `every-test-of-its-package`)
- a test file the map lacks, such as one written after the map was made, reaches every change, as a test that runs `git` does, and counts as slow as the slowest mapped test of its package (`picking-test-file-the-map-lacks` is `picked-for-every-change`)
- a name, a list, a record, a lambda's argument, and a function's result give back the very value (`host-value-carried` is `same-value`)
- `=` is true of it only for the same value, as Racket's `equal?` compares values it cannot look into (`host-value-equality` is `identity`)
- What the logic database holds, a fact or a derived row, and what a question answers, a `query` or a `find`, stay data, as they are for a function: such a value there fails with Lion's error. (`host-value-in-answer` is `error`; `host-value-in-fact` is `error`)
- `packages/examples/CLAUDE.md` says the tests use Vitest with `@effect/vitest` and run with `bun run test`, as AGENTS.md does, and no longer says to use `bun test` (`test-runner` is `vitest`)

### Fixed

- `bun run loop scores` reads the capability as the JSON object `bun run capability --json` printed, whatever bun prints around it, so the first observation after merging the corpus no longer stops at the capability (`loop-capability-with-bun-lines` is `read`)
- no proof recording is in the repository (`completion-proof-location` is `outside-git`)
- packages/core/src/modules/tests/index.test.ts checks with @effect/vitest properties that namespaceEntries names each entry of any record by its namespace, in order, and keeps its value, and that the stdlib is every function of every module named by its module (`core-test-framework` is `effect-vitest`)
- The two committed screen recordings, .artifacts/proof/repl-server-output-dock.webm and packages/repl/artifacts/thicker-black-background-dots.webm, are removed from git (`proof-recordings-in-git` is `none`)
- The five tests that sat beside their code, packages/typesafe-ai/src/index.test.ts and the editor's document, fixtures, parse, and worker-protocol tests, are in tests folders (`test-file-location` is `tests-folders`)
- The named functions that ran as the imports loaded, such as those that build the library's functions. A function they built runs in the tests with no name of its own, so a change inside it reaches the tests through the function that built it. (`affected-builder-at-load` is `reached`)
- A name as V8 reports it, read as the parse names the function: without the suffix a bundler adds to keep names apart, the word an accessor or a bound function starts with, or the object a property is written in, as `module.add` is the property `add`. (`affected-v8-property-name` is `last-part`)
- No map was written: make the tests pass, with nothing else running, and map again. (`reach-map-after-failed-tests` is `refused`)
- The list is what `array/make` gives with the arguments: a goal among them is asked, so `[["lambda", "args", "args"], ["small", 1]]` gives `[true]` when `small` holds 1 (`rest-parameter-goal-argument` is `asked`)
- With exact numbers merged, the corpus task sicp-1.2.1-factorial-exact is no gap: its reference program gives 25! as 15511210043330985984000000, and the public corpus passes 49 of 55 tasks (`corpus-factorial-exact` is `passed`)
- An exact fraction no decimal writes, as 4/3, is a value JSON cannot hold, and its JSON fails. (`grid-pairs-fraction` is `no-data`)
- A program of strings and integers; -0 is 0, as JSON writes it. (`variants-property-negative-zero` is `normalized`)
- A test that runs git in a folder of its own, and the lion-reasoning skill's scripts, clear the variables a git hook sets to name its repository, so a test the commit hook runs no longer writes `core.bare`, a test identity, or commits to the repository being committed (`git-in-a-hook-for-another-folder` is `own-folder`, was `hook-repository`)
- A message shows such a value as its kind in angle brackets, as it shows a function as `<function>`: `<Map>`, `<Date>`, `<bigint>`, `<undefined>`, `<NaN>`. (`host-value-in-message` is `kind-in-angle-brackets`, was `json-text-or-crash`)
- A test that runs git in a folder of its own, and the lion-reasoning skill's scripts, clear the variables a git hook sets to name its repository (`reasoning-skill-git-in-a-hook` is `own-folder`, was `hook-repository`)

### Documentation

- The experiment function-reach-3 stopped after its tests when the docs example "Unknowns are data" took 435 ms, over the browser's limit, under the machine's load (`site-runtime-example-time-under-load` is `flaky`)

### Decided

- Capability is measured two ways: by a corpus of tasks that agents solve by writing Lion (`capability-yardstick`: `agent-corpus-and-external-suites` over `reference-programs-only`, `external-suites-only`)
- the picking counts as no weaker only while every listed mutation that the full suite catches is caught by the checks picked for it, and the full suite runs before anything is merged (`check-selection`: `picked-checks-full-before-merge` over `advisory-only`, `full-every-commit`)
- Complexity is judged per capability (`complexity-measure`: `per-capability` over `absolute-ratchet`, `semantic-only`)
- Each experiment declares a dollar cap, and a direction that runs over it is set aside. (`experiment-budget`: `per-experiment-cap` over `daily-cap`, `no-cap`)
- with a held-out part kept outside the repository that only the grader reads (`held-out-tasks`: `outside-repository` over `in-repository-isolated`, `no-held-out`)
- Agents in the loop build, measure, record, and commit on branches. (`improvement-autonomy`: `branches-only` over `merge-when-checks-pass`, `fully-autonomous`)
- An experiment never changes the instruments that score it (`improvement-instruments`: `frozen-during-experiment` over `tuned-with-the-change`)
- Versions of Lion are compared in a fixed order, never by a weighted sum (`improvement-order`: `constraints-capability-cost-rate` over `weighted-sum`)
- Lion's departures from Scheme and Racket are the cases that the rule `scheme-racket-semantics` names as exceptions, each in a decision record that says why. (`scheme-fidelity`: `departures-decided-and-probed` over `where-unclear`, `separate-departures-list`, `racket-first`)
- A workload whose growth or kept memory rises past its recorded value is refused, and a constant-factor slowdown beyond the noise is reported and counts against the change. (`speed-constraint`: `growth-hard-constant-soft` over `both-hard`, `report-only`)
- Every Lion number is exact: an integer of any size or a fraction, as Scheme's exact numbers are. (`exact-numbers`: `exact-rationals` over `binary64-doubles`, `scheme-numeric-tower`, `decimal-floating-point`, `solver-refuses-rounding`, `floating-point-theory`)
- A sum is the exact sum in any order, which replaces the sum rounded once. (`sum-rounding`: `exact-sum` over `nearest-exact-sum`, `added-as-values-come`, was `nearest-exact-sum`)
- `func/catch` gives its handler a record of the failure, with what was raised under `value`, so one handler reads every failure the same way (`catch-handler-argument`: `failure-record` over `raised-object`)
- A `cond` case is a condition and one result, written with `begin` when it is a sequence, so every case stays a pair. (`cond-case-shape`: `one-result` over `sequence`)
- A continuation resumes once, since the delimited part runs in a fiber of its own, where Scheme's can resume again. (`continuation-shots`: `one-shot` over `multi-shot`)
- `array/map` takes one list and the function, data first, and a function that pairs up lists, `array/zip`, serves where Scheme's `map` takes several. (`map-arguments`: `one-list` over `several-lists`)
- A record is a JSON value that never changes: `object/set` gives a new one, as Racket's immutable `hash-set` does (`record-mutability`: `immutable` over `mutable-records`)
- Forcing a promise while it is being forced fails, as Racket's `force` does, where R7RS gives the first value computed. (`reentrant-force`: `fails` over `first-value`)
- A string's positions and length count UTF-16 code units, as JavaScript's do, for every string function alike, until a decision moves them all to characters together. (`string-positions`: `utf16-code-units` over `characters`)
- `number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []. (`combining-function-arity`: `zero-or-more` over `one-or-more`, was `one-or-more`)
- `and` of no goals holds and `or` of no goals does not, in plain code and as goals in a rule, a query, or a `find`. (`empty-and-or`: `true-and-false` over `not-well-formed`)
- The record is judged by the published Lion CLI that `LION_CLI` names (`improvement-judge`: `published-cli` over `working-tree`)
- Experiments on Lion are recorded in `improvement/`, a lion-reasoning task folder committed with the repository. (`improvement-record`: `lion-reasoning-folder` over `project-record`, `research-model`)
- On a branch whose name starts with `claude/`, the branch of an agent's worktree, the commit hook builds the workspace and runs `bun run affected --run` (`commit-hook-tests`: `picked-on-agent-branches` over `every-test-every-commit`, `picked-on-every-branch`)
- The improvement loop measures itself by the predictions it resolves per hour of checks (`loop-meta-score`: `predictions-resolved-per-hour` over `capability-per-hour-only`, `observations-per-hour`)
- `array/head` and `array/tail` take a list with an item in it, and an empty list fails (`empty-list-head`: `fails` over `null`)
- `func/apply` calls its function with `this`, the arguments given, and then the items of its last argument, which must be a list (`func-apply-arguments`: `spread-last-list` over `pass-as-given`)
- A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them. (`lambda-rest-parameter`: `one-name-for-all` over `dotted-list`, `fixed-only`)
- An experiment pays off when its version improved a score, or fixed a problem that one of its beliefs targeted (`fixing-pays-off`: `fix-or-improve` over `fixes-counted-apart`, `fixes-only-for-problem-directions`)
- `bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs, laid out as the join-gap run's generator lays them. (`scale-hub-join`: `scale-workload` over `bench-benchmark`, `research-probe-only`)
- The graph editor has no outline pane, inspector pane, or source view. They were not worth their upkeep for now (`editor-views`: `graph-only` over `outline-inspector-and-source-views`)
- A host function may give any value, and Lion checks none. (`host-function-results`: `any-value-at-runtime` over `json-or-function-only`, `converted-to-json`, `any-value-everywhere`)
- Lion keeps `array/head` and `array/tail`. (`list-head-and-tail-names`: `head-tail` over `car-cdr`, `first-rest`)
- Lion does not curry by itself. A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike. (`too-few-arguments`: `error` over `automatic-currying`, `curried-special-forms`)
- The playground keeps the key in the tab. (`playground-api-key-storage`: `tab-memory` over `server-side-session`, `local-storage`)

### Rules

- a version that breaks one has no score (rule `constraints-before-scores`)
- what a programmer must know, the grid's exceptions, the vocabulary, and the messages, and the code lines per passed task may not rise (rule `cost-per-capability-never-rises`)
- An experiment never changes the instruments that score it: the metrics package, the corpus and its graders, the grid's `KNOWN`, `known.json` and `accepted.json`, the mutations, and the probes. (rule `experiments-leave-instruments-alone`)
- A person merges, releases, and approves every decision that overturns a documented rule. (rule `people-merge-and-release`)
- `bun run affected --check` treats each listed mutation as a change to its file, and lists every test the mutation names that picking would skip (rule `picked-checks-catch-what-full-catches`)
- a probe whose answer differs from Scheme's, in a case no decision excepts, is a finding that fails `bun run history check` (rule `scheme-departures-are-decided`)
- A task Lion cannot express yet is a gap: it stays in the corpus and counts as not passed, `gaps.json` says what Lion lacks, and it has no reference program (rule `capability-gaps-recorded`)
- Every public task that has a reference program passes its check, and a property in `packages/metrics` fails when one stops passing, so capability cannot drop without a test failing (rule `capability-references-pass`)
- so no figure in the record is typed in (rule `loop-figures-observed`)
- Lion does not curry by itself. (rule `automatic-currying` withdrawn)
- A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike. A program that wants a function of the arguments still to come asks for one, with `func/partial` or a lambda (rule `explicit-currying`)
- `packages/examples/CLAUDE.md` says the tests use Vitest with `@effect/vitest` and run with `bun run test`, as AGENTS.md does, and no longer says to use `bun test` (rule `use-bun-test-runner` withdrawn)

## 2026-11-20 — @lionlang/core 0.15.0, @lionlang/cli 0.14.0

A string is read by scope: it is a name where a scope declares it and data otherwise, the first element of an array always names what the array does, `define` binds in the body it stands in, and `set!` changes the nearest binding. A variable a schema types stands for every value the schema allows, and Lion's own solver, with exact rationals, decides the goals over it; `why` shows a certificate for each case it split a rule into and the goals that contradict each other, and `["schema/includes?", a, b]` says whether every value `a` allows fits `b`. From Clef and Racket: contracts on parameters, `["n", "value/number?"]`; `delay` and `value/force`; `func/catch` and `func/raise`; delimited continuations with `func/reset` and `func/shift`; a `quantity` module for numbers with units; `watch` for host code that follows a query's answers; and warnings from `lion check` and the graph editor for a match case that can never be reached or a value a contracted match leaves out. Breaking: a `cond` condition must be `true` or `false`; a lambda takes exactly as many arguments as it has parameters; `object/get` fails on a missing key unless given a value; integers up to 2^53 - 1 do exact arithmetic or fail, and program text may not write one that would read as another; a match with no fallback fails on a value no case fits; in a rule, query, or find, `set!` refuses a binding made outside it, and a `begin` waits as a whole for an earlier expression that waits, so every expression runs for each answer.

### Breaking

- A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it. (`cond-empty-string-condition` is `error`, was `false`; `cond-null-condition` is `error`, was `false`; `cond-string-condition` is `error`, was `true`; `cond-zero-condition` is `error`, was `false`)
- A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`. (`define-inside-lambda` is `local`, was `global`; `host-callback-define` is `local`, was `global`)
- Each string has a `meaning`: a `name` or a `binding`, with the binding it means or makes (a `parameter`, a `define` in a lambda's body or at the top, a `relation`, a `schema`, or the `environment`'s, with the pointers of the strings that bind it), a `logic-variable`, `data`, `unbound` where only a name can stand and nothing binds one, a `form`'s name, or the `keyword` `else`. (`analyze-string` is `read-by-scope`, was `reference-candidate`)

### Added

- How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`. (`engine-md` added)
- An array that names a form but does not have the form's shape fails with `MalformedFormError`, which says what the form takes, with an example. (`MalformedFormError` added)
- A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`. (`UndefinedYetError` added; `setLocalBinding` added)
- A new form, `set!`, changes the nearest binding of a name, as in Scheme. (`set!` added)
- Each string has a `meaning`: a `name` or a `binding`, with the binding it means or makes (a `parameter`, a `define` in a lambda's body or at the top, a `relation`, a `schema`, or the `environment`'s, with the pointers of the strings that bind it), a `logic-variable`, `data`, `unbound` where only a name can stand and nothing binds one, a `form`'s name, or the `keyword` `else`. (`analysis-string-meaning` added)
- `analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name. (`analyze-environment` added)
- The graph editor analyzes a program with the environment its runs bind and shows under each string what it means there; selecting a name or a binding outlines the binding and every string that means it. (`editor-string-meanings` added)
- The run on formal verification (2026-11-19) asks what Lion should add so a model can be proved correct, the way Alchemy's Verify proves its domain models with the Z3 solver. It weighs ten ideas against twelve programs on a bank account, in `research/probes/fv-*.json`, which show that Lion keeps invariants at every change and can search every sequence of commands up to a bound in plain code, but refuses any question about every value a variable could take. It ranks first a solver for the values a question leaves open, then bounded search with inputs drawn from schemas, then rules about what must eventually happen; proofs that every command keeps the invariants, invariant inference, and proof certificates build on the solver. (`formal-verification-research` added)
- The research model now puts every run's ideas in one order. The rules that ordered the formal-verification ideas moved into the shared frame, and new rules say which ideas are left to build, which can start now and which wait for another, which would change a rule Lion documents, and why each other idea was passed over. Its page, `research/runs/consolidation/`, ranks first a solver for the values a question leaves open, which would change the rule that every variable in a filter must first be bound, so it waits for a decision. Every program earlier runs kept was run again on Lion as it is now: an aggregated relation now takes facts, and a condition must be true or false, so one program now asks `value/number?`. (`research-consolidation` added)
- The run on TufaZip (2026-11-19) asks what Lion can learn from a compressor whose decoder learns in step with its encoder and whose benchmark counts the decoder in the score. Lion already makes a change pay for what it adds, as `guidelines/measuring.md` asks, and rebuilds its state from steps in any order. It adds one idea, a held-out eval case for the skills' improvement loop, because a score tuned on one fixed case can improve without the skill improving. A Lion program, `research/probes/tz-figures.json`, works out eleven of the page's figures from its table, and all of them hold. (`tufazip-research` added)
- The research model times again the join gap behind worst-case optimal joins, after the weights engine and compiled evaluation. It still holds: counting the triangles on a graph with two hub nodes and 19,983 edges takes 15,010 ms and grows about n^1.9, as on 2026-11-17 (14,220 ms), against 36 ms and n^0.9 without hubs. The join is 14,720 ms of it, and the published v0.12.0 took 16,330 ms on the same machine the same day. So `joins` is still worth adopting, ranked 2 of what is left to build, and can start now. `research/probes/hubs/` keeps the generator and a timing script, so the gap can be measured again; the run is `research/runs/join-gap/`. (`join-gap-research` added)
- `lion worker` prints a Web Worker script, built with the command from the same core, that loads a saved database as `--database` does and runs programs against it. (`lion-worker` added)
- schema/arrayOf takes the most items a list may have as a second argument, and then lists every such list. (`schema/arrayOf-most` added)
- A schema lists its values only where no relation goal, '=', or 'in' can bind the value first, and at most 100,000 of them. (`schemas-listing-their-values` added)
- Every goal that waits only for such variables joins one step that runs after the goals its other variables need, and the solver decides it (`solving-typed-variables` added)
- array/some? and array/every? say whether a function holds for some item and for each, stopping at the first that settles it, as Racket's ormap and andmap do. (`array/every?` added; `array/some?` added)
- array/reductions gives every value array/reduce passes through, starting with the first, so a step function gives the states of a run (`array/reductions` added)
- The solver runs array functions on a list of known length, such as one ['schema/arrayOf', schema, most] stands for, item by item, and in takes each of its items, so a check of every run of commands leaves the amounts the commands carry to the solver and covers every amount. (`solving-runs-of-commands` added)
- ['schema/includes?', a, b] says whether every value a allows fits b, decided exactly, by listing a's values or by the solver, and refused by name otherwise. (`schema/includes?` added)
- Where the solver's step stopped a rule, why shows a certificate for each case the solver split the goals into (`solver-proof-certificates` added)
- The solver runs a lambda written where it runs, closed over the values it works out, by its body (`solver-runs-closures` added)
- The research model weighs what Lion can take from Clef, an F#-family language with units of measure, delimited continuations, incremental computation, and verification designed into its compiler. Its page, `research/runs/clef/`, ranks first checking a match's cases with schema inclusion, then proofs that notice premises allowing no state, contracts on lambdas with blame, and refusing extra arguments to a lambda. Its probes found that a function that changes a binding gives one number for three items in a rule body and three in plain code, that a failure for an argument of the wrong kind names neither the function nor its caller, and that integers past 2^53 are rounded without a word. The shared frame gains `{"designed": technique, "in": system}` for what a system plans but does not say it has built, which is not a precedent. (`research-clef` added)
- A `define` names a Lion function that has no name yet, as Racket names the function a `define` binds, so its failures say which function they left. (`define-names-lambda` added)
- `["object/has?", record, key]` says whether the record has the key, as Racket's `hash-has-key?` does. (`object/has?` added)
- Where the solver's step stopped a rule, its `absent` also has `contradicting`: the fewest of the step's goals that already have no values together, each with the answer's values, such as `[["number/greaterThanOrEqualTo", "?balance", 0], ["number/lessThan", "?balance", 0]]`. The same goes for an `exists` under `not` that the solver decides as a whole, as a proof that a rule is kept is, which `why` told only as absent. (`why-contradicting` added)
- When the step denies a goal, as such a proof denies that the rule breaks, and the goals that contradict each other leave out every goal it denies, the other goals allow no values at all: the absent goal says `"vacuous": true`, since the proof holds of no state. (`why-vacuous` added)
- The graph editor shows the warning, and `lion check` prints it. (`lion-check` added)
- Reading a program without running it warns of a case whose schema an earlier case's schema includes, as `schema/includes?` decides, where both schemas have one value wherever the match runs. The graph editor shows the warning, and `lion check` prints it. (`unreachable-match-case-warning` added)
- A parameter written as a name and a schema, `["n", "value/number?"]`, is a contract: a call checks the argument as `schema/assert` does, before the body runs, so a misfit fails with `schema/assert`'s words and the functions it left start with the caller, as Racket blames the party that broke a contract. (`lambda-contracts` added)
- A match with no fallback on a parameter with a contract is checked to cover every value the contract allows: `lion check` and the graph editor warn when its cases leave one out. (`match-coverage-warning` added)
- Makes a promise of an expression, as Racket's `delay` does: nothing runs until `value/force` asks for its value, the first force runs the expression and keeps the value, and every force after gives it without running the expression again. (`delay` added)
- `value/force` of any other value gives the value, and `value/promise?` tells a promise apart. (`value/force` added; `value/promise?` added)
- `func/catch` calls a function of no arguments and gives its value; when it fails, it calls the handler with the failure as data and gives that, as Racket's `with-handlers` does (`func/catch` added)
- `func/raise` fails with any value, as Racket's `raise` does: its message is the value, a string as it is, and a catch gives back the `value`, with `"failure": "raised"`. (`func/raise` added)
- Numbers that carry their units, checked when the program runs, as Pint checks them. A quantity is data, a record of a `value` and a `unit` from each base unit to its whole exponent, so a schema can say what unit a value has, a fact can hold one, and a snapshot saves it (`quantity` added)
- Host code can be told when a query's answers change. `watch` runs a query, such as a `find`, against a database, and after each change a `fact`, `retract`, `rule`, or `invariant` form makes that adds or takes away an answer, calls back with the answers that came and went. (`watch` added)
- `func/reset` and `func/shift` are delimited continuations, as Racket's `reset` and `shift` are (`func/reset` added; `func/shift` added)
- The Clef run's seventeen probes ran again on Lion with every item of its build plan built, as `research/sources/lion-probes-cl-built.txt`: extra and missing arguments to a lambda fail in the arity message, a missing key fails, a `set!` from a rule body is refused, a failure names the function and the callers it left, an integer a JSON number cannot hold is refused when the text is read, a match may leave out its fallback, `delay` makes a promise, and `why` gives a contradiction for a proof whose premises contradict each other. (`lion-probes-cl-built` added)
- The research model records Lion after the Clef build, in step `research/steps/45-cl-built.json`: the seventeen probes run again, five new programs that use what the build added, `lion check` and host code that watches a query, and the reference pages as they read now. Each publisher's newer word replaces its older one, so Lion does eleven of the twelve ideas from Clef already. Contracts on lambdas stay worth adopting: a contract's failure blames the caller, but does not name the function whose contract was broken. The Clef page tells the beliefs the run found wrong from those the build has changed since. (`research-clef-built-step` added)

### Removed

- The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds. (`changelog-commit-count` removed)
- The `relationships` field, with its `reference-candidate` and `definition` kinds, is gone. (`analysis-relationships` removed)
- The skill carries no engine of its own: `assets/lion-engine.js` and `scripts/engine.ts` are gone (`research-engine-bundle` removed)
- `ArgumentMismatchError` is gone: a lambda's wrong count is a `LogicError`, as every other function's is. (`ArgumentMismatchError` removed)

### Changed

- A fact that holds an unknown is followed through every group that invents, and every invariant is asked after it. (`fact-holding-unknown-after-change` is `followed`, was `not-followed`)
- Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema. (`invention-joined-otherwise-after-fact-change` is `followed`, was `derived-again`)
- Two values a key or an equality rule makes one are a pair, which is a row with candidates too, and a row that holds a value its class no longer writes ends at the level the pair is held from, is kept beside the rows that hold, and gives the row it became a candidate. (`merged-unknowns-after-retract` is `apart-again`)
- A sum or a mean of numbers that are not all whole is added up in sort order. (`rule-head-sum-of-fractions` is `added-in-sort-order`, was `added-in-order-found`)
- A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key. (`rule-reading-two-rows-with-one-key-in-its-group` is `never-both`)
- `why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are. (`why-of-a-row-several-answers-give` is `least-at-its-level`)
- A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing. (`history-check-on-reworded-doc-sentence` is `note`, was `fails`)
- A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it. (`cond-else` is `holds-unless-declared`, was `ordinary-string`)
- A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database. (`define-special-form-name` is `accepted`, was `rejected`; `lambda-special-form-name-parameter` is `accepted`, was `rejected`)
- A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in. (`aggregated-relation-facts` is `candidate`, was `error`; `aggregated-relation-plain-rule` is `candidate`, was `error`)
- A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again. (`invariant-removal` is `possible`, was `impossible`; `rule-removal` is `possible`, was `impossible`)
- A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion. (`merge-with-sum` is `sum`, was `error`)
- No invariant refuses an assumed change, not even the one an assumed rule that says two values are the same holds as, which the same rule in the database does not hold either for an assumed fact. (`assuming-equality-rule-invariant` is `not-kept`)
- In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question. (`assuming-held-rule-outer-variables` is `bound`)
- A rule or invariant form there is held, never made: its parts are evaluated as the form would evaluate them, and the database does not change, also when the question is refused. (`assuming-refused-change-database` is `unchanged`, was `rule-added`)
- A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule. (`assuming-rule-change` is `possible`, was `error`; `assuming-rule-retraction` is `possible`, was `error`)
- A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is. (`retract-rule-beside-facts-refused` is `no-change`, was `facts-removed`; `rule-asking-assuming-after-fact-change` is `up-to-date`, was `stale`)
- A `fact` or `retract` change of `assuming` states rows with `exists` as the form does on its own: `["assuming", ["fact", ["exists", ["?m"], ["and", ["road", "c", "?m"], ["road", "?m", "e"]]]], ["reaches", "a", "e"]]` asks what would hold with a road through a town nobody has named. Each change has its own form's shape, checked as that form checks it, wherever it stands among the changes. (`assuming-exists-change` is `possible`, was `error`)
- The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data. (`eval-declared-relation-asked-later` is `asked`, was `error`)
- `aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308. (`sum-exactly-rounded` is `nearest`, was `accumulated`)
- The analysis that the graph editor shows reads the head of a call as the evaluator does: a string there that no scope declares is `unbound`, a name nothing binds where it is written, and not data. (`analysis-call-head` is `unbound`, was `data`)
- Building a page needs a lion command that has `lion worker`, which the CLI has after 0.13.1 (`research-engine-core-version` is `lion-command`, was `core-0-8-0`)
- When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list. (`schema-lists-its-values` is `lists`, was `error`)
- A variable that a schema/fits? types with a schema that says what kind its values are, such as value/integer? or a record of such schemas, and that no relation goal, '=', or 'in' binds, stands for every value the schema allows. (`filter-typed-variable` is `solved`, was `error`)
- A goal the solver cannot decide, such as a product of two unknowns, a string function, or a question, waits for values (`solver-waiting-goal` is `solved`)
- A find gives one value for every match of the variables the solver works out, as it does for values a schema lists, so a variable its template leaves out still makes its own matches: with ?x from -2 to 2, a find of a cond on ?x gives "other" three times and "pos" twice. (`find-solved-variable-per-match` is `per-match`, was `per-template-value`)
- A rule that aggregates combines one value from each match of the variables the solver works out, as it does for values a schema lists. (`rule-aggregate-solved-variable-per-match` is `per-match`, was `per-head-value`)
- A variable that a goal about the solver's values defines with cond takes the value of each case that can hold, not only of the first the solver finds. (`solved-defined-variable-each-case` is `every-case`, was `one-case`)
- A property checks that every string in a relation's columns and options, and in a query's and an invariant's options, is data to the analysis, and that the run does not read it by scope either: defining each one first, even `some`, `in`, or `aggregate/max`, changes nothing the run gives. Until now only the property about the head of a call caught the mutation that reads those parts as expressions, and only in a run that drew `or`; this one catches it on its first run. (`analysis-written-parts-tested` is `by-property`, was `caught-by-chance`)
- A schema computed where it is written, such as one that holds a lambda or one a function is given, stands for its values as the same schema under a name does: listed when it can list them, solved for otherwise. (`computed-schema-solved-for` is `solved`, was `error`)
- why now explains a row the solver gave with the row's own values. (`why-solved-row-values` is `row-values`, was `other-values`)
- A change an invariant refuses because its rows break a key is followed back through the model it was followed through, and the invariant finds the clash in the rows it kept, without deriving anything from nothing. (`derived-rows-after-a-change-a-key-refuses` is `followed-back`)
- A key makes an unknown one with another value only where no fact holds it, so when a fact that holds an unknown comes or goes, the rows that hold the unknown are paired again with the rows that have their key, and two rows that part take away what they gave when they met. (`key-pairs-when-a-fact-holding-an-unknown-changes` is `paired-again`, was `kept-as-met`)
- ['schema/includes?', a, b] says whether every value a allows fits b (`schema-includes-integer-in-number` is `included`)
- and runs a library function only with as many arguments as the library says it takes (`solver-library-call-wrong-arguments` is `error`, was `run`)
- A group derived from nothing finishes before it tells a key clash, as a group a change is followed through does, and both tell the least clash among the rows that hold once it ends. Before, a group derived from nothing stopped at the first row it found beside another with its key. (`fresh-derivation-key-clash` is `told-at-end`, was `first-found`)
- The property that rows derived from nothing are the same whatever order the rules and the facts came in now also draws programs in which twins pass a keyed mother on and facts hold the mothers invented for two of them, so every program has a clash to tell. It fails within 3 runs on the engine before this change, which a why property had met about once in 10,000 runs. (`key-clash-order-property` is `by-property`, was `caught-by-chance`)
- A property draws programs from the weights properties' generators, derives each from nothing, saves it, loads the snapshot, and checks that the loaded database answers the same and is saved the same. It failed within 1 to 4 runs on the old order. (`snapshot-round-trip-property` is `by-property`, was `untested`)
- A property checks that an aggregate over candidates it may not combine, such as numbers that are not whole beside text, gives the same and fails naming the same value whatever order the facts came in. The mutation that combined such candidates in the order they came, named for sums of numbers that are not whole, could not fail any property, since every aggregate's fold is the same in any order; what the order decides is which value the error names. It is now named for that, and the property catches it within 3 runs. (`aggregate-error-order-property` is `by-property`, was `missed`)
- The weights properties now follow changes of several facts at once, which can make several invented mothers given in one change beside a registered mother. Two rows with one key that met while their unknowns were free can then part after both became given, and only the note of what they gave when they met takes it away: the mutation that asked the unknowns facts hold now instead, missed in 60,000 runs of one-fact changes, fails within 200. (`key-pair-parting-property` is `by-property`, was `missed`)
- A change no invariant refuses, whose rows break a key, keeps what was derived: the group that breaks the key keeps its rows, a question about them fails at once, and the next change is followed through them. Before, everything derived was forgotten, and every question derived it all again. (`derived-rows-after-a-kept-change-whose-rows-break-a-key` is `kept`, was `forgotten`)
- Of the pairs of rows that hold with one key, the clash told is the one whose rows sort first. With a fact ["out","k",2] and a rule that gives ["out","k",1] and ["out","k",3], the error is `"out" is keyed by ["kid"], but ["rule",["out","?k","?v"],["a","?k","?v"]] derived ["out","k",1] while ["out","k",2] holds.`; before, it named the pair whose held row sorted first, ["out","k",3] derived while ["out","k",1] holds. (`key-clash-pair-told` is `rows-that-sort-first`, was `held-then-derived`)
- The rule a key clash names is the least, by written form, of the rules that give the derived row now: each with an answer that gives it, and each that gives a row which became it when a key or an equality rule made a value in it one with another. With twins Ann and Bea, Fay registered for Ann and Eve for Bea, the refused twin says `"mother" is keyed by ["child"], but ["rule",["exists",["?m"],["mother","?c","?m"]],["person","?c"]] derived ["mother","ann","fay"] while ["mother","ann","eve"] holds.`, whether the database derived its rows from nothing or followed the facts in. (`key-clash-rule-named` is `gives-now`, was `gave-during-derivation`)
- A failure that leaves the body of a function a `define` bound ends with the functions it left, innermost first: `["label", "seven"]`, where `label` calls `next` and `next` adds 1, fails with `"number/add" takes a number as argument 1 but got "seven". (in "next", called from "label")`. A function that made its call in tail position has no frame left to name, as in Scheme, and a function no `define` bound has no name. The failure keeps its kind. (`failure-names-callers` is `named-frames-not-in-tail-position`)
- A library function given an argument it does not take fails in the form of the message for the wrong number of arguments, naming the function, the argument, what it takes there, and what it got: `["number/add", "seven", 1]` fails with `"number/add" takes a number as argument 1 but got "seven".`, where it failed with `Expected number at [0]`. The failure is a `LogicError`, as an arity failure is, in plain code and where the call waits in a rule, a query, or a `find`. (`library-function-wrong-argument` is `names-function-and-argument`, was `decoder-message`)
- A match case whose function is not a function fails as a call on it does: `5 is not a function, so it cannot be called.` (`match-case-not-a-function` is `call-message`, was `decoder-message`)
- A library function handed to host code through `func/callback` no longer fails on the extra arguments `Array.prototype.map` passes. (`host-calls-library-function-extra-arguments` is `ignored`, was `error`)
- Past that range a JSON number is a float, as `1e300` is, and rounds as one. (`float-arithmetic-past-exact-range` is `rounded`)
- Integers a JSON number holds exactly, those from -9007199254740991 to 9007199254740991 (2^53 - 1), do exact arithmetic, as Scheme's exact integers do: a sum, difference, product, power, or `aggregate/sum` of them is exact, or fails with `ArithmeticError` where a JSON number cannot hold the exact result, so `["number/add", 9007199254740991, 2]` fails with `number/add: 9007199254740991 + 2 is 9007199254740993, but a JSON number would hold it as 9007199254740992: …` instead of rounding without a word. (`integer-arithmetic-past-exact-range` is `error`, was `rounded`)
- A program's text, and a database file the `lion` command reads, may not write an integer that would come back as another when Lion writes it: `9007199254740993` would read as `9007199254740992`, so the text is refused, naming the integer and where it stands. (`integer-literal-past-exact-range` is `error`, was `rounded`)
- `number/fromString` and `string/numbers` leave out such an integer, as they leave out a number past the largest one. (`number-from-string-past-exact-range` is `null`, was `rounded`)
- Only a record's own keys count. (`object-get-inherited-key` is `error`, was `javascript-property`)
- While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began: `set! cannot change "calls" while a rule, query, or find runs: …`. (`set-outside-binding-in-rule-body` is `error`, was `once-when-written`)
- A binding the evaluation made for itself, such as a counter a helper defines, it changes as it would anywhere. (`set-own-binding-in-rule-body` is `changed`)
- The same goes for an `exists` under `not` that the solver decides as a whole, as a proof that a rule is kept is, which `why` told only as absent. (`why-solved-exists-under-not` is `certificate-and-contradiction`, was `absent-only`)
- A match with no fallback fails on a value no case fits, as Racket's `match` does: `No case of the match fits 5, and it has no fallback: …`. (`match-without-fallback` is `error`, was `malformed`)
- A schema includes itself. (`schema-includes-itself` is `true`, was `refused-for-strings`)
- Where the call waits for a logic variable, in a rule or a `find`, the check waits too and runs when the variable is bound, as plain code would run it (`lambda-contract-in-rule` is `checked-when-bound`)
- Makes a promise of an expression, as Racket's `delay` does: nothing runs until `value/force` asks for its value, the first force runs the expression and keeps the value, and every force after gives it without running the expression again. (`delay-forced-twice` is `runs-once`)
- A call that waits for a logic variable is not a failure, so a catch in a rule or a `find` gives for each value what plain code gives with the value in place. (`catch-in-a-find` is `like-plain-code`)
- `quantity/add` and `quantity/subtract` need one unit, and fail with `ArithmeticError` otherwise, as `quantity/add: 120 {"m":1} and 8 {"s":1} have different units.` (`quantity-add-different-units` is `error`)
- A plain number is a quantity with no unit, and a result with no unit left is its plain number. (`quantity-with-no-unit` is `number`)
- a change an invariant refuses, and what `assuming` asks, tell nothing (`watched-query-after-refused-change` is `not-told`)
- Unlike Racket's, a continuation resumes once: a second call of one `k` fails, `A continuation was resumed a second time: …`, since the delimited part runs in a fiber of its own that can only go on once. (`continuation-resumed-twice` is `error`)
- A promise is not data, so JSON writes nothing for it, as it writes nothing for a function: the lion command printed `["delay", 1]` as `{"running": false}`, a field of its own inside. (`promise-as-json` is `nothing`, was `internal-fields`)
- A program's own `begin`, and a `begin` among its forms, runs its forms one at a time instead, as Scheme splices a top-level `begin` into the program (`program-begin-after-a-definition-that-waits` is `runs-on`)

### Fixed

- An array that names a form but does not have the form's shape fails with `MalformedFormError`, which says what the form takes, with an example. (`malformed-special-form` is `says-what-the-form-takes`, was `not-a-call`)
- A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name. (`body-defines-define` is `says-why`, was `read-before-defined`)
- The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data. (`eval-code-own-definitions` is `declared`, was `error`; `string-in-find-bound-after-compile` is `data`, was `name`)
- A `fact` or `why` form that holds a `rule` or `invariant` form among its relation calls fails before it evaluates any of them, so it adds no rule: `["fact", ["n", 1], ["rule", ["m", "?x"], ["n", "?x"]]]` fails and the database holds no new rule or fact. `retract` and `assuming` check a rule or invariant form they hold as the form checks itself, in the same order and words. (`fact-holding-rule-form` is `changes-nothing`, was `adds-the-rule`)
- `build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion. (`research-page-engine` is `lion-worker`, was `bundled`)
- A form that waits reads a logic variable's value once the variable is bound, also where it runs into a form that waits again: in `["rule", ["out", "?x", ["cond", [["number/equals?", "?x", 0], "?x"], ["else", ["find", ["number/add", "?k", ["cond", [["even", "?x"], "?x"], ["else", "?x"]]], ["link", "?x", "?k"]]]]], ["n", "?x"]]`, the `cond` that asks `["even", "?x"]` inside the `find`'s template asks it of the value `?x` has, and the rule gives what plain code gives with `?x` bound. It failed with `Expected number`, because that `cond` took `?x` for a new variable. (`waiting-form-waits-again` is `bound-value`, was `error`)
- The property that the head of a call is a name, never data, draws only names that are neither a library function nor a special form. It drew `or` now and then, and `["or", 0]` is the `or` form, not a call, so the analysis rightly read it as the form and the property failed: in 207 of 1,000 seeded runs of 300 cases, and in none now. (`call-head-property-special-form-name` is `left-out`, was `drawn`)
- The properties of the engine's rows, levels, and weights compare a database that followed changes with one that holds the rules and then every fact in one `fact` form, which is checked once, against the whole program, and forgets what following that form derived, so every group is derived from nothing. They compared with one that held the facts and then added the rules one at a time, each a change checked on its own. With a rule that tells two mothers of one child apart, and two equality rules that make twins' mothers one, one a level sooner than the other, that database refused the rule that tells them apart, since the sooner equality rule was not there yet, though the program as a whole holds. So "keep after any changes the rows, levels, and weights that deriving from nothing gives" failed once in 1,000 to 3,000 runs with `expected true to be false`; the engine gave the right answer. (`test-weights-database-from-nothing` is `rules-then-one-fact-form`, was `facts-then-each-rule`)
- The property that a rule or invariant form is refused in retract and assuming as the form itself is refused now leaves out an invariant that is well formed but does not hold, such as `["invariant", ["quote", true], {"assert": "none"}]`: adding it is refused when it is checked, not as a form, and retracting it removes nothing, which the property now checks. It failed within about 1,000 runs in each of three passes of 5,000, about one test run in five at its 200 runs, and holds in three passes of 5,000 now. (`retract-property-false-invariant` is `retract-removes-nothing`, was `expected-refused`)
- The property that `why` explains a rule no values meet with certificates that whole-number arithmetic checks no longer asks for a certificate when `why` leaves the rule out: a filter that is false whatever the values, such as `["number/lessThan", ["cond", [["number/lessThan", 0, 0], "?x"], ["else", 0]], 0]`, mentions `?x` but is false without it, and `why` gives no reason for such a rule, on main too. It failed about once in 200 runs. (`certificate-property-constant-filter` is `left-out`, was `required`)
- Two rows with one key that a key cannot make one are told the same whatever order the rules and facts came in: the error names, of the clashes there are, the one whose rows sort first; of its two rows, the one a rule gave as derived, or the one that sorts later when rules gave both; and of the rules that gave it, the one whose written form sorts first. With twins a and b whose invented mothers facts hold, `"mother" is keyed by ["child"], but ["rule",["mother","?a","?m"],["twin","?a","?b"],["mother","?b","?m"]] derived ["mother","a",["some","?m",["mother","b","?m"]]] while ["mother","a",["some","?m",["mother","a","?m"]]] holds.` comes with the facts in any order and the rules in any order; before, which row was derived and which rule derived it followed the order they were found in. (`key-clash-message-order` is `independent-of-order`, was `order-of-discovery`)
- A database whose facts hold only beside every rule, such as two registered mothers of twins that an equality rule makes one, loads as it was saved, and saving the loaded database gives the same program; before, loading it failed with 'Adding this rule breaks an invariant'. (`snapshot-of-valid-database` is `loads`, was `error`)
- A `begin` in a rule body, a query, or a `find` runs every expression before its last, also one that waits for a logic variable: with `pair` checking its argument with `schema/assert` first, `["find", ["pair", "?item"], ["in", "?item", ["array/make", 3, "three"]]]` fails with `"three" does not fit "value/number?".`, as `["pair", "three"]` does. It gave `[[3,3],["three","three"]]`. (`begin-expression-before-last-that-waits` is `error`, was `dropped`)
- A question before a `begin`'s last expression in a rule, a query, or a `find` is not asked, but what it holds runs, as in plain code: `["begin", ["even", ["number/divide", 1, "?x"]], 3]` fails for 0, where it gave 3. (`begin-question-before-last-holding-a-call` is `error`, was `dropped`)
- The graph editor shows a `delay` form as a promise that runs when forced, with an hourglass, where it showed a node with no description, and the editor type-checks again. (`editor-delay-node` is `promise`, was `undescribed`)

### Decided

- Every derived row has a weight: the number of its candidates, each a fact or an answer of a rule's body that gives the row, and the row holds while its weight is above zero. (`following-a-change-to-facts`: `candidates-by-level` over `take-out-and-derive-again`, `weights-alone`, `rounds-in-a-trace`)
- A sum or a mean of numbers that are not all whole is added up in sort order. (`order-a-rule-head-sum-adds-in`: `sort-order` over `order-found`)
- The answers of a rule that invents are rows of a relation of their own, and each is asked at the end of the stage it is first held in whether a row held by then gives its head. (`rule-that-invents-on-change`: `weighted-rows` over `follow-a-component-at-a-time`, `derive-again-every-case`, `skolem-for-keyed-relations`, was `follow-where-it-invents-alone`)
- A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key. (`two-rows-with-one-key-inside-a-group`: `read-from-the-level-after` over `both-for-a-level`, `pair-from-the-same-level`)
- A group whose rules read nothing of its own keeps a weight for each row in its table and nothing else, and any other group keeps a row's candidates and time on the row itself. (`what-a-group-keeps-of-its-rows`: `what-its-rules-need` over `an-entry-for-every-row`)
- `why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are. (`where-why-finds-a-derivation`: `found-when-asked` over `kept-with-each-row`, `derived-again-after-a-change`)
- A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements. (`completion-proof-scope`: `visible-changes` over `every-change`)
- How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`. (`engine-mechanics-docs`: `engine-md` over `readme-guarantees`)
- The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds. (`record-pages-and-their-commit`: `pages-from-the-record-alone` over `second-pages-commit`, `pages-built-in-ci`)
- A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing. (`reworded-doc-sentence`: `claim-left-out` over `check-fails`)
- A condition is a boolean in `and`, `or`, `not`, and `boolean/not` as it is in `cond` and in a rule's filter (`condition-truth`: `true-or-false` over `scheme-truth`)
- A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`. (`define-scope`: `body` over `global`)
- A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database. (`form-name-bindings`: `shadow-in-scope` over `refused`)
- A string is a name when a scope it is written in declares it, and data otherwise, settled before it runs, so a binding made later never turns data into a name. (`unbound-string-semantics`: `settled-by-scope` over `keep-string-fallback`, `ref-form`, `call-form`, was `keep-string-fallback`)
- A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in. (`aggregated-relation-candidates`: `merge-from-rules` over `facts-refused`)
- A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion. (`merging-what-a-key-gets`: `any-aggregate-merge` over `lattice-merge-option`, `written-merge-function`, `merge-on-write`, was `lattice-merge-option`)
- A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again. (`rule-retraction`: `retract-the-form` over `impossible`, `by-name`)
- A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule. (`assuming-changes`: `fact-retract-rule` over `fact-retract-only`, `invariant-changes`)
- In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question. (`held-rule-variables`: `question-scope` over `held-rule-own`)
- `analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name. (`analysis-strings`: `read-by-scope` over `reference-candidate`, `read-by-running`)
- The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data. (`call-head-name`: `name-looked-up-where-the-call-runs` over `settled-by-scope-as-data`, `database-names-anywhere`)
- The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data. (`eval-code-declarations`: `declares-its-definitions` over `compiled-as-is`; `logic-form-strings`: `written-scope` over `running-scope`)
- A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name. (`form-name-definition-in-own-body`: `error-that-says-why` over `definition-stays-the-form`)
- `aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308. (`sum-rounding`: `nearest-exact-sum` over `added-as-values-come`, `added-in-sorted-order`)
- `build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion. (`research-page-engine`: `lion-command-worker` over `bundled-engine`, `page-check-through-bundle`)
- When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list. (`schema-binds-its-value`: `list-finite-schemas` over `schema-values-function`, `size-bounded-listing`, `written-order`)
- The solver is Lion's own, with exact rationals: Fourier and Motzkin's method for numbers that may be any number, Pugh's Omega test for whole numbers. (`solve-typed-variables`: `exact-linear-decision-in-lion` over `z3-in-webassembly`, `formula-terms`, `bounded-labelling`, `real-relaxation`, `limited-listing`)
- A rule that must always hold is a question that no state of any run breaks it, one that must eventually hold a question that some state of every run meets it, and one checked at the end of every run a question about what array/reduce gives. (`eventually-rules`: `questions-over-run-states` over `temporal-forms`, `deferred-invariants`, `bounded-recursive-rules`)
- A proof that a command keeps a rule is a not over an exists of a typed state the rule allows, a typed command, and a next state that breaks the rule, with no new form (`command-proofs`: `induction-as-a-question` over `proof-form`, `database-state-proofs`, `outside-certificates`)
- A snapshot writes the relations and schemas, then every rule, then one fact form with every fact, then the invariants. (`snapshot-form-order`: `rules-then-one-fact-form` over `fact-form-per-relation-first`, `fact-form-per-relation-after-rules`, `load-without-checks`)
- A group whose rows break a key keeps them, exactly as deriving from nothing gives them, and keeps why: a question that reads the group, or a group derived from it, fails with it at once. The clash is told from the rows there are (`key-clash-told-from-rows`: `rows-there-are` over `derive-from-nothing`, `followed-run`, `no-rule`, `counts-by-rule`, `broken-group-again`)
- `func/callback`, where host code meets a Lion function, gives the function as many of the host's arguments as it takes (`callback-arity`: `as-many-as-it-takes` over `all-host-arguments`)
- A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses (`lambda-arity`: `strict` over `extra-arguments-ignored`, was `extra-arguments-ignored`)
- It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does. (`object-get-missing-key`: `fails-unless-given-a-value` over `null`, was `undefined`)
- While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began (`set-in-rule-bodies`: `refused-for-outside-bindings` over `allowed`, `refused-everywhere`, `run-per-row`)
- A match's last part is a case when it is a pair, and the fallback otherwise. A match with no fallback fails on a value no case fits, as Racket's `match` does (`match-fallback`: `optional` over `required`)
- A `begin` waits for an expression before its last as `cond` waits for a condition (`begin-waits-as-a-whole`: `whole-form-but-the-program` over `whole-form-everywhere`, `only-while-written`, `definitions-left-out`, `from-the-waiting-expression`)

### Rules

- The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds. (rule `pages-from-the-record-alone`)
- A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it. (rule `cond-truthiness` withdrawn)
- The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data. (rule `strings-settled-by-scope`)
- `analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name. (rule `analysis-reads-as-evaluator`)
- The skill carries no engine of its own: `assets/lion-engine.js` and `scripts/engine.ts` are gone, and nothing needs rebuilding after a change to core. (rule `rebuild-research-engine-after-core-change` withdrawn)
- A research page runs the Lion of the lion command that checks it (rule `research-page-runs-checking-lion`)
- When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list. (rule `schema-binds-its-value`)
- Variables nothing needs only need some values to exist, so exists asks whether one does and not proves that none does, for every value, and why explains a row with an example. (rule `solved-questions`)

## 2026-11-18 — @lionlang/core 0.14.1, @lionlang/cli 0.13.1

No invariant refuses a change that `assuming` only assumes: an invariant keeps the database, and an assumed change does not change it. In 0.14.0 an invariant whose filter asked with `assuming` could hold of different facts depending on whether it was declared before them or after, and one whose `assuming` added a new fact for each answer never finished. Now it holds of the same facts in any order and never asks itself again.

### Changed

- With `["invariant", ["shift", "?p", "sun"], {"assert": "none"}]`, adding `["fact", ["shift", "cy", "sun"]]` fails, while `["assuming", ["fact", ["shift", "cy", "sun"]], ["find", "?p", ["shift", "?p", "sun"]]]` is `["cy"]`. (`assuming-change-an-invariant-refuses` is `assumed`, was `error`)
- An invariant can ask with `assuming` what a change would do, holds of the same facts whatever order they and the invariant came in, and never asks itself again. (`invariant-asking-assuming-order` is `independent`, was `depends-on-order`; `invariant-assuming-a-new-fact-each-answer` is `ends`, was `does-not-end`)

### Decided

- `assuming` makes its changes with keys and merges, and no invariant refuses them: an invariant keeps the database, and a change that is only assumed does not change the database. (`assuming-and-invariants`: `invariants-keep-the-database` over `checked-like-fact`, `skipped-inside-invariants`)

## 2026-11-18 — @lionlang/core 0.14.0, @lionlang/cli 0.13.0

Plain code is compiled to JavaScript functions and runs 9 to 25 times faster, and a call in tail position keeps nothing of the call it is in, so a loop runs in constant memory. `["assuming", change, ..., expression]` asks what would hold after a change and leaves the database as it is. `schema/open` names the rest of a record or list, and a keyed relation can declare `"merge"`, a lattice aggregate that joins the values its key gets. When a key or an equality rule makes values one, the value kept is their least, so answers no longer depend on the order of rules or facts; this is a breaking change, as is host code that read a scope's bindings through a `Ref`. A group whose rules invent unknowns follows a change to facts one component of values at a time, and a schema whose lambda asks about itself no longer runs Lion out of memory. Research runs share one Lion model in `research/`.

### Breaking

- When a key or an equality rule makes values one, the value kept is their least: a given value, else the unknown that nests the fewest unknowns, else the one that sorts first. (`equality-rule-two-invented-unknowns` is `fewest-nested-then-first-sorted`, was `first-sorted`)
- Host code that read a scope through `Ref.get(environment.bindingsRef)` reads `environment.bindings`, a `Map`, or calls `lookup` (`environment-bindings-read-by-host` is `map`, was `ref`)

### Added

- What Lion does is a claim quoting a sentence of its docs or the output of a program in `research/probes/`, saved as a source by `research/probes/run.mjs`, and each conclusion is derived by a rule. (`research-probes-runner` added)
- `guidelines/researching.md` states the practice, `AGENTS.md` and `CLAUDE.md` name it, and the skill's `SKILL.md` says to add a run to a model the project already keeps. (`researching-guideline` added)
- The separation-logic run is the first run in `research/`. (`separation-logic-research` added)
- An expression is compiled to a JavaScript function of the scope it runs in (`compile` added)
- `schema/open` takes one or two arguments, and a list of schemas as well as a record. (`schema-open-rest` added)
- Each schema a library function checks its arguments with is compiled, once, into a guard (`guardOf` added)
- A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`. (`relation-merge-option` added)
- A frozen eval of what a record of observations is worth when re-observing is expensive and nothing else says what changed. It runs in two sessions, and between them the project changes without the agent being told. (`reasoning-eval-rechecks-what-changed` added)
- `--bare` runs the case with no skill at all. (`skill-eval-bare` added)
- `--from <folder>` runs a changed copy of the skill instead of the one in `skills/`, or another skill to compare it with; the agent is told the name its `SKILL.md` gives. (`skill-eval-from-other-skill` added)
- A case may run its agent several times in the same folder, as work that a later session picks up. Its prompts are then a `sessions/` folder of files named by number, `1.md`, `2.md`, run in that order, and each later prompt gets the message the session before it ended with wherever it says `{{earlier}}`. (`skill-eval-sessions` added)
- A case's `setup.mjs` makes the world around the sessions. It may export `start()`, called once before the runs, which returns what to `stop()` after them, such as a service the agents call; `prepare(work)`, which lays out a run's folder before its first session; `between(work, finished)`, called after each session but the last, for the changes the next session is not told about; and `finish(work, logs)`, which may leave a record beside the run's transcripts. (`skill-eval-setup` added)
- `["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is. (`assuming` added)
- The run on what to improve in Lion next (2026-11-17) is the second run in the shared research model: its sources, its 275 quoted claims, its directions as candidates, and the two programs that model invented unknowns and annotations are in `research/` beside the separation-logic run, under the names that run already used, and its ranking comes out the same there. (`lion-improvements-research` added)
- The run on CIRT, the calculus of inductive refinement types (arXiv 2611.20867, 2026-11-18), is the third run in the shared research model. It weighs seven ideas from the paper against Lion's schemas and rules, and ranks first stratified recursion for schemas: a schema may ask about itself only about a smaller part of the value. Its fourteen programs, in `research/probes/ci-*.json`, show that a schema whose predicate asks about itself, about the same value, runs Lion out of memory, before and after compiled evaluation. (`cirt-refinement-types-research` added)

### Removed

- `getBinding` and `setLocalBinding` are gone (`getBinding` removed; `setLocalBinding` removed)

### Changed

- When a key or an equality rule makes values one, the value kept is their least: a given value, else the unknown that nests the fewest unknowns, else the one that sorts first. It used to depend on the order the values were made one, so swapping two equality rules could change every unknown a program showed: with ben's and cy's invented mothers and cy's grandmother made one by two equality rules, one order kept cy's mother and the other ben's. Now both keep ben's mother, which nests no unknown and sorts before cy's. (`equality-rules-order` is `independent`, was `depends-on-order`)
- the unknown takes the other row's value: a given value, or, when both are such unknowns, the one that nests fewer unknowns, and of those the one that sorts first (`keyed-rows-two-invented-unknowns` is `fewest-nested-then-first-sorted`)
- `guidelines/researching.md` states the practice, `AGENTS.md` and `CLAUDE.md` name it, and the skill's `SKILL.md` says to add a run to a model the project already keeps. (`research-extends-existing-model` is `true`)
- A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows. (`deep-call-not-in-tail-position` is `works`; `tail-call-loop-memory` is `constant`, was `grows-with-calls`)
- A key the record names is never part of the rest, so `["schema/open", a, b]` of two records of schemas with no key in common is the one exact schema with the keys of both, and a variable as the rest binds the rest in a pattern. (`schema-open-composes-exact-schemas` is `fits`; `schema-open-rest-binds` is `the-other-keys`)
- What it leaves over is the rest: the record of the other keys, or the list of the items after. (`schema-open-list-rest` is `the-other-items`)
- Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema. (`equality-rule-group-after-fact-change` is `followed`; `keyed-invention-after-fact-change` is `followed`)
- A fact of such a relation never replaces another, and `retract` takes it back. (`merge-fact-retract` is `candidate-removed`)
- Every row a key gets is then a candidate, from a fact or a rule alike, and the key holds one row whose merged columns join the candidates' values. (`merge-joins-facts-and-rules` is `join`)
- It pays most where what you observed is expensive to observe again, such as an eval, a benchmark, or a slow run, and nothing else says which files changed since: uncommitted work in the files, a shared working tree, a stash, a folder outside git. (`reasoning-skill-when-it-pays` is `expensive-observations-undated-changes`)
- It is a question, as `find` is: in plain code it is asked right away, and in a rule, query, or `find` it is asked for each answer, with the values the answer bound in place. (`assuming-in-rule` is `asked-per-answer`)
- `["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is. (`assuming-leaves-database` is `unchanged`)
- `assuming` runs in the compiled evaluator as the other forms that ask the database do: as an Effect, in the scope it was written in, with its changes and its expression evaluated by the evaluator that runs it. The generated programs that check the compiled evaluator against the interpreter it replaced, and plain code against code that waits for a logic variable, now ask questions with `assuming` too, adding a link and taking one away before a `find`. (`compiled-assuming` is `same-as-interpreter`)
- A schema whose lambda asks about a value that is no smaller, such as a list that holds the value, is refused, since its check need not end. (`schema-asks-itself-larger-value` is `error`, was `out-of-memory`)
- A schema that fits exactly the values that do not fit it, such as ['schema', 'Odd', ['lambda', ['v'], ['not', ['schema/fits?', 'v', 'Odd']]]], fails, and says that whether the value fits has no answer. (`schema-asks-itself-no-consistent-answer` is `error`, was `out-of-memory`)
- A schema whose lambda asks about the schema again no longer runs Lion out of memory. One that only asks the same question again, such as ['schema', 'Same', ['lambda', ['v'], ['schema/fits?', 'v', 'Same']]], gets the least answer that agrees with itself: it does not fit. (`schema-asks-itself-same-value` is `no-fit`, was `out-of-memory`)
- A schema whose lambda asks about a smaller value, such as a list's tail, is checked as any schema is, so a schema that asks under not whether a list's tail fits it fits the lists of even length. (`schema-asks-itself-smaller-value` is `fits`)

### Fixed

- The test helper `attempt` reports a function in a program's value as Lion writes it, wherever it stands: `"even"` for the relation `even`, `["lambda", ["n"], "n"]` for a lambda. A program that ended in a declaration, such as `["begin", ["relation", "even", ["n"]]]`, made it throw `"undefined" is not valid JSON`, which failed the `why` property about rules that ask no question once in about 300 runs, and a function inside a list or a record was reported as `null` or left out. A property checks that two programs are reported the same only when their values are the same. (`test-report-function-value` is `written-as-lion`, was `error`)
- Two rows of a keyed aggregated relation that differ in a column that does not merge are now an error, as two rows rules give one key always were. (`keyed-aggregated-rows-differ` is `error`, was `both-held`)
- Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees. (`skill-eval-agent-folder` is `outside-repository`, was `inside-repository`)
- The REPL's program graph shows an `assuming` form as a logic node that asks as if the database had changed, with the number of its changes. Without it the REPL did not type-check once `assuming` was a special form. (`repl-graph-assuming` is `logic-node`, was `type-error`)

### Decided

- Each class of values a key or an equality rule makes one is written as its least member, by one order (`merge-survivor`: `least-member-fewest-nested-then-first-sorted` over `pairwise-describes-then-first-sorted`, `first-sorted-alone`)
- Every research run adds to one Lion model in `research/`. (`research-layout`: `one-shared-model` over `folder-per-run`, `ignored-out-folder`)
- A lambda's body is compiled the first time the lambda is called and kept with the lambda; nothing else keeps compiled code, and the forms that read or change the logic database evaluate their parts as they run. (`compiled-code-lifetime`: `kept-by-lambda` over `cache-by-expression`)
- A call between Lion functions uses the JavaScript stack, and a call more than 100 calls deep starts again at the bottom of the stack, in Effect's run loop. (`deep-calls`: `unwind-to-run-loop` over `continuation-passing`, `generators`, `trampoline-per-tail-call`)
- An expression is compiled to a JavaScript function of the scope it runs in, and a special form is told apart when its expression is compiled, not each time it runs. (`evaluator-design`: `compile-to-direct-style` over `match-dispatch`, was `match-dispatch`)
- A scope holds its bindings in a `Map` that compiled code reads and writes right away. (`scope-bindings-store`: `map` over `ref`)
- On its own, a record or list of schemas leaves nothing; `["schema/open", record]` leaves anything; `["schema/open", record, rest]` leaves what fits `rest`. (`rest-of-a-record`: `schema-open-second-argument` over `reserved-key`, `open-by-default`, `allof-skips-keys`)
- A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time (`rule-that-invents-on-change`: `follow-a-component-at-a-time` over `follow-where-it-invents-alone`, `derive-again-every-case`, `track-rounds-per-row`, `skolem-for-keyed-relations`, `weighted-rows`)
- Each schema a library function checks its arguments with is compiled, once, into a guard: a plain JavaScript test that is true for exactly the values the schema's decoder accepts. (`library-argument-checks`: `guard-then-decoder` over `decoder-every-call`, `effect-jit-compiler`, `hand-written-checks`)
- A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`. (`merging-what-a-key-gets`: `lattice-merge-option` over `facts-for-every-aggregate`, `written-merge-function`, `merge-on-write`)
- Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees. (`skill-eval-agent-folder`: `outside-repository` over `inside-repository`)
- `["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is. (`asking-what-would-hold`: `assuming-question` over `binding-assumption`, `additions-only`, `copy-outside`)
- Asked about again for a smaller value, one that holds fewer values, counting each character of a string, it is checked as any schema is. Asked about again for any other value, the check is refused. (`schema-asks-about-another-value`: `only-smaller-values` over `any-value-but-an-equal-one`)
- Asked about again for the same value, it answers what the check under way assumes, which is first that the value does not fit. (`schema-asks-about-itself`: `least-consistent-answer-else-no-answer` over `always-error`, `does-not-fit`, `third-truth-value`)

### Rules

- a value the group did not invent, else the unknown that nests the fewest unknowns, else the one that sorts first (rule `least-member-survives-a-merge`)
- A run starts from what the model holds, reuses its names for features, techniques, sources, and candidates, and gives its own ids a prefix. (rule `research-runs-extend-shared-model`)
- A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows. (rule `tail-calls-keep-nothing`)
- A record of schemas names some keys of a value, and a list of schemas its first items. What it leaves over is the rest: the record of the other keys, or the list of the items after. (rule `rest-of-a-record-or-list`)
- Arguments the guard accepts go to the function as they are, and any others go through the decoder, so every error and every message is the decoder's, as before. (rule `library-argument-errors-are-the-decoders`)
- A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in. (rule `a-key-holds-the-join-of-its-candidates`)
- Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees. (rule `skill-eval-isolated-runs`)
- A rule or invariant form there is held, never made: its parts are evaluated as the form would evaluate them, and the database does not change, also when the question is refused. (rule `assuming-is-a-question`)
- A run names the candidates it weighs with `weighed_in`, new or shared, and its page asks only about those and about its own prefixed ids, so another run's beliefs and candidates do not change what it says. (rule `research-pages-keep-to-their-run`)
- A candidate that adds something Lion lacks, but needs a condition Lion lacks too, is `worth adopting in part`; one that adds nothing and needs such a condition `has nothing in Lion to work on`. Only `worth adopting` is ranked. (rule `research-verdict-in-part`)
- A named schema being checked is known to every check its shape starts, through a predicate too. (rule `schema-asks-about-itself`)
- After you commit a change with its pages, run `bun run history write` again and commit what it changed on its own, as `docs: write the project record's pages for <commit>`. Then run it once more and `git commit --amend --no-edit` that pages commit: an amend replaces the commit instead of adding one, so the count now includes it. (rule `pages-count-their-commit`)

## 2026-11-17 — @lionlang/core 0.13.0, @lionlang/cli 0.12.0

`why` explains a fact that does not hold as well as one that does: each rule that could have given it, the goals of its body that held, and what stopped it. It returned `null` before, so this is a breaking change. It marks with `"assumed": true` what could change once an unknown is known, and it shows the same derivation whatever order the facts arrived in. The lion-reasoning skill records what each experiment was expected to fix, and what is carried to a new score.

### Added

- A group of relations that a change to facts was followed through forgets how its rows came about, and the first `why` that needs them derives the group again beside the model. (`why-derives-followed-group-again` added)
- The lion-reasoning skill records what each experiment was expected to fix, and says whether it did. A direction's notes list the problems it `addresses`, and a belief that `tries` a direction, such as `{"id": "collapse-1", "tries": "collapse", "predicts": [{"question": {"case": "double spaces", "suite": "titles"}, "value": "pass"}]}`, is what one experiment of it was expected to do, judged in the version it was recorded in and no other. Where it predicts a problem's question otherwise than the problem shows, the experiment `targets` the problem, which is `fixed` or `unfixed` by what that version answers. `carried` lists the directions whose experiments say nothing about a score, because none ran it with an earlier version to beat, as when the same eval is run under another model or a new benchmark arrives. Three standing questions ask what each experiment was expected to fix and whether it did, which problems still show though every direction that addresses them is set aside, and which directions are carried to a score. `bun run skill-eval` prints the models that ran each run, as `models: claude-opus-5-5`, so a run's model can be part of the score's question. (`reasoning-belief-tries` added; `reasoning-carried` added; `reasoning-direction-addresses` added; `reasoning-fixed` added; `reasoning-targets` added; `reasoning-unfixed` added)

### Changed

- `["why", ["mother", "ada", "fay"]]` is not when ada's mother is eve (`why-absence-reads-no-unknown` is `not-assumed`)
- `["why", ["mother", "ben", "eve"]]` is marked `assumed` when ben's mother is unknown (`why-absence-reads-unknown` is `assumed`)
- Every `absent`, asked as it stands, is `false`, as every `check` is `true`. (`why-absent-evaluated` is `false`)
- An absent relation call is explained in turn, once in a tree (`why-absent-goal-repeated` is `told-once`)
- An unknown in a premise is written as its `some` form, which evaluates to the unknown; it was written as a quoted list. (`why-check-with-unknown-evaluated` is `true`, was `false`)
- Where several rows fit a goal with a variable of its own, the row shown is the one that sorts first (`why-matched-row-of-several` is `sorts-first`, was `added-first`)
- When a rule's whole body holds, its `but` is the row the rule gave instead. (`why-rule-gave-another-row` is `row-explained`)
- A `not` stops a rule because what it denies holds, so its `but` is that fact or check. (`why-stopped-by-not` is `what-it-denies`)
- The matches of an aggregated row are listed in the order of their answers, not the order they were found in. (`why-aggregated-matches-order` is `answer-order`, was `found-order`)
- A path is explained by its shortest chain of edges, the one that takes the least node at each step: once `["edge", "a", "c"]` is added, `["why", ["path", "a", "c"]]` rests on that edge. (`why-row-after-shorter-way` is `shorter-way`, was `derived-before`)
- Rules run in the order they were added, round after round from the facts up, and of the answers of the first rule that gives the row, the least explains it, comparing the values its body binds in the order it binds them. (`why-row-of-tied-answers` is `least-answer`, was `added-first`)
- A `fact` form that repeats a key of a keyed relation writes only its last row for that key, so a form whose last rows hold already changes nothing: `["fact", ["order", 1, "open"], ["order", 1, "shipped"]]` leaves a database that holds `["order", 1, "shipped"]` exactly as it was. It used to replace that row and put it back at the end, which moved it in the snapshot and in the order unordered answers come in. (`keyed-fact-form-last-row-holds` is `changes-nothing`, was `moves-row`)
- After the score is run on the earlier versions, `improved` and `paid_off` say whether each change helps there, and the direction is carried no longer. (`reasoning-carried-direction-after-earlier-run` is `judged`)
- A direction `addresses` the problems its notes list and the problems its experiments target. (`reasoning-direction-addresses` is `listed-and-targeted`)
- The lion-reasoning skill records what each experiment was expected to fix, and says whether it did. A direction's notes list the problems it `addresses`, and a belief that `tries` a direction, such as `{"id": "collapse-1", "tries": "collapse", "predicts": [{"question": {"case": "double spaces", "suite": "titles"}, "value": "pass"}]}`, is what one experiment of it was expected to do, judged in the version it was recorded in and no other. Where it predicts a problem's question otherwise than the problem shows, the experiment `targets` the problem, which is `fixed` or `unfixed` by what that version answers. `carried` lists the directions whose experiments say nothing about a score, because none ran it with an earlier version to beat, as when the same eval is run under another model or a new benchmark arrives. Three standing questions ask what each experiment was expected to fix and whether it did, which problems still show though every direction that addresses them is set aside, and which directions are carried to a score. `bun run skill-eval` prints the models that ran each run, as `models: claude-opus-5-5`, so a run's model can be part of the score's question. (`reasoning-direction-on-unrun-score` is `carried`; `reasoning-expectation-after-files-put-back` is `still-borne-out`, was `contradicted`; `reasoning-experiment-predicted-fixes` is `fixed-or-unfixed-by-its-version`; `reasoning-standing-questions-experiments` is `expected-fixes-open-problems-and-carried`; `skill-eval-run-models` is `printed`)
- Patience is counted as before, over every score. (`reasoning-patience-across-scores` is `counted-over-every-score`)

### Decided

- CI runs the tests with `bun run test --concurrency=1`, one package at a time, so a suite has the runner's cores to itself. (`ci-test-concurrency`: `one-package-at-a-time` over `every-package-at-once`)
- `why` tells how a goal holds or why it does not, by one rule in which `not` changes sides. (`why-fact-not-holding`: `absent-tree` over `null`)
- A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first. (`why-derivation-shown`: `found-first-by-new-derivation` over `first-kept`)
- `carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat. (`reasoning-direction-record-across-scores`: `carried-list` over `patience-per-score`, `setting-field`)
- it is judged in the version it was formed in and no other (`reasoning-experiment-expectation-judging`: `its-own-version` over `from-its-version-on`, `attempt-notes`, `predictions-on-the-direction`)

### Rules

- CI runs the tests with `bun run test --concurrency=1`, one package at a time (rule `ci-tests-one-package-at-a-time`)
- Every package's `vitest.config.ts` gives a test 120 seconds (rule `test-time-limit-two-minutes`)
- `"assumed": true` marks what could change once an unknown is known (rule `why-marks-assumptions`)
- `why` tells how a goal holds or why it does not, by one rule in which `not` changes sides. (rule `why-tells-both-sides`)
- A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first. Rules run in the order they were added, round after round from the facts up, and of the answers of the first rule that gives the row, the least explains it, comparing the values its body binds in the order it binds them. (rule `why-tells-derivation-found-first`)
- `carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat. (rule `direction-record-speaks-for-its-scores`)
- Such a belief is what one experiment of the direction was expected to do, and it is judged in the version it was formed in and no other. Where it predicts a problem's question otherwise than the problem shows, that experiment `targets` the problem; the problem is `fixed` there when the version answers as predicted, and `unfixed` when it answers otherwise. (rule `experiment-expectation-in-its-version`)

## 2026-11-17 — @lionlang/core 0.12.0, @lionlang/cli 0.11.0

The logic layer grows with its facts. What rules derive is kept and follows every change to the facts and the rules, in a full database and in a goal-directed query, instead of being derived again from nothing. A join runs in batches and keeps far less in memory, and a load under invariants or schemas no longer reads every row again for each form.

### Added

- `bun run scale` times workloads at growing sizes, 1,000 to 100,000 facts and more, on the working tree or beside a commit with `--against main`, and says how each time grows: `n^1.0` grows as the facts do, and `n^2.0` as their square. It covers loading facts one form at a time and many, with invariants, schemas, and keys; asking every row and one; rules that join, aggregate, negate, and recurse; and changing a fact and asking again. Each run is a process of its own, and reports the memory it added at its peak and what the database keeps. (`bun-run-scale` added)
- `bun run mutate --in logic/model.ts,logic/database.ts` runs only the mutations in files whose paths hold one of the words, so a change can run the mutations of the files it touched instead of the whole list. (`mutate-in-option` added)
- `bun run mutate` breaks copies of the working tree under `out/metrics/`, as it stood when the run began, four at a time, so the code can be edited while it runs. `--jobs` says how many run at once. (`mutate-in-copies` added)
- `bun run compare main --docs` runs every program the docs show, the fenced `json` blocks of the README files, `AGENTS.md`, the guidelines in `guidelines/`, and each skill's `SKILL.md` and `references/`, on a commit and on the working tree, and lists the ones that give something else: the documented results a change made untrue. (`compare-docs-option` added)
- Each guideline is a source of the project record, so the 85 claims that quoted `AGENTS.md` quote the file their sentence is in now (`guidelines-folder` added)
- its opening and the sections that describe the language, from Basic Usage to Host Interop, word for word (`package-readme-writer` added)

### Changed

- so answer order now depends on the changes a database has seen (`answer-order-after-fact-changes` is `depends-on-changes`)
- A failed assertion or invariant shows as its example the first answer in sort order, not the first one found, so the message does not depend on the order the answers were found in. (`assertion-example-answer` is `first-in-sort-order`, was `first-found`)
- A change an invariant refuses forgets what was derived (`derived-rows-after-refused-change` is `derived-again`)
- A `fact` or `retract` form no longer copies the relations it writes to when the database holds an invariant, a relation's `schema` among them: when the change is refused it takes back each row it added or removed, and every fact is where it was. Loading 100,000 facts one form at a time into a relation with a schema takes 1.5 seconds; before, it did not finish in a minute, and the time grew with the square of the facts. (`fact-form-cost-under-invariants` is `grows-with-the-change`, was `grows-with-the-relation`)
- A `rule` form keeps the rows of the relations whose rules did not change, a change an invariant refuses leaves what was derived in place, and a goal-directed query keeps what it derived and follows changes. With a million facts, asking every row of a rule after a fact was refused takes 0.23 seconds, where it took 2.7, and after a rule was added to another relation 0.24 seconds, where it took 1.9. (`derived-rows-after-refused-change` is `kept`, was `derived-again`)
- A `rule` form derives again the relations whose rules changed and keeps the rows of every other (`derived-rows-after-rule-change` is `kept-where-rules-did-not-change`, was `derived-again`)
- A change is followed through every relation goal of a rule, wherever it stands: in a `find`, in a goal used as a value, and in a rule's head, as well as in its body and under `not`. Counting with zeros, `["aggregate/count", ["find", "?id", ["order", "?id", "?c", "?_"]]]` in a head, no longer starts over at each change: with a million facts, adding a fact and asking every count takes 13 milliseconds, where it took 0.26 seconds. (`find-over-changed-relation-after-change` is `followed`, was `derived-again`)
- A goal-directed query keeps what it derived and follows changes, for up to 32 queries (`goal-directed-rows-after-fact-change` is `followed`, was `derived-again`)
- An aggregate that recurses, such as shortest distances by `aggregate/min`, goes on from the rows it has when facts change. With 100,000 roads, adding a road and asking every distance takes 15 milliseconds, where it took 0.7 seconds. (`recursive-aggregate-after-fact-change` is `followed`, was `derived-again`)

### Decided

- A rule body hands its answers on a batch at a time (`answers-of-a-rule-body`: `batches` over `every-answer-at-once`, `one-answer-at-a-time`)
- A failed assertion shows as its example the first answer in sort order (`assertion-example-answer`: `first-in-sort-order` over `first-found`)
- A database keeps what it derived when facts change, and follows the change through it (`derived-rows-on-fact-change`: `follow-the-change` over `forget-everything`, `forget-readers-of-what-changed`, `count-answers-per-row`)
- A change is undone by taking back each row it added or removed, in place, instead of copying the relation first (`undoing-a-change-to-facts`: `take-back-each-row` over `copy-the-relation`)
- A change an invariant refuses is followed back (`derived-rows-on-refused-change`: `follow-back` over `forget-everything`, `log-the-upkeep`)
- A `rule` form derives again the relations whose rules changed and keeps the rows of every other (`derived-rows-on-rule-change`: `derive-again-what-changed` over `forget-everything`)
- A rule that invents is followed where it invents alone, into a relation with no key (`rule-that-invents-on-change`: `follow-where-it-invents-alone` over `follow-every-case`, `derive-again-every-case`)
- A relation that cannot be followed is derived again and compared with what it was, when something has read it since the last change; then the relations that read it are followed (`unfollowable-relation-on-change`: `derive-again-and-compare-once-read` over `forget-with-readers`, `always-derive-again`)
- The mutation check breaks copies of the working tree, four at a time (`where-mutations-run`: `copies-of-the-working-tree` over `the-working-tree`)
- `AGENTS.md` names every one with its main rule and when to read it (`agent-instructions-layout`: `index-with-guidelines` over `one-file`, `imported-guidelines`)
- The docs build, `bun run --cwd packages/site-runtime docs`, writes `packages/core/README.md` from `README.md` (`package-readme-source`: `written-from-readme` over `kept-by-hand`, `pointer-to-repository`)

### Rules

- A database keeps what it derived when facts change, and follows the change through it (rule `derived-rows-follow-fact-changes`)
- A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is. (rule `unfollowed-relations-derived-again`)
- `AGENTS.md` and `CLAUDE.md` stay under 200 lines each. (rule `agent-instructions-under-200-lines`)
- `guidelines/documentation.md` and `CLAUDE.md` state the documentation procedure to run after every change, in order: run the docs' programs, search every place that describes Lion for sentences the change made untrue, give each new feature its example, rebuild the website's docs, record the change with the claims that quote reworded sentences, and say what the first two steps found. The package README, both skills' references, and the website's guarantees still described derived rows as recomputed or kept only until a change, and now say that they follow changes. (rule `documentation-procedure`)
- The documentation procedure no longer asks for every edit to be made in both files. (rule `edit-both-readmes` withdrawn)
- Each practice has a guideline in `guidelines/`, and `AGENTS.md` names every one with its main rule and when to read it. (rule `every-guideline-named-in-agents-md`)
- The site-runtime tests fail when the file is not what the README gives. (rule `package-readme-written-from-readme`)

## 2026-11-16 — @lionlang/core 0.11.0, @lionlang/cli 0.10.0

Rules that say something exists without saying what it is. A rule can give every person a mother nobody has named, and the value it invents is ordinary Lion data that a program can write, store, compare, and look up. Keys and equality rules make two such values one, and a goal-directed query shares what full evaluation has derived.

### Breaking

- `exists` and `some` are names of special forms, so a relation, a `define`, or a lambda parameter can no longer be named `"exists"` or `"some"`. (`name-exists-or-some` is `error`, was `allowed`)
- It is a breaking change: `why` no longer returns `null` for a fact that does not hold (`why-goal-not-holding` is `absent-tree`, was `null`)

### Added

- `exists` in a rule head says the head holds for values nobody has given, and the rule invents them: `["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]]` gives every person a mother. A rule invents only for an answer whose head does not hold already, so with `["mother", "ada", "eve"]` it invents nothing for ada. Rules that invent wait until every rule that invents nothing has finished; then every rule that invents, and whose head does not hold, invents, all at once; the other rules run on what was invented; and so on until nothing more is invented. So the result does not depend on the order rules or facts were added in. A rule that invents cannot aggregate: `... both aggregates and lists variables in "exists". A rule that invents values cannot aggregate.` (`existential-rules` added; `exists` added)
- A rule head can be an `and` of relation calls, which adds a row to each: `["rule", ["and", ["p", "?x"], ["q", "?x"]], ["r", "?x"]]`. Under `exists`, one unknown is in every row: `["exists", ["?m"], ["and", ["mother", "?c", "?m"], ["female", "?m"]]]`. (`rule-head-and` added)
- An invented value is an unknown, written `["some", "?m", ["mother", "ben", "?m"]]`: the value `?m` stands for in a row `["mother", "ben", ?m]`. The form is ordinary Lion, and evaluating it gives the same unknown, so a program can write one, put it in a fact (`["fact", ["tall", ["some", "?m", ["mother", "ben", "?m"]]]]`), compare it, or look it up. Inside a rule, query, or `find`, `some` waits for the variables the rule binds, and every other variable of its goal is its own. With several variables in `exists`, each gets its own unknown, and its `some` mentions the others. (`some` added)
- `["value/unknown?", x]` is true for an unknown, so `["not", ["value/unknown?", "?m"]]` keeps only known answers. `value/object?` is false for one. (`value/unknown?` added)
- `why` explains a row by an answer that gives it as it is, when one does, so after a key makes unknowns equal every row still rests only on rows explained before it. A row that a rule which invents gives only because a key or an equality rule made its unknown equal to another value ends with a new kind of premise, `{"same": [unknown, value]}`. (`why-same-premise` added)
- Equality rules: a rule's head can be `["=", a, b]`, which says the two are one value whenever the body holds. While Lion derives the relations its body reads, an unknown a rule invented there takes the value on the other side, by the rule keys follow, so `["rule", ["=", "?m1", "?m2"], ["twin", "?a", "?b"], ["mother", "?a", "?m1"], ["mother", "?b", "?m2"]]` gives twins one mother. The rule holds as the invariant `["and", goal, ..., ["not", ["=", a, b]]]` too, so a rule that does not hold is not added and a change that leaves two different known values under it is refused, in an invariant's words. Lion follows each invented value through the columns of the rules, and the relations of a rule that invents an unknown an equality rule can meet are derived together with every relation the equality rule reads, so the unknown can pass through any number of derived relations first: with `["rule", ["listed", "?c", "?m"], ["mother", "?c", "?m"]]`, the rule `["rule", ["=", "?m", "?n"], ["listed", "?c", "?m"], ["birth", "?c", "?n"]]` makes ben's unknown mother the one his birth record names. A question about those relations, such as a goal under `not`, would go through recursion, and is refused when the rule is added, whatever the facts, with the message any such question gets: `Rule [...] asks about "private", which depends on "listed". A question, such as a goal under "not", cannot go through recursion.` A question about columns no invented value reaches is allowed. A head can join relation calls and `=` with `and`. (`equality-rules` added; `invented-value-flow-tracking` added)
- `["string/slice", text, start, end]` and `["array/slice", list, start, end]` cut a part out of text or a list, as JavaScript's `slice` does: a negative position counts from the end, a position past either end stops there, and without `end` the part runs to the end. `["string/slice", "lionlang", 0, 4]` is `"lion"`, and the two parts of a cut at any position join back into the whole. Like every library function, each waits for a logic variable and refuses a call with another number of arguments. (`array/slice` added; `string/slice` added)
- `bun run history check` fails on a finding of the model that is not listed in `history/research/known.json` or accepted with a reason; the record's tests run it, so CI does. `bun run history ask` asks the model anything, such as `["query", ["reversed", "?topic", "?before", "?after"]]` for the decisions the project made one way and later another. A decision in `history/decisions/` can carry `"claims"` quoted from its own words, so the model checks what it settles against every rule and behavior. (`bun-run-history-ask` added; `history-research-reversed` added)
- The project record. `history/` keeps Lion's changes, releases, and design decisions as a Lion model of the git history. Entries are plain JSON files; every commit, parent, and tag, and the commit that added each file, are facts; and rules derive the rest, such as the release that shipped each change, which is the oldest release whose commit reaches every commit that made it. `CHANGELOG.md` and the new `DECISIONS.md` are written from the record by Lion expressions, with `bun run history write`. `bun run history check` fails on a `feat` or `fix` commit that no entry records, a quote that is not in the commit message it cites, a breaking change that follows from no decision, a version that does not rise, a tag on the wrong commit, or a page that is not what the record writes, and the tests and CI run it. `bun run history ask` asks the record anything. (`bun-run-history-check` added; `project-record` added)
- a change is recorded in `history/changes/`, and `bun run history write` writes the page (`bun-run-history-write` added)
- A decision can say in the research's terms what it settles, with `"claims"` quoted from its own words, so it is checked against every rule and behavior as soon as it is written. (`decision-claims` added)
- Rules in `history/core.json` derive the rest (`history-core-json` added)
- `CHANGELOG.md` and `DECISIONS.md` are computed by the Lion expressions in `history/outputs.json`, and the record's tests fail when either file is not what the record writes (`history-outputs-json` added)
- `makeTypeSafeBindings` accepts the TypeSafe SDK client configuration and an optional namespace. (`makeTypeSafeBindings` added)
- A lookup on a research page can lead with an answer in words: `"answer"` is a `lambda` like its `query`, the page shows the sentence it gives for what the reader chose, and folds the rows under "Show the evidence". A lookup with more than twelve options is a box that finds them as the reader types, not a long list. `page-check.json` asks the answer with the example. (`research-lookup-answer` added)
- `bun run history research` builds the model and the page `docs/research.html`, and fails on a finding in neither list and on a listed finding the model no longer finds (`research-model` added)
- probes that run a program on Lion at HEAD are sources too (`research-probes` added)
- `researches-recent-outage` researches a live event on the web. (`researches-recent-outage` added)
- The lion-reasoning skill keeps the record of an experiment loop, in the manner of autoresearch. Notes declare `scores`, numbers to make better, such as `{"question": {"comparisons": "bench.mjs"}, "better": "lower"}`, and `directions`, the ideas to try; an observation that `tries` a direction is an experiment of it. What a version is sure to give is its worst run: the `best` is the best of those, and a version has `improved` a score when its worst run beats the best that any earlier version was sure to give, so `improved`, `best`, `score_in`, and `regressed` follow the evidence and not one lucky run; runs of a score that differ are its spread rather than a dispute. A direction pays off when its experiment improves a score, and is set aside after as many misses in a row as its `patience`, 3 unless it says. The standing question "Where should the next experiment go?" lists the live directions, those that paid off most first. (`reasoning-best` added; `reasoning-improved` added; `reasoning-notes-directions` added; `reasoning-notes-scores` added; `reasoning-observation-tries` added; `reasoning-regressed` added; `reasoning-score-in` added)
- A lion-reasoning score can list what it `requires`, such as `{"question": {"failing tests": "test.mjs"}, "value": 0}`: a version where that is unanswered or answered otherwise has no score, and `unmet` lists it, so a change that breaks the tests never becomes the best. A direction can list what it `needs`; it waits while that is unanswered or not yet decided by whoever `ask` names, and is `ruled_out` once it is answered otherwise, so the user's answer prunes the directions. (`reasoning-direction-needs` added; `reasoning-ruled-out` added; `reasoning-score-requires` added; `reasoning-unmet` added)
- Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress` (`reasoning-exhausted` added; `reasoning-live` added; `reasoning-miss` added; `reasoning-paid-off` added; `reasoning-progress` added; `research-exhausted` added; `research-live` added; `research-miss` added; `research-paid-off` added; `research-progress` added)
- The reasoning skill now keeps the record of an experiment loop (`reasoning-experiment-loop` added)
- The lion-research skill records leads, the lines of inquiry a research run follows: `"leads": [{"id": "outside-warehouses", "statement": "…", "pursues": [{"warehouses": "tarnwell"}], "patience": 2}]`, and `"for": ["outside-warehouses"]` on each source read to follow one. A source pays off for a lead when it says something first-hand the lead covers; a lead is `done` when every question it pursues has an answer two publishers give first-hand, waits while the reader has not chosen a sense of one, and is set aside after as many sources in a row as its patience gave it nothing. The standing questions ask where the next search should go and how each lead ended, and the page's "How solid is it" shows the reader "What was looked for". (`research-lead-done` added; `research-leads` added; `research-source-for` added)
- A probe can answer for a feature as well as a behavior: `{"feature": "math/+", "kind": "function", "program": ["value/function?", "math/+"]}` gives `false`, so the record that says `math/+` is gone holds. `["lion/special-form?", name]` tells a probe whether Lion has a special form of that name. `bun run history check` reports a feature's probe that gives neither `true` nor `false`, and a question two probes answer. (`feature-probes` added; `lion-special-form-question` added)
- Every change and decision is recorded as claims in `history/notes/`, each a source's words and what they say, and `history/changes/` and `history/decisions/` are gone. `bun run history write` builds the model of Lion's development and writes every page from it, `bun run history check` fails on what the record's checks and the research find and on a page that is out of date, and `bun run history ask` asks the model. (`history-notes` added)
- A command that needs more than a line is a script in `packages/history/commands/` that the line runs (`probe-command-scripts` added)
- A probe in `history/research/probes.json` can now say what the repository holds, not only what Lion does: `["repo/files", path]` lists the files under a folder, `["repo/read", path]` gives a file's text, `["repo/json", path]` gives a JSON file as a value, and `["repo/run", name]` runs a command declared in `history/research/commands.json` and gives `{"exit", "output"}`. So a decision record can assert how the project is set up and be checked: `["cond", [["string/includes", ["repo/read", ".husky/pre-commit"], "bun run test"], ["quote", "runs-tests"]], ["else", ["quote", "other"]]]` gives `"runs-tests"`, which is what the record of the quality gates asserts of the pre-commit hook. (`probe-commands-file` added; `repo-files` added; `repo-json` added; `repo-read` added; `repo-run` added)

### Removed

- and so is `supersedes` (`decision-supersedes-field` removed)
- `history/changes/` and `history/decisions/` are gone (`history-changes-and-decisions-folders` removed)
- The research page and the commands `bun run history research`, `query`, `sources`, and `probe` are gone: the changelog shows what the page showed, and `write`, `check`, and `ask` do what the commands did. (`history-research-command` removed)

### Changed

- A relation that rules invent rows of is derived in full, as an aggregated relation is, and so is a relation derived together with one because an equality rule reads it. A goal-directed query gives the same answers. (`equality-group-relation-derivation` is `in-full`; `goal-directed-equality-group-relation` is `same-as-full`; `goal-directed-invented-relation` is `same-as-full`; `invented-relation-derivation` is `in-full`)
- `exists` in a rule head says the head holds for values nobody has given, and the rule invents them: `["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]]` gives every person a mother. A rule invents only for an answer whose head does not hold already, so with `["mother", "ada", "eve"]` it invents nothing for ada. Rules that invent wait until every rule that invents nothing has finished; then every rule that invents, and whose head does not hold, invents, all at once; the other rules run on what was invented; and so on until nothing more is invented. So the result does not depend on the order rules or facts were added in. A rule that invents cannot aggregate: `... both aggregates and lists variables in "exists". A rule that invents values cannot aggregate.` (`existential-rule-aggregate` is `error`; `existential-rule-head-already-holds` is `invents-nothing`)
- A rule head can be an `and` of relation calls, which adds a row to each: `["rule", ["and", ["p", "?x"], ["q", "?x"]], ["r", "?x"]]`. Under `exists`, one unknown is in every row: `["exists", ["?m"], ["and", ["mother", "?c", "?m"], ["female", "?m"]]]`. (`exists-and-head-unknown` is `one-unknown-in-every-row`; `rule-head-and-rows` is `row-in-each-relation`)
- `["exists", ["?m", ...], goal]` is also a goal: it holds when the goal holds for some value of each listed variable. The listed variables are its own wherever it stands, as a question's own variables are, and never appear in an answer. It is a question, so in plain code `["exists", ["?y"], ["=", "?y", 1]]` is `true`, and it works in a query, a rule body, under `not`, in `find`, as a value, and in an invariant. (`exists-goal` is `holds-for-some-value`; `exists-goal-in-find` is `allowed`; `exists-goal-in-invariant` is `allowed`; `exists-goal-in-query` is `allowed`; `exists-goal-in-rule-body` is `allowed`; `exists-goal-plain-code` is `true`; `exists-goal-under-not` is `allowed`; `exists-listed-variables` is `own-variables`; `exists-variables-in-answer` is `never`)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (`exists-goal-as-value` is `true`; `begin-result-goal` is `goal-as-written`; `cond-empty-string-condition` is `false`; `cond-null-condition` is `false`; `cond-zero-condition` is `false`; `program-result-goal` is `goal-as-written`)
- An invented value is an unknown, written `["some", "?m", ["mother", "ben", "?m"]]`: the value `?m` stands for in a row `["mother", "ben", ?m]`. The form is ordinary Lion, and evaluating it gives the same unknown, so a program can write one, put it in a fact (`["fact", ["tall", ["some", "?m", ["mother", "ben", "?m"]]]]`), compare it, or look it up. Inside a rule, query, or `find`, `some` waits for the variables the rule binds, and every other variable of its goal is its own. With several variables in `exists`, each gets its own unknown, and its `some` mentions the others. (`exists-several-variables` is `unknown-per-variable`; `fact-with-some` is `adds-row-with-unknown`; `some-form-evaluation` is `same-unknown`; `some-form-several-variables` is `mentions-other-unknowns`; `some-goal-other-variables` is `own-variable`; `some-in-rule-bound-variable` is `waits`)
- `Facts may only contain JSON data, but ...` is now `Facts may only contain data, but ...`, since a fact can hold an unknown. The rest of the message is unchanged. The other messages about a value that cannot be a row or an answer, such as `The query produced an answer that is not data`, say "data" too. (`fact-not-data-message` is `says-data`, was `says-json-data`; `row-or-answer-not-data-messages` is `say-data`)
- A `fact` or `retract` can hold `exists`: `["fact", ["exists", ["?m"], ["mother", "ben", "?m"]]]` adds the row with ben's unknown mother in it, the very row the rule above would invent. `why` takes one too. (`fact-with-exists` is `adds-row-with-unknown`; `fact-with-exists-vs-invented-row` is `same-row`; `retract-with-exists` is `allowed`; `why-with-exists` is `allowed`)
- A fact states rows, so it adds the row whether or not the head holds already. (`fact-with-exists-head-already-holds` is `adds-row`)
- and an aggregate of a list in the head of a rule that invents, since a rule that invents cannot aggregate. (`grid-aggregate-list-in-existential-head` is `refused`)
- A key makes unknowns equal. When two rows of a keyed relation have the same key and differ only where one holds an unknown that a rule of the keyed relation, or of a relation in a recursive cycle with it, invented, the unknown takes the other row's value: a given value, or, when both are such unknowns, the one that sorts first. With `{"key": "child"}` on `mother`, "everyone has a mother" and "twins share a mother" give twins ben and cy the one unknown mother `["some", "?m", ["mother", "ben", "?m"]]`. Two different given values are still an error, with the key's message, and an unknown that a fact holds is given, so a key never changes it. An unknown never takes a value that describes it, so of two invented unknowns where one describes the other, the one that describes takes the other. (`keyed-rows-invented-unknown-vs-given` is `given-value`; `keyed-rows-two-given-values` is `error`; `keyed-rows-two-invented-unknowns` is `first-sorted`; `keyed-rows-unknown-describes-other` is `describing-one-takes-other`; `keyed-rows-unknown-held-by-fact` is `unchanged`)
- An unknown is data, as a string is: rows, facts, answers, finds, and aggregates hold it. It equals itself and nothing else, and two unknowns are the same when they are written the same way. It sorts after every record, and unknowns sort by how they are written. A function that needs a number or a string fails on one, as it does on any value of the wrong kind. Lion stays closed-world: `["not", ["=", "?m", "eve"]]` holds for ben's unknown mother. (`not-equal-unknown-given-value` is `holds`; `number-function-on-unknown` is `error`; `unknown-equals-itself` is `true`; `unknown-equals-other-value` is `false`; `unknown-held-as-data` is `in-rows-facts-answers-finds-aggregates`; `unknown-sort-among-unknowns` is `by-written-form`; `unknown-sort-position` is `after-records`; `unknowns-written-the-same` is `equal`)
- The research and reasoning skills quote the new fact message, and the research skill's engine is rebuilt with this core. (`reasoning-skill-fact-message-quote` is `says-data`; `research-engine-core` is `rebuilt`; `research-skill-fact-message-quote` is `says-data`)
- The check that evaluation finishes is weak acyclicity, one rule for computed and invented values. Values flow from the columns a rule's body reads to the columns of its head, and a rule may make a new value for a column, by computing it or inventing it, as long as that value never flows back, through the rules, into making another. `["rule", ["b", "?x", ["number/add", "?x", 10]], ["a", "?x"]]` with `["rule", ["a", "?x"], ["b", "?x", "?y"]]` used to be refused, since any computed value in a recursive rule's head was, and is now accepted. Every program accepted before is still accepted. A computed value that flows back is refused with the same message as before. An invented one is refused with `Rule [...] invents a value for "?m" in its head while recursing, which may never finish. Invent the value in a rule that does not recurse.` (`recursive-rule-computed-value-flowing-back` is `error`; `recursive-rule-computed-value-not-flowing-back` is `accepted`, was `error`; `recursive-rule-head-variable-source` is `facts-or-new-values-that-never-flow-back`, was `facts`; `recursive-rule-invented-value-flowing-back` is `error`)
- Snapshots write rules with `exists` heads as written, and unknowns in facts as their `some` forms, so the CLI's `--database` file keeps them. (`snapshot-existential-rule` is `kept`; `snapshot-fact-with-unknown` is `kept`; `snapshot-unknown-form` is `some-form`)
- a recursion bug the new properties found while writing (an unknown made equal to one describing it never finished) (`unknown-merged-with-describing-unknown` is `finishes`, was `never-finished`)
- `Unsafe rule head [...]: ?m never appears in a relation in the body.` goes on to say `To say the head holds for some value nobody has given, list it in "exists": ["exists", ["?m"], head].` (`unsafe-rule-head-message` is `suggests-exists`)
- `["value/unknown?", x]` is true for an unknown, so `["not", ["value/unknown?", "?m"]]` keeps only known answers. `value/object?` is false for one. (`value-object-unknown` is `false`; `value-unknown-on-unknown` is `true`)
- `why` explains a row by an answer that gives it as it is, when one does, so after a key makes unknowns equal every row still rests only on rows explained before it. A row that a rule which invents gives only because a key or an equality rule made its unknown equal to another value ends with a new kind of premise, `{"same": [unknown, value]}`. (`why-after-key-merge` is `well-founded`; `why-key-merged-row` is `same-premise`; `why-equality-merged-row` is `same-premise`; `why-explanation-answer-choice` is `gives-row-as-is`)
- Its body cannot ask a question, such as a goal under `not`, about the group it runs with. (`equality-rule-body-question-about-its-group` is `error`)
- Equality rules: a rule's head can be `["=", a, b]`, which says the two are one value whenever the body holds. While Lion derives the relations its body reads, an unknown a rule invented there takes the value on the other side, by the rule keys follow, so `["rule", ["=", "?m1", "?m2"], ["twin", "?a", "?b"], ["mother", "?a", "?m1"], ["mother", "?b", "?m2"]]` gives twins one mother. The rule holds as the invariant `["and", goal, ..., ["not", ["=", a, b]]]` too, so a rule that does not hold is not added and a change that leaves two different known values under it is refused, in an invariant's words. Lion follows each invented value through the columns of the rules, and the relations of a rule that invents an unknown an equality rule can meet are derived together with every relation the equality rule reads, so the unknown can pass through any number of derived relations first: with `["rule", ["listed", "?c", "?m"], ["mother", "?c", "?m"]]`, the rule `["rule", ["=", "?m", "?n"], ["listed", "?c", "?m"], ["birth", "?c", "?n"]]` makes ben's unknown mother the one his birth record names. A question about those relations, such as a goal under `not`, would go through recursion, and is refused when the rule is added, whatever the facts, with the message any such question gets: `Rule [...] asks about "private", which depends on "listed". A question, such as a goal under "not", cannot go through recursion.` A question about columns no invented value reaches is allowed. A head can join relation calls and `=` with `and`. (`equality-rule-change-leaving-two-known-values` is `refused`; `equality-rule-not-holding-when-added` is `not-added`; `equality-rule-question-columns-unreached` is `allowed`; `equality-rule-question-on-invented-path` is `refused`; `equality-rule-unknown-from-lower-group` is `merged`, was `reported-by-invariant`; `equality-rule-unknown-through-derived-copy` is `merged`, was `refused`; `rule-head-and-with-equals` is `allowed`)
- An unknown invented for a relation below that one cannot change any more, and the invariant reports it. (`equality-rule-unknown-from-lower-group` is `reported-by-invariant`)
- `exists` goes over relation calls only. (`exists-over-equals` is `error`)
- a new column, "equality rule", agrees with plain code in every cell; 3 exceptions, all documented, as before. (`grid-equality-rule-column` is `same-as-plain-code`)
- An equality rule that no invented value can reach, such as one whose body reads only facts, has nothing to make one, and the invariant keeps it (`equality-rule-reached-by-no-invented-value` is `invariant-only`)
- A query may now derive a whole relation where it used to derive a copy of it, when it knows nothing about it (`goal-directed-goal-without-known-argument` is `reads-full-relation`, was `copy`)
- Goal-directed queries are no longer hundreds of times slower than full evaluation on a large model asked many questions. A goal that knows none of its arguments now reads the relation itself, which the database derives once and keeps for every later query, instead of each query deriving a copy that holds every row anyway; a query that knows an argument of a relation the database already holds in full looks its rows up there; and a rule whose known argument sits inside a record pattern or a schema, such as `["claim", "?c", ["schema/open", {"topic": "?t"}]]`, runs as written and keeps the rows asked about, instead of scanning `claim` once for each value asked about. On the research model of Lion's own development, the 37 questions of its page took 36.6 seconds goal-directed and 0.12 seconds in full; they now take 0.11 seconds goal-directed. A host no longer needs `new LogicDatabase({ goalDirected: false })` for such a model. (`goal-directed-off-for-large-models` is `not-needed`, was `needed`)
- A relation is derived the first time a goal reads it with an answer to extend, in goal-directed and full evaluation alike, so a query never fails on a relation that no answer reaches. With `["rule", ["report", "?t"], ["audit", "?t"], ["broken", "?t"]]` and no `audit` rows, `["query", ["report", "?t"]]` gives `[]` even when deriving `broken` would fail; it used to derive `broken` before running the rule, and fail. (`goal-directed-vs-full-failure-on-underived-row` is `same`; `query-failing-relation-no-answer-reaches` is `empty-list`, was `error`; `relation-derivation-time` is `first-read-with-answer`, was `before-rule-runs`)
- Neither strategy fails on a relation that no answer reaches (`relation-no-answer-reaches` is `not-derived`, was `error`)
- Every value, sorted, duplicates kept (`aggregate-collect-order` is `sorted`)
- Called on anything else, it waits for the list its argument turns out to be; a `find` is the list of what it found. (`aggregate-on-non-list` is `waits`)
- `["string/slice", text, start, end]` and `["array/slice", list, start, end]` cut a part out of text or a list, as JavaScript's `slice` does: a negative position counts from the end, a position past either end stops there, and without `end` the part runs to the end. `["string/slice", "lionlang", 0, 4]` is `"lion"`, and the two parts of a cut at any position join back into the whole. Like every library function, each waits for a logic variable and refuses a call with another number of arguments. (`array-slice-negative-position` is `from-end`; `slice-logic-variable-argument` is `waits`; `slice-position-past-end` is `stops-at-end`; `slice-without-end` is `runs-to-end`; `slice-wrong-arity` is `error`; `string-slice-cut-then-join` is `same-text`; `string-slice-end` is `exclusive`; `string-slice-negative-position` is `from-end`)
- The record was backfilled from git. Every entry of the hand-written changelog is tied to the commits that made it, and lands, by ancestry alone, in the release it was written under. The releases of `@lionlang/core` 0.1.0 and 0.1.1, which had no changelog, have sections now, and 0.2.0 lists the `@lionlang/cli` package it introduced. The decisions behind Lion's design, from the first commit on, each quote the commit messages they rest on, and every `feat` and `fix` commit since the first is recorded. (`backfilled-changelog-entry-release` is `release-written-under`; `changelog-core-0-1-0-section` is `present`, was `absent`; `changelog-core-0-1-1-section` is `present`, was `absent`; `changelog-core-0-2-0-cli-package` is `listed`; `decisions-cite-commit-messages` is `quoted`; `feat-and-fix-commits-recorded` is `all`; `project-record-backfilled` is `from-git`)
- The project record. `history/` keeps Lion's changes, releases, and design decisions as a Lion model of the git history. Entries are plain JSON files; every commit, parent, and tag, and the commit that added each file, are facts; and rules derive the rest, such as the release that shipped each change, which is the oldest release whose commit reaches every commit that made it. `CHANGELOG.md` and the new `DECISIONS.md` are written from the record by Lion expressions, with `bun run history write`. `bun run history check` fails on a `feat` or `fix` commit that no entry records, a quote that is not in the commit message it cites, a breaking change that follows from no decision, a version that does not rise, a tag on the wrong commit, or a page that is not what the record writes, and the tests and CI run it. `bun run history ask` asks the record anything. (`change-shipped-in-release` is `oldest-release-reaching-every-commit`; `changelog-md-written-by` is `lion-expressions`; `decisions-md-written-by` is `lion-expressions`; `history-check-breaking-change-without-decision` is `fails`; `history-check-in-tests-and-ci` is `runs`; `history-check-page-out-of-date` is `fails`; `history-check-quote-not-in-cited-commit` is `fails`; `history-check-tag-on-wrong-commit` is `fails`; `history-check-unrecorded-feat-or-fix-commit` is `fails`; `history-check-version-not-rising` is `fails`; `project-record-entries` is `plain-json-files`; `project-record-git-facts` is `commits-parents-tags-added-files`)
- `CHANGELOG.md` and `DECISIONS.md` are computed by the Lion expressions in `history/outputs.json`, and the record's tests fail when either file is not what the record writes (`changelog-not-what-record-writes` is `tests-fail`)
- A commit that adds a feature or a fix without an entry fails the check from the next commit on, and in CI, which now fetches the whole history (`ci-git-history-depth` is `full`; `feat-commit-without-entry` is `check-fails`)
- `bun run history check` fails on a finding of the model that is not listed in `history/research/known.json` or accepted with a reason; the record's tests run it, so CI does. `bun run history ask` asks the model anything, such as `["query", ["reversed", "?topic", "?before", "?after"]]` for the decisions the project made one way and later another. A decision in `history/decisions/` can carry `"claims"` quoted from its own words, so the model checks what it settles against every rule and behavior. (`decision-claims-checked-by-research-model` is `against-every-rule-and-behavior`; `history-check-in-ci` is `runs-in-record-tests`; `history-check-unlisted-finding` is `fails`)
- A database keeps what it derived when facts change and follows the change through it, so a change costs what it reaches: a row that an answer using a changed row gave is taken out and derived again, through relation goals, goals under `not`, aggregates, and recursion. With one million facts, adding a fact and asking every group's total again takes 23 milliseconds, where it took 1.6 seconds, and a rule with `not` takes 8 milliseconds, where it took 1.1 seconds. Answers are the same as before; the order they are found in can differ with the changes a database has seen, so use `"order"` when it matters. (`derived-rows-after-fact-change` is `followed`, was `derived-again`)
- an unknown that the rules of the group it runs with invented takes the other value, a given one, or of two such unknowns the one that nests fewer unknowns, and of those the one that sorts first. (`equality-rule-invented-unknown-vs-given` is `given-value`)
- So the result does not depend on the order rules or facts were added in. (`existential-result-rule-order` is `independent`)
- So does a program, or a `begin`, whose value is a goal: it gives the goal as written. (`goal-as-program-result` is `as-written`)
- Relations that are aggregated, computed by an algorithm, or asked about, under `not`, in a `find`, or as a value, are derived in full, along with everything they depend on. (`goal-directed-asked-relation` is `computed-in-full`)
- A relation that rules invent rows of is derived in full, as an aggregated relation is. (`goal-directed-invented-relation-derivation` is `computed-in-full`)
- Which invariants are asked never changes whether a change is kept. (`invariant-incremental-vs-full` is `same-result`)
- Invariants take only the `"assert"` option, read as written. (`invariant-options-evaluated` is `not-evaluated`)
- Nor does a key change an unknown invented for a relation that the keyed relation only reads. (`keyed-rows-unknown-invented-for-read-relation` is `unchanged`)
- A record or list with a logic variable in it. (`logic-variable-nested-in-array` is `waits`)
- and so does a misspelled name inside a predicate, where any other failure means the value does not fit. (`misspelled-name-inside-predicate` is `error`)
- It reads what JSON writes, and also zeros before the digits and `"−"` as the minus sign. (`number-fromString-leading-zeros` is `read`; `number-fromString-unicode-minus` is `read`)
- A lookup on a research page can lead with an answer in words: `"answer"` is a `lambda` like its `query`, the page shows the sentence it gives for what the reader chose, and folds the rows under "Show the evidence". A lookup with more than twelve options is a box that finds them as the reader types, not a long list. `page-check.json` asks the answer with the example. (`page-check-lookup-answer` is `asked-with-example`; `research-lookup-answer-kind` is `lion-function`; `research-lookup-evidence-rows` is `folded`; `research-lookup-many-options` is `search-box`)
- A goal that binds through a pattern gives what the same goal gives when another goal has bound its variables first. (`pattern-goal-before-binding-goal` is `same-answers`)
- A checked model of Lion's development, in `history/research/`. Every statement each commit made, quoted from its message and diff, what the README, AGENTS.md, and CLAUDE.md say now, the claims of each recorded decision, and what Lion at HEAD does in each probed case are one Lion model, built with the lion-research skill, and the record is part of it. Rules over it find where the project disagrees with itself: rules in force that predict different behavior for one case, behavior that breaks a rule in force, removals and breaking changes in commits that record no decision, figures that do not chain, and docs that do not say what Lion does. (`project-record-in-research-model` is `included`; `research-model-built-with` is `lion-research-skill`; `research-model-finding-behavior-breaks-rule` is `reported`; `research-model-finding-breaking-change-without-decision` is `reported`; `research-model-finding-docs-disagree-with-lion` is `reported`; `research-model-finding-figures-not-chaining` is `reported`; `research-model-finding-removal-without-decision` is `reported`; `research-model-finding-rules-predict-differently` is `reported`; `research-model-sources` is `commits-docs-decisions-probes`)
- Options are read as written, like a relation's column list. (`query-options-evaluated` is `not-evaluated`)
- Relations, goals, and logic variables are ordinary values, so rules and queries use the same JSON syntax as the rest of the language and query results are plain Lion data. (`query-result-type` is `plain-data`)
- Checks list every `feat` or `fix` commit that no entry records, every quote that is not in the commit message it cites, every breaking change that follows from no decision, and every release whose versions do not rise or whose tag points elsewhere (`record-breaking-change-without-decision` is `listed`; `record-quote-not-in-commit-message` is `listed`; `record-release-versions-not-rising` is `listed`)
- The record runs on the workspace's own `@lionlang/core`, so a change to Lion that breaks the record's rules fails the tests (`record-core-version` is `workspace`)
- A file renamed with nothing else changed keeps the commit that added it (`record-file-renamed-unchanged` is `keeps-adding-commit`)
- git's renames by likeness are not followed (`record-rename-by-likeness` is `not-followed`)
- and on a listed finding the model no longer finds (`research-listed-finding-no-longer-found` is `fails-check`)
- a new one fails the record's tests until someone decides about it (`research-new-finding` is `fails-check`)
- The research skill's page shows how far it has got. While Lion opens the model, a line under the title says so, then "Working out the answers: 3 of 15" with a bar, and every view shows its questions at once, each with "Working this out from the model…" until it is worked out, the view the reader has open first. It used to stay empty until every view was done. (`research-page-open-view` is `worked-out-first`; `research-page-progress` is `shown`, was `empty-until-every-view-done`; `research-page-questions-before-answers` is `shown-at-once`)
- On a research page, "Query the model" is a link at the end of the last view instead of a tab, so the tabs hold only what the reader came for. (`research-page-query-the-model` is `link-after-last-view`, was `tab`)
- A commit nobody has read yet is listed but does not fail the check. (`research-unread-commit` is `listed-without-failing`)
- In the research model, what a rule predicts for a case is what its latest statement naming that case predicts, so a rule reworded to allow a case, as the editor's connector rule was, stops predicting the old behavior. (`reworded-rule-old-prediction` is `dropped`)
- `schema/allOf` reports the problems of every schema the value does not fit. (`schema-allOf-problems` is `every-failed-schema`)
- `schema/anyOf` reports one problem, at the value that fits none of its schemas. (`schema-anyOf-problems` is `one-problem`)
- `["schema/assert", "?doc", "Order"]` as a value in a rule fails the query that runs the rule when a value does not fit. (`schema-assert-in-rule-misfit` is `error`)
- A predicate that fails, or returns anything but `true`, does not fit. (`schema-predicate-error` is `no-fit`; `schema-predicate-returns-non-true` is `no-fit`)
- A record fits a record with the same keys, with values that fit. (`schema-record-same-keys` is `fit`)
- A shape cannot ask the database while it is declared, since a snapshot writes the shape and it has to mean the same when it is loaded. (`schema-shape-asking-database` is `refused`)
- A shape can name the schemas of its form, but cannot call them: `["Expr", 1]` inside the form fails, since `Expr` has no shape yet. (`schema-shape-calling-own-form-schema` is `error`)
- Evaluating the program into an empty database gives the same answers, so a snapshot is a save file that is also ordinary Lion you can read, edit, diff, and run. (`snapshot-reload-answers` is `same`)
- Nothing may compute with one of its own variables; that is an error. (`some-computing-with-own-variable` is `error`)
- They compare values, so a function in the record is a value there, and not a predicate. (`unify-record-pattern-function` is `compared-as-value`)
- `why` explains facts with every relation computed in full. (`why-relation-derivation` is `computed-in-full`)
- A payoff starts the count again, as patience does in early stopping (`direction-miss-count-after-payoff` is `reset`)
- it stays in the model with why (`exhausted-direction-in-model` is `kept-with-why`)
- The research page check's last entry says how to fix what it lists: `Questions the plan names that a choice set aside, or that have readings nobody chose between. This must be empty: reach each through meant, or ask the reader which sense they mean`. `build-explorer.mjs` reminds the agent to run it whenever the plan names questions as records, and the skill says the check must give `[]`. (`page-check-last-entry` is `says-how-to-fix`; `research-build-explorer-page-check-reminder` is `when-plan-names-questions`)
- a change is not kept until both have run on it (`reasoning-change-before-requirement-run` is `not-kept`)
- The skill tells the agent to fix or drop such a change and never to relax the requirement to let a score count. (`reasoning-change-failing-requirement` is `fixed-or-dropped`)
- The files as they are now have regressed when every run on them is worse than the best. (`reasoning-current-runs-all-worse-than-best` is `regressed`)
- an answer otherwise rules a direction out (`reasoning-direction-answered-otherwise` is `ruled-out`)
- A lion-reasoning score can list what it `requires`, such as `{"question": {"failing tests": "test.mjs"}, "value": 0}`: a version where that is unanswered or answered otherwise has no score, and `unmet` lists it, so a change that breaks the tests never becomes the best. A direction can list what it `needs`; it waits while that is unanswered or not yet decided by whoever `ask` names, and is `ruled_out` once it is answered otherwise, so the user's answer prunes the directions. (`reasoning-direction-need-answered-otherwise` is `ruled-out`; `reasoning-direction-need-unanswered` is `waits`; `reasoning-version-failing-requirement` is `no-score`)
- A direction or lead can also wait: on a question it `needs` that only the user may answer (reasoning), or on the reader's choice of a sense of a question it pursues (research) (`reasoning-direction-needing-user-answer` is `waits`; `research-lead-ambiguous-question` is `waits`)
- The lion-reasoning skill keeps the record of an experiment loop, in the manner of autoresearch. Notes declare `scores`, numbers to make better, such as `{"question": {"comparisons": "bench.mjs"}, "better": "lower"}`, and `directions`, the ideas to try; an observation that `tries` a direction is an experiment of it. What a version is sure to give is its worst run: the `best` is the best of those, and a version has `improved` a score when its worst run beats the best that any earlier version was sure to give, so `improved`, `best`, `score_in`, and `regressed` follow the evidence and not one lucky run; runs of a score that differ are its spread rather than a dispute. A direction pays off when its experiment improves a score, and is set aside after as many misses in a row as its `patience`, 3 unless it says. The standing question "Where should the next experiment go?" lists the live directions, those that paid off most first. (`reasoning-direction-payoff` is `experiment-improves-score`; `reasoning-next-experiment-question` is `live-directions-most-paid-off-first`; `reasoning-observation-trying-direction` is `experiment`; `reasoning-score-differing-runs` is `spread`; `reasoning-version-sure-to-give` is `worst-run`)
- On an earlier version, it can only keep an improvement or make it larger (`reasoning-improvement-after-better-earlier-run` is `kept`)
- The list of where to try next puts the live directions that paid off most first, then those tried least (`reasoning-next-direction-order` is `most-paid-off-first`)
- The skill asks for the same number of runs on each version (`reasoning-runs-per-version` is `same-number`)
- The best a score has been is the best of those across versions. (`reasoning-score-best` is `best-sure-to-give-across-versions`)
- With one run each this is beating the best so far. (`reasoning-score-one-run-each` is `beats-best-so-far`)
- Where one is unanswered, or answered otherwise in any run, the version has no score: no range, no best, no improvement. (`reasoning-score-requirement-unmet` is `no-score`)
- Runs of a score that differ are its spread, so `disputed` leaves scores out. (`reasoning-score-runs-differ` is `spread-not-dispute`)
- what the version is sure to give is its worst run (`reasoning-score-sure-to-give` is `worst-run`)
- `why` on an improvement ends in the runs it compared and a check such as `["number/lessThan", 62, 117]` (`reasoning-why-improvement` is `runs-and-check`)
- The lion-research skill saves its written answer as `report.md` in the research folder on every run, not only when the user asks for a file, and gives the user the same words. In the skill's eval, one of two runs before the change wrote no report and failed the five checks that read it; both runs after it wrote one. (`research-answer-and-report` is `same-words`; `research-report-md` is `every-run`, was `only-when-asked`)
- Disputes do not hold a lead open (`research-lead-disputed-answer` is `done`)
- a record covers every answered question that has its keys and values (`research-lead-pattern-coverage` is `matching-keys-and-values`)
- The lion-research skill records leads, the lines of inquiry a research run follows: `"leads": [{"id": "outside-warehouses", "statement": "…", "pursues": [{"warehouses": "tarnwell"}], "patience": 2}]`, and `"for": ["outside-warehouses"]` on each source read to follow one. A source pays off for a lead when it says something first-hand the lead covers; a lead is `done` when every question it pursues has an answer two publishers give first-hand, waits while the reader has not chosen a sense of one, and is set aside after as many sources in a row as its patience gave it nothing. The standing questions ask where the next search should go and how each lead ended, and the page's "How solid is it" shows the reader "What was looked for". (`research-lead-sense-not-chosen` is `waits`; `research-page-what-was-looked-for` is `shown`; `research-source-lead-payoff` is `first-hand-covered-statement`; `research-standing-questions-leads` is `next-search-and-lead-outcomes`)
- Senses the reader set aside are not covered (`research-lead-set-aside-sense` is `not-covered`)
- A question only one publisher can answer never finishes its lead (`research-lead-single-publisher-question` is `never-done`)
- The research recorder numbers the sources read for leads in the order their notes are recorded (`research-lead-source-order` is `recording-order`)
- A goal-directed query that knows an argument a rule's head computes by asking a question of its own, such as `["query", ["meant", {"revenue": "t"}, "?q"]]` over `["rule", ["base", "?q", ["array/reduce", ["find", "?key", ["reading", "?key"]], "?q", ["lambda", ["rest", "key"], ["object/remove", "rest", "key"]]]], ["answer", "?q", "?_"]]` and `["rule", ["meant", "?base", "?q"], ["base", "?q", "?base"]]`, gives the answers of full evaluation again, instead of failing with an internal error, `undefined is not an object (evaluating 'literal.parts')`. The rewrite took the `find`'s own `?key` for a variable the rule had to bind first. This is the `meant` relation of the lion-research skill. The rewrite now follows the asking rule wherever it asks what a value needs: a query whose argument is computed by a question with variables of its own, such as `["path", ["array/reduce", ["find", "?a", ["start", "?a"]], 0, ["lambda", ["sum", "a"], ["number/add", "sum", "a"]]], "?to"]`, now derives only what it reaches, as one that writes the value does. (`goal-directed-query-argument-computed-by-question` is `known`, was `unknown`)
- A commit counts as read when a claim was made by it, so a commit that records its change in `history/notes/` is not listed among the commits the model has nothing from. (`commit-read` is `claim-made-by-it`)
- deciding a question again differently is a reversal the model derives (`decision-reversal` is `derived`)
- `DECISIONS.md` lists every decided question, oldest first, with each answer it was given and the records that explain it, and for each thing a record asserts, whether it holds when Lion is run, is broken, is only stated, or was replaced by a later word. (`decisions-md-assertions` is `checked`)
- A probe can answer for a feature as well as a behavior: `{"feature": "math/+", "kind": "function", "program": ["value/function?", "math/+"]}` gives `false`, so the record that says `math/+` is gone holds. `["lion/special-form?", name]` tells a probe whether Lion has a special form of that name. `bun run history check` reports a feature's probe that gives neither `true` nor `false`, and a question two probes answer. (`feature-probe-without-true-or-false` is `reported`)
- `["lion/special-form?", name]` says whether Lion has a special form of that name (`probe-asks-special-form` is `told`)
- `repo/files` gives no paths for a path that names nothing (`probe-lists-missing-path` is `none`)
- `["repo/files", path]` gives the paths of the files under a folder of the repository (`probe-lists-repository-files` is `paths`)
- A path that leads out of the repository, a path that names no file, and a command the file does not declare each fail (`probe-path-outside-repository` is `error`; `probe-runs-undeclared-command` is `error`)
- `["repo/json", path]` gives a JSON file as a value (`probe-reads-json-file` is `value`)
- `["repo/read", path]` gives the text of a file of the repository (`probe-reads-repository-file` is `text`)
- runs a command that `history/research/commands.json` declares and gives its exit code and what it wrote (`probe-runs-declared-command` is `exit-and-output`)

### Fixed

- Goal-directed queries are no longer hundreds of times slower than full evaluation on a large model asked many questions. A goal that knows none of its arguments now reads the relation itself, which the database derives once and keeps for every later query, instead of each query deriving a copy that holds every row anyway; a query that knows an argument of a relation the database already holds in full looks its rows up there; and a rule whose known argument sits inside a record pattern or a schema, such as `["claim", "?c", ["schema/open", {"topic": "?t"}]]`, runs as written and keeps the rows asked about, instead of scanning `claim` once for each value asked about. On the research model of Lion's own development, the 37 questions of its page took 36.6 seconds goal-directed and 0.12 seconds in full; they now take 0.11 seconds goal-directed. A host no longer needs `new LogicDatabase({ goalDirected: false })` for such a model. (`goal-directed-goal-knowing-no-arguments` is `reads-shared-relation`, was `derives-full-copy`; `goal-directed-known-argument-in-pattern` is `runs-as-written`, was `scans-per-value`; `goal-directed-known-argument-relation-held-in-full` is `looked-up-in-held-rows`; `goal-directed-large-model-many-questions-speed` is `like-full-evaluation`, was `hundreds-of-times-slower`)
- A research page sends Lion one question at a time, so a question's time limit counts its own run and not its wait behind the others: on Lion's own research model two of the page's questions used to stop at the limit. `build-explorer.mjs` indexes each source's text once, not once per quote: building that page took 73 seconds and takes one. (`research-build-explorer-source-index` is `once-per-source`, was `once-per-quote`; `research-page-question-time-limit` is `own-run`, was `includes-wait`; `research-page-questions-sent` is `one-at-a-time`)
- The research skill's page reads a `published` date written to the minute or second, such as `20261114144313`, as its day, and its SKILL.md says to give the time when one publisher speaks several times a day, so its latest word is the one it said last. (`research-page-published-to-minute-or-second` is `read-as-day`)
- A goal-directed query that knows an argument a rule's head computes by asking a question of its own, such as `["query", ["meant", {"revenue": "t"}, "?q"]]` over `["rule", ["base", "?q", ["array/reduce", ["find", "?key", ["reading", "?key"]], "?q", ["lambda", ["rest", "key"], ["object/remove", "rest", "key"]]]], ["answer", "?q", "?_"]]` and `["rule", ["meant", "?base", "?q"], ["base", "?q", "?base"]]`, gives the answers of full evaluation again, instead of failing with an internal error, `undefined is not an object (evaluating 'literal.parts')`. The rewrite took the `find`'s own `?key` for a variable the rule had to bind first. This is the `meant` relation of the lion-research skill. The rewrite now follows the asking rule wherever it asks what a value needs: a query whose argument is computed by a question with variables of its own, such as `["path", ["array/reduce", ["find", "?a", ["start", "?a"]], 0, ["lambda", ["sum", "a"], ["number/add", "sum", "a"]]], "?to"]`, now derives only what it reaches, as one that writes the value does. (`goal-directed-query-knows-value-head-asks-for` is `answered`, was `error`)
- A probe that sees a feature gone is no longer taken for the commit that removed it. Once the note that records a removal had a commit of its own, `bun run history check` reported the probe's observation, such as `run-feature-decision-supersedes-field`, as a removal that records no decision. A removal with no decision is now found only among what the repository's own sources say. (`removal-finding-source` is `repository-sources-only`, was `any-source`)

### Documentation

- A how-to guide, "Say that something exists", and reference entries for `exists`, `some`, and `value/unknown?` on [lionlang.dev](https://lionlang.dev/docs.html). The guarantees state the new check that evaluation finishes, and "How Lion answers logic questions" explains how rules that invent fit Datalog. (`docs-existential-rules-in-datalog-explanation` is `explained`; `docs-guarantees-termination-check` is `weak-acyclicity`; `docs-reference-exists` is `documented`; `docs-reference-some` is `documented`; `docs-reference-value-unknown` is `documented`; `docs-guide-say-that-something-exists` added)
- [lionlang.dev/changelog.html](https://lionlang.dev/changelog.html) shows the changelog as a timeline: every release on a line through time, newest first, with a pause of a month or more drawn as one, what each release shipped by kind, and the decisions it put into effect, each opening to its context, alternatives, and commits. Every change links to the decisions it follows and the commits that made it. A reader can filter by kind and search changes and decisions, and without JavaScript the page shows everything. The project record writes the page with Lion, as it writes `CHANGELOG.md` and `DECISIONS.md`, turning the record's Markdown into HTML itself, and the site's navigation links to it. (`changelog-change-links` is `decisions-and-commits`; `changelog-filter-by-kind` is `available`; `changelog-page-markdown-to-html` is `in-lion`; `changelog-page-written-by` is `lion-project-record`; `changelog-pause-of-a-month` is `drawn`; `changelog-release-changes` is `by-kind`; `changelog-release-decisions` is `open-to-context-alternatives-and-commits`; `changelog-release-order` is `newest-first`; `changelog-search` is `changes-and-decisions`; `changelog-without-javascript` is `everything-shown`; `site-navigation-changelog-link` is `present`; `changelog-timeline` added)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (`readme-agent-program-link` is `in-repository`, was `local-folder`; `readme-editor-command` is `turbo-dev-filter-lionlang-repl`; `readme-statements-research-model-found-untrue` is `corrected`)
- The project record. `history/` keeps Lion's changes, releases, and design decisions as a Lion model of the git history. Entries are plain JSON files; every commit, parent, and tag, and the commit that added each file, are facts; and rules derive the rest, such as the release that shipped each change, which is the oldest release whose commit reaches every commit that made it. `CHANGELOG.md` and the new `DECISIONS.md` are written from the record by Lion expressions, with `bun run history write`. `bun run history check` fails on a `feat` or `fix` commit that no entry records, a quote that is not in the commit message it cites, a breaking change that follows from no decision, a version that does not rise, a tag on the wrong commit, or a page that is not what the record writes, and the tests and CI run it. `bun run history ask` asks the record anything. (`decisions-md` added)
- `bun run history research` builds the model and the page `docs/research.html` (`research-page` added)
- The changelog at [lionlang.dev/changelog.html](https://lionlang.dev/changelog.html) lists each change and decision once, under the release that first shipped it, in the latest words said about it, with every commit and note that says it as a source. Its sections are Breaking, Added, Removed, Changed, Fixed, Documentation, Decided, Rules, and Figures, a filter shows one or more of them, and the findings that wait for a decision are listed above the timeline. (`changelog-item` is `once-with-sources`)
- The research page and the commands `bun run history research`, `query`, `sources`, and `probe` are gone: the changelog shows what the page showed, and `write`, `check`, and `ask` do what the commands did. (`research-page` removed)

### Decided

- `exists` in a rule head says the head holds for values nobody has given, and the rule invents them: `["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]]` gives every person a mother. A rule invents only for an answer whose head does not hold already, so with `["mother", "ada", "eve"]` it invents nothing for ada. Rules that invent wait until every rule that invents nothing has finished; then every rule that invents, and whose head does not hold, invents, all at once; the other rules run on what was invented; and so on until nothing more is invented. So the result does not depend on the order rules or facts were added in. A rule that invents cannot aggregate: `... both aggregates and lists variables in "exists". A rule that invents values cannot aggregate.` (`chase-strategy`: `restricted-datalog-first-parallel`)
- The check that evaluation finishes is weak acyclicity, one rule for computed and invented values. Values flow from the columns a rule's body reads to the columns of its head, and a rule may make a new value for a column, by computing it or inventing it, as long as that value never flows back, through the rules, into making another. `["rule", ["b", "?x", ["number/add", "?x", 10]], ["a", "?x"]]` with `["rule", ["a", "?x"], ["b", "?x", "?y"]]` used to be refused, since any computed value in a recursive rule's head was, and is now accepted. Every program accepted before is still accepted. A computed value that flows back is refused with the same message as before. An invented one is refused with `Rule [...] invents a value for "?m" in its head while recursing, which may never finish. Invent the value in a rule that does not recurse.` (`termination-check`: `weak-acyclicity` over `no-computed-values-in-recursion`, was `no-computed-values-in-recursion`)
- the check now follows only rules that recurse, and isForm no longer allocates a list per call, which brought it back to main's time. (`termination-check-scope`: `recursive-rules-only` over `every-rule`)
- A first version recomputed the dependency graph for every rule form, which made "300 rules added one form at a time" 0.86x; it now does so only when the program has an equality rule, and is at 1.01x. (`dependency-graph-recompute`: `only-with-equality-rule` over `every-rule-form`)
- Keys were the only equality Lion had; this gives the general form, built from what Lion already has rather than beside it: (`equality-generating-dependencies`: `equality-rule-head` over `keys-only`)
- It runs with a relation its body reads that rules derive, one no other of them depends on, preferring one whose rules invent, so everything else it reads is complete first; its body cannot ask a question about that group. (`equality-rule-placement`: `prefer-inventing-group`)
- `equalityHome` loses its "prefer a group that invents" rule: an equality rule runs with the group that invents what it can meet, and with none it only holds as its invariant. (`equality-rule-placement`: `group-that-invents-what-it-meets` over `prefer-inventing-group`, was `prefer-inventing-group`)
- any other goal reads the relation itself, which the database derives once and keeps for every later query (`goal-directed-sharing`: `share-full-relations` over `full-evaluation-workaround`, `growing-model`, `copy-for-lookup-arguments-only`)
- A copy's guard leads only when a relation goal of the rule can look rows up by what it binds (`magic-guard-placement`: `lead-when-lookup` over `always-lead`)
- so nobody writes down which release a change is in (`change-release-placement`: `ancestry` over `written-release`)
- `history/research/` holds a model of Lion's development built with the lion-research skill. (`development-model`: `separate-research-model` over `review-by-hand`)
- The project record. `history/` keeps Lion's changes, releases, and design decisions as a Lion model of the git history. Entries are plain JSON files; every commit, parent, and tag, and the commit that added each file, are facts; and rules derive the rest, such as the release that shipped each change, which is the oldest release whose commit reaches every commit that made it. `CHANGELOG.md` and the new `DECISIONS.md` are written from the record by Lion expressions, with `bun run history write`. `bun run history check` fails on a `feat` or `fix` commit that no entry records, a quote that is not in the commit message it cites, a breaking change that follows from no decision, a version that does not rise, a tag on the wrong commit, or a page that is not what the record writes, and the tests and CI run it. `bun run history ask` asks the record anything. (`project-record-form`: `lion-model-of-git-history`)
- Keep the changelog and the decisions as a Lion model of the git history (`project-record-format`: `lion-model-of-git` over `markdown-records`, `changesets`, `saved-database`)
- The model is rebuilt from git, the notes, the decisions, and Lion itself, so only the notes, the probes, the lists of findings, and the page are kept in git. (`research-model-storage`: `rebuilt-from-sources` over `model-in-git`)
- A list of known findings, like the interop grid's, keeps them visible while it waits for a decision, and fails only on what is new. (`research-open-findings`: `known-findings-list` over `fail-on-every-finding`)
- A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff (`direction-stopping`: `patience-since-last-payoff` over `every-miss`, `fixed-budget`)
- it is advice, and the agent says why when it goes against it (`next-experiment-choice`: `agent-decides` over `model-chooses`)
- A research lead is done when every question it pursues has an answer two publishers give first-hand (`research-lead-done`: `corroborated` over `undisputed`, `any-answer`)
- one rule each for lower and higher, where negating lower-is-better scores would have saved three rules and shown `-62 > -117` (`score-direction`: `rule-per-direction` over `negate-lower-is-better`)
- A version improves a score when its worst run beats the best that the versions which appeared before it were sure to give (`score-improvement`: `worst-run-beats-best-sure` over `every-run-beats-every-run`, `mean-of-runs`, `declared-margin`, `one-run-against-one-run`)
- A score can list `requires`: questions and the answers a version must have, such as no failing tests. (`score-requirements`: `requires-list` over `requirement-as-belief`, `agent-discards-broken-versions`)
- Every record of Lion's development is a claim, in `history/notes/` (`development-model`: `one-record-of-claims` over `separate-research-model`, was `separate-research-model`)
- The website's changelog timeline is the one page that shows all of it (`development-page`: `changelog-timeline` over `research-explorer`)
- A feature's probe that gives neither has answered nothing, and the build reports it (`failed-feature-probe`: `reported` over `answers-false`)
- a feature's probe gives true when the feature is there and false when it is not (`probe-questions`: `behaviors-and-features` over `behaviors-only`)
- The host that runs the probes gives each probe's program functions beside the standard library (`probe-reach`: `lion-and-repository` over `lion-only`, `any-shell-command`, `library-functions`)

### Rules

- An unknown is data, as a string is: rows, facts, answers, finds, and aggregates hold it. It equals itself and nothing else, and two unknowns are the same when they are written the same way. It sorts after every record, and unknowns sort by how they are written. A function that needs a number or a string fails on one, as it does on any value of the wrong kind. Lion stays closed-world: `["not", ["=", "?m", "eve"]]` holds for ben's unknown mother. (rule `closed-world`; rule `unknowns-are-data`)
- `exists` in a rule head says the head holds for values nobody has given, and the rule invents them: `["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]]` gives every person a mother. A rule invents only for an answer whose head does not hold already, so with `["mother", "ada", "eve"]` it invents nothing for ada. Rules that invent wait until every rule that invents nothing has finished; then every rule that invents, and whose head does not hold, invents, all at once; the other rules run on what was invented; and so on until nothing more is invented. So the result does not depend on the order rules or facts were added in. A rule that invents cannot aggregate: `... both aggregates and lists variables in "exists". A rule that invents values cannot aggregate.` (rule `datalog-first-parallel-chase`; rule `restricted-chase`)
- A key makes unknowns equal. When two rows of a keyed relation have the same key and differ only where one holds an unknown that a rule of the keyed relation, or of a relation in a recursive cycle with it, invented, the unknown takes the other row's value: a given value, or, when both are such unknowns, the one that sorts first. With `{"key": "child"}` on `mother`, "everyone has a mother" and "twins share a mother" give twins ben and cy the one unknown mother `["some", "?m", ["mother", "ben", "?m"]]`. Two different given values are still an error, with the key's message, and an unknown that a fact holds is given, so a key never changes it. An unknown never takes a value that describes it, so of two invented unknowns where one describes the other, the one that describes takes the other. (rule `keys-make-unknowns-equal`)
- Negative constraints are invariants, as before. (rule `negative-constraints-are-invariants`)
- The check that evaluation finishes is weak acyclicity, one rule for computed and invented values. Values flow from the columns a rule's body reads to the columns of its head, and a rule may make a new value for a column, by computing it or inventing it, as long as that value never flows back, through the rules, into making another. `["rule", ["b", "?x", ["number/add", "?x", 10]], ["a", "?x"]]` with `["rule", ["a", "?x"], ["b", "?x", "?y"]]` used to be refused, since any computed value in a recursive rule's head was, and is now accepted. Every program accepted before is still accepted. A computed value that flows back is refused with the same message as before. An invented one is refused with `Rule [...] invents a value for "?m" in its head while recursing, which may never finish. Invent the value in a rule that does not recurse.` (rule `recursion-cannot-compute-values` withdrawn; rule `weak-acyclicity`)
- Equality rules: a rule's head can be `["=", a, b]`, which says the two are one value whenever the body holds. While Lion derives the relations its body reads, an unknown a rule invented there takes the value on the other side, by the rule keys follow, so `["rule", ["=", "?m1", "?m2"], ["twin", "?a", "?b"], ["mother", "?a", "?m1"], ["mother", "?b", "?m2"]]` gives twins one mother. The rule holds as the invariant `["and", goal, ..., ["not", ["=", a, b]]]` too, so a rule that does not hold is not added and a change that leaves two different known values under it is refused, in an invariant's words. Lion follows each invented value through the columns of the rules, and the relations of a rule that invents an unknown an equality rule can meet are derived together with every relation the equality rule reads, so the unknown can pass through any number of derived relations first: with `["rule", ["listed", "?c", "?m"], ["mother", "?c", "?m"]]`, the rule `["rule", ["=", "?m", "?n"], ["listed", "?c", "?m"], ["birth", "?c", "?n"]]` makes ben's unknown mother the one his birth record names. A question about those relations, such as a goal under `not`, would go through recursion, and is refused when the rule is added, whatever the facts, with the message any such question gets: `Rule [...] asks about "private", which depends on "listed". A question, such as a goal under "not", cannot go through recursion.` A question about columns no invented value reaches is allowed. A head can join relation calls and `=` with `and`. (rule `equality-merges-like-keys`; rule `equality-rule-is-invariant`)
- Goal-directed queries are no longer hundreds of times slower than full evaluation on a large model asked many questions. A goal that knows none of its arguments now reads the relation itself, which the database derives once and keeps for every later query, instead of each query deriving a copy that holds every row anyway; a query that knows an argument of a relation the database already holds in full looks its rows up there; and a rule whose known argument sits inside a record pattern or a schema, such as `["claim", "?c", ["schema/open", {"topic": "?t"}]]`, runs as written and keeps the rows asked about, instead of scanning `claim` once for each value asked about. On the research model of Lion's own development, the 37 questions of its page took 36.6 seconds goal-directed and 0.12 seconds in full; they now take 0.11 seconds goal-directed. A host no longer needs `new LogicDatabase({ goalDirected: false })` for such a model. (rule `goal-directed-shares-full-relations`)
- A relation is derived the first time a goal reads it with an answer to extend, in goal-directed and full evaluation alike, so a query never fails on a relation that no answer reaches. With `["rule", ["report", "?t"], ["audit", "?t"], ["broken", "?t"]]` and no `audit` rows, `["query", ["report", "?t"]]` gives `[]` even when deriving `broken` would fail; it used to derive `broken` before running the rule, and fail. (rule `relations-derived-when-read`)
- `CHANGELOG.md` is no longer edited by hand (rule `changelog-written-by-record`)
- it shipped in the first release whose commit has all of those commits behind it (rule `changes-ship-by-ancestry`)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (rule `cond-truthiness`)
- every finding is either listed in `known.json`, waiting for a decision, or accepted with a reason in `accepted.json` (rule `findings-wait-for-decision`)
- **Go on working while `bun run mutate` runs.** (rule `no-edits-during-mutate` withdrawn)
- The research skill's page reads a `published` date written to the minute or second, such as `20261114144313`, as its day, and its SKILL.md says to give the time when one publisher speaks several times a day, so its latest word is the one it said last. (rule `research-published-time-when-several-a-day`)
- In the research model, what a rule predicts for a case is what its latest statement naming that case predicts, so a rule reworded to allow a case, as the editor's connector rule was, stops predicting the old behavior. (rule `rule-predicts-by-latest-statement`)
- The lion-research skill records leads, the lines of inquiry a research run follows: `"leads": [{"id": "outside-warehouses", "statement": "…", "pursues": [{"warehouses": "tarnwell"}], "patience": 2}]`, and `"for": ["outside-warehouses"]` on each source read to follow one. A source pays off for a lead when it says something first-hand the lead covers; a lead is `done` when every question it pursues has an answer two publishers give first-hand, waits while the reader has not chosen a sense of one, and is set aside after as many sources in a row as its patience gave it nothing. The standing questions ask where the next search should go and how each lead ended, and the page's "How solid is it" shows the reader "What was looked for". (rule `lead-done-when-confirmed`; rule `patience-since-last-payoff`)
- The research page check's last entry says how to fix what it lists: `Questions the plan names that a choice set aside, or that have readings nobody chose between. This must be empty: reach each through meant, or ask the reader which sense they mean`. `build-explorer.mjs` reminds the agent to run it whenever the plan names questions as records, and the skill says the check must give `[]`. (rule `research-page-check-empty`)
- The lion-reasoning skill keeps the record of an experiment loop, in the manner of autoresearch. Notes declare `scores`, numbers to make better, such as `{"question": {"comparisons": "bench.mjs"}, "better": "lower"}`, and `directions`, the ideas to try; an observation that `tries` a direction is an experiment of it. What a version is sure to give is its worst run: the `best` is the best of those, and a version has `improved` a score when its worst run beats the best that any earlier version was sure to give, so `improved`, `best`, `score_in`, and `regressed` follow the evidence and not one lucky run; runs of a score that differ are its spread rather than a dispute. A direction pays off when its experiment improves a score, and is set aside after as many misses in a row as its `patience`, 3 unless it says. The standing question "Where should the next experiment go?" lists the live directions, those that paid off most first. (rule `score-improves-past-noise`)
- A lion-reasoning score can list what it `requires`, such as `{"question": {"failing tests": "test.mjs"}, "value": 0}`: a version where that is unanswered or answered otherwise has no score, and `unmet` lists it, so a change that breaks the tests never becomes the best. A direction can list what it `needs`; it waits while that is unanswered or not yet decided by whoever `ask` names, and is `ruled_out` once it is answered otherwise, so the user's answer prunes the directions. (rule `score-requirements`)
- What a decision record asserts is checked against Lion at HEAD where a probe runs the case, and otherwise against what the repository says now (rule `decision-assertions-checked`)
- a question with an answer, shown once, under the release that first shipped a claim giving it, in the latest claim's words, with every claim that gives it as a source (rule `items-shown-once`)
- A decision about how the project is set up is checked the way a decision about Lion's behavior is (rule `probes-observe-repository`)

## 2026-11-13 — @lionlang/core 0.10.0, @lionlang/cli 0.9.0

Figures that can be checked: numbers read from the text they came from, records changed by making new ones, and explanations that show their arithmetic. The research skill builds on them to check every figure against its source, so it needs this release.

### Added

- The docs build fails when a special form or library function appears in no live example (`docs-coverage-check` added)
- `LION_CLI` names another command, such as `bun ~/lion/packages/cli/dist/bin.mjs`, for a run that needs a CLI not yet released. (`LION_CLI` added)
- Core 0.10.0 adds `number/fromString` and `string/numbers` for this. (`number/fromString` added; `string/numbers` added)
- `["object/set", record, key, value]` and `["object/remove", record, key]` give a new record with the key set or gone, as `hash-set` and `hash-remove` do in Racket. (`object/remove` added; `object/set` added)
- notes list under `ask` the questions only the user, or the source `of` names, may settle (`reasoning-notes-ask` added)
- in `presumed` every answer from anyone else (`reasoning-presumed` added)
- the core lists in `undecided` those not yet answered (`reasoning-undecided` added)
- The core lists in `ambiguous` the questions sources answer in more than one sense (`research-ambiguous` added)
- records the answer in their words as `decided` (`research-decided` added)
- A frozen-corpus eval, `verifies-company-figures`, with known answers checked stage by stage by `grade.mjs`, and a reference run that a property replays. (`research-grade-mjs` added)
- The core program checks that every number in a claim is written in its quote (`unquoted`), takes a publisher's later word over its earlier one (`restated`, `withdrawn`, and `backing`, `disputed`, and `secondhand` without what was withdrawn), lists the questions sources answer in more than one sense of a word the frame declares as a reading (`ambiguous`), records the reader's choice (`decided`), and gives the questions the reader means (`meant`, `set_aside`). A claim can say where in its source it stands (`located`). (`research-located` added; `research-restated` added; `research-set-aside` added; `research-withdrawn` added)
- rules that reach a question through `meant` follow it (`research-meant` added)
- the frame declares as a `reading` each key of a question that picks one sense of a word (`research-reading` added)
- `unquoted` lists every number at the top of a claim's `says` that its quote does not write (`research-unquoted` added)
- A frozen-corpus eval, `verifies-company-figures`, grades a run by stage (`verifies-company-figures` added)

### Changed

- The research skill's `replay.mjs` and its eval's `grade.mjs` read `LION_CLI` as the reasoning skill's scripts do. (`research-grade-lion-command` is `lion-cli-env`; `research-replay-lion-command` is `lion-cli-env`)
- so the research skill asks for the newest once before anything else (`research-skill-cli-version-first` is `asks-newest`)
- A skill can use a library function only once a release has it (`skill-library-function-before-release` is `unavailable`)
- The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun (`skill-script-lion-command` is `published-cli`)
- The research skill needs `@lionlang/cli` 0.9.0, the release that bundles core 0.10.0. (`cli-0-9-0-bundled-core` is `core-0-10-0`; `research-skill-core-requirement` is `core-0-10-0`)
- `["number/fromString", text]` reads text as a number, as `string->number` does in Scheme, and is `null` when the text is not one number. With a second argument, the whole part may be in groups of three digits with that string between them, so it reads back what `number/toString` writes with the same separator: `["number/fromString", "1,234,567.5", ","]` is `1234567.5`. (`number-fromString-group-separator` is `grouped`; `number-fromString-not-a-number` is `null`; `number-fromString-number-text` is `number`; `number-fromString-reads-toString-grouped` is `round-trip`)
- Adding zero turns -0 into 0, as JSON writes both. (`number-fromString-minus-zero` is `zero`)
- and `"12,34"` is `null`. (`number-fromString-misgrouped` is `null`)
- A number too large for JSON, such as `"1e999"`, is `null`. (`number-fromString-too-large` is `null`)
- The record they are given is unchanged, removing a key it does not hold gives the same record, and a key is any string a record can hold, so `"__proto__"` is refused. (`object-remove-missing-key` is `same-record`; `object-set-input-record` is `unchanged`; `object-set-proto-key` is `error`)
- `["object/set", record, key, value]` and `["object/remove", record, key]` give a new record with the key set or gone, as `hash-set` and `hash-remove` do in Racket. (`object-remove-new-record` is `new-record`; `object-set-new-record` is `new-record`)
- `page-check.json` also lists questions the plan names that a choice set aside or that have senses nobody chose between. It used to keep only one entry of two blocks with one title; it now keeps both. (`page-check-questions-set-aside-or-undecided` is `listed`)
- in `presumed` every answer from anyone else, such as the agent, a file, or a doc (`reasoning-asked-question-answered-by-other` is `presumed`)
- the core lists in `undecided` those not yet answered (`reasoning-asked-question-unanswered` is `undecided`)
- the reasoning skill's standing checks ask both `undecided` and `presumed` (`reasoning-standing-checks-ambiguity` is `ask-undecided-and-presumed`)
- The user's decision holds in every version, since it is about what they want and not about the files. (`reasoning-user-decision-after-file-change` is `not-stale`)
- If the agent cannot ask, it says that the answer depends on the choice and gives each sense. (`research-ambiguity-agent-cannot-ask` is `gives-each-sense`)
- Until the reader chooses, research rules use every sense (`research-ambiguous-question-before-choice` is `every-sense`)
- the agent asks the reader which they mean (`research-ambiguous-reading` is `asked`)
- The core program checks that every number in a claim is written in its quote (`unquoted`), takes a publisher's later word over its earlier one (`restated`, `withdrawn`, and `backing`, `disputed`, and `secondhand` without what was withdrawn), lists the questions sources answer in more than one sense of a word the frame declares as a reading (`ambiguous`), records the reader's choice (`decided`), and gives the questions the reader means (`meant`, `set_aside`). A claim can say where in its source it stands (`located`). (`research-backing-disputed-secondhand-withdrawn` is `left-out`)
- `unquoted` lists every number at the top of a claim's `says` that its quote does not write (`research-claim-number-not-in-quote` is `listed`)
- the page shows a computed figure's evidence "Worked out as" its arithmetic (`research-computed-figure-evidence` is `worked-out-as`)
- A frozen-corpus eval, `verifies-company-figures`, with known answers checked stage by stage by `grade.mjs`, and a reference run that a property replays. (`research-eval-reference-run` is `replayed-by-property`)
- a number taken from where the quote stands, such as a year in a heading, goes in a field the frame declares as `context` (`research-number-in-context-field` is `not-listed`)
- The research page shows a computed figure's evidence "Worked out as" its arithmetic (`research-page-computed-figure` is `worked-out-as-arithmetic`)
- The page carries the saved text of each source a claim quotes, and each statement opens in its place there, with the quote marked. A computed figure's evidence shows "Worked out as" its arithmetic. How solid is it gains what needs the reader's decision, figures their publisher changed, figures not written in their quote, and what the reader chose. (`research-page-computed-figure-evidence` is `worked-out-as-arithmetic`; `research-page-how-solid-needs-decision` is `shown`; `research-page-how-solid-reader-choices` is `shown`; `research-page-how-solid-restated-figures` is `shown`; `research-page-how-solid-unquoted-figures` is `shown`; `research-page-source-text` is `carried`; `research-page-statement-in-source` is `opens-in-place-with-quote-marked`)
- The research page leads its trust view with what needs the reader's decision. (`research-page-trust-view-first` is `reader-decisions`)
- A rounded figure, such as "near $0.41 billion", is a question of its own and never disputes the exact one. (`research-rounded-figure` is `own-question`)
- Words for amounts, such as "million", are not read (`string-numbers-amount-words` is `not-read`)
- `["string/numbers", text]` is every number written in the text, in order, each read as `number/fromString` reads it, with the same optional separator. A minus sign counts only where no letter, digit, or point stands before it, so `"fiscal 2023-24"` holds 2023 and 24. (`string-numbers-each-number` is `read-as-number-fromString`; `string-numbers-hyphen-after-digit` is `not-minus`; `string-numbers-result` is `every-number-in-order`)
- Each check, evaluated as it stands, is `true`, so anyone can work the arithmetic again. (`why-check-evaluated` is `true`)
- with the answer's values in place of its variables (`why-check-variables` is `answer-values`)
- So `["=", "?ratio", ["number/divide", "?a", "?b"]]` shows as `{"check": ["=", 0.25, ["number/divide", 1, 4]]}`. (`why-equals-goal` is `shown`)
- `why` shows every goal of a rule's body as it held, `=` and `in` among them (`why-in-goal` is `shown`)
- a `not` as `absent` (`why-not-goal` is `absent`)
- Notes can list questions only the user may settle, under `ask`. The core lists the ones the user has not answered (`undecided`) and every answer to them from anyone else (`presumed`), and the standing checks ask both. A decision is the user's word in any version, so it does not go out of date when files change. (`reasoning-standing-checks-undecided-presumed` is `asked`)
- withdrawn in the research skill's Acme example, and undecided and presumed in the reasoning skill. (`skill-new-relations-shown` is `with-run-output`)

### Fixed

- `page-check.json` also lists questions the plan names that a choice set aside or that have senses nobody chose between. It used to keep only one entry of two blocks with one title; it now keeps both. (`page-check-blocks-same-title` is `both-kept`, was `one-kept`)

### Documentation

- A missing example fails the build instead of waiting for someone to notice (`docs-build-function-without-example` is `fails`)
- The build checks only special forms and library functions; a skill's examples rest on the rule alone. (`docs-build-skill-example-check` is `none`)
- The eight functions it found have examples in their modules' reference (`docs-functions-without-example` is `none`, was `eight`)
- and four older ones (func/callback, object/get-method-path, object/new, value/symbol?). (`docs-example-object-new` is `error-example`)
- Every special form and library function is used in a live example on [lionlang.dev](https://lionlang.dev/docs.html), and the docs build fails when one is not. The new functions are in their modules' examples, `func/callback`, `object/get-method-path`, `object/new`, and `value/symbol?` now have examples too, and "Explain a result" shows how a computed figure was worked out. (`docs-explain-result-computed-figure` is `worked-out-shown`)

### Decided

- The docs build fails when a special form or library function appears in no live example (`docs-example-coverage`: `build-checked` over `by-hand`)
- The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun, and never a copy of Lion in the project, so changing Lion itself never changes the checker. (`skill-lion-runtime`: `published-cli` over `project-copy`)
- the agent asks the reader which they mean and records the answer in their words as `decided` (`reasoning-ambiguous-question`: `ask-user` over `pick-one`)
- A figure is recorded as the source writes it, in a shape whose key names that unit (`research-figure-recording`: `as-written` over `converted-to-frame-unit`)
- One rule replaces the case that left `=` and `in` out. (`why-premises`: `every-goal` over `relation-goals-and-filters`)

### Rules

- A change also corrects every documented result it makes untrue. (rule `correct-untrue-docs`)
- Every feature is used in a docs example with output that was run, and the docs build fails when a special form or library function is in no example (rule `every-feature-in-docs`)
- a skill's new relation, note field, or script in its `SKILL.md` or `references/` (rule `skill-features-in-docs`)
- The agent copies a figure as its source writes it and the model computes the rest, so every number in a claim must be written in its quote (rule `engine-computes-model-interprets`)
- A publisher's latest word counts. (rule `research-later-word-replaces-earlier`)
- A question only the user may settle is asked, not answered by the agent, and an answer from anyone else is listed as presumed (rule `user-decides-ambiguity`)
- `why` shows every goal of a rule's body as it held, `=` and `in` among them (rule `why-shows-every-goal`)
- Show a function doing what it is for, combined with what a reader would combine it with, rather than called alone on a constant. (rule `examples-use-feature-for-real`)

## 2026-11-13 — lion-reasoning skill

No package changed. `skills/lion-reasoning` is a new agent skill that uses Lion as the working memory of an agent's reasoning while it works, and the README has a section on it.

### Added

- The skill. An agent records what it observed, each observation a question and a value with the words of a command's output or a file that show it, and what it believes, each belief with the answers it predicts. A problem is a question with the value that shows it. Rules derive what the agent would otherwise have to remember to check. (`lion-reasoning` added)
- Properties in `packages/metrics` check the core program against a plain model of versions, evidence, and beliefs, rival explanations against the law that an answer keeps exactly those that predicted it, the recorder, the versions against the files they were taken from, and the chain from changing files to the present answer. Fifteen mutations break those behaviors, and `mutation.ts` takes a `package` so a mutation can run the tests of `metrics`. (`mutation-package-option` added)
- `scripts/start.mjs`, `see.mjs`, `record.mjs`, `replay.mjs`, and `ask.mjs`. `see.mjs` runs a command and keeps its output and exit status as evidence, with the hash of what it depends on when it ran. `record.mjs` writes a step from plain notes, refuses a quote that is not in the text it came from, and stamps each belief with the version it was formed in. Every version of the project is kept as the changes since the last. The scripts run the published `@lionlang/cli`, so changing Lion itself never changes the checker, and a question runs on a copy of the model. (`reasoning-ask-mjs` added; `reasoning-replay-mjs` added; `reasoning-see-mjs` added; `reasoning-start-mjs` added)
- `assets/core.json`, the program every model starts from. Each observation speaks for the versions of the project in which the files it depends on hold what they held when it was seen, so evidence about a changed file is stale and `changed` lists what the work changed. What the agent ran or read overrules what it was told or recalled, and `overruled` lists each time. A belief is contradicted, borne out, or untested by the evidence of every version from the one it was formed in on, and a belief that explains a problem by the versions where the problem shows, so a fix does not count against the explanation of the bug it fixed. For rival explanations, `decisive` names the questions they answer differently, `remaining` the ones still standing, `settled` the one left when all its predictions are borne out, and `unexplained` a problem with none left. `needed` and `open` say what the task must still observe. (`reasoning-changed` added; `reasoning-core-json` added; `reasoning-decisive` added; `reasoning-needed` added; `reasoning-open` added; `reasoning-overruled` added; `reasoning-remaining` added; `reasoning-unexplained` added)
- References for the agent: the part of Lion it uses, and patterns, each example of which was run, for finding the cause of a bug, verifying a change, checking a test against the old code, checking what it was told, assumptions with rules of their own, a plan with dependencies, and asking what if. (`reasoning-lion-reference` added; `reasoning-patterns-reference` added)
- `record.mjs` stamps each belief with the version it was formed in. (`reasoning-record-mjs` added)
- so `settled` can name the explanation left when all its predictions are borne out (`reasoning-settled` added)

### Changed

- The skill. An agent records what it observed, each observation a question and a value with the words of a command's output or a file that show it, and what it believes, each belief with the answers it predicts. A problem is a question with the value that shows it. Rules derive what the agent would otherwise have to remember to check. (`reasoning-belief` is `predicted-answers`; `reasoning-observation` is `question-value-and-quote`; `reasoning-problem` is `question-and-showing-value`)
- once contradicted it stays contradicted, even after the files change again (`reasoning-belief-contradicted-in-earlier-version` is `contradicted`)
- `scripts/start.mjs`, `see.mjs`, `record.mjs`, `replay.mjs`, and `ask.mjs`. `see.mjs` runs a command and keeps its output and exit status as evidence, with the hash of what it depends on when it ran. `record.mjs` writes a step from plain notes, refuses a quote that is not in the text it came from, and stamps each belief with the version it was formed in. Every version of the project is kept as the changes since the last. The scripts run the published `@lionlang/cli`, so changing Lion itself never changes the checker, and a question runs on a copy of the model. (`reasoning-belief-version-stamp` is `formed-version`; `reasoning-question-model` is `copy`; `reasoning-record-input` is `plain-notes`; `reasoning-record-quote-not-in-source` is `refused`; `reasoning-see-evidence` is `output-exit-status-and-hash`; `reasoning-version-storage` is `changes-since-last`)
- Properties in `packages/metrics` check the core program against a plain model of versions, evidence, and beliefs, rival explanations against the law that an answer keeps exactly those that predicted it, the recorder, the versions against the files they were taken from, and the chain from changing files to the present answer. Fifteen mutations break those behaviors, and `mutation.ts` takes a `package` so a mutation can run the tests of `metrics`. (`reasoning-core-program-property` is `checked-against-plain-model`; `reasoning-recorder-property` is `checked`; `reasoning-rival-explanations-property` is `checked-against-prediction-law`; `reasoning-staleness-chain-property` is `checked`; `reasoning-versions-property` is `checked-against-source-files`)
- A belief that explains a problem is judged only in the versions where the problem shows. (`reasoning-explaining-belief-judged` is `where-problem-shows`)
- A fix does not count against the explanation of its bug (`reasoning-explanation-after-fix` is `not-contradicted`)
- What a fix will do is a belief of its own, recorded after the change. (`reasoning-fix-prediction` is `own-belief`, was `inside-explanation`)
- Build output that git ignores was never hashed, so evidence about it could not go stale. Such paths are now hashed from disk. (`reasoning-ignored-build-output` is `hashed-from-disk`, was `never-hashed`)
- A list in the output could not be quoted as one observation. A quote can now be a list of quotes. (`reasoning-list-quote` is `list-of-quotes`, was `unquotable`)
- The lion-reasoning tests' plain model says a belief that explains no problem is judged in the version it was formed in and every later one, as the skill's core does (`reasoning-non-explaining-belief-judged` is `from-formed-version`)
- versions where the problem shows, and any other belief in the present. (`reasoning-non-explaining-belief-judged` is `present`)
- Its check that the test fails on the old code went stale for good, because it undid the fix in place to run it. The patterns now run such a check against a copy of the old code, depending only on the test. (`reasoning-old-code-check` is `copy-of-old-code`, was `in-place`; `reasoning-old-code-check-depends-on` is `test-only`)
- References for the agent: the part of Lion it uses, and patterns, each example of which was run, for finding the cause of a bug, verifying a change, checking a test against the old code, checking what it was told, assumptions with rules of their own, a plan with dependencies, and asking what if. (`reasoning-pattern-examples` is `run`)

### Decided

- A belief is contradicted, borne out, or untested by the evidence of that version and every later one (`reasoning-belief-judging`: `from-formed-version` over `present-only`)

### Rules

- Properties in `packages/metrics` check the core program against a plain model of versions, evidence, and beliefs, rival explanations against the law that an answer keeps exactly those that predicted it, the recorder, the versions against the files they were taken from, and the chain from changing files to the present answer. Fifteen mutations break those behaviors, and `mutation.ts` takes a `package` so a mutation can run the tests of `metrics`. (rule `answer-keeps-predicting-explanations`)
- Every other belief is judged as before. (rule `beliefs-judged-from-their-version`)
- Judge a belief that explains no problem against the present only, as the skill's first version did (rule `beliefs-judged-in-present` withdrawn)
- `assets/core.json`, the program every model starts from. Each observation speaks for the versions of the project in which the files it depends on hold what they held when it was seen, so evidence about a changed file is stale and `changed` lists what the work changed. What the agent ran or read overrules what it was told or recalled, and `overruled` lists each time. A belief is contradicted, borne out, or untested by the evidence of every version from the one it was formed in on, and a belief that explains a problem by the versions where the problem shows, so a fix does not count against the explanation of the bug it fixed. For rival explanations, `decisive` names the questions they answer differently, `remaining` the ones still standing, `settled` the one left when all its predictions are borne out, and `unexplained` a problem with none left. `needed` and `open` say what the task must still observe. (rule `evidence-stale-after-file-change`; rule `ran-or-read-overrules-told`)
- The skill. An agent records what it observed, each observation a question and a value with the words of a command's output or a file that show it, and what it believes, each belief with the answers it predicts. A problem is a question with the value that shows it. Rules derive what the agent would otherwise have to remember to check. (rule `reasoning-rules-derive-checks`)
- The skills' scripts run the published `@lionlang/cli`, never the copy of Lion in the project (rule `skills-use-published-cli`)

### Changed during the first trial

Two agents fixed one real bug in history-free copies of Lion from before commit `28ae742`: loading `special-forms/lambda` first crashed with "Cannot access 'evaluateLambda' before initialization". One used the skill and one did not. Both found the same cause and the same 11 of 49 modules, and both fixes were verified independently: no module fails when loaded first, the core tests and typecheck pass, and each new test fails on the old code. The cost was the same within noise: 238,607 tokens, 81 tool calls, and 17.5 minutes with the skill; 235,018 tokens, 88 tool calls, and 18.3 minutes without. The skill's agent put 30 to 35% of its effort into the model. The model caught one thing that changed what it did: its "fails on the old code" evidence was stale after a later edit to the test, so it ran the check again. It reported five problems with the skill, each fixed above:

## 2026-11-13 — @lionlang/core 0.9.0, @lionlang/cli 0.8.0

Text from lists and numbers, and a record that keeps its empty key. The research skill writes its page's words with the new functions, so it needs this release.

### Added

- `string/join` takes a string to put before the last item (`string/join` added)
- `page-check.json` runs every text of the plan (`research-page-check-json` added)
- Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString` (`string/padEnd` added; `string/padStart` added; `string/split` added)

### Removed

- A lookup is a Lion function instead, called with each choice as data (`research-lookup-placeholder` removed)

### Changed

- `string/join` takes a string to put before the last item, as `#:before-last` does in Racket. (`string-join-before-last` is `before-last-string`)
- A record keeps the key `""`, as JSON does. `{"": 1, "a": 2}` used to evaluate to `{"a": 2}`, and so did the same record inside `quote`, in a fact, in a pattern, and in a snapshot; `["object/keys", ["quote", {"": 1}]]` was `[]`. Every record now keeps every key JSON allows except `__proto__`, so a pattern such as `{"": "?v"}` takes the value apart, and a snapshot writes it back. The graph editor's dialog still asks for a property name, and now says so instead of saying keys must be non-empty. (`editor-empty-property-name` is `refused`; `record-proto-key` is `dropped`)
- a slowdown of a few percent, under 1 ms, not explained. (`graph-components-benchmark-slowdown` is `unexplained`)
- Interop grid: a row for a record with the empty key, like plain code in every place. (`grid-record-with-empty-key` is `same-as-plain-code`)
- It failed now and then on main too. (`record-waiting-property-on-main` is `flaky`)
- The skill needs `@lionlang/cli` 0.8.0, the release that bundles core 0.9.0 (`cli-0-8-0-bundled-core` is `core-0-9-0`)
- Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString` (`number-to-string-group-separator` is `grouped`)
- `number/toString` takes a second argument, a string to write between groups of three digits of the whole part, as `#:group-sep` does in Racket: `["number/toString", 1234567.5, ","]` is `"1,234,567.5"`. With one argument it is unchanged. (`number-to-string-one-argument` is `unchanged`)
- the build lists any figure typed into the plan and any typed text that holds a digit (`research-plan-typed-figure` is `listed`)
- utc-text.json pads with string/padStart (`research-utc-text-padding` is `string-padStart`)
- `["string/join", list, separator]` is a list of strings with the separator between them. With a third string, that one stands before the last item, as `#:before-last` does in Racket: `["string/join", ["array/make", "a", "b", "c"], ", ", " and "]` is `"a, b and c"`. (`string-join` is `separator-between-items`)
- One item is itself, and an empty list is `""`. (`string-join-empty-list` is `empty-string`)
- Every item must be a string, so a list of numbers is joined after `["array/map", numbers, "number/toString"]`. (`string-join-non-string-item` is `error`)
- `["string/padStart", text, length, fill]` and `["string/padEnd", text, length, fill]` make text as long as asked, as JavaScript does: `["string/padStart", "7", 2, "0"]` is `"07"`. (`string-pad` is `padded`)
- Text that is already that long is unchanged. (`string-pad-already-long` is `unchanged`)
- `["string/split", text, separator]` is the parts of the text between each separator, so joining them with the same separator gives the text back. (`string-split` is `parts`; `string-split-then-join` is `same-text`)
- The research skill writes its page's words with the new functions, so it needs this release. (`research-skill-core-requirement` is `core-0-9-0`)

### Fixed

- A record keeps the key `""`, as JSON does. `{"": 1, "a": 2}` used to evaluate to `{"a": 2}`, and so did the same record inside `quote`, in a fact, in a pattern, and in a snapshot; `["object/keys", ["quote", {"": 1}]]` was `[]`. Every record now keeps every key JSON allows except `__proto__`, so a pattern such as `{"": "?v"}` takes the value apart, and a snapshot writes it back. The graph editor's dialog still asks for a property name, and now says so instead of saying keys must be non-empty. (`editor-empty-property-name-message` is `asks-for-name`, was `keys-must-be-non-empty`; `fact-record-empty-key` is `kept`, was `dropped`; `object-keys-empty-key` is `includes-empty-key`, was `empty-list`; `pattern-record-empty-key` is `binds`, was `unbound`; `quoted-record-empty-key` is `kept`, was `dropped`; `record-empty-key` is `kept`, was `dropped`; `snapshot-fact-empty-key` is `kept`, was `dropped`)

### Documentation

- The parts of <code>text</code> between each <code>separator</code>; joining them with the same separator gives <code>text</code> back (`site-library-reference-text-functions` is `documented`)

### Decided

- combine one or more arguments from left to right, as their Scheme counterparts do (`combining-function-arity`: `one-or-more`)
- Where a base form's behavior is unclear, Lion follows Scheme and Racket (`unclear-base-form-behavior`: `follow-scheme-racket`)
- the record schema's key check required at least one character, and a key that fails it is left out. (`record-key-check`: `any-json-key-but-proto` over `non-empty-key`)
- Text built on Lion is computed by Lion expressions, not filled into a template (`text-built-on-lion`: `lion-expressions` over `typed-text`, `placeholders`)

### Rules

- A record keeps the key `""`, as JSON does. `{"": 1, "a": 2}` used to evaluate to `{"a": 2}`, and so did the same record inside `quote`, in a fact, in a pattern, and in a snapshot; `["object/keys", ["quote", {"": 1}]]` was `[]`. Every record now keeps every key JSON allows except `__proto__`, so a pattern such as `{"": "?v"}` takes the value apart, and a snapshot writes it back. The graph editor's dialog still asks for a property name, and now says so instead of saying keys must be non-empty. (rule `records-keep-every-key`)
- a helper any Lion programmer would want goes into the standard library with its properties (rule `extend-stdlib`)
- The length of Lion JSON is not counted as a cost (rule `json-length-not-a-cost`)

## 2026-11-13 — lion-research skill

No package changed. `skills/lion-research` is a new agent skill that uses Lion as the working memory of a deep research run, and the README has a section on it.

### Added

- The skill. An agent records what each source says as facts, each with the quote that carries it, and writes rules that derive its conclusions, so the model is a materialized view of the research. Its assumptions are rules that the evidence can contradict. A run ends with the saved model and one page for the person who asked for the research. (`lion-research` added)
- `backing` lists the publishers behind each answer (`research-backing` added)
- `scripts/build-explorer.mjs`, which packs a model and the plan of its page into one HTML file with the evaluator inside it. The page is for a reader who does not know Lion, and it has no fixed form: the agent writes a plan, `page.json`, for what this reader wants to know. A plan names the views and fills each with blocks: an answer in plain words with its evidence under it, key figures, a table, a timeline, a comparison grid, a lookup whose answer changes as the reader chooses from lists, how solid the findings are, the sources, and text. The plan states no facts: its summary, answers, notes, and figures are Lion expressions that the page evaluates against the model each time it opens, so the wording follows the model and a `cond` on `disputed` or `corroborated` picks the sentence. A lookup's query is a Lion function, called with what the reader chose as data. `assets/words.json` gives the expressions functions for wording: a list as a sentence lists it, a number with separators, a count with its noun. The trust block is built from the core: what independent publishers confirm, where sources disagree, what rests on one publisher's word, what is second-hand, what was misquoted, and which assumptions held. The query editor and the model's tables are always the last view, for readers who know Lion, where a query can also add facts to ask what would follow. The script also writes every query the plan asks as one Lion record, so they can all be run before the page is opened. (`research-build-explorer-mjs` added; `research-page-json` added)
- `scripts/page-text.mjs`, which saves the text of a page a source was read from, and `scripts/check-quotes.mjs`, which checks that every claim's quote is in the saved text of its source, word for word. (`research-check-quotes-mjs` added; `research-page-text-mjs` added)
- `assets/core.json`, the program every research model starts from. It says who stands behind each answer: the publishers who give it first-hand, in a claim credited to nobody else. Sources with one publisher are one voice, and a source that relays another adds nothing, so an answer that three articles took from one press release rests on one publisher. It derives which answers independent publishers confirm, which rest on one publisher's word and how many on each, which are known only second-hand, which sources are credited with something they do not say, which questions sources dispute, which credited sources are unread, and which assumptions hold. Its invariants reject a claim without a known source. (`research-core-json` added)
- `corroborated` the answers two or more publishers give first-hand (`research-corroborated` added)
- `scripts/record.mjs`, which writes a step from plain notes on what sources said, with everything in it as data, and refuses a quote that is not in the saved text of its source. `scripts/replay.mjs`, which rebuilds the model from its steps and gives a frame the time functions it names. (`research-record-mjs` added; `research-replay-mjs` added)
- Two references for the agent, each example of which was run: the part of Lion a research model uses, and rules for facts that hold or do not, disputes, timelines, statements that change, totals, networks, gaps, assumptions, and competing explanations. (`research-references-lion-md` added; `research-references-patterns-md` added)
- `secondhand` those every source credits to someone else (`research-secondhand` added)
- `single_origin` those that rest on one publisher's word (`research-single-origin` added)
- Every source records its `publisher`, written the same way for each channel that publisher speaks through (`research-source-publisher` added)
- `assets/utc-minutes.json` and `assets/utc-text.json`, Lion functions that turn a time in any zone into minutes since 1970 UTC and such a count into text, so a rule can order a timeline, measure the time between events, and show both. (`research-utc-minutes-json` added; `research-utc-text-json` added)
- `assets/words.json` builds the skill's wording functions from them (`research-words-json` added)

### Changed

- `single_origin` those that rest on one publisher's word (`research-answer-one-first-hand-publisher` is `single-origin`)
- `secondhand` those every source credits to someone else (`research-answer-only-credited-to-others` is `second-hand`)
- a source that relays another adds nothing (`research-answer-relayed-from-one-press-release` is `one-publisher`)
- `corroborated` the answers two or more publishers give first-hand (`research-answer-two-first-hand-publishers` is `corroborated`)
- The skill. An agent records what each source says as facts, each with the quote that carries it, and writes rules that derive its conclusions, so the model is a materialized view of the research. Its assumptions are rules that the evidence can contradict. A run ends with the saved model and one page for the person who asked for the research. (`research-assumptions` is `rules-evidence-can-contradict`; `research-conclusions` is `derived-by-rules`; `research-fact-carries-quote` is `true`; `research-run-output` is `saved-model-and-page`)
- `assets/core.json`, the program every research model starts from. It says who stands behind each answer: the publishers who give it first-hand, in a claim credited to nobody else. Sources with one publisher are one voice, and a source that relays another adds nothing, so an answer that three articles took from one press release rests on one publisher. It derives which answers independent publishers confirm, which rest on one publisher's word and how many on each, which are known only second-hand, which sources are credited with something they do not say, which questions sources dispute, which credited sources are unread, and which assumptions hold. Its invariants reject a claim without a known source. (`research-assumptions-held` is `derived`; `research-claim-without-known-source` is `rejected`; `research-disputed-questions` is `derived`; `research-source-credited-with-what-it-does-not-say` is `misquote`; `research-unread-credited-sources` is `derived`)
- so a company's press release, status page, and filing are one voice (`research-channels-of-one-publisher` is `one-voice`)
- `scripts/page-text.mjs`, which saves the text of a page a source was read from, and `scripts/check-quotes.mjs`, which checks that every claim's quote is in the saved text of its source, word for word. (`research-check-quotes` is `word-for-word`)
- Properties check the core against a plain model of provenance for any sources, publishers, claims, and attributions. (`research-core-provenance-tested` is `by-property`)
- Properties in `packages/metrics` check the core program against a plain model of provenance for any sources, publishers, claims, and attributions, the time functions against JavaScript's clock, and each script against what it is given: the page against its model and plan, and a reader's choice in a lookup against the data it stands for. (`research-core-tested-against` is `plain-provenance-model`; `research-lookup-choice-tested-against` is `data-it-stands-for`; `research-page-tested-against` is `model-and-plan`; `research-time-functions-tested-against` is `javascript-clock`)
- the custom block was not exercised (`research-custom-block-exercised` is `untested`)
- assets/lion-engine.js is @lionlang/core 0.8.0 for the browser, built from scripts/engine.ts. (`research-engine-core-version` is `core-0-8-0`)
- `scripts/build-explorer.mjs`, which packs a model and the plan of its page into one HTML file with the evaluator inside it. The page is for a reader who does not know Lion, and it has no fixed form: the agent writes a plan, `page.json`, for what this reader wants to know. A plan names the views and fills each with blocks: an answer in plain words with its evidence under it, key figures, a table, a timeline, a comparison grid, a lookup whose answer changes as the reader chooses from lists, how solid the findings are, the sources, and text. The plan states no facts: its summary, answers, notes, and figures are Lion expressions that the page evaluates against the model each time it opens, so the wording follows the model and a `cond` on `disputed` or `corroborated` picks the sentence. A lookup's query is a Lion function, called with what the reader chose as data. `assets/words.json` gives the expressions functions for wording: a list as a sentence lists it, a number with separators, a count with its noun. The trust block is built from the core: what independent publishers confirm, where sources disagree, what rests on one publisher's word, what is second-hand, what was misquoted, and which assumptions held. The query editor and the model's tables are always the last view, for readers who know Lion, where a query can also add facts to ask what would follow. The script also writes every query the plan asks as one Lion record, so they can all be run before the page is opened. (`research-explorer-output` is `single-html-file-with-evaluator`; `research-page-form` is `agent-planned`; `research-plan-queries-export` is `one-lion-record`; `research-query-editor-add-facts` is `allowed`; `research-trust-block-source` is `core-derivations`)
- a lookup is a Lion function called with what the reader chose (`research-lookup` is `lion-function`)
- the lookup's fill-in logic is in both the page script and the build script, and only the build script's copy has a property (`research-lookup-fill-in-page-script-tested` is `untested`)
- the page's display code is checked by use in a browser, not by a property (`research-page-display-code-tested` is `by-use`)
- `scripts/record.mjs`, which writes a step from plain notes on what sources said, with everything in it as data, and refuses a quote that is not in the saved text of its source. `scripts/replay.mjs`, which rebuilds the model from its steps and gives a frame the time functions it names. (`research-record-quote-not-in-source` is `refused`; `research-record-step-content` is `data`; `research-replay-time-functions` is `given-by-name`)
- record.mjs and replay.mjs were added after the second trial and no research agent has used them. (`research-record-replay-trialed` is `untested`)
- Two references for the agent, each example of which was run: the part of Lion a research model uses, and rules for facts that hold or do not, disputes, timelines, statements that change, totals, networks, gaps, assumptions, and competing explanations. (`research-reference-examples` is `run`)
- so a spokesperson quoted in three papers does not read as three voices (`research-spokesperson-quoted-in-several-papers` is `one-voice`)
- a statement repeated by ten outlets is still one statement (`research-statement-repeated-by-outlets` is `one-statement`)
- `assets/utc-minutes.json` and `assets/utc-text.json`, Lion functions that turn a time in any zone into minutes since 1970 UTC and such a count into text, so a rule can order a timeline, measure the time between events, and show both. (`research-utc-minutes` is `minutes-since-1970-utc`; `research-utc-text` is `minutes-as-text`)

### Decided

- @lionlang/core is unchanged, so measure and bench were not run. (`measure-unchanged-core`: `skip`)
- Only a publisher who gives an answer first-hand, in a claim credited to nobody else, counts. (`research-corroboration-basis`: `first-hand-publishers` over `distinct-sources`)

### Rules

- When something built on Lion needs a value, a condition, or text, it is a Lion expression that is evaluated, never a second, smaller language such as a template with slots or a placeholder that gets substituted (rule `lion-computes-page-text`)
- an answer two publishers give first-hand, with relays not counted (rule `research-counts-publishers`)
- Its first version followed each claim to the source it was credited to and counted distinct sources. (rule `research-counts-sources` withdrawn)
- `scripts/build-explorer.mjs`, which packs a model and the plan of its page into one HTML file with the evaluator inside it. The page is for a reader who does not know Lion, and it has no fixed form: the agent writes a plan, `page.json`, for what this reader wants to know. A plan names the views and fills each with blocks: an answer in plain words with its evidence under it, key figures, a table, a timeline, a comparison grid, a lookup whose answer changes as the reader chooses from lists, how solid the findings are, the sources, and text. The plan states no facts: its summary, answers, notes, and figures are Lion expressions that the page evaluates against the model each time it opens, so the wording follows the model and a `cond` on `disputed` or `corroborated` picks the sentence. A lookup's query is a Lion function, called with what the reader chose as data. `assets/words.json` gives the expressions functions for wording: a list as a sentence lists it, a number with separators, a count with its noun. The trust block is built from the core: what independent publishers confirm, where sources disagree, what rests on one publisher's word, what is second-hand, what was misquoted, and which assumptions held. The query editor and the model's tables are always the last view, for readers who know Lion, where a query can also add facts to ask what would follow. The script also writes every query the plan asks as one Lion record, so they can all be run before the page is opened. (rule `research-page-for-non-lion-reader`)
- In the research skill, the plan's summary, answers, notes, and figures are Lion expressions evaluated against the model when the page opens (rule `research-plan-states-no-facts`)

### Changed during the first trial

A trial run researched the Microsoft 365 outage of 12 November 2026 with the first version of the skill: 19 sources and 175 claims. That version's core followed each claim to the source it was credited to and counted distinct sources. On the trial's model it called 15 answers corroborated. Eight of them were not: two channels of one company counted as two origins in three, two articles from one newspaper in one, and in four an origin was a source that was only credited, either unread or saying something else. The core above replaced it. On the same evidence it calls 7 answers corroborated, the 7 the trial's agent reached with stricter rules of its own, and it reports 4 misquotes and 26 answers known only second-hand.

## 2026-11-13 — @lionlang/core 0.8.0, @lionlang/cli 0.7.0

Three surprises found while writing Lion programs for a research skill, each removed by one rule. A call gives a function as many arguments as it takes. A number has text. A fact that holds a name says which name, and how to write the string.

### Breaking

- `func/bind` and `func/apply` need the function and its `this` (`func-apply-missing-this` is `error`; `func-bind-missing-this` is `error`)
- a library function handed to host code that passes extra arguments, as `Array.prototype.map` does through `func/callback`, fails (`host-calls-library-function-extra-arguments` is `error`)

### Added

- For hosts: `takes` from `@lionlang/core/errors/evaluation` gives a function the same rule, as in `takes(2, fn)` or `takes(atLeast(1), fn)`, and `over` and `combining` from `@lionlang/core/modules/lib/shared` build a library function from schemas for its arguments. `nameOf` from `@lionlang/core/logic/terms` gives the name a function is written with. (`combining` added; `nameOf` added)
- A fact that holds something other than JSON data says which column it is for, what it is, and, for a string that is a name, how to write the string. `["fact", ["note", "source"]]`, where `source` is a relation, used to fail with `Facts may only contain JSON data: ["note","source"].`, which shows nothing wrong. It now fails with `Facts may only contain JSON data, but the "text" of ["note","source"] is the relation "source". To mean the string itself, write ["quote", "source"].` The same message covers the name of a schema or a function, and a logic variable such as `"?why"`, which used to have a message of its own, `Facts cannot contain logic variables`. `fact`, `retract`, and `why` share it. (`facts-may-only-contain-data-message` added)
- `["number/toString", 42]` is `"42"`: the number as text, the way JSON writes it. Like every function it waits for a logic variable, so a rule can build text from a number: `["string/concat", "order ", ["number/toString", "?id"]]`. The only way used to be `["object/call-method", 42, "toString"]`. (`number/toString` added)
- `over` builds a library function from a schema for each argument (`over` added)
- One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms (`takes` added)

### Removed

- A fact that holds something other than JSON data says which column it is for, what it is, and, for a string that is a name, how to write the string. `["fact", ["note", "source"]]`, where `source` is a relation, used to fail with `Facts may only contain JSON data: ["note","source"].`, which shows nothing wrong. It now fails with `Facts may only contain JSON data, but the "text" of ["note","source"] is the relation "source". To mean the string itself, write ["quote", "source"].` The same message covers the name of a schema or a function, and a logic variable such as `"?why"`, which used to have a message of its own, `Facts cannot contain logic variables`. `fact`, `retract`, and `why` share it. (`facts-cannot-contain-logic-variables-message` removed)

### Changed

- `number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments from left to right, as their Scheme counterparts do. (`combining-functions-several-arguments` is `combine-left-to-right`)
- Every message about the number of arguments has one form, and names the function as it is written in Lion. `graph/pageRank takes 3 arguments (edges, node, rank) but got 1.` now starts with `"graph/pageRank"`, `Schema "Tree" takes 1 argument, the value to check, but got 2.` is `"Tree" takes 1 argument (the value to check) but got 2.`, and `aggregate/sum takes one argument but got 2.` is `"aggregate/sum" takes 1 argument but got 2.` A relation's message is unchanged. (`aggregate-arity-message` is `one-form`, was `own-form`; `graph-algorithm-arity-message` is `one-form`, was `own-form`; `relation-arity-message` is `unchanged`; `schema-arity-message` is `one-form`, was `own-form`)
- An `ArithmeticError` shows every number of the call: `number/add: 1e+308 + 1e+308 + 1 has no finite result.` (`arithmetic-error-message` is `shows-every-number`)
- A call with the wrong number of arguments fails where it runs, also where it waits for a logic variable in a rule, a query, or a `find` (`arity-error-in-waiting-call` is `error`)
- the failure is a `LogicError` (`arity-error-kind` is `logic-error`)
- any other number fails with one form of message (`arity-message-form` is `one-form`)
- `number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments, as `+`, `*`, `min`, `max`, `string-append`, and `append` do in Scheme. `["number/add", 1, 2, 3]` is `6`, where the `3` used to be dropped, and `["string/concat", "lion", "-", "ized", "!"]` is `"lion-ized!"`. They work from left to right, so three arguments give what two nested calls give. With one argument they give it back. (`combining-function-one-argument` is `identity`)
- A fact that holds something other than JSON data says which column it is for, what it is, and, for a string that is a name, how to write the string. `["fact", ["note", "source"]]`, where `source` is a relation, used to fail with `Facts may only contain JSON data: ["note","source"].`, which shows nothing wrong. It now fails with `Facts may only contain JSON data, but the "text" of ["note","source"] is the relation "source". To mean the string itself, write ["quote", "source"].` The same message covers the name of a schema or a function, and a logic variable such as `"?why"`, which used to have a message of its own, `Facts cannot contain logic variables`. `fact`, `retract`, and `why` share it. (`fact-holding-logic-variable-message` is `names-column-and-name`, was `logic-variables-message`; `fact-holding-name-message` is `names-column-and-name`, was `shows-nothing-wrong`; `retract-holding-name-message` is `names-column-and-name`; `why-holding-name-message` is `names-column-and-name`)
- One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms (`graph-algorithm-wrong-arity` is `error`)
- `["number/toString", 42]` is `"42"`: the number as text, the way JSON writes it. Like every function it waits for a logic variable, so a rule can build text from a number: `["string/concat", "order ", ["number/toString", "?id"]]`. The only way used to be `["object/call-method", 42, "toString"]`. (`number-to-string` is `json-text`; `number-to-text-in-rule` is `number-toString`, was `object-call-method`; `number-toString-logic-variable-argument` is `waits`)
- `object/json-stringify` writes any JSON value, where it used to refuse all but records and lists with `Expected an object`. `["object/json-stringify", 42]` is `"42"`, and `["object/json-stringify", "lion"]` is the string with its quotes. The replacer and the indent are optional. A value JSON cannot write fails with `"number/add" has no JSON text.` (`object-json-stringify-function` is `error`; `object-json-stringify-non-record` is `json-text`, was `error`; `object-json-stringify-replacer-and-indent` is `optional`)
- `func/bind` and `func/apply` take the function and its `this`, then any arguments. `["func/bind", fn]` used to bind `undefined`. (`pass-on-functions-extra-arguments` is `accepted`)
- `@lionlang/cli` 0.7.0 bundles `@lionlang/core` 0.8.0. (`cli-0-7-0-bundled-core` is `core-0-8-0`)
- Functions check their arguments and fail with <code>SchemaError</code> when one has the wrong type. (`library-function-wrong-argument-type` is `schema-error`)

### Fixed

- A fact that holds a lambda fails with `... which is not JSON data.` It used to fail with `Facts cannot contain logic variables`, though it holds none. (`fact-holding-lambda-message` is `not-json-data`, was `logic-variables-message`)

### Documentation

- docs/ and packages/site-runtime are untouched, so the website's library reference and its worker bundle do not have number/toString yet. (`site-library-reference-number-toString` is `missing`)
- The website's library reference documents the rule and the new function, and its worker bundle is rebuilt. (`site-library-reference-number-toString` is `documented`, was `missing`)

### Decided

- One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms (`arity-checks`: `one-takes-function` over `separate-checks`)
- Every function of the standard library takes a set number of arguments, and a call with any other number fails (`library-function-arity`: `strict` over `lenient`, was `variadic`)

### Rules

- `number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []. (rule `arity-rule`)
- Every new function declares what it takes, with `takes` or `over`, and has a row in the table of `arity.test.ts`. (rule `new-functions-declare-arity`)

## 2026-11-13 — lionlang.dev

No package changed. These are fixes to the documentation page.

### Added

- Both rules are in `docs/pure.js`, and `@lionlang/site-runtime` now tests them with properties. (`docs-pure-js` added; `site-runtime-tests` added)

### Fixed

- "On this page" marks the section a link was followed to. For every one of the page's 273 section links it used to mark the section before, or none for a document's first section: a link puts a heading 168 pixels below the top of the window, the page's scroll padding and the heading's scroll margin together, and a heading counted as reached only above 140. A section now counts as reached where a link puts its heading, read from the stylesheet. At the end of a page the last section is the one being read, where its heading could never get high enough to be marked, as in 29 of the 39 documents in a window 800 pixels tall. A section a link was followed to stays marked for as long as the page stays where the link left it, also when the page is too short to bring its heading up. (`docs-toc-end-of-page` is `last-section`; `docs-toc-followed-link` is `marks-linked-section`, was `marks-previous-section`; `docs-toc-followed-link-until-scrolled` is `stays-marked`)
- An example shows how long its program ran whenever the program ran. A run that a coarse clock measured as 0 ms showed no time, beside others that showed `<1 ms`. A program that did not run, such as text that is not JSON, still shows none. (`example-run-measured-zero-ms` is `shows-time`, was `no-time`)

### Documentation

- An example shows how long its program ran whenever the program ran. A run that a coarse clock measured as 0 ms showed no time, beside others that showed `<1 ms`. A program that did not run, such as text that is not JSON, still shows none. (`example-program-not-run` is `no-time`)

### Decided

- "On this page" marks the section a link was followed to. For every one of the page's 273 section links it used to mark the section before, or none for a document's first section: a link puts a heading 168 pixels below the top of the window, the page's scroll padding and the heading's scroll margin together, and a heading counted as reached only above 140. A section now counts as reached where a link puts its heading, read from the stylesheet. At the end of a page the last section is the one being read, where its heading could never get high enough to be marked, as in 29 of the 39 documents in a window 800 pixels tall. A section a link was followed to stays marked for as long as the page stays where the link left it, also when the page is too short to bring its heading up. (`toc-section-reached`: `where-link-puts-heading` over `fixed-140-px`)

## 2026-11-12 — @lionlang/core 0.7.0, @lionlang/cli 0.6.0

Schemas say what a value must be, and one rule says what fits: whatever checks a value against a schema asks whether the value fits it. A logic variable in a schema is the value it meets, so a schema is also a pattern that takes data apart.

### Breaking

- Programs break where they relied on the old behavior: a record in `match` fits only a record with the same keys (`match-record-pattern-extra-keys` is `no-fit`, was `fit`)
- so `["reading", "?sensor", "value/number?"]` asks for the readings that are numbers (`relation-call-function-argument` is `schema`)
- Programs break where they relied on the old behavior: a record in `match` fits only a record with the same keys, and a relation with several columns used as a schema is an error where it matched nothing. (`relation-multi-column-as-schema` is `error`, was `no-match`)
- other names of its module are bound, as for `"number/ad"` (`unbound-misspelled-module-name` is `error`)
- An unbound string of the form `module/name` that reads as a misspelled name is an error, where it used to be the string: one whose module has other names bound, such as `"number/ad"`, or one a letter or two away from a bound name, such as `"numbr/add"`. The error is the new `UnboundNameError`, which suggests the name, and holds the string as `unbound` and the suggestion as `nearest`. Other strings with a slash, such as `"n/a"` or `"text/plain"`, are unchanged, and `["quote", "number/ad"]` is always the string. (`unbound-name-in-module-with-bound-names` is `error`, was `string`; `unbound-name-near-bound-name` is `error`, was `string`)

### Added

- `@lionlang/metrics`, a private package, measures the working tree beside any earlier commit (`@lionlang/metrics` added)
- `bun run bench` times a set of programs, each version in a process of its own (`bun-run-bench` added)
- `bun run compare` runs the same programs on two commits (`bun-run-compare` added)
- `bun run measure` counts the code of `@lionlang/core` without its tests (`bun-run-measure` added)
- `bun run mutate` breaks the code in each listed place and checks that a property fails (`bun-run-mutate` added)
- the exceptions of the interop grid, which runs every kind of expression in every place one can stand and compares each with plain code (`interop-grid` added)
- the tool runs itself again with `--source` and reads the times it prints. (`bench-source-option` added)
- `UnboundNameError` is a new kind of error (`UnboundNameError` added)
- For hosts: `@lionlang/core/logic/fit` exports `fits`, `problemsOf`, `misfit`, and `matching`, and `@lionlang/core/modules/schema` holds the `schema` module. From `@lionlang/core/logic/terms`, `builtBy` records the call that built a function, so the function is written as that call, and `readsOnlyArguments` marks host functions that read nothing but their arguments. (`builtBy` added; `fits` added; `logic-fit-module` added; `matching` added; `misfit` added; `problemsOf` added; `readsOnlyArguments` added)
- For hosts: `applyQueryOptions` from `@lionlang/core/logic/query-options` only sorts and pages; `checkAssertion` from `@lionlang/core/logic/database` checks a query's assertion. (`checkAssertion` added)
- A change to facts is checked against the invariants that read what it changed, and an invariant that expects no answers is asked about the rows the change added when that is enough. Which changes are kept does not change. An invariant that calls a function the host added is asked in full every time, unless the function is marked with `readsOnlyArguments`, since such a function can read the database on its own. (`incremental-invariant-checking` added)
- the relation option `{"schema": "Order"}` (`relation-schema-option` added)
- `["schema", "Tree", {"value": "value/number?", "children": ["schema/arrayOf", "Tree"]}]` declares a named schema (`schema` added)
- `schema/anyOf`, `schema/allOf`, `schema/arrayOf`, `schema/recordOf`, `schema/optional`, and `schema/open` build schemas out of others. What they build is a function like any other. `schema/open` fits a record whatever other keys it has. (`schema/allOf` added; `schema/arrayOf` added; `schema/open` added; `schema/optional` added; `schema/recordOf` added)
- the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf` (`schema/anyOf` added; `schema/fits?` added; `schema/problems` added)
- `["schema/fits?", value, schema]` says whether a value fits. `["schema/problems", value, schema]` lists every place where it does not, as records with a `path` and what was `expected` or `found` there. `["schema/assert", value, schema]` returns the value or fails and says where. (`schema/assert` added)
- `value/integer?` and `value/any?`. (`value/any?` added; `value/integer?` added)
- `packages/examples` gains `schemas.json`, a runnable inbox sorter. (`examples-schemas-json` added)

### Changed

- `bun run bench` times a set of programs, each version in a process of its own (`bench-against-commit-process` is `own-process`)
- `@lionlang/metrics` is a private package of tools for developing Lion, and is not released. (`metrics-package-release` is `not-released`; `metrics-package-visibility` is `private`)
- a mutation no property catches is reported as `MISSED` (`mutation-not-caught` is `reported-missed`)
- A new exception fails the tests of `packages/metrics` (`new-grid-exception` is `tests-fail`)
- The error holds the string as `unbound` and the suggestion as `nearest` (`UnboundNameError-fields` is `unbound-and-nearest`)
- the string moved to `unbound` the same day (`UnboundNameError-name-field` is `error-kind`, was `misspelled-string`)
- For hosts: `applyQueryOptions` from `@lionlang/core/logic/query-options` only sorts and pages; `checkAssertion` from `@lionlang/core/logic/database` checks a query's assertion. (`applyQueryOptions-assertion` is `not-checked`)
- Patterns. A logic variable in a schema is its value once it is bound, and until then takes the value it meets. `schema/fits?`, the arguments of a relation call, both sides of `=`, and the element of `in` bind the variables of a record, a list, or a schema built by the `schema` functions: `["inbox", ["schema/open", {"type": "order", "id": "?id"}]]`, `["in", {"sku": "?sku", "qty": "?qty"}, "?lines"]`. `?_` fits any value and binds nothing. The goals of a rule give the same answers in any order. (`equals-list-pattern-unbound-variables` is `binds`; `in-record-pattern-unbound-variables` is `binds`; `pattern-anonymous-variable` is `binds-nothing`; `relation-call-record-pattern-variables` is `binds`; `schema-fits-unbound-variable` is `binds`)
- For hosts: `@lionlang/core/logic/fit` exports `fits`, `problemsOf`, `misfit`, and `matching`, and `@lionlang/core/modules/schema` holds the `schema` module. From `@lionlang/core/logic/terms`, `builtBy` records the call that built a function, so the function is written as that call, and `readsOnlyArguments` marks host functions that read nothing but their arguments. (`function-recorded-with-builtBy` is `written-as-call`)
- A schema check is an ordinary call, so it waits for logic variables and works as a filter in a rule or query, under `not`, in a `find`, in `cond`, and as a value in a rule head. `["in", "?p", ["schema/problems", "?doc", "Order"]]` turns the problems of a value into rows. (`in-over-schema-problems` is `row-per-problem`; `schema-check-unbound-variable-in-rule` is `waits`)
- A change to facts is checked against the invariants that read what it changed, and an invariant that expects no answers is asked about the rows the change added when that is enough. Which changes are kept does not change. An invariant that calls a function the host added is asked in full every time, unless the function is marked with `readsOnlyArguments`, since such a function can read the database on its own. (`incremental-invariant-kept-changes` is `unchanged`; `invariant-calling-host-function` is `asked-in-full`; `invariant-expecting-no-answers-on-change` is `asked-about-added-rows`; `invariant-host-function-reads-only-arguments` is `asked-incrementally`)
- When the goal of an invariant or query assertion says an answer fails a schema, the message ends with where the answer does not fit: `{"id":2,"status":"opne"} does not fit "Order": "status" must fit ["schema/anyOf","open","shipped"] but is "opne".` (`invariant-schema-failure-message` is `says-where`)
- A lambda inside a list, a record, or a function that another function built is closed over the values its names have when a rule is written, like a lambda that is a direct argument, so a rule that holds one can be saved in a snapshot. (`lambda-nested-in-rule-value` is `closed-at-rule-time`; `snapshot-rule-holding-nested-lambda` is `written-as-form`)
- A list that holds a function or a logic value is shown as the `array/make` call that makes it, not as a bare list that reads like a call. (`list-holding-function-shown` is `array-make-call`)
- `match` checks a value against schemas. Besides a predicate or a record of predicates, a pattern can now be a plain value, a list of schemas, or a schema built by the `schema` functions. A pattern that was neither a function nor a record of them used to fail; now it is a value to equal. (`match-list-pattern` is `fits-item-by-item`, was `error`; `match-plain-value-pattern` is `equals`, was `error`)
- The error is raised wherever the name is evaluated: in plain code, as a predicate, inside a lambda that a schema or `match` calls, and in a form a rule holds (`misspelled-name-as-schema` is `error`; `misspelled-name-in-match-lambda` is `error`; `misspelled-name-in-rule-form` is `error`)
- A variable that occurs twice must take the same value: `{"a": "?x", "b": "?x"}` fits `{"a": 1, "b": 1}` and not `{"a": 1, "b": 2}`. (`pattern-repeated-variable-different-values` is `no-fit`)
- `["quote", "number/ad"]` is always the string (`quoted-misspelled-name` is `string`)
- A record or list with a logic variable in it is held as a record or list of its parts, and written that way in snapshots and messages, where it was a call to a lambda that made it. (`record-with-logic-variable-representation` is `record-of-parts`, was `lambda-call`)
- a relation as the schema of a column is a foreign key (`relation-as-column-schema` is `foreign-key`)
- An argument of a relation call is a schema for its column: a value, a variable, a pattern, a predicate, or a variable that holds one of those. A relation as the schema of a column is a foreign key. (`relation-call-argument` is `column-schema`)
- `["inbox", ["schema/open", {"type": "order", "id": "?id"}]]` also for rows with more keys (`relation-call-open-record-pattern-extra-keys` is `fit`)
- `["inbox", {"type": "refund", "id": "?id"}]` asks for rows of exactly that shape (`relation-call-record-pattern-extra-keys` is `no-fit`)
- A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call (`relation-call-variable-holding-schema` is `schema`)
- Schemas. Anything is a schema. A function is a predicate, so `value/number?`, a lambda, a relation with one column, and a named schema all are. A record fits a record with the same keys and values that fit, a list fits a list of the same length item by item, and any other value fits a value equal to it. So data is a schema for itself. (`relation-one-column-as-schema` is `predicate`; `schema-list-different-length` is `no-fit`; `schema-plain-value-equal` is `fit`)
- A relation's row schema names every column, or is a `schema/open` record that names some (`relation-row-schema-names-some-columns` is `no-fit`)
- The relation option `{"schema": "Order"}` says that every row, as a record of its columns, must fit a declared schema. It stands for the invariant a program could write by hand, so a `fact`, `retract`, or `rule` form that would leave a row that does not fit fails and changes nothing. (`relation-schema-violating-fact` is `rejected-unchanged`)
- An unknown relation option is reported with the relation's options, `"key"` and `"schema"`. (`relation-unknown-option-message` is `lists-key-and-schema`)
- `["schema", "Order", shape]` declares a named schema in the database and binds the name, as `relation` does for a relation. A shape can name its own schema, and one form can declare several, `["schema", name, shape, name, shape, ...]`, whose shapes name each other. Snapshots write the schemas of one form as one form, and a later run that shares the database finds them under their names. (`run-database-schemas-bound-by-name` is `bound`; `schema-form-binds-name` is `bound`; `schema-self-reference` is `allowed`; `snapshot-schema-group` is `one-form`)
- `["schema/anyOf", a, b]` gives the answers of every schema that fits, each once (`schema-anyOf-pattern-several-fits` is `each-answer-once`)
- `["schema/fits?", value, schema]` says whether a value fits. `["schema/problems", value, schema]` lists every place where it does not, as records with a `path` and what was `expected` or `found` there. `["schema/assert", value, schema]` returns the value or fails and says where. (`schema-assert-fit` is `value`; `schema-assert-misfit` is `error-says-where`; `schema-fits-result` is `boolean`; `schema-problems-result` is `records-with-path`)
- `schema/anyOf`, `schema/allOf`, `schema/arrayOf`, `schema/recordOf`, `schema/optional`, and `schema/open` build schemas out of others. What they build is a function like any other. `schema/open` fits a record whatever other keys it has. (`schema-builder-result` is `function`)
- declaring `Line` after an `Order` whose shape says `"Line"` fails (`schema-declared-after-use` is `error`)
- `["schema/fits?", 1, "?x"]` evaluates to the goal (`schema-fits-unbound-variable-plain-code` is `goal`)
- one form can declare several that name each other (`schema-form-mutual-reference` is `allowed`)
- A schema as a goal needs its value bound: `["query", ["Order", "?doc"]]` is an unsafe goal, since a schema cannot list the values that fit it. (`schema-goal-unbound-value` is `unsafe-error`)
- Redefining a name afterwards does not change the schema, as it does not change a rule. (`schema-name-redefined-after-declaration` is `unchanged`)
- `schema/open` makes a record schema fit a record whatever other keys it has (`schema-open-record-extra-keys` is `fit`)
- `["schema/open", "?shape"]` does not bind `?shape`: it waits for another goal to bind it to a record of schemas. (`schema-open-unbound-shape` is `waits`)
- `schema/optional` lets a key be left out (`schema-optional-key-missing` is `fit`)
- `schema/problems` reports a key the schema does not name as a problem with only `found` (`schema-problems-extra-key` is `found-only`)
- A record fits a record with the same keys, with values that fit, wherever a value is checked against a schema (`schema-record-extra-keys` is `no-fit`)
- Declaring a schema again, for example in a later `run` that shares the database, must repeat the same shape, and changes nothing. (`schema-redeclared-same-shape` is `unchanged`)
- A schema and a relation cannot share a name. (`schema-relation-same-name` is `error`)
- a schema that comes back to itself without going into the value does not fit (`schema-self-reference-without-progress` is `no-fit`)
- A function made by `func/partial` is written as the call that made it, so a rule or schema that holds one can be saved in a snapshot. (`snapshot-func-partial` is `written-as-call`)
- and snapshots write them (`snapshot-named-schema` is `written`)
- The schema of a relation's rows is written as the invariant it stands for. (`snapshot-relation-schema` is `invariant`)
- a bound name is a letter or two away, as for `"numbr/add"` (`unbound-misspelled-module-prefix` is `error`)
- Any other string with a slash, such as `"n/a"` or `"text/plain"`, is still itself (`unbound-slash-string-not-misspelled` is `string`)
- An unsafe goal's message names `"schema/fits?"` among the goals that bind a variable. (`unsafe-goal-message` is `names-schema-fits`)
- The option names a schema that is already declared, and is read as written, like the key. (`relation-schema-option-not-declared-schema` is `error`)
- schema/assert gives each value when all fit, and fails the find when one does not (`schema-assert-in-find-misfit` is `error`)
- One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms (`schema-call-wrong-arity` is `error`)
- the schema form refuses what is not a name, and a name with no shape, and declares nothing (`schema-form-name-without-shape` is `error-declares-nothing`; `schema-form-not-a-name` is `error-declares-nothing`)
- a shape that waits for a logic variable is refused, and nothing is declared (`schema-shape-waits-for-variable` is `error-declares-nothing`)
- in a rule gives the same rows after a snapshot (`snapshot-rule-with-pattern` is `same-rows`)
- `value/any?` fits every value. (`value-any-check` is `true`)
- say what Number.isInteger says, and true (`value-integer-check` is `number-isinteger`)
- `why` shows a check that held as (`why-schema-check` is `shown`)
- The mutation run noticed: it missed "value/any? is false for null". (`mutation-value-any-false-for-null` is `caught`, was `missed`)
- The pick now gives the value as it is (`value-predicate-property-null-pick` is `null`, was `number`)
- `@lionlang/cli` 0.6.0 bundles `@lionlang/core` 0.7.0, so `lion --database` keeps a database's schemas with its data, and the graph editor reads the `schema` form. (`cli-0-6-0-bundled-core` is `core-0-7-0`; `cli-database-file-schemas` is `kept`; `fold-map-schema-form` is `recognized`)

### Fixed

- A function made by `func/partial` from a logic variable waits for the variable when a rule or query holds it, as a lambda that mentions the variable does. Handed to `array/map` in a query, it used to fail with `has no value yet`. (`func-partial-from-logic-variable-in-query` is `waits`, was `error`)
- A goal-directed query that hands a rule-derived relation a function, for example through a variable, is answered as in full evaluation. It used to fail with `Rule undefined produced a value that is not JSON data`. (`goal-directed-derived-relation-function-argument` is `same-as-full`, was `internal-error`)
- A graph algorithm's input that a variable binds to something that is not data fails with the message an input written in place gets. (`graph-input-variable-not-data` is `same-error-as-literal`)
- Any module of `@lionlang/core` can be the first one loaded. Importing the module of a special form before the evaluator failed with `Cannot access 'evaluateLambda' before initialization`, and whether the built package loaded at all depended on the order the bundler happened to choose. (`built-core-package-load` is `works`, was `bundler-order-dependent`; `core-module-loaded-first` is `works`, was `error`)

### Documentation

- the docs give it and `InvalidFunctionCallError` an example each (`docs-invalid-function-call-error-example` is `own-example`; `docs-unbound-name-error-example` is `own-example`)
- The first version kept the string in the error's `name`, so code that shows `name: message`, as the docs site does, showed `number/plus: Nothing is bound to ...`; the string moved to `unbound` the same day (`docs-site-unbound-name-error-label` is `error-kind`, was `misspelled-string`)
- Landing page: Schemas and Patterns cards beside the other logic (`landing-schemas-patterns-cards` added)
- New tutorial, "Sort an inbox": describe an order, list what is wrong (`sort-an-inbox` added)

### Decided

- `bun run bench` times a set of programs, each version in a process of its own (`benchmark-process-isolation`: `process-per-version` over `one-process`)
- Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code (`core-change-measurement`: `every-change` over `unmeasured`)
- An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string (`misspelled-module-names`: `error` over `string`)
- a record in `match` fits only a record with the same keys (`record-pattern-keys`: `exact` over `by-keys`, was `pattern-keys-only`)
- A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call (`relation-call-arguments`: `schemas` over `column-values`)
- Anything is a schema, and one rule says what fits it (`schema-checking`: `one-fitting-rule` over `rule-per-place`)
- The error holds the string as `unbound` and the suggestion as `nearest` (`unbound-name-error-string-field`: `unbound` over `name`)
- No benchmark run, since no core code changed. (`measure-speed`: `skip`)
- Each entry of the table now calls its form's evaluator when a form is evaluated, and holds nothing from another module at load time. (`special-form-table`: `entry-calls-evaluator` over `lazy-table`, `table-built-at-load`, was `shared-by-evaluator-and-analyzer`)

### Rules

- Add a new kind of expression, or a new place one can stand, to the interop grid in `packages/metrics/src/grid-cases.ts` (rule `add-to-interop-grid`)
- Be ambitious: prefer one rule that removes special cases to another special case, and do the deeper work that takes. (rule `be-ambitious`)
- Benchmark times move by a few percent between runs, so `bun run bench` is run twice (rule `bench-twice`)
- Before you write that a change fixes, breaks, or keeps something, in a changelog or a report, put the program in a file and run `bun run compare`. (rule `compare-before-claiming`)
- Cover every case of a new feature: each form it adds, each place the form can stand, and each existing feature it meets. (rule `cover-every-case`)
- Every exception in the interop grid is listed in `KNOWN`, and the record runs `bun run measure` to see that none is `NOT DOCUMENTED` (rule `grid-exceptions-documented`)
- Lion evaluates a program entirely in memory: no file of the core imports a module of the host, such as `node:fs`, or calls `fetch`, `require`, or `process` (rule `in-memory-evaluation`)
- Integrate a new feature deeply, so it works with every existing feature in plain code and in the logic layer. (rule `integrate-deeply`)
- Before you finish a change to the evaluator or the logic engine, run its properties once with a few thousand runs each, by raising `runs`, and then put the number back. (rule `many-runs-before-finishing`)
- AGENTS.md asks that every change to core be measured before it is done (rule `measure-every-change`)
- that the numbers go in the commit message also when they went up (rule `measurements-in-commit-message`)
- so a change brings a mutation and a property for each behavior it adds (rule `mutation-per-behavior`)
- **Never buy a lower number with a worse Lion.** (rule `never-buy-lower-number`)
- Do not write any file while `bun run mutate` runs, not even one outside the code (rule `no-edits-during-mutate`)
- that a new exception in the grid be fixed rather than added to `KNOWN` (rule `no-new-grid-exceptions`)
- Pay for it in the same change: find the rule that makes special cases redundant, and delete them. (rule `pay-for-what-you-add`)
- Leave Lion simpler than you found it, in its code and in its semantics, without removing a feature. (rule `reduce-complexity`)
- Each core commit since states its numbers, including the ones that grew (rule `report-what-measured`)
- Where an argument waits for a logic variable, the list waits with it, as a list written with `array/make` does, so the lambda gives in a rule, a query, or a `find` what it gives in plain code with the values in place. (rule `same-as-plain-code`)
- A generator can carry its own model (rule `generators-carry-models`)
- Patterns. A logic variable in a schema is its value once it is bound, and until then takes the value it meets. `schema/fits?`, the arguments of a relation call, both sides of `=`, and the element of `in` bind the variables of a record, a list, or a schema built by the `schema` functions: `["inbox", ["schema/open", {"type": "order", "id": "?id"}]]`, `["in", {"sku": "?sku", "qty": "?qty"}, "?lines"]`. `?_` fits any value and binds nothing. The goals of a rule give the same answers in any order. (rule `goal-order-independent`)
- An unbound string of the form `module/name` is an `UnboundNameError` when it can only have been meant as a name (rule `misspelled-names-are-errors`)
- Before 0.7.0 a record pattern in `match` fit any record that had its keys, whatever others it had (rule `record-patterns-by-keys` withdrawn)
- A record fits a record with the same keys, with values that fit, wherever a value is checked against a schema (rule `records-are-exact`)
- the schema of a relation's rows is the invariant a program could write by hand (rule `relation-schema-is-invariant`)
- `match`, the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`, the arguments of a relation call, and the relation option `{"schema": "Order"}` all ask through that rule. (rule `schemas-are-logic`)
- A logic variable in a schema is its value once bound and takes the value it meets until then, so `schema/fits?`, a relation call, `=`, and `in` bind the variables of a record, a list, or a built schema (rule `schemas-are-patterns`)

## 2026-11-12 — @lionlang/core 0.6.0, @lionlang/cli 0.5.0

Two rules now cover how plain code and the logic layer meet: whatever needs the value of a logic variable waits for it, and whatever needs the value of a goal asks it.

### Breaking

- `and` and `or` no longer evaluate the arguments after the one that decides them, which changes a program that relied on an error or a side effect there. (`and-after-false` is `not-evaluated`, was `evaluated`; `or-after-true` is `not-evaluated`, was `evaluated`)
- cond fails when it tests a relation goal. (`cond-relation-goal-condition` is `error`)
- A filter must be `true` or `false`, where a value such as a number used to pass as true (`filter-non-boolean` is `error`, was `truthy`)
- in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at (`cond-relation-goal-condition` is `asked`; `relation-goal-as-fact-argument` is `asked`; `relation-goal-as-function-argument` is `asked`; `relation-goal-as-in-operand` is `asked`; `relation-goal-as-match-value` is `asked`; `relation-goal-as-record-value` is `asked`; `relation-goal-as-unify-operand` is `asked`)
- A goal under `not` can join on variables of its own (`not-goal-unbound-variable` is `own-variable`)

### Added

- For hosts: `call` from `@lionlang/core/evaluation/special-forms/function` calls a Lion function from host code and gives its value, asking a goal the function returns. `WaitingError` is what it fails with when the value is not known yet. `@lionlang/core/logic/model` holds the engine, and `LionAskerService` from `@lionlang/core/services/asker` says who answers questions. (`@lionlang/core/logic/model` added; `LionAskerService` added; `WaitingError` added; `call` added)
- For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed. (`LogicForm` added; `isForm` added; `relationOf` added)
- `logicFunction` marks a host function that takes logic values as they are. (`logicFunction` added)
- `number/remainder`, `number/power`, `number/min`, `number/max`, `number/absolute`, `number/floor`, `number/ceiling`, and `number/round`. (`number/absolute` added; `number/ceiling` added; `number/floor` added; `number/max` added; `number/min` added; `number/power` added; `number/remainder` added; `number/round` added)
- `["find", template, goal]` returns the template's value for every match of the goal as a sorted list. (`find` added)
- The call in logic/terms is now invoke, and call in evaluation/special-forms/function calls a Lion function from host code. (`invoke` added)

### Removed

- For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed. (`Aggregate` removed; `Conjunction` removed; `Disjunction` removed; `Membership` removed; `Negation` removed; `RelationValue` removed; `Unification` removed; `isLogicTerm` removed; `isPureFunction` removed; `isRelationValue` removed; `markPure` removed; `relationInfo` removed)
- For hosts, in other modules: `keyColumns` and `MAX_LATTICE_ROUNDS` moved from `logic/database` to `logic/model`. `SpecialFormName` and `isSpecialFormName` moved from `analysis/analyze` to `schemas/evaluation`. `literalGoal` and the schemas for the cases of `cond`, the patterns of `match`, and the `snapshot` form are no longer exported. (`CondCaseSchema` removed; `MatchPatternSchema` removed; `SnapshotFormSchema` removed; `literalGoal` removed)
- isSymbolic, literalGoal, matchesAtom, queryOutputs, CondCaseSchema, MatchPatternSchema, and SnapshotFormSchema are removed. (`isSymbolic` removed; `matchesAtom` removed; `queryOutputs` removed)

### Changed

- Known arguments are values, variables that earlier goals bind, and values computed from them. (`goal-directed-query-argument-bound-by-unify` is `known`; `goal-directed-query-computed-argument` is `known`)
- Inside a rule only values and variables bound from facts count, so a rewritten rule never asks about values without end. (`goal-directed-rule-computed-argument` is `unknown`)
- a function is written under the name the environment gives it (`snapshot-rule-holding-function` is `written-by-environment-name`)
- a waiting `cond`, record, or lambda is written as its form (`snapshot-rule-holding-lambda` is `written-as-form`)
- Query answers and the rows rules derive must be JSON data (`derived-row-non-json` is `error`; `query-answer-non-json` is `error`)
- a number that is not finite fails at the function that made it instead of where it is used later (`non-finite-number-failure-point` is `function-that-made-it`)
- A query whose answer binds a variable to a function, which used to leave the variable out, now fails and shows the answer. (`query-answer-variable-bound-to-function` is `error`, was `variable-left-out`)
- Aggregates outside rule heads. As a whole argument of a rule head an aggregate still combines one value from each match. Anywhere else it combines a list once the list is known, so `["=", "?total", ["aggregate/sum", "?items"]]` works in a rule body. An aggregate of a `find` combines what the find found, so `["aggregate/count", ["find", "?c", ["parent", "?p", "?c"]]]` can be 0. An aggregate's argument can also be a constant, as in `["aggregate/sum", 1]`. (`aggregate-call-elsewhere` is `combines-list`; `aggregate-call-whole-head-argument` is `combines-matches`; `aggregate-constant-argument` is `allowed`; `aggregate-of-find` is `combines-find-list`)
- an aggregate of a `find` can count 0 (`aggregate-count-of-empty-find` is `zero`)
- an algorithm's input can be a variable that another goal binds (`algorithm-input-variable` is `runs-per-binding`)
- `else` is an ordinary string, and a string counts as true. (`cond-else` is `ordinary-string`; `cond-string-condition` is `true`)
- gives for each answer what plain code gives with the value in the variable's place (`expression-over-variable-vs-value` is `same`)
- a call that fails in a rule or query names itself and its values (`failed-call-in-rule-message` is `names-call-and-values`)
- A filter must be `true` or `false`. A goal such as `["number/add", "?x", 1]` used to pass as true; now the rule or query fails and shows the value. (`filter-non-boolean-message` is `shows-value`)
- A filter runs as soon as its variables are bound, and filters that are ready together run in the order written. (`filter-run-order` is `as-written`)
- Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results. (`func-partial-logic-variable-argument` is `waits`; `host-function-logic-variable-argument` is `waits`)
- calling it is calling that function with the first arguments filled in, so made from a relation, it builds goals. (`func-partial-of-relation` is `builds-goals`)
- A goal-directed query also never fails on a row it does not derive, where full evaluation would. (`goal-directed-vs-full-failure-on-underived-row` is `differs`)
- once an argument of `and` or `or` is a goal, they combine goals (`goal-in-and` is `kept`)
- A goal is also a value: `["=", "?ok", ["and", ["number/greaterThan", "?x", 0], ["number/lessThan", "?x", 10]]]` binds `?ok` to true or false. (`goal-without-relation-as-value` is `boolean-value`)
- For hosts: `call` from `@lionlang/core/evaluation/special-forms/function` calls a Lion function from host code and gives its value, asking a goal the function returns. `WaitingError` is what it fails with when the value is not known yet. `@lionlang/core/logic/model` holds the engine, and `LionAskerService` from `@lionlang/core/services/asker` says who answers questions. (`host-call-returned-goal` is `asked`; `host-call-value-not-known` is `waiting-error`)
- For hosts, in other modules: `keyColumns` and `MAX_LATTICE_ROUNDS` moved from `logic/database` to `logic/model`. `SpecialFormName` and `isSpecialFormName` moved from `analysis/analyze` to `schemas/evaluation`. `literalGoal` and the schemas for the cases of `cond`, the patterns of `match`, and the `snapshot` form are no longer exported. (`is-special-form-name-export-module` is `schemas-evaluation`, was `analysis-analyze`; `key-columns-export-module` is `logic-model`, was `logic-database`; `max-lattice-rounds-export-module` is `logic-model`, was `logic-database`; `special-form-name-export-module` is `schemas-evaluation`, was `analysis-analyze`)
- `cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call. (`lambda-passed-to-waiting-call` is `waits`; `logic-variable-nested-in-record` is `waits`)
- calls it with `call`, which gives the callback's value and lets the whole call wait when that value is not known yet (`list-function-host-callback` is `allowed`)
- Waiting. Every function waits when it is called with a logic variable and runs once the variable is bound: the whole standard library, host functions as they are, and `func/partial` results. `cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call. A rule can hold `["cond", [["number/greaterThan", "?x", 10], "big"], ["else", "small"]]` or the record `{"id": "?x", "twice": ["number/multiply", "?x", 2]}`, and gives for each answer what plain code gives with the value in the variable's place. `logicFunction` from `@lionlang/core/logic/terms` marks a host function that takes logic values as they are. (`logic-function-logic-variable-argument` is `passed-as-is`)
- Holds when the goal has no match. The goal can be any goal, with variables of its own; a boolean is negated. (`not-on-compound-goal` is `allowed`)
- Query answers must be JSON data. A variable bound to a function used to be left out of the answer; now the query fails and shows the answer. (`query-answer-non-json-message` is `shows-answer`)
- A lambda that calls itself by name is the exception: it looks its name up each time it runs, as it does outside of rules. (`recursive-lambda-name-in-rule` is `looked-up-each-run`)
- A lambda that branches or calls itself now gives the right answers on a logic variable. (`recursive-lambda-on-logic-variable` is `right-answers`)
- A relation goal has no value; it holds or not only as a goal of a rule or query. (`relation-goal-as-value` is `no-value`)
- Names are replaced by their values when the rule is written, also inside a waiting `cond` or lambda, so redefining a name later does not change the rule. (`rule-name-redefined-later` is `unchanged`)
- Functions run forward only: `["=", ["number/add", "?x", 1], 5]` does not solve for `?x`. (`unify-function-call-with-value` is `no-solve`)
- `"?_"` is anonymous: each occurrence is a separate variable, and it never appears in an answer. (`anonymous-variable-in-answer` is `never-appears`)
- What the database has derived still never changes an answer (`derived-rows-present-vs-absent-answers` is `same`)
- It can repeat a value, as `aggregate/collect` does; use `aggregate/unique` for distinct values. (`find-duplicate-values` is `kept`)
- `["find", template, goal]` returns the template's value for every match of the goal, as a sorted list: `["find", "?c", ["parent", "ada", "?c"]]` is `["ben", "cy"]`. It works in plain code and inside rules. The Fold Map editor and the site highlighter recognize the form. (`find-in-rule` is `allowed`; `fold-map-find-form` is `recognized`)
- `["find", template, goal]` returns the template's value for every match of the goal as a sorted list. (`find-result-order` is `sorted`)
- A `find` must bind every variable of its template that the rule around it does not. (`find-template-unbound-variable` is `error`)
- A rule cannot ask about a relation that depends on its own head. This is the rule against negation through recursion, and it now covers every question: a goal under `not`, a `find`, and a goal used as a value. (`find-through-recursion` is `error`; `relation-goal-as-value-through-recursion` is `error`)
- `[["func/partial", "number/subtract", 10], 3]` gives `7` (`func-partial-call` is `call-to-wrapped-function`)
- `define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around. (`goal-in-define` is `kept`; `goal-in-lambda` is `kept`)
- A relation goal given to a plain function, a record, `=`, `in`, or `fact` is asked. Before, a function or record was handed the goal itself, and `fact` refused it. `define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around. (`goal-in-not` is `kept`; `goal-in-or` is `kept`)
- Within a rule or query, a name is one variable, also inside the questions nested in it. (`nested-question-variable-name` is `same-variable`)
- A query that is not goal-directed derives only the relations it reads, instead of every relation that rules define. (`non-goal-directed-query-derivation` is `relations-read-only`, was `all-rule-relations`)
- plain code asks right away, goal-directed (`plain-code-question` is `asked-immediately`)
- a rule, query, invariant, or `find` asks for each answer when it runs (`question-in-rule` is `asked-per-answer`)
- A question gives in a rule what it gives in plain code with the rule's variables in place (`question-in-rule-vs-plain-code` is `same`)
- a relation is a predicate for `match` and for functions such as `array/map` (`relation-as-function-argument` is `predicate`; `relation-as-match-predicate` is `predicate`)
- A goal given to a host function is asked first, so the function receives `true` or `false`. (`relation-goal-as-host-function-argument` is `asked`)
- As a value, a goal is true when it has a match and false when it has none: in a cond condition, as an argument of a function, as an operand of = or in, as a value of a record, as an argument of fact, retract, or why, and as the value match looks at. (`relation-goal-as-retract-argument` is `asked`; `relation-goal-as-why-argument` is `asked`)
- as a value it is `true` when it has a match and `false` when it has none (`relation-goal-as-value` is `asked`)
- A snapshot cannot write a lambda that calls itself, or a function that the environment does not name and that is not a lambda. (`snapshot-rule-holding-recursive-lambda` is `error`; `snapshot-rule-holding-unnamed-function` is `error`)
- `@lionlang/cli` 0.5.0 bundles `@lionlang/core` 0.6.0. (`cli-0-5-0-bundled-core` is `core-0-6-0`)
- A program sees it when a <code>fact</code>, <code>retract</code>, or <code>why</code> written inside a rule, query, or <code>find</code> is given a question: those forms act right away, so they cannot wait. (`fact-in-rule-given-question` is `waiting-error`)

### Fixed

- `["=", 0, -0]` is `true`, since JSON writes both as `0` (`zero-equals-negative-zero` is `true`)
- `cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call. (`cond-on-logic-variable` is `waits`; `eval-of-logic-variable` is `waits`; `match-on-logic-variable` is `waits`)
- A `cond`, `match`, or lambda that branched on a logic variable ran before the variable had a value, so it took the same branch for every answer: `["cond", [["number/greaterThan", "?x", 10], "big"], ["else", "small"]]` in a rule head gave `"big"` for 1, and a snapshot saved the rule with `"big"` in place of the `cond`. `eval` of a logic variable returned the variable. These forms now wait. (`lambda-branching-on-logic-variable` is `right-answers`, was `ran-early`; `snapshot-rule-holding-cond` is `written-as-form`, was `branch-value`)
- `match` read a fallback written as a two-item call, such as `["mk", 10]`, as one more pattern. (`match-two-item-fallback` is `fallback`, was `pattern`)
- A query that held `false` and the `"order"` option failed with "Cannot order by" instead of returning no answers. (`query-false-with-order-option` is `no-answers`, was `error`)
- A snapshot wrote a function under the name the program called it by, such as a name bound with `define`, which is not there when the snapshot loads. It now writes the name the environment gives the function. (`snapshot-function-name` is `environment-name`, was `program-name`)

### Documentation

- the docs explain the rules features share on a page of their own (`docs-consistent-semantics-page` added)
- `["find", template, goal]` returns the template's value for every match of the goal, as a sorted list: `["find", "?c", ["parent", "ada", "?c"]]` is `["ben", "cy"]`. It works in plain code and inside rules. The Fold Map editor and the site highlighter recognize the form. (`site-highlight-find-form` is `recognized`)
- The docs have a new guide, [Use answers as values](https://lionlang.dev/docs.html#ask-questions), a step in the family tree tutorial that collects answers with `find`, and reference sections for waiting and asking. (`docs-family-tree-find-step` added; `docs-guide-use-answers-as-values` added; `docs-reference-asking` added; `docs-reference-waiting` added)

### Decided

- Values computed by functions never drive the rewrite inside a rule, so it still finishes. (`rule-computed-values-in-rewrite`: `never-drive` over `drive-rewrite`)
- Lion's features and semantics are designed by the principle of least astonishment (`feature-design-principle`: `least-astonishment`)
- Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. (`javascript-json-disagreement`: `follow-json` over `follow-javascript`)
- An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list. (`object-get-missing-key`: `null` over `undefined`)
- For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed. (`aggregate-representation`: `waiting-call` over `aggregate-class`; `logic-form-classes`: `one-logic-form-class` over `class-per-form`; `which-functions-wait`: `every-function` over `pure-functions-only`)
- `and` and `or` stop at the first argument that decides them, as in Scheme, so `["and", false, ["number/divide", 1, 0]]` is `false`. (`and-or-evaluation`: `short-circuit` over `evaluate-all`)
- A filter that is not true or false is an error instead of being read as truthy. (`filter-truthiness`: `strict-boolean` over `truthy`)
- the evaluator and the analyzer share one table of special forms (`special-form-table`: `shared-by-evaluator-and-analyzer`)
- It derives a relation's rows the first time something reads them and keeps them until a fact or rule changes, so a query that is not goal-directed derives only the relations it reads. (`engine-derivation`: `on-demand-per-relation` over `all-relations`)
- Anywhere else it is asked: as a value it is `true` when it has a match and `false` when it has none (`goal-as-value`: `asked` over `goal-itself`)

### Rules

- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (rule `asking-rule`)
- Example-based unit tests with fixed inputs, as AGENTS.md showed before (rule `example-based-tests` withdrawn)
- Like every library function, each waits for a logic variable and refuses a call with another number of arguments. (rule `waiting-rule`)
- Nothing is guessed at: a filter must be true or false, and the rows a rule derives and the answers a query gives must be data, JSON values and [unknowns](#existential-rules). (rule `nothing-is-guessed`)
- Only functions marked pure waited for a logic variable (rule `pure-functions-wait` withdrawn)
- In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question. (rule `question-variables-scoped`)
- A rule cannot ask about a relation that depends on its own head. This is the rule against negation through recursion, and it now covers every question: a goal under `not`, a `find`, and a goal used as a value. (rule `stratified-negation` withdrawn)
- The rule against negation through recursion now covers every question. (rule `stratified-questions`)
- the changelog lists what changed since 0.5.0, each line checked by running the same program on both versions (rule `changelog-checked-by-running`)

## 2026-11-11 — @lionlang/core 0.5.0, @lionlang/cli 0.4.0

### Breaking

- An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list. (`object-get-missing-key` is `null`)
- Programs that relied on `Infinity`, `undefined`, or `value/object?` of a list behave differently. (`value-object-list` is `false`, was `true`)

### Added

- The docs page is built from one fragment per document (`build-docs` added)
- AGENTS.md and the new CLAUDE.md ask for property-based tests and for the principle of least astonishment when designing features and semantics. (`claude-md` added)
- `["invariant", goal, {"assert": "none"}]` keeps a query assertion in the database (`invariant` added)
- fails with the new `ArithmeticError` (`ArithmeticError` added)

### Changed

- A rule or invariant counts as one the database holds when a snapshot would write it the same way. (`rule-identity` is `snapshot-form`)
- invariants are saved after the rules (`snapshot-invariants-position` is `after-rules`)
- Several facts that only make sense together go in one `fact` form, and each later form is checked against the result. (`begin-forms-invariant-check` is `each-separately`)
- A program that fails, such as one that would break an [invariant](#invariants) saved in the file, leaves the file as it was. (`cli-database-failed-program` is `file-unchanged`)
- they are saved in snapshots after the rules and enforced by `lion --database` (`cli-database-invariants` is `enforced`)
- `@lionlang/cli` 0.4.0 bundles `@lionlang/core` 0.5.0, so `lion --database` keeps invariants and one copy of each rule, and its errors say what went wrong. (`cli-database-rerun-setup` is `one-copy`; `cli-0-4-0-bundled-core` is `core-0-5-0`; `cli-database-file-invariants` is `kept`)
- The core build now leaves tests/ folders out of the published package. (`core-package-tests-folders` is `excluded`)
- a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was (`fact-breaking-invariant` is `no-change`; `invariant-check-error` is `change-undone`)
- leaves the database exactly as it was, facts in the same order (`failed-change-fact-order` is `preserved`)
- Invariants. `["invariant", goal, {"assert": "none"}]` keeps a query assertion in the logic database: the goal must have no answers, or with `"some"` at least one, now and after every later change. Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes, and a form that breaks one fails and leaves the database exactly as it was, facts in the same order. Invariants are answered the way queries are, saved in snapshots after the rules, and enforced by `lion --database`. The Fold Map editor and the site highlighter recognize the form. (`fold-map-invariant-form` is `recognized`)
- Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes (`invariant-check-timing` is `after-whole-form`; `invariant-checked-on-change` is `every-fact-retract-rule-form`)
- Invariants are answered the way queries are, with goal-directed rewriting, aggregates, and graph algorithms (`invariant-evaluation` is `like-queries`)
- Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion (`invariant-failure-message` is `same-as-query-assertion`)
- the goal must have no answers, or with `"some"` at least one, when it is added and after every later change (`invariant-not-holding-when-added` is `error`)
- Like rules, they cannot be removed. (`invariant-removal` is `impossible`; `rule-removal` is `impossible`)
- Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing (`re-add-invariant` is `no-change`)
- so `["limit", "k"]` with `k` bound to 3 is the same rule as `["limit", 3]` (`rule-name-vs-bound-value` is `same-rule`)
- while the variable `"?x"` and the string `["quote", "?x"]` differ. (`rule-variable-vs-quoted-string` is `different-rules`)
- `in`, `snapshot`, and `invariant` are reserved names, like the other special forms. (`special-form-name-as-identifier` is `reserved`)
- Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with `ArithmeticError` instead of returning `Infinity` or `NaN`, which JSON cannot hold. This covers `number/add`, `number/subtract`, `number/multiply`, and `number/divide`, and `aggregate/sum` and `aggregate/mean` on a list. (`aggregate-mean-non-finite` is `error`)
- this covers `number/add`, `number/subtract`, `number/multiply`, and `number/divide`, and `aggregate/sum` and `aggregate/mean` on a list (`aggregate-sum-non-finite` is `error`)
- `object/get-method`, `object/get-method-path`, and `object/call-method-path` work on any value except `null`, as `object/call-method` does. (`method-function-on-non-object-value` is `works`)
- Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError` (`number-overflow` is `error`)
- `string/startsWith`, `string/endsWith`, `string/includes`, and `string/indexOf` take the text first, as the README documented and as the rest of the library does; they read their arguments the other way around before. `string/indexOf` returns a number, or `-1`. (`string-endsWith-argument-order` is `text-first`, was `search-first`; `string-includes-argument-order` is `text-first`, was `search-first`; `string-indexOf-argument-order` is `text-first`, was `search-first`; `string-indexOf-missing` is `minus-one`; `string-startsWith-argument-order` is `text-first`, was `search-first`)
- Biome leaves the content fragments and the generated page alone, so formatting never reflows example code. (`biome-docs-content` is `ignored`)

### Fixed

- Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing (`re-add-rule` is `no-change`, was `added-again`)
- a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was (`retract-with-invalid-fact` is `no-change`, was `partial-removal`)
- An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list. (`array-head-empty-list` is `null`)
- `array/head` and `array/tail` crashed on an empty list; they return `null` and `[]`. (`array-tail-empty-list` is `empty-list`, was `crash`)
- `func/apply` returned an Effect that never ran instead of the function's result. (`func-apply-result` is `function-result`, was `unrun-effect`)
- `object/call-method` on `null` crashed with a `TypeError`; it fails with `NotAnObjectError`. (`method-function-on-null` is `error`, was `crash`)
- `@lionlang/cli` 0.4.0 bundles `@lionlang/core` 0.5.0, so `lion --database` keeps invariants and one copy of each rule, and its errors say what went wrong. (`object-error-message` is `descriptive`, was `generic`)
- `string/indexOf` returned an Effect `Option` instead of a number. (`string-indexOf-result` is `number`, was `effect-option`)

### Documentation

- the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id (`docs-example-too-slow` is `build-fails`; `docs-example-unexpected-error` is `build-fails`; `docs-link-to-missing-id` is `build-fails`)
- The site-runtime tests fail when `docs.html` is not what its fragments build (`docs-page-out-of-date` is `tests-fail`)
- Invariants. `["invariant", goal, {"assert": "none"}]` keeps a query assertion in the logic database: the goal must have no answers, or with `"some"` at least one, now and after every later change. Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes, and a form that breaks one fails and leaves the database exactly as it was, facts in the same order. Invariants are answered the way queries are, saved in snapshots after the rules, and enforced by `lion --database`. The Fold Map editor and the site highlighter recognize the form. (`site-highlight-invariant-form` is `recognized`)
- [lionlang.dev/docs.html](https://lionlang.dev/docs.html): 35 documents organized by the Diátaxis framework into tutorials, how-to guides, reference, and explanation, covering every form, function, command, and semantic of Lion. Its 110 live examples run on the evaluator, and the page's build writes each example's real result and fails on an unexpected error or a broken link, so the docs cannot drift from Lion. (`docs-page-coverage` is `every-feature`; `docs-page` added)
- The worker's evaluation and formatting move to src/evaluate.ts, shared by the worker and the build, so published results match the page. (`docs-published-results` is `match-page`)
- Without JavaScript every document shows. (`docs-without-javascript` is `every-document-shown`)

### Decided

- Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result (`docs-example-results`: `run-real-core` over `typed-results`)
- A change to the logic database is all or nothing (`database-change-atomicity`: `all-or-nothing` over `partial`)
- One form keeps the rule simple, lets facts that only make sense together go in a single `fact` form, and checks each later form against the result. (`database-change-unit`: `form` over `run`)
- Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion (`invariant-syntax`: `query-assert-option`)
- Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError` (`non-finite-arithmetic`: `arithmetic-error` over `infinity-or-nan`)
- `string/startsWith`, `string/endsWith`, `string/includes`, and `string/indexOf` take the text first, as the README documented and as the rest of the library does; they read their arguments the other way around before. `string/indexOf` returns a number, or `-1`. (`string-argument-order`: `text-first` over `search-first`)
- [lionlang.dev/docs.html](https://lionlang.dev/docs.html): 35 documents organized by the Diátaxis framework into tutorials, how-to guides, reference, and explanation, covering every form, function, command, and semantic of Lion. Its 110 live examples run on the evaluator, and the page's build writes each example's real result and fails on an unexpected error or a broken link, so the docs cannot drift from Lion. (`docs-organization`: `diataxis`)

### Rules

- keep equivalent programs equivalent, such as a program and its snapshot or goal-directed and full evaluation (rule `equivalent-programs-equivalent`)
- A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is. (rule `all-or-nothing-changes`)
- The fixes that made the standard library follow JSON each have a property written first and confirmed to fail (rule `bugs-become-properties`)
- Describe each feature's semantics in the README, including what it does alongside the features it touches, and use it in an example in the docs (rule `document-feature-combinations`)
- point out surprising behavior and fix it instead of building on it (rule `dont-build-on-surprises`)
- Every test file of the core writes its tests with @effect/vitest (rule `effect-vitest-properties`)
- Shape generators so they reach the interesting cases, then confirm they do. (rule `generators-reach-interesting-cases`)
- adding what the database already holds changes nothing (rule `idempotent-additions`)
- ask what someone who already knows Lion would expect it to do, on its own and combined with every existing feature, and make it do that (rule `least-astonishment`)
- When a feature needs a rule, follow the rule a similar feature already has, and when that rule falls short, change it for every feature at once (rule `one-rule-everywhere`)
- State the behavior users expect as a property and test it (rule `pin-expectations-as-properties`)
- each property must be shown to fail when the code it covers is broken (rule `properties-can-fail`)
- When a property rarely reaches its interesting cases, raise its runs with the fourth argument (rule `raise-runs-for-rare-cases`)
- Equality rules: a rule's head can be `["=", a, b]`, which says the two are one value whenever the body holds. While Lion derives the relations its body reads, an unknown a rule invented there takes the value on the other side, by the rule keys follow, so `["rule", ["=", "?m1", "?m2"], ["twin", "?a", "?b"], ["mother", "?a", "?m1"], ["mother", "?b", "?m2"]]` gives twins one mother. The rule holds as the invariant `["and", goal, ..., ["not", ["=", a, b]]]` too, so a rule that does not hold is not added and a change that leaves two different known values under it is refused, in an invariant's words. Lion follows each invented value through the columns of the rules, and the relations of a rule that invents an unknown an equality rule can meet are derived together with every relation the equality rule reads, so the unknown can pass through any number of derived relations first: with `["rule", ["listed", "?c", "?m"], ["mother", "?c", "?m"]]`, the rule `["rule", ["=", "?m", "?n"], ["listed", "?c", "?m"], ["birth", "?c", "?n"]]` makes ben's unknown mother the one his birth record names. A question about those relations, such as a goal under `not`, would go through recursion, and is refused when the rule is added, whatever the facts, with the message any such question gets: `Rule [...] asks about "private", which depends on "listed". A question, such as a goal under "not", cannot go through recursion.` A question about columns no invented value reaches is allowed. A head can join relation calls and `=` with `and`. (rule `reuse-what-exists`)
- A domain's generators live in a module next to its tests (rule `shared-generators`)
- checks behavior against something independent of the code under test: a simpler model, a round trip such as save, load, and save again, or an equivalence such as two ways of computing the same answer (rule `test-against-independent-model`)
- Walk through the combinations (rule `walk-through-combinations`)
- Standard library functions that mirror a JavaScript operation must agree (rule `stdlib-agrees-with-javascript`)
- `string/startsWith`, `string/endsWith`, `string/includes`, and `string/indexOf` take the text first, as the README documented and as the rest of the library does; they read their arguments the other way around before. `string/indexOf` returns a number, or `-1`. (rule `subject-first`)
- `docs/docs.html` is what the docs build writes from the fragments and the core, as `bun run --cwd packages/site-runtime docs --check` says (rule `rebuild-docs-after-change`)

## 2026-11-10 — @lionlang/core 0.4.0, @lionlang/cli 0.3.0

### Added

- lionlang.dev loads its scripts, stylesheet, highlighter, and evaluator worker with a `?v=` hash of the site's assets. Before, a visitor whose browser had cached the previous release's worker saw the new logic examples fail with `InvalidFunctionCallError`. `bun run --cwd packages/site-runtime stamp` updates the hash (the site-runtime build runs it), and CI checks it. (`site-runtime-stamp` added)
- Aggregates in rule heads. `["rule", ["spend", "?c", ["aggregate/sum", "?amount"]], ["order", "?_", "?c", "?amount"]]` groups matches by the head's other columns and combines each group. The new `aggregate` module has `count`, `countUnique`, `sum`, `mean`, `min`, `max`, `collect`, and `unique`; called on a plain list, each combines the list right away. Aggregation is stratified like negation, and `why` lists the matches behind an aggregated fact. lionlang.dev has a live Aggregates card. (`aggregate/collect` added; `aggregate/count` added; `aggregate/countUnique` added; `aggregate/max` added; `aggregate/mean` added; `aggregate/min` added; `aggregate/sum` added; `aggregate/unique` added; `site-card-aggregates` added)
- `aggregate/min`, `aggregate/max`, and the new `aggregate/shortest` and `aggregate/union` are lattice aggregates: a group's value only moves one way as matches arrive (`aggregate/shortest` added; `aggregate/union` added)
- lionlang.dev has a live Shortest distances card (`site-card-shortest-distances` added)
- Query options. `["query", goal, {"order": ["-points", "player"], "offset": 10, "limit": 5, "assert": "some"}]` sorts answers by one or more variables (a leading `-` for descending), pages them, and can assert that a query has some answers or none. Values sort in a fixed order across types, and unknown options or variables are reported. lionlang.dev has a live Order and limit card. (`query-option-assert` added; `query-option-limit` added; `query-option-offset` added; `query-option-order` added; `site-card-order-and-limit` added)
- `["in", element, list]` binds a variable to each item of a list, or tests membership once the element is bound, so rules can use list values stored in facts or computed from other variables. Without logic variables it is plain membership. New `array/range` makes a list of whole numbers. The Fold Map editor and the site highlighter recognize `in`. lionlang.dev has a live Lists with in card. (`array/range` added; `in` added; `site-card-lists-with-in` added)
- Graph algorithms as goals. The new `graph` module has `shortestPath` (Dijkstra, with optional weights), `pageRank`, `components`, `stronglyConnected`, and `topologicalOrder`. `["graph/pageRank", "edge", "?node", "?rank"]` builds a goal over a computed relation that runs once its input relation is complete, so its rows work in queries, rules, `not`, and aggregates, and `why` marks them as computed. Hosts can add their own with `defineAlgorithm` from `@lionlang/core/logic/algorithms`. lionlang.dev has a live Graph algorithms card. (`defineAlgorithm` added; `graph/components` added; `graph/pageRank` added; `graph/shortestPath` added; `graph/stronglyConnected` added; `graph/topologicalOrder` added; `site-card-graph-algorithms` added)
- `new LogicDatabase({ goalDirected: false })` turns it off (`goal-directed-option` added)
- Goal-directed queries. A query that gives a rule-defined relation a known argument, such as `["path", "a", "?to"]`, now runs a magic-sets rewrite of the rules, so evaluation derives only the facts the query can reach instead of every fact the program implies. A query along a 3,000-node chain that would otherwise derive about 4.5 million paths returns in milliseconds. Aggregated, computed, and negated relations are still computed in full, answers match full evaluation, and `new LogicDatabase({ goalDirected: false })` turns the rewrite off. lionlang.dev has a live Goal-directed queries card. (`site-card-goal-directed-queries` added)
- A record after the columns gives a relation a key (`relation-option-key` added)
- Keyed relations. `["relation", "order", ["id", "status"], {"key": ["id"]}]` holds at most one row per key: a fact whose key is already present replaces the old row, keys can span several columns, and rules that derive two rows for one key fail with an error that names both rows. Redeclaring a relation must repeat its key. The Fold Map editor labels keyed relations. lionlang.dev has a live Keys and upserts card. (`site-card-keys-and-upserts` added)
- `lion program.json --database store.json` loads a snapshot file, runs the program, and saves it back (`cli-database-flag` added)
- `saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript (`loadDatabase` added; `saveDatabase` added)
- Snapshots. `["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database, quoting strings that would load as something else. `saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript, and a database passed to `run` now binds its relations by name, so later runs can query them without declaring them again. The Fold Map editor and the site highlighter recognize `snapshot`. lionlang.dev has a live Snapshots card. (`site-card-snapshots` added)
- `["snapshot"]` returns a Lion program (`snapshot` added)

### Changed

- recursion through one stops when no value improves or fails with an error after 10,000 rounds (`lattice-recursion-still-improving` is `error`)
- with an error that suggests computing the value in a non-recursive rule or aggregating it with a lattice aggregate (`recursive-computed-value-error-hint` is `non-recursive-rule-or-lattice-aggregate`)
- The head variables of a recursive rule must come from facts (`recursive-rule-head-variable-source` is `facts`)
- aggregating it with a lattice aggregate, which may compute its value while recursing (`recursive-rule-lattice-aggregate-computed-value` is `allowed`)
- Values that come from facts are fine, so `["=", "?m", "?to"]` with `?to` from a relation still works in a recursive rule. (`recursive-rule-unify-from-fact-value` is `allowed`)
- lionlang.dev loads its scripts, stylesheet, highlighter, and evaluator worker with a `?v=` hash of the site's assets. Before, a visitor whose browser had cached the previous release's worker saw the new logic examples fail with `InvalidFunctionCallError`. `bun run --cwd packages/site-runtime stamp` updates the hash (the site-runtime build runs it), and CI checks it. (`site-runtime-build-runs-stamp` is `runs`)
- A group exists only when something matches, so a count is never `0`. (`aggregate-count-empty-group` is `no-group`)
- Aggregates in rule heads. `["rule", ["spend", "?c", ["aggregate/sum", "?amount"]], ["order", "?_", "?c", "?amount"]]` groups matches by the head's other columns and combines each group. The new `aggregate` module has `count`, `countUnique`, `sum`, `mean`, `min`, `max`, `collect`, and `unique`; called on a plain list, each combines the list right away. Aggregation is stratified like negation, and `why` lists the matches behind an aggregated fact. lionlang.dev has a live Aggregates card. (`aggregate-in-rule-head` is `groups-by-other-columns`; `aggregate-on-plain-list` is `combines-list`; `why-aggregated-fact` is `lists-matches`)
- A match that several alternatives of one `or` find counts once, and separate rules for the same relation add up. (`aggregate-match-found-by-several-or-alternatives` is `counts-once`; `aggregate-separate-rules-same-relation` is `add-up`)
- (`mean` of nothing is `null`) (`aggregate-mean-empty` is `null`)
- expects all numbers or all strings, but found (`aggregate-min-mixed-types` is `error`)
- aggregation is stratified like negation: it cannot go through recursion, every rule for an aggregated relation must aggregate the same way, and aggregated relations cannot also have facts (`aggregated-relation-facts` is `error`; `aggregated-relation-rules-aggregate-differently` is `error`)
- Logic variables must be direct arguments, not nested inside arrays or records (`logic-variable-nested-in-array` is `error`; `logic-variable-nested-in-record` is `error`)
- For `min`, `max`, and `shortest`, it explains the one match that produced the value, the least where several did. (`why-aggregate-min-max-fact` is `producing-match`)
- `aggregate/shortest` breaks ties by the smaller value, so results never depend on match order (`aggregate-shortest-tie` is `smaller-value`)
- Every relation in a cycle through an aggregate must aggregate, so a replaced value never strands rows derived from it (`lattice-cycle-non-aggregating-relation` is `error`)
- Each group keeps its best value, and rounds re-run the rules on rows that improved until nothing improves (`lattice-group-value` is `keeps-best`)
- A recursive rule can aggregate with them and compute the aggregated value (`recursive-rule-aggregate-min` is `allowed`)
- Other aggregates still cannot recurse (`recursive-rule-aggregate-sum` is `error`)
- every relation in a cycle through an aggregate must aggregate, so a replaced value never strands rows derived from it; other aggregates still cannot recurse, and computed group columns still cannot recurse (`recursive-rule-computed-group-column` is `error`)
- `why` explains a minimum with the chain that produced it (`why-lattice-minimum` is `producing-chain`)
- Without `"order"`, answers come in the order they are found (`query-answer-order-without-order-option` is `found-order`)
- Query options. `["query", goal, {"order": ["-points", "player"], "offset": 10, "limit": 5, "assert": "some"}]` sorts answers by one or more variables (a leading `-` for descending), pages them, and can assert that a query has some answers or none. Values sort in a fixed order across types, and unknown options or variables are reported. lionlang.dev has a live Order and limit card. (`query-assert-none-with-answers` is `error`; `query-assert-some-no-answers` is `error`; `query-order-leading-minus` is `descending`; `query-order-unknown-variable` is `error`; `query-unknown-option` is `error`)
- The assertion sees every answer, before `offset` and `limit`. (`query-assert-scope` is `before-offset-and-limit`)
- A leading `-` sorts that variable in descending order, and the `?` is optional. (`query-order-question-mark` is `optional`)
- Values sort in a fixed order across types: `null`, booleans, numbers, strings, arrays, records, then [unknowns](#existential-rules). (`sort-order-across-types` is `null-booleans-numbers-strings-arrays-records`)
- expect(yield* run(["array/range", 2, 5], stdlib)).toEqual([2, 3, 4]); (`array-range-end` is `exclusive`)
- expect(yield* run(["array/range", 5, 2], stdlib)).toEqual([]); (`array-range-start-after-end` is `empty-list`)
- at most 1000000 numbers (`array-range-too-long` is `error`)
- `["in", element, list]` binds a variable to each item of a list, or tests membership once the element is bound, so rules can use list values stored in facts or computed from other variables. Without logic variables it is plain membership. New `array/range` makes a list of whole numbers. The Fold Map editor and the site highlighter recognize `in`. lionlang.dev has a live Lists with in card. (`fold-map-in-form` is `recognized`; `in-bound-element` is `membership-test`; `in-unbound-element` is `binds-each-item`; `in-without-logic-variables` is `membership`)
- A list that repeats an item binds it once. (`in-duplicate-items` is `binds-once`)
- the list must be bound first; duplicate items bind once; a value that is not a list is reported (`in-non-list` is `error`)
- The list must be bound before `in` runs. (`in-unbound-list` is `error`)
- Inputs such as `start` must be values when the goal is built. (`algorithm-input-variable` is `error`)
- A computed relation cannot have facts or rules of its own, and it cannot be part of a recursive cycle. (`computed-relation-facts` is `error`; `computed-relation-in-recursive-cycle` is `error`; `computed-relation-rules` is `error`)
- Graph algorithms as goals. The new `graph` module has `shortestPath` (Dijkstra, with optional weights), `pageRank`, `components`, `stronglyConnected`, and `topologicalOrder`. `["graph/pageRank", "edge", "?node", "?rank"]` builds a goal over a computed relation that runs once its input relation is complete, so its rows work in queries, rules, `not`, and aggregates, and `why` marks them as computed. Hosts can add their own with `defineAlgorithm` from `@lionlang/core/logic/algorithms`. lionlang.dev has a live Graph algorithms card. (`graph-algorithm-call` is `goal`; `graph-algorithm-run-time` is `after-input-complete`; `why-computed-row` is `marked-computed`)
- Components are named after their smallest node, and ties go to the smaller value, so results never depend on the order facts were added. (`graph-algorithm-tie` is `smaller-value`; `graph-components-naming` is `smallest-node`)
- without one, every edge costs 1. (`graph-shortestPath-unweighted-edge-cost` is `one`)
- Positions from 0 in a topological order, or an error that names a cycle. (`graph-topologicalOrder-cycle` is `error`)
- Relations that are aggregated, computed by an algorithm, or negated, and what they depend on, are computed in full first. (`goal-directed-aggregated-relation` is `computed-in-full`)
- Answers can come in a different order, so the `"order"` query option is the way to fix one. (`goal-directed-answer-order` is `may-differ`)
- with a known start, recursion on the left asks only about that start, while recursion on the right asks about every node the paths pass through (`goal-directed-left-recursion-known-start` is `asks-start-only`; `goal-directed-right-recursion-known-start` is `asks-every-node`)
- such an argument now counts as unknown (`goal-directed-non-json-argument-known` is `unknown`)
- known arguments are values or variables bound by earlier relation goals; values computed by functions never drive the rewrite, so it still finishes (`goal-directed-query-computed-argument` is `unknown`)
- rewritten models are cached per query until a fact or rule changes; new LogicDatabase({ goalDirected: false }) turns the rewrite off (`goal-directed-rewrite-cache` is `per-query-until-change`)
- The rewrite changes how much is computed, never what the answers are (`goal-directed-vs-full-answers` is `same`)
- Recursive rules run faster: each semi-naive round starts its join from the tuples that are new, relation indexes are kept up to date instead of rebuilt after every new tuple, and `in` tests membership with a lookup. A 3,000-step chain query went from about 9 seconds to about 100 ms. `why` explanations keep their premises in rule order. (`in-membership-test-method` is `lookup`; `relation-index-new-tuple` is `updated-in-place`, was `rebuilt`; `semi-naive-round-join-start` is `new-tuples`; `why-premise-order` is `rule-order`)
- Keyed relations. `["relation", "order", ["id", "status"], {"key": ["id"]}]` holds at most one row per key: a fact whose key is already present replaces the old row, keys can span several columns, and rules that derive two rows for one key fail with an error that names both rows. Redeclaring a relation must repeat its key. The Fold Map editor labels keyed relations. lionlang.dev has a live Keys and upserts card. (`fold-map-keyed-relation` is `labeled`)
- A fact whose key is already present replaces the old row, like an upsert (`keyed-relation-fact-existing-key` is `replaces`)
- when one `fact` form repeats a key the last row wins (`keyed-relation-repeated-key-in-one-fact-form` is `last-wins`)
- `retract` still removes a row only when every column matches. (`keyed-relation-retract-partial-match` is `no-change`)
- Rules may derive rows of a keyed relation, but two different rows with one key are an error that names both, in goal-directed queries too. (`keyed-relation-rules-derive-conflicting-rows` is `error`)
- Relation indexes drop deleted rows in place instead of being rebuilt. (`relation-index-deletion` is `in-place`, was `rebuild`)
- A key can span several columns, and a single column can be written without the list. (`relation-key-several-columns` is `allowed`; `relation-key-single-column-without-list` is `allowed`)
- Declaring a relation again, for example in a later run that shares the database, must repeat its columns and key. (`relation-redeclared-differently` is `error`)
- An unknown relation option is reported with the relation's options, `"key"` and `"schema"`. (`relation-unknown-option` is `error`)
- `lion program.json --database store.json` loads a logic database from a snapshot file, runs the program against it, and saves it back, one form and one fact per line. (`cli-database-file-after-run` is `saved-back`)
- one form and one fact per line (`cli-database-file-format` is `one-form-and-fact-per-line`)
- A file that does not exist yet starts empty. (`cli-database-missing-file` is `starts-empty`)
- The database's relations and schemas are bound by name in every run that uses it, unless the environment binds the same name. (`database-relation-name-vs-environment-binding` is `environment-wins`)
- Snapshots. `["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database, quoting strings that would load as something else. `saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript, and a database passed to `run` now binds its relations by name, so later runs can query them without declaring them again. The Fold Map editor and the site highlighter recognize `snapshot`. lionlang.dev has a live Snapshots card. (`fold-map-snapshot-form` is `recognized`)
- A database passed to `run` binds its relations by name, so later runs query them without declaring them again. (`run-database-relations-bound-by-name` is `bound`)
- and so are lists and records (`snapshot-lists-and-records` is `quoted`)
- rules are written from their evaluated goals, so aggregates, in, =, not, or, and algorithm goals round-trip; rules holding functions fail with an error (`snapshot-rule-holding-function` is `error`)
- A name like `budget` in a rule appears as its value (`snapshot-rule-name` is `written-as-value`)
- Rules are written from their evaluated goals, so aggregates, `in`, `=`, `not`, `or`, and algorithm goals round-trip. (`snapshot-rule-round-trip` is `round-trips`)
- Strings that would load as something else, such as relation names, bound names, namespaced names, and `?names`, are written inside `quote` (`snapshot-string-that-loads-as-something-else` is `quoted`)

### Fixed

- A visitor with the 0.2.0 worker cached saw the new logic examples fail with `InvalidFunctionCallError`, which is why the asset URLs carry a version (`site-cached-worker-with-new-page` is `never-paired`, was `invalid-function-call-error`)
- A 3,000-answer query hit the 1.5 second limit until the worker stopped yielding to the scheduler (`site-worker-scheduler-yield` is `prevented`)
- A rule that breaks this is rejected when it is added (`recursive-rule-computed-value-through-in` is `error`; `recursive-rule-computed-value-through-unify` is `error`)
- A goal-directed query whose argument was not JSON data, such as a relation name that evaluates to the relation itself, failed with "not JSON data" instead of finding no answers. Found by comparing goal-directed and full evaluation on 2,000 generated programs. (`goal-directed-non-json-argument` is `no-answers`, was `error`)

### Documentation

- the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples (`site-asset-urls` is `hash-versioned`)
- the goal-directed card was rewritten with left recursion after its first version timed out (`site-goal-directed-example-right-recursive` is `timed-out`)
- `["in", element, list]` binds a variable to each item of a list, or tests membership once the element is bound, so rules can use list values stored in facts or computed from other variables. Without logic variables it is plain membership. New `array/range` makes a list of whole numbers. The Fold Map editor and the site highlighter recognize `in`. lionlang.dev has a live Lists with in card. (`site-highlighter-in-form` is `recognized`)
- Snapshots. `["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database, quoting strings that would load as something else. `saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript, and a database passed to `run` now binds its relations by name, so later runs can query them without declaring them again. The Fold Map editor and the site highlighter recognize `snapshot`. lionlang.dev has a live Snapshots card. (`site-highlighter-snapshot-form` is `recognized`)

### Decided

- the goal-directed card was rewritten with left recursion after its first version timed out (`goal-directed-example-recursion`: `left-recursion` over `right-recursion`)
- the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples (`site-asset-caching`: `hash-versioned-urls` over `plain-urls`)
- The head variables of a recursive rule must come from facts: bound by a relation goal, or by `=` or `in` from such variables or from plain values. (`termination-check`: `no-computed-values-in-recursion` over `head-only-check`)
- aggregation is stratified like negation: it cannot go through recursion, every rule for an aggregated relation must aggregate the same way, and aggregated relations cannot also have facts (`aggregation-through-recursion`: `never`)
- Recursion may aggregate only through lattice aggregates, whose values move one way (`aggregation-through-recursion`: `lattice-aggregates-only` over `never`, `any-aggregate`, was `never`)
- Lion rewrites the rules with the magic-sets technique (`query-evaluation`: `goal-directed-magic-sets` over `full-bottom-up`)
- A fact whose key is already present replaces the old row, like an upsert (`keyed-relation-fact-semantics`: `upsert` over `add-row-beside`)
- `["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database. (`database-save-format`: `lion-program`)
- The live examples on lionlang.dev spent most of a long evaluation idle: the evaluator yielded to the browser scheduler every few thousand steps, and each yield waited on a clamped `setTimeout`. The site worker no longer yields, since the page already stops runaway programs, so a 3,000-answer logic query in the browser went from about 1.8 s (past the 1.5 s limit) to about 150 ms. (`site-worker-scheduler`: `prevent-scheduler-yield` over `yield-to-scheduler`)

### Rules

- a value that grows along a recursion, such as a distance, is computed with a lattice aggregate (rule `lattice-recursion`)
- The site's asset stamps are current, as `bun run --cwd packages/site-runtime stamp --check` says (rule `stamp-site-assets-after-docs-edit`)
- `aggregate/shortest` breaks ties by the smaller value, so results never depend on match order (rule `order-independent-results`)
- Aggregates in rule heads. `["rule", ["spend", "?c", ["aggregate/sum", "?amount"]], ["order", "?_", "?c", "?amount"]]` groups matches by the head's other columns and combines each group. The new `aggregate` module has `count`, `countUnique`, `sum`, `mean`, `min`, `max`, `collect`, and `unique`; called on a plain list, each combines the list right away. Aggregation is stratified like negation, and `why` lists the matches behind an aggregated fact. lionlang.dev has a live Aggregates card. (rule `stratified-aggregation`)
- Aggregates in rule heads were stratified like negation: a relation could aggregate only relations computed in full before it, never through recursion (rule `stratified-aggregation` withdrawn)
- Options are read as written, like a relation's column list. (rule `options-read-as-written`)
- Query options. `["query", goal, {"order": ["-points", "player"], "offset": 10, "limit": 5, "assert": "some"}]` sorts answers by one or more variables (a leading `-` for descending), pages them, and can assert that a query has some answers or none. Values sort in a fixed order across types, and unknown options or variables are reported. lionlang.dev has a live Order and limit card. (rule `total-value-order`)
- Tests run a corpus of programs both ways and require the same answers. (rule `goal-directed-full-equivalence-tested`)
- goal-directed and full evaluation give the same answers (rule `goal-directed-magic-sets`)
- A keyed relation holds one row per key, and a fact whose key is present replaces the row (rule `keyed-relations-upsert`)
- a snapshot rebuilds its database (rule `snapshots-are-programs`)

## 2026-11-10 — @lionlang/core 0.3.0, @lionlang/cli 0.2.0

### Added

- Redesigned lionlang.dev: an interactive expression-graph background that follows the cursor and ripples on clicks and evaluations, a self-typing hero that cycles through verified Lion programs, and new Graph Editor and Packages sections covering `@lionlang/cli`, `@lionlang/typesafe-ai`, and Effect 4.1. Buttons stay put under the cursor. (`site-expression-graph-background` added; `site-self-typing-hero` added)
- card spotlight, magnetic buttons, tilt panels, stdlib marquee (`site-magnetic-buttons` added)
- the private `@lionlang/site-runtime` package bundles into `docs/lion-worker.js` (`@lionlang/site-runtime` added)
- Every example card is an editor (`site-live-example-editors` added)
- Raised by relations, rules, facts, and queries. (`LogicError` added)
- A Datalog-style logic layer in `@lionlang/core`. New special forms `relation`, `fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=`; unbound `"?name"` strings evaluate to logic variables; and pure stdlib functions called on logic variables become filters or computed values. Rules use stratified negation and semi-naive evaluation, are checked for safety when added, and every answer can be explained with `why`. See `packages/examples/logic.json`. (`examples-logic-program` added)
- `fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms (`fact` added; `query` added; `retract` added; `rule` added; `why` added)
- `["relation", "edge", ["from", "to"]]` binds `edge` to a relation (`relation` added)
- a host passes `{ database }` as the third argument of `run` to share one across runs (`run-database-option` added)

### Removed

- remove the magnetic button effect so buttons stay put under the cursor (`site-magnetic-buttons` removed)

### Changed

- On booleans they are the boolean operators, and stop at the first argument that decides the result. (`and-on-booleans` is `boolean-operator`; `or-on-booleans` is `boolean-operator`)
- `"?_"` is anonymous: each occurrence is a separate variable, and it never appears in an answer. (`anonymous-variable-occurrences` is `separate-variables`)
- is anonymous: each occurrence is a separate variable, and inside `not` it matches anything. (`anonymous-variable-under-not` is `matches-anything`)
- an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins (`bound-question-mark-string` is `bound-value`; `unbound-question-mark-string` is `logic-variable`)
- Adds ground facts. Returns the facts added. (`fact-form-result` is `facts-added`)
- expects relation calls, but found (`fact-non-relation-call` is `error`)
- The Fold Map graph editor recognizes the logic forms and gives them their own node color. (`fold-map-logic-forms` is `one-color`)
- A lambda's body runs right away, so a lambda can build and return goals. (`lambda-called-with-logic-variable` is `runs`)
- Answers are computed bottom-up with semi-naive evaluation and kept until a fact or rule changes. (`logic-answer-cache` is `until-facts-or-rules-change`; `logic-evaluation-strategy` is `semi-naive`)
- A rule cannot ask about a relation that depends on its own head. This is the rule against negation through recursion, and it now covers every question: a goal under `not`, a `find`, and a goal used as a value. (`negation-through-recursion` is `error`)
- Holds when the goal has no match. The goal can be any goal, with variables of its own; a boolean is negated. (`not-on-boolean` is `negation`)
- Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results. (`pure-function-logic-variable-argument` is `waits`)
- Returns one record per distinct answer, keyed by variable name without the `?`. (`query-answer-shape` is `record-per-distinct-answer`)
- A goal with no variables returns `[{}]` when it holds and `[]` when it does not. (`query-ground-goal-fails` is `empty-list`; `query-ground-goal-holds` is `list-of-empty-record`)
- calling it, as in `["edge", "a", "?b"]`, builds a goal, which is a value like any other (`relation-call` is `goal`)
- One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms (`relation-call-wrong-arity` is `error`)
- Removes facts. What rules derived from them changes with them. (`retract-derived-answers` is `update-on-next-query`)
- the answer does not depend on the order rules are written in (`rule-order-answers` is `independent`)
- Rules are checked for safety when they are added (`rule-safety-check-time` is `when-added`)
- Each `run` gets its own database (`run-logic-database` is `fresh-per-run`)
- Without logic variables it is plain equality. (`unify-without-logic-variables` is `equality`)
- Under `because`, `why` shows each row a relation goal matched, explained in turn (`why-derived-fact` is `explanation-tree`)
- Explains a fact as a tree of the rules and facts that derived it, or returns `null` when it does not hold. (`why-goal-not-holding` is `null`)
- `@lionlang/cli` 0.2.0 bundles `@lionlang/core` 0.3.0, so `lion program.json` runs logic programs, and `lion repl` serves the updated graph editor. (`cli-logic-programs` is `runs`)

### Fixed

- A fix to how the repository typechecks and builds; no package changed. (`typecheck-depends-on-build` is `true`, was `false`; `typecheck-includes-dist-output` is `false`, was `true`)

### Documentation

- canvas background of Lion tokens that swirl around the cursor and ripple on clicks and on each hero evaluation; respects prefers-reduced-motion (`site-background-reduced-motion` is `respected`)
- Every example on the page now shows the result the standard library returns. (`site-example-results` is `standard-library-results`)
- Redesigned lionlang.dev: an interactive expression-graph background that follows the cursor and ripples on clicks and evaluations, a self-typing hero that cycles through verified Lion programs, and new Graph Editor and Packages sections covering `@lionlang/cli`, `@lionlang/typesafe-ai`, and Effect 4.1. Buttons stay put under the cursor. (`site-graph-editor-section` added; `site-packages-section` added)
- is served by GitHub Pages straight from `docs/`, with no build step. (`site-build-step` is `none`)
- the card shows the result, a typed error, or `console/log` output (`site-example-output` is `result-errors-and-logs`)
- Every example card on lionlang.dev is now a live editor. Programs run on the real `@lionlang/core` in a Web Worker (`@lionlang/site-runtime`, bundled into `docs/lion-worker.js`) and re-run as you type. Each card shows the result, error, and `console/log` output, and stops runaway programs after 1.5 seconds. (`site-example-rerun` is `as-you-type`)
- stops a runaway program after 1.5 seconds (`site-example-runaway-program` is `terminated`)
- lionlang.dev has a Logic programming section with four live examples (recursive rules, negation, filters and computed values, and `why` explanations). Code on the site highlights logic forms and `?variables`, and the live-editor worker is rebuilt with the logic layer. (`site-highlight-logic-forms` is `like-special-forms`; `site-highlight-logic-variables` is `own-color`; `site-worker-core` is `rebuilt`; `site-logic-programming-section` added)
- Long results in the lionlang.dev live examples keep short arrays and records on one line, and functions nested inside results print as `<function>`. (`site-nested-function-result` is `function-marker`, was `escaped-marker`; `site-short-results` is `one-line`)

### Decided

- Redesigned lionlang.dev: an interactive expression-graph background that follows the cursor and ripples on clicks and evaluations, a self-typing hero that cycles through verified Lion programs, and new Graph Editor and Packages sections covering `@lionlang/cli`, `@lionlang/typesafe-ai`, and Effect 4.1. Buttons stay put under the cursor. (`site-button-effect`: `still-buttons` over `magnetic-buttons`)
- typecheck sources only and after dependency builds (`typecheck-scope`: `sources-only` over `sources-and-dist`)
- `@lionlang/core` gets a Datalog-style logic layer. (`logic-paradigm`: `datalog` over `prolog`)
- In Lion a goal is a value, so it can be stored, passed to a function, built by a lambda, and combined with `and`, `or`, and `not`, and answers come back as ordinary records. (`logic-syntax`: `ordinary-forms-and-values` over `own-syntax`)
- an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins (`question-mark-name-precedence`: `binding-wins` over `logic-variable`)

### Rules

- the build runs each one with the real evaluator and writes its result (rule `live-examples-run-real-core`)
- A change to the core rebuilds `docs/lion-worker.js` (rule `rebuild-site-worker-after-core-change`)
- Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values (rule `datalog-logic-layer`)
- A Datalog-style logic layer in `@lionlang/core`. New special forms `relation`, `fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=`; unbound `"?name"` strings evaluate to logic variables; and pure stdlib functions called on logic variables become filters or computed values. Rules use stratified negation and semi-naive evaluation, are checked for safety when added, and every answer can be explained with `why`. See `packages/examples/logic.json`. (rule `pure-functions-wait`; rule `stratified-negation`)
- A recursive rule cannot compute new values for its head, so evaluation always ends (rule `recursion-cannot-compute-values`)
- The documented safety rule changes: a filter may use a variable that a schema types and no goal binds; a variable that nothing binds or types still fails as before. (rule `safe-rules`)
- the site hero badge points to the new guide, and the package cards show the new versions (rule `releases-update-site-versions`)

## 2026-11-03 — @lionlang/core 0.2.0, @lionlang/cli 0.1.0, @lionlang/typesafe-ai 0.1.0

### Added

- `bun run typecheck` was added (`bun-run-typecheck` added)
- a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build` (`ci-workflow` added)
- # Dynamic UI Streaming Prototype — Implementation Plan (`dynamic-ui-streaming-plan` added)
- same pattern as the existing `evm` module (`evm` added)
- Core: $ui tagged record schemas (15 component types) and pure constructors (`ui` added)
- REPL: React renderer mapping $ui nodes to shadcn components (`ui-renderer` added)
- REPL: useUIStream hook for SSE and local push streaming (`ui-stream-hook` added)
- Core: UIStreamMessage protocol (replace/append/update/clear) with path targeting (`ui-stream-message-protocol` added)
- docs/plans/2026-04-18-lisp-powered-ui.md documents the design. (`lisp-powered-ui-plan` added)
- ui-env.ts: environment factory. (`ui-env` added)
- it opens and saves files through the File System Access API, and downloads the file where a browser lacks it (`editor-file-system-access` added)
- docs/tickets/graph-editor/000-product-epic.md (`graph-editor-tickets` added)
- packages/repl/PRODUCT.md (`repl-product-doc` added)
- `@lionlang/core` gained a semantic-analysis API, which the editor runs in a worker beside the layout (`semantic-analysis` added)
- # Changelog (`changelog` added)
- File System Access open/save workflows with permission and external-change handling, plus import/download fallback. (`editor-import-download-fallback` added)
- Lion Fold Map local-first graph editor at `/` with synchronized semantic graph, exact JSON source, inspector, outline, search, and result views. (`editor-inspector-pane` added; `editor-outline-pane` added; `editor-result-pane` added; `editor-search` added; `editor-source-view` added)
- Desktop and narrow-screen keyboard workflows, reduced-motion and forced-colors support, and automated WCAG checks for the primary workflow. (`editor-keyboard-workflows` added; `editor-wcag-checks` added)
- Explicit and debounced live evaluation against the Lion standard library, including result, console transcript, error, canceled, and stale states. (`editor-live-evaluation` added)
- Shared source/graph transaction history, revision-safe worker analysis, ELK layout, folding, bounded graph rendering, and 100/1,000/5,000-node performance fixtures. (`editor-performance-fixtures` added; `editor-shared-transaction-history` added; `graph-bounded-rendering` added; `graph-branch-folding` added; `graph-elk-layout` added)
- Added the `@lionlang/typesafe-ai` package, exposing Jev Noul, Choice, Score, System One evaluation, and model listing to Lion expressions. (`@lionlang/typesafe-ai` added; `typesafe/choice` added; `typesafe/models` added; `typesafe/noul` added; `typesafe/score` added; `typesafe/system-one` added)
- TypeSafe AI Jev evaluation from a standalone Lion JSON program (`jev-example` added)
- `@lionlang/typesafe-ai` exposes every Jev question primitive plus the System One and models APIs as Lion functions. (`typesafe-ai` added)
- Use **Jev** to load a TypeSafe System One starter program. (`editor-jev-playground` added)
- Jev support sends requests through the app's same-origin proxy (`typesafe-proxy` added)
- feat(repl): add editable literal nodes (`graph-editable-literal-nodes` added)
- Evaluation appears in a compact dock over the bottom edge of the canvas. (`editor-output-dock` added)
- Expression-like nonprimitive nodes expose a small play action that evaluates only that subtree (`editor-scoped-evaluation` added)
- feat(repl): add labeled per-edge graph ports (`graph-labeled-ports` added)
- muted semantic inks distinguish node types (`graph-node-type-colors` added)
- `@lionlang/cli`, built on Effect's CLI module, adds the `lion` command. (`@lionlang/cli` added; `lion` added)
- `lion repl` serves the production graph editor on `127.0.0.1:3000`, with `--host` and `--port` to change it (`lion-repl` added; `lion-repl-host` added; `lion-repl-port` added)

### Removed

- Drop empty barrel (src/index.ts); consumers import from subpath exports. (`core-root-export` removed)
- Remove experimental ui module (ui.ts, ui.test.ts, schemas/ui.ts) (`ui` removed)
- Remove dead code from prior $ui approach: ui-renderer.tsx, use-ui-stream.ts. (`ui-renderer` removed; `ui-stream-hook` removed)
- Delete: `packages/core/src/schemas/ui.ts` (both `UINodeSchema` and `UIStreamMessageSchema`; the latter is replaced by JSON Patch). (`ui-stream-message-protocol` removed)
- use-ui-source.ts: drop Bindings document. (`ui-stream-bindings-document` removed)
- The graph editor has no outline pane, inspector pane, or source view. (`editor-source-view` removed; `editor-inspector-pane` removed; `editor-outline-pane` removed)
- The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit. (`ui-stream-simulator` removed)
- Updated the Lion and REPL operating documentation and removed superseded demo assets and dependencies. (`repl-demo-assets` removed; `repl-prototype-dependencies` removed)
- packages/repl/src/lib/ui-env.ts (`ui-env` removed)
- The semantic graph owns the full remaining width: there is no persistent inspector, outline, or result sidebar. (`editor-result-pane` removed)
- feat(repl): keep graph editor always open (`graph-branch-folding` removed)

### Changed

- a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build` (`ci-build` is `runs`; `ci-format-and-lint` is `runs`; `ci-install-lockfile` is `frozen`; `ci-pull-request` is `checked`; `ci-push-main` is `checked`; `ci-tests` is `runs`; `ci-typecheck` is `runs`)
- A commit whose tests fail is refused unless the hook is skipped (`commit-with-failing-tests` is `refused`)
- a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again (`pre-commit-hook` is `runs-tests`; `pre-commit-hook-staged-files` is `formatted`)
- Changes to the first lionlang.dev page: its documentation updated to match the README, and fixes for phones. The site deploys from `main`, and the redesign in 0.3.0 replaced that page. (`site-deploy-branch` is `main`)
- A UI streaming prototype in the REPL, at `/stream`, which the graph editor replaced before any release. (`stream-prototype-release` is `unreleased`)
- // If the first arg is a plain object without $ui, treat it as props (`ui-constructor-leading-record` is `props`)
- Unknown UI component: {node.$ui} (`ui-renderer-unknown-component` is `error-message`)
- language has no UI-specific primitives anymore; it's just Lion + a host (`core-ui-module` is `absent`)
- Live values live at specific paths inside the source and update in place. (`ui-stream-live-value-update` is `source-patch`, was `bindings-patch`)
- The editor keeps programs local, with no account or backend storage (`editor-program-storage` is `browser-local`)
- there is no longer a text editor for a whole program (`editor-source-text-pane` is `absent`, was `present`)
- a graph edit becomes a minimal text edit that keeps the bytes of everything it does not touch (`editor-untouched-text` is `byte-identical`)
- on September 21 every semantic branch and the output dock stayed open instead of folding away (`graph-branch-expansion` is `always-expanded`)
- Lion Fold Map local-first graph editor at `/` with synchronized semantic graph, exact JSON source, inspector, outline, search, and result views. (`repl-root-route` is `graph-editor`)
- Upgraded Effect to 4.1.2 across all packages (`effect`, `@effect/platform-node`, `@effect/platform-node-shared`, `@effect/vitest`) and `@effect/language-service` to 0.87.5; the CLI now imports from the stable `effect/cli` module. (`effect-language-service-version` is `0-87-5`)
- moved to the stable 4.1.2 (`effect-package-version` is `effect-4-1-2`)
- const node = analyze(["define", "x"]); (`analyze-define-missing-value` is `invalid-call`)
- expect(analyze([]).kind).toBe("empty-array"); (`analyze-empty-array` is `empty-array`)
- returns an invalid node instead of throwing for malformed forms (`analyze-malformed-form` is `invalid-node`)
- preserves record order, paths, and ambiguous string relationships (`analyze-record-key-order` is `preserved`)
- { kind: "reference-candidate", name: "x" }, (`analyze-string` is `reference-candidate`)
- Explicit and debounced live evaluation against the Lion standard library, including result, console transcript, error, canceled, and stale states. (`editor-evaluation-environment` is `stdlib-only`; `editor-evaluation-states` is `result-console-error-canceled-stale`; `editor-live-evaluation-timing` is `debounced`)
- Desktop and narrow-screen keyboard workflows, reduced-motion and forced-colors support, and automated WCAG checks for the primary workflow. (`editor-forced-colors` is `supported`; `editor-reduced-motion` is `respected`)
- Invalid JSON retains the last valid projection without accepting graph mutation or evaluation. (`editor-invalid-json-evaluation` is `refused`; `editor-invalid-json-projection` is `last-valid-kept`)
- The deliberate limitation is strict JSON: comments and trailing commas are diagnostics, not silently normalized. (`editor-json-comments` is `diagnostic`)
- the overview is intentionally hidden below 900 px where it would obstruct the canvas (`editor-overview-narrow` is `hidden`)
- Shared source/graph transaction history, revision-safe worker analysis, ELK layout, folding, bounded graph rendering, and 100/1,000/5,000-node performance fixtures. (`editor-stale-worker-response` is `rejected`)
- Undo and redo restore exact source snapshots regardless of edit origin. (`editor-undo` is `exact-source-restored`)
- Network calls are represented as Effects so Lion waits for the TypeSafe API (`host-function-effect-return` is `awaited`)
- instead of returning an unresolved promise. (`host-function-promise-return` is `unresolved-promise`)
- Lion arrays are executable, so literal arrays in state, instructions, or score criteria must use `quote`. (`literal-array-unquoted` is `call`)
- Set `TYPESAFE_API_KEY`, create the bindings once in the host, and spread them into the evaluation environment: (`typesafe-api-key-source-host` is `env-var`)
- Creates ready-to-spread Lion environment bindings under `typesafe/*`. (`typesafe-bindings-namespace` is `typesafe`)
- treats quoted form-shaped arrays as literal data (`analyze-quoted-form-shaped-array` is `literal-data`)
- Jev support sends requests through the app's same-origin proxy with a user-provided, preferably scoped development key that remains in browser memory (`editor-evaluation-environment` is `stdlib-and-typesafe`, was `stdlib-only`)
- Files above 10 MiB are rejected before parsing. (`editor-file-over-10-mib` is `rejected`)
- The playground keeps the key in the tab. (`editor-jev-api-key-storage` is `tab-memory`)
- Jev programs are always explicit-run to prevent accidental network requests. (`editor-jev-live-evaluation` is `disabled`)
- return jsonResponse(404, "Unknown TypeSafe API route."); (`typesafe-proxy-unlisted-route` is `not-found`)
- places child values left of their consuming expression (`graph-argument-position` is `left-of-consumer`, was `right-of-consumer`)
- Value-to-consumer edges use a two-pixel sumi stroke, matching closed arrowheads, and bold role labels so the graph shows evaluation flow at a glance (`graph-edge-direction` is `value-to-consumer`; `graph-edge-label-weight` is `bold`)
- Graph, Source, Inspect, and Result become four mutually exclusive tabs (`editor-narrow-panes` is `four-tabs`)
- The graph uses a 32px point rhythm over the continuous warm paper field. (`graph-background` is `paper-field`, was `diagonal-crease-field`)
- {nodes.length > 12 ? ( (`graph-minimap-small-document` is `hidden`)
- nodesDraggable={false} (`graph-node-free-drag` is `disabled`)
- selection uses a clear vermilion border and soft ring without adding a second edge (`graph-node-selection-mark` is `border-and-ring`, was `left-edge-mark`)
- Open and Save remain labeled outline commands at every width. (`editor-open-save-labels` is `always-labeled`)
- Parent-to-child sumi edges carry role labels (`graph-edge-direction` is `parent-to-child`)
- The graph centers the selected node at a readable scale instead of shrinking the full branch to fit. (`graph-narrow-selection-camera` is `centered`)
- Selection and node hover expose Replace and Add child actions, with the same non-drag operations kept in the persistent selection toolbar. (`graph-node-actions` is `replace-and-add-child`)
- invalid source keeps the graph blocked until a new document (`editor-invalid-source-graph` is `blocked-until-new-document`, was `stale-until-repair`)
- Graph, Inspect, and Result become three mutually exclusive tabs (`editor-narrow-panes` is `three-tabs`, was `four-tabs`)
- text and number changes commit on blur or Enter, while checkboxes commit immediately (`graph-literal-checkbox-commit` is `immediate`; `graph-literal-text-commit` is `blur-or-enter`)
- Binary files /dev/null and b/packages/repl/artifacts/thicker-black-background-dots.webm differ (`completion-proof-location` is `committed`)
- Desktop and narrow screens keep the graph as the only primary workspace (`editor-narrow-panes` is `graph-only`, was `three-tabs`)
- fix(repl): make output drawer collapsible (`editor-output-dock` is `collapsible`, was `always-open`)
- A run expands the dock without changing graph layout or moving the viewport (`editor-run-viewport` is `unchanged`)
- Arrow keys traverse visible expressions, structural keys act on the selection (`graph-arrow-keys` is `traverse-visible`)
- left and right move to parent and child (`graph-arrow-left` is `parent`)
- **Crease:** Borders, separators, scrollbars, and graph-grid points. (`graph-grid-point-color` is `crease`)
- and `/` focuses search (`graph-slash-key` is `focus-search`)
- Evaluate explicitly at the document or expression level by default, with an optional whole-document live-evaluation mode. (`editor-live-evaluation-scope` is `whole-document`)
- page.getByRole("button", { name: "Run number/add" }) (`graph-play-action-call` is `present`)
- await expect(page.getByRole("button", { name: "Run define" })).toHaveCount(0); (`graph-play-action-define` is `absent`)
- await expect(page.getByRole("button", { name: "Run quote" })).toBeVisible(); (`graph-play-action-quote-form` is `present`)
- Evaluation appears in a compact, always-open dock over the bottom edge of the canvas after the first run. (`editor-output-dock` is `always-open`, was `collapsible`)
- isConnectableStart={acceptsConnections} (`graph-handle-on-non-container` is `shown-not-connectable`)
- Jev example renders every visible parent-child connection (`graph-parent-child-connections` is `all-rendered`)
- left moves to the first child, right moves to the parent (`graph-arrow-left` is `first-child`, was `parent`; `graph-arrow-right` is `parent`, was `first-child`)
- typeof segment === "number" ? `[${segment}]` : (segment ?? child.role); (`graph-input-port-label` is `path-segment`)
- label: "value", (`graph-output-port-label` is `value`)
- literal nodes fit their editors without empty body space (`graph-literal-node-height` is `fits-editor`)
- places sibling nodes top-to-bottom in model order (`graph-sibling-order` is `model-order`)
- expect(array?.kind).toBe("array"); (`analyze-quoted-array` is `array`, was `call`)
- expect(flat.find(({ pointer }) => pointer === "/1/0")?.quoted).toBe(true); (`analyze-quoted-array-head` is `quoted`)
- selecting a graph node preserves the camera (`graph-selection-camera` is `preserved`)
- presentation?.mark !== "record" && (`graph-structured-node-header` is `omitted`)
- The CLI has its own version numbers, starting at 0.1.0 with core 0.2.0. (`cli-0-1-0-bundled-core` is `core-0-2-0`)
- `@lionlang/cli` 0.2.0 bundles `@lionlang/core` 0.3.0, so `lion program.json` runs logic programs, and `lion repl` serves the updated graph editor. (`cli-0-2-0-bundled-core` is `core-0-3-0`)
- Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package (`cli-core-dependency` is `bundled`; `cli-editor` is `bundled`)
- `lion program.json` checks the file as a Lion expression, evaluates it with the standard library, and prints the result as JSON (`cli-evaluation-environment` is `stdlib`; `cli-input-validation` is `lion-expression-schema`)
- standard library, and writes results as formatted JSON. (`cli-output-format` is `formatted-json`)
- Every release of `@lionlang/core` since 0.2.0 ships a new `@lionlang/cli` beside it (`core-release-ships-cli` is `new-cli-release`)
- edit through either synchronized view (`editor-source-text-pane` is `present`)
- `lion repl` serves the production graph editor on `127.0.0.1:3000` (`lion-repl-default-host` is `loopback`)
- cause: new Error("Port must be between 1 and 65535."), (`lion-repl-invalid-port` is `error`)
- <Background color="#000" gap={32} size={2} /> (`graph-grid-point-color` is `black`, was `crease`)
- Gives graph nodes, graph controls, and the document overview a compact, weighty lift with dark contact and cast shadows. (`graph-node-shadow` is `weighty`)
- fix(repl): move graph input labels inside nodes (`graph-input-port-label-position` is `inside-consumer`, was `outside-consumer`)
- core: define property test computes the expected value in an independent environment so generated values that reference the defined name no longer flake (`define-property-test-flake` is `fixed`, was `flaky`)
- evaluates it before binding, so compute the expectation in a separate (`define-value-evaluation-order` is `before-binding`)

### Fixed

- Changes to the first lionlang.dev page: its documentation updated to match the README, and fixes for phones. The site deploys from `main`, and the redesign in 0.3.0 replaced that page. (`site-documentation` is `matches-readme`; `site-layout-narrow` is `responsive`)

### Documentation

- Changes to the first lionlang.dev page: its documentation updated to match the README, and fixes for phones. The site deploys from `main`, and the redesign in 0.3.0 replaced that page. (`first-site-page` removed)
- word-break: break-word; (`site-code-block-long-line-narrow` is `wraps`)
- stack footer links (`site-footer-links-narrow` is `stacked`)
- Reduce hero title size (`site-hero-title-narrow` is `reduced`)
- hide horizontal scroll (`site-horizontal-scroll` is `hidden`)
- overflow-x: auto; (`site-code-block-long-line-narrow` is `scrolls`)
- The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit. (`stream-route` removed; `repl-route` removed)
- A UI streaming prototype in the REPL, at `/stream`, which the graph editor replaced before any release. (`stream-route` added)
- Lion Fold Map local-first graph editor at `/` with synchronized semantic graph, exact JSON source, inspector, outline, search, and result views. (`graph-editor` added)
- Updated the Lion and REPL operating documentation and removed superseded demo assets and dependencies. (`repl-operating-docs` is `describe-graph-editor`)

### Decided

- Every commit runs the tests and the formatter, and CI checks every pull request and push to `main` (`quality-gates`: `pre-commit-hook-and-ci` over `unchecked`)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (`test-command`: `bun-run-test`)
- Remove lambda example, add list operations (`site-examples`: `list-operations` over `lambda-example`)
- Drop empty barrel (src/index.ts); consumers import from subpath exports. (`core-entry-point`: `subpath-exports` over `barrel`)
- Bindings paths are flat (`/eth-price`), so they never shift (`ui-stream-documents`: `source-and-bindings` over `single-source`)
- Streaming uses RFC 6902 JSON Patch against two documents: the source tree and a separate bindings document. No custom stream protocol. (`ui-stream-transport`: `json-patch` over `ui-stream-message-protocol`)
- feat(repl): source-as-state UI streaming with direct React component env (`ui-streaming-architecture`: `source-as-state` over `ui-tagged-records`)
- No language-level changes to Lion (no `ref`, no `call`, no change to string-lookup semantics). (`unbound-string-semantics`: `keep-string-fallback` over `ref-form`, `call-form`)
- refactor(repl): collapse source+bindings into a single source document (`ui-stream-documents`: `single-source` over `source-and-bindings`, was `source-and-bindings`)
- linker = "hoisted" (`bun-install-linker`: `hoisted`)
- Two days later the CodeMirror source view was removed too, so a program is edited through the graph, its nodes, and the inspector (`editor-source-pane`: `no-persistent-text-pane` over `synchronized-source-pane`)
- // Generated by TanStack Router and shadcn; validated by their upstream tooling. (`lint-generated-files`: `excluded` over `linted`)
- The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026. (`repl-surface`: `graph-editor` over `stream-prototype`, was `web-app`)
- the CLI moved from `effect/unstable/cli` to `effect/cli` (`cli-effect-cli-module`: `stable-effect-cli` over `unstable-effect-cli`)
- Lion moves from Effect 3 to Effect 4 (`effect-version`: `effect-4` over `effect-3`)
- **Graph:** React Flow for interaction and bounded rendering, with ELK layered layout in a module worker. (`editor-graph-library`: `react-flow-elk`)
- `jsonc-parser` configured for strict JSON (`editor-json-parser`: `jsonc-parser-strict`)
- The deliberate limitation is strict JSON: comments and trailing commas are diagnostics, not silently normalized. (`editor-json-strictness`: `strict-json` over `normalize`)
- **Editor:** CodeMirror 6 with the JSON language package. (`editor-text-component`: `codemirror-6`)
- Jev programs are always explicit-run to prevent accidental network requests. (`jev-evaluation-trigger`: `explicit-run` over `live`)
- fix(repl): lay out graph flow left to right (`graph-value-flow-direction`: `left-to-right` over `right-to-left`)
- The semantic graph owns the full remaining width: there is no persistent inspector, outline, or result sidebar. (`editor-workspace-layout`: `full-width-graph` over `graph-and-inspector-panes`)
- Semantic branches remain expanded. (`graph-branch-folding`: `always-expanded` over `collapsible-branches`)
- The dock remains open and updates in place for subsequent runs. (`output-dock-collapsing`: `always-open` over `collapsible`)
- Do not commit proof into git. (`completion-proof-storage`: `outside-git` over `committed`)
- Value-to-consumer sumi edges carry role labels and arrowheads so the graph shows evaluation flow (`graph-edge-direction`: `value-to-consumer` over `parent-to-child`)
- Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package, so an installed CLI needs neither the monorepo nor a separate editor. (`cli-packaging`: `bundled-core-and-editor`)
- Install `@lionlang/cli` in a project or globally: (`cli-install-scope`: `project-or-global` over `global-only`)
- fix(repl): make output drawer collapsible (`output-dock-collapsing`: `collapsible` over `always-open`, was `always-open`)

### Rules

- `AGENTS.md` tells agents to run `bun run check`, the tests, and the build before committing (rule `check-test-build-before-commit`)
- CI runs the check of the site's asset versions (rule `ci-checks-site-asset-versions`)
- Otherwise, the expression evaluates each of its elements and returns the resulting array: (rule `arrays-are-never-data` withdrawn)
- No file of the core imports a UI library (rule `no-ui-primitives-in-core`)
- `quote` and `eval` remain the escape hatches when literal-vs-reference disambiguation is needed at a specific site. (rule `quote-disambiguates-literals`)
- Mental model is now: one JSON tree, one stream of JSON-Patch ops, that's (rule `ui-stream-one-document`)
- The program's JSON is canonical, and the semantic graph, outline, inspector, and results are derived from it (rule `editor-source-canonical`)
- Lion Fold Map local-first graph editor at `/` with synchronized semantic graph, exact JSON source, inspector, outline, search, and result views. (rule `graph-editor-is-the-repl`)
- Lion moves from Effect 3 to Effect 4 (rule `effect-v4`)
- classifies every supported special form from evaluator schemas (rule `analysis-uses-evaluator-schemas`)
- Passing unit tests alone is not completion. (rule `completion-needs-browser-proof`)
- The rule holds for an app's own credentials, and the playground's key that each person brings is its exception. (rule `api-credentials-server-side`)
- Every non-root node exposes its outgoing value handle, while connection targets appear only on ordered child containers so every completed connector represents a valid move. (rule `graph-connectors-valid-moves`)
- collapse graph and exact JSON into one representation; they remain synchronized, equally authoritative views. (rule `graph-and-json-equally-authoritative` withdrawn)
- reintroduce a persistent text-editor pane; keep exact JSON edits focused on the selected expression. (rule `no-persistent-text-editor-pane`)
- Every accepted edit is one undoable document transaction. (rule `every-edit-one-transaction`)
- A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements. (rule `completion-proof-recording`)
- The editor's `DESIGN.md` says the system is crease-first, and what can be manipulated is lifted with weight: graph nodes, the command strip, graph controls, and the overview map cast shadows (rule `crease-first-lightly-lifted`)
- **The One Sheet Rule.** Editing, inspection, navigation, and evaluation remain within the canvas; do not reintroduce detached workbench panes. (rule `one-sheet-rule`)
- Primitive values, definitions, parameter lists, conditional branches, match patterns, quoted data, and invalid forms do not receive a play action. (rule `scoped-evaluation-expression-like-only`)
- No screen recording or other proof of completion is committed: no file of the repository outside `out/` is a video or an animated image (rule `proof-not-in-git`)
- Color supplements the existing icon silhouette, operation label, literal control, and invalid-state treatment; it never carries node identity alone. (rule `color-never-sole-cue`)
- `@lionlang/cli` 0.6.0 bundles `@lionlang/core` 0.7.0, so `lion --database` keeps a database's schemas with its data, and the graph editor reads the `schema` form. (rule `cli-bundles-editor`)

## 2026-04-06 — @lionlang/core 0.1.1

The same code as 0.1.0, published minutes later with the package's README and homepage, so that npm shows them.

### Documentation

- The package's README, which documents the expression model, every special form and module, and host interop, and its homepage, lionlang.dev. (`core-npm-readme-coverage` is `expression-model-special-forms-modules-host-interop`; `core-npm-readme` added)

### Decided

- The package's README, which documents the expression model, every special form and module, and host interop, and its homepage, lionlang.dev. (`core-homepage`: `lionlang-dev`)

## 2026-04-06 — @lionlang/core 0.1.0

The first release of `@lionlang/core` on npm. There was no changelog yet: this section was written from the git history when the project record began.

### Breaking

- Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError` (`division-by-zero` is `error`)
- Every function of the standard library takes a set number of arguments, and a call with any other number fails (`library-function-missing-arguments` is `error`, was `null`)
- an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].` (`array-head-empty-list` is `error`, was `null`)
- `array/head` and `array/tail` take a list with an item in it, and an empty list fails (`array-tail-empty-list` is `error`, was `empty-list`)
- Every function of the standard library takes a set number of arguments, and a call with any other number fails: `"number/subtract" takes 2 arguments but got 3.` (`library-function-extra-arguments` is `error`, was `ignored`)

### Added

- core/   evaluator, special forms, stdlib (`@lion/core` added)
- "test": "bun test" (`bun-test` added)
- export const evaluate = (environment: Record<string, LionValue>, expression: LionExpression): LionValue => { (`evaluate` added)
- The special forms `quote`, `eval`, `begin`, `define`, `lambda`, `cond`, and `match`. A lambda closes over the environment it is made in, and `match` takes a value apart with record patterns. (`quote` added; `eval` added; `begin` added; `cond` added; `define` added; `match` added; `structural-record-patterns` added)
- `run(program, environment)` checks any value against the schema of a Lion expression and then evaluates it. (`run` added)
- Lion, a Lisp whose programs are JSON. Numbers, booleans, and `null` are themselves; a string is the value its name is bound to, or else the string; an array is a special form or a call; and a record keeps its keys and evaluates its values. `run` from `@lionlang/core/evaluation/evaluate` evaluates a program in an environment, as an Effect. (`@lionlang/core` added)
- finished simple evaluation and evalation tests (`evaluate-tests` added)
- every package moved to Effect `4.0.0-rc.115` (`effect` added)
- export class LionEnvironment extends Context.Tag("LionEnvironment")< (`lion-environment-service` added)
- repl/   interactive web REPL (`@lion/repl` added)
- An interactive web REPL in `packages/repl`. (`@lionlang/repl` added; `repl-web-app` added)
- "evaluate", (`repl-evaluate-command` added)
- yield* terminal.display("Lion REPL v0.0.1\n"); (`terminal-repl` added)
- "*": (...args: unknown[]) => (`*` added)
- "+": (...args: unknown[]) => (`+` added)
- "-": (...args: unknown[]) => (`-` added)
- "/": (...args: unknown[]) => (`/` added)
- "<": (a: unknown, b: unknown) => (`<` added)
- "<=": (a: unknown, b: unknown) => (`<=` added)
- `fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms (`=` added; `and` added; `not` added; `or` added)
- ">": (a: unknown, b: unknown) => (`>` added)
- ">=": (a: unknown, b: unknown) => (`>=` added)
- The standard library, named `module/function`: the `number`, `boolean`, `array`, `string`, `object`, `func`, `value`, and `console` modules. (`array` added; `boolean` added; `func` added; `number` added; `object` added)
- `func/callback` and the `console` module with the input handler (`console` added; `func/callback` added)
- ### `math` (`math` added)
- new `string` and `value` modules joined `object`, `func`, and `console` (`string` added; `value` added)
- if: (cond: unknown, then: unknown, else_: unknown) => (`if` added)
- ### `logic` (`logic` added)
- concat: (...args: unknown[]) => (`concat` added)
- first: flow(Schema.decodeUnknown(Schema.Array(Schema.Unknown)), Effect.map(Array.head)), (`first` added)
- length: flow(Schema.decodeUnknown(Schema.Array(Schema.Unknown)), Effect.map(Array.length)), (`length` added)
- ### `list` (`list` added)
- rest: flow(Schema.decodeUnknown(Schema.Array(Schema.Unknown)), Effect.map(Array.tail)), (`rest` added)
- describe("math", () => { (`math-module-tests` added)
- added logic module tests (`logic-module-tests` added)
- Tooling and tests for the repository: Effect's language service, the compiler settings, relative imports, and tests for the list module. (`effect-language-service` added; `list-module-tests` added; `root-tsconfig` added)
- head: <T>(s: Schema.Schema<T>) => (`head` added)
- tail: <T>(s: Schema.Schema<T>) => (`tail` added)
- **Framework**: Vitest with @effect/vitest (`@effect/vitest` added)
- get: (obj: unknown, key: unknown) => Effect.succeed((obj as Record<string, unknown>)[key as string]), (`get` added)
- identity: (x: unknown) => Effect.succeed(x), (`identity` added)
- keys: (obj: unknown) => Effect.succeed(Object.keys(obj as Record<string, unknown>)), (`keys` added)
- values: (obj: unknown) => Effect.succeed(Object.values(obj as Record<string, unknown>)), (`values` added)
- "test": "vitest run" (`vitest` added)
- export class InvalidArgumentTypeError extends Data.TaggedError("InvalidArgumentTypeError")<{ (`InvalidArgumentTypeError` added)
- export class TooFewArgumentsGivenError extends Data.TaggedError("TooFewArgumentsGivenError")<{ (`TooFewArgumentsGivenError` added)
- export class TooFewArgumentsError extends Data.TaggedError("TooFewArgumentsError")<{ (`TooFewArgumentsError` added)
- describe("evaluateFunctionCall", () => { (`form-tests` added)
- "typecheck": "tsc --noEmit" (`typecheck` added)
- added AGENTS.md (`agents-md` added)
- export const ConsExprF = <A>() => Data.taggedEnum<ExpressionFunctor<A>>(); (`expression-functor` added)
- Aggregates in rule heads. `["rule", ["spend", "?c", ["aggregate/sum", "?amount"]], ["order", "?_", "?c", "?amount"]]` groups matches by the head's other columns and combines each group. The new `aggregate` module has `count`, `countUnique`, `sum`, `mean`, `min`, `max`, `collect`, and `unique`; called on a plain list, each combines the list right away. Aggregation is stratified like negation, and `why` lists the matches behind an aggregated fact. lionlang.dev has a live Aggregates card. (`aggregate` added)
- `number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list` (`array/make` added; `boolean/not` added; `number/add` added)
- "command": "bun fix --skip=correctness/noUnusedImports", (`format-on-edit-hook` added)
- Graph algorithms as goals. The new `graph` module has `shortestPath` (Dijkstra, with optional weights), `pageRank`, `components`, `stronglyConnected`, and `topologicalOrder`. `["graph/pageRank", "edge", "?node", "?rank"]` builds a goal over a computed relation that runs once its input relation is complete, so its rows work in queries, rules, `not`, and aggregates, and `why` marks them as computed. Hosts can add their own with `defineAlgorithm` from `@lionlang/core/logic/algorithms`. lionlang.dev has a live Graph algorithms card. (`graph` added)
- a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again (`husky-pre-commit` added)
- ### Resumable Evaluation (`resumable-evaluation-spec` added)
- For hosts: `@lionlang/core/logic/fit` exports `fits`, `problemsOf`, `misfit`, and `matching`, and `@lionlang/core/modules/schema` holds the `schema` module. From `@lionlang/core/logic/terms`, `builtBy` records the call that built a function, so the function is written as that call, and `readsOnlyArguments` marks host functions that read nothing but their arguments. (`schema-module` added)
- "test": "turbo test", (`turbo` added)
- the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix` (`ultracite` added)
- export class ContinuationNeededError extends Schema.TaggedError<ContinuationNeededError>( (`ContinuationNeededError` added)
- export class OplogMismatchError extends Schema.TaggedError<OplogMismatchError>( (`OplogMismatchError` added)
- continue fixing resumable evaluation (`resumable-evaluation` added)
- primitive array expressions should evaluate to themselves (autoquote) (`list-auto-quote` added)
- ["func/identity", 42]             // 42 (`func/identity` added)
- ["list/concat", [1, 2], [3, 4]] (`list/concat` added)
- <span class="code-string">"list/head"</span> (`list/head` added)
- ["list/length", [1, 2, 3]] (`list/length` added)
- ["list/list", 1, 2, 3]            // [1, 2, 3] (`list/list` added)
- ["list/tail", [1, 2, 3]] (`list/tail` added)
- ["logic/and", true, false] (`logic/and` added)
- ["logic/if", true, "yes", "no"]    // "yes" (`logic/if` added)
- ["logic/not", true] (`logic/not` added)
- ["logic/or", false, true] (`logic/or` added)
- ["math/*", 5, 4] (`math/*` added)
- ["math/+", 1, 2]       // 3 (`math/+` added)
- ["math/-", 10, 3] (`math/-` added)
- ["math//", 20, 4] (`math//` added)
- ["math/<", 3, 5] (`math/<` added)
- ["math/<=", 3, 5] (`math/<=` added)
- ["math/=", 5, 5] (`math/=` added)
- <span class="code-string">"math/>"</span> (`math/>` added)
- ["math/>=", 5, 5] (`math/>=` added)
- ["object/get", {"a": 1}, "a"] (`object/get` added)
- ["object/keys", {"a": 1, "b": 2}] (`object/keys` added)
- ["object/values", {"a": 1, "b": 2}] (`object/values` added)
- adds README.md, run() simplification (`readme` added)
- "build": "tsdown" (`tsdown` added)
- `packages/agent`, a coding agent written as a Lion program, `agent.json`, that drives a terminal interface and an AI model, with tools to read files and directories. (`@lionlang/agent` added; `agent-llm` added; `coding-agent` added)
- "build": "turbo build" (`turbo-build` added)
- On April 5, 2026, the agent could edit files, and its commit calls that dogfooding. (`agent-dogfooding` added)
- Two days later it moved into its own file, `packages/agent/src/agent.json` (`agent-json` added)
- the tools to read files, list directories, and edit files are Lion code (`edit-file` added; `read-directory` added; `read-file` added)
- `lambda` and `object/new` came with the message box (`lambda` added; `object/new` added)
- const program = [["object/access", "obj", "fn"], 1, 2]; (`object/access` added)
- adds input handler to agent (`agent-input-handler` added)
- ["console/log", "hello"] (`console/log` added)
- Host interop. An environment can bind any JavaScript value, object, class, or function, and `object/new`, `object/call-method`, `func/bind`, and `func/callback` work with them. (`func/bind` added; `host-interop` added; `object/call-method` added)
- describe("func/js-bind", () => { (`func/js-bind` added)
- return yield* new ArgumentMismatchError(); (`ArgumentMismatchError` added)
- implements functional message appending in messages box in agent (`agent-message-appending` added)
- class EmptyPathError extends Schema.TaggedError<EmptyPathError>( (`EmptyPathError` added)
- class KeyNotFoundError extends Schema.TaggedError<KeyNotFoundError>( (`KeyNotFoundError` added)
- class MethodNotFoundError extends Schema.TaggedError<MethodNotFoundError>( (`MethodNotFoundError` added)
- class NotAConstructorError extends Schema.TaggedError<NotAConstructorError>( (`NotAConstructorError` added)
- class NotAFunctionError extends Schema.TaggedError<NotAFunctionError>( (`NotAFunctionError` added)
- class NotAnObjectError extends Schema.TaggedError<NotAnObjectError>( (`NotAnObjectError` added)
- class PathTraversalError extends Schema.TaggedError<PathTraversalError>( (`PathTraversalError` added)
- ["object/call-method-path", "obj", "nested.methodName", 1, 2] (`object/call-method-path` added)
- ["object/get-method", "obj", "methodName"] (`object/get-method` added)
- ["object/get-method-path", "obj", "nested.methodName"] (`object/get-method-path` added)
- ["object/get-path", {"a": {"b": {"c": 42}}}, "a.b.c"] (`object/get-path` added)
- an array whose first value is not a function fails with `InvalidFunctionCallError` (`InvalidFunctionCallError` added)
- "name": "@lionlang/examples", (`@lionlang/examples` added)
- implements basic fizzbuzz example (`fizzbuzz-example` added)
- class IndexOutOfBoundsError extends Schema.TaggedError<IndexOutOfBoundsError>( (`IndexOutOfBoundsError` added)
- class NotAnArrayError extends Schema.TaggedError<NotAnArrayError>( (`NotAnArrayError` added)
- finishes read-file tool in agent.json (`agent-read-file-tool` added)
- ["console/log-json", {"hello": "world"}] (`console/log-json` added)
- ["object/json-stringify", {"a": 1}, null, 2] (`object/json-stringify` added)
- implements list/map function (`list/map` added)
- implements list/reduce function (`list/reduce` added)
- ["array/concat", ["array/make", 1, 2], ["array/make", 3, 4]] (`array/concat` added)
- Lion keeps `array/head` and `array/tail`. (`array/head` added; `array/tail` added)
- ["array/includes?", ["array/make", 1, 2, 3], 2] (`array/includes?` added)
- ["array/length", ["array/make", 1, 2, 3]] (`array/length` added)
- ["array/map", ["array/make", 1, 2, 3], ["lambda", ["x"], ["number/add", "x", 1]]] (`array/map` added)
- ["array/reduce", ["array/make", 1, 2, 3], 0, ["lambda", ["acc", "x"], ["number/add", "acc", "x"]]] (`array/reduce` added)
- ["boolean/and", true, false] (`boolean/and` added)
- ["boolean/equals?", true, true] (`boolean/equals?` added)
- ["boolean/nand", true, true] (`boolean/nand` added)
- ["boolean/nor", false, false] (`boolean/nor` added)
- ["boolean/or", false, true] (`boolean/or` added)
- ["boolean/xor", true, false] (`boolean/xor` added)
- `func/partial` was added to build such predicates (`func/partial` added)
- ["number/equals?", 5, 5] (`number/equals?` added)
- ["number/multiply", 5, 4] (`number/multiply` added)
- ["number/subtract", 10, 3] (`number/subtract` added)
- ["value/identity", 42] (`value/identity` added)
- ["value/number?", 1] (`value/number?` added)
- ["value/string?", "lion"] (`value/string?` added)
- ["array/flat-map", ["array/make", 1, 2], ["lambda", ["x"], ["array/make", "x", "x"]]] (`array/flat-map` added)
- name: debug-mode (`debug-mode` added)
- .agents/skills/debug-mode/scripts/cli.js (`debug-mode-cli-bundle` added)
- agent/  real-world Lion program driving an OpenTUI + AI agent (`@lion/agent` added)
- return yield* new InvalidPathError({ path }); (`InvalidPathError` added)
- ["func/apply", "fn", "obj", 1, 2] (`func/apply` added)
- Runnable examples for the current Lion evaluator and stdlib. (`@lion/examples` added)
- ["number/divide", 20, 4] (`number/divide` added)
- ["number/greaterThan", 5, 3] (`number/greaterThan` added)
- ["number/greaterThanOrEqualTo", 5, 5] (`number/greaterThanOrEqualTo` added)
- ["number/lessThan", 3, 5] (`number/lessThan` added)
- ["number/lessThanOrEqualTo", 3, 5] (`number/lessThanOrEqualTo` added)
- ["string/concat", "lion", "ized"] (`string/concat` added)
- ["string/endsWith", "lion", "on"] (`string/endsWith` added)
- ["string/equals?", "a", "a"] (`string/equals?` added)
- ["string/includes", "lion", "io"] (`string/includes` added)
- ["string/indexOf", "lion", "o"] (`string/indexOf` added)
- ["string/length", "lion"] (`string/length` added)
- ["string/startsWith", "lion", "li"] (`string/startsWith` added)
- ["value/array?", ["array/make", 1, 2]] (`value/array?` added)
- ["value/boolean?", true] (`value/boolean?` added)
- ["value/function?", "x"] (`value/function?` added)
- ["value/null?", null] (`value/null?` added)
- ["value/object?", {"a": 1}] (`value/object?` added)
- `value/undefined?` and `value/symbol?` are mainly useful when Lion is evaluating host values supplied through the environment. (`value/symbol?` added; `value/undefined?` added)

### Removed

- const command = Command.make( (`repl-evaluate-command` removed)
- In December 2025 the list module's `first` and `rest` were renamed `head` and `tail` (`first` removed; `rest` removed)
- "test": "bun test" (`bun-test` removed)
- export class TooFewArgumentsGivenError extends Data.TaggedError("TooFewArgumentsGivenError")<{ (`TooFewArgumentsGivenError` removed)
- export class InvalidArgumentTypeError extends Data.TaggedError("InvalidArgumentTypeError")<{ (`InvalidArgumentTypeError` removed)
- export class TooFewArgumentsError extends Data.TaggedError("TooFewArgumentsError")<{ (`TooFewArgumentsError` removed)
- describe("evaluate", () => { (`evaluate-tests` removed)
- yield* terminal.display("Lion REPL v0.0.1\n"); (`terminal-repl` removed)
- `number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list` (`list/list` removed; `logic/not` removed; `math/+` removed)
- `logic/if` was not carried over; the `cond` form, added the day before, chooses between branches (`logic/if` removed)
- export type ExprF<A> = Data.TaggedEnum<{ (`expression-functor` removed)
- The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted (`ContinuationNeededError` removed; `OplogMismatchError` removed)
- Resumability was removed on March 27, 2026 (`resumable-evaluation` removed)
- The spec was deleted the same day (`resumable-evaluation-spec` removed)
- updates func/js-bind to func/bind (`func/js-bind` removed)
- class ObjectError extends Schema.TaggedError<ObjectError>("ObjectError")( (`ObjectError` removed)
- access: flow( (`object/access` removed)
- The auto-quoting of lists was removed. (`list-auto-quote` removed)
- const result = yield* run("func/identity", stdlib); (`func/identity` removed)
- "./modules/list": "./dist/modules/list.mjs", (`list` removed; `list/reduce` removed)
- "./modules/logic": "./dist/modules/logic.mjs", (`logic` removed)
- "./modules/math": "./dist/modules/math.mjs", (`math` removed)
- expect(yield* run(["math/*", a, b], stdlib)).toBe(a * b); (`math/*` removed)
- expect(yield* run(["math/-", a, b], stdlib)).toBe(a - b); (`math/-` removed)
- "name": "@lion/agent", (`@lion/agent` removed)
- "name": "@lion/core", (`@lion/core` removed)
- "name": "@lion/examples", (`@lion/examples` removed)
- "name": "@lion/repl", (`@lion/repl` removed)

### Changed

- when the first value is a function it is called with the others (`array-first-element-function` is `function-call`)
- Otherwise, the expression evaluates each of its elements and returns the resulting array: (`array-first-element-not-function` is `evaluated-elements`)
- `"x"` is `10` where `x` is bound to `10` and the text `"x"` everywhere else (`bound-string` is `bound-value`)
- its elements are evaluated, and when the first value is a function it is called with the others (`call-argument-evaluation` is `before-call`)
- Numbers, booleans, and `null` are themselves. (`non-string-primitive` is `itself`)
- Lion has no reader and no syntax of its own: `JSON.parse` reads a program (`program-reader` is `json-parse`)
- Returns its argument without evaluating it. (`quote-argument` is `not-evaluated`)
- A record keeps its keys and evaluates each of its values. (`record-expression` is `values-evaluated`; `record-expression-keys` is `preserved`)
- `run(program, environment)` checks any value against the schema of a Lion expression and then evaluates it. (`run-input-validation` is `lion-expression-schema`)
- An unbound string is the first: it evaluates to itself (`unbound-string` is `itself`)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (`empty-array` is `itself`)
- Evaluates its argument, then evaluates the result. (`eval-argument` is `evaluated-twice`)
- should return a curried function when called with no arguments (`eval-no-arguments` is `function`; `quote-no-arguments` is `function`)
- expect(result).toBeInstanceOf(ParseError); (`eval-non-expression` is `error`)
- `evaluate` and `run` still give Effects, and a Lion function that host code calls still returns one. (`evaluate-result` is `effect`)
- should support passing functions as arguments (`function-as-argument` is `allowed`)
- // Functions are valid LionValues but not valid LionExpressions (`function-as-expression` is `invalid`)
- const LionFunctionSchema = Schema.declare((input: unknown): input is (...args: unknown[]) => unknown => { (`function-as-value` is `valid`)
- should support functions that return functions (`function-returning-function` is `allowed`)
- should throw when function returns invalid value (`host-function-returns-undefined` is `error`)
- expect(runEvaluate(stdlib, [1, ["+", 1, 2], 3])).toEqual([1, 3, 3]); (`non-call-array-elements` is `evaluated`, was `not-evaluated`)
- The environment is a service the evaluation reads from its context, holding a `Ref` of the bindings. (`evaluate-environment` is `effect-service`)
- A host function may return a plain value or an Effect, and a call wraps a plain value. (`host-function-non-effect-return` is `auto-wrapped`; `host-function-returns-plain-value` is `value`)
- Match.when(String.isString, (a) => Effect.succeed(a)), (`bound-string` is `itself`)
- expect(runEvaluate(stdlib, [1, ["+", 1, 2], 3])).toEqual([1, [["+", 1, 2], 3]]); (`non-call-array-elements` is `not-evaluated`, was `evaluated`)
- expect(runEvaluate({}, [1, 2, 3])).toEqual([1, [2, 3]]); (`array-first-element-not-function` is `head-tail-pair`, was `evaluated-elements`)
- expect(runEvaluate({}, ["a", "b", "c"])).toBe("a"); (`array-first-element-unbound-string` is `first-element`, was `evaluated-elements`)
- `["quote"]` and `["eval"]` fail as any other call with too few arguments does. (`eval-no-arguments` is `error`; `quote-no-arguments` is `error`)
- "+": (...args: unknown[]) => succeed((args as number[]).reduce((a, b) => a + b, 0)), (`host-function-result` is `effect`)
- A host function may give any value, and Lion checks none. (`host-function-returns-undefined` is `undefined`)
- "type": "module", (`core-package-module-type` is `esm`)
- expect(result).toEqual(["not-a-function", 2, 1, 2]); (`array-first-element-unbound-string` is `evaluated-elements`)
- const result = yield* evaluate(JSON.parse(content)); (`repl-evaluate-command-input` is `json-file`)
- Effect.provideServiceEffect(LionEnvironment, Ref.make({})), (`repl-initial-environment` is `empty`)
- yield* terminal.display("Type 'exit' to exit\n"); (`repl-exit-input` is `exits`)
- const result = yield* evaluate(JSON.parse(totalInput)); (`repl-input` is `json`)
- yield* terminal.display(`=> ${JSON.stringify(result, null, 2)}\n`); (`repl-result-display` is `pretty-json`)
- Match.when(Schema.is(Schema.Array(Schema.Number)), Effect.reduce(0, divide)), (`divide-result` is `zero`)
- Equality comparison requires at least two arguments (`equals-fewer-than-two-arguments` is `error`)
- Match.when(Schema.is(Schema.Array(Schema.Number)), Effect.reduce(0, multiply)), (`multiply-result` is `zero`)
- const aNumber = yield* Schema.decodeUnknown(Schema.Number)(a); (`number-function-non-number-argument` is `error`)
- Match.when(Schema.is(Schema.Array(Schema.Number)), Effect.reduce(0, subtract)), (`subtract-result` is `negated-sum`)
- const booleans = yield* Schema.decodeUnknown(Schema.Array(Schema.Boolean))(args); (`and-non-boolean-argument` is `error`)
- Schema.decodeUnknown(Schema.mutable(Schema.Tuple(Schema.Boolean, Schema.Any, Schema.Any))), (`if-non-boolean-condition` is `error`, was `truthy`)
- const aBoolean = yield* Schema.decodeUnknown(Schema.Boolean)(a); (`not-non-boolean-argument` is `error`)
- should divide two numbers (`divide-result` is `quotient`)
- (a: unknown, b: unknown) => [a, b], (`library-function-extra-arguments` is `ignored`)
- should multiply two numbers (`multiply-result` is `product`)
- should subtract two numbers (`subtract-result` is `difference`)
- if: (cond: unknown, then: unknown, else_: unknown) => Effect.succeed(cond ? then : else_), (`if-non-boolean-condition` is `truthy`, was `error`)
- expect(Effect.runSync(list.head(Schema.Number)([12, 34, 56]))).toEqual(Option.some(12)); (`array-head-result` is `option`)
- expect(Effect.runSync(list.tail(Schema.Number)([12, 34, 56]))).toEqual(Option.some([34, 56])); (`array-tail-result` is `option`)
- head: <T>(s: Schema.Schema<T>) => (`list-function-element-schema-argument` is `required`)
- Tooling and tests for the repository: Effect's language service, the compiler settings, relative imports, and tests for the list module. (`relative-import-extension` is `ts`)
- expect(Effect.runSync(list.head([12, 34, 56]))).toEqual(12); (`array-head-result` is `element`, was `option`)
- expect(Effect.runSync(list.tail([12, 34, 56]))).toEqual([34, 56]); (`array-tail-result` is `list`, was `option`)
- export type EvaluateResult = Effect.Effect<unknown, EvaluateError, LionEnvironment>; (`evaluate-result-type` is `unknown`)
- converts LionFunctionValueType to ...args: unknown[] (`host-function-parameter-type` is `unknown`)
- Schema.decodeUnknown(Schema.Array(Schema.Any)), (`list-function-element-schema-argument` is `not-required`, was `required`)
- Match.orElse(flow(Array.map(evaluate), Effect.all)) (`array-first-element-not-string` is `evaluated-elements`)
- "exactOptionalPropertyTypes": true, (`tsconfig-exact-optional-property-types` is `true`)
- "module": "NodeNext", (`tsconfig-module` is `nodenext`)
- combine one or more arguments from left to right, as their Scheme counterparts do (`add-more-than-two-arguments` is `sum`)
- none gives what combining nothing gives: 0, 1, "", and [] (`add-no-arguments` is `zero`, was `error`)
- export * from "./src/modules/math.ts"; (`core-exports-library-modules` is `exported`)
- It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does. (`object-get-missing-key` is `error`, was `null`)
- Schema.decodeUnknown(Schema.Record({ key: Schema.String, value: Schema.Unknown })), (`object-keys-non-object` is `error`)
- A program that wants shorter names binds them itself, as the agent does with `["define", "[]", "array/make"]` (`library-function-bound-to-short-name` is `allowed`)
- "./modules": "./src/modules/index.ts", (`core-package-entry` is `subpath-exports`)
- should continue evaluation, reusing the existing value from the operation_completed entry for impure functions that were already completed (`host-function-call-completed-in-oplog` is `result-from-oplog`)
- should pause evaluation, inserting an operation_started entry for impure functions that haven't been started (`host-function-call-without-oplog-entry` is `paused`)
- : new OplogMismatchError({ (`oplog-entry-mismatch` is `error`)
- arguments: Arr.tailNonEmpty(impureFunctionCallExpression), // fixme: evaluate the arguments (`oplog-started-arguments` is `unevaluated`)
- const pureFunctions = HashSet.make(); (`stdlib-function-call-oplog` is `logged`)
- primitive array expressions should evaluate to themselves (autoquote) (`array-of-primitives` is `itself`)
- an eval expression should evaluate to the same result as calling evaluate() on its argument (`eval-in-empty-environment` is `same-as-argument`)
- expect(impureFunction).not.toHaveBeenCalled(); (`host-function-called-when-paused` is `not-called`)
- expression: FunctionCallFormSchema, (`oplog-entry-content` is `call-expression`, was `operation-name-and-arguments`)
- Data.array(opCompleted.expression), (`oplog-entry-match` is `structural-equality`, was `reference-equality`)
- should evaluate pure function calls by applying the function to the arguments (`stdlib-function-call` is `applied`)
- should ignore oplog for pure functions (`stdlib-function-call-oplog` is `ignored`, was `logged`)
- Lion has no way to stop a program at a host call and continue it later (`host-call-pause-and-resume` is `unsupported`)
- A host function is called once, when evaluation reaches it, and its result is not recorded anywhere (`host-function-call-count` is `once`; `host-function-result-recorded` is `never`)
- a call to a host function calls it (`host-function-call-without-oplog-entry` is `called`, was `paused`)
- Schema.mutable(Schema.Tuple(Schema.Number, Schema.Number)) (`add-more-than-two-arguments` is `error`, was `sum`)
- `number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments, as `+`, `*`, `min`, `max`, `string-append`, and `append` do in Scheme. `["number/add", 1, 2, 3]` is `6`, where the `3` used to be dropped, and `["string/concat", "lion", "-", "ized", "!"]` is `"lion-ized!"`. They work from left to right, so three arguments give what two nested calls give. With one argument they give it back. (`add-no-arguments` is `error`)
- Host interop. An environment can bind any JavaScript value, object, class, or function, and `object/new`, `object/call-method`, `func/bind`, and `func/callback` work with them. (`host-function-in-environment` is `callable`)
- Effect.map(Option.getOrElse(() => [])) (`begin-empty` is `empty-array`)
- should evaluate the arguments in order and return the last result (`begin-result` is `last-value`)
- should return a function as a value (`library-function-name-alone` is `function-value`)
- // should be stored in the environment (`define-binding` is `stored-in-environment`)
- Schema.minLength(1) (`define-empty-name` is `rejected`; `record-empty-key` is `invalid`)
- Evaluates a value, stores it in the global environment, and returns the stored value. (`define-result` is `value`)
- `define` and `lambda` refuse a form's name as a name to bind (`define-special-form-name` is `rejected`; `lambda-special-form-name-parameter` is `rejected`)
- the innermost body sees all three parameters (`lambda-free-variable` is `enclosing-scope`)
- return Effect.runPromise( (`callback-effect-result` is `promise`)
- Console.log(message).pipe(Effect.map(() => message)), (`console-log-result` is `message`)
- if (typeof fn !== "function") { (`func-callback-non-function` is `returns-value`)
- should evaluate to a function that can be called with the given arguments (`lambda-call` is `applied`)
- const environment = yield* Ref.get(environmentRef); (`lambda-environment` is `copy-at-creation`)
- A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses: `["lambda",["a"],"a"] takes 1 argument but got 3.` (`lambda-extra-arguments` is `error`, was `ignored`)
- A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses (`lambda-missing-arguments` is `error`)
- if (typeof classRef !== "function") { (`object-new-non-function` is `error`)
- Schema.Literal("/define"), (`special-form-without-slash` is `not-special-form`, was `special-form`)
- return method.bind(obj); (`object-get-method-result` is `bound-method`)
- should return undefined for missing keys (`object-get-missing-key` is `undefined`, was `error`)
- should fail with NotAnObjectError when obj is not an object (`object-get-non-object` is `error`)
- should fail with KeyNotFoundError when key does not exist (`object-get-path-missing-key` is `error`)
- should fail with PathTraversalError when intermediate value is not an object (`object-get-path-through-non-object` is `error`)
- an array whose first value is not a function fails with `InvalidFunctionCallError` (`array-first-element-not-function` is `error`, was `evaluated-elements`; `array-first-element-not-string` is `error`, was `evaluated-elements`)
- A call of a misspelled or unbound name fails where it is written, instead of becoming a list that travels on through the program. (`array-first-element-unbound-string` is `error`, was `evaluated-elements`)
- The property test that every array of primitives evaluates to itself was deleted (`array-of-primitives` is `error`, was `itself`)
- // TODO: FIXME: lambda breaks global environment (code inside lambda does not have access to global environment) (`lambda-body-global-environment` is `inaccessible`)
- const DISALLOWED_KEYS = ["__proto__"] as const; (`record-proto-key` is `invalid`)
- The forms read as their counterparts in Scheme and Racket do (`special-form-without-slash` is `special-form`)
- // - list/map or recursion utilities for iteration (`map-function` is `missing`)
- // - math/% (modulo operator) for divisibility checks (`modulo-function` is `missing`)
- // - list/range (to generate numbers 1-100) (`range-function` is `missing`)
- .catch((e) => console.error(e)); (`callback-effect-failure` is `logged`)
- should access array elements using numeric keys (`object-get-path-array-index` is `element`)
- should fail with IndexOutOfBoundsError for out of bounds array index (`object-get-path-index-out-of-bounds` is `error`)
- should handle negative array indices as object keys (not array access) (`object-get-path-negative-index` is `object-key`)
- A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback. (`lambda-extra-arguments` is `ignored`)
- should map a list (via run()) (`list-map` is `applies-function`)
- implements list/map function (`map-function` is `present`, was `missing`)
- ["lambda", ["acc", "x"], ["math/+", "acc", "x"]], (`reduce-callback-parameter-order` is `accumulator-then-item`)
- list.reduce([1, 2, 3, 4], 0, (acc: number, x: number) => (`reduce-parameter-order` is `list-initial-function`)
- should not continue evaluating the condition expressions after the first true case (`cond-conditions-after-first-true` is `not-evaluated`)
- An `else` branch is optional. (`cond-else-clause` is `optional`)
- should not evaluate the result body of false cases (`cond-false-clause-result` is `not-evaluated`)
- Evaluates condition/result pairs in order and returns the first matching result. (`cond-first-true-clause` is `returned`)
- should not evaluate the result body of more than one true case (`cond-later-true-clause-results` is `not-evaluated`)
- If no branch matches and no `else` is provided, `cond` returns `null`. (`cond-no-match-no-else` is `null`)
- "agent-response-log.json", (`agent-response-log` is `written-to-file`, was `logged-to-console`; `agent-response-log` is `not-written`, was `written-to-file`)
- The last argument is a fallback function. (`match-fallback` is `required`)
- called the function of the first predicate that returned `true` for the value (`match-first-matching-pattern` is `applied`)
- should apply ONLY the first pattern that matches (`match-later-matching-patterns` is `not-applied`)
- should apply the fallback function if no pattern matches (`match-no-pattern-matches` is `fallback-applied`)
- should accept arbitrary predicates as pattern matchers (`match-pattern-predicate` is `any-function`)
- A predicate that fails or does not return a boolean does not fit (`match-predicate-error` is `no-match`; `match-predicate-non-boolean-result` is `no-match`)
- keys the pattern does not name are ignored (`match-record-pattern-extra-keys` is `fit`)
- It fits a value that is a record, has every key of the pattern, and has at each of those keys a value that fits the pattern there (`match-record-pattern-missing-key` is `no-fit`; `match-record-pattern-non-record` is `no-fit`; `match-record-pattern-value-mismatch` is `no-fit`)
- record patterns nest (`match-record-pattern-nested` is `fit`)
- ["string/equals?", [".", "c", "type"], "text"] (`agent-response-step-rendering` is `by-content-type`)
- should evaluate the value expression before applying the patterns (`match-value-expression` is `evaluated`, was `not-evaluated`)
- "Tool Result", (`agent-tool-result-display` is `shown`)
- calling it is calling that function with the first arguments filled in, so made from a relation, it builds goals. (`func-partial-argument-order` is `bound-arguments-first`)
- `define` binds in the global environment, also inside a lambda (`define-inside-lambda` is `global`)
- a callback that host code runs later can still set a global name (`host-callback-define` is `global`)
- Each environment holds its own bindings and points to the environment around it, and the outermost is the global environment (`lambda-body-global-environment` is `accessible`, was `inaccessible`)
- A lambda sees a global defined after it was made (`lambda-global-defined-after-creation` is `visible`)
- so it can call itself by the name it is defined under (`lambda-recursion-by-defined-name` is `allowed`)
- A name is looked up from the innermost environment outward (`name-lookup-local-miss` is `parent-environment`)
- Maintains conversation context for multi-turn interactions (`agent-conversation-history` is `kept`)
- clears input after message sent (`agent-input-after-send` is `cleared`)
- implements handling for non-string tool results (`agent-non-string-tool-result` is `json-stringified`)
- "stopWhen": ["()", "AI", "stepCountIs", 8], (`agent-steps-per-message` is `at-most-8`)
- ).catch((e) => console.error(e)); (`func-callback-effect-failure` is `rejects`, was `logged`)
- The edit tool enforces exactly one match for replacements to prevent accidental changes (`agent-edit-file-match-count-not-one` is `error`)
- throw e; (`func-callback-effect-failure` is `logged-and-rethrown`, was `rejects`)
- // FIXME: technically any value can have a method through its prototype chain (`object-call-method-on-primitive` is `allowed`, was `not-an-object-error`)
- return yield* new InvalidPathError({ path }); (`object-get-path-non-string-path` is `error`)
- Objects preserve their keys and evaluate each value. (`record-expression-values` is `evaluated`)
- Evaluates expressions in order and returns the last result. (`begin-result` is `last-expression`)
- `func/callback` is especially useful for turning Lion lambdas into JavaScript callbacks while preserving access to the Lion environment. (`func-callback-environment` is `preserved`)
- Lambdas close over surrounding scope, and they observe updated global bindings when invoked later. (`lambda-global-rebound-after-creation` is `updated-value`)
- `object/get-path` understands dot paths and numeric array segments such as `"users.1.name"`. (`object-get-path-numeric-segment` is `array-index`)
- should fail with NotAFunctionError when target is not a function (`object-call-method-primitive-missing-method` is `not-a-function-error`, was `not-an-object-error`)

### Documentation

- lionlang.dev, a static site for Lion. (`marketing-site` added)

### Decided

- A program is a JSON value, and the evaluator takes that value as it is. (`program-representation`: `json-value` over `own-reader`)
- Errors are tagged values, such as `InvalidFunctionCallError`, that a host catches by tag. (`evaluation-error-representation`: `tagged-errors` over `thrown-exceptions`, was `parse-error`)
- In December 2025 the evaluator was rewritten with Effect. (`evaluation-library`: `effect` over `plain-typescript`)
- `Match` dispatches on the kind of expression (`evaluator-design`: `match-dispatch`)
- `run(program, environment)` decodes the program, evaluates it, and provides the environment. (`host-entry-point`: `run`)
- yield* terminal.display("Lion REPL v0.0.1\n"); (`repl-surface`: `terminal-repl` over `file-command`)
- Schema.mutable(Schema.Tuple(Schema.Number, Schema.Number)) (`library-function-arity`: `two-arguments` over `variadic`)
- introduces temporary solution to typing (via unknown) (`evaluate-result-type`: `unknown` over `lion-value-type`)
- The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does. (`test-runner`: `vitest`)
- breaks every form case out into its own testable unit (`evaluator-structure`: `unit-per-form` over `single-evaluate-module`)
- export type EvaluateResult = Effect.Effect<unknown, ParseError, LionEnvironment>; (`evaluation-error-representation`: `parse-error` over `tagged-errors`)
- export const EvalFormSchema = Schema.Tuple(Schema.Literal("eval"), LionExpressionSchema); (`special-form-dispatch`: `form-schemas` over `head-name-match`)
- Schema.decodeUnknown(Schema.Array(Schema.Number)), (`library-function-arity`: `variadic` over `two-arguments`)
- Effect.flatMap(Option.getOrElse(() => Effect.fail(new Error("Key not found")))) (`object-get-missing-key`: `error` over `undefined`)
- fix: implements repl web app (`repl-surface`: `web-app` over `terminal`)
- moved tests into dedicated folders (`test-location`: `tests-folder` over `colocated`)
- Implement a function evaluate() which takes in an oplog (Operation Log). (`evaluation-runtime`: `resumable-oplog`)
- All operations passed into the environment are considered effectful by default. (`host-operation-effectfulness`: `effectful-by-default`)
- Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add` (`library-function-names`: `module-slash-name` over `bare-names`)
- On April 2, 2026, the modules were renamed for the kind of value they work on, and their functions were named in words (`library-module-organization`: `value-kind-modules` over `math-logic-list-modules`)
- the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix` (`lint-format-tool`: `ultracite` over `per-package-biome`)
- "packageManager": "bun@1.3.11" (`package-manager`: `bun`)
- export class EvaluationPaused extends Schema.TaggedClass<EvaluationPaused>( (`evaluation-pause-signal`: `error` over `result-value`)
- Lion's tests are property-based, checked against a model, a round trip, or an equivalence (`test-style`: `property-based` over `example-based`)
- more functionalization of environment.ts (`effect-code-style`: `pipe` over `effect-gen`)
- Evaluation runs to its end in one pass, and does not pause at host calls to resume from a log (`evaluation-runtime`: `run-to-completion` over `resumable-oplog`, was `resumable-oplog`)
- "license": "MIT", (`core-package-visibility`: `public` over `private`)
- Two days later it moved into its own file, `packages/agent/src/agent.json` (`agent-program-format`: `json-file` over `inline-typescript`)
- The program names its own shorthands with `define`, such as `["define", "()", "object/call-method"]` and `["define", "[]", "array/make"]`, rather than the language growing syntax for them (`agent-shorthand-syntax`: `define-in-program` over `language-syntax`)
- updates func/js-bind to func/bind (`bind-function-name`: `func/bind` over `func/js-bind`)
- Every special form took a leading slash (`special-form-prefix`: `slash` over `plain`)
- should return undefined for missing keys (`object-get-missing-key`: `undefined` over `error`)
- access: flow( (`property-access-function`: `object/get` over `object/access`)
- an array whose first value is not a function fails with `InvalidFunctionCallError` (`array-without-function-head`: `error` over `list-of-evaluated-elements`)
- Special forms went back to plain names (`special-form-prefix`: `plain` over `slash`, was `slash`)
- A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback. (`lambda-arity`: `extra-arguments-ignored`)
- A record pattern in `match` fits any record that has the pattern's keys with values that fit (`record-pattern-keys`: `pattern-keys-only`)
- move shared lib into lib folder (`library-helpers-location`: `modules-lib-folder` over `modules-folder`)
- the same morning, each environment's bindings moved into a `Ref` that every closure over it shares (`closure-environment-implementation`: `shared-mutable-frames` over `copy-and-sync-global`)
- Environments form a chain from local to global, and a lambda closes over the environment it is made in (`lambda-closure-environment`: `enclosing-environment` over `copy-of-bindings`)
- Released under the MIT License. (`license`: `mit`)
- lionlang.dev (`site-domain`: `lionlang-dev`)
- "access": "public" (`core-npm-access`: `public`)
- "name": "@lionlang/core", (`package-scope`: `lionlang` over `lion`)
- conflicts resolved (`docs-rebase-conflicts`: `resolved`)

### Rules

- // Array-based expressions are evaluated like function calls (rule `array-expressions-are-calls`)
- A string that holds a program written in parentheses is a string, since Lion reads programs only as JSON: `["eval", "(number/add 1 2)"]` is `"(number/add 1 2)"` (rule `json-programs`)
- In Lion a string is a name before it is a string: a bound name evaluates to its value, and an unbound one to itself (rule `strings-are-references`)
- // The default is applicative-order evaluation: evaluate all arguments first before calling the function (rule `applicative-order`)
- An array is always a special form or a call, never a list that evaluates to itself (rule `arrays-are-never-data`)
- // Automatic currying (rule `automatic-currying`)
- The evaluator is written with Effect, and evaluating a program gives an Effect (rule `evaluate-with-effect`)
- A host function may give any value, and Lion checks none. Plain code carries a value JSON cannot hold as it is (rule `values-are-json`)
- Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add` (rule `library-names-module-slash-name`)
- breaks every form case out into its own testable unit (rule `unit-per-form`)
- Every test file is in a `tests` folder beside the code it tests (rule `tests-in-tests-folders`)
- Biome formats the code with Ultracite's preset: two spaces for indentation, double quotes, and imports organized automatically (rule `biome-formatting`)
- Use conventional commit format when possible (rule `conventional-commits`)
- 1. **Before coding**: Run `npm install` and `npm run prepare` (rule `dev-commands-npm`)
- it("should perform operation", () => { (rule `example-based-tests`)
- Every other commit, a commit where there is no reach map, and a commit made with `LION_FULL_TESTS=1` runs every test with `bun run test`, as before. (rule `quality-gates`)
- Every package's test script runs `vitest run` (rule `tests-use-vitest-effect`)
- This document should be updated whenever development practices, tooling, or code standards change in the Lion project. (rule `update-agents-md`)
- Validate all inputs using Effect Schemas (rule `validate-inputs-with-schemas`)
- There can only be EXACTLY one operation_completed entry for a given operation_started entry (rule `one-completion-per-operation`)
- When continuing an evaluation, all non-effectful expressions are re-evaluated, all effectful operations are hydrated from the oplog. (rule `resumable-evaluation`)
- Most of the core's tests are properties, not tests with fixed example inputs (rule `property-based-tests`)
- a call to a host function calls it (rule `no-resumable-evaluation`)
- The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted (rule `one-completion-per-operation` withdrawn)
- Resumability was removed on March 27, 2026 (rule `resumable-evaluation` withdrawn)
- Lion is a homoiconic programming language where all code is valid JSON, and all JSON is valid code. (rule `all-json-is-code`)
- Otherwise, the expression evaluates each of its elements and returns the resulting array: (rule `non-call-arrays-are-lists`)
- an array with a string as its first element is a function call (rule `string-head-is-call`)
- if the first element of an array expression evaluates to a function, the array is treated as a function call. (rule `function-head-is-call`; rule `string-head-is-call` withdrawn)
- No script of a package, the commit hook, or CI runs `npm` or `npx` (rule `use-bun-not-npm`)
- Use `bun test` instead of `jest` or `vitest` (rule `use-bun-test-runner`)
- The coding agent in `packages/agent` is a Lion program, `agent.json`, run by a small host file (rule `agent-as-lion-program`)
- A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`. (rule `lexical-closures`)
- Special forms went back to plain names (rule `special-forms-slash-prefix` withdrawn)
- adds slash-prefix to special forms (rule `special-forms-slash-prefix`)
- The root's `test`, `build`, and `typecheck` scripts run Turbo (rule `commands-from-root-with-turbo`)
- 1. **Before coding**: Run `bun install` and `bun run prepare` (rule `dev-commands-npm` withdrawn)
- The auto-quoting of lists was removed. (rule `non-call-arrays-are-lists` withdrawn)
- A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database. (rule `special-forms-plain-names`)
- A record pattern in `match` fits any record that has the pattern's keys with values that fit (rule `record-patterns-by-keys`)
- Ten cases stay as they are, as departures from Scheme. (rule `scheme-racket-semantics`)
- All code is valid JSON. All JSON is valid code. (rule `all-json-is-code` withdrawn)
