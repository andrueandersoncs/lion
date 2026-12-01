# @lionlang/ui

Declarative, interactive, formally verifiable, and proof-gated UI bindings, DOM renderer, and React/HTML compilers for Lion.

- **Pure Lion data:** every `ui/*` call (`ui/stack`, `ui/card`, `ui/dialog`, `ui/nav`, `ui/form`, `ui/island`, `ui/metric`, `ui/alert`, `ui/table`, `ui/slider`, `ui/select`, `ui/toggle`, `ui/button`, `ui/why`, `ui/proof`, ...) returns plain JSON-serializable nodes with zero DOM dependency.
- **Reactive state via Lion's logic database:** interactive controls carry quoted Lion actions (`onChange`, `onClick`, `onClose`, `onSubmit`) that update keyed facts inside an invariant-guarded `LogicDatabase` and re-derive the view in memory.
- **Formal UI/UX verification (`@lionlang/ui/verify`):** verifies WCAG 2.1 contrast, accessible names, heading order, token discipline, and IA budgets in Lion Datalog with `why` provenance; proves responsive layout safety across `[viewportMin, viewportMax]` via `proof/smt`; synthesizes optimal breakpoints via `proof/optimize`; proves interaction flow safety and liveness via `proof/invariant`, `proof/bmc`, and `proof/liveness`; separates empirical perceptual rubrics (`@lionlang/typesafe-ai`) with `proof/sensitivity`; and seals verdicts in Ed25519 `ProofEnvelope`s.
- **Skills & example calibration (`@lionlang/ui/skills`):** composes built-in or custom skill packs — including unified formal + empirical encodings of **Anthropic frontend-design** (`anthropic-frontend-design`), **Emil Kowalski motion & design engineering** (`emil-design-eng`), **UI/UX Pro Max** (`ui-ux-pro-max`), **Impeccable** (`impeccable`), and `unified-craft`, alongside `wcag-aa`, `wcag-aaa`, `nielsen-heuristics`, `responsive-layout`, and `editorial-craft` — proves multi-skill satisfiability/contradictions via `proof/smt`, catches stale rule waivers via Datalog, and calibrates against good/bad examples.
- **Proof-gated compilers (`@lionlang/ui/compile`):** compiles verified `UiUxSpec`s into zero-Lion-runtime React TSX + CSS (`compileToReact`) or standalone static / Lion-runtime HTML (`compileToHtml`), failing with `VerificationGateError` if any hard proof fails.
- **Generic browser physics oracle (`@lionlang/ui/oracle`):** generates boundary viewports, i18n/RTL stress strings, and exhaustive flow traces from a `UiUxSpec`, captures real DOM geometry/hit-testing/focus facts via one generic collector script, and verifies them with Lion Datalog and `proof/trace` — eliminating manually written Playwright tests.

## Usage

```ts
import { Effect } from "effect";
import { createUiSession } from "@lionlang/ui";
import { renderUi } from "@lionlang/ui/dom";
import "@lionlang/ui/styles.css";

const session = createUiSession();
const tree = await Effect.runPromise(session.load(program));
renderUi(tree, container, {
  onAction: async (action, value) => {
    const next = await Effect.runPromise(session.dispatch(action, value));
    renderUi(next, container, { onAction });
  },
});
```

## Formal Verification & Proof-Gated Compilation

```ts
import { Effect } from "effect";
import { compileToReact, compileToHtml } from "@lionlang/ui/compile";
import { wcagAaSkill, nielsenHeuristicsSkill } from "@lionlang/ui/skills";

const react = await Effect.runPromise(
  compileToReact(spec, {
    skills: [wcagAaSkill, nielsenHeuristicsSkill],
    sign: true,
  })
);
// Emits react.tsx, react.css, and react.manifestJson only after all hard proofs pass `proof/valid?`.

const html = await Effect.runPromise(
  compileToHtml(spec, { mode: "static", skills: [wcagAaSkill] })
);
```

## Customizing CSS

`@lionlang/ui` supports three levels of styling control:

1. **CSS custom properties (`@lionlang/ui/styles.css`):** override `--lion-ui-bg`, `--lion-ui-surface`, `--lion-ui-surface-elevated`, `--lion-ui-border`, `--lion-ui-fg`, `--lion-ui-muted`, `--lion-ui-accent`, `--lion-ui-radius`, `--lion-ui-font-sans`, `--lion-ui-font-mono`, `--lion-ui-touch-min`, and `--lion-ui-z-*`, or pass `theme: "light"` (`data-lion-theme="light"`).
2. **Per-slot class overrides:** pass `classes: { card: "...", button: "...", dialog: "...", nav: "...", form: "..." }` to `renderUi()` (and optionally `unstyled: true` to omit default `lion-ui-*` classes for Tailwind or CSS Modules).
3. **Per-node classes:** any `ui/*` node accepts `{"className": "..."}` in its props.
