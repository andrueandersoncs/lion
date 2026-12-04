<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Documenting Every Feature

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: All Lion documentation is authored as **Lion programs** in `docs-model/` and organized by the [**Diátaxis**](https://diataxis.fr/) framework (Tutorials, How-to guides, Reference, Explanation). Every feature a change adds is used in at least one runnable example with output that was run, not typed. Never edit generated Markdown or HTML files by hand.

## The Diátaxis framework

Every documentation page in `docs-model/pages/` belongs to exactly one Diátaxis quadrant (`doc_page` fact with `quadrant` checked by `DiataxisQuadrant`):

| Quadrant | Orientation | Directory | Role |
|---|---|---|---|
| **Tutorials** | Learning-oriented | `docs-model/pages/tutorials/` | Step-by-step lessons that teach by building something real. |
| **How-to guides** | Task-oriented | `docs-model/pages/how-to/` | Goal-directed recipes for solving a concrete problem. |
| **Reference** | Information-oriented | `docs-model/pages/reference/` | Exact, complete descriptions of every form, function, option, and command. |
| **Explanation** | Understanding-oriented | `docs-model/pages/explanation/` | Background, design rationale, trade-offs, and architecture. |

Keep the four quadrants strictly separated: do not mix architectural essays into reference specs or turn how-to recipes into beginner tutorials. A new language capability typically needs a Reference entry plus a How-to recipe (and an Explanation page when it introduces a new architectural concept or solver boundary).

## Everything in Lion (`docs-model/`)

Lion dogfoods itself for all documentation. `docs-model/schema.json` declares the documentation ontology and Datalog violation rules (`doc_violation`), and `bun run docs` evaluates the Lion model to generate and verify every artifact:

- `docs-model/pages/**/*.json` + `docs-model/blog/*.json` + `packages/site-runtime/src/site-catalog.ts` → `docs/index.html`, `docs/docs.html`, `docs/blog.html`, `docs/blog/<slug>.html`, `docs/llms.txt`, `docs/llms-full.txt` (including live `kind: "example"` programs, live `kind: "ui"` `@lionlang/ui` widgets, and OpenGraph/Twitter-card blog posts)
- `docs-model/repo/readme.json` → `README.md` and `packages/core/README.md`
- `docs-model/repo/agents.json` + `docs-model/repo/guidelines.json` → `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md` (computed by `docs-model/render-repo.json`)

Never hand-edit any of those generated files: edit `docs-model/` and run `bun run docs`.

- **Core.** A new library function, special form, logic form, query option, or kind of `why` premise gets a runnable `doc_block` (`kind: "example"`) in `docs-model/pages/` where a reader would look for it: its module in `docs-model/pages/reference/standard-library.json` for a library function, and the matching How-to guide in `docs-model/pages/how-to/`. The Datalog rules in `docs-model/schema.json` fail `bun run docs` when any special form or stdlib function has no runnable example or no Reference entry, or when a shipped release is missing from `reference/releases.json`.
- **Skills.** A new relation of a skill's core program, a new field of its notes, and a new script or option is shown in the skill's `SKILL.md` or its `references/`, as the program or notes with the result Lion gave.
- **Everywhere it changes.** Update the relevant `docs-model/pages/` files, `docs-model/repo/readme.json`, the project record (see [Recording Changes and Decisions](recording-changes.md#recording-changes-and-decisions)), and every example the change makes untrue. When a change alters what an existing example gives, rebuild and check its diff.
- **Examples use the feature for real.** Show a function doing what it is for, combined with what a reader would combine it with, rather than called alone on a constant. Where the playground cannot show it working, such as `object/new`, show what it does without one and the host case as a `kind: "code"` block. When structured visualizations (proof trees, tables, metrics, alerts) communicate better than prose, author a `kind: "ui"` block using `@lionlang/ui`.

## After every change: the documentation procedure

> **IMPORTANT**: Run these steps, in this order, after every change to what Lion does, before you report it done. Most of what a change makes untrue is in text and examples that already exist.

1. **Run the programs the docs show.** `bun run compare main --docs` runs every program in a fenced `json` block of the README files, `AGENTS.md`, these guidelines, and each skill's `SKILL.md` and `references/`, on `main` and on the working tree, and lists the ones that give something else. For each, correct the source in `docs-model/` (or the skill), or fix the change when the difference was not meant.
2. **Search for the sentences the change made untrue.** Search for the words the old behavior was described in, in every place that describes Lion, and update the source of truth:
   - `docs-model/pages/` (website Diátaxis pages)
   - `docs-model/repo/` (`readme.json`, `agents.json`, `guidelines.json`)
   - each skill's `SKILL.md` and `references/`
3. **Give each new feature its Diátaxis coverage**, as [above](#documenting-every-feature).
4. **Rebuild all docs** with `bun run docs` (which runs `docs-model/schema.json` Datalog checks, evaluates every live example and `@lionlang/ui` block, and writes `docs/docs.html`, `docs/blog.html`, `docs/blog/<slug>.html`, `docs/llms.txt`, `docs/llms-full.txt`, `README.md`, `packages/core/README.md`, `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md`). Read the diff of `docs/docs.html`: any changed example result must be intentional. Confirm `AGENTS.md` and `CLAUDE.md` stay under 200 lines each.
5. **Record the change** as [Recording Changes and Decisions](recording-changes.md#recording-changes-and-decisions) says, then run `bun run history write` and `bun run history check`.
6. **Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json`** when the change alters a practice, command, or rule, then run `bun run docs`.
7. **Say what you did** in your report: which `docs-model/` files changed, what `bun run docs` verified, and what steps 1 and 2 found.
