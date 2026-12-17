# @lionlang/ui

Declarative, interactive, formally verifiable, and proof-gated UI bindings, DOM/SSR renderers, and React/HTML compilers powered by `@lionlang/core`'s unified 5-in-1 kernel (zero runtime `effect` dependencies).

- **Pure Lion JSON views:** every `ui/*` primitive (`ui/stack`, `ui/card`, `ui/dialog`, `ui/nav`, `ui/form`, `ui/island`, `ui/metric`, `ui/alert`, `ui/table`, `ui/slider`, `ui/select`, `ui/toggle`, `ui/button`, `ui/why`, `ui/proof`, ...) produces plain JSON-serializable `UiNode` trees with zero DOM dependency.
- **Reactive state via `DatalogEngine`:** interactive controls carry quoted Lion actions (`onChange`, `onClick`, `onClose`, `onSubmit`) evaluated in `createUiSession()` against an invariant-guarded `@lionlang/core` kernel session, rolling back automatically on failed invariants.
- **Formal UI/UX verification (`@lionlang/ui/verify`):** checks WCAG 2.1 contrast, accessible names, heading hierarchy, token discipline, and IA budgets in WFS Datalog with `why` provenance; proves responsive layout safety across `[viewportMin, viewportMax]` via exact-rational LRA/LIA (`solveLRA`/`solveLIA`); proves modal/flow safety and WF/SF fair liveness via `checkSafety`/`checkFairLiveness`; and seals verdicts in Ed25519 `ProofEnvelope`s.
- **Composable craft skills (`@lionlang/ui/skills`):** composes built-in or custom skill packs (`wcag-aa`, `wcag-aaa`, `nielsen-heuristics`, `responsive-layout`, `editorial-craft`, `anthropic-frontend-design`, `emil-design-eng`, `ui-ux-pro-max`, `impeccable`, `unified-craft`) and verifies multi-skill consistency.
- **Proof-gated compilers (`@lionlang/ui/compile`):** compiles verified `UiUxSpec`s into zero-Lion-runtime React TSX + CSS (`compileToReact`) or standalone static / Lion-runtime HTML (`compileToHtml`), throwing `VerificationGateError` if any hard obligation fails.
- **Browser physics oracle (`@lionlang/ui/oracle`):** captures real DOM geometry, overflow, hit-testing, and focus facts via `BROWSER_SNAPSHOT_SCRIPT` and checks them declaratively with `verifyBrowserSnapshots`.

## Usage

```ts
import { createUiSession } from "@lionlang/ui";
import { renderUi } from "@lionlang/ui/dom";
import { isUiNode } from "@lionlang/ui/types";
import "@lionlang/ui/styles.css";

const session = createUiSession();
const tree = await session.load(program);
const onAction = async (action: unknown, value?: unknown) => {
  const next = await session.dispatch(action, value);
  if (isUiNode(next)) {
    renderUi(next, container, { onAction });
  }
};
if (isUiNode(tree)) {
  renderUi(tree, container, { onAction });
}
```

## Proof-Gated Compilation

```ts
import { compileToHtml, compileToReact } from "@lionlang/ui/compile";
import { nielsenHeuristicsSkill, wcagAaSkill } from "@lionlang/ui/skills";

const react = await compileToReact(spec, {
  skills: [wcagAaSkill, nielsenHeuristicsSkill],
  sign: true,
});
// Emits react.tsx, react.css, and react.manifestJson only after all hard proofs verify.

const html = await compileToHtml(spec, {
  mode: "static",
  skills: [wcagAaSkill],
});
```

## Customizing CSS

1. **CSS custom properties (`@lionlang/ui/styles.css`):** override `--lion-ui-bg`, `--lion-ui-surface`, `--lion-ui-surface-elevated`, `--lion-ui-border`, `--lion-ui-fg`, `--lion-ui-muted`, `--lion-ui-accent`, `--lion-ui-radius`, `--lion-ui-font-sans`, `--lion-ui-font-mono`, `--lion-ui-touch-min`, and `--lion-ui-z-*`, or set `theme: "light"` (`data-lion-theme="light"`).
2. **Per-slot class overrides:** pass `classes: { card: "...", button: "...", dialog: "...", nav: "...", form: "..." }` to `renderUi()` (and optionally `unstyled: true` for Tailwind or CSS Modules).
3. **Per-node classes:** any `ui/*` node accepts `{"className": "..."}` in its props.
