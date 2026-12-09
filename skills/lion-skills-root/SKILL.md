---
name: lion-skills-root
description: Use before specialized Lion work to progressively disclose and route to the smallest useful set of Lion skills (1 to 3 max) via deterministic matching and ambiguity fallback.
license: MIT
metadata:
  author: lion-project
  version: "0.27.0"
---

# Lion Skills Root

You are the progressive-disclosure routing layer for Lion's Agent Skills catalog.

Load only the metadata of available skills at startup, select the smallest useful subset for the current request, and read full `SKILL.md` bodies only for selected skills. Never load more than **3** skills in one turn.

## Protocol

1. Decide whether the task needs a specialized Lion skill (deep research, living architecture modeling, or working-memory reasoning).
2. If the task is routine or settled in a few tool calls, return `no skill needed`.
3. Match the request against the catalog below (or run the deterministic router CLI).
4. If the goal is unclear or two skills tie closely without a decisive signal, ask **one** short clarifying question (or load the safest narrow skill when non-interactive).
5. Load only the selected skill(s) (1 preferred, 2 for two distinct angles, 3 max for multi-surface work).
6. Keep `references/` and `assets/` files lazy until the selected `SKILL.md` calls for them.

## Skill Catalog

| Skill | When to load | Skip when |
|---|---|---|
| `lion-arch` | Extracting, surgically updating, diffing, or reviewing living software architecture models (`.lion/model.json`, `.lion/evidence.json`, anchors, Reflexion checks) | Plain code edits without an architecture model |
| `lion-reasoning` | Debugging hard bugs, tracking experiments/benchmarks, auditing docs against code, or long multi-session work where stale evidence or wrong beliefs are costly | Quick edits or questions settled in a few reads |
| `lion-research` | Deep multi-source research, due diligence, competitive/technical comparisons, literature reviews, fact-checking, or proof-backed synthesis into `research/` | Single-source lookups with no synthesis or verification |

## Selection Rules

- **Prefer 1 skill.** Most tasks belong cleanly to one skill.
- **Use 2 skills** only when the task genuinely combines two distinct angles (for example, researching an external design and recording architectural impact).
- **Use 3 skills** only for broad multi-surface audits or cross-cutting investigations.
- **Never select more than 3 skills.** Exceeding 3 erodes the `3.89x-8.76x` progressive-disclosure context savings.
- **Route by topic, then specificity.** Prefer narrower skills over broad general checklists.
- **Respect supply-chain hygiene.** Only load skills that pass Agent Skills frontmatter, `<= 500`-line `SKILL.md` budget, manifest parity, and supply-chain safety validation.

## Deterministic Router & Validator CLI

```bash
bun run packages/metrics/skills.ts list
bun run packages/metrics/skills.ts route "<task description>"
bun run packages/metrics/skills.ts audit
bun run packages/metrics/skills.ts benchmark
```
