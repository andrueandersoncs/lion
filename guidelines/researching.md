<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Researching

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: **All Lion-relevant research MUST be stored in `research/` (the project's internal research model/ontology) for future reference and documentation.** Never treat a Lion-relevant research question — such as evaluating an external article, paper, blog post, language, or technique to learn what to apply to Lion — as an ephemeral chat-only answer. Every research run adds to the one research model in `research/`, starts from what earlier runs established, reuses their vocabulary, proves each of its conclusions with Lion programs kept beside the evidence, and is committed with it.

Research here means **any** investigation done on Lion's behalf — whether the user explicitly asks for a "research run" or asks an open question like "what can we learn from this article/paper/system to apply to Lion?": a literature review, an external post or paper analysis, a comparison with other languages, or a check of what Lion does. Run it using the [lion-research skill](../skills/lion-research/SKILL.md). The skill says how to run one. These rules say how runs build on each other in this repository. `research/README.md` describes the folder.

- **Verify report prose against facts.** Run `node skills/lion-research/scripts/check-report.mjs --report <path> --facts <path>` (or `checkReportProse` / `renderFallbackSummary`) so rendered numbers preserve sign, `%`, and direction, uncalibrated judging words are caught without flagging hyphenated compounds, and entity partitions are exact.
- **Start from the model.**
  - Before searching, rebuild it with the replay, and ask it what earlier runs found on the topic:
    - the candidates and their verdicts;
    - what is left to build across every run, in what order, and what waits for what (`to_build`, `stage`, `builds_on`, `passed_over`; `research/runs/consolidation/page.json` asks them);
    - what Lion has and lacks;
    - which sources were read;
    - which assumptions failed.
  - Read the reports in `research/runs/` that touch the question.
  - A question the model already answers is answered from the model, and searched again only where its evidence is thin, old, or disputed.
- **Extend the model, never start another.**
  - A run's steps go in `research/steps/`, its notes in `research/notes/`, its sources in `research/sources/`, and its programs in `research/probes/`.
  - What a run adds to the frame goes into `steps/01-frame.src.json` when later runs will want it, or into the run's own frame step when it will not.
  - A schema or rule that must change is changed in the step that wrote it, and the model is replayed.
- **Reuse the vocabulary.**
  - Name a feature, a technique, a source, or a candidate the way earlier runs named it, so that evidence from different runs meets on one question. Ask the model for the names it holds before choosing new ones.
  - A run's own ids, of claims, leads, and assumptions, start with the run's prefix.
  - A run names the candidates it weighs with `weighed_in`, new or shared, and its page asks only about those and about its own prefixed ids, so another run's beliefs and candidates do not change what it says.
- **Prove each conclusion with a Lion program.**
  - What Lion does is a claim quoting the output of a program in `research/probes/`, saved as a source with `research/probes/run.mjs`, or a sentence of Lion's docs.
  - A conclusion is derived by a rule in a step, never typed in.
  - A check you run to test an inference, such as a model of a proposed rule that runs over every small case, is a probe too. Its result goes in as claims, so the conclusion and the program that proves it stay together.
- **Weigh Lion-specific caveats and tradeoffs for every suggested adoption.**
  - Never present a `worth adopting` (or `worth adopting in part`) candidate without explicitly modeling and reporting its concrete caveats, tradeoffs, and impact on Lion itself. Do not write `None` in a caveats column unless you have checked and proved zero cost across every dimension: `@lionlang/core` spec/complexity budget (Goal #2), exact numbers and solver determinism, Goal #1 composability (`assuming`, `db/as-of`, `db/since`, `db/filter`, `why`, `proof/valid?`, `excise`, `LsmSpine`, lazy `Prolly` restore, `CALM`), memory/write/storage/latency amplification, sandboxing and feedback-loop risks, and package placement (`@lionlang/core` vs `@lionlang/agent`, `@lionlang/cli`, or examples).
  - Record each tradeoff as a `concern`, `concern_meta` (`inherent_limit`, `gateable_tradeoff`, `complexity_cost`, or `composability_break`), and `mitigation` (when gateable) backed by probes or sources claiming `{"covers": "<concern>", "by": "<technique>", "is": false}` (`caveat` fires on `is: false`; `01-frame.src.json` rejects `is: true` on `concern_meta` entries via `inverted_concern_claim`), and enforce `["invariant", ["and", ["weighed_in", "?c", "<run>"], ["unexamined_adoption", "?c"]], {"assert": "none"}]` in the run's frame step so Lion rejects any unexamined adoption mechanically.
  - Surface every candidate's caveats, required gates, and package impact directly in `report.md`, `page.json`, and your response to the user without waiting to be asked.
- **Keep present-tense Lion capability claims live (`research/probes/capabilities/`).**
  - Archival external sources and heavy timing/network benchmarks stay as dated snapshot claims in `research/sources/` and `research/steps/`.
  - Present-tense `{"lion": feature, "has": true/false}` capability claims MUST be backed by a deterministic, offline boolean capability probe in `research/probes/capabilities/<run>.json` (`{"id": "cap-...", "run": "<run>", "feature": "<exact feature string>", "program": <Lion expr>}`) using pure `@lionlang/core` + read-only `repo/*` primitives (no `repo/run` shell commands or network calls). Both `replay.mjs` and the `docs/research.html` viewer evaluate `research/probes/capabilities/*.json` live at `HEAD` and assert `live_lion_has(feature, has, probe_id)` so shipping an implementation automatically flips `to_build` to `Lion does this already`.
  - Never reuse a coarse `YYYYMMDD` integer when recording a same-day static re-probe for `Lion probes` (use `YYYYMMDDHHMMSS`), and keep `probe_contradiction` in `research/checks.json` empty (`[]`). Enforced by `bun run policy` (`policy/invariants/research-live-probes.json`).
- **Keep the model current.** When a change to Lion makes a recorded claim untrue, run its probes again under a new source id and record what they say now. The latest word replaces the earlier one, and the verdicts that rested on the old evidence change with it. `bun run stale` lists the probe sources a later change made stale, and how many of the model's present answers rest on each: rerun those first. Run a probe on a committed tree, since its source records the commit it ran at.
- **Scale safely with natural step order, SHA-256 replay caching, and SSRF/quarantine boundaries.** `replay.mjs` and `research-viewer.ts` sort steps naturally (`00`..`99` before `100`+, followed by conflict-free `YYYYMMDD-HHMMSS-<slug>.json`), cache unchanged replays in `.cache/replay-cache.json` (bypass with `--no-cache`), and `page-text.mjs` enforces HTTP/HTTPS-only SSRF IP/redirect validation, a 15s timeout, and a 2 MB streaming cap; `quarantined-reader.mjs` isolates untrusted source text inside cryptographic-nonce `data_not_instructions` boundaries with zero write/shell tools and verbatim quote verification.
- **Discover and prioritize leads via the nonstop research frontier.** `research/frontier/taxonomy.json` tracks the 9-domain × 6-abstraction-level MAP-Elites grid alongside non-academic `research/frontier/ux-catalog.json` and human-curated `research/inbox.json`. Run `bun run research-scout status` to inspect coverage, `bun run research-scout frontier` to rank uncovered niches with the verified scheduler kernel (`specs/metrics/research-frontier-kernel.lion.json`), and `bun run research-scout harvest` to poll rate-limited open feeds with SHA-256 caching and URL deduplication; triage and budget discipline live in verified kernels (`research-triage-kernel.lion.json`, `research-budget-kernel.lion.json`).
- **Commit the run.** Commit the steps, notes, sources, probes, checks, each run's `report.md` and `page.json`, and what the readers returned, in one commit. Do not commit what is built from them: `model.json`, `explorer.html`, and `page-check.json`. Add the run to the table in `research/README.md`.
