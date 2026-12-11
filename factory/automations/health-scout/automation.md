---
displayName: Local Health and Quality Scout
worker: verifier
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: every-6h-utc
      cron: "0 */6 * * *"
---
Run Lion's local health detectors (`bun run scoreboard`, `packages/metrics/variants.ts`,
`packages/factory/src/cli.ts validate factory`, and `intent-verify`), and enqueue
deduplicated, scoped tasks for any invariant failure, uncovered intent, or regression.
