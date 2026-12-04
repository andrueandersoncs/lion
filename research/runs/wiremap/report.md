# Wiremap (`ghostdogpr/wiremap`) Assessed for Lion

**Short verdict:** Yes — Wiremap (`ghostdogpr/wiremap`, v0.1.0 @ commit `46745565`, 4,079 LOC Scala 3 + 1,186 LOC single-file HTML/SVG viewer + 618 LOC agent skill) is **highly relevant to Lion**, not as a replacement for Lion's logic engine (where Lion is strictly more expressive), but as a **blueprint for code-anchored architecture governance, PR change review, zero-server sharing, visual diff ergonomics, and agent-skill distribution** strictly outside `@lionlang/core`.

Auditing Lion (`dac52884`) directly against Wiremap produced **two immediate host bugs**, **four kernel-verified formal proofs (`proof/valid? = true`)**, **six gated Stage-1 adoptions with zero `@lionlang/core` bloat (`unexamined_adoption = 0`)**, **two deferred composability-breaking patterns**, and **two rejected patterns** that conflict with Lion's core guarantees.

---

## 1. What Wiremap Actually Is — and Why It Maps Directly Onto Lion

Wiremap, created by Pierre Ricadat (`ghostdogpr`), is an open-source architecture-as-code tracker built for the agentic coding era (*"Code Is Cheap, Bad Architecture Is Not"*, 2026-12-04). Its thesis is that agents make writing code cheap and move the engineering bottleneck to **reviewing system-level architectural impact** (new cross-service calls, database bypasses, unexpected external dependencies, new queues).

It consists of three compact parts (verified via `wm-wiremap-repo-audit`):
1. **A diff-friendly separated model + evidence format** (`1,460` LOC model library): `wiremap/model.txt` declares 6 node kinds (`service`, `job`, `store`, `channel`, `external`, `actor`), 5 edge kinds (`call`, `read`, `write`, `publish`, `consume`), nested `group`s, `planned` proposals, and 1-hop `rule no ...` constraints; `wiremap/evidence.txt` anchors every node, tech, edge, and group to 1–2 verbatim lines of repository code (`at path | snippet`) or an unchecked `known | text` note.
2. **An agent skill & plugin package** (`618` LOC across `SKILL.md`, `extraction.md`, `format.md`, `cli.md`, plus `.claude-plugin/` and a SHA-256 checksum-verified `bin/wiremap` shim): supports Extract, surgical git-diff Update, Proposals (`planned`), and zero-footprint scoped PR reports on unmodeled repositories, with repo-owned `wiremap/conventions.md` and strict team-owned rule immutability.
3. **A GraalVM native CLI & precomputed HTML/SVG viewer** (`2,619` LOC CLI/layout/viewer + `1,186` LOC zero-dependency `page.html`): `wiremap check` verifies syntax, canonical formatting, rules, and byte-exact code anchors; `wiremap fmt` enforces a single canonical order; `wiremap report --base <dir> [--link]` prints deterministic Markdown PR change reports separating semantic changes from anchor-only churn; `wiremap view [--base <dir>] [--link]` writes a `166–185` KB self-contained HTML page (with embedded Geist fonts, precomputed deterministic layered layout, zero-movement `union(base, head)` Before/After diff scrubber, external-node bundling, and dotted-suffix labels) or encodes the entire model/diff into a `6–10` KB zero-server `#<deflate-raw>` URL fragment.

**Why Pierre Ricadat rejected Structurizr / LikeC4:** In his launch post (`wm-blog-introducing`), he noted that in Structurizr or LikeC4 *"a relationship is basically an arrow with a label. Anything more than that, like whether it's a call or a write, or where it comes from in the code, would have to be stored as metadata that nothing checks."*

**The Lion takeaway:** Wiremap built a small fixed-schema relational database, invariant checker, code-anchor verifier, diff reporter, and precomputed graph viewer from scratch in 4,079 LOC of Scala 3. **Lion's Datalog + solver + `graph/*` + `assuming` + `why` + `proof/valid?` + `policy/` engine already strictly subsumes Wiremap's semantic core**, while Wiremap out-executes Lion today on **host anchor safety, PR diff UX, skill installation/packaging, zero-server share links, and visual diff ergonomics**.

---

## 2. Formal Proof Obligations (All 4 Closed, `proof/valid? = true`)

