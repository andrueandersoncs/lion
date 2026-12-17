# Examples

Runnable canonical 5-in-1 Lion examples for `@lionlang/core`, `@lionlang/store`, `@lionlang/ui`, `@lionlang/factory`, and `@lionlang/typesafe-ai`.

All 30 JSON examples are statically verified with `analyze()` (0 diagnostics), all 9 core/TypeSafe JSON examples execute end-to-end, and all 21 `ui/*` showcase JSON apps execute and pass formal UI/UX verification (`verifyUiProgram` with 0 violations) in `packages/examples/src/examples.test.ts`.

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
bun run --cwd packages/examples discover-intent
bun run --cwd packages/examples make-true
bun run --cwd packages/examples test
```

Run the TypeSafe AI Jev example with `TYPESAFE_API_KEY` stored in `packages/typesafe-ai/.env`:

```bash
bun run --cwd packages/examples jev
```
