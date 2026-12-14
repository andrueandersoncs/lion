# Full Verification & Trace Conformance Stage

1. Run `bun run verify` (all local gates: lint, extract, bootstrap fixed point, policy, decision discovery, docs, typecheck, build, measurement proofs, oracle, pairs, tests).
2. Validate `factory/` via `bun run packages/factory/src/cli.ts validate factory`.
3. Validate `factory/intent/intent-db.json` via `bun run packages/factory/src/cli.ts intent-verify factory/intent/intent-db.json`.
4. Confirm live `proof/trace` conformance passes `proof/valid?` for the current head SHA.
5. Include the discovery check counts and revision in the verification evidence. For auditor, model, transport, scoring or benchmark changes, check fresh `bun run decisions:bench --no-cache --json` results from a configured host. Keep missing calibration evidence open.
