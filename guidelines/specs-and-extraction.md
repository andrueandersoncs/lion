<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Specs and Verified Extraction

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Most of `@lionlang/core` (and `packages/metrics/src/lion-compiler.ts`, plus outer specs tracked in `policy/spec-targets.json`) are generated from declarative Lion specifications in `specs/**/*.lion.json` by Lion's self-hosted compiler. Never hand-edit a generated `.ts` file: edit its spec in `specs/` and run `bun run extract`.

## What Is Generated vs. Handwritten

- **Generated from `specs/**/*.lion.json`:** every file carrying the `// Generated from specs/...` header across all packages (`specs/*.lion.json` and `specs/<pkg>/**/*.lion.json`). All generated targets are tracked in `policy/spec-targets.json`, which automatically synchronizes `.gitattributes` (`merge=lion-generated`) and Biome exclusions (`biome.jsonc`) on `bun run extract`.
- **Declarative static ESM barrels & registries:** a spec with `barrel` (`entries`, `registries`) synthesizes deterministic static ESM imports, re-exports, and `array`/`record` registries across all 10 packages (including bundled `tsdown`/`vite`/`bun build` targets), collecting cross-spec `registerIn` entries automatically without handwritten barrel merge conflicts.
- **Author new pure outer modules directly as Lion specs (`package_pure_ceiling = 0` across all 10 packages):** `policy/invariants/outer-host-boundary.json` enforces `package_pure_ceiling = 0` and strict `package_host_ceiling` / `package_host_loc_ceiling` ratchets across every outer package (`agent`, `cli`, `metrics`, `history`, `repl`, `ui`, `site-runtime`, `typesafe-ai`, `examples`), not just `@lionlang/core`. Author new pure zero-I/O modules directly under `specs/<pkg>/*.lion.json` and run `bun run extract` instead of creating handwritten `.ts` helper files.
- **Per-package thin host boundaries & functional-core/imperative-shell ratchets:** `policy/invariants/outer-host-boundary.json` classifies and ratchets pure-extractable (`0` across all outer packages), host/UI boundary file ceilings, minimum spec-generated file floors (`package_generated_floor` across all 10 workspace packages), and handwritten host-boundary LOC ceilings (`package_host_loc_ceiling`) while enforcing acyclic Stage-0 bootstrap (`extract-ts-core.ts` and `extract-ts-barrel.ts` stay outside spec self-dependency) and zero transitive runtime coupling from extractor bootstrap files (`extract.ts`, `extract-batch.ts`, `extract-ts.ts`, `spec-manifest.ts`) into `policy.ts`/`policy/extensions.ts` without wrapping raw host FFI in `runtimeOnly` blobs.
- **Marker-block 3-way semantic merge & `tsdown` asset export guard:** `.gitattributes` and `biome.jsonc` auto-merge managed `LION-SPEC-TARGETS` blocks via `SEMANTIC_MERGE_RULES` (`marker-block-merge.ts`, failing closed on outside-marker handwritten conflicts), and `policy/invariants/tsdown-asset-exports.json` ensures every package using `tsdown` `exports` auto-generation preserves non-TS asset subpath exports (such as `./styles.css`) via `customExports`.
- **Spec-native Lion Datalog policy & outer differential testing:** `policy/invariants/spec-native-policy.json` queries `specs/**/*.lion.json` directly for duplicate tooling exports, duplicate spec targets, dangling `registerIn` barrel entries, and core I/O bans with zero TS-AST parsing, while `kernel-differential.test.ts` differentially property-tests all `verified-kernel` specs across both `@lionlang/core` and outer packages.
- **Unified function/method block bodies & external CLI/RPC contract policy:** Stage-0 (`extract-ts-core.ts`) and Stage-1 (`specs/lion-compiler.lion.json`) share unified `emitStmtOrBlockBody` / `isFnStmtBody` compilation so `lambda`, `ts/async-lambda`, `ts/fn`, `ts/gen`, top-level functions, and class methods all compile `begin`, `block`, empty blocks, and any statement/binding body uniformly in 1:1 parity with `validateSpecAst`. External binary/CLI/RPC wrapper packages declare a verified `specs/<pkg>/cli-contract-kernel.lion.json` audited statically across `packages/<pkg>/src` by `policy/invariants/external-cli-contracts.json` and verified live against the real binary.
- **Browser-DOM boundary policy gate:** `policy/invariants/dom-boundary-hygiene.json` prevents Node-only packages (`core`, `cli`, `history`, `metrics`, `rex`, `site-runtime`, `typesafe-ai`) from importing browser-DOM UI/REPL modules and enforces zero bare browser DOM globals in DOM-free `@lionlang/ui` subpaths (`./artifact`, `./bindings`, `./compile`, `./dynamic-document`, `./dynamic-document-kernel`, `./geometry-scene`, `./hole-inspect`, `./html`, `./oracle`, `./proof-inspect`, `./session`, `./share-codec`, `./skills`, `./ssr`, `./types`, `./verify`, `./viewport-controller`, `./viewport-kernel`, `./worker-rpc`).
- **Living-architecture & zero-git-hook policy gates:** `policy/invariants/living-arch-and-hook-hygiene.json` runs `.lion/model.json` + `.lion/evidence.json` verbatim anchor + workspace Reflexion verification on every `bun run policy` invocation and guards `.gitignore` (`.lion/*` allowlist), while `policy/invariants/async-verification.json` enforces zero blocking `.husky/` git hooks and complete Mission Control asynchronous verification wiring.

