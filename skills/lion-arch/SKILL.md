---
name: lion-arch
description: Extract, surgically update, review, and verify living software architecture models as canonical 5-in-1 Lion JSON (separated model.json + evidence.json) with verbatim code-snippet anchors, Datalog layer/cycle rules, counterfactual proposals, and Markdown PR diffs.
---

# Living Architecture Modeling with Lion (`lion-arch`)

Use this skill to maintain a version-controlled, machine-checked architecture model of a codebase in `.lion/` (`.lion/model.json`, `.lion/evidence.json`, optional `.lion/invariants.json`, and `.lion/conventions.md`) using the canonical `@lionlang/core` v0.29.0 5-in-1 JSON S-expression syntax (`["rel", ...]`, `["fact", rel, ...]`, `["rule", id, head, ...body]`, `["query", ...]`, `["why", ...]`, `["assuming", [...], body]`).

Unlike static diagrams that drift from reality, a `lion-arch` model pairs:

1. **Separated canonical facts (`.lion/model.json`)** — pure semantic architecture (`["rel", ...]` declarations, individual `["fact", rel, ...]` assertions for `node`, `group`, `member`, `edge`, and `forbidden_edge`, and named `["rule", id, head, ...body]` Datalog rules). Remember: bare strings in expression position are symbols, so literal strings use `["quote", "..."]`.
2. **Separated verbatim anchors (`.lion/evidence.json`)** — byte-for-byte code excerpts (`["fact", "anchor", ...]`) and explicitly justified external knowledge (`["fact", "known_anchor", ...]`) kept out of `model.json` so line-number or snippet churn never pollutes semantic diffs.
3. **Executable verification (`lion check`, `lion inspect`, `lion fmt`, `why`, `prove`)** — static lint checking with JSON Pointers, deterministic formatting with `--separate-evidence`, and 3-valued WFS Datalog violation checking (`layer_violation`, `in_cycle`, `reaches`, `via_hop`) with `why` explanations and `prove` WFS certificates.
4. **Semantic PR diffs (`lion diff --format markdown --git-base <ref> --derived`)** — Markdown PR summaries separating base and derived architectural rule impact from anchor churn.

See [references/schema.md](references/schema.md) for the exact canonical 5-in-1 relation schema and [assets/arch-rules.json](assets/arch-rules.json) for the reusable Datalog rule kernel.

---

## Non-Negotiable Safety & Governance Rules

1. **Team-owned architectural rule immutability (HARD RULE):** NEVER delete, weaken, comment out, or bypass any team-owned `forbidden_edge` fact or architectural `["rule", id, ...]` in `.lion/invariants.json` or `.lion/model.json` to make a check pass. If a code change introduces a `layer_violation` or `in_cycle`, surface the `["why", ...]` provenance trace and either fix the code or escalate to a human decision.
2. **No self-referencing anchors:** Every `anchor` path must point to real source/config/IaC code outside `.lion/`. Anchors pointing inside `.lion/` or traversing symlinks are rejected.
3. **Exact verbatim excerpts & credential hygiene:** Keep every `snippet` byte-for-byte verbatim from the file, short (`<= 120` chars for PR readability), and free of hardcoded credentials, tokens, or `user:pass@host` URIs (reference `${ENV_VAR}` placeholders or non-secret wiring lines instead).
4. **Separated evidence:** Never leave `anchor` or `known_anchor` facts interleaved inside `.lion/model.json` after formatting — run `lion fmt --separate-evidence .lion/model.json` so `.lion/evidence.json` stays isolated.

---

## Workflow 1: Greenfield Extract (First Architecture Map)

1. Read `.lion/conventions.md` if it already exists. If not, draft a concise `.lion/conventions.md` capturing repository boundaries, group granularity, and external-system rules.
2. Inspect workspace manifests, entrypoints, routers/handlers, stores/queues, and cross-module imports.
3. Author `.lion/model.json` starting from [assets/arch-rules.json](assets/arch-rules.json) and the canonical 5-in-1 relations in [references/schema.md](references/schema.md):
   ```json
   [
     "begin",
     ["fact", "node", ["quote", "web"], ["quote", "Web UI"], ["quote", "ui"], ["quote", "observed"]],
     ["fact", "node", ["quote", "api"], ["quote", "API Server"], ["quote", "service"], ["quote", "observed"]],
     ["fact", "edge", ["quote", "web"], ["quote", "api"], ["quote", "call"], ["quote", "observed"], ["quote", ""]]
   ]
   ```
