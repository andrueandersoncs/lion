# Examples

Runnable examples for `@lionlang/core`, `@lionlang/core/dsl`, `@lionlang/ui`, and `@lionlang/typesafe-ai`.

All 30 JSON examples are statically verified in CI, and the 26 standalone `core` and `ui/*` studio JSON examples are evaluated end-to-end in `packages/examples/src/examples.test.ts` (including `unified-billing-and-contracts.json`, `pricing-margin-guardrail.json`, `regulatory-compliance-prover.json`, `treasury-ledger-conservation.json`, and `verified-escrow-protocol.json`).

## Run

From the repo root:

```bash
bun run packages/examples/index.ts
```

Run individual TypeScript hosts or tests:

```bash
bun run --cwd packages/examples logic
bun run --cwd packages/examples schemas
bun run --cwd packages/examples cloudflare-do
bun run --cwd packages/examples test
```

Run the TypeSafe AI Jev example with `TYPESAFE_API_KEY` stored in `packages/typesafe-ai/.env`:

```bash
bun run --cwd packages/examples jev
```