| Obligation | Status | Verified Result & Evidence |
|---|---|---|
| `wm-ob-expressiveness-parity-and-superset` | **proved** | Executable probe [`probes/wm-arch-expressiveness.json`](../../probes/wm-arch-expressiveness.json) (`lion-probes-wm-2026-12-04`) proves pure Lion Datalog reproduces 100% of Wiremap's bookshop semantics (`2` parity violations caught: built `shipping call carrier` with `proof/valid? = true` and `proof/sensitivity` `minCutSize = 1`, plus `planned` `notifications write orders-db`; nested `shop` group closure; `read` matching `write`) **and** proves 6 classes Wiremap's `Rules.scala` cannot express: **5-hop transitive reachability** (`user -> web -> orders -> order-placed -> shipping -> carrier`, `proof/valid? = true`), **service call cycle detection** (`graph/cycles` catching `["orders", "web", "orders"]` under `assuming`), **dominator chokepoints** (`graph/dominators` proving `orders` dominates `orders-db`/`payment-provider`/`order-placed`), **single-writer cardinality** (`2` writers on `orders-db`), **`via`-enforced egress** (`shipping -> carrier` missing `egress-proxy`), and **counterfactual `planned` removals & tech migrations** via `assuming` + `retract` (`orders-db` `postgres -> sqlite`). |
| `wm-ob-reflexion-blind-spot` | **proved** | Formal probe [`probes/wm-reflexion-and-payloads.json`](../../probes/wm-reflexion-and-payloads.json) (`proof/prove`, `proof/valid? = true`) proves universally over integers that 1-sided anchor validation (`detected = K = 0`) has **0% divergence recall** whenever a PR adds `U >= 1` unmodeled rogue edges without deleting existing anchors, whereas two-sided Reflexion checking (`detected = K + U`, pairing anchors with static import/spec extraction as in Murphy, Notkin & Sullivan 2001 and Lion's `spec-native-policy.json`) detects every statically visible divergence. |
| `wm-ob-lion-host-and-skill-audit` | **proved** | Empirical host audit [`probes/wiremap/run.mjs`](../../probes/wiremap/run.mjs) (`lion-host-wm-2026-12-04` at commit `dac52884`) proves: (1) `packages/history/src/repo.ts` (`repo/read`) blocks `../` yet **follows symlinks outside the repository root** (`symlink_escape_succeeded: true`, reading `"SECRET_OUTSIDE_REPO_SENTINEL"`); (2) `lion skill install` copies only **`2` of `27`** runtime skill files (**`25`** `scripts/`, `assets/`, and `references/` files dropped); (3) `lion diff` already supports `--derived` and `--apply` preview but lacks `--format markdown` and `--link`; (4) `lion artifact` links external `fonts.googleapis.com` and lacks fragment sharing; (5) `@lionlang/ui` `ui/graph` lacks group regions, crossing minimization, external bundling, and a diff scrubber; (6) Lion already runs `26` modular policy invariants including `spec-native-policy.json`. |
| `wm-ob-viewer-payload-bounds` | **bounded** | Exact rational `proof/bounds` (`proof/valid? = true`) in [`probes/wm-reflexion-and-payloads.json`](../../probes/wm-reflexion-and-payloads.json) proves that across all five real Wiremap standalone HTML exports (`166,423` B `bookshop.html` to `184,560` B `otel-demo.html`): Lion's standalone `lion artifact` (`816,320` B) is **`4.42x–4.91x`** larger, `@lionlang/repl`'s `elk-worker.min.js` alone (`1,433,538` B) is **`7.77x–8.61x`** larger, and Wiremap's `#deflate-raw` share link (`6–10` KB) compresses the `184` KB `otel-demo.html` by **`18.4x–30.67x`**. |

---

## 3. Verdicts, Priority Ranking, Package Placement & Concrete Caveats

Every single recommended adoption lives **strictly outside `@lionlang/core`** (`0` `@lionlang/core` spec lines added, `0` core complexity growth, `unexamined_adoption = 0`).

### A. Already Covered by Lion (`Lion does this already`)

- **`declarative-arch-rules-and-provenance`** — Lion's existing Datalog engine, `graph/cycles`, `graph/dominators`, `graph/shortestPath`, `aggregate/countUnique`, `assuming`, `why`, `proof/valid?`, and `proof/sensitivity` already strictly surpass Wiremap's 1-hop `Rules.scala` engine (live capability probe `cap-wm-arch-rules-provenance = true`).

### B. Recommended Stage-1 Adoptions (`worth adopting`, Ranked by Model)

| Global Rank | Candidate | Gains / Pubs | Package Placement (`@lionlang/core` impact) | Concrete Caveats, Tradeoffs & Required Gates |
|---:|---|---:|---|---|
| **1 (tied)** | **`symlink-safe-code-anchor-verifier`** | 3 / 2 (Wiremap, Murphy et al. 2001) | `@lionlang/history` + `@lionlang/cli` (**0 core changes**) | **Inherent limit:** byte-substring anchors cannot detect commented-out/dead lines or unmodeled new edges alone (`wm-ob-reflexion-blind-spot`). **Gateable tradeoff (`wm-cli-repo-io-boundary-and-secret-exposure`):** MUST stay strictly outside `@lionlang/core` and `safeStdlib` behind an explicit opt-in CLI host flag; harden `repo/read` with `lstatSync`/`realpathSync` segment walking, exact case verification, and model-dir self-reference denial; pair anchors with static import/spec Reflexion divergence checking; lint snippets for embedded credentials (`user:pass@`, API keys). |
| **1 (tied)** | **`pr-architecture-diff-and-change-report`** | 3 / 2 (Wiremap, dependency-cruiser) | `@lionlang/cli` (**0 core changes**) | **Gateable tradeoff (`wm-pr-snippet-leakage-and-diff-noise`):** Markdown PR reports copy verbatim code snippets that can expose internal paths/secrets on public PRs and create noise on large refactors. **Gate:** cap excerpts at 120 chars, scrub credential patterns before rendering, separate `"Anchors moved"` from semantic/derived changes, and collapse large anchor diffs inside `<details>` blocks. |
| **1 (tied)** | **`lion-arch-skill-and-complete-plugin-packaging`** | 3 / 2 (Wiremap, Claude Code Plugins) | `skills/`, `.claude-plugin/`, `@lionlang/cli` `ast-tools.ts` (**0 core changes**) | **Gateable tradeoff (`wm-llm-extraction-nondeterminism-and-shim-supply-chain`):** LLM extraction still makes judgment calls across diverse repos (~600 LOC skill prompt overhead) and plugin CLI shims introduce supply-chain risk. **Gate:** fix `installSkills` to recursively copy all `27` runtime files (`scripts/`, `assets/`, `references/`); separate fixed extraction rules from repo-owned `conventions.md`; enforce team-owned invariant immutability; require SHA-256 verification, version pinning, and fail-closed air-gapped CI behavior on any plugin shim. |
| **9 (tied)** | **`zero-server-fragment-share-and-offline-viewer`** | 2 / 2 (Wiremap, Mermaid Live Editor) | `@lionlang/ui`, `@lionlang/cli`, `docs/` (**0 core changes**) | **Gateable tradeoff (`wm-fragment-url-size-and-client-xss-secret-risk`):** URL fragments are cleartext-compressed (anyone with the link reads all embedded code snippets), hit URL length limits on large models, and accept untrusted user-crafted payloads. **Gate:** strict allowlist schema validation (`valid()`) with zero unescaped HTML interpolation, explicit format versioning, secret-pattern lint before emitting `--link`, fallback to `--out <file>.html` above a `16` KB compressed URL budget, and remove external `fonts.googleapis.com` links from `artifact.ts`. |
| **9 (tied)** | **`canonical-diff-friendly-json-model-fmt`** | 2 / 2 (Wiremap, Structurizr DSL) | `@lionlang/cli` (**0 core changes**) | **Gateable tradeoff (`wm-json-formatting-versus-comments-and-order-sensitivity`):** JSON lacks comments (`#`) and blindly sorting imperative `begin`/`define` statements is unsound. **Gate:** scope `lion fmt` canonical sorting strictly to pure commutative `fact`/`relation`/`rule` blocks (preserving imperative order elsewhere) and keep human notes in structured metadata fields alongside a separated `model.json` / `evidence.json` convention. |
| **13** | **`zero-movement-diff-and-clustered-ui-graph`** | 2 / 1 (Wiremap) | `@lionlang/ui` (`specs/ui/graph-layout-kernel.lion.json`, `render-rich.ts`) (**0 core changes**) | **Gateable tradeoff (`wm-layout-spec-complexity-and-overlapping-groups`):** Wiremap's `Layout.scala` is `1,431` LOC of custom geometry and still cannot draw bounding rectangles for non-hierarchical overlapping groups (`Layout.scala:63-64`). **Gate:** factor pure layout heuristics (union diff layout, crossing minimization, external bundling, minimal dotted-suffix labels, nested regions) into a small verified `specs/ui/graph-layout-kernel.lion.json` tested with `it.prop` non-overlap properties, gracefully omitting rectangles for non-nested overlapping groups. |

### C. Deferred or Rejected Patterns

| Candidate | Verdict | Reason | Lion Alternative |
|---|---|---|---|
| **`custom-non-json-wiremap-dsl`** | **conflicts with what Lion guarantees** | Breaks **`every program is valid JSON`** (`model ::= (node | group | rule)*` plaintext syntax). | `canonical-diff-friendly-json-model-fmt` + `pr-architecture-diff-and-change-report` keep valid JSON while delivering clean PR diffs. |
| **`always-on-runtime-fs-io-in-core`** | **conflicts with what Lion guarantees** | Breaks **`evaluates entirely in memory`**. | Keep `@lionlang/core` 100% pure in-memory; mount symlink-safe `repo/*` anchor verification strictly in `@lionlang/cli` / `@lionlang/history`. |
| **`wiremap-one-hop-rule-engine-only`** | **defer (breaks composability)** | Fixed 6-node / 5-edge 1-hop `Rules.scala` matcher disables transitive reachability, service cycles, dominators, cardinality, `via` rules, `assuming` planned removals, `why`, and `proof/valid?`. | `declarative-arch-rules-and-provenance` (full Lion Datalog + optional Wiremap-compatible preset schema). |
| **`anchor-only-staleness-without-static-reflexion`** | **defer (breaks composability)** | Proved `0%` divergence recall on unmodeled rogue edges (`wm-ob-reflexion-blind-spot`), passes commented-out code, and leaves `known` unchecked. | `symlink-safe-code-anchor-verifier` pairing symlink-safe snippet anchors with static import/spec Reflexion checks. |

---

## 4. Assumptions Tested (5 Overturned, 1 Confirmed)

- **Overturned (`wm-a-repo-read-blocks-symlinks`, witness `wm-l16`):** We assumed `packages/history/src/repo.ts` blocked symlink escapes. Empirical test proved `repo/read` follows a symlink outside the repo root and returns `"SECRET_OUTSIDE_REPO_SENTINEL"` because `readText()` uses `statSync` rather than segment-wise `lstatSync` / `realpathSync`.
- **Overturned (`wm-a-skill-install-copies-runtime`, witness `wm-l24`):** We assumed `lion skill install` copied everything needed to run `lion-research` and `lion-reasoning`. Empirical test proved it copies only `2` of `27` runtime files (`SKILL.md` only), dropping all `25` `scripts/`, `assets/`, and `references/` files.
- **Overturned (`wm-a-wiremap-catches-omissions`, witness `wm-l08`):** We tested whether `wiremap check` catches unmodeled rogue edges added without updating `wiremap/`. `proof/prove` (`proof/valid? = true`) proved `0%` recall when `K = 0` and `U >= 1`.
- **Overturned (`wm-a-wiremap-handles-cycles-and-transitive`, witness `wm-c40`):** Source audit of `Rules.scala`, `Validator.scala`, and `extraction.md:161` proved Wiremap is strictly 1-hop on rules, checks cycles only on group nesting (not service calls), ignores `edge.via` in rules, and cannot mark planned removals or edits.
- **Overturned (`wm-a-lion-artifact-offline-and-compact`, witness `wm-l29`):** Host audit proved `packages/ui/src/artifact.ts` links external `fonts.googleapis.com` stylesheets and emits `816,320` B (`4.42x–4.91x` larger than Wiremap's five real standalone HTML exports).
- **Confirmed (`wm-a-lion-expresses-wiremap-plus-more`):** Confirmed by executable probe `wm-arch-expressiveness.json` (`proof/valid? = true`).

---

## 5. Epistemic Limits & Single-Origin Dependencies

- **Zero disputes, zero restatements, zero misquotes, zero unquoted figures, zero unread claims, zero probe contradictions.**
- **Single-origin items:** Wiremap's own design claims (`ghostdogpr/wiremap` @ `46745565`) come directly from its verbatim source code, specification, and author launch post (`Pierre Ricadat (Wiremap)`), cross-checked against six independent primary publishers (`Murphy, Notkin & Sullivan / IEEE TSE`, `Structurizr`, `ArchUnit`, `dependency-cruiser`, `Mermaid Live Editor`, and `Anthropic / Claude Code`) plus our own executable probes (`Lion probes`, `Lion research audit`).
- **One candidate rests on a single external system precedent:** `zero-movement-diff-and-clustered-ui-graph` (`publishers: 1`, Wiremap only), which is why Lion's ranking rule places it at Rank 13 behind the five 2-publisher candidates.
- **Scope note:** We did not benchmark Wiremap's GraalVM native binary runtime latency (since we evaluated from source without installing a JVM/GraalVM toolchain); all performance/size figures come from exact static byte measurements of committed artifacts and Lion's built bundles.

---

## 6. Rebuilding & Exploring the Model

- **Steps:** `research/steps/106-wm-frame.json`, `107-wm-sources.json`, `108-wm-lion.json`
- **Live capability probes:** `research/probes/capabilities/wiremap.json` (16 deterministic offline probes evaluated at HEAD)
- **Executable probes:** `research/probes/wm-arch-expressiveness.json`, `research/probes/wm-reflexion-and-payloads.json`, `research/probes/wiremap/run.mjs`
- **Interactive explorer:** `research/runs/wiremap/explorer.html` (opens locally from disk with zero server; built from `research/runs/wiremap/page.json`)
- **Rebuild command:** `cd research && node ../skills/lion-research/scripts/replay.mjs`
