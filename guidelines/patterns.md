<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Kernel, Evaluator, and UI Patterns

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## Pure `Outcome<T, E>` Error Handling

`@lionlang/core` never throws for expected domain errors and never depends on Effect at runtime. Return typed `Outcome<T, string>` values (`ok(v)` / `err(msg)` from `packages/core/src/effect.ts`) and check `res.tag === "ok"` exhaustively:

```typescript
import { err, ok, type Outcome } from "./effect.ts";

const safeDiv = (a: bigint, b: bigint): Outcome<bigint, string> =>
  b === 0n ? err("Division by zero") : ok(a / b);
```

## Explicit-Frame CEK Trampoline (`eval-match.ts` / `eval.ts`)

The Lisp + algebraic-effect evaluator executes in O(1) JavaScript stack depth using explicit continuation frames (`MComp<V>` / `MFrame`):

- Compose steps with `mPure`, `mDone`, `mBind`, and `mPerform`, and return `{ tag: "thunk", run: () => ... }` in tail position (`applyVal`) so arbitrarily deep tail recursion and `map`/`filter`/`fold` loops (`runIter`) never blow the JS stack.
- Linear continuations (`handle` / `perform`) enforce one-shot consumption on both internal `k` values and external `evalComp` perform steps.
- Exhaustively switch on `Val["tag"]` and `RuntimeVal["tag"]` with `const _exhaustive: never = v;` so adding a variant fails typecheck everywhere it must be handled.

## Capability Attenuation & Rule Safety

- Every effectful form (`fact`, `retract`, `rule`, `query`, `truth`, `why`, `prove`, `store/*`, `bitemp/*`, `eval`) checks `requireCap(state.caps, cap)` before touching state.
- Deferred `when` and `bind` rule expressions run inside `evalRuleSafeExpr` with `caps: PURE_RULE_INTERFACE`, `isSpeculative: true`, and an isolated empty `KernelState` sharing only the fuel meter.
- Host functions registered via `makeHostFn(name, fn, requiredCap)` default to `"state"` (fail-closed) and must explicitly opt into `"pure"` only when truly deterministic and side-effect-free.

## Canonical Data, Skolem Isolation & Proof Soundness

- **Canonical values (`value.ts`):** Maintain `valCmp(a, b) === 0 <=> valEq(a, b) <=> valKey(a) === valKey(b)` across all 10 value tags, exact reduced rationals, and code-point-sorted deduplicated object fields (`canonFields`).
- **Non-forgeable Skolems (`value.ts` / `datalog.ts`):** Mint existential Skolems exclusively through internal `vSkolem(id, brand)` backed by module-private `WeakMap`s (`SKOLEM_BRANDS`, `ENGINE_LINEAGES`) + `Object.freeze`, per-rule monotonic UIDs (`ruleUids`), and injective `JSON.stringify` keys. Never export `vSkolem` or `getSkolemBrand` from `packages/core/src/index.ts`, and never attach hidden provenance to plain `vStr` values.
- **Untrusted solver / trusted checker (`proof-kernel.ts`):** Solvers (`solvers*.ts`) are untrusted; every `prove` result must pass `verifyProof` before registration, and `WfsCert` checks verify DB-version freshness.

## Declarative `@lionlang/ui` Views

- Build interactive web surfaces (including `@lionlang/repl` and `lionlang.dev` proof apps) from pure JSON `@lionlang/ui` trees verified with `verifyUiTree` and `verifyUiStylesheet` and mounted via `renderUi` / `createBrowserHostBridge`.
- Isolate stateful canvas, ELK graph, or WebGL widgets inside framework-agnostic Custom Elements behind opaque `ui/island` boundaries.
- Validate real desktop and narrow viewports with Playwright and `@lionlang/ui/oracle` (`verifyBrowserSnapshots`).
