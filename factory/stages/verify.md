# Full Verification & Trace Conformance Stage

1. Run `bun run verify:ci` (all 11 gates: lint, extract, bootstrap fixed point, policy, docs, typecheck, build, 23/23 quality proofs, oracle, pairs, tests).
2. Validate `factory/` via `bun run packages/factory/src/cli.ts validate factory`.
3. Validate `factory/intent/intent-db.json` via `bun run packages/factory/src/cli.ts intent-verify factory/intent/intent-db.json`.
4. Confirm live `proof/trace` conformance passes `proof/valid?` for the current head SHA.
