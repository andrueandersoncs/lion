# Checking concrete changes

This receipt covers the implementation revision in `transcript.jsonl`. The evidence commit adds this record, its checkers, and the final research provenance check. The original checkout received the approved change through a local fast-forward. No remote service or CI is required. Reproducing the extraction requires the recorded Git history.

## Reproduce from the repository root

```sh
bun install --frozen-lockfile
bun run build
bun packages/examples/make-true.ts
bun .lion/proofs/realize/oracle.ts
bun .lion/proofs/realize/views.ts
bun packages/cli/dist/bin.mjs packages/core/src/modules/tests/realize-model.json
bun .lion/proofs/realize/refactor.ts
bun .lion/proofs/realize/balance.ts
bun .lion/proofs/realize/factory.ts
bun .lion/proofs/realize/erasure.ts
bun .lion/proofs/realize/check.ts
bun run verify
```

To repeat the same scale inputs, extract `git archive ac74fe297 packages/core` into a fresh empty temporary directory and pass that directory to `bun .lion/proofs/scale/bench.ts`. Omitting it uses the current import graph. The five samples include certification during planning and full independent verification. Each row reports the median. The raw data include whole-process RSS snapshots, which cannot isolate the memory cost of a proposal. Ordered reference rows are single runs.

## Results against `ac74fe297`

All 18 local gates passed on `3d4a91d4b`. The workspace suite reported 1,724 tests. The grid checked 20,164 pairs in 362,952 cells with zero surprises. All 20 runtime mutations were detected. The documentation comparison reported “0 of 25 programs give something else.”

The two repeat runs used the same archived graph of 215 files and 1,001 edges on an Apple M4 Max. All times are milliseconds. The first five rows sum the search and independent verification medians. The Factory row measures the complete workflow separately.

| Workload | Before | Repeat 1 | Repeat 2 |
| --- | ---: | ---: | ---: |
| Sum over 20 planning problems | 3,127.09 | 2,907.15 | 2,867.51 |
| All 256 edits required | 889.22 | 737.60 | 724.87 |
| Reverse chain of 32 | 458.14 | 509.13 | 478.87 |
| Weighted path of 100 | 396.62 | 397.94 | 401.25 |
| Lion import graph | 68.57 | 62.13 | 51.15 |
| Factory with 23 permitted edits | 912.3 | 907.1 | 930.5 |

The sum of the 20 planning medians fell 7.0% and 8.3%. That summary weights long cases more heavily. The reverse chain and the largest weighted path were slower in both repeats. Factory timings straddled the baseline. Costs, selected edits where logged, coverage sizes, and statuses matched. The extra Factory evidence grew its serialized proposal from 127,521 to 130,291 bytes. Maximum recorded process RSS among planning samples was 317.3 MiB before and 314.7 and 316.6 MiB after. These observations cannot establish a sustained memory bound or a stable speed ratio.

Non-test core grew by 440 lines (0.5%), 38 functions, 106 paths and 78 nesting-weighted decisions. There were five additional messages, 16 additional matching grid cells and no new forms, standard functions or grid exceptions. The 26 general microbenchmarks ranged from 0.72× to 1.12× baseline speed. A goal-directed query over a 3,000-node chain rose from 3.2 ms to 4.4 ms. The separate 43 growth measurements ranged from 0.89× to 6.98× under concurrent load. The raw measurements are retained in `measure2.log` and `scale2.log`.

## Why refinement preserves the minimum

A problem fixes an original goal, an ordered list of single-use edits, positive integer prices and conditions on every prefix. Every requirement has a trusted, fixed meaning under the current revision and version. It sees the final assignment through indexed Boolean reads only. On any two assignments giving the same sequence of answers, induction on the decision to read the next index yields the same verdict. Hence a failure excludes all matching final assignments, including histories in different orders. A matching prefix may still extend to a solution. The learned condition applies only at the end.

