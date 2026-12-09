# Scenario: Dependent Polynomial Tool-Interface Trees Live CLI, MCP, Agent & Walkthrough QA (2bd8e153)

Deterministic live end-to-end QA scenario verifying `res-khio-dependent-polynomial-tool-interface-tree`
(`2bd8e15397d53580629f5ed95f49cf2285149403`): live `lion mcp` stdio typed `outputSchema` declarations,
live `startLionServer` HTTP `/v1/mcp` opt-in state-narrowed tool lists and idle-boundary approved
epoch-gated `notifications/tools/list_changed` transitions, live `@lionlang/agent` `AgentHost`
multi-phase `explore -> edit -> verify -> done` lifecycle with dependent `directionSchema` checks
and byte-0 `system_prompt` KV-cache invariance, plus real Playwright `.webm` walkthrough video and
`.png` poster capture with `@lionlang/ui/oracle` checks and authenticated HTTP 206 playback.

## Checks

- [ ] Expect cli-mcp-stdio-output-schemas: Live `bun run packages/cli/src/bin.ts mcp` over stdio handles JSON-RPC `initialize`, `tools/list`, and `tools/call` (`lion_eval`), declaring typed `outputSchema` (`type: "object"`) on all CLI and Rex MCP tools (`>= 23` tools).
- [ ] Expect http-mcp-polynomial-epoch-barrier: Live `startLionServer` HTTP `POST /v1/mcp` with opt-in `toolInterfaceStates` advertises `capabilities.tools.listChanged: true`, narrows `tools/list`, fails closed with `PolynomialInterfaceError` on out-of-state `lion_commit`, blocks mid-call reshape, and commits epoch `1 -> 2` at the idle boundary emitting `notifications/tools/list_changed` and enabling `lion_commit`.
- [ ] Expect agent-polynomial-lifecycle-and-kv-invariance: Live `@lionlang/agent` `AgentHost` with `DEFAULT_AGENT_POLYNOMIAL_TREE` walks `explore -> edit -> verify -> done`, validates dependent `directionSchema` outputs, blocks out-of-state tool calls via Datalog `unsafe_tool_request`, records zero `polynomial_epoch_violation` rows, keeps `system_prompt` epoch `0` untouched, and achieves calibrated token savings (`>= 62.5%`).
- [ ] Expect ops-server-ui-walkthrough-video-and-http206: `captureQaVideoForTask` against a live `startOpsServer` Mission Control UI passes with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, writes non-empty `.webm` video and `.png` poster files, persists passing `work/qa_artifact` records in SQLite, and streams over authenticated HTTP 206 byte ranges (`/api/ops/qa-media/<file>`).
- [ ] Expect docs-updates-ui-walkthrough-video-clean: `captureQaVideoForTask` on `docs/updates.html` over loopback static HTTP passes with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, and writes non-empty `.webm` video and `.png` poster files.
- [ ] Expect qa-media-stem-safe: `buildQaMediaStem` produces `isQaMediaFilenameAllowed`-valid `.webm` and `.png` filenames for `res-khio-dependent-polynomial-tool-interface-tree` across epochs and SHAs.

## Recorded Metadata

- Record commit-sha: landed commit SHA verified (`2bd8e15397d53580629f5ed95f49cf2285149403`)
- Record mcp-tool-count: live stdio MCP tool count declaring typed `outputSchema`
- Record ops-video-file: captured `.webm` walkthrough filename for live Mission Control `ops-server` UI
- Record ops-poster-file: captured `.png` poster filename for live Mission Control `ops-server` UI
- Record docs-video-file: captured `.webm` walkthrough filename for `docs/updates.html`
