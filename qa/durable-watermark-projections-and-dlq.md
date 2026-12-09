# Scenario: Durable Watermark Projections & DLQ Live CLI, HTTP, ObjectStore & Walkthrough QA (70c79476)

Deterministic live end-to-end QA scenario verifying `res-durable-watermark-projections-and-dlq`
(`70c79476f0cf7d018f24f385707716b18a218725`): live `lion` CLI execution of the formal TLA+ fencing
and negative bug-model spec (`packages/cli/specs/durable-projections-tla.lion.json`), live `lion serve`
opt-in fail-closed `/v1/projections` auth and 404 behavior, live `startLionServer` HTTP `/v1/projections`
control plane with bounded DLQ replay/discard and materialized ObjectStore JSON entity snapshots plus
empty-facts tombstones, checkpoint-mode multi-entry WAL chunk cursor safety with restart durability,
plus real Playwright `.webm` walkthrough video and `.png` poster capture with `@lionlang/ui/oracle`
checks and authenticated HTTP 206 playback.

## Checks

- [ ] Expect cli-tla-fencing-proof-verified: Live `bun run packages/cli/src/bin.ts packages/cli/specs/durable-projections-tla.lion.json` exits 0 and emits JSON proving `fencing_valid`, `fencing_proved`, `zombie_bug_caught`, `stop_bug_caught`, and `chunk_bug_caught` all `true`.
- [ ] Expect cli-serve-projections-opt-in-404: Live `bun run packages/cli/src/bin.ts serve` binds loopback HTTP, responds 200 on `GET /health`, enforces 401 without bearer token on `GET /v1/projections`, and returns 404 when no durable projections are configured.
- [ ] Expect http-projections-watermark-dlq-lifecycle: Live `startLionServer` HTTP `/v1/projections` enforces bearer auth, lists/inspects projections, persists exhausted callback failures into `/dead-letters`, replays and discards dead letters via `/replay` and `/dead-letters/discard`, exercises `/stop`, `/start`, `/backfill`, `/replay` (`from-start`), and writes materialized ObjectStore JSON snapshots plus empty-facts tombstones.
- [ ] Expect checkpoint-chunk-cursor-and-restart-durability: Live `createProjectionManager` over `openObjectStoreJournal` gates `checkpoint`-mode projections on published checkpoint watermarks, resumes multi-entry group-commit WAL chunks without skipping or prematurely advancing `lastChunkKey`, and restores `cursorWatermark` and `walCursor` durably across manager restart.
- [ ] Expect ops-server-ui-walkthrough-video-and-http206: `captureQaVideoForTask` against a live `startOpsServer` Mission Control UI passes with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, writes non-empty `.webm` video and `.png` poster files, persists passing `work/qa_artifact` records in SQLite, and streams over authenticated HTTP 206 byte ranges (`/api/ops/qa-media/<file>`).
- [ ] Expect docs-updates-ui-walkthrough-video-clean: `captureQaVideoForTask` on `docs/updates.html` over loopback static HTTP passes with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, and writes non-empty `.webm` video and `.png` poster files.
- [ ] Expect qa-media-stem-safe: `buildQaMediaStem` produces `isQaMediaFilenameAllowed`-valid `.webm` and `.png` filenames for `res-durable-watermark-projections-and-dlq` across epochs and SHAs.

## Recorded Metadata

- Record commit-sha: landed commit SHA verified (`70c79476f0cf7d018f24f385707716b18a218725`)
- Record tla-proof-flags: verified formal TLA+ and negative bug-model flags from live CLI run
- Record http-projection-routes-verified: count of live HTTP `/v1/projections` endpoints verified end-to-end
- Record ops-video-file: captured `.webm` walkthrough filename for live Mission Control `ops-server` UI
- Record ops-poster-file: captured `.png` poster filename for live Mission Control `ops-server` UI
- Record docs-video-file: captured `.webm` walkthrough filename for `docs/updates.html`