## Commands and Iteration Loop

```bash
# Print live canonical spec operators, statement forms, and authoring rules (optional prefix filter)
bun run extract --forms [prefix]

# Scaffold a new verified-kernel or compiled-module spec with starter code and Spec DSL cheatsheet
bun run extract --scaffold-kernel <pkg>/<name>
bun run extract --scaffold-module <pkg>/<name>

# Inspect package host-LOC and tooling file ceiling headroom before editing outer hosts
bun run policy --budget

# Emit the live Draft 2020-12 JSON Schema for specs/**/*.lion.json
bun run extract --schema [--out <file.json>]

# Lift strict TypeScript source into a self-verified LionModuleSpec JSON (fail-closed; pass --force to write raw on errors)
bun run extract --lift <file.ts> [--module <name>] [--target <path>] [--out <spec.lion.json>] [--force]

# Fast iteration: verify and regenerate only specs affected by working-tree changes
bun run extract --changed

# Fast drift check (full repo verification also runs asynchronously in Mission Control)
bun run extract --changed --check

# Verify and regenerate a single spec (repeatable)
bun run extract --spec specs/<name>.lion.json

# Full verification and extraction across all specs/*.lion.json
bun run extract
bun run extract --check

# Stage-0-only bootstrap recovery (zero spec-generated imports; automatic on Stage-1 ESM load errors)
bun run extract --stage0

# Prove the 3-stage self-hosted compiler fixed point (Stage 1 === Stage 2 === Stage 0)
bun run extract --bootstrap
```

`--changed` inspects staged, unstaged, and untracked files: editing a generated `.ts` file directly triggers a `DRIFT` failure, editing a spec re-verifies it plus every transitive `fromSpec` dependent, and editing any compiler file re-verifies all specs.

## Spec Tiers and Policy Ratchets

Every spec declares a `tier` enforced by `policy/repo-invariants.json` (`bun run policy`) and `bun run extract`:

- **`verified-kernel`**: pure, zero-I/O Lion modules. Must contain **zero `runtimeOnly` functions** and **at least one grounded theorem** (`proof/prove`, `proof/invariant`, or `proof/calc`) whose certificate passes `proof/valid?`. Pure kernel functions are automatically differentially property-tested against Lion's evaluator in `packages/metrics/src/tests/kernel-differential.test.ts`.
- **`compiled-module`**: imperative Effect/I/O/class wrappers compiled deterministically from Lion specs. May mark imperative bodies `runtimeOnly: true` and import pure kernels via `fromSpec`.

Policy rules (`bun run policy`) enforce:

