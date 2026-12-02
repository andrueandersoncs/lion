# Using SubQ Savant (Chat Completions API) in Lion Agent (`@lionlang/agent`)

**Run:** `subq-agent` (steps `92-sq-frame`, `93-sq-lion`, `94-sq-sources`, `95-sq-live`)  
**Primary target analyzed:** [SubQ Chat Completions API](https://docs.subq.ai/endpoints/chat-completions-api/) (`subq-savant-1.4`, `POST https://api.subq.ai/v1/chat/completions`), plus SubQ's *Use Savant in a coding agent* cookbook, *Function calling*, *Models & pricing*, *Rate limits*, *Data retention*, *Responses API*, *Savant FAQ*, and *Release notes* (`subq-*`, publisher `SubQ`).  
**Independent corroborating primary sources:** Vercel AI SDK SubQ provider documentation ([`@ai-sdk/subquadratic`](https://ai-sdk.dev/providers/ai-sdk-providers/subquadratic)), Vercel's [`SubquadraticChatLanguageModel`](https://github.com/vercel/ai/blob/main/packages/subquadratic/src/subquadratic-chat-language-model.ts) source code, and Vercel AI SDK *Prompts & Tool Messages* (`aisdk-*`, publisher `Vercel`).  
**Lion version probed:** `@lionlang/core` `0.25.0` / `@lionlang/cli` `0.24.0` / `@lionlang/agent` at commit `3b4ba46` (live API probes run at `5605653`)  
**Probes:** 2 executable Lion formal probes (`research/probes/sq-economics-concurrency.json`, `research/probes/sq-tool-protocol.json`, saved in `research/sources/lion-probes-sq-2026-12-02.txt`), 6 live `@lionlang/agent` host & static audit probes (`research/probes/subq-agent/run.mjs`, saved in `research/sources/lion-host-sq-2026-12-02.txt`), and 7 live SubQ API empirical probes (`research/probes/subq-agent/live-probe.mjs`, saved in `research/sources/subq-live-probes-2026-12-02.txt`).

---

## Executive Answer

**Yes — SubQ Savant (`subq-savant-1.4`) via the stateless Chat Completions API (`POST /v1/chat/completions`) is a strong architectural fit for `@lionlang/agent`, with zero changes needed in `@lionlang/core`.** Its 4M-token context window, flat pricing across prompt lengths (\$0.10/1M input, **\$0.01/1M cached input**, \$0.50/1M output/reasoning), strict JSON function calling, and stateless wire format pair naturally with Lion Agent's local copy-on-write `JournaledDatabase` (`forkSubagent`/`mergeSubagent`), `assuming` counterfactual previews, `excise`, and kernel-verified `ready <-> busy` refinement contract.

However, **dropping `subq-savant-1.4` into `@lionlang/agent` as it stands today will silently break or severely degrade on five concrete issues** proven by our host audit probes:

1. **Broken Chat Completions tool-call / tool-result protocol (`structured-chat-tool-protocol`, Global Rank 1):** `packages/agent/src/runtime.ts` omits an assistant `message` when `content` is `null` (which SubQ returns whenever it emits `tool_calls`), stores tool results without `tool_call_id`, leaves policy-blocked `unsafe_tool_request` calls with **no** `role: "tool"` reply (dangling `tool_call_id`), drops encrypted reasoning traces between tool steps, and `packages/agent/src/index.ts` flattens `role: "tool"` into `role: "user"` (`wireMessageRolesSentByIndexTs: ["user", "user"]`). Additionally, `TOOL_SCHEMAS["lion-check"]` uses `z.boolean().optional()`, violating SubQ strict-mode JSON Schema (`additionalProperties: false` + every property in `required` with nullable optionals).
2. **Hardcoded Fireworks model & AI SDK v6 vs v7 mismatch (`subq-chat-completions-adapter`, Global Rank 7 tie):** `packages/agent/src/index.ts` hardcodes `@ai-sdk/fireworks` (`kimi-k2p5-turbo`). `@lionlang/agent` installs `ai@^6.0.285` (`@ai-sdk/provider@3.0.16`, `LanguageModelV3`), whereas `@ai-sdk/subquadratic@3.0.0` targets `LanguageModelV4` (`@ai-sdk/provider@4.0.40`, AI SDK v7). Furthermore, SubQ rejects any `temperature !== 1` (`400 unsupported_value`), rejects `reasoning_effort: "none"` (`400 unsupported_value`), rejects `tool_choice: "required"` / named tool choice (returning tool calls as text instead of `tool_calls`), and puts the `subq-savant-latest` alias into the **shared** organization rate-limit pool instead of `subq-savant-1.4`'s **separate** pool.
3. **Silent blank replies on `finish_reason: "length"` and permanent turn halts on transient `429` (`savant-resilience-and-concurrency`, Global Rank 7 tie):** Because Savant's always-on reasoning shares `max_tokens` with visible `content`, a capped turn can return HTTP `200` with `content: null` and `finish_reason: "length"`. Probe 2 proves `AgentHost` commits `act_done("infer:1", ...)` and returns `phase: "idle"` with `assistantMessageCount: 0` (silent blank reply). Probe 3 proves a single transient HTTP `429 rate_limit_exceeded` permanently commits `act_failed("infer:1", ...)` and halts the turn — critical because SubQ caps `subq-savant-1.4` at **10 concurrent requests** and **5,000,000 concurrent input tokens** per organization and returns **no `Retry-After` or `x-ratelimit-*` headers**.
4. **4,000-token compaction thrash & prompt-cache prefix busting (`prefix-stable-long-context-harness`, Global Rank 7 tie):** `harness.json` defaults `compact_threshold` to `4000` tokens (**0.1% / 1,000 ppm** of Savant's 4M window) and `contextLimit` to `40` messages, while `toModelMessages` places mutable `JSON.stringify({ active_decisions, notes })` at message index 0 (`uniqueSystemPrefixesAcross3Turns: 3`, mutating on every note). Our Lion `proof/bounds` probe proves that preserving 90% prefix caching on a 10-turn × 100K-token coding session cuts input cost from **\$0.10 to \$0.0271** (**3.69× savings**, exact bounds `[$0.019, $0.10]`, `proof/valid?: true`).
5. **Do NOT use SubQ's stateful Responses API as Lion Agent's primary store (`subq-responses-server-state`, deferred — breaks composability):** Server-side `previous_response_id` / `Conversations API` breaks CoW `forkSubagent`/`mergeSubagent`, `assuming`, `excise`, Zero Data Retention (`403 zero_data_retention` on Conversations; turns aren't saved), and **silently ignores image parts**.

---

## Ranked Decisions, Caveats, and Lion-Impact Gates

Every candidate was evaluated under Lion's shared research ontology (`unexamined_adoption = 0`, enforced by frame invariant). **All five recommended changes live exclusively in `@lionlang/agent` (zero `@lionlang/core` spec/complexity cost, zero impact on exact numbers, solver determinism, `LsmSpine`, `Prolly`, or `CALM`).**

| Tier / Global Rank | Candidate & Package | Gains / Pubs | Derived Verdict | Concrete Caveats & Required Gates |
|---|---|---:|---|---|
| **Tier 1 (Rank 1, tie)** | **`structured-chat-tool-protocol`** (`@lionlang/agent`) — Paired `assistant.tool_calls` + `role: "tool"` (`tool_call_id`) replies, synthetic policy-denial replies for `unsafe_tool_request`, opaque reasoning trace pass-through, and strict JSON tool schemas | 3 / 3 | **Worth adopting** (Stage 1) | **1. Encrypted reasoning pass-through cost:** echoed traces count toward input tokens and must not render ciphertext to users. **2. API limit (`inherent_limit`):** SubQ cannot combine `tools` with `response_format` structured outputs in one call. **Gate:** persist reasoning separately from `content`, detect `/^rt1\.\d+\.[A-Za-z0-9+/=]+$/` to echo as `reasoning_content` across tool rounds (dropping past compaction cutoff), convert `.optional()` tool args to nullable required fields, and run structured output in a separate follow-up call after tools complete. |
| **Tier 1 (Rank 1, tie)** | **`subq-chat-completions-adapter`** (`@lionlang/agent`) — Configurable SubQ Savant `ModelAdapter` pinning `subq-savant-1.4`, omitting `temperature` (or `1`), per-call `reasoning_effort` (`high` for infer, `low` for compact), accepting `SUBQ_API_KEY` / `SUBQUADRATIC_API_KEY` | 3 / 3 | **Worth adopting** (Stage 1) | **1. Preview & always-on reasoning (`inherent_limit`):** Savant is in preview, `temperature` is fixed at `1`, and reasoning cannot be disabled (billed at \$0.50/1M output). **2. AI SDK v6 vs v7 mismatch (`gateable_tradeoff`):** `@ai-sdk/subquadratic@3.0.0` requires `LanguageModelV4` while `@lionlang/agent` uses `ai@^6.0.285`. **Gate:** pin `@ai-sdk/subquadratic@^2.0.0` (matching `@ai-sdk/provider@3.x`) OR build a thin Effect-native `fetch` client over `POST /v1/chat/completions` with zero SDK mismatch; pin `subq-savant-1.4` to stay in its Separate rate-limit pool. |
| **Tier 1 (Rank 8, tie)** | **`savant-resilience-and-concurrency`** (`@lionlang/agent`) — Effect-native jittered backoff for `429`/`502`/`503`/`504`/`529` and premature SSE closes, `finish_reason="length"` blank-reply recovery, and org-scoped concurrency semaphore | 3 / 2 | **Worth adopting** (Stage 1) | **1. Blind backoff & org-wide caps (`gateable_tradeoff`):** SubQ omits `Retry-After` and `x-ratelimit-*` headers and counts limits per organization across all API keys. **2. Context vs fan-out ceiling:** Lion's exact integer `proof/bounds` proves max parallel subagents drop from `10` (at 200K) → `5` (at 1M) → `2` (at 2M tokens). **Gate:** gate `infer` acts through an Effect `Semaphore` (`<= 10` requests and `<= 5M` concurrent input tokens), omit `max_tokens` or set `>= 16000` with `reasoning_effort: "low"` retry fallback, and treat streams closing before `data: [DONE]` as retryable errors. |
| **Tier 1 (Rank 8, tie)** | **`prefix-stable-long-context-harness`** (`@lionlang/agent`) — Model-calibrated `compact_threshold`, prefix-stable system prompt layout (freezing L0 notes per epoch), and durable API `usage` (`prompt`/`cached`/`completion`/`reasoning` tokens) telemetry | 3 / 2 | **Worth adopting** (Stage 1) | **1. Prefill latency & concurrency tradeoff (`gateable_tradeoff`):** leaving contexts near 4M increases prefill latency and shrinks parallel subagent fan-out under the 5M concurrent-input cap. **2. Live cache-partition finding (`sq-live9`):** switching `reasoning_effort` (`low` → `high`) on an identical prefix drops `cached_tokens` to `0`. **Gate:** calibrate default Savant `compact_threshold` to a middle sweet spot (e.g. `128k–512k` tokens, configurable), freeze L0 notes/decisions per session epoch at prefix index 0, keep `reasoning_effort` fixed within a session, and use `reasoning_effort: "low"` only for independent compaction `summarize` acts. |
| **Tier 2 (Rank 21)** | **`subq-snap-decision-router`** (`@lionlang/agent` / `@lionlang/typesafe-ai`, opt-in) — Hybrid routing/scoring via SubQ Snap (`subq-snap-1.2`, Decisions API: \$0.04/1M input, free output, 1,200 RPM, 100 concurrent, same API key) | 2 / 2 | **Worth adopting** (Stage 1, opt-in) | **1. Extra endpoint & version calibration drift (`gateable_tradeoff`):** Decisions API is separate from Chat Completions and probability calibrations shift between Snap versions (`subq-snap-1.1 -> 1.2`). **Gate:** keep strictly opt-in outside `@lionlang/core`, pin `subq-snap-1.2`, and re-test decision thresholds on upgrades. |
| **Deferred (Goal #1)** | **`subq-responses-server-state`** — Stateful Responses API (`previous_response_id` / `Conversations API`) as primary store | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`always_on`): breaks local CoW `forkSubagent`, `assuming`, `excise`, ZDR (`403 zero_data_retention`), and ignores image inputs. **Lion alternative:** keep stateless Chat Completions + `JournaledDatabase` as single source of truth; invoke Responses API only as an optional isolated stateless `web_search_preview` tool when ZDR is not required. |
| **Baseline** | **`stateless-cow-harness-contract`** — Local CoW `JournaledDatabase`, `forkSubagent`/`mergeSubagent`, `assuming`, `proof/refines` | — | **Lion does this already** | — |

---

## Proof Summary from Lion & Host Probes (`3b4ba46`)

### 1. Formal Economics & Concurrency Proofs (`sq-economics-concurrency.json`, all `proof/valid?: true`)
- **10-turn × 100K-token coding session input cost (`subq-savant-1.4`):**
  - Uncached (0% hit, e.g., dynamic system-prompt churn): **\$0.10**
  - Prefix-stable (90% hit on turns 2–10): **\$0.0271** (**3.69×** input savings)
  - Exact kernel-verified input cost envelope for cache hit rate `h ∈ [0, 1]`: **`[$0.019, $0.10]`** (`input_cost_bounds_valid: true`)
- **Parallel subagent ceiling under `k <= 10` and `k * C <= 5,000,000` (exact integer `proof/bounds`):**
  - `C = 200,000` tokens → **`max k = 10`** (`valid: true`)
  - `C = 1,000,000` tokens → **`max k = 5`** (`valid: true`)
  - `C = 2,000,000` tokens → **`max k = 2`** (`valid: true`)
- **Compaction mismatch:** `compact_threshold = 4,000` is **`1,000 ppm` (`0.1%`)** of Savant's `4,000,000`-token window.

### 2. Tool-Call Pairing & Retry Refinement Proofs (`sq-tool-protocol.json`)
- With a parallel `call-safe` + policy-blocked `call-unsafe` turn, omitting a policy-denial reply leaves `dangling_without_policy_reply: ["call-unsafe"]`; adding a synthetic `tool_result_msg` (`"blocked"`) closes it (`dangling_with_policy_reply: []`).
- Adding a `transient_retry` self-loop in `inferring` preserves `@lionlang/agent`'s external `ready <-> busy` refinement contract (`retry_preserves_refinement: true`, `retry_refinement_valid: true`).

### 3. Live `@lionlang/agent` Host Audit (`research/probes/subq-agent/run.mjs`)
- **Probe 1 (Tool protocol):** `storedMessageRoles: ["user", "tool", "assistant"]`, `wireMessageRolesSentByIndexTs: ["user", "user"]`, `hasAssistantToolCallsInSecondRequest: false`, `hasToolCallIdOnToolMessage: false`, `storedToolRequestCount: 2` vs `storedToolResultMessageCount: 1` (`call_unsafe_2` dangling), `encryptedReasoningPreservedInContext: false`.
- **Probe 2 (`finish_reason="length"` blank reply):** `turnPhase: "idle"`, `assistantMessageCount: 0`, `actDoneIds: ["infer:1"]`, `actFailedCount: 0`.
- **Probe 3 (Transient `429`):** `generateAttempts: 1`, `turnPhaseAfter429: "idle"`, `assistantMessageCount: 0`, `pendingActsAfter429: 0`, `actFailedIds: ["infer:1"]`.
- **Probe 4 (Compaction & prefix churn):** `defaultCompactThresholdTokens: 4000`, `uniqueSystemPrefixesAcross3Turns: 3`, `systemPrefixMutatedOnEveryNote: true`, `hasTokenUsageRelationInHarness: false`.
- **Probe 5 (Static & dependency audit):** `indexHardcodesFireworks: true`, `indexReferencesSubQ: false`, `indexUsesOptionalZodFields: 1` (`applyFixes` on `lion-check`), `agentAiDependency: "^6.0.285"` (`@ai-sdk/provider: 3.0.16`) vs `@ai-sdk/subquadratic@3.0.0` (`@ai-sdk/provider: 4.0.40`).
- **Probe 6 (CoW isolation):** `verifyContract: { refines: true, valid: true }`, `parentDecisionsBeforeMerge: 0`, `parentDecisionsAfterMergeB1: ["d-a"]`, `branchBRemainsIsolatedFromA: true`.

---

## Live SubQ API Empirical Probe Results (`subq-live-probes-2026-12-02`)

Running [`research/probes/subq-agent/live-probe.mjs`](../../probes/subq-agent/live-probe.mjs) directly against `https://api.subq.ai/v1` (`subq-savant-1.4`) settled the cross-publisher dispute and uncovered two critical behaviors not documented in SubQ's prose docs:

1. **Cross-publisher dispute SETTLED — reasoning output is an encrypted `rt1.*` trace, decrypted via `reasoning_content` (`live probe 1`, `sq-live1` & `sq-live2`):**
   - Both non-streaming (`choices[0].message.reasoning`, `6,234 ms`) and SSE streaming (`delta.reasoning`, `5,319 ms`, `sawDone: true`, full `usage` returned with `stream_options: { include_usage: true }`) returned an opaque encrypted trace matching `/^rt1\.\d+\.[A-Za-z0-9+/=]+$/` (e.g., `rt1.0.Kw+4F8FS...`, `146` chars), NOT human-readable prose. Vercel (`@ai-sdk/subquadratic`) is right; SubQ's prose doc example is stale.
   - **Round-trip decryption proved to the exact token:** Sending the turn-1 trace (`reasoning_tokens: 14`) back on turn 2 as `reasoning_content` resulted in `prompt_tokens: 164` vs `prompt_tokens: 150` when omitted — an exact **`+14` token delta**, proving SubQ decrypts `reasoning_content` back into the prompt. `@lionlang/agent` must store this trace opaquely (never rendering ciphertext in OpenTUI) and echo it back as `reasoning_content` across tool rounds.
2. **Prompt caching hits `98.95%` on stable prefixes — AND breaks to `0%` on EITHER prefix mutation OR switching `reasoning_effort` (`live probe 5`, `sq-live7`–`sq-live9`):**
   - Over real `@lionlang/agent` source (`harness.json` + `runtime.ts`, `9,904` prompt tokens):
     - Turn 1 cold (`low`): `prompt_tokens: 9904`, `cached_tokens: 0` (`8,292 ms`)
     - Turn 2 stable prefix (`low`): `prompt_tokens: 9961`, **`cached_tokens: 9856` (`98.95%` hit!)** (`7,904 ms`)
     - Turn 2 mutated prefix (`low`, prepending `{"notes":[...]}` like `index.ts` does): `prompt_tokens: 9978`, **`cached_tokens: 0` (`0%` hit!)**
     - **Undocumented finding — Turn 3 identical stable prefix with `reasoning_effort: "high"`:** `prompt_tokens: 9912`, **`cached_tokens: 0` (`0%` hit!)**, `17,551 ms` (`reasoning_tokens: 107` vs `20`).
   - **Design implication:** Keep `reasoning_effort` **fixed per conversation session** to preserve the 10× cached-input discount; use `low` only for independent/stateless compaction `summarize` calls.
3. **Combined `tools` + `response_format` silently skips tools and hallucinates (`live probe 6`, `sq-live10`):**
   - Requesting `get_secret_code` tool + JSON Schema `response_format` returned `status: 200`, `toolCallCount: 0`, and hallucinated `{"code": "<pending>"}` (`21,271 ms`). Never combine tools with `response_format` in one request.
4. **Parallel tool calling, policy-denial replies, & strict schema tolerance (`live probe 3`, `sq-live4` & `sq-live5`):**
   - All 6 `@lionlang/agent` tools with `strict: true` succeeded; Savant emitted 2 parallel `read-file` calls (`finish_reason: "tool_calls"`, `content: null`, `11,020 ms`).
   - Omitting the `role: "tool"` reply for `../secret.txt` returned `200` (not `400`), but confused the model into reporting `"returned no output"`; returning a synthetic policy-denial `role: "tool"` message produced an exact `"blocked by the path policy (reason: ..)"` response.
   - Omitting an optional property from `required` under `strict: true` returned `200` (SubQ accepts it leniently, though nullable-required remains best practice).
5. **Restricted parameters, missing rate-limit headers, `finish_reason: "length"`, and `/v1/models` (`live probes 0, 2, 4`, `sq-live3`, `sq-live6`, `sq-live11`):**
   - `GET /v1/models` (`149 ms`, `200`) exposes both `subq-savant-1.4` / `subq-savant-latest` and `subq-snap-1.2` / `subq-snap-latest`.
   - `temperature: 0.2` and `reasoning_effort: "none"` both return `400 unsupported_value` (`invalid_request_error`); `rateLimitHeadersPresent: []`.
   - `max_tokens: 32` + `reasoning_effort: "high"` returned `200`, `finishReason: "length"`, `content: null`, `completion_tokens: 32`, `reasoning_tokens: 32` (`9,669 ms`).

---

## Assumptions Tested

| Assumption | Verdict | Witness |
|---|---|---|
| `sq-agent-tool-protocol-ready` | **Overturned** | `sq-l4` (Probe 1: `wireMessageRolesSentByIndexTs: ["user", "user"]`, no `tool_calls` or `tool_call_id`) |
| `sq-agent-handles-empty-reasoning-reply` | **Overturned** | `sq-l8` (Probe 2: `actDoneIds: ["infer:1"]`, `assistantMessageCount: 0`, silent `idle`) |
| `sq-agent-retries-transient-429` | **Overturned** | `sq-l7` (Probe 3: `generateAttempts: 1`, permanently `actFailedIds: ["infer:1"]`) |
| `sq-agent-prefix-cache-stable` | **Overturned** | `sq-l11` (Probe 4: `uniqueSystemPrefixesAcross3Turns: 3`, `systemPrefixMutatedOnEveryNote: true`) |
| `sq-agent-strict-tool-schemas` | **Overturned** | `sq-l6` (Probe 5: `indexUsesOptionalZodFields: 1` on `lion-check.applyFixes`) |
| `sq-cow-forks-stateless-ready` | **Confirmed** | `sq-l13` (Probe 6: isolated CoW `forkSubagent` + `verifyContract: { refines: true, valid: true }`) |
