# What can a successful test decide for the rest of a program?

**GF.COMMIT** · [Whole comparison](../parity/report.md) · [Executable rule](law.mjs) · [Compiler](compile.mjs) · [Lean](../../proofs/commit/Commit.lean) · [Evidence](verify.mjs)

The first successful test determines which action runs even when that action fails. Consider a fast filter in [Lion’s model](../../../packages/core/src/logic/model.ts#L2145). If it is unavailable, try the general algorithm. If it successfully returns zero rows, the answer is empty. If it reports an error, propagate that error. Retrying either of the last two outcomes would run a computation the caller never requested.

This distinction also explains a limit of the new implementation. A transfer of control can be shared between a date parser and a selector. Their policies for returning null still have different reasons to change.

## One executable definition

A rule gives a test and an exit. Its operands are pending computations in the original lexical scope, including any returned payload. Read a row in order. On a negative reply carry the resulting state into the next row. On a positive reply evaluate just the selected action. A later failure cannot retry a different row. If no row passes, continue after the group. Preserve an interruption during a test or action. Construct a fresh empty array only upon reaching that action.

This is how the planning [lineage](../../../packages/core/src/modules/planning/lineage.ts) code looks in the new implementation. The compiler sees a statement with two rows of three arguments.

```js
$endReturnEqual(form, "not", inspect(parts[0], true), form, "exists", inspect(parts[1], negative));
```

The rule has test `===` and exit `return`. The two requests to read `form` are separate, just as they would be for a getter. Success in the first row makes the second test unreachable. The [compiler](compile.mjs) specializes the rule directly in place.

```js
if (form === "not") {
  return inspect(parts[0], true);
}
if (form === "exists") {
  return inspect(parts[1], negative);
}
```

A [direct interpretation](law.mjs) applies the same row decomposition to delayed operands. It returns the exit kind and value, or runs the caller’s continuation. This is authoring syntax for the implementation. Public programs, evidence, work charges, solvers, callbacks and both existing compiler algorithms remain in the system. The full runtime executes the specialized statements. The direct rule interpreter is also charged.

## Why this question

[GF.BRANCH](../branch/report.md) got a reduction of 7,403 sites or 3,061 depending on whether every guarded application carried another choice. [GF.RESIDUAL](../residual/report.md) kept each open branch in the price. [GF.EVOLUTION](../evolution/report.md) exhibited a mistake missed when an independent compiler was removed. The comparison here starts with the latter check present and the residual implementation in full. Tests that only ask about ordinary successful calls cannot discriminate a shared exit from a renamed operator.

* [Bravenboer and colleagues, §3.3](https://ics-archive.science.uu.nl/research/techreps/repo/CS-2005/2005-005.pdf#page=19) distinguish committing after guard success from retry after the selected branch fails. Here the residual state includes observable effects of every guard.
* [Bahr and Hutton, equation 10](https://people.cs.nott.ac.uk/pszgmh/ccc.pdf#page=22) pass separate success and failure continuations to a compiler. A negative reply in Lion can continue to the next test. An exception bypasses that continuation.
* [Griswold and Griswold, The Icon Programming Language](https://ftp.fr.openbsd.org/pub/OpenBSD/distfiles/lb2up.pdf#page=21) distinguish producing no answer from the value of a successful answer. Their generators can resume. A committed action here ends this choice.
* [Graf and colleagues, §3.1](https://www.microsoft.com/en-us/research/wp-content/uploads/2020/03/lyg.pdf#page=9) use guard trees to unify different tests. Host effects prevent assuming that the same written test always gives the same answer.
* [Shahin and Chechik, definition 5.1](https://arxiv.org/pdf/2010.00697#page=16) require projection to recover the ordinary computation in each configuration. Applying this to edits across worlds also needs an account of host effects, order and budget. The [previous attempt](../family/report.md) changed a planner limit. This experiment specializes before any user computation.

The recorded predictions required over 100 branches in at least ten modules, some groups with several rows, use in solver and proof, preservation of the complete package and clients, a changed public result under an altered rule, and lower site and syntax counts than the residual program while falling short of a quarter on the conservative count. All eleven recorded outcomes agreed with the forecasts. The actual cross-domain effect below guides the next comparison.

## Evidence and limits

[Eleven Lean declarations](../../proofs/commit/Commit.lean) use no axioms. The semantics of a finite list of guards agrees with first finding the selected role and then interpreting that one statement. The law for appending more rules and the law for composing a continuation hold under arbitrary deterministic state, including traces. Errors, blockage and suspension have distinct outcomes. A downstream miss cannot activate the guard fallback. The [audit](audit.mjs) rejects 22 type-preserving alterations. This does not verify TypeScript parsing, captured dynamic scope, resumption, an unlimited native stack or an arbitrary JavaScript implementation.

* The [independent reader](count.mjs) found 1,607 converted branches, 1,484 calls, 3,996 supplied operands, 80 groups of multiple rows and 24 rule definitions in 136 of 199 TypeScript modules. It matches every operand, checks unchanged spans and accounts for all calls to the previous expression library. Only terminal block members matching the exact statement grammar are eligible. An expression with an inner exit retains that inner program. The migration prefers innermost eligible groups. It preserves original text when a form is ineligible. The authoring language reserves the exit prefix and forbids binding `undefined`, which the direct interpreter treats as a constant.
* The [runtime oracle](controls.mjs) compares 80 combinations of predicates and exits with independently constructed JavaScript, including 240 baseline cases and 736 interrupted executions. A second read returning the same Boolean still changes the trace. An incorrect retry throws 1 after the first row threw false. The seven properties across the interpreter, compiler and counter ran 3,000 trials each.
* [Four fresh processes](clients.mjs) test a date, the earlier bid query and ordinary addition. Parsing the second day of 1970 gives 86,400,000 milliseconds. The winners are V4 and V1. Reversing the equality guard only in the time module returns null for the date and leaves the winners intact. Reversing it at the shared definition changes six branches in four modules. Now both winners are null too. Addition still returns 5. These are temporary executable perturbations, without a claim that every perturbed source passes static type checking.
* [The full build](system.mjs) compares all 497 restored inputs, including the 413 core files. All 469 files after building match byte for byte, including all 57 published files. The [fixed-context proof](../parity/report.md#what-the-package-proof-means) applies to the complete pinned core at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390` and identical inputs, host and dependencies. All six comparison tasks agree. A second build repeats the public limits of 1,346, 814 and 1,053 for planning, verifying and replaying the earlier example. The existing [capability inventory](../parity/coverage.json) still has 40 historical bundles without independent implementation credit. No new proof of the inherited solver or of those historical claims follows.

### Review and correction

The first run used 572,187 nodes, 24,892 sites with open responses charged, 25,537 with every exit charged and 4,727,665 bytes. On review a missing exit field selected the named return of undefined because a host property lookup converts its key to a string. A Boolean false also selected the string named false. A break outside a loop or switch survived parsing. None of those cases occurs in the pinned installation. The new property failed before the repair. It checks malformed roles, loops, switches and attempts to jump out of a nested function. The compiler now checks lexical targets and the interpreter requires string labels. These checks add 130 nodes, 19 sites and 753 bytes. The table below includes them. The direct interpreter assumes ordinary unmodified host primitives. The source adapter checks the specified exit syntax and its context. Full TypeScript validation of an edited program remains a separate obligation.

## What the comparison pays for

| Authored scope | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Original | 580,803 | 29,310 | 4,691,475 |
| Residual program with both compilers | 574,530 | 25,475 | 4,740,166 |
| Committed exits with all open responses charged | 572,317 | 24,911 | 4,728,418 |
| Charge every converted branch separately instead | 572,317 | 25,556 | 4,728,418 |

The implementation removes 3,214 explicit occurrences, charges 1,484 calls, 96 header, test, branch and exit choices, and 108 additional compiler and primitive sites. That gives 23,949 before response choice. Add 962 open payload positions to obtain 24,911. Charging all 1,607 exits instead adds 81 sites relative to the residual program. Charging all 3,996 additional argument positions instead gives 27,945. Most operands already existed. The one-time selection and migration count separately at 4,393 nodes, 184 sites and 19,964 bytes. The new proof is 232 lines and 8,173 bytes. All 52 specifications and the existing 328 proof obligations are retained. There is no claimed speedup or reduction in the number of public forms.

The shared control law is justified. The independent choices made by the date parser and the selector remain. A useful stronger method must identify a condition that actually **should** change all its consumers together, and preserve unrelated decisions under that change. Function-call helpers in a native implementation must be allowed the same opportunity to share work. A helper around these particular branches would have to preserve early returns, lexical control targets, delayed payloads and observable callback frames.

## Reproduce

Use the built pinned repository, Bun 1.4.3, Node 26.7.0 and Lean 4.21.0. The second command runs the complete comparison. The remaining commands produce a separate editable checkout of the design and regenerate from that source alone.

```sh
d=.lion/research/commit
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["time/parse","1970-01-02T00:00:00.000Z"]'
```
