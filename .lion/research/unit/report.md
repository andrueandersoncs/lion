# One executable assembled from four derivations

**GF.UNIT.** The complete executable retains the existing Lion API and its implementation costs have been measured on the entire package. The four changes work together. There is no demonstrated overall simplification yet. All production sources stay unchanged.

## Run it

Use the toolchain in the [parent report](../parity/report.md#evidence-and-replay). From the repository root, this builds in a private directory and evaluates a query. The result is an empty list because the hypothetical edit removes the only source.

```sh
bun .lion/research/unit/run.mjs '["begin",["relation","source",["name"]],["fact",["source","Alice"]],["assuming",["retract",["source","Alice"]],["query",["source","?name"]]]]'
```

To inspect, change and regenerate the new implementation in a separate directory, use these commands. The target of each compilation must be fresh. The one-time [migration](materialize.mjs) consumes the earlier host. Subsequent compilations from the emitted source use only Bun, TypeScript and Lean. Building the resulting core package additionally needs the existing build tools and runtime dependencies.

```sh
scratch=$(mktemp -d)
bun .lion/research/unit/system.mjs emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./compile.mjs "$scratch/second"
diff -qr "$scratch/lion/core" "$scratch/second"
bun .lion/research/unit/verify.mjs
```

## How the parts compose

A separate local proof can succeed even if a later generator silently overwrites its contribution. [Compositional CompCert](https://www.cs.cmu.edu/~15811/papers/compcomp.pdf#page=1) motivates testing contracts across the actual linkage boundary. Here the argument uses exact substitution of the final complete package, with no transfer of a theorem about C to Lion.

* The editable program contains 168 ordinary host modules and four partial modules in the question language. The compiler reconstructs each chain using first acceptance or the last exact reply. It resolves question operators in the partial modules before filling their remaining slots.
* A single set of 31 declarations supplies registrations. The Lean demand program specializes five logical operations in the same implementation. Three invariant declarations supply search, replay, certificate fields and phase dispatch.
* The remaining 241 package inputs include data, extracted modules, configuration and tests. The 47 verified targets remain in this part. Their specifications, libraries and compilers are included in the cost. The unchanged extraction toolchain remains necessary for changing those specifications. Most operational algorithms are inherited.
* [The compiler](compile.mjs) receives a 421-file source distribution. Only TypeScript is linked at source generation time. The missing original modules cannot be imported from that directory. The first attempt created the destination before requesting an exclusive copy. The copy now creates that fresh destination itself. Generated files require exclusive writes.
* [The system check](system.mjs) alters the dispatch, swaps two serialized profiles after proof, changes an ordered policy and inverts an invariant implication. Exactly the intended four source files change. Restoring all four recovers the entire original tree. The 413 inputs are compared before the paired build can fill any missing file. The pinned compiler yields all 469 files byte for byte, including all published declarations. For a fixed context the argument applies to programs of arbitrary size, client composition, host callbacks and nonterminating behavior by equality of the package, as detailed in [the preservation argument](../parity/report.md#what-the-package-proof-means).

## Workload comparison

[Two independent Bun processes](client.mjs) separately use the current and freshly generated packages, including the direct source import in the shipment adapter. Each reruns the same observations, finite candidate, four earlier ports, integrated grants and held-out museum study. All 14 full presets and 24 complete native refinement reports agree. The wider original suites check their original projections and obligations. No unsupported case of the finite prototype is promoted by this comparison.

| Task | Comparison against each complete build |
|---|---|
| Engineering impact | 26 graphs |
| Shipment accounting | 72 split and filter combinations |
| Bisimulation | 2,352 pair decisions |
| Consensus | 24 projections, including 18 validated positive certificates |
| Grants | 421 families, stale evidence rejected |
| Museum | 531 small graphs, five fixtures and 3,107 enumerated permutations |

No user syntax, program size, solver, hypothesis, certificate or authority cost changes at runtime. Identical executable bytes give the same algorithms and operations under the same inputs. They do not imply identical wall time on different runs.

## Where the apparent saving went

[The independent counter](cost.mjs) maps each emitted module to its authoring input exactly once. On the same basis as the preceding studies the original has 580,803 TS/JSON nodes in 4,691,475 bytes. The combined design has 584,435 nodes in 4,734,773 bytes plus 372 lines and 13,128 bytes of Lean. It adds **3,632 nodes and 56,426 bytes**. The authorship count includes the compiler and templates. The separate migration, test harness and proof checker are excluded from both runtime implementations.

| Accounting convention | Reference | Candidate | Reduction |
|---|---:|---:|---:|
| Raw syntax branches | 16,011 | 12,005 | 4,006 |
| Charge 3,223 policies, three definitions and 34 hidden controls | 16,011 | 15,265 | 746 |
| Count one choice per homogeneous chain on both sides | 15,201 | 15,261 | −60 |
| Count each edge on both sides | 16,011 | 16,071 | −60 |

The raw figure crosses a provisional quarter by three sites. It would credit moving a policy into an argument as though the choice had vanished. Charging each question only on the new side is also asymmetric. The two symmetric conventions both give 60 more sites. None measures independent semantic rules directly. The transformations improve the consistency of some decisions. Claiming global simplification from their syntax would be unjustified.
