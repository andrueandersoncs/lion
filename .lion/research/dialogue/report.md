# What does an execution tell us about the executions we skipped?

**GF.DIALOGUE** · [Sources and forecasts](../parity/prior-art.md#gfdialogue) · [Lean theorems](../../proofs/dialogue/Dialogue.lean) · [Register](../../../factory/project.json) · [Whole assessment](../parity/report.md)

Run a Lion program that reads two bits and returns their conjunction.

```sh
bun .lion/research/dialogue/client.mjs '{"bits":2,"program":["and",["read-bit",0],["read-bit",1]],"prices":[3,1]}'
```

| Observations in order | Inputs accounted for | Reply |
| --- | --- | --- |
| 0 is false | 00 and 01 | false |
| 0 is true, 1 is false | 10 | false |
| 0 is true, 1 is true | 11 | true |

The default input is 00. A true answer is possible but isn't guaranteed. Learning that bit 0 is false settles the question regardless of bit 1. Both bits must change to make the answer true from 00, at total price 4. Three executions suffice to discover this table. The verifier runs the program three more times. Nobody wrote a second rule for which bits affect conjunction.

## What follows from one rule

An execution that sees the same replies to all its questions will take the same path and return the same result. This requires **all varying input** to reach a fresh, deterministic, terminating computation through the recorded questions. Here a reply is a Boolean fixed for that run. Repeated questions get the same answer. The result is ordered JSON, including evidence, explanations or a reported step stop. A trace is a sufficient explanation of the path. It can include reads unnecessary for the final truth value.

The [interpreter](dialogue.mjs) starts with all answers false. At each first read outside the prefix already chosen, it saves the prefix up to that read with the opposite reply. Continuing from each such prefix explores every trace once. The proof permits any order of processing. A repeated read counts as work and fixes no additional bit. For each trace, its positive and negative replies delimit one set of possible initial worlds.

- A hypothetical input picks the unique compatible record.
- Partial knowledge discards incompatible records. A claim is possible if some remaining record satisfies it and guaranteed if all do.
- To make a claim true, consider every acceptable record. Change precisely the initial answers that disagree with its reads. Discard any change to a locked input. Keep every tie at minimum price. This uses [the separate price law](../maxima/report.md) for positive, independent prices paid once per changed bit. Permissions, the target and prices come from the caller.
- To verify a proposed table, rerun each record against its claimed answers, compare the entire ordered response and use the fresh copy. Check that every pair disagrees on a shared bit. With n bits, a record fixing d distinct bits covers 2^(n−d) worlds. If K is the largest d, the sum of 2^(K−d) must equal 2^K. This checks completeness without trusting the discovery stack.

The [client](client.mjs) asks whether the value returned is exactly true. An input is an ascending list of its true indices. `start` and `locked` default to empty. `known` is a list of index and Boolean pairs. `prices` requests edits. Library targets must be pure, synchronous predicates. `maxSteps` bounds each Lion evaluation. A step error remains a distinct terminal observation in the record. Other exceptions propagate. `limit` bounds the number of discovery runs. If a prefix remains at the limit, the only answer is unknown. Changing inputs this way does not approve a database change.

## Why this comparison

[GF.MAXIMA](../maxima/report.md) used the facts cited in an answer. That saved calls for a chain of positive rules, but missed earlier successful steps in 19 explanations of failure. A negative premise or hidden test can change the selected proof or even the answer. Repairing just negative explanations leaves these cases open. Static dependency lists can require every bit before a branch executes. A smaller bootstrap changes the cost baseline but cannot distinguish the proposed semantic rules.

We therefore tested whether the actual questions suffice. The model follows [Escardó's dialogues](https://martinescardo.github.io/dialogue/dialogue.pdf) and the count uses [partitions of Boolean inputs](https://arxiv.org/pdf/1504.01339). The [research basis](../parity/prior-art.md#gfdialogue) compares these assumptions with provenance, builds and the earlier Lion experiments. The initial forecasts called for exact discovery, replay and conditional answers, a duplicate that defeats counting alone, agreement on actual cost limits, savings with at least 64 lazy inputs and no savings on eager input. They predicted failure with a varying unobserved host input. We expected the combined compiler to generate the same package at lower cost than GF.SIGNS before adding the service, and to miss the provisional quarter reduction.

## What was proved and what was run

[Lean](../../proofs/dialogue/Dialogue.lean) checks 48 theorems. They cover [replay and prefix splitting](../../proofs/dialogue/Dialogue.lean#L80), [exactly one occurrence per assignment](../../proofs/dialogue/Dialogue.lean#L248), [the independent coverage certificate](../../proofs/dialogue/Dialogue.lean#L532), [termination within 2^n discovery runs](../../proofs/dialogue/Dialogue.lean#L576) and [partial information](../../proofs/dialogue/Dialogue.lean#L615). All 40 typed substitutions fail at the intended proofs. A first mutation failed on an unknown identifier and was replaced before counting. The dependency audit records two proofs with no axioms, three with propositional extensionality, eight also using quotient soundness and 35 also using classical choice. The model assumes a well-founded dialogue. There is no verified extraction to the JavaScript implementation or theorem that arbitrary Lion and host code meets this contract. The price theorem belongs to GF.MAXIMA.

The [adapter](lion.mjs) uses a fresh Lion session with one additional host procedure. We compared actual executions with the recovered replies, including ordered reads, on both source and built paths. The six smaller programs have 112 inputs. We tested each at every step budget from 0 through 45, for 5,152 comparisons including 3,412 reported stops.

| Program | Inputs | Uncapped traces | First sufficient step limits across inputs | Stops |
| --- | ---: | ---: | ---: | ---: |
| Repeated reads | 16 | 6 | 4–5 | 72 |
| Negative premise | 4 | 4 | 17–21 | 76 |
| Hidden query | 4 | 4 | 16–20 | 72 |
| Failed prefix | 16 | 16 | 24–32 | 448 |
| Eager fact chain | 64 | 64 | 32–44 | 2,432 |
| Hypothetical proof | 8 | 8 | 37–41 | 312 |

Four programs also matched the ordered public values obtained directly from retained facts in 88 cases. The two callers do different work to load those facts. For the eager chain, looking only at the chosen proof took seven calls in GF.MAXIMA. Exact traces take all 64. For a lazy search for the first true bit out of 72, 73 executions with 2,700 reads before replay account for 2^72 assignments by the coverage law. We verified all 36 tied one-bit edits of price 1 that yield an odd first index. We did not enumerate 2^72 worlds.

The [alarm program](interaction.mjs) asks a question, explains it, checks saved and current evidence across a hypothetical toggle, then finds, verifies and replays a change that clears the alarm while preserving the watch. It consults prices only when needed. Ten traces suffice for 16 inputs. The independent [oracle](oracle.mjs) covers the seven small programs together with 1,017 partial questions and 1,536 edit requests, giving 1,591 optimal sets including 58 requests with ties. At a step limit of 50 the alarm program reports actual work from 51 through 58. A checker that substitutes the limit plus one loses information.

The session identity matters. Each plan is checked with all fields in its own session. All 16 plans are stale in another live session. The comparable program drops revision, basis and digest only from its returned plan. For the unprojected program an [isolated host test](execute.mjs) supplies the same simulated UUID to each run and checks exactly one request per run across 16 direct executions, ten discoveries and ten replays. Changing the UUID changes the result. The separate service never overrides live identities.

## Attacks and repairs

Replacing one half of a table by a duplicate of the other half preserves the total weight while missing eight of 16 inputs. Counting occurrences of a repeated read gives eight instead of 16. An untracked host bit defeats the result even when replay passes. Twelve rejection checks accompany these examples. Replaying a finite sample alone cannot establish that there are no hidden inputs.

The first two readers also accepted a change in object key order. Lion exposes it via `object/keys`. The altered result changed a guaranteed claim to an uncertain one and the cheapest price from 0 to 1. The [first GF.MAXIMA result](../../proofs/maxima/before.json) is retained. After finding the failure we required both readers to reject the alteration, reject promise-valued edit predicates, and verify pair shape, ordered returns, each UUID request and the exact set of 36 edits. The repaired checks pass. The test records the first matching record index as the altered price only for this two-world example with unit price and false tried first. The two new forecasts were recorded after discovery of the fault. They establish the repair only.

## Cost and decision

| Authored implementation | Syntax nodes | Control and comparison sites | Stricter count | Bytes |
| --- | ---: | ---: | ---: | ---: |
| Whole reference | 580,803 | 29,310 | 29,310 | 4,691,475 |
| GF.COMMIT with GF.SEED | 556,109 | 24,172 | 24,814 | 4,639,871 |
| Service including the entire GF.MAXIMA library | 2,256 | 102 | 102 | 11,301 |
| Additional generator work | 23 | 1 | 1 | 133 |
| Combined | 558,388 | 24,275 | 24,917 | 4,651,305 |
| Reduction from reference | 22,415 | 5,035 | 4,393 | 40,170 |

The compiler combination saves 1,135 nodes and 20 sites over [GF.SIGNS](../signs/report.md) before the service. With the service this experiment costs 1,144 more nodes and 83 more sites than GF.SIGNS. Against the reference, nodes fall 3.86%, the stricter count falls 14.99% and bytes fall 0.86%. All the net savings come from earlier implementation work. The extra service displaces zero native operations.

The [build](system.mjs) restores the same 413 inputs, 469 package files and 57 published files under the pinned comparison. Three compiler stages agree, with 52 generated targets and 328 checks. Six clients match and the three measured limits remain 1,346, 814 and 1,053. Equality preserves the existing arithmetic defect too. Of 1,668 inventory rows, 951 depend on unchanged surrounding code and 40 remain unresolved. Restoring the same package cannot establish independent semantic coverage of those claims.

Verification drivers add 7,639 nodes, 173 sites and 39,539 bytes, property tests 4,000 nodes, 76 sites and 17,724 bytes, and Lean 730 lines and 26,666 bytes. Earlier migration code accounts for 4,393 nodes, 184 sites and 19,964 bytes. The six small client programs contain 36, 77, 74, 117, 160 and 270 JSON values respectively, counting each array and object once and excluding property names. The comparable alarm uses 460, the raw alarm 445 and the lazy example 365. The nine programs have 2,004 values and 10,493 serialized bytes in total. These value counts use a different unit from TypeScript syntax nodes. Even the stricter site count omits implicit choices inside host methods, assertions and shared dependencies. Callers must supply the bit inventory and ensure that it captures all variability. The host, solver, libraries, original proof checker and planner remain. Discovery can be exponential and the replay check compares pairs of traces. The two property suites each passed 17 properties with the run count set to 3,000. No speed improvement is claimed.

**Keep the law and decline adoption.** The execution itself determines which inputs can vary together without changing a reply. This is useful even for failures, but the new interface transfers a demanding assumption to the programmer. To change the verdict, test whether a native database operation can supply these observations directly, remove overlapping implementations, and preserve order, work, proof validity and session authority. A changing input that escapes observation must defeat the proposed replacement.

```sh
bun .lion/research/dialogue/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/dialogue/vitest.config.mjs
dest="$(mktemp -d)/lion"
bun .lion/research/dialogue/system.mjs "$dest"
bun "$dest/restored/client.mjs" '{"bits":2,"program":["and",["read-bit",0],["read-bit",1]],"prices":[3,1]}'
```
