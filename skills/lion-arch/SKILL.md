---
name: lion-arch
description: Extract, surgically update, review, and verify living software architecture models as canonical Lion JSON (separated model.json + evidence.json) with verbatim code-snippet anchors, two-sided Reflexion checks, counterfactual proposals, Markdown PR reports, and zero-server interactive diffs.
---

# Living Architecture Modeling with Lion (`lion-arch`)

Use this skill to maintain a version-controlled, machine-checked architecture model of a codebase in `.lion/` (`.lion/model.json`, `.lion/evidence.json`, optional `.lion/invariants.json`, and `.lion/conventions.md`).

Unlike static diagrams that drift from reality, a `lion-arch` model pairs:

1. **Separated canonical facts (`.lion/model.json`)** — pure semantic architecture (nodes, groups, directed `edge` relations with optional `via` intermediaries, `observed`/`planned`/`removed` presence, and team-owned Datalog rules/invariants).
2. **Separated verbatim anchors (`.lion/evidence.json`)** — byte-for-byte code excerpts (`anchor`) and explicitly justified external knowledge (`known_anchor`) kept out of `model.json` so line-number or snippet churn never pollutes semantic diffs.
3. **Executable verification (`lion anchor` + `lion check`)** — symlink-safe, exact-case, anti-self-reference snippet verification, hardcoded-credential linting, optional two-sided static Reflexion checking (`--reflexion`), and Datalog invariant checking with `why` explanations.
4. **Zero-server visual PR reviews (`lion diff --format markdown --git-base <ref> --derived --link`)** — Markdown PR summaries separating semantic + derived rule impact from collapsed anchor churn, plus optional `#deflate-raw` viewer links (`<= 16 KiB` URL budget) or 100% offline single-file HTML artifacts (`lion artifact --out`).

See [references/schema.md](references/schema.md) for the exact relation schema and [assets/arch-rules.json](assets/arch-rules.json) for the reusable Datalog rule kernel.

---

## Non-Negotiable Safety & Governance Rules

1. **Team-owned invariant immutability (HARD RULE):** NEVER delete, weaken, comment out, or bypass any team-owned `invariant` or architectural `rule` in `.lion/invariants.json` or `.lion/model.json` to make a check pass. If a code change breaks an invariant, surface the `why` provenance trace and either fix the code or escalate to a human decision.
2. **No self-referencing anchors:** Every `anchor` path must point to real source/config/IaC code outside `.lion/`. Anchors pointing inside `.lion/` or traversing symlinks are rejected.
3. **Exact verbatim excerpts & credential hygiene:** Keep every `snippet` byte-for-byte verbatim from the file, short (`<= 120` chars for PR readability), and free of hardcoded credentials, tokens, or `user:pass@host` URIs (reference `${ENV_VAR}` placeholders or non-secret wiring lines instead).
4. **Separated evidence:** Never interleave `anchor` or `known_anchor` facts directly inside `.lion/model.json` after formatting — run `lion fmt --separate-evidence .lion/model.json` so `.lion/evidence.json` stays isolated.

---

## Workflow 1: Greenfield Extract (First Architecture Map)

1. Read `.lion/conventions.md` if it already exists. If not, draft a concise `.lion/conventions.md` capturing repository boundaries, group granularity, and external-system rules.
2. Inspect workspace manifests, entrypoints, routers/handlers, stores/queues, and cross-module imports.
3. Author `.lion/model.json` using the relations in [references/schema.md](references/schema.md) (starting from [assets/arch-rules.json](assets/arch-rules.json) for transitive reachability, cycle, and `via` rules).
4. Record a verbatim `(anchor subject path snippet)` in `.lion/evidence.json` for every modeled component and edge (or `(known_anchor subject reason)` when a dependency is known operationally rather than from repo source).
5. Canonicalize and verify:
   ```bash
   lion fmt --separate-evidence .lion/model.json
   lion fmt .lion/evidence.json
   lion anchor check --root . --model .lion/model.json --evidence .lion/evidence.json --reflexion
   ```

---

## Workflow 2: Surgical Update (`git diff --name-status -M`)

Do **not** re-scan the entire repository on routine commits:

1. Compute the changed file set with rename detection:
   ```bash
   git diff --name-status -M <base>..HEAD
   ```
2. Check `.lion/evidence.json` for anchors whose `path` appears in the changed/renamed/deleted list, and inspect newly added modules/imports in those files.
3. Update only the affected entities, edges, and anchors in `.lion/model.json` and `.lion/evidence.json`.
4. Format and re-verify:
   ```bash
   lion fmt .lion/model.json .lion/evidence.json
   lion anchor check --root . --model .lion/model.json --evidence .lion/evidence.json --reflexion
   ```

---

## Workflow 3: Counterfactual Proposals (`planned` + `assuming`)

Before writing code for an architectural RFC or migration:

1. Express candidate additions/removals using `"planned"` presence facts or a small proposal file evaluated inside Lion's counterfactual `assuming` block (without mutating baseline `.lion/model.json`).
2. Preview base and derived rule/invariant consequences in memory:
   ```bash
   lion diff .lion/model.json --apply proposal.json --derived --format markdown --link
   ```
3. Inspect any newly derived cycles, forbidden-layer edges, or invariant violations via `why` before implementing.

---

## Workflow 4: Zero-Footprint Scoped PR Review (`git archive` in `<tmp>`)

When reviewing a PR or branch without mutating the current working tree:

1. Export the target revision cleanly into a temporary directory via `git archive`:
   ```bash
   TMPDIR=$(mktemp -d)
   git archive HEAD | tar -x -C "$TMPDIR"
   ```
2. Run anchor verification and PR diff reporting against the base ref (adoption PRs where `.lion/model.json` did not exist on `<base>` automatically compare against an empty baseline):
   ```bash
   lion anchor check --root "$TMPDIR" --model "$TMPDIR/.lion/model.json" --evidence "$TMPDIR/.lion/evidence.json" --reflexion
   lion diff .lion/model.json --git-base origin/main --derived --format markdown \
     --evidence-after .lion/evidence.json --link
   ```
3. If the `--link` fragment exceeds the 16 KiB URL budget, emit a 100% offline standalone HTML artifact with `lion artifact --out architecture-diff.html` instead.
4. Remove `$TMPDIR` when finished.

---

## Workflow 5: Repo-Owned `conventions.md` & Judgment-Call Promotion Loop

Architecture modeling involves recurring team judgment calls (e.g., whether a shared library is a standalone node or folded into services, which queues count as domain boundaries, how external SaaS dependencies are named).

Whenever a reviewer corrects a modeling choice in a PR:

1. Fix `.lion/model.json` and `.lion/evidence.json`.
2. **Promote the judgment call** into `.lion/conventions.md` as a short, concrete rule so future updates make the same call automatically.
3. If the judgment call is a structural constraint (e.g., *"UI packages must never import database drivers directly"*), codify it as a declarative Lion `invariant` in `.lion/invariants.json` so CI enforces it deterministically.
