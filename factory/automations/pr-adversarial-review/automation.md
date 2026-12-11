---
displayName: Clean-Context PR Adversarial Review
stage: review
triggers:
  - provider: github
    event: pull_request_opened
    filter:
      repos:
        - andrueandersoncs/lion
---
Run a clean-context adversarial review on the pull request head SHA, checking
non-vacuous proof soundness, shrink-only baselines, and diff-scoped mutations.
