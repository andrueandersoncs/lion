# Spec & Formal Verification Design Stage

1. Keep all pure logic in Lion (`specs/**/*.lion.json` verified kernels or live Datalog JSON programs).
2. Write non-vacuous `forall`/`implies` theorems that defeat global constant stubs and per-function constant/projection/negation stubs.
3. Map every affected mandatory user intent from `factory/intent/intent-db.json` to a concrete enforcing spec, policy invariant, or property test.
4. Pause at `proof_architecture_signoff` whenever changing `@lionlang/core` semantics, proof kernels, or recorded architecture decisions.