Each round independently reconstructs the base planner's coverage and witness against the original goal conjoined with the accumulated exclusions. Nothing cheaper than its minimum satisfies those conditions. Induction on the rounds shows that every concretely valid history remains eligible. A passing minimum therefore minimizes concrete price. An empty remainder certifies impossibility inside this domain. An unknown check or exhausted search certifies neither outcome. The verifier replays previous inspections without the optimizer's positive-result cache. Approval checks the current inputs again after the last promise and returns a fresh, isolated projection.

The symbolic induction checks the counting argument under a sound elimination premise. A bounded counterexample demonstrates the error if learning can remove a valid choice. A six-state protocol checks refinement, fair progress through two failures, and invalidation before approval. These models do not prove that arbitrary callbacks are pure or that the JavaScript implementation refines the model. The independent enumerator checks all 6,880 safe prefixes in 96 generated worlds, including every assignment matching each failed inspection. It verifies 86 minima and 10 impossibility reports. The examples include a separate cold-chain domain using only public core APIs.

## What the real changes establish

- The architectural objective costs one per authorized root. Selecting a root includes its lazy dependency closure. A dependency that moves incidentally need not be paid for again. The objective does not count lines. The projection permits only the explicit modules, shared helpers and required import rewrites. In the six-root search, only masks 61 and 63 yield acyclic JavaScript. The smaller set costs five. The verifier reads all core source, the compiler settings and the lockfile. It compares normalized declaration bodies, public names, compiler diagnostics and runtime and type-inclusive cycles. A deliberately broken overlay must trigger TypeScript diagnostic 2322. The separate oracle checks emitted JavaScript with a topological sort. The replay script uses a temporary archive of `f3bf52d16`, recomputes the approved digest, and compares all 15 output files byte for byte. The materialized patch is in `3fc3928bb`. It moved 28 declarations, preserved 423 declaration bodies and 119 public names, and reduced runtime edges in cycles from 11 to zero. Including type imports leaves 276 edges in cycles, down from 283. The 16 rejected candidates contributed to a 254,308-byte receipt. Planning took 13.9 seconds and independent approval took 13.7 seconds in this run. The checks do not establish observational equivalence on every possible program.
- Factory checks every accepted blueprint with the real OFS verifier, recomputes the ordered patch and binds the approval to the revision, permissions and document. A confirmed nested foreman conflict is independent of every other binding and route. The temporary copy of the live fixture retains all eight obligations. With a tied price the accepted repair costs two. When the valid worker costs three, the accepted repair costs four. Both include removing a bypass. Studio keeps worker choices fixed. The API returns an isolated blueprint and has no dispatch or file-write port.
- The arithmetic grammar supplies a priced finite set of expressions at each typed hole. The postcondition and negative controls are separate inputs. A successful proof covers evaluation over the Cartesian product, with a missing-row control. A separate validation of the accepted arithmetic program uses the returned syntax directly, proves every intermediate result fits the safe integer range, and verifies the postcondition for every integer from −1,000,000 to 1,000,000. An off-by-one mutation yields a concrete counterexample. These checks are bounded to the stated domain. Requiring negative controls catches constant success, while the intended meaning of a specification remains the author's responsibility.
- The 20 runtime mutations exclude erased Boolean literal types. The initial run exposed two such changes. `erasure.ts` checks that they generate identical JavaScript and that both fail static checking. The runtime campaign fills those slots with executable changes. No runtime mutation from the initial 20 was dropped.

## Limits and evidence

The solver rebuilds the symbolic optimum per round and carries the learned constraints forward. Repeated rejections can still require exponential work. The 2,048-prefix ceiling is shared across rounds. It bounds neither the runtime of a trusted host checker nor receipt size. A host check must not depend on unversioned inputs, randomness, time or undeclared effects. Every application must authenticate the party providing the digest. A digest alone identifies content. The caller owns any durable writes and must check the revision at publication.

`check.ts` matches the live gate list against the receipt, verifies hashes of the recorded rows and retained logs, recomputes the medians, checks the prior-art scope and exercises omission, duplicate, failure and extra-observation controls. Giving it the original capture directory checks every raw log hash, including the large local suite and targeted test runs. The browser and research logs are included here. The Lion proof certifies closure of the stated observations. It cannot authenticate a transcript or replace rerunning its commands.
