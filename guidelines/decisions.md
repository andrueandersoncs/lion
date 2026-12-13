<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Decision Documentation and Human-Intent Alignment

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## Core Rules

1. **Enumerate implicit choices:** Record non-trivial behavioral decisions (public APIs, defaults, magic limits/timeouts, fallback/catch behavior, tie-breaking, schema strictness) in `.lion/decisions/*.json` with verbatim code anchors.
2. **Record every decision with the 8-part GRPO schema:** Every decision entry in `.lion/decisions/*.json` MUST include:
   - `goal` — what the goal is.
   - `mechanical_verification` (`{ method, positive_checks, negative_checks }`) — how we will mechanically verify success (positive indicators AND negative indicators are important! numerical methods of measurement preferred, but not always possible).
   - `expected_results` (`{ positive_indicators, negative_indicators }`) — results we expect to see (positive indicators AND negative indicators are important! explicit numbers preferred where applicable).
   - `options` — **at least 3 distinct options** (GRPO comparative group), each with `{ id, summary, tradeoffs }` listing concrete, honest tradeoffs for that option (never soften silent truncation, dropped edge cases, or precision loss as "minor").
   - `chosen_option` + `chosen` — which option id we picked (validated against `options[].id`) and how it is realized.
   - `research_context` + `research_refs` — deep-research synthesis explaining *why* we picked that option, backed by `>= 1` verifiable `{ database, relation, id }` reference to findings already recorded in a project Lion database (such as `.lion/research/model.json` or `.lion/datahike-integration/model.json`).
   - `mitigations` — array of `{ tradeoff, techniques }` listing **at least one concrete mitigation technique for each tradeoff** listed on `chosen_option` (1-to-1 coverage verified by `bun run policy`).
3. **Align limitations with human intent:** Classify every decision's `origin` honestly (`existing_decision`, `human_prompt` with verbatim quote, `agent_inferred`, or `incidental`).
   - `origin: "incidental"` is a hard `bun run policy` failure: **fix the implementation shortcut** rather than documenting it as a tradeoff, or ask the user in chat to accept it.
   - **Stop and ask in chat** before locking in `breaking_semantics_or_wire` or `migration_required` `agent_inferred` choices.
   - For reversible (`trivial`) `agent_inferred` choices, proceed and include a terse 3-line **Decisions & Tradeoffs** receipt at the end of your chat reply.

## Verification Commands

- `bun run policy` — validates `.lion/decisions/*.json` schema (including all 8 GRPO fields, positive + negative indicators, and >=3 options), hard-blocks `incidental`, checks verbatim code anchors, and verifies every `research_refs` entry exists in its referenced project Lion database.
- Before granting credit, compare the independent inventory to the completed work. Treat missing evidence as unknown. Label samples and previews, and keep them out of approvals. The evidence coverage policy checks package source for common lossy selections and failed commands treated as empty. Bind justified selections to active decisions and test omitted tails and failed delivery.
- `bun run decisions:audit [--base main]` — runs the clean-context `agy` auditor (`gemini-4-hydrogen-low` by default, overridable via `LION_AUDIT_MODEL`). Stage new files first. Check the Git file inventory, byte count and per-part receipts with `--json`. The auditor includes tests, documentation and decisions. Every part requires an explicit review. Failed reads, unsupported patches, missing receipts, ungrounded findings and changes during review block success. Fix an `incidental_laundering` blocker or escalate in chat.
- `bun run decisions:bench` / `bun run decisions:stats` — runs the 12-case adversarial calibration suite or prints cross-worktree telemetry for the current coverage protocol. Older entries remain on disk and are counted separately.
- **Automatic Phase 3 continuation:** Whenever `bun run verify` or `bun run decisions:audit` prints `[PHASE 3 REVIEW DUE]`, run `bun run decisions:stats` and include the Keep / Tune / Prune scorecard and recommendation in your chat reply so the user can decide without having to remember.
