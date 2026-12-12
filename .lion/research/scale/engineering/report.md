# What can the Factory learn from a repair?

A matched report establishes agreement between two reported numbers under recorded conditions. An independent acceptance test adds evidence about the revision it ran against. A later comparable observation can reopen a failure. None of these establishes that the methodology improves software in general.

## Four decisions and their limits

- [Google SRE on postmortem culture](https://sre.google/sre-book/postmortem-culture/) motivates independent review of incident findings. Record both the defect and the missed detection. The implementation stage owns a preventive test, and the existing scout carries the next eligible action when the same finding recurs. A persuasive account can still be wrong. Reproduce the failure and make the test reject the broken version.
- [W3C PROV-DM](https://www.w3.org/TR/prov-dm/) distinguishes invalidation from absence. Keep historical attempts, bind each new one to its inputs, and expire earlier support on retry. Rebuilding the local database costs a scan of the registry. An unrecorded change in motivation remains invisible, so request human judgment on material ambiguity.
- [Anthropic on agent evaluations](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) motivates checking the state left behind. Preserve worker attribution separately from controller observations and later outcomes. Replaying checks costs time, and a fixed detector can miss a user failure. Keep independent cases out of the checkout and treat detector changes as incomparable.
- [Khattab et al. on DSPy](https://arxiv.org/abs/2310.03714) describe optimizing pipelines against a metric. Isolate one prompt change and score it with a fixed grader, including time and token overhead. A proxy may reward longer reports. Require replication on unseen cases before attributing a gain.

Each source is a single primary origin for a different idea. The links to Lion are design inferences. The saved excerpts passed literal checks. No competing figures, restatements or contradictory readings arose in this four-source comparison. It supplies no causal estimate of a Lion improvement.

## A controlled test of the triage prompt

The Factory sent fresh read-only sessions the same scenarios with and without the triage instructions. Two batches of four used opposite arm orders. The same model saw the scenarios but no labels. The grader rejects missing or ambiguous answers, tool use and model changes. A separate interrupted exploratory run contributed no scores.

| Run | Control correct | With prompt | Added bytes per batch | Extra ms over both batches | Extra reported tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original | 8/8 | 8/8 | 803 | 27,926 | 3,211 |
| Compact, same cases | 8/8 | 8/8 | 397 | 7,055 | 820 |
| Compact, unseen cases | 8/8 | 8/8 | 397 | 63,380 | 6,570 |
| Compact, second set replay | 8/8 | 8/8 | 397 | 23,127 | 2,629 |

Neither arm gave false credit. There were 16 distinct scenarios. Replays are dependent observations. The evaluator recommended pruning overhead. Removing repeated questions saved 406 bytes per batch. The remaining instructions elicit attributable evidence for later checks. These results show no accuracy advantage. The timing variation precludes a stable speed estimate. This exercise measured classification, leaving coding quality, human interventions and long-term repair survival open for the Factory benchmark and subsequent observations.

To replay the comparison on fresh cases, use the external batch format documented in the Software Factory guide and run `bun .lion/proofs/engineering/ablate.ts <external-file>`. Retain the per-arm hashes and counts. Keep scenarios, answers and private worker transcripts outside the repository.
