# What must survive a second search?

**GF.RETRY** · [Sources, assumptions and forecasts](../parity/prior-art.md#gfretry) · [Experiment record](../../../factory/project.json) · [Combined assessment](../parity/report.md)

An answer belongs to the attempt that produced it. A call a program has already made belongs to its history. The difference is observable in an ordinary Lion query with a stateful function. One attempt obtains 12 from the function. A later alternative forces a restart. The same function then gives 22. The result contains just 22. A filter accepting only 12 sees no answer even though it observed both calls.

## Why this decision

[GF.DRAIN](../drain/report.md) studied finite search. [GF.RESUME](../resume/report.md) lost calls during suspension. [GF.FOOTPRINT](../footprint/report.md) showed how badly a query can misbehave after an edit. Before changing the evaluator we need to know which parts of a computation can be replaced by a summary. We chose a partial failure over another successful truth check. Five competing policies can agree on the returned value after a single successful batch. The observable requests can already differ. They separate when the first answer is discarded, its external effects remain, later work can fail, the observer resets and a second failure cannot retry again. Priority goes to all promised observations, then to eliminating choices, then to implementation savings. We held the body runner and supplied three kinds of answer consumers fixed as public obligations.

[Lion at the comparison revision](../../../packages/core/src/logic/database.ts#L2315) already shares an ordered traversal. The [replacement](candidate.ts.txt) gives that traversal a final observation and an explicit initial or full attempt. It allocates a new consumer on restart. Only the exact `UNDIRECTED` object can trigger the retry. The original catch does not enclose the second attempt. The presence of a row replaces counting for truth. Even after a hit the implementation reads each remaining batch length. Switching the order of the operands in that test could suppress observable work. The bound names in `query` and the full bindings available to `find` continue to serve different purposes.

## Proof under open calls

[Retry.lean](../../proofs/retry/Retry.lean) imports [the original contextual criterion](../../proofs/parity/Behavior.lean#L167). One controller retains the original bodies and an explicit flag, distinguishing entry from later replies. The other keeps only an optional recovery continuation and uses one read instruction. A function between private states must respect initialization, each batch update and final observation. The proof constructs that function for the retry controls. It also proves that any exact summary of a count for truth has at least two distinguishable states and one bit suffices for all future batches. Retaining an ordered list as the result requires distinguishing each different list. The claims concern the specified observations and mathematical counts.

The caller controls the environment, the exposed search stack, the next request or reply, stops, and every visible tick. It may reenter by pushing another search before replying to the current one. The proof constructs the two simulations for arbitrary such callers, covering failed, blocked and infinite runs and every finite prefix. It transfers both possibility and guarantee. The proof assumes a common client at that interface. Body processing, projection, effects of template computations, observer callbacks and work charges are supplied there. A caller that can inspect private frames is outside this theorem.

The [proof audit](audit.mjs) checks 28 declarations. Of these 23 have no axioms. Four use classical choice for infinite runs and one also uses propositional extensionality and the quotient axiom. It rejects 24 type-preserving changes, checking signatures separately. [Trials.lean](../../proofs/retry/Trials.lean) executes both proved controllers for truth and for ordered rows. [The driver](scripts.mjs) transpiles the actual TypeScript regions with two passive event probes. It supplies an effectful runner and compares replies with Lean. For truth it calls `askDatabase`. For ordered rows it supplies a synthetic consumer that appends each batch. Separate public tests exercise `query` and `find`. Each of four combinations of original and selected bodies gets all 1,296 four-reply words over six responses plus three longer cases. Short scripts finish by returning normally from each remaining body. This includes synthetic empty batches and a lookalike error with different identity.

All 20,784 comparisons matched across 5,196 scenarios. Of 1,321 retries, 637 had already accepted a batch, possibly an empty one. There were 3,423 successful exits, 230 repeated escapes and 1,543 ordinary failures. The tests caught five distinct faults including a missed request after a successful batch, wrong error identity, a missing observer reset, shared private results and a third attempt. The schedule comparison establishes this interface on the tested executions. It cannot show that every JavaScript context sees only that interface.

## Actual public programs and the missing observation

[The package comparison](public.mjs) runs both TypeScript sources and independent builds. All 256 ordinary inputs agreed, including the witnesses. The comparison omits elapsed times in the fields `ms` and `totalMs`. On 207 inputs the value list was longer than the projected row list. With both relations full the four pairs give two distinct x rows but four values, 0, 0, 1 and 1. Across 48 runs of a second program, 16 reached an arithmetic error and eight directed calls reached a genuine fallback. Two of twelve instrumented profiles recorded a reset. Both earlier warmed proof histories are preserved including the stale behavior. The planning limits were again 1,346, 814 and 1,053 steps. The [isolated package](suite.mjs) type checked, built 56 distribution files from 413 inputs for a tree of 469 files with 57 published entries including the package manifest and passed 1,144 tests in 170 files.

**A single Boolean still distinguishes the public packages.** A caller supplies a proxy around the database. Reading `goalDirected` invokes its getter during `answering`. The getter records the first few stack frame names. A Lion program then asks the caller whether `attempt` was among them. Both source and built control return false. Both replacements return true. The context does not need file paths or line numbers. The new frame encloses the read that used to happen before entering the helper. Retain this as a rejection case for any claimed full correspondence. The model cannot repair a missing host observation.

All 14 forecasts held at the specified scope, including negative forecasts for host agreement and whole cost. The registration of those forecasts in GF.RETRY precedes the trial. The shared decision about whether a batch matters changes no public rule. The [installer and measurements](package.mjs) use the same [255-file authored source inventory](../implicit/inventory.mjs) across core, specifications and extraction tooling. These counts exclude installed transitive dependencies held fixed between builds.

| Scope | AST nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Reference | 580,803 | 29,310 | 4,691,475 |
| Changed source | 580,831 | 29,313 | 4,691,373 |
| Including installer and its measurement code | 581,240 | 29,319 | 4,693,331 |

The audit, scripted comparison, public probes, suite and verifier separately add 6,207 nodes, 221 sites and 32,651 bytes. Lean adds 476 lines and 16,833 bytes, reusing the earlier contextual theorem. Keep the open proof and counterexample. The next study asks when the answers can determine a different operation, the cheapest change that defeats a claim. Merely sharing the traversal again cannot eliminate that choice.

## Replay

Run at the pinned revision with the locked dependencies, Bun 1.4.3, Node 26.7.0 and Lean 4.21.0. The normal verifier rebuilds the package and checks the [receipt](../../proofs/retry/suite.json). The explicit suite command reruns type checking and all tests. The property suite passed 11 properties with 3,000 trials each.

```sh
d=.lion/research/retry
bun "$d/public.mjs" --details
bun "$d/audit.mjs"
bun "$d/suite.mjs" > /tmp/lion-retry-suite.json
cmp /tmp/lion-retry-suite.json .lion/proofs/retry/suite.json
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```
