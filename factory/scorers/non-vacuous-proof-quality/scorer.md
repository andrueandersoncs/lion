---
name: Non-Vacuous Proof Quality
description: Grades implementation and verification runs on Lion-first spec extraction, non-vacuous proofs, and mutation coverage.
stages:
  - implement
  - verify
labels:
  - value: verified
    score: 1.0
    description: Pure logic lives in verified-kernel Lion specs or live Lion Datalog with non-vacuous proofs and passing verify:ci.
  - value: partial
    score: 0.5
    description: Tests pass, but pure logic leaked into handwritten TS or mutation/non-vacuity evidence is incomplete.
  - value: rejected
    score: 0.0
    description: Contains vacuous proofs, disconnected sidecar specs, weakened shrink-only baselines, or failing gates.
passingScore: 0.8
samplingRate: 100
---
# Rubric

1. Confirm pure logic is authored in `specs/**/*.lion.json` or live-executed Lion programs rather than handwritten imperative glue.
2. Confirm every proof passes `proof/valid?` with `vacuous !== true` and defeats constant/projection stubs.
3. Confirm property-based tests (`it.prop` / `it.effect.prop`) and `bun run verify:ci` passed cleanly.
