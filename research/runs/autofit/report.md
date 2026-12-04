# PriorLabs/autofit Evaluated in the Context of Lion

## Verdict

**Yes — Lion can borrow six high-leverage, strictly outer-package mechanisms from [`PriorLabs/autofit`](https://github.com/PriorLabs/autofit) (v0.1.1 @ commit `3273d235`), while leaving `@lionlang/core` completely untouched and rejecting Autofit's `cloudpickle` serialization, ambient-environment `dontAsk` agent execution, and TabPFN-in-core coupling.**

Across 10 architectural options weighed against 9 verbatim external primary sources (5 `PriorLabs/autofit` source archives plus 4 independent corroborating primary specifications: the Model Context Protocol Tools Specification 2025-06-18, Microsoft Research's *Spotlighting* `arXiv:2403.14720`, the scikit-learn Data Leakage User Guide, and Python 3's `pickle` security docs), a live host audit (`research/probes/autofit/run.mjs` at commit `6dae9b2f`, `@lionlang/core` `0.25.0`), and a kernel-checked Lion formal proof suite (`research/probes/plaf-formal-proofs.json`):

- **Lion already outperforms Autofit on two safety foundations (`isolated-judge-and-scrubbed-exec` -> `Lion does this already`):** Lion's `improvement/` loop already isolates its judge under a frozen published CLI (`@lionlang/cli@0.14.0`), and `@lionlang/agent`'s opt-in `shell-exec` already closes stdin (`stdio: ["ignore", "pipe", "pipe"]`), strips `*KEY*/*SECRET*/*TOKEN*` env vars (`filterShellEnv`), clamps `timeout_s`, and kills the process group on timeout — whereas Autofit forwards full parent `os.environ` in `dontAsk` mode.
- **Live host probes exposed two immediate MCP defects in `@lionlang/cli` (`packages/cli/src/mcp.ts`) that Autofit solved cleanly:**
  1. **Silent wrong-branch mutation on argument typo:** `0` of `12` Lion MCP tools declare `additionalProperties: false` or reject unknown argument keys. Calling `lion_commit` with `{"branch_name": "staging", ...}` (instead of `"branch"`) silently succeeded (`isError: false`) and leaked `1` row onto `main` while leaving `"staging"` empty — the exact bug class Autofit's `_forbid_unknown_arguments` eliminates (`session` vs `session_id`).
  2. **42.22% pretty-print JSON whitespace waste (+73.08% overhead over compact JSON):** `packages/cli/src/mcp.ts` serializes every tool result with `JSON.stringify(encoded, null, 2)`. On `lion_inspect` of `AGENT_HARNESS_PROGRAM`, that inflates the payload from `21,871` compact bytes to `37,855` pretty-printed bytes (`15,984` wasted bytes per call). Lion's `proof/bounds` (`proof/valid? = true`) proves `20`–`100` inspect-scale calls waste **`[319,680, 1,598,400]` bytes** of pure whitespace.
- **Six Stage-1 adoptions are ranked `worth adopting` with zero `@lionlang/core` bloat and `0` unexamined adoptions (`unexamined_adoption = 0`):**
  1. **Global Rank 1 (`@lionlang/agent`):** `declarative-hitl-gate-and-signed-steering` — declarative pause, `approve`/`edit`/`skip` approval gate, held-turn accounting, per-run cryptographic steering nonce, and event-driven wait (`watchQuery` instead of 500 ms file polling). All 4 formal proofs (pause safety, approval safety, nonce safety, and `ready <-> busy` stuttering refinement) pass with `proof/valid? = true`.
  2. **Tied Global Rank 2 (`@lionlang/cli`, `@lionlang/metrics`):** `strict-mcp-args-compact-wire-and-framing` — `additionalProperties: false` + runtime unknown-argument rejection, compact JSON serialization (`-42.22%` bytes on `lion_inspect`), and explicit `data_not_instructions` framing on stored-text responses.
  3. **Tied Global Rank 2 (`@lionlang/metrics`):** `content-addressed-eval-comparability-and-invariance` — content-addressed `cv_key`/`eval_key` locking dataset, evaluator SHA-256, and split config; preflight evaluator sanity (`perfect > constant`, finite, speed cap) + whole-vs-halves row-independence invariance check; and explicit `based_on` parent-lineage experiment diffs.
  4. **Tied Global Rank 11 (`skills/lion-research`, `@lionlang/metrics`, `@lionlang/agent`):** `fact-grounded-prose-verifier-and-fallback` — deterministic post-generation verifier checking every number, sign, `%`, and `better`/`worse` direction in LLM-written prose against Lion model facts, screening subjective judging adjectives, checking exact entity partitions, and falling back to deterministic Lion-rendered templates on retry exhaustion.
  5. **Tied Global Rank 11 (`@lionlang/metrics`, `@lionlang/agent`):** `scenario-spec-qa-and-deterministic-llm-doubles` — stable-ID plain-Markdown QA scenarios (`qa/report.py` pattern: automatic cross-run setup diffs and `not recorded` enforcement) paired with deterministic streaming fake-LLM doubles covering hooks, hangs, interrupts, and rate-limit pauses in CI.
  6. **Global Rank 23 (`@lionlang/agent`, `@lionlang/cli`):** `secret-redacted-diagnostic-bundle-export` — local-only `0600` diagnostic bundle exporter scrubbing secret-named env vars in raw and JSON-escaped forms, regex credential shapes, and user home paths.
- **Three Autofit mechanisms are mechanically deferred or rejected:**
  - `cloudpickle-code-carrying-artifacts` -> **`defer (breaks composability)`** (arbitrary code execution on load breaks Lion's JSON-program and safe-deserialization model; corroborated by Prior Labs and Python 3 `pickle` docs).
  - `ambient-env-unsandboxed-agent-loop` -> **`defer (breaks composability)`** (forwarding full parent `os.environ` in `dontAsk` mode disables Lion's sandbox and `unsafe_tool_request` policy invariants).
  - `external-tabpfn-api-in-core` -> **`conflicts with what Lion guarantees`** (networked TabPFN API + pandas/sklearn runtime inside `@lionlang/core` violates `evaluates entirely in memory`).

---

## Ranked Adoption Roadmap, Package Placement & Concrete Lion Caveats

Every recommended adoption below was checked against Lion's Goal #1 (deep integration & composability), Goal #2 (complexity budget: **0 `@lionlang/core` spec lines added**), exactness/determinism, storage/latency cost, and security boundaries.

| Global Rank | Stage | Candidate | Target Package(s) | Core Impact | Concrete Caveats & Required Gates |
|---|---|---|---|---|---|
| **1** | 1 | `declarative-hitl-gate-and-signed-steering` | `@lionlang/agent` (`harness.json`, `runtime.ts`) | **0 LOC** | **`gateable_tradeoff` (`plaf-c-nonce-context-leakage`, `always_on`):** If the steering nonce appears in tool args, logs, or `tool_output_spill`, untrusted text could replay it. **Gate:** generate per-session/turn nonce strictly at host boundary, never pass to tools/spills, scrub in exports. **`gateable_tradeoff` (`plaf-c-approval-gate-deadlock`, `opt_in_mode`):** Abandoned approval gate can stall background runs. **Gate:** owner heartbeat/TTL timeout, opt-in approval, and `proof/refines` (`proof/valid? = true`). |
| **2** | 1 | `strict-mcp-args-compact-wire-and-framing` | `@lionlang/cli` (`mcp.ts`), `@lionlang/metrics` (`mcp-repo.ts`) | **0 LOC** | **`gateable_tradeoff` (`plaf-c-mcp-strict-client-compat`, `always_on`):** Clients passing extra/unknown keys fail instead of silently falling back. **Gate:** return clear JSON-RPC errors listing unexpected and valid keys; test all Lion MCP suites against `additionalProperties: false`. **`inherent_limit` (`plaf-c-data-framing-advisory`, `always_on`):** Textual `data_not_instructions` framing is advisory to LLMs, not a hard security boundary — must stay paired with `@lionlang/agent` policy invariants. |
| **2** | 1 | `content-addressed-eval-comparability-and-invariance` | `@lionlang/metrics` (`loop.ts`, `evolution-search.ts`, `capability.ts`) | **0 LOC** | **`gateable_tradeoff` (`plaf-c-eval-key-format-churn`, `always_on`):** Benign formatting edits change raw file SHA-256 and split historical comparisons. **Gate:** hash canonicalized JSON ASTs or versioned metric specs and report explicit setup-diff reasons when keys diverge. **`gateable_tradeoff` (`plaf-c-invariance-probe-latency`, `opt_in_mode`):** Extra whole-vs-halves runs add preflight latency. **Gate:** cap sample size (`<= 2,000` rows, matching Autofit's `_ROWWISE_CHECK_ROWS`) and run only for custom evaluators or stateful batch transforms. |
| **11** | 1 | `fact-grounded-prose-verifier-and-fallback` | `skills/lion-research`, `@lionlang/metrics`, `@lionlang/agent` | **0 LOC** | **`gateable_tradeoff` (`plaf-c-prose-verifier-false-positives`, `always_on`):** Hyphenated domain phrases (`small-value`) or benign metadata numbers (dates/versions) trigger naive checks. **Gate:** tokenize hyphenated compounds as single words (Autofit `_WORD`), allowlist declared metadata, and fall back deterministically to Lion-rendered template prose. **`inherent_limit` (`plaf-c-prose-verifier-surface-only`, `always_on`):** Surface number matching catches invented numbers and sign flips, not subtle causal misattribution between two real numbers — keep paired with live `page.json` expressions and `why` provenance. |
| **11** | 1 | `scenario-spec-qa-and-deterministic-llm-doubles` | `@lionlang/metrics`, `@lionlang/agent`, `qa/` | **0 LOC** | **`gateable_tradeoff` (`plaf-c-live-qa-cost-and-flakiness`, `opt_in_mode`):** Live LLM QA costs money and is non-deterministic. **Gate:** keep live QA strictly opt-in outside CI with pre-run cost confirmation, running deterministic fake-LLM doubles on every CI commit. **`gateable_tradeoff` (`plaf-c-fake-double-protocol-drift`, `always_on`):** Fake doubles can drift from real provider wire events. **Gate:** validate fake event streams against recorded live provider fixtures in CI contract tests. |
| **23** | 1 | `secret-redacted-diagnostic-bundle-export` | `@lionlang/agent`, `@lionlang/cli` | **0 LOC** | **`inherent_limit` (`plaf-c-redaction-incomplete-pii`, `always_on`):** Env-name + regex scrubbing cannot catch arbitrary domain PII or bespoke secret formats inside message text or data rows. **Mitigation:** local-only `0600` files, never auto-uploaded, explicit user review warning before sharing, and pair with `JournaledDatabase.excise()` when scrubbing persisted DB state. |

### Already Covered, Deferred, and Rejected Options

| Candidate | Verdict | Reason & Lion Alternative |
|---|---|---|
| `isolated-judge-and-scrubbed-exec` | **Lion does this already** | `improvement/` already judges under frozen `@lionlang/cli@0.14.0`, and `@lionlang/agent` `shell-exec` already closes stdin (`stdio: ["ignore", "pipe", "pipe"]`), scrubs `*KEY*/*SECRET*/*TOKEN*` env vars (`filterShellEnv`), bounds `timeout_s`, and kills process groups. |
| `cloudpickle-code-carrying-artifacts` | **defer (breaks composability)** | Disables `every program is valid JSON` (`always_on`) and executes arbitrary Python on unpickling (`plaf-c-cloudpickle-rce-breaks-json-safety`, corroborated by Prior Labs & Python 3 docs). **Lion alternative:** pure JSON Lion programs + content-addressed `encodeWire` / `Prolly` snapshots under `safeStdlib` and `ExecutionLimits`. |
| `ambient-env-unsandboxed-agent-loop` | **defer (breaks composability)** | Forwarding full parent `os.environ` in `dontAsk` mode disables `@lionlang/agent`'s sandboxed `queryMemory` and `unsafe_tool_request` policy invariants (`always_on`). **Lion alternative:** opt-in env-scrubbed `ShellAdapter`, `safeStdlib` `lion-eval`, and declarative `policy_blocked_command` invariants. |
| `external-tabpfn-api-in-core` | **conflicts with what Lion guarantees** | Violates Lion's `evaluates entirely in memory` guarantee. **Lion alternative:** keep `@lionlang/core` 100% pure in-memory; integrate TabPFN or external ML models strictly in outer host adapters, MCP tools, or `@lionlang/typesafe-ai`. |

---

## Formal Proof Obligations (4 Closed, 0 Open)

All four formal proof obligations closed cleanly via Lion queries and kernel-checked proofs (`proof/valid? = true`):

1. **`plaf-ob-mcp-strictness-and-overhead` (`proved`):** Live MCP probe (`lion-host-plaf-2026-12-04`) proves `lion_commit` with unknown argument `branch_name` silently leaks `1` row onto `main` (`0` of `12` tools declare `additionalProperties: false`), and `JSON.stringify(encoded, null, 2)` inflates `lion_inspect` of `AGENT_HARNESS_PROGRAM` from `21,871` to `37,855` bytes (`15,984` wasted bytes/call; `42.22%` savings, `+73.08%` overhead). Exact integer `proof/bounds` (`proof/valid? = true`) proves `20`–`100` inspect-scale calls waste **`[319,680, 1,598,400]` bytes**.
2. **`plaf-ob-hitl-safety-and-refinement` (`proved`):** All `4` formal HITL proofs (`plaf-formal-proofs.json`, `proof/valid? = true`) pass: no execution while `paused = 1`, no execution while `approval_required = 1` and `approved = 0`, no authenticated `user_steer` when `nonce_match = 0`, and the extended 4-state HITL harness (`idle`, `inferring`, `tooling`, `waiting_approval`, `paused`) preserves Lion's abstract `ready <-> busy` refinement contract under stuttering (`proof/refines` + `proof/valid? = true`).
3. **`plaf-ob-report-grounding-and-cv-key` (`proved`):** Executable Lion probe (`plaf-formal-proofs.json`) proves native `string/numbers` + Datalog rules catch `2` ungrounded/sign-flipped numbers (`12.5` hallucinated and `+1.3` vs `-1.3`), `1` disallowed judging word (`significant`), and `2` mismatched `cv_key` session pairs (`(s1, s3)` and `(s2, s3)`) while permitting matching `cv_key` comparison (`(s1, s2)`).
4. **`plaf-ob-outer-package-boundary` (`proved`):** All `6` Stage-1 adoptions live strictly in outer packages (`@lionlang/cli`, `@lionlang/agent`, `@lionlang/metrics`, `skills/lion-research`) with `0` `@lionlang/core` changes; `cloudpickle` and ambient-env bash derive `defer (breaks composability)`, TabPFN-in-core derives `conflicts with what Lion guarantees`, and `unexamined_adoption` is `0`.

---

## Assumptions Tested (3 Overturned, 1 Confirmed)

- **Overturned — `plaf-a-lion-mcp-rejects-unknown-args` (witness `plaf-l1`):** Expected `0` rows leaked onto `main` when passing `branch_name` instead of `branch` to `lion_commit`; live probe leaked `1` row onto `main` silently (`isError: false`).
- **Overturned — `plaf-a-lion-mcp-compact-json` (witness `plaf-l17`):** Expected compact JSON on `lion mcp`; live probe found `JSON.stringify(encoded, null, 2)` wasting `15,984` bytes (`42.22%`) on `lion_inspect`.
- **Overturned — `plaf-a-autofit-sandboxes-agent-env` (witness `plaf-s41`):** Expected Autofit to isolate parent shell secrets from its agent subprocess; `README.md` and `src/autofit/core/agent.py:_build_env` explicitly forward full `os.environ` in `dontAsk` mode.
- **Confirmed — `plaf-a-hitl-preserves-refinement`:** Holds (`hitl_valid_proofs_count = 4`, all `proof/valid? = true`).

---

## Epistemic Integrity, Corroboration & Limits

- **Zero quote, hygiene, or policy defects:** `2,797 / 2,797` quotes verified verbatim (`check-quotes.mjs`), `0` `unquoted` numbers, `0` `misquoted` claims, `0` `restated` claims, `0` `secondhand` claims, `0` `unread` sources, `0` `probe_contradiction` ties, `0` `open_obligation` items, `0` `unexamined_adoption` candidates, and `18` live offline capability probes in `research/probes/capabilities/autofit.json` evaluated automatically at `HEAD`.
- **Corroborated findings (2 independent publishers each) & `proof/sensitivity`:**
  - Strict MCP input validation (`Prior Labs` + `Model Context Protocol`)
  - Untrusted-data framing on MCP results (`Prior Labs` + `Model Context Protocol`)
  - Human-in-the-loop tool denial / approval gate (`Prior Labs` + `Model Context Protocol`)
  - Provenance-marked / nonce-signed separation of user instructions from untrusted data (`Prior Labs` + `Microsoft Research`)
  - Fold-isolated pipeline & leakage-invariance gating (`Prior Labs` + `scikit-learn`)
  - Arbitrary code execution hazard of `pickle`/`cloudpickle` (`Prior Labs` + `Python Software Foundation`)
  - **Fragility note (`proof/sensitivity`):** Each 2-publisher corroboration has `minCutSize = 1` per publisher (removing either publisher's claim drops `corroborated` to `single_origin`), and Autofit-specific design details (`report_text.py` judging-word lexicon, `feedback.py` zip redaction, `qa/report.py` stable-ID diffs, and Lion's own probe measurements) are `single_origin` (`Prior Labs` or `Lion probes`) by nature because they document first-party implementations and local benchmarks.
- **Scope limits:** We did not execute live TabPFN API fits or paid Kaggle QA runs; all `PriorLabs/autofit` evidence comes directly from inspecting the full v0.1.1 repository (`3273d235b849d51db29316f09cfb13fb5bd4b32b`, 27,002 LOC across `src/` and `hooks/`) plus Lion's live MCP/agent/metrics probes and kernel-checked formal proofs.

## Sources

- `plaf-autofit-readme`: PriorLabs/autofit `README.md`, `pyproject.toml`, `.claude-plugin/plugin.json`, `hooks/hooks.json` (`3273d235`)
- `plaf-autofit-steering-and-agent`: PriorLabs/autofit `steering.py`, `steer_hook.py`, `bash_hook.py`, `worker.py`, `core/agent.py`
- `plaf-autofit-eval-fingerprint-diffs`: PriorLabs/autofit `fingerprint.py`, `diffs.py`, `pickling.py`, `ensemble.py`, `core/evaluate.py`
- `plaf-autofit-mcp-host-feedback`: PriorLabs/autofit `mcp_server.py`, `feedback.py`, `live.py`, `host.py`
- `plaf-autofit-report-and-qa`: PriorLabs/autofit `report_facts.py`, `report_text.py`, `qa/README.md`, `qa/report.py`, `fake_claude.py`
- `plaf-mcp-spec-tools`: Model Context Protocol Specification (2025-06-18): Server Tools & Security Considerations
- `plaf-spotlighting-paper`: Hines et al. (Microsoft Research, 2024), *Defending Against Indirect Prompt Injection Attacks With Spotlighting* (`arXiv:2403.14720`)
- `plaf-sklearn-pitfalls`: scikit-learn User Guide: Common Pitfalls and Recommended Practices (Data Leakage)
- `plaf-python-pickle-docs`: Python 3 Standard Library Documentation: `pickle` Security Warning
- `lion-host-plaf-2026-12-04`: Live Lion host audit (`research/probes/autofit/run.mjs` at commit `6dae9b2f`)
- `lion-probes-plaf-2026-12-04`: Executable Lion formal proofs (`research/probes/plaf-formal-proofs.json`)
