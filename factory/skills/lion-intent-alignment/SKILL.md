---
name: lion-intent-alignment
description: Query and preserve cataloged user intent facts from agent sessions in factory/intent/intent-db.json.
---

# Lion User-Intent Alignment Playbook

1. Query `factory/intent/intent-db.json` via `lion mcp` (`lion_query`, `lion_why`) to inspect active `must` and `must_not` directives for your topic.
2. Never ship a change that violates an active `must_not` intent or drops coverage of a `must` intent without an explicit recorded human supersession.
3. Record any new human gate answer or explicit design directive into the intent database with grounded source evidence and zero secret material.

Use discoverIntent(db, domain, problem) from @lionlang/factory. Only a human resolves a policy tie. An answer never approves replay.

Link each requirement to a source and a falsifiable result. Treat a worker report as an attribution. Only the controller can supply acceptance. Check the forecast on the same metric and unit. If the goal, feedback, artifact or detector changed, reopen dependent claims. When fixing a recurrence identify both the defect and the missed detection. Query follow_up and blocked_by in the local engineering snapshot to resume work across sessions. Never copy credentials or held cases into a report.
