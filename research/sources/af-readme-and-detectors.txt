NVIDIA/AutoFA commit b562282 (tag v0.1.0) — README, Detectors, Metrics, and Detector Lint extracts.

--- README.md (L27-L58) ---
A reward tells you *that* an agent failed, not *why*. AutoFA is a toolkit for
reading completed evaluation runs (local **NeMo Gym** and **Harbor** folders or remote
**EvalRDL** runs) and explaining their failures from complementary angles: bottom-up
discovery and top-down taxonomy classification run in parallel on the same data.
It lets you:

- **Screen first:** run preflight checks that flag rollouts where the agent gamed the evaluation.
- **Discover (bottom-up):** let Claude Code or Codex mine the traces for recurring failure
  mechanisms, write reusable Python detectors, and measure their coverage and supporting evidence.
- **Classify (top-down):** label every failed rollout with one mode from a fixed taxonomy using
  an LLM or agentic judge, separating model faults from harness faults.
- **Measure:** alongside or after discovery, compare tokens, context, turns, tool use and cost
  between correct and incorrect rollouts.
- **Explore and share:** browse failure cards, source traces and highlighted evidence in a local
  library, then publish detectors and reuse them on new runs.
- **Delegate:** describe the goal to your coding agent and let the bundled
  [driver skill](https://github.com/NVIDIA/AutoFA/blob/main/agent-skills/autofa-driver/SKILL.md) set up, launch, monitor and explain the work.

### Two lenses, one picture

Discovery and taxonomy classification answer different questions and work best together.

| | Failure discovery | Taxonomy classification |
|---|---|---|
| **Direction** | Bottom-up: patterns emerge from the data | Top-down: failures are mapped onto known categories |
| **Question** | *What keeps going wrong in this run?* | *How are failures distributed across known modes?* |
| **Output** | Reusable Python detectors with coverage and evidence | One failure mode per rollout, with cited events |
| **Best for** | New benchmarks, unknown mechanisms, regression detectors | Comparable breakdowns across models, harnesses and runs |

Use a taxonomy bucket as the starting cohort for
[discovery](https://github.com/NVIDIA/AutoFA/blob/main/docs/taxonomy-classification.md#continue-with-failure-discovery) to dig into one
category, and let discovery surface mechanisms that no taxonomy anticipated.

--- README.md (L160-L173) ---
> [!IMPORTANT]
> **Research preview**
>
> AutoFA is in research preview and is not yet ready for production use. Its code,
> configuration and output formats may change without backward compatibility.
> Findings are produced by AI agents and may be incomplete or inaccurate; review them
> before acting on them.

- Discovery and model-based judging need your own model access, and the selected trace
  content is sent to the providers you configure.
- The Library server uses a shared profile: anyone holding its token can read and modify
  that profile's libraries. Detector execution is not an operating-system sandbox.
  See [SECURITY.md](https://github.com/NVIDIA/AutoFA/blob/main/SECURITY.md).
- Initial reading of local runs holds the run in memory, so very large rollouts or expanded

--- docs/detectors.md (L30-L36) ---
Detector `re` matching uses the `regex` engine with a default 0.1-second timeout.
Timed module functions and compiled-pattern methods keep the GIL by default so
other Python evaluation threads do not consume their process-CPU timeout while
matching. Explicit `concurrent` and `timeout` settings remain effective. This is
not per-thread CPU isolation: native work that releases the GIL, replacement
callbacks, and CPU consumed between iterator pulls can still affect the budget.


--- docs/detectors.md (L78-L84) ---
Passage results include original field offsets, field hashes, matched text,
surrounding context, and explicit completeness. Abstentions are reported separately
from negative predictions, with coverage and conservative recall/FPR bounds.
`depends_on=["parent_name"]` with `library.fire("parent_name", item)` composes scored
detectors. Updating or deprecating a helper does not change existing consumers:
resubmit a detector to adopt the new revision, which invalidates its previous
execution and claim-review fingerprints.

--- docs/metrics.md (L9-L17) ---
| Metric | Meaning |
|--------|---------|
| **Flagged** (`pct_caught`) | Share of *all* examples the detector fires on |
| **Precision** | Among fires, share of benchmark failures; this is association, not claim confirmation |
| **Coverage** (`recall`) | Share of failed rollouts it catches; each rollout counts separately, including repeats of a task (attempt-level recall) |
| **task_recall** | Distinct failed tasks with an observed match / all distinct failed tasks in the selected corpus; each task counts once |
| **Normalized precision** (`ppv@π₀`) | Precision standardized at fail rate π₀=0.30 (fairer across corpora) |
| **Detector adherence** (`behavior_purity`) | Reviewed support for the full claim under the selected judge policy |


--- docs/metrics.md (L86-L100) ---
During family discovery, these automatic reviews use **development evidence**.
Independent confirmation is optional and follows the existing task exposure policy; there
is no upfront dataset partition. Supported development reviews can qualify for Good under
the shared quality criteria, with their limitations retained. For fresh confirmation, freeze
the candidate before final-census feedback, then call
`judge_function(name="…", review_phase="confirmation")` to review reserved or otherwise
unexposed tasks. Repeated rollouts of a task already inspected during discovery or
review do not count as fresh task evidence. If none remain, confirmation is reported
as unavailable without another paid review; development scores remain available.
Unavailable confirmation does not reserve an exhausted cohort, so newly available
unexposed tasks can be considered later. Once a review starts, interruption and retry
preserve its original cohort and target size.
This tracks structured AutoFA tool exposure, not arbitrary external file reads, and
does not make the reviewed sample representative of every detector match.


--- src/autofa/core/detector_lint.py (L4-L13) ---
"""Reject shallow structural-proxy detectors (schema-token / count / length only).

A good detector isolates a behavioral mechanism in the model's own content
(reasoning, claims, error text, tool arguments). Counting transcript JSON
schema tokens (``source_call_id``, ``"command":``, ``"name":"finish"``) or
bare length is a metadata/quantity proxy — not a failure mode.

Length/schema counts are allowed only as an *extra stratum* when the source
also reads behavioral content (marathon-style conjunction).
"""
