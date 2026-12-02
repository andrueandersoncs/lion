# From Set Theory to Type Theory: What Can Lion Apply?

**Run:** `set-theory-type-theory` (steps `89-st-frame` to `91-st-sources`)  
**Lion version probed:** `@lionlang/core` 0.25.0 / `@lionlang/cli` 0.24.0 at commit `3e40cdf`  
**Primary and reference sources:** Mike Shulman, [*From Set Theory to Type Theory*](https://web.archive.org/web/20241218114709/https://golem.ph.utexas.edu/category/2013/01/from_set_theory_to_type_theory.html) (n-Category Café, 2013-01-07), The Racket Guide §7.3 (`->*`/`->i` dependent function contracts), Murphi 3.1 User's Manual (Scalarsets & Symmetry Reduction), The Lean Language Reference §4.4 (Inductive Types & Recursors), Cubical Agda Reference (computational univalence & generalized transport), nLab (*structure identity principle*), plus 5 executable Lion probes (`research/probes/st-*.json`, saved verbatim in `research/sources/lion-probes-st-2026-12-02.txt`).

## Executive Answer

Shulman's essay traces a conceptual arc from **material set theory (ZFC)** to **structural set theory (ETCS)**, **Martin-Löf dependent type theory (MLTT)**, and **univalent type theory (HoTT)**. Because Lion begins from a single untyped JSON value universe (material-set style) and layers schemas, symbolic solving, Datalog, induction, and a zero-solver proof kernel on top, Lion is already partway along that exact progression — its symbolic engine literally partitions schemas into `Shaped` (structural carriers) and `Shapeless` (material predicates), and its proof layer already emits first-class JSON certificates.

Weighing **6 ideas** derived from Shulman's essay against live Lion probes at `3e40cdf` and 5 independent primary precedents yields the following model-derived ranking (0 unjudged candidates, 0 unsettled assumptions, 0 unquoted numbers):

| Global Rank | Candidate | Gains | Publishers | Verdict (derived) | Precedent | Primary Caveat |
|---|---|---|---|---|---|---|
| #2 | **`fn-and-dependent-schemas`** — First-class function schemas (`schema/fn`) and dependent return/record contracts (`Π`/`Σ`) | 3 | 2 | Worth adopting | Racket (`->i`) | — |
| #6 | **`univalent-proof-transport`** — Kernel-checked `proof/transport` across `proof/refines` and schema equivalences | 2 | 3 | Worth adopting | Cubical Agda | Higher-equality mental overhead when leaving *h*-sets |
| #8 (tie) | **`scalarset-opaque-types`** — Opaque structural carrier types (`schema/scalarset`) restricting operations to `=` | 2 | 2 | Worth adopting | Murphi | Murphi omits `for`-loop ordering checks |
| #8 (tie) | **`inductive-schema-descriptors`** — Unified Formation/Introduction/Elimination/Computation schema descriptors | 2 | 2 | Worth adopting | Lean 4 | — |
| #14 | **`sorted-exists-binders`** — Sorted `[var, schema]` quantifier binders on `exists` (matching `lambda`) | 2 | 1 | Worth adopting | MLTT | — |
| Passed over | **`full-static-dependent-mltt`** — Mandatory ahead-of-time static dependent type checking & full HoTT path induction | — | — | Has nothing in Lion to work on | — | Needs `"a type checker that runs before the program"`, which no candidate adds |

## What the Lion Probes Proved at `3e40cdf`

1. **Real soundness hole in unchecked symmetry reduction (`st-encoding-leaks.json`, claim `st-p7`)**:
   - On a 2-node transition system whose step peeks at the raw string `"a"` (`string/equals?`) to reach `{"holder": "a", "bad": true}`, `proof/liveness` **without** `symmetry` accurately detects the invariant violation (`holds: false`).
   - Passing an unchecked `"symmetry"` canonicalizer that collapses `"a"` and `"b"` to `"canon"` causes `proof/liveness` to **silently return `holds: true`**, missing the reachable bad state!
   - Adopting Murphi-style **`scalarset-opaque-types`** — structural carriers that statically forbid inspecting raw representations or ordering and allow only equality (`=`) — makes permutation invariance sound by construction and also eliminates plain-JSON collisions (the same probe confirmed that a plain record `{"value": 120, "unit": {"m": 1}}` collides with `quantity/add` and dimensionless `quantity/divide` collapses to a plain number, while `proof/valid?` already rejects forged `{"proved": true, "check": true, "kind": "trivial"}` records).
2. **`schema/allOf` is already order-independent, but `exists` still forces ZFC-style encoding (`st-sorted-exists-allof.json`, claims `st-p1`–`st-p3`)**:
   - Surprisingly, putting a predicate before `value/integer?` in `schema/allOf` (`PredFirst`) already works identically to `CarrierFirst` in symbolic `find` (`[1, 2, 3]`), confirming assumption `st-allof-order-independent`.
   - However, `exists` rejects `[var, schema]` sorted binders (unlike `lambda`), forcing ZFC-style conjunct encoding `["exists", ["?x"], ["and", ["schema/fits?", "?x", "value/integer?"], ...]]`, and a bare predicate alone fails with Lion's own diagnosis of the structural-vs-material divide: `... is a predicate, which says neither which values it accepts nor what kind they are.`
3. **No function schema constructor or dependent return/record contracts (`st-fn-dependent-schema.json`, claims `st-p4`–`st-p5`)**:
   - `schema/fn` is unbound, and quantifying over `?f` typed by `value/function?` fails as an unsafe goal (`"value/function?" is a predicate, which says neither which values it accepts nor what kind they are`).
   - A `lambda` return contract referencing its own input parameter `n` evaluates `n` outside the parameter scope (`6 does not fit ["lambda",["out"],["number/greaterThan","out","n"]].`), whereas Racket's `->i` provides dependent contracts directly in a dynamic Lisp.
4. **Refinement and abstract invariants certify separately, with no proof transport (`st-proof-transport.json`, claims `st-p9`–`st-p10`)**:
   - Both `proof/invariant` on an abstract counter and `proof/refines` from a 2-field concrete counter return valid kernel-checked certificates (`proved: true`, `refines: true`, `proof/valid?: true`), but `proof/transport` does not exist — Lion cannot lift the abstract invariant certificate across the verified refinement map without re-proving on the concrete model.
5. **Everyday JSON values already behave as *h*-sets (`st-proof-witness-and-hsets.json`, claims `st-p11`–`st-p13`)**:
   - `value/equals?` gives decidable structural equality on JSON values and `false` on two identical lambdas (no function extensionality, matching CIRT's safety finding). Following Shulman's *h*-level boundary, Lion should keep ordinary JSON values as *h*-sets and restrict proof-relevant equivalences (`proof/transport`) to schemas, state machines, and ontologies.

## Assumptions Tested

- **Overturned (`st-symmetry-enforces-invariance`, witness `st-p7`)**: `proof/liveness` with `symmetry` does *not* check permutation invariance; an asymmetric transition peeking at `"a"` flips `holds` from `false` to `true`.
- **Overturned (`st-exists-accepts-typed-binders`, witness `st-p2`)**: `exists` does not yet accept `[var, schema]` sorted binders matching `lambda`.
- **Overturned (`st-refines-transports-proofs`, witness `st-p9`)**: Lion has no `proof/transport` lifting abstract invariant certificates across `proof/refines` or schema equivalences.
- **Confirmed (`st-allof-order-independent`)**: `schema/allOf` with predicate-first (`PredFirst`) already resolves identically to carrier-first (`CarrierFirst`) in symbolic `find`.
- **Confirmed (`st-forged-proof-rejected`)**: `proof/valid?` already rejects forged plain-JSON proof records (`false`).

## Recommended Build Sequence for Lion

1. **`scalarset-opaque-types`** — highest correctness urgency: closes the empirically reproduced unchecked-symmetry soundness bug in `proof/liveness` (`st-p7`) via Murphi-style equality-only carrier schemas.
2. **`sorted-exists-binders`** — smallest surface change, aligns `exists` with `lambda`'s existing `[name, schema]` syntax and makes Shulman's structural-vs-material membership explicit.
3. **`univalent-proof-transport`** — highest verification leverage: adds kernel-checked `proof/transport` over `proof/refines` and bidirectional schema equivalences so proofs on clean abstract models lift automatically to optimized concrete representations.
4. **`fn-and-dependent-schemas`** — highest expressive leverage (top-ranked at 3 gains, 2 publishers): adds `schema/fn` (`Π`) and dependent return/record contracts (`Σ` / Racket `->i`), unlocking function quantification and typed protocol/algebra bundles.
5. **`inductive-schema-descriptors`** — architectural complexity reduction: unifies `fit`, `listing`, `inclusion`, `match` exhaustiveness, SMT ADTs, and auto-derived structural recursors under one algebraic descriptor.
