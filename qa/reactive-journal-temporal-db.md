# Scenario: Reactive Journal, Temporal DB, Ops Server UI, and Shared MCP/HTTP Replica QA

Live end-to-end QA scenario for `auto-res-df-reactive-journal-temporal-db-and-shared-server` (`6d970303`),
verifying Playwright rendering + `@lionlang/ui/oracle` layout invariants on the reactive-journal blog page
and live Mission Control `ops-server` UI, plus live `mcp:repo --replica --role worker --serve` HTTP behavior.

## Checks

- [ ] Expect blog-reactive-journal-playwright-clean: `captureQaVideoForTask` on `docs/blog/reactive-journal-temporal-db-and-shared-server.html` loads ES module scripts cleanly over loopback static HTTP with 0 console errors, 0 page errors, 0 oracle violations, and writes non-empty `.webm` video and `.png` poster files.
- [ ] Expect ops-server-ui-playwright-clean: `captureQaVideoForTask` against a live `startOpsServer` Mission Control UI passes with 0 console errors, 0 page errors, 0 oracle violations, and writes non-empty `.webm` video and `.png` poster files.
- [ ] Expect mcp-repo-replica-worker-http-health: Live `bun run packages/metrics/mcp-repo.ts --replica --role worker --serve` responds HTTP 200 on `GET /health` with `mode: "replica"` and `ok: true`.
- [ ] Expect mcp-repo-replica-worker-http-eval: Live `POST /v1/eval` reads persisted `work/task` facts from the SQLite WAL store in zero-contention replica mode.
- [ ] Expect mcp-repo-replica-worker-http-blocks-writes: Live `POST /v1/commit` against `--replica --role worker` fails closed with HTTP 403 (`PermissionError`).
- [ ] Expect mcp-repo-replica-worker-http-sync: Live `POST /v1/sync` refreshes replica state after an external primary SQLite write so newly enqueued tasks become visible via `POST /v1/eval`.

## Recorded Metadata

- Record blog-video-file: captured `.webm` walkthrough filename for the reactive-journal blog page
- Record ops-video-file: captured `.webm` walkthrough filename for the live Mission Control `ops-server` UI
- Record mcp-replica-revision: observed replica revision after live `POST /v1/sync`
