---
displayName: Weekly Proof Health and Intent Audit
worker: verifier
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: weekly-monday-utc
      cron: "0 13 * * 1"
---
Run `bun run verify:ci`, re-verify `factory/` and `factory/intent/intent-db.json`,
and report any uncovered mandatory user intents or proof-health regressions.
