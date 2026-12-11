---
name: lion-intent-alignment
description: Query and preserve cataloged user intent facts from agent sessions in factory/intent/intent-db.json.
---

# Lion User-Intent Alignment Playbook

1. Query `factory/intent/intent-db.json` via `lion mcp` (`lion_query`, `lion_why`) to inspect active `must` and `must_not` directives for your topic.
2. Never ship a change that violates an active `must_not` intent or drops coverage of a `must` intent without an explicit recorded human supersession.
3. Record any new human gate answer or explicit design directive into the intent database with grounded source evidence and zero secret material.