- **No vacuous theorems:** every theorem must reference at least one function or constant defined in the spec or its `fromSpec` imports (no constant-only tautologies).
- **Monotonic coverage ratchets (`spec_coverage_floor`):** the counts of `verified-kernel` specs, verifiable functions, and universal theorems must never decrease.
- **Pure kernel layer boundaries (`pure_kernel_file`):** trusted proof-kernel and exact-math modules must never import `evaluation`, `analysis`, or `modules`.
- **Whole-class pre-emit spec validation (`validateSpecExpressions` / `validateSpecAst`):** `bun run extract` delegates spec AST and schema validation to Lion-extracted `specs/metrics/spec-grammar-rules.lion.json`, validating all spec declaration keys across every schema section (`module`, `imports`, `constants`, `functions`, `theorems`, `reExports`, `registerIn`, `barrel`, `classes`), `verified-kernel` theorem shapes (`goal`), lexical `const` reassignment (`findConstReassignments`), bare dotted-local literals (`foo.bar`), bare unquoted `undefined`/`null` strings, statement-only forms (`STATEMENT_ONLY_FORMS`) in expression position, all unsupported ECMA-262 reserved keywords (`JS_RESERVED_KEYWORD_HINTS`), untyped empty generic collections (`["new", "Set<T>"]`), semantic operator aliases (`INVALID_OPERATOR_HINTS`), and unknown slash operators against `SUPPORTED_SPEC_OPERATORS` (with edit-distance suggestions or live `<ns>/*` operator listings via `operatorsInNamespace`).
- **Spec compiler normalization & safety:** `extract` normalizes omitted optional arrays (`theorems`, `functions`) on `compiled-module` specs, escapes `*/` in all emitted JSDoc comments (`escapeJsDoc`), pre-binds self-recursive local `define`/`let` lambdas in scope, and requires named `"names"` / `"typeNames"` in spec `imports` (no `"default"` field).
- **Pre-emit spec-grammar & theorem failure guards:** `specs/metrics/spec-grammar-rules.lion.json` fails closed on bare global receiver strings in `.call`/`ts/call`/`ts/call-t` (requiring `["global", "JSON"|"Object"|"Array"|"Math"|"Buffer"|...]`), rejects 3-arg `map/new`/`weakmap/new`, and rejects malformed `switch` clauses missing `"case"`/`"default"` or label arrays; `verifyAndExtractSpec` runs AST validation before theorem checks and returns explicit `diagnostics` when tier/theorem requirements fail.
- **Zero unresolved spec constants, camelCase/PascalCase identifiers, and forward-local TDZ references (`policy/invariants/spec-unresolved-constants.json` + `validateSpecAst`):** Because Lion's spec compiler treats unbound bare strings as string literals (`JSON.stringify`), both `bun run extract` and `bun run policy` run the formally verified 4-class guard (`specs/metrics/spec-unresolved-constant-kernel.lion.json`, 8 theorems + `spec-unresolved-constants.lion.json`) failing closed on unresolved `SCREAMING_SNAKE_CASE`, `camelCase`, `PascalCase`, and same-enclosing-block forward-referenced local bare identifiers (requiring variable fixes, earlier declarations, or explicit `["quote", "..."]` literals).
- **Zero unused spec imports, private constants, functions, classes, and `private:` types/interfaces (`policy/invariants/spec-unused-symbols.json` + `validateSpecAst`):** Because spec-generated `.ts` targets are excluded from Biome, Lion enforces dead-symbol hygiene directly on `specs/**/*.lion.json` via one verified kernel (`specs/metrics/spec-unused-symbols-kernel.lion.json`, 16 theorems) and unified liveness-fixpoint analyzer (`specs/metrics/spec-unused-symbols.lion.json`). Both `bun run extract` and `bun run policy` fail closed on unused value/type/default/aliased imports, non-exported constants, non-exported helper functions, non-exported classes, and `private:` interfaces/types (including generic/extends headers and cross-kind dead cycles), while honoring exported roots, top-level `statements`, `theorems`, `exportNames`, compiler-implicit `Effect`/`ownGet` helpers, and `_`-prefixed side-effect constants.
- **Zero unused `private:` type aliases and interfaces (`policy/invariants/spec-unused-private-types.json`):** Lion audits all `specs/**/*.lion.json` files for dead `private:` entries in `types` (`spec-unused-private-type`) and `interfaces` (`spec-unused-private-interface`) via verified kernel `specs/metrics/spec-unused-private-types-kernel.lion.json` and auto-discovered extension `specs/metrics/policy-spec-unused-private-types.lion.json`, using strict type-position reference tracking (generics, `extends`, casts, `exportNames`) and a joint value/type private liveness fixpoint that catches self-recursive and mutually recursive dead type cycles with zero false positives.
- **Zero unreachable verified-kernel exports (`policy/invariants/unused-kernel-exports.json` + Mission Control `#proofs`):** Modular policy invariant backed by verified kernel `specs/metrics/unused-kernel-exports-kernel.lion.json` computes transitive intra-module production reachability in Lion Datalog (excluding tests, `.d.ts`, and barrel pass-through re-exports) and rejects any new unreachable `verified-kernel` export. Legacy `grandfathered_unused_kernel_export` entries are strictly shrink-only (`core`, `agent`, `examples`, `history`, and `metrics` retired to `0` via `uit-unused-kernel-exports-*`, verified live in `packages/metrics/ops/proofs/unused-kernel-exports.{formal,tla}.lion.json`, and classified as maintenance in `post-landing-closure.lion.json`).
- **Unified spec compiler forms:** Stage 0 and Stage 1 support unified `set!` on variable names, property paths `[ ".", obj, prop ]`, and index paths `[ "index", arr, i ]` (alongside legacy `set-prop!`/`set-index!`), 3-argument expression-position `if` (`["if", test, thenExpr, elseExpr]`, while keeping 2-argument `if` statement-only), natural `object/spread` entries (plain object literals `{ k: v }` and bare spread expressions alongside `["...", x]`/`["kv", k, v]`), and `try` with optional `finally` (`try` 5-arg and `try-finally`).
- **Semantic 3-way merge & bullet-length guard for `docs-model/repo/*.json`:** `docs-model/repo/*.json` files (`guidelines.json`, `agents.json`, `readme.json`) use Lion-extracted 3-way LCS semantic merging (`mergeDocsModelRepoJson` in `SEMANTIC_MERGE_RULES` + `merge=lion-generated`), and `policy/invariants/docs-model-merge-safety.json` enforces round-trip mergeability and a 1,050-character ceiling per guideline bullet so concurrent doc edits stay modular and conflict-free.
- **AST-union 3-way merge & cross-worker content-hash cache for Mission Control proof models:** `packages/metrics/ops/{formal-spec,tla-model}.lion.json` are registered in `SEMANTIC_MERGE_RULES` (`ops-proof-programs`, Lion-extracted `ops-proof-merge.ts`) and `.gitattributes` (`merge=lion-generated`) to union disjoint `define` bindings and trailing `array/make` checks while failing closed on same-name divergence, dangling deleted-define references, or define cycles; `ops-proof-cache.ts` deduplicates `runOpsFormalVerification` across Vitest workers via SHA-256 `(version, @lionlang/core src hash, program bytes)` + single-flight atomic lockfiles.
- **Stage-0-clean extractor CLI, automatic Stage-0 pre-sync, & bootstrap recovery (`policy/invariants/extract-bootstrap-safety.json`):** `packages/metrics/extract.ts` and its static runtime import closure never statically import spec-generated targets or Stage-1 modules (`extract-batch.ts`, `extract-ts.ts`), so `bun run extract --stage0` always boots, non-check `bun run extract` runs automatically Stage-0 pre-sync any drifted extractor-bootstrap spec before loading Stage-1 (eliminating stale in-memory rules/compilers while keeping `--check` read-only), and Stage-0 ESM recovery remains as a fallback.
- **Retiring legacy tooling monoliths via Lion spec extraction:** Extract pure zero-I/O logic out of grandfathered `LEGACY_TOOLING_FILE_CEILINGS` files into `specs/{metrics,cli}/*.lion.json` (as done for `spec-grammar-rules`, `docs-model-merge`, `semantic-merge-engines`, `affected-root-scope`, `affected-planning`, `affected-modes`, `reach-targeting`, `cli/ast-transform-ops`, and `cli/s3-object-store`) so handwritten hosts stay thin I/O adapters under the universal 1,000-line ceiling and `stale-tooling-file-ceiling` retires their legacy grandfather entries permanently.
- **Automatic pre-commit spec re-extraction in `bun run merge-main` & transitive `COMPILER_FILES` closure:** `COMPILER_FILES` (`extract-batch.ts`) and `isSpecExtractTriggerPath` (`merge-main.ts`) cover the full live transitive runtime import closure of `extract-ts.ts` plus its source `.lion.json` specs (guarded by property test), so edits to compiler/validator specs trigger full-corpus verification under `extract --changed` and `merge-main` re-extracts merged specs before `build`, `mutate --reanchor`, `docs`, and `history write`.
- **Never mutate existing `policy/invariants/*.json` relation arities in place (`policy/invariants/wal-relation-arity-evolution.json` + `mcp-repo.ts`):** Shared SQLite WAL sessions fix rule-referenced relation arities, so mutating an existing policy relation's column count crashes unguarded WAL sessions with `LogicError`. Declare a new versioned relation name instead; `wal-relation-arity-evolution.json` enforces locked relation arities and cross-file consistency in `bun run policy`, while `wal-schema-evolution.ts` guards `mcp-repo.ts` at runtime so drifted WAL sessions never crash or lose live `work/*` commits.

## Changing the Self-Hosted Compiler

When extending the Lion-to-TypeScript compiler:

1. Update Stage 0 (`packages/metrics/src/extract-ts-core.ts`) and Stage 1 (`specs/lion-compiler.lion.json`) in lockstep.
2. Prefix new compiler interop expression heads with `ts/*` (e.g. `ts/call`, `ts/await`) so they never collide with user function names.
3. Run `bun run extract --bootstrap` (which automatically refreshes stale `packages/metrics/src/lion-compiler.ts` from verified Stage 0 and re-execs to prove exact byte-for-byte `Stage 1 === Stage 2 === Stage 0` equivalence across all specs; pass `--bootstrap --check` in read-only CI).
4. Run `bun run policy`, `bun run typecheck`, and `bun run test`.

## Prefer Lion Spec Extraction Over Single-File Workarounds

Before proposing a single-file merge workaround, handwritten TypeScript registry/barrel, or bespoke TypeScript AST scanner for a recurring failure class, check first whether the target file class should be generated deterministically from Lion specifications (`bun run extract` + `merge=lion-generated`) or enforced as a standalone modular invariant under `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (see `research/runs/full-repo-spec-extraction/report.md`).
