# Which question did the evidence answer?

**GF.AUTH** · All 27 proof kinds have public examples. For 26 a witness is accepted in isolation. An accepted proof can still fail to justify a changed statement.

## From receipt to authority

A user relying on a proof cares about a statement in the intended world. The checker can see only some parts of that world, the claim and the witness. Write L for accepting the supplied evidence locally, O for what else the checker observes, and R for what must actually follow. For a request x the strongest permission compatible with these observations is

```
L(x) and for every y, if L(y) and O(y) = O(x), then R(y).
```

A permission is safe when it implies R. It respects the observations when locally accepted inputs with the same observation get the same decision. Any safe permission subject to these conditions implies the displayed test. A single accepting input with a false consequence prevents authorization of the entire group. The requirement of local acceptance also rules out approvals from empty evidence. This is the same guarantee over possible replies as in [the original interaction study](../behaviour/unified.md). One may choose the hidden compatible input as the successor and disclose only its common observation.

The receiving policy in [Necula's proof-carrying code](https://homes.cs.washington.edu/~mernst/teaching/6.893/readings/necula-popl97.pdf#page=1) motivates fixing the intended claim independently of the sender. The separate witnesses for solver steps in [Armand and colleagues](https://www.lix.polytechnique.fr/~keller/Documents-recherche/Publications/cpp11.pdf#page=1) illustrate how a proof checker can combine different kinds of evidence. For Lion, changing the presentation of a liveness report could rule out a single inconsistency. Checking all current routes answers the broader question of what a positive reply means to the receiving program.

[Lean](../../proofs/authority/Authority.lean) formalizes the rule and its transfer through a child. For each reachable child input, preserve **every** parent obligation leading there. Dropping a distinction at that boundary can invalidate a guarantee. [The executable operation](authority.mjs) assumes the caller has enumerated every relevant alternative and can determine R for each. Missing worlds make the guarantee conditional. This is a specification of authority and an executable finite decision procedure. A general implementation must still pay for obtaining and checking the alternatives.

## Observations in production Lion

[Two TypeScript dispatch maps](routes.mjs) supply the independent inventory. The [logical](logic.mjs), [transition](transitions.mjs) and [solver](theory.mjs) samples come from public calls. Each is serialized and quoted in a fresh evaluator. Several are child proofs. A second argument representing a producer's whole question may have no meaning for a child proof. Counts here describe these particular requests. A false answer for one claim does not establish absence of support for every possible claim.

| Test on each of 27 samples | True |
|---|---:|
| Direct, inside an ordinary success wrapper, or in a singleton array | 26 in each |
| One altered derivation, array containing that alteration, unregistered kind, or ambiguous wrapper | 0 in each |
| Vacuous flag at the root, in the wrapper, or in the child | 0 in each |
| Original claim argument, direct or after two wrappers | 4 in each |
| Altered claim argument, or original claim on a singleton array | 0 in each |
| Additional or replaced proved flag set to false on the kind itself | 17 |

The four matching second arguments were for calm, induction, optimize and dpll-t. The separate finite-exhaustion route declines an isolated witness. Its enclosing absence proof accepts the right statement and rejects both a changed claim and a change to the number of checked cases. Two positive producer replies failed serialized replay. One proves commutativity using a lambda for integer addition. The other uses a lemma excluding 3 from the pair 1 and 2 while proving that 4 is absent. Retain both as observable behaviors.

[Live replay](live.mjs) rejects the withdrawn fact directly and under two wrappers, a group and a conjunction. Reinsertion restores the original answers. Withdrawing only the second fact leaves the first proof valid and invalidates the conjunction. Both proofs pass in a fresh environment without this live relation. Replaying the saved premises and consulting a current database are distinct operations.

[Three closed experiments](contexts.mjs) compare the available observations.

* In four combinations of a present or withdrawn fact and a matching or substituted claim, only the pair of observations permits the intended request. Either alone admits an incompatible alternative.
* The solver proves that a square cannot be strictly negative. Replace only the formula with a non-strict inequality. Zero now satisfies it. Replaying the same derivation with the new matching label returns true. Fresh solving returns unknown on that inequality. In a separate example, relabeling an inner contradiction with the equality 1 = 1 passes even as a child of a symbolic liveness proof. The public solver itself reports the equality satisfiable. Matching a label is insufficient to establish the semantic link to the derivation.
* An extra edge permits an infinite wait. The original liveness report still checks in isolation and the actual new graph has a negative answer. A client who cannot tell these graphs apart cannot rely on that proof for both.

The raw checker result is part of parity. Safety for an intended action needs a separate argument. The experiments retain every specialized checker in the implementation cost. They give no reduction for replacing these checkers by a single Boolean interface. Production is unchanged.

## Replay

Use the [pinned environment](../parity/report.md#evidence-and-replay) from the repository root.

```sh
d=.lion/research/authority
bun "$d/routes.mjs"
bun "$d/live.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

Three properties compare the rule against all sixteen binary policies on four signals, test nested damaged witnesses and vary the live database. The complete replay retains the actual witnesses, damaged inputs and observations for inspection.
