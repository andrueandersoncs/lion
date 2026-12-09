# Scenario: Lion CLI Gates, Time/Quantity/Sensitivity Dogfooding & Walkthrough QA (f7e228fe)

Deterministic live UI/CLI QA scenario verifying `auto-res-df-lion-cli-gates-time-quantity-and-sensitivity`
(`f7e228fe`): canonical `lion-gates` CLI flags and `quantity/*` telemetry, reified history plan
behaviors, live blog article rendering with `@lionlang/ui/oracle` layout checks, and Playwright
walkthrough `.webm` video + `.png` poster capture.

## Checks

- [ ] Expect cli-help-prints-live-entrypoint: `runLionGatesCli(["--help"])` exits `0` and prints the live `bun run packages/metrics/lion-gates.ts` usage command.
- [ ] Expect cli-gates-json-passes: `runLionGatesCli(["--json"])` exits `0` with `ok: true`, `issues: []`, and positive `quantity/*` metrics (`msPerFile`, `filesPerSecond`, `budgetRatio`).
- [ ] Expect cli-individual-gates-pass: `--fmt --json`, `--check --json`, and `--verify --json` each exit `0` with zero issues and non-zero audited file counts.
- [ ] Expect ui-blog-walkthrough-video-passes: Playwright walkthrough capture over local HTTP of `docs/blog/lion-cli-gates-time-quantity-sensitivity.html` records real `.webm` video and `.png` poster with `0` console errors, `0` page errors, and `0` `@lionlang/ui/oracle` violations.
- [ ] Expect qa-media-stem-safe: `buildQaMediaStem` produces `isQaMediaFilenameAllowed`-valid `.webm` and `.png` filenames for `auto-res-df-lion-cli-gates-time-quantity-and-sensitivity`.

## Recorded Metadata

- Record commit-sha: landed commit SHA verified (`f7e228fe`)
- Record video-file: captured `.webm` walkthrough filename
- Record poster-file: captured `.png` poster filename