4. Record a verbatim `["fact", "anchor", ["quote", subject], ["quote", path], ["quote", snippet]]` in `.lion/evidence.json` for every modeled component and edge (or `["fact", "known_anchor", ["quote", subject], ["quote", reason]]` when a dependency is known operationally rather than from repo source).
5. Canonicalize and verify:
   ```bash
   lion fmt --separate-evidence .lion/model.json
   lion fmt .lion/evidence.json
   lion check .lion/model.json
   lion check .lion/evidence.json
   lion --read-only --database .lion/model.json -e '["query", ["layer_violation", "?s", "?t", "?reason"]]'
   lion --read-only --database .lion/model.json -e '["query", ["in_cycle", "?n"]]'
   ```

---

## Workflow 2: Surgical Update (`git diff --name-status -M`)

Do **not** re-scan the entire repository on routine commits:

1. Compute the changed file set with rename detection:
   ```bash
   git diff --name-status -M <base>..HEAD
   ```
2. Check `.lion/evidence.json` for `anchor` facts whose `path` appears in the changed/renamed/deleted list, and inspect newly added modules/imports in those files.
3. Update only the affected `node`, `group`, `member`, `edge`, and `anchor` facts in `.lion/model.json` and `.lion/evidence.json`.
4. Format and re-verify:
   ```bash
   lion fmt .lion/model.json .lion/evidence.json
   lion check .lion/model.json
   lion check .lion/evidence.json
   lion inspect .lion/model.json --derived
   ```

---

## Workflow 3: Counterfactual Proposals (`planned` + `assuming`)

Before writing code for an architectural RFC or migration:

1. Express candidate additions using `"planned"` presence facts or evaluate them inside Lion's non-mutating counterfactual `assuming` form:
   ```json
   [
     "assuming",
     [["edge", ["quote", "ui"], ["quote", "db"], ["quote", "read"], ["quote", "planned"], ["quote", ""]]],
     ["query", ["layer_violation", "?s", "?t", "?reason"]]
   ]
   ```
2. Preview base and derived rule consequences in memory without mutating `.lion/model.json`:
   ```bash
   lion diff .lion/model.json --apply proposal.json --derived --format markdown
   ```
3. Inspect any newly derived cycles, forbidden-layer edges, or reachability impacts via `["why", ["layer_violation", ["quote", "ui"], ["quote", "db"], ["quote", "UI must not access DB directly"]]]` before implementing.

---

## Workflow 4: Zero-Footprint Scoped PR Review (`git archive` in `<tmp>`)

When reviewing a PR or branch without mutating the current working tree:

1. Export the target revision cleanly into a temporary directory via `git archive`:
   ```bash
   TMPDIR=$(mktemp -d)
   git archive HEAD | tar -x -C "$TMPDIR"
   ```
2. Run static validation, derived violation queries, and PR diff reporting against the base ref:
   ```bash
   lion check "$TMPDIR/.lion/model.json"
   lion check "$TMPDIR/.lion/evidence.json"
   lion --read-only --database "$TMPDIR/.lion/model.json" -e '{"violations": ["query", ["layer_violation", "?s", "?t", "?reason"]], "cycles": ["query", ["in_cycle", "?n"]]}'
   lion diff .lion/model.json --git-base origin/main --derived --format markdown
   ```
3. Remove `$TMPDIR` when finished.

---

## Workflow 5: Repo-Owned `conventions.md` & Judgment-Call Promotion Loop

Architecture modeling involves recurring team judgment calls (e.g., whether a shared library is a standalone node or folded into services, which queues count as domain boundaries, how external SaaS dependencies are named).

Whenever a reviewer corrects a modeling choice in a PR:

1. Fix `.lion/model.json` and `.lion/evidence.json`.
2. **Promote the judgment call** into `.lion/conventions.md` as a short, concrete rule so future updates make the same call automatically.
3. If the judgment call is a structural constraint (e.g., *"UI packages must never import database drivers directly"*), codify it as a `["fact", "forbidden_edge", ...]` fact or named `["rule", id, head, ...body]` check so CI enforces it deterministically.
