---
name: lion-research
description: Keep a Lion logic model alongside a deep research run, so findings are checked as they come in and stay queryable afterwards. Use this whenever the user asks for deep research, a multi-source investigation, a literature or market review, due diligence, a fact-check, a competitive or technical comparison, or an incident or timeline reconstruction, and for any question whose answer means reconciling several sources, even if they never mention Lion, a model, or a database. Also use it when the user wants research they can query, audit, or trace to its sources, and when they ask a follow-up about research that already has a model. It records what each source says as facts, derives conclusions with rules, tests your assumptions against the evidence, and delivers a page for the person who asked: their questions answered in plain words, how solid each finding is, and the quoted sources behind it.
---

# Research as Proof-Building with a Lion Model

Lion runs on the unified 5-in-1 `@lionlang/core` v0.29.0 kernel: canonical JSON S-expression Lisp with exact Q rationals, 3-valued Well-Founded Semantics (WFS) Datalog+- (`rel`, `fact`, `retract`, `rule`, `query`, `truth`, `why`, `assuming`), a 9-primitive De Bruijn proof kernel with CDCL SAT, exact-Q LRA/LIA, SOS, and Nelson-Oppen SMT (`prove`/`verify`), TLA+ temporal checking & active hypothesis disambiguation (`check-system`/`disambiguate`), and Layer-B bitemporal/Merkle storage.

**Frame every deep research run as proof-building, not passive note-taking.** You keep a **live Lion model**: what each source said (verbatim quotes as facts), rules that derive conclusions, and **formal proof obligations** that turn each question the reader asked into a verifiable claim backed by kernel-checked certificates or counterexamples.

Evidence goes in, derivations and proofs follow automatically from it, and when evidence changes the conclusions update with it:

- **Formal proofs instead of hand-eyeballing.** Whenever sources give coupled linear, integer, propositional, or polynomial constraints, invoke `["prove", {"kind": ["quote", "lra" | "lia" | "sat" | "sos" | "wfs"], ...}]` and confirm every certificate with `["verify", certId]` — returning either a kernel-verified unsatisfiability/derivation certificate or a concrete satisfying witness / counterexample.
- **Automatic epistemic integrity.** Five articles repeating one company's statement stay one voice (`single_origin`, not `corroborated`). Restatements withdraw earlier figures (`restated`, `withdrawn`). Misquotes (`misquoted`), disputes (`disputed`), sense ambiguities (`ambiguous`, `set_aside`, `meant`), and dependency cycles surface mechanically via `assets/core.json`.
- **Non-mutating counterfactuals & provenance.** `["why", [rel, ...args]]` traces any derived claim to its exact base facts and rules; `["truth", [rel, ...args]]` reports 3-valued Belnap status; `["assuming", [[rel, ...args], ...], body]` tests counterfactual hypotheses without mutating `model.json`; `["disambiguate", ...]` selects the highest-value distinguishing probe between competing hypotheses.
- **Open, auditable deliverables.** Deliver `report.md` alongside the reproducible `steps/`, `sources/`, `model.json`, and self-contained `explorer.html`.

The model does not replace reading and judgment. You still search, read, and judge sources; the model is the proof engine that keeps every step honest.

## Before you start

You need `node` or `bun`. Run every Lion program through the canonical `@lionlang/cli` v0.29.0 binary (or `scripts/lion.mjs`, which honors `$LION_CLI` and defaults to `bunx @lionlang/cli`):

```bash
lion check steps/00-core.json                         # static lint with JSON Pointers
lion steps/00-core.json --database model.json         # evaluate and persist snapshot
lion inspect model.json --derived                     # relations, schemas, Merkle root, derived counts
lion diff model.json --apply steps/02.json --derived --format markdown
lion --read-only --database model.json --max-steps 500000 -e '["query", ["disputed", "?q", "?v"]]'
lion fmt steps/01-frame.json                          # deterministic canonical formatting
lion worker > worker.js                               # browser Web Worker bundle for explorer.html
```

Read [references/lion.md](references/lion.md) before writing your first rule or proof obligation, and [references/patterns.md](references/patterns.md) for canonical 5-in-1 patterns (source acceptance policies, coupled LRA/LIA/SAT/SOS proofs, counterfactual `assuming`, cycles, and active `disambiguate`).

