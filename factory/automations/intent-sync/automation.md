---
displayName: Local Agent Session Intent Sync
worker: triage
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: daily-intent-sync-utc
      cron: "0 12 * * *"
---
Scan new local agent session transcripts with `intent-extract.ts`, refresh
`factory/intent/intent-db.json` without secret leakage, and verify all intent proofs.
