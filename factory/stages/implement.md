# Implementation Stage

1. Author declarative domain logic as canonical 5-in-1 Lion JSON models (`rel`, `fact`, `rule`, `prove`, `check-system`) and pure strict TypeScript modules backed by `@lionlang/core`.
2. Keep handwritten TypeScript host adapters strictly under 600 lines with zero raw `process.env` git spawns.
3. Add property-based tests (`it.prop` / `it.effect.prop`) that fail without the change.
4. Run `bun run verify` and report exact output before handing off to `review`.
