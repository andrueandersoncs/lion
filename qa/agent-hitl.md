# Scenario: Agent HITL Control, Signed Steering, and Redacted Diagnostics

Deterministic QA scenario validating `@lionlang/agent`'s declarative HITL gates,
cryptographic steering nonce verification, and local-only redacted diagnostic
bundle export without making live network LLM calls.

## Checks

- [ ] Expect hitl-pause-blocks-acts: `host.pause(...)` transitions phase to `paused` and suppresses all `want_act` proposals until `host.resume()`.
- [ ] Expect hitl-approval-gates-mutating: `approvalMode: "mutating"` holds `edit-file` in `waiting_approval` with zero workspace mutation until decided.
- [ ] Expect hitl-edit-executes-updated-args: `decideApproval(id, "edit", { editedArgs })` applies edited args and updates workspace.
- [ ] Expect hitl-skip-no-dangling: `decideApproval(id, "skip", { note })` records `held_action` and paired `tool_result` with zero `dangling_tool_call` rows.
- [ ] Expect hitl-signed-steer-rejects-forged: `verifySignedSteer` accepts `signUserSteer(msg)` and rejects any forged `[user-steer:<wrong>]` prefix.
- [ ] Expect hitl-diagnostics-redacts-secrets: `exportDiagnosticBundle` scrubs env secrets (raw and JSON-escaped), provider tokens, steering nonces, and home paths while keeping `localOnly: true` and `0o600` file permissions.

## Recorded Metadata

- Record final-phase: final `agent_phase` after scenario completion
- Record contract-valid: result of `host.verifyContract().valid`
