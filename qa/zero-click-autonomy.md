# Scenario: Zero-Click Autonomous Mission Control Live UI/CLI & Walkthrough QA (ec0af544)

Deterministic live end-to-end QA scenario verifying `branch-zero-click-autonomy` (`ec0af544866b8f03aac1b8b4ca01602e0bc131e2`):
zero operational-chore buttons rendered across live Mission Control tabs, autonomous status badges,
real Playwright walkthrough `.webm` video and `.png` poster capture on both Mission Control and the
zero-click autonomy blog page, authenticated HTTP 206 byte-range QA video playback, zero-click
Conductor automatic QA video capture, and policy/formal proof verification.

## Checks

- [ ] Expect blog-zero-click-playwright-clean: `captureQaVideoForTask` on `docs/blog/zero-click-autonomous-mission-control.html` renders cleanly over loopback HTTP with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, and writes non-empty `.webm` video and `.png` poster files.
- [ ] Expect ops-server-qa-video-and-http206: `captureQaVideoForTask` against live `startOpsServer` Mission Control UI passes with 0 console errors, 0 page errors, 0 oracle violations, records passing `video` and `poster` QA artifacts in SQLite, and streams over authenticated HTTP 206 byte ranges (`/api/ops/qa-media/<file>`).
- [ ] Expect ops-live-chromium-zero-chore-buttons-and-oracle: Live headless Chromium walkthrough across Mission Control tabs (`overview`, `queue`, `workers`, `researchers`, `proofs`) passes `@lionlang/ui/oracle` layout checks with 0 console/page errors, renders autonomous status pills (`Auto-evaluating`, `Auto-landing`, `Automated QA Video: PASS`), and renders 0 eliminated operational-chore buttons.
- [ ] Expect zero-click-conductor-auto-qa-capture: `reconcileOpsZeroClickAutonomyTick` automatically captures a passing QA walkthrough video for an uncaptured recent live-QA landing (`work/qa_gate.mode = live_qa`) with zero clicks and persists its QA artifacts in SQLite.
- [ ] Expect policy-zero-click-and-qa-stem-valid: `collectZeroClickAutonomyAtoms` reports 0 violations and `buildQaMediaStem` produces `isQaMediaFilenameAllowed`-valid `.webm` and `.png` filenames for `branch-zero-click-autonomy` (`ec0af544`).

## Recorded Metadata

- Record commit-sha: landed commit SHA verified (`ec0af544866b8f03aac1b8b4ca01602e0bc131e2`)
- Record blog-video-file: captured `.webm` walkthrough filename for the zero-click autonomy blog page
- Record ops-video-file: captured `.webm` walkthrough filename for the live Mission Control `ops-server` UI
