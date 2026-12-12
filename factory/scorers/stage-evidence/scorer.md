---
name: Stage Evidence
description: Checks implementation execution and the distinct evidence required at verification.
stages:
  - implement
  - verify
labels:
  - value: passed
    score: 1.0
    description: Implementation ran successfully, or verification passed the controller check, trace and review.
  - value: partial
    score: 0.5
    description: Required verification evidence is missing.
  - value: rejected
    score: 0.0
    description: Stage execution or its trace failed.
passingScore: 0.8
samplingRate: 100
---
# Rubric

1. Implementation success records execution only. It cannot authorize a merge.
2. Verification requires the controller acceptance result for the current commit, a kernel-valid trace and a current approved review.
3. A failed attempt remains in the journal. The latest decision for each stage determines eligibility.
