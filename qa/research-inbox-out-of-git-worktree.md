# Scenario: Shared Untracked Research Inbox Storage Live UI, CLI, Git Worktree & Walkthrough QA (caf1384b)

Deterministic live end-to-end QA scenario verifying `fix-ops-research-inbox-out-of-git-worktree`
(`caf1384bd926ad6a135fcc6548e195df69c1e4dd`): live Mission Control `startOpsServer` `#researchers`
Research Inbox UI mutations (add runtime lead & remove/tombstone immutable seed lead) verified in
headless Chromium with `@lionlang/ui/oracle` layout checks, strict immutability of git-tracked
`research/inbox.json` and clean `git status --porcelain` across both main checkout and linked git
worktree, shared `<git-common-dir>/lion-research-inbox.json` visibility across worktrees and
`research-scout` CLI ingestion, unblocked `advanceTargetRefCas` target branch fast-forward while
preserving runtime leads and seed tombstones, plus real Playwright `.webm` walkthrough video and
`.png` poster capture with authenticated HTTP 206 byte-range streaming.

## Checks

- [ ] Expect ops-researchers-inbox-ui-add-and-remove: Live headless Chromium on `startOpsServer` `#researchers` renders `ops-inbox-card` (referencing shared untracked runtime storage with immutable `research/inbox.json`) and initial seed leads, passes `@lionlang/ui/oracle` with 0 console/page errors and 0 layout violations, and reflects live `add-inbox-lead` and `remove-inbox-lead` mutations cleanly after reload.
- [ ] Expect git-worktree-clean-and-shared-runtime-storage: After live Mission Control add/remove mutations, git-tracked `research/inbox.json` bytes remain unchanged, `git status --porcelain` is empty in both main checkout and linked worktree, `<git-common-dir>/lion-research-inbox.json` records the runtime lead and seed tombstone, and both worktrees read the identical merged inbox view.
- [ ] Expect cli-research-scout-and-cas-advance-unblocked: `loadFrontierLocalData` (`research-scout`) from the linked worktree ingests the runtime-added lead while excluding the tombstoned seed, and `advanceTargetRefCas` cleanly advances `refs/heads/main` to a commit adding a new immutable seed without dirty-tree refusal while preserving runtime additions, overrides, and tombstones.
- [ ] Expect ops-server-researchers-walkthrough-video-and-http206: `captureQaVideoForTask` against live `startOpsServer` `/#researchers` passes with 0 console errors, 0 page errors, 0 `@lionlang/ui/oracle` violations, writes non-empty `.webm` video and `.png` poster files, persists passing `work/qa_artifact` rows in SQLite, and streams over authenticated HTTP 206 byte ranges (`/api/ops/qa-media/<file>`).
- [ ] Expect qa-media-stem-safe: `buildQaMediaStem` produces `isQaMediaFilenameAllowed`-valid `.webm` and `.png` filenames for `fix-ops-research-inbox-out-of-git-worktree` across epochs and SHAs.

## Recorded Metadata

- Record commit-sha: landed commit SHA verified (`caf1384bd926ad6a135fcc6548e195df69c1e4dd`)
- Record runtime-inbox-path: resolved shared untracked `<git-common-dir>/lion-research-inbox.json` path
- Record ops-video-file: captured `.webm` walkthrough filename for live Mission Control `#researchers` UI
- Record ops-poster-file: captured `.png` poster filename for live Mission Control `#researchers` UI
