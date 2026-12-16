# What can an explanation prove about an optimum?

**GF.SUPPORTS** · [The public fault](../optima/report.md) · [Explanation calculus](../conflict/report.md) · [All studies](../parity/report.md)

Suppose a question can be answered by supplying A alone or by supplying both B and C. A person who knows which sets of facts suffice also knows how to compare that question's price with any other question's price, for **every nonnegative price schedule**, if a fact is paid for once. This supplies a different way to check the rule shared by a planner and a verifier.

## Law and limits

Take two families F and G of alternatives. Each alternative is a finite collection of ingredients. Whenever F works, G works exactly when every alternative of F contains some alternative of G. This is also equivalent to G meeting every price budget that F meets, at every price schedule. For one direction use nonnegativity and containment. For the converse take a failing alternative of F, make its members free and charge one everywhere else. G cannot meet the zero budget. With infinity elsewhere G becomes unattainable.

[Supports.lean](../../proofs/supports/Supports.lean) proves this for arbitrary families of finite lists, with repeat occurrences waived, via [the same containment relation](../../proofs/conflict/Conflict.lean). It gives a parametric comparison under explicit ordered addition assumptions, instantiates it at natural prices with infinity, and constructs a separating support for listed families. It verifies a mathematical characterization. It assumes neither an exhaustive bound on the number of families nor a particular price sample. It does not verify TypeScript or the JavaScript number model.

- At prices 1 and 2 the bills x+x+y and x+y+y cost 4 and 5. Interchanging prices reverses the preference while the set of required ingredients is unchanged. Reject double charges or count multiplicity.
- At price zero for y the alternatives {x} and {x,y} tie. Minimal sets suffice to calculate price. Discarding the second alternative loses an answer. Keep the original alternatives available to answer a question about ties.
- On four variables, {d} and a choice of {d} or {a,b,c} always select d for prices in {1,2}. At prices (1,1,1,4) their cheapest choices differ. Testing more small prices alone cannot justify an unrestricted conclusion.

[Jukna, lemma 9 and remark 10](https://web.vu.lt/mif/s.jukna/ftp/tropical-manuscript.pdf#page=8) identified the role of multilinear minimal monomials. [Grädel, Lücking and Naaf, definition 4.5 and theorem 4.6](https://lmcs.episciences.org/13205/pdf#page=10) and [Dannert et al., definitions 13 and 15 and theorem 17](https://drops.dagstuhl.de/storage/00lipics/lipics-vol183-csl2021/LIPIcs.CSL.2021.17/LIPIcs.CSL.2021.17.pdf#page=12) retain exponents for repeated uses. [Algebraic model counting](https://web.cs.ucla.edu/~guyvdb/papers/KimmigJAL16.pdf#page=14) motivates the separate neutral-element condition for omitted variables. The project database records the choice of price comparison over another order test. A shared calculation had admitted a wrong public plan. We predicted the set characterization, failure under repeated charges, missed ties when free ingredients are allowed, rejection of the known wrong plan's generator, exact full reconstruction and increased implementation cost.

## Tests against independent readings

[Direct enumeration](pairs.mjs) examined the 256 families of subsets of three ingredients. The 65,536 ordered pairs and 64 assignments of prices from zero, one, two and infinity gave 4,194,304 comparisons. The 20 distinct minimal families classified them without disagreement. There were 39,147 universal comparisons and 26,389 separations, each witnessed by both price constructions. Of 17,822 ordered pairs equal in price, all agreed on winners at positive finite prices in this experiment, including the 330 tied family and price cases. Only 256 pairs agreed on every tie with zero prices included. Absorption lost ties on 3,956 of the 16,384 individual family and price cases. The proof runner checked 16 axiom-free results and rejected 18 typed changes.

[The independent reader](reader.mjs) examines the actual emitted TypeScript. For a binary edit the permitted alternatives require the low child alone or the high child together with the edit. The reader interprets minimum as union and addition as product using the [existing explanation code](../conflict/language.mjs). It compares both directions of containment. It checks both winner predicates separately and requires the original visit order. The rest of each parsed module is fixed by a digest, ignoring parentheses and layout. The full byte check still covers the whole package. The reader is deliberately restricted. It can reject an equivalent formulation outside that grammar. It trusts parsing, context fingerprints, the stated alternatives, the numeric domain and the interpretation of the admitted expressions.

| [Independent challenges](challenges.mjs) | Count |
|---|---:|
| Accepted original and harmless rewrites | 8 |
| Rejected altered context | 24 |
| Rejected outside the admitted grammar | 5 |
| Rejected repeated charge | 2 |
| Rejected changed price | 8 |
| Rejected different visit order | 1 |
| Rejected changed tie policy | 3 |

All 51 matched the prior labels. The shared wrong preference lies outside the grammar. To test the arithmetic itself [additional controls](controls.mjs) remove the price or transfer it to the wrong child inside the admitted grammar, in each module and in both. All six fail. Reordered pure arithmetic passes. A missing module fails. The standalone generator emitted the exact two damaged files and failed its mandatory readback check. With the repair the process exited successfully. The full [package proof](../parity/report.md#what-the-package-proof-means) again covers 413 inputs and 469 built files, including all 57 published entries. The six examples and earlier public boundary probes agreed.

## What to retain

Adding a second copy of the recurrence would preserve the shared defect. The independent interpretation covers a small calculation and makes the assumptions testable. It adds 1,310 authored syntax nodes, 6,398 bytes and 62 sites over GF.OPTIMA. The result is 562,007 nodes, 4,671,176 bytes and 24,965 sites, or 562,109 nodes and 24,997 sites on the stricter count. Charging the unused remainder of the full explanation and game modules would add another 674 nodes. One-time migration takes 398 nodes and 2,387 bytes. This is a build cost. The runtime, public forms and user obligations remain unchanged. Keep the independent fault as a control and test a larger change to the public language before judging simplicity.

```sh
bun .lion/research/supports/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/supports/vitest.config.mjs
```
