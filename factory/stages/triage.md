# Triage Stage

1. Run `bun run context <target>` to inspect owning Lion specs, architecture layers, shrink-only baselines, and matching tests.
2. Query `factory/intent/intent-db.json` via `lion mcp` (`lion_query` / `lion_why`) for active user intents governing the touched topics.
3. Return a crisp scope classification, affected specs/packages, and whether formal architecture sign-off is required.
