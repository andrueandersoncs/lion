<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Designing Features and Semantics

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Follow the principle of least astonishment. Before adding a feature or changing how something behaves, ask what someone who already knows Lion's 5-in-1 kernel would expect it to do—alone and combined with every other engine—then make it do that cleanly.

Lion's power comes from five mathematical engines sharing **one canonical JSON S-expression surface**, **one exact value algebra**, and **one zero-dependency TypeScript kernel** mapped 1:1 to Lean 4.21.0 proofs in `.lion/proofs/kernel-v2/`.

## Core Design Rules

- **Keep the 5-in-1 kernel small, pure, and proof-backed.** `@lionlang/core` is strict TypeScript with **zero runtime dependencies** and **zero self-hosting**, organized into cohesive modules `<= 600` LOC. Prove load-bearing semantic invariants in `.lion/proofs/kernel-v2/` (SAT/RUP, Farkas/LIA, SOS, EUF/chase, WFS, temporal safety/liveness/refinement, canonical data, storage algebras) and lock every boundary with property tests.
- **One canonical form per concept (no synonym aliases or shorthand spellings).** Every language form, primitive, CLI flag, schema node, wire tag, UI node, and protocol record has **exactly one** canonical representation. Never add convenience aliases or dual parsers (for example, typed holes are strictly `["hole", label]`, functions are `["fn", params, body]`, bindings are `["let", [[name, expr], ...], body]`, proofs are `["prove", spec]` and `["verify", certId]`, state machines are `["check-system", spec]`). When a better form is needed, migrate every caller atomically and delete the old spelling in the same change.
- **Preserve Leibniz extensionality and structural isolation.** If `valEq(a, b)` is true, every pure primitive and Datalog rule must treat `a` and `b` identically (no hidden side-channel provenance on `vStr` or plain JSON values). Engine-minted existential Skolems carry non-forgeable module-private `WeakMap` lineage + per-rule UID branding that is preserved across in-memory `fact`/`rule`/`when`/`bind`/`query`/`truth`/`why`/`prove`/`clone`/`assuming` and deterministically stripped (fail-closed) across plain-JSON wire boundaries (`json/encode`, `saveDatabase`, `eval`).
- **Compose across all five engines.** Before settling any behavior, trace how it meets:
  - **Lisp & effects:** `let`, `fn`, `if`, `match`, `adt`, `delay`/`force`, `handle`/`perform`, `raise`/`catch`, `hole`, `eval`, and O(1)-stack tail calls via the CEK trampoline.
  - **Datalog± & WFS:** `rel`, `fact`, `retract`, `rule` (with `exists`, EGD `=`, `not`, rule-safe `when`/`bind`), `query`, `truth`, `why`, `assuming`, 4-valued `Bel` (`bel/T`, `bel/F`, `bel/U`, `bel/C`), CALM monotonicity, and `saveDatabase`/`loadDatabase` snapshots.
  - **Proof kernel & solvers:** `prove` (`sat`, `lra`, `lia`, `sos`, `wfs`) and `verify` (De Bruijn certificate verification, DB-version staleness checks, and zero-trust solver separation).
  - **Temporal & disambiguation:** `check-system` (safety, WF/SF fair liveness, stuttering refinement, safety-only symmetry) and `disambiguate`.
  - **Storage & wire format:** `store/*`, `bitemp/*`, `prolly-root`, `merge-kv3`, `encodeWire`/`decodeWire`, `valCmp`/`valEq`/`valKey` total-order laws, and exact rationals (`rat`).
- **Never keep backwards-compatibility shims or legacy paths.** Delete superseded forms, flags, wrappers, and dead exports in the same change. Keep `api_spec/v2/modules/*.json` at exact export parity with `@lionlang/core`.
- **Fix language gaps in `@lionlang/core`, not via downstream workarounds.** If a pure semantic capability belongs in the kernel, add it cleanly once (with Lean proof / property tests / docs) rather than piling workarounds onto outer packages.
- **Never count Lion JSON verbosity as a cost.** Programs are authored by tools, schemas, and agents; prefer explicit, unambiguous canonical JSON over clever syntax tricks.
- **Pin expectations with properties and docs.** Every new behavior or bug fix ships with a discriminating `it.prop` property test (see [Testing](testing.md#write-property-based-tests)) and runnable Diátaxis coverage in `docs-model/` (see [Documentation](documentation.md#documenting-every-feature)).
- **State concrete caveats and trade-offs.** Every design proposal or decision must explicitly report: (1) `@lionlang/core` file/LOC/bundle impact, (2) runtime/memory complexity, (3) exact-arithmetic & solver determinism boundaries, (4) composability across the 5 engines (`assuming`, `why`, `prove`/`verify`, `bitemp/*`, `CALM`), (5) sandboxing/capability boundaries (`PURE_RULE_INTERFACE`), and (6) package placement.
