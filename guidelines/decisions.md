<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Decision Documentation and Human-Intent Alignment

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## Core Rules

1. **Enumerate implicit choices:** Record non-trivial behavioral decisions (public APIs, defaults, magic limits/timeouts, fallback/catch behavior, tie-breaking, schema strictness) in `.lion/decisions/*.json` with verbatim code anchors.
2. **State honest tradeoffs and limitations:** List concrete failure modes, bounds, or capabilities given up alongside at least one rejected alternative. Never soften silent truncation, dropped edge cases, or precision loss as "minor".
3. **Align limitations with human intent:** Classify every decision's `origin` honestly (`existing_decision`, `human_prompt` with verbatim quote, `agent_inferred`, or `incidental`).
   - `origin: "incidental"` is a hard `bun run policy` failure: **fix the implementation shortcut** rather than documenting it as a tradeoff, or ask the user in chat to accept it.
   - **Stop and ask in chat** before locking in `breaking_semantics_or_wire` or `migration_required` `agent_inferred` choices.
   - For reversible (`trivial`) `agent_inferred` choices, proceed and include a terse 3-line **Decisions & Tradeoffs** receipt at the end of your chat reply.

## Verification Commands

- `bun run policy` — validates `.lion/decisions/*.json` schema, hard-blocks `incidental`, and checks verbatim code anchors.
- `bun run decisions:audit [--base main]` — runs the clean-context `agy` auditor (`gemini-4-hydrogen-low` by default, overridable via `LION_AUDIT_MODEL`). Never argue with an `incidental_laundering` blocker: fix the code or escalate in chat.
- `bun run decisions:bench` / `bun run decisions:stats` — runs the 12-case adversarial calibration suite or prints cross-worktree telemetry.
- **Automatic Phase 3 continuation:** Whenever `bun run verify` or `bun run decisions:audit` prints `[PHASE 3 REVIEW DUE]`, run `bun run decisions:stats` and include the Keep / Tune / Prune scorecard and recommendation in your chat reply so the user can decide without having to remember.
