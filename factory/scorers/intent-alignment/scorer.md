---
name: User Intent Alignment
description: Grades end-to-end tasks on conformance with cataloged user intents in factory/intent/intent-db.json.
scopeMode: task
labels:
  - value: aligned
    score: 1.0
    description: Satisfies all applicable active intents with verified traceability and zero unresolved conflicts.
  - value: drift
    score: 0.0
    description: Violates an active must/must_not user intent or introduces ungrounded/secret-bearing intent records.
passingScore: 0.9
samplingRate: 100
---
# Rubric

1. Cross-check the delivered change against active `must` and `must_not` records in `factory/intent/intent-db.json`.
2. Confirm `intent-verify` reports zero conflicts, zero secret leaks, and zero uncovered mandatory factory intents.
