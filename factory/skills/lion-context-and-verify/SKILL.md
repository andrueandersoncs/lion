---
name: lion-context-and-verify
description: Ground every task in Lion owning specs, policies, and verification gates before editing code.
---

# Lion Context & Verification Playbook

1. Run `bun run context <file-or-topic>` before touching any module.
2. Author pure zero-I/O logic in `specs/**/*.lion.json` with non-vacuous `forall`/`implies` theorems, then run `bun run extract --changed`.
3. Never hand-edit generated `.ts` targets or generated Markdown/HTML docs (`docs-model/` is the single source of truth).
4. Run targeted checks during development and `bun run verify` before landing.
