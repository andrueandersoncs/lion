# Migrating `@lionlang/repl` to `@lionlang/ui`: Eliminating the React/TanStack/shadcn Stack

**Question:** *Should Lion migrate `@lionlang/repl` off React + TanStack Start + shadcn/ui + React Flow onto `@lionlang/ui`, what concrete capabilities must `@lionlang/ui` add first, and how does removing the 61 `.tsx` files interact with `full-repo-spec-extraction`?*

**Lion baseline:** `@lionlang/core@0.25.0` / `@lionlang/cli@0.24.0` at commit `f912a4f6` (`@lionlang/ui` already ships 40 `UI_KINDS` including `dialog`, `graph`, `island`, `tabs`, `proof`, and `why`, backed by 5 verified theorems in `specs/ui-vdom-kernel.lion.json` and 23 formal UI/UX Datalog rules in `packages/ui/src/craft-rules.ts`; `@lionlang/repl` has 0 dependency on `@lionlang/ui` and carries 61 `.tsx` files + `routeTree.gen.ts` + 49 React-ecosystem npm dependencies).

**Sources:** Six verbatim external primary sources across four independent publishers (`W3C WAI` Modal Dialog APG, `MDN Web Docs` `<dialog>`, Popover API, and Custom Elements, `Elm Guide` Ports, and `Astro` Islands Architecture), plus an empirical TypeScript-AST audit of `@lionlang/repl` and `@lionlang/ui` (`research/probes/repl-on-lion-ui/run.mjs` → `research/sources/lion-host-ru-2026-12-03.txt`) and a kernel-verified formal Lion probe (`research/probes/ru-migration-bounds.json` → `research/sources/lion-probes-ru-2026-12-03.txt`).

---

## Executive Verdict

**Yes — migrating `@lionlang/repl` onto `@lionlang/ui` with native browser `<dialog>.showModal()` / Popover API primitives, typed async browser ports, and a single thin Custom Element (`<lion-semantic-graph>`) mounted inside an opaque `ui/island` is strictly superior to maintaining a parallel 49-dependency React + TanStack Start + shadcn/ui + React Flow stack.**

Specifically, Lion's live research model (`research/steps/99-ru-frame.json` to `101-ru-sources.json`) proves:

1. **Massive immediate dead weight in `@lionlang/repl`:** Out of **53** vendored shadcn/ui `.tsx` files (`6,127` lines), **31 files (`58.49%`)** totaling **4,383 lines (`71.54%`)** are completely unused (`proof/valid? = true`). Furthermore, `@lionlang/repl` is a **single-route app** (`index.tsx` is 5 lines; `router.tsx` + `__root.tsx` + `index.tsx` total 73 lines) yet pulls in TanStack Start, TanStack Router, Nitro, `routeTree.gen.ts`, and **49 of 60 (`81.67%`)** React/Radix/TanStack/shadcn dependencies.
2. **Direct synergy with `full-repo-spec-extraction`:** Eliminating the **61** React `.tsx` files and `routeTree.gen.ts` (`62` files) in favor of `@lionlang/ui` views + **1** thin `<lion-semantic-graph>` canvas island lifts Lion's monorepo spec-extraction ceiling from **`81.59%`** (`319 / 391`) to **`96.67%`** (`319 / 330`) and shrinks the irreducible handwritten floor from `18.41%` to **`3.33%`** (`11 / 330` files: `9` `@lionlang/core` host-boundary files + `1` Stage-0 `extract-ts-core.ts` + `1` graph-canvas Custom Element adapter; `proof/valid? = true`).
3. **Why three targeted `@lionlang/ui` upgrades must land first (Stage 1):** Empirical probing overturned the assumptions that `@lionlang/ui`'s `dialog` and `island` are already drop-in ready for the REPL:
   - `lowerDialog` currently renders `<div role="dialog">` without native `<dialog>.showModal()` inertness, focus trapping, or focus restoration (`dialogUsesNativeHtmlDialog: false`, `dialogHasFocusTrapOrRestore: false`).
   - `packages/ui/src/vdom.ts` unconditionally patches children of `ui/island` (`vdomSupportsOpaqueHostIsland: false`), so a host-mounted ELK canvas widget would be clobbered on re-render unless `vdom.ts` + `specs/ui-vdom-kernel.lion.json` preserve opaque host-owned island subtrees.
   - `packages/ui/src/browser-runtime.ts` has no built-in typed async browser ports (`hasAsyncHostBridgeInBrowserRuntime: false`, `hasGlobalKeyboardShortcutBinding: false`) for Web Worker evaluation, HTTP/SSE live server streaming, global `Cmd/Ctrl+K` shortcuts, or File System Access API open/save, and `UI_KINDS` lacks native Popover API menus/tooltips/palette/toasts (`hasPopoverOrToastOrCommandKind: false`).
