<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Documenting Every Feature

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: All Lion documentation is authored as **Lion programs** in `docs-model/` and organized by the [**Diátaxis**](https://diataxis.fr/) framework (Tutorials, How-to guides, Reference, Explanation). Every special form and primitive has a runnable example evaluated against the live kernel. Never edit generated Markdown or HTML files by hand.

## The Diátaxis Framework

Every page in `docs-model/pages/` belongs to one Diátaxis quadrant (`doc_page` fact checked by `docs-model/schema.json`):

| Quadrant | Orientation | Directory | Role |
|---|---|---|---|
| **Tutorials** | Learning-oriented | `docs-model/pages/tutorials/` | Step-by-step lessons that teach by building something real. |
| **How-to guides** | Task-oriented | `docs-model/pages/how-to/` | Goal-directed recipes for solving a concrete problem. |
| **Reference** | Information-oriented | `docs-model/pages/reference/` | Exact, complete descriptions of every form, primitive, API, and command. |
| **Explanation** | Understanding-oriented | `docs-model/pages/explanation/` | Architecture, mathematical foundations, trade-offs, and invariants. |

Keep the four quadrants separated: do not mix architectural essays into reference tables or turn how-to recipes into beginner tutorials.

## Single Source of Truth (`docs-model/`)

Lion dogfoods itself for documentation. `docs-model/schema.json` declares the ontology and Datalog violation rules (`doc_violation`), and `bun run docs` evaluates the model to generate and verify every artifact:

- `docs-model/pages/**/*.json` + `docs-model/blog/*.json` + `packages/site-runtime/src/site-catalog.ts` → `docs/index.html`, `docs/docs.html`, `docs/blog.html`, `docs/blog/<slug>.html`, `docs/llms.txt`, `docs/llms-full.txt`
- `docs-model/repo/readme.json` → `README.md` and `packages/core/README.md`
- `factory/project.json` + `docs-model/repo/agents.json` + `docs-model/repo/guidelines.json` → `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md` (rendered by `docs-model/render-repo.json`)

Never hand-edit generated files: edit `docs-model/` (or `packages/site-runtime/src/` for site chrome/landing page) and run `bun run docs`.

- **Core coverage:** Every special form (`SPECIAL_FORM_NAMES`), primitive (`PRIM_NAMES`), CLI subcommand, MCP tool, HTTP route, and shipped release is extracted live from source and checked by `docs-model/schema.json`. Missing examples or reference entries fail `bun run docs`.
- **Blog snippet verification:** `packages/site-runtime/src/tests/docs-model.test.ts` evaluates every runnable Lion JSON block and typechecks every `@lionlang/*` TypeScript block in `docs-model/blog/*.json`.
- **Examples use features for real:** Show a form or primitive solving a real task alongside the other engines it combines with, rather than isolated toy calls. Use `kind: "ui"` blocks with `@lionlang/ui` when proof trees, tables, or metrics communicate better than prose.
- **Skills & package READMEs:** Keep `skills/*/SKILL.md`, `skills/*/references/`, `DECISIONS.md`, `ROADMAP.md`, `CHANGELOG.md`, and outer `packages/*/README.md` aligned with the canonical v2 surface.

## Documentation Procedure After Every Behavior Change

1. **Search for invalidated prose and code blocks** across `docs-model/pages/`, `docs-model/repo/`, `packages/site-runtime/src/`, `packages/*/README.md`, and `skills/` and update them to the canonical v2 API.
2. **Add Diátaxis coverage** (Reference entry + runnable `kind: "example"` + matching How-to/Explanation when introducing a new form, primitive, solver, or CLI command).
3. **Rebuild and stamp** with `bun run docs && bun run --cwd packages/site-runtime stamp && bun run docs --check`.
4. **Verify site & line budgets:** Confirm `AGENTS.md` and `CLAUDE.md` stay under 200 lines each, and run `bunx vitest run packages/site-runtime/src/tests/` (including `browser-overflow.test.ts` for layout/overflow checks when changing website pages).
