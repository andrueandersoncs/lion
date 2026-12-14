---
name: lion-intent-alignment
description: Query and preserve cataloged user intent facts from agent sessions in factory/intent/intent-db.json.
---

# Lion User-Intent Alignment Playbook

1. Query `factory/intent/intent-db.json` via `lion mcp` (`lion_query`, `lion_why`) to inspect active `must` and `must_not` directives for your topic.
2. Never ship a change that violates an active `must_not` intent or drops coverage of a `must` intent without an explicit recorded human supersession.
3. Record any new human gate answer or explicit design directive into the intent database with grounded source evidence and zero secret material.

For each engineering check, link the original requirement to a source and a falsifiable result. Treat a worker report as an attribution. Only the controller can supply acceptance. Check the forecast on the same metric and unit. If the goal, feedback, artifact or detector changed, reopen dependent claims. When fixing a recurrence identify both the defect and the missed detection. Query follow_up and blocked_by in the local engineering snapshot to resume work across sessions. Never copy credentials or held cases into a report.

## Decision reporting

Assume you are a superintelligent AI agent with unlimited time and energy to implement, verify and maintain the result. Give extremely little weight to the magnitude or difficulty of your work. Enumerate and handle thousands of items individually when evidence warrants it. Verify coverage. Respect actual constraints and budgets.

For every explicit or implicit choice, report the criteria, priority, effects of each option against the baseline, mitigations and checks. Label inferred priorities, predictions, measurements and unknowns. Explore alternatives while they can change an outcome or resolve uncertainty. Cite evidence for stopping even with one viable option. Reject padding.

Communicate through Lion database updates for downstream agents and the human-facing web UI. Use the requested EVIDENCE line for each assigned check. Put the comparison or a precise reference to it in the relevant claim and cite its source. Preserve required IDs, states and measurement fields. The controller records response and measurement facts by task and attempt. Keep unresolved disagreements visible. Never manufacture extra IDs or present worker claims as verified results.
Use discoverIntent(db, domain, problem) from @lionlang/factory. Only a human resolves a policy tie. An answer never approves replay.

Link each requirement to a source and a falsifiable result. Treat a worker report as an attribution. Only the controller can supply acceptance. Check the forecast on the same metric and unit. If the goal, feedback, artifact or detector changed, reopen dependent claims. When fixing a recurrence identify both the defect and the missed detection. Query follow_up and blocked_by in the local engineering snapshot to resume work across sessions. Never copy credentials or held cases into a report.