4. **Why pure-JSON 60fps pan/zoom canvas is deferred (Goal #2):** Re-evaluating full `ui/graph` JSON trees on every pointer pan/zoom/drag frame without an opaque `ui/island` Custom Element (`rewrite-pan-zoom-canvas-in-pure-json-ui-graph`) is deferred for unmitigated complexity, as is keeping the parallel React stack (`keep-react-tanstack-repl`).

---

## Live Empirical Audit (`f912a4f6`)

### `@lionlang/repl` Surface Breakdown (74 non-test files)

| Slice | Files | Lines | Notes |
|---|---:|---:|---|
| Unused shadcn/ui (`components/ui/*.tsx`) | **31** (`58.49%` of shadcn) | **4,383** (`71.54%`) | Zero imports anywhere in `@lionlang/repl` |
| Used shadcn/ui (`components/ui/*.tsx`) | **22** (`41.51%` of shadcn) | **1,744** (`28.46%`) | 12+ map directly to existing `@lionlang/ui` kinds; remainder are native `<dialog>` / Popover API overlays |
| App React views (`editor.tsx`, `live-server-panel.tsx`, `ontology-tab.tsx`, `proof-inspector.tsx`) | **4** | **4,294** | Structured Lion editor chrome, proof/why, ontology, and live-server views — ideal for `@lionlang/ui` |
| Interactive graph canvas (`semantic-graph.tsx`) | **1** | **1,953** | `@xyflow/react` + `elkjs` pan/zoom/drag/ports/inline literal editors → thin `<lion-semantic-graph>` Custom Element in `ui/island` |
| TanStack Router/Start shell (`router.tsx`, `__root.tsx`, `index.tsx`) + `routeTree.gen.ts` | **4** | **73** (+ gen) | Single-route app; replaceable with plain Vite + `@lionlang/ui` bootstrap |
| Non-TSX editor logic (`document.ts`, `parse.ts`, `editor.worker.ts`, `worker-client.ts`, `use-live-server.ts`, etc.) | **12** | — | 7 pure zero-I/O files already queued for Lion spec extraction; 5 thin browser host adapters (Worker/SSE/file IO) |

### `@lionlang/ui` Capability vs. Gap Audit

- **Already shipped:** `40` `UI_KINDS` (`dialog`, `graph`, `island`, `tabs`, `accordion`, `split`, `proof`, `why`, `alert`, `badge`, `button`, `input`, `textarea`, `select`, `toggle`, `checkbox`, `progress`, `code`, `table`, `form`, `nav`, etc.), `5` verified VDOM kernel theorems (`specs/ui-vdom-kernel.lion.json`), and `23` formal UI/UX Datalog verification rules (`packages/ui/src/craft-rules.ts` / `verifyUiTree`).
- **Four confirmed gaps to close in Stage 1:**
  1. Native `<dialog>.showModal()` + focus restoration in `lowerDialog` (`dialogUsesNativeHtmlDialog: false`, `dialogHasFocusTrapOrRestore: false`).
  2. Native Popover API primitives (`popover="auto"`/`"manual"` for menus, tooltips, command palette, toasts; `hasPopoverOrToastOrCommandKind: false`).
  3. Opaque host-owned child preservation on `ui/island` in `packages/ui/src/vdom.ts` + `specs/ui-vdom-kernel.lion.json` (`vdomSupportsOpaqueHostIsland: false`).
  4. Typed async browser host ports + global keyboard shortcuts in `packages/ui/src/browser-runtime.ts` (`hasAsyncHostBridgeInBrowserRuntime: false`, `hasGlobalKeyboardShortcutBinding: false`).

---

## Formal Proof Obligations (All 3 Closed via Canonical `00-core.json` Vocabulary, 0 Open)

| Obligation | Status | Kernel-Verified Verdict (`lion-probes-ru-2026-12-03`) |
|---|---|---|
| `ru-ob-dead-weight-and-deps` | **bounded** | `proof/valid? = true`: `31 / 53` shadcn files (`58.49%` files, `71.54%` LOC) are unused; `49 / 60` (`81.67%`) `@lionlang/repl` dependencies are React/Radix/TanStack/shadcn packages. |
| `ru-ob-monorepo-ceiling-shift` | **bounded** | `proof/valid? = true`: eliminating `61` `.tsx` files + `routeTree.gen.ts` (`62` files) in favor of `@lionlang/ui` + `1` canvas island lifts Lion's monorepo spec-extraction ceiling from `81.59%` to **`96.67%`** and shrinks the irreducible floor to **`3.33%`** (`11 / 330`). |
| `ru-ob-workspace-acyclicity` | **proved** | `graph/cycles` proves **`0` cycles** when `@lionlang/repl` depends on `@lionlang/ui` (`cli -> repl -> ui -> core`) vs **`1` cycle** if `@lionlang/ui` depends on `@lionlang/repl`. |

---

## Candidates Weighed, Verdicts, and Staged Roadmap

All 7 candidates were judged by Lion's shared frame (`unjudged = []`, `unexamined_adoption = []`):

| Stage | Candidate | Verdict | Global Rank | External Precedents | Builds On |
|---|---|---|---|---|---|
| **Stage 1** | **`opaque-host-island-and-async-ports`** | **Worth adopting** | Rank 23 | Elm Ports, MDN Custom Elements, Astro Islands | — |
| **Stage 1** | **`native-dialog-and-popover-primitives`** | **Worth adopting** | Rank 28 | W3C WAI-ARIA APG, MDN `<dialog>`, MDN Popover API | — |
| **Stage 1** | **`prune-unused-shadcn-and-tanstack-shell`** | **Worth adopting** | Rank 55 | — | — |
| **Stage 2** | **`lion-ui-repl-inspector-and-chrome`** | **Worth adopting in part** | Staged | — | `native-dialog-and-popover-primitives`, `opaque-host-island-and-async-ports` |
| **Stage 2** | **`custom-element-graph-canvas-island`** | **Worth adopting in part** | Staged | MDN Custom Elements, Astro Islands | `opaque-host-island-and-async-ports` |
| **Deferred (Goal #2)** | **`keep-react-tanstack-repl`** | **Defer (high complexity)** | `passed_over` | — | Alternative: `@lionlang/ui` + native `<dialog>`/Popover + `<lion-semantic-graph>` island |
| **Deferred (Goal #2)** | **`rewrite-pan-zoom-canvas-in-pure-json-ui-graph`** | **Defer (high complexity)** | `passed_over` | — | Alternative: `<lion-semantic-graph>` Custom Element in opaque `ui/island` |

---

## Concrete Caveats, Tradeoffs, and Required Gates (Goal #8)

Every recommended adoption carries typed caveats and concrete Lion-impact gates (`unexamined_adoption = 0`):

| Candidate | Caveat (`concern_meta`) | Concrete Lion Impact & Required Gate (`needs_gate`) |
|---|---|---|
| `prune-unused-shadcn-and-tanstack-shell`, `native-dialog-and-popover-primitives`, `lion-ui-repl-inspector-and-chrome` | `gateable_tradeoff` (`always_on`): Accessibility, keyboard focus trapping/restoration, and ARIA parity | Use native `<dialog>.showModal()` + Popover API per W3C APG; gate every migration milestone on `@axe-core/playwright` (`0` critical/serious violations) and all 11 Playwright e2e workflows in `packages/repl/e2e/editor.spec.ts`. |
| `custom-element-graph-canvas-island` | `gateable_tradeoff` (`always_on`): E2E selector migration (`15` `.react-flow__*`/`rf__edge` selectors) & camera/5,000-node fold stability | Preserve camera-transform stability on selection, 5,000-node fold budget (`5003 total · 300 shown`), inline literal editors, port handles, and arrow-key tree navigation; migrate the 15 React Flow CSS selectors to semantic ARIA roles / `data-testid`s. |
| `custom-element-graph-canvas-island` | `gateable_tradeoff` (`always_on`): `ui/island` marks `data-unverified="true"` | Restrict `ui/island` strictly to the pan/zoom/layout graph canvas while `@lionlang/ui` owns all surrounding chrome, dialogs, proof inspector, ontology tab, and live server panel under `verifyUiTree`'s 23 formal Datalog rules. |
| `opaque-host-island-and-async-ports` | `gateable_tradeoff` (`always_on`): Browser host-port boundary & `@lionlang/core` isolation | Keep Web Worker evaluation (`editor.worker.ts`), SSE/HTTP live-server client, and File System Access API as thin typed Elm-style browser ports in `@lionlang/ui` / `@lionlang/repl` — **zero** `@lionlang/core` spec, runtime, or composability impact (`assuming`, `db/*`, `why`, `proof/*`, `excise`, `LsmSpine`, `Prolly`, `CALM` untouched). |

---

## Assumptions Tested Against Evidence

- **Overturned (`violated`, 3 of 5):**
  1. `ru-a-ui-dialog-modal-ready` (witness `ru-l17`): `@lionlang/ui`'s `lowerDialog` does not yet use `<dialog>.showModal()` or focus trapping/restoration.
  2. `ru-a-ui-island-opaque-vdom` (witness `ru-l19`): `packages/ui/src/vdom.ts` does not yet skip patching children of host-managed `ui/island` nodes.
  3. `ru-a-shadcn-mostly-used` (witness `ru-l15`): `31 / 53` (`58.49%`) shadcn files (`71.54%` of LOC) are completely unused in `@lionlang/repl`.
- **Confirmed (`confirmed`, 2 of 5):**
  1. `ru-a-repl-single-route-no-ui-dep`: `@lionlang/repl` currently has zero dependency on `@lionlang/ui`, and adding `repl -> ui` keeps the workspace DAG acyclic (`0` cycles).
  2. `ru-a-ui-already-has-core-widgets`: `@lionlang/ui` already ships `dialog`, `graph`, `island`, `tabs`, `proof`, and `why` backed by 5 verified VDOM theorems and 23 formal UI/UX Datalog rules.

---

## Recommended Implementation Order (Coordinated with `full-repo-spec-extraction`)

1. **Immediate win (`prune-unused-shadcn-and-tanstack-shell`):** Delete the 31 unused shadcn `.tsx` files (`4,383` lines) and prune unused Radix/carousel/chart/day-picker dependencies.
2. **`@lionlang/ui` Stage 1 primitives (`opaque-host-island-and-async-ports` + `native-dialog-and-popover-primitives`):**
   - Extend `specs/ui-vdom-kernel.lion.json` + `packages/ui/src/vdom.ts` with verified opaque-island child preservation (`preserveChildren`).
   - Upgrade `lowerDialog` to native `<dialog>.showModal()` with focus restoration and add Popover API (`popover="auto"`/`"manual"`) primitives for menus, tooltips, command palette, and toasts.
   - Add typed async browser host ports + global keyboard shortcut hooks to `packages/ui/src/browser-runtime.ts`.
3. **REPL Stage 2 migration (`lion-ui-repl-inspector-and-chrome` + `custom-element-graph-canvas-island`):**
   - Replace `proof-inspector.tsx`, `ontology-tab.tsx`, `live-server-panel.tsx`, and `editor.tsx` chrome with `@lionlang/ui` views verified by `verifyUiTree`, and replace TanStack Start/Nitro with a plain Vite + `@lionlang/ui` bootstrap.
   - Encapsulate the ELK pan/zoom/drag graph canvas in a framework-agnostic `<lion-semantic-graph>` Custom Element mounted inside opaque `ui/island`, removing React, `@xyflow/react`, and all 49 React-ecosystem dependencies while passing all 11 Playwright + `@axe-core/playwright` e2e tests.

---

## Model Integrity & Limits

- **Quote verification:** `check-quotes.mjs` verified **2,569 / 2,569** claims across **133** steps (`0` missing quotes, `0` missing sources).
- **Epistemic checks on `ru-*`:** `0` unquoted numbers, `0` disputed claims, `0` unsettled assumptions, `0` open obligations (all 3 closed using canonical `00-core.json` `obligation` / `closed_obligation`), `0` unexamined adoptions.
- **Scope note:** `prune-unused-shadcn-and-tanstack-shell` and `lion-ui-repl-inspector-and-chrome` are internal architectural findings resting on `Lion probes` (no external publisher needed for internal repo inventory).
