# One rule to compute and check an answer

**GF.BALANCE** · One step both derives and checks the answer to a finite set of rules. Computing repeats the step until nothing changes. Checking applies it just once to an offered answer. There is only one answer that can pass for the supplied rules, down to both numbers for each atom. Even an untrusted search can supply it.

[Executable rule](balance.mjs) · [Proof of uniqueness](../../proofs/balance/Unique.lean) · [Independent challenge](challenge.mjs) · [Measured applications](prices.mjs)

## Why this question

[GF.RANK](../rank/report.md) needed to distinguish a false self-supporting claim from an undecided one. It used a second acceptance condition, including an independent ordering of denials. The checker did not need the solver but both had to describe what counted as a reason. A separate graph application would still have had to decide how to verify the result. Compressing the world representation leaves the same question. The two loops can distinguish among a wrong fixed value, several correct encodings and exactly one correct encoding before extending any caller.

[Chatterjee and colleagues, definition 1 and lemma 1](https://publications.rwth-aachen.de/record/1005904/files/1005904.pdf#page=6) give uniqueness for a positive distance operator. [Rondogiannis and Wadge, pp. 1–3](https://arxiv.org/pdf/cs/0306017) collapse a minimum model with infinitely many strengths of truth and falsity into three verdicts. Existence of a minimum alone cannot exclude another fixed answer. [Mamouras, first page](https://kmamouras.github.io/other/lics2012.pdf) discusses the difference between obtaining canonical values and strategies in games. [Jurdziński, definitions 3 and 6](https://www.dcs.warwick.ac.uk/~mju/Papers/Jur00-STACS.pdf) assigns strict progress to certain comparisons. Here the experiment puts the progress into a finite numerical value. It does not address general parity games.

[The predictions](../parity/prior-art.md#gfbalance) require exact previous costs after decoding, one fixed table, a counterexample when the interval shrinks or the step disappears, the previous public results, independent mathematical checks and strictly smaller implementations on both comparisons. The last two size predictions failed. This is a finite reduction, with no claim of package equivalence.

## What disappeared

For n atoms take B = n+1. The first number P is the usual cost of establishing the atom. The second R is a raw denial cost. Its ordinary cost is the least integer at least R/B. All supplies of signed premises, including negation, use these two numbers.

1. To establish an atom, take the least expensive rule. A rule costs one more than its most expensive premise. Use P for a positive premise and the ordinary denial cost for a negative premise. Cap the result at B.
2. To refute the atom, every rule needs a blocker. The cost of opposing a positive premise is R. The cost of opposing a negative premise is B times P. For each rule take the cheapest blocker. Take the largest of these costs, then subtract one, stopping at zero.

Empty maxima give zero. Empty minima give the relevant ceiling B or B². Use a single simultaneous update. On a one-atom positive loop the only answer is [2,0], meaning false. A negative loop gives [2,3], meaning undecided after rounding the second number up to 2. The old test of supporting heights has disappeared. Progress still matters and is expressed by the final subtraction. A unique cost table can describe many equally good plans.

## Why the equation suffices

[Iteration](../../proofs/balance/Iterate.lean) starts at zero. [Each step](../../proofs/balance/Balance.lean) is monotone in both columns, bounded by B and B². Each change increases the sum of the entries, so at most n(B+B²) changing rounds suffice. This bound is larger than the previous 2nB. The checker compares both columns at every key. Omitting a key can hide a fault.

The difficult case is a denial whose cost would drop by one **ordinary** level after subtraction. Suppose the maximum of the cheapest blockers is dB+1. After subtraction there is an atom at dB. The value dB+1 lies inside a block, so only another raw denial could have supplied it. That atom needs a value dB+2, and so on through (d+1)B−1. There would have to be B distinct atoms among n. [The counting argument](../../proofs/balance/Gap.lean) rules this out even when the list contains repeated entries. [Projection](../../proofs/balance/Project.lean) proves every fixed pair satisfies the previous check after decoding, using B²−R as a derived height.

All accepted pairs therefore have the same P and ordinary denial cost. If their raw denials differed, the larger one would force a still larger disagreement at another denial. There is a ceiling. [Raw uniqueness](../../proofs/balance/Unique.lean) follows. The same file connects the computed pair to signed verdicts, public success, loss, minimum depth and membership of every cheapest tree under the complete grouped game assumptions. These theorems concern finite decoded inputs. The JavaScript version requires plain dense JSON arrays and a safely representable B². The comparison does not prove JavaScript execution, resource limits, source decoding or the correctness of hidden inputs.

## Attempts to break it

| Test | Observation |
|---|---|
| 1,024 two-atom rule sets, 1,600 raw pairs of rows per set | Lean, JavaScript and independent threshold tests agree on all 1,638,400 decisions. One acceptance per set, all with the prior costs |
| Narrower blocks of width n | One acceptance per set but 304 wrong projections. A chain from one fact exhausts the block |
| No final subtraction | 2,017 acceptances, 993 wrong. The positive loop admits all five possible raw values |
| Ordered triples of premises | 64 further sets, 102,400 checks, 64 acceptances |
| 512 varied programs | 4,592 single-coordinate corruptions rejected. Separate controls reject 24 malformed tables and 14 malformed programs |
| Native and independent application comparisons | 6,144 native queries, 15,360 common changes, 131,072 games and 25,386 ordered plans agree |
| Five Lean files | 38 axiom-free results. 31 type-preserving changes rejected |

The first audit only tried the file defining each operation. It accepted a wrong ceiling because the monotonicity proof there still holds. [The repaired audit](audit.mjs) compiles the dependent projection and iteration proofs as well and requires the same typed fault to fail. A common mistake in the single shared rule can still escape solver-versus-checker agreement. The independent threshold computation, earlier solver, native observations and the proofs serve as separate checks.

## Cost at equal observations

| Implementation | Clause nodes / sites / bytes | Combined nodes / sites / bytes |
|---|---:|---:|
| Original separate routines | 781 / 37 / 3,385 | 3,227 / 194 / 14,849 |
| Separate progress check | 799 / 65 / 3,212 | 3,637 / 252 / 16,337 |
| One shared step | 648 / 39 / 2,631 | 3,517 / 226 / 15,830 |

Charging rounding and checking matters. The combined program still has 290 more nodes and 32 more sites than the original. The new entry format saves some evidence space. The indexed example with 2^256 trees uses 64 bytes of internal evidence, down from 82 and initially 1,741, plus the same 320-byte external certificate. Twelve editable inputs require 409,765 bytes, down from 487,590 but still above 72,151. The change of format would require separate treatment for a caller that consumes the previous evidence. The comparison includes its own decoder and validates the raw evidence before reading signs or changes.

The same meaning of a public reply still appears in the game compiler, the price checker and the tree checker. They account for much of the remaining cost. Replacing all three by one trusted compiler could let it hide a missing reply. Require a fault that omits a mandatory child while retaining the supplied basis, and count the extra assumptions or independent checks needed to reject it.

## Replay

With the pinned dependencies and Lean 4.21.0 on PATH, run from the root

```sh
bun -e 'import {solve,check} from "./.lion/research/balance/balance.mjs"; for (const p of [[[[0]]], [[[-1]]]]) console.log(solve(p),check(p,[[2,3]]))'
LION_RUNS=3000 bun x vitest run --config .lion/research/balance/vitest.config.mjs
bun .lion/research/balance/verify.mjs
```

The first command prints the two answers and tests the same offered evidence on both bases. Only the second accepts it.
