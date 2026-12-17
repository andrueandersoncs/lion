<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Code Style Guidelines

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## TypeScript Configuration

- **Target:** ESNext · **Module:** NodeNext · **Strict mode:** Enabled
- **Key strict flags:** `exactOptionalPropertyTypes`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`.
- **File size ceiling:** Every handwritten non-test `.ts` file must stay `<= 600` LOC (enforced by `bun run policy` and `bun run scoreboard`). Split cohesive helpers before approaching the limit.
- **Zero runtime dependencies in `@lionlang/core`:** Never add runtime npm dependencies to `packages/core/package.json`, and never add `effect` / `@effect/*` to any package's runtime `dependencies`.

## Formatting & Linting

- Managed by **Ultracite / Biome** (`bun run check` / `bun run fix`): 2-space indent, double quotes (`"`), automatic import sorting, explicit `default:` in `switch`, `readonly` class fields where never reassigned, and `.ts` extensions on relative imports inside `src/`.

## Import Order

Biome sorts imports automatically:

```typescript
// 1. Node built-ins (outer packages only; never in @lionlang/core)
import { readFileSync } from "node:fs";

// 2. Workspace packages
import { createKernel, type JsonExpr } from "@lionlang/core";

// 3. Relative modules (explicit .ts extension)
import { verifyProof } from "./proof-kernel.ts";
```

## Naming Conventions

- **Variables & functions:** `camelCase` · **Types, interfaces, classes:** `PascalCase` · **Constants:** `SCREAMING_SNAKE_CASE`.
- **Files:** `kebab-case.ts` · barrel exports in `index.ts` · tests in `src/tests/*.test.ts`.

## Workspace Layout

```text
packages/core/src/      # 31 flat zero-dep 5-in-1 kernel modules (<= 600 LOC each) + tests/
packages/cli/src/       # 12-subcommand CLI, Web Worker bundle, 5-tool MCP server
packages/ui/src/        # Declarative ui/* primitives, SSR/DOM renderer, formal UI verifier
packages/store/src/     # Durable ObjectStore adapters (file, sqlite, http, s3, indexeddb)
packages/server/src/    # HTTP/SSE/DIS server, Streamable MCP host, RemoteDistributedReplica
packages/factory/src/   # Open Factory Spec v0.1 verifier, ACP runtime, project DB, Studio
packages/repl/src/      # Factory Studio visual graph & proof inspector on Vite
packages/site-runtime/  # Lion docs-model compiler, Amber Oracle landing page, Web Worker
packages/metrics/       # Scoreboard, policy checker, knowledge/decision verification, release
```
