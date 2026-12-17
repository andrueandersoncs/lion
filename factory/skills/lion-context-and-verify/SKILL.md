---
name: lion-context-and-verify
description: Ground every task in Lion owning specs, policies, and verification gates before editing code.
---

# Lion Context & Verification Playbook

1. Run `bun run context <file-or-topic>` before touching any module.
2. Author pure zero-I/O logic in canonical 5-in-1 Lion JSON programs (`rel`, `fact`, `rule`, `prove`, `check-system`) or pure strict TypeScript kernels verified against `.lion/proofs/kernel-v2/`.
3. Never hand-edit generated Markdown/HTML docs (`docs-model/` is the single source of truth).
4. Run targeted checks during development and `bun run verify` before landing.