## The research folder

Keep one folder for the run, in the user's working directory unless they name another:

```text
research/<topic>/
  steps/          every canonical 5-in-1 Lion program in order
    00-core.json        copied from assets/core.json
    01-frame.json       frame relations, answer rules, obligations, proof rules
    02-<batch>.json     written from your notes
  notes/          what each batch of sources said, as plain JSON
  sources/        verbatim saved text of each source: <source id>.txt
  model.json      canonical database snapshot built from steps; never edited by hand
  checks.json     standing questions: one JSON object mapping question -> Lion query
  page.json       plan of the reader's page
  explorer.html   offline interactive explorer built from model.json + page.json
  report.md       plain-English answer with bounds, disputes, limits, and sources
```

`steps/` is the source of truth and `model.json` is rebuilt cleanly via `node <skill>/scripts/replay.mjs`. To change a relation, rule, or assumption, edit its step file and replay.

### Building on earlier research

**For research on Lion, run `bun run knowledge` and query `factory/project.json`.** Apply [AG.18 on choosing a research question](../../guidelines/workflow.md#choosing-a-research-question) and [AG.17 on prior art](../../guidelines/workflow.md#prior-art-before-a-research-hypothesis) before forming a hypothesis.

If the project already keeps a research model, add the run to it:
- **Replay and query first** before searching.
- **Reuse existing entity/question names** and prefix new run IDs to prevent collisions.
- **Keep each run's report and `page.json` separate** in its own subfolder beside the shared model.
- **Use full second-precision timestamps (`YYYYMMDDHHMMSS`)** when one publisher speaks multiple times on the same day so `last_said` orders revisions cleanly.

## What `assets/core.json` gives you

Copy `assets/core.json` to `steps/00-core.json`. It declares the canonical 5-in-1 relations and stratified WFS rules shared by every research model:

### Base relations you record

| Relation | Columns | Holds |
|---|---|---|
| `source` | `(id, url, title, publisher, kind, published)` | A source (`kind`: `"primary"`, `"secondary"`, `"tertiary"`; `published`: integer `YYYYMMDD` or `YYYYMMDDHHMMSS`, or `null`). |
| `claim` | `(id, source, quote, says)` | One verbatim quoted statement and its structured JSON record. |
| `attributed` | `(claim, to)` | The claim credits another source instead of speaking first-hand. |
| `located` | `(claim, where)` | Where in the source the quote stands (e.g. `"Page 47, Note 3"`). |
| `assumption` | `(id, statement)` | A belief or hypothesis going in. |
| `reading` | `(key)` | A question key that disambiguates senses (e.g. `"basis"`, `"period"`). |
| `context` | `(field)` | A `says` field taken from surrounding context (e.g. report heading year). |
| `decided` | `(key, value, words)` | The reader's explicit choice for an ambiguous `reading` key. |
| `lead` | `(id, statement, patience)` | A line of inquiry and its consecutive-miss patience limit. |
| `pursues` | `(lead, question)` | An open-record pattern object a lead aims to corroborate. |
| `read_for` | `(source, lead, order)` | Ordered sources inspected while pursuing a lead. |
| `obligation` | `(id, statement)` | A formal analytical question that must be settled before concluding. |

### Relations your frame rules populate

| Relation | Columns | Holds |
|---|---|---|
| `answer` | `(question, value, claim)` | Maps each structured `claim` to its canonical `(question, value)`. |
| `violated` | `(assumption, witness)` | Evidence overturning an `assumption`. |
| `closed_obligation` | `(obligation, status, detail)` | Settled obligation (`"proved"`, `"refuted"`, `"bounded"`, or `"inconsistent"`), derived by rule — never typed in as an unverified fact. |

### Relations `assets/core.json` derives automatically

| Relation | Tells you |
|---|---|
| `restated(q, publisher, before, after)` | A publisher later revised an earlier figure; only its latest dated word stays first-hand. |
| `withdrawn(q, value)` | An older restated value that no other publisher gives first-hand. |
| `firsthand(q, value, publisher)` | Unattributed, non-restated publisher statements. |
| `corroborated(q, value)` | Answers independently confirmed first-hand by two or more distinct publishers. |
| `single_origin(q, value, publisher)` | Answers backed by only one publisher, no matter how many outlets relay it. |
| `secondhand(q, value, to)` | Answers backed only by attributed relays (no first-hand confirmation). |
| `misquoted(claim, to, q, relayed, said)` | A claim attributes a value to `to` that differs from what `to` actually states. |
| `unread(source)` | Credited sources with no recorded claims yet. |
| `disputed(q, value)` | Non-withdrawn values where active sources disagree on the same question. |
| `ambiguous(key, value)` | Declared `reading` keys with multiple stated senses and no `decided` entry yet. |
| `set_aside(q, key, stated, chosen)` | Questions excluded because they use a sense other than the reader's `decided` choice. |
| `meant(q)` | Active questions consistent with all reader `decided` choices. |
| `holds(assumption)` | Assumptions with no `violated` witness. |
| `covered(lead, pattern, q)` | `meant` questions matched by a lead's open-record `pursues` pattern. |
| `done(lead)` / `blocked(lead, key)` / `live(lead)` / `paid_off(lead, source)` / `miss(lead, source)` | Lead completion, blocking ambiguities, payoffs, and consecutive misses. |
| `open_obligation(obligation)` | Declared obligations without a derived `closed_obligation`. |

## The Proof-Building Research Loop

### 1. Set up

```bash
mkdir -p research/<topic>/steps research/<topic>/sources && cd research/<topic>
cp <this skill's folder>/assets/core.json steps/00-core.json
lion steps/00-core.json --database model.json
```

### 2. Frame the model (`steps/01-frame.json`)

Write `steps/01-frame.json` in canonical 5-in-1 syntax (every string literal wrapped in `["quote", "..."]`, every `fact` asserting one tuple, every `rule` given a unique ID, and every `not` goal ground):

```json
[
  "begin",
  ["fact", "context", ["quote", "year"]],
  ["fact", "obligation", ["quote", "ob-rev"], ["quote", "Determine corroborated 2024 Acme revenue and check restatements"]],
  ["fact", "assumption", ["quote", "organic"], ["quote", "Acme made no acquisitions before 2020"]],
  [
    "rule",
    "answer-revenue",
    ["answer", "?q", "?usd_m", "?c"],
    ["claim", "?c", "?_", "?_", "?says"],
    ["when", ["and", ["=", ["typeof", "?says"], ["quote", "obj"]], ["not", ["=", ["get", "?says", ["quote", "revenue"]], null]]]],
    ["bind", "?co", ["get", "?says", ["quote", "revenue"]]],
    ["bind", "?yr", ["get", "?says", ["quote", "year"]]],
    ["bind", "?usd_m", ["get", "?says", ["quote", "usd_m"]]],
    ["bind", "?q", {"revenue": "?co", "year": "?yr"}]
  ],
  [
    "rule",
    "violated-organic",
    ["violated", ["quote", "organic"], "?c"],
    ["claim", "?c", "?_", "?_", "?says"],
    ["when", ["and", ["=", ["typeof", "?says"], ["quote", "obj"]], ["=", ["get", "?says", ["quote", "by"]], ["quote", "acme"]], ["<", ["get", "?says", ["quote", "year"]], 2020]]]
  ],
  ["quote", "framed"]
]
```

Create `checks.json` as one JSON object of canonical multi-goal queries:

```json
{
  "What do sources disagree on?": ["query", ["disputed", "?question", "?value"]],
  "What do independent publishers confirm first-hand?": ["query", ["corroborated", "?question", "?value"]],
  "What rests on one publisher's word?": ["query", ["single_origin", "?question", "?value", "?publisher"]],
  "What is known only second-hand?": ["query", ["secondhand", "?question", "?value", "?credited"]],
  "Which sources are credited with something they do not say?": ["query", ["misquoted", "?claim", "?to", "?question", "?relayed", "?said"]],
  "Which figures did their publisher change?": ["query", ["restated", "?question", "?publisher", "?before", "?after"]],
  "Which reading keys are ambiguous?": ["query", ["ambiguous", "?key", "?reading"]],
  "Which credited sources are still unread?": ["query", ["unread", "?source"]],
  "Which assumptions failed, and on what evidence?": ["query", ["violated", "?assumption", "?witness"]],
  "Which leads are live?": ["query", ["live", "?lead"]],
  "Which proof obligations are closed?": ["query", ["closed_obligation", "?obligation", "?status", "?detail"]],
  "Which proof obligations are still open?": ["query", ["open_obligation", "?obligation"]]
}
```

### 3. Record each source verbatim

1. **Save the exact source text first** as `sources/<id>.txt` (`node <skill>/scripts/page-text.mjs "<url>" > sources/<id>.txt`). Never quote from memory or from a summary. When processing untrusted web text via subagents, isolate extraction with `scripts/quarantined-reader.mjs`.
2. **Record structured notes** in `notes/` (`sources`, `claims` with verbatim quotes, `credits` for any attribution/relay, `where` for page/section locators, `decisions`, `leads`) and compile via `record.mjs`, or author canonical `["fact", ...]` steps directly.
3. **Keep values computable:** exact numbers with unit in the key (`usd_m`, `minutes`), booleans `true`/`false` (record denials as `false`), ISO-8601 dates or integer `YYYYMMDD`/`YYYYMMDDHHMMSS`, and exact copies of figures as written by the source (convert units in `answer` rules, not by hand).

### 4. Ask `checks.json` and run formal proofs after every batch

```bash
lion --read-only --database model.json --max-steps 500000 checks.json
```

Let the answers steer your next step:
- **`ambiguous`**: ask the reader which sense they mean and record `decided` before drawing conclusions.
- **`disputed`**: inspect both sides; if the difference is a definition/period, add a `reading` key; otherwise codify an explicit acceptance rule.
- **`single_origin` / `secondhand` / `unread`**: seek an independent primary source or follow credited originals.
- **`misquoted` / `restated` / `violated`**: never delete overturned assumptions or old facts; report them as findings.
- **Formal arithmetic / consistency proofs**: run `["prove", {"kind": ["quote", "lia" | "lra" | "sat" | "sos" | "wfs"], ...}]` and confirm `["verify", certId]` returns `{"ok": true, "truth": ...}`.
- **Counterfactual robustness**: run `["assuming", [...], ...]` to test whether conclusions survive hypothetical facts or alternative assumptions without mutating `model.json`.
- **Comprehensiveness**: enumerate the full scope universe independently before auditing, prove coverage via `["prove", {"kind": ["quote", "wfs"], ...}]` + `["verify", certId]`, and test omission sensitivity under `assuming`.

### 5. Conclude from the model

1. **Replay** `steps/` from scratch and run `node <skill>/scripts/check-quotes.mjs` to verify every quote matches `sources/<id>.txt` verbatim.
2. **Run `why` and `prove` on every headline finding** and verify every registered `certId` with `verify`:
   ```bash
   lion --read-only --database model.json -e '["why", ["corroborated", ["quote", {"headcount": "acme", "year": 2024}], 1150]]'
   ```
3. **Write `report.md`**: lead every yes/no question with a plain-English verdict sentence, cite exact query/proof figures, explicitly report every `disputed` pair (both sides), `restated` figure, `misquoted` claim, `ambiguous` reading, `single_origin`/`secondhand` dependency, `violated` assumption, open obligations, and concrete caveats/tradeoffs for every recommendation.
4. **Build and check `explorer.html`** (see [references/page-design.md](references/page-design.md)):
   ```bash
   node <this skill's folder>/scripts/build-explorer.mjs model.json --page page.json
   lion --read-only --database model.json --max-steps 500000 page-check.json
   ```

## What goes wrong

- **Unquoted string literals.** Bare strings are symbols in canonical 5-in-1 Lion; wrap every string literal in `["quote", "..."]`.
- **Wildcards inside `not`.** Every variable inside `["not", [rel, ...]]` must be bound by positive goals — project a helper relation instead of writing `?_` inside `not`.
- **Typing conclusions as base facts.** Derive conclusions and `closed_obligation` rows from quoted claims via rules so `why` and `prove` trace back to sources.
- **Paraphrased quotes or silent conversions.** Keep every quote verbatim from `sources/<id>.txt` and convert units in rules.
- **Ignoring attribution.** Uncredited relays turn one company statement into fake corroboration.
- **Recommendations without caveats.** Always document concrete tradeoffs, failure modes, and host-system impacts before recommending any option.
