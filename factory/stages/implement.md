# Implementation Stage

1. Edit `specs/**/*.lion.json` (never generated `.ts` targets) and run `bun run extract --changed`.
2. Keep handwritten TypeScript host adapters strictly under 600 lines with zero raw `process.env` git spawns.
3. Add property-based tests (`it.prop` / `it.effect.prop`) that fail without the change.
4. Run `bun run verify` and report exact output before handing off to `review`.
