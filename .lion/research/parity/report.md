# Full language preservation and implementation complexity

**S32 · GREENFIELD.1 remains open.** The user requires both a full parity proof and a substantially simpler implementation at that capability. The [previous finite fragment](../greenfield/report.md) provides examples and counterexamples. It cannot satisfy either requirement by itself.

[Prior work behind the parity experiments](prior-art.md) connects the assumptions and predictions to the actual tests. The later bibliography audit is separate from the hypotheses.

## What would make Lion substantially simpler?

**S33** asks what a reduction would mean. Begin with a programmer's question. If a decision already follows from a stated rule and the public inputs, a programmer should be able to predict it from that rule alone. An independent policy remains whenever two alternatives obey the proposed rule yet give different promised observations. Preserve such a pair as a test. When claiming a derivation, give the construction, a proof for its stated domain and an executable implementation that omits the separate policy.

For example, suppose a hidden bit can have either value. A command reveals it. A rule for naming the bit must cover the reply zero and the reply one. The two premises have immediate proofs by returning their respective values. That proof tree **is** the conditional program. If both replies become identical, the two premises become one asking for a single answer in a world that could still have either bit. No terminating proof exists. The same change must affect what can be asserted, the explanation, the available program and which proposed programs pass verification.

| Decision | What follows | What must still be specified |
|---|---|---|
| Which replies must a plan handle? | [Proof of an answer for every observable successor](../strategy/report.md) supplies a terminating program and its worst-case depth on finite games. | Which actions exist, what they reveal and which answers are acceptable. |
| What makes a plan optimal? | [All proofs at the least sufficient depth](../forest/report.md) include plans whose shorter branch takes an extra step. | The cost objective. Changing the price of information can change the choice. |
| Which facts would change the result? | [The same rule semantics](../signed/report.md) can be evaluated on every candidate successor world. | Which changes are permitted, how they compose, which must be shared and which ties matter. |
| Does a saved proof work here? | [A current check must carry the basis to dependent children](../judgment/report.md). | Which claim to check, the trusted primitives and who can authorize a change. |
| When does a runtime stop? | The [symbolic planner](../family/report.md) exposes a different exhaustion point even when it finds the same cheap repair. | The public charging and error rules remain observable. |

Require the reduction to matter across the language. Compare a single candidate on the independent inventory, including unsupported or unresolved entries. List each removed rule and its former callers, the new shared derivation, new exceptions and any new distinctions a programmer has to learn. Check that changing the common definition changes all affected uses and that no separate implementation survives in an adapter. Then compare the complete authored implementation, support libraries, host operations, proof obligations, client programs, runtime and search costs. A site count can detect some transfers and overlook others. The quarter benchmark below is an implementation diagnostic proposed in this study. It is neither a user decision nor sufficient evidence of conceptual simplification.

The best package reconstruction and the proofs in the first two rows are different artifacts. Their results cannot be joined into one claim. The [prior art index](prior-art.md) distinguishes earlier forecasts from subsequent source audits. The eight messages and two annotations for this discussion are linked by S31–S33. The private message archive is separate from the last sealed repository-wide worktree inventory.

## Conditions before measurement

The reference is the complete core package at 377bac0c42ec2cbccbf5e6eecebe6adaeceb6390, including the public subpaths, safe and unsafe environments, errors, callbacks, limits, dynamic evaluation, database transitions and all external interactions. Compare under the same compiler, paths, host, initial state and replies, including clock inputs. For nondeterminism compare sets of possible behaviors in both directions. Retain failed and nonterminating executions. Distinct runs on physical hardware can have different durations. Keep the surrounding clients unchanged.

For GF.EXACT, derive all special form registrations from a single declaration per form. Compare all resulting source and published files, including declarations. Test a wrong target that still has the expected name and arity. One differing byte rejects this proof route. No tolerance based on sampled calls. Charge the candidate for all common code and the generating program. Count handwritten and generated representations separately. Reference equality will not establish simplification. For an initial substantiality test require at least one quarter fewer independent choices across the complete language implementation and check the total cost including support code. This provisional threshold is an inference. Report raw differences and sensitivity, avoid credit for compression, metaprogramming alone or narrower contracts.

[CompCert's preservation statement](https://compcert.org/man/manual001.html) treats external behavior at the level of traces. Lion needs both directions to preserve possibilities and guarantees. [Refocusing](https://tidsskrift.dk/brics/article/view/21851) motivates seeking common control operations. [Library learning](https://arxiv.org/abs/2211.16605) accounts for definitions as well as uses. None implies that a smaller source spelling changes the independent rules of this language.

## Results so far

The same candidate has to meet both conditions. The earlier [six runnable comparisons](../greenfield/report.md#what-the-programs-promise) and [15-clause interpreter](../greenfield/language.mjs) remain a separate finite design. Its 1,976 combined task and library nodes exceeded the 1,283 in the corresponding Lion applications. No preservation result for the full package below extends the scope of that interpreter.

| Candidate | What determines the implementation | Full context | Cost consequence |
|---|---|---|---|
| GF.EXACT with GF.PIN | One declaration projects the registrations of 31 special forms. The remaining modules are shared. | Identical original and regenerated source and built package under the same fixed build inputs | 112 fewer authored TS/JSON nodes, four more control sites |
| GF.DEMAND | One request loop for five connectives and shared registration | **Fails** with an ordinary Lion Boolean as the observation | 165 fewer runtime nodes, 63 more authored even after dropping the discarded scaffold |
| GF.STAGE | Specialize the same law at build time while retaining the old calling convention | Identical package and unchanged sensitive callback on both tested hosts | 752 more authored nodes plus 372 lines of Lean |

These are three distinct experiments. The staged version realizes all programs by reconstructing the implementation of the current public package. It inherits the other modules, including the solver, database, proof checker and their limitations. This establishes preservation for that particular implementation. It provides no independent verification of those shared algorithms. None of the three removes an independent rule from the public programming contract.

### What the package proof means

Fix a module tree, its logical location, toolchain, external environment and a public context that uses the package, possibly through other packages. Given those inputs take the observation to be the set of all executions, including their intermediate observations, effects, failures, blocked and infinite histories. Substituting an equal tree keeps this set exactly equal. A context can first construct a larger context, so the substitution works under arbitrary composition. The argument also applies to the same compiler as a function into sets of possible artifacts. One particular pair of unpinned builds need not be equal.

[Behavior.lean](../../proofs/parity/Behavior.lean) gives the substitution theorem and, separately, a simulation account of finite and infinite behavior. A forward simulation can miss a new successful answer, a failure, blockage or divergence. The two directions together preserve the tests. [Compare.lean](../../proofs/parity/Compare.lean) checks the actual sorted relative paths and byte arrays by decidable equality. [The runner](exact.mjs) checks these independently with buffers, changes one final byte, requires rejection and restores it. The input side comes from an independent Git archive. The candidate [assembles](build.mjs) a partial replacement with the entire remaining implementation. The form and stage constructors do not read their replaced files. A swap of the and/or compile targets retaining arity fails the byte check.

The trusted boundary includes the file reads, compiler execution, Lean kernel and execution of its decision procedure. Equality is on code and data at a common logical root, with the same host inputs. It says nothing about different clock readings, provenance of two working directories, resource budgets that differ or concurrent edits. No formal JavaScript semantics or extraction correctness theorem is assumed to identify two *different* programs. The separate trace theorem alone cannot justify that step.

The [closure check](closure.mjs) starts from ten entry points and 360 runtime export occurrences. It checks 218 reachable TypeScript modules, four JSON files, 1,016 internal edges and 113 references to Effect. Negative tests cover eight faults including rebinding an export, an indirect loader, an unknown dependency and missing data. Both package trees have 413 input files and 469 files after building. The published subset has 57 entries including the manifest. The independent older audit covers 56 package subpaths, 918 export occurrences and 684 distinct package/name pairs. Its host file list changed from 438 to 444 with six additions and 17 changed contents since the historical revision. The old host evidence cannot establish those files' current correctness.

### Why the build is pinned

GF.EXACT predicted zero output differences. The [raw pairs](../../proofs/parity/default.jsonl) disagreed in one file once in four pairs of each kind, including unmodified against itself. GF.BUILD predicted four serial matches. [One of four](../../proofs/parity/serial.jsonl) matched in each group. The errors declaration was 244 or 234 bytes. Its two type qualifiers depended on the module list passed into the declaration plugin. [Reproducible Builds](https://reproducible-builds.org/docs/deterministic-build-systems/) motivates recording variable inputs independently of the change being tested.

[GF.PIN](compiler.mjs) supplies the observed missing facade only for that declaration and an empty module list, before rendering on **both** sides. No published files are rewritten. The complete 11,861,157 bytes agree with [an observed original](../../proofs/parity/builds.json). The pinned digest identifies that run. Comparing only the executable or ignoring types would miss an API change. The worktree compiler, source package and dependencies remain unmodified.

### The five connectives

[Skeletal Semantics](https://arxiv.org/abs/1809.09749) and [Abstracting Definitional Interpreters](https://arxiv.org/abs/1707.04755) suggest sharing sequencing while leaving explicit assumptions about each interpretation. [Wadler's monadic interpreter](https://plv.mpi-sws.org/plerg/papers/monads-for-fp.pdf#page=4) separates binding from the values passed to a continuation. Here a step requests operand i at the current depth. A reply contains a value and successor depth. Refusal, failure and suspension belong to the common handler. Keep symbolic values and original premise identities in order. Negate only the Boolean contribution of a negation or implication premise. A decisive Boolean can stop a closed computation. Once a symbolic goal is pending even a decisive Boolean may be needed as evidence, and a later invalid goal must still be observed. Neutral Booleans disappear only for the variadic connectives.

[Demand.lean](../../proofs/parity/Demand.lean) proves the old and new demand trees equal for all valid arities, arbitrary operand identities and replies and arbitrary successor depths. Its controls expose a skipped tail, lost premise or reversal. The [runtime](demand/goals.ts.txt) keeps a persistent reverse list, restoring order once to avoid repeated prefix copying. [Translation validation](https://xavierleroy.org/publi/validation-regalloc.pdf) motivates checking generated decisions, independently of the generator. GF.LINK [translates](demand/reflect.mjs) eight actual expression sites, pins the surrounding code and [checks the controls](../../proofs/parity/Reflect.lean.in) before induction. The argument assumes identical operand compilation, classification, construction and resumption. The full machine can expose additional interactions.

The isolated core suite initially missed an external billing fixture. Supplying the example from the same revision gave 1,144 passing tests. Ten properties run against a separately loaded package, including pending operands, mutable observations, errors, budgets and integrated programs. [A boundary probe](demand/probe.mjs) found matching outcomes at 16 lengths through 32,768 on each host. These are finite checks.

[The distinguishing program](demand/observer.mjs) is small.

```js
const inspect = () => /^\s*at scan \(/m.test(new Error().stack)
evalLionSync(["not", ["inspect"]], { environment: { inspect } })
```

It returns true on the reference and false on GF.DEMAND on Bun 1.4.3 and Node 26.7.0. The [public embedding API](../../../docs-model/pages/reference/typescript-api.json) accepts host functions. The host can generate different replies from the same function. An identical return from a callback that records the stack can still produce different effects. Raw error stack lengths also changed from 12 to 13 and 22 to 25. This last difference alone is weaker evidence than the change to a Lion value. Every trial compares the original twice, candidate twice and restored original once, with fresh processes and the same absolute package path.

[Partial evaluation](https://web.cs.ucla.edu/~palsberg/paper/popl18-full.pdf#page=1) and [program sketches](https://eecs.berkeley.edu/Pubs/TechRpts/2008/EECS-2008-176.pdf#page=6) motivated GF.STAGE. [Stage.lean](../../proofs/parity/Stage.lean) probes the demand law with a second symbolic operand to reveal retention. Five operators, first or later position, open or closed evidence and four kinds of reply give 80 cells. The theorem proves that replay works for all lengths, indices and accumulators. The extracted table gives 42 keep, eight drop, ten stop and 20 reject decisions. [The generator](stage/generate.mjs) specializes 17 expression sites from 14 slots. Frame shape, arities, evidence constructor, argument order and invalid handling are retained. The verifier independently checks serialization. All 480 single omissions, duplicates, action changes and bit changes fail. Reversing rows preserves all files. A consistent operator swap changes the output. Both observers now agree. This is a genuine derivation of the choices that vary with the law. Its fixed scaffolding is costly.

### Cost and selection

[The counter](cost.mjs) parses every non-test TS and JSON file under core/src. It replaces 47 generated targets by their specifications when measuring authorship, and includes 32 local extraction inputs following literal imports. The original narrower GF.EXACT count included just the compiler spec from that closure, giving 501,091 to 500,979 nodes. Including all 32 gives 580,803 to 580,691. The following comparisons use the larger basis. Syntax nodes are TypeScript parser nodes. Lines are physical. Control sites include branches, loops, catches, short circuits and optional access. Generator code, sketches, residual sources, explicit library code and solvers are charged. Lean lines and bytes are added separately, never converted to JS node counts.

| Authored implementation | TS/JSON nodes | TS/JSON control sites | All source bytes |
|---|---:|---:|---:|
| Reference | 580,803 | 16,011 | 4,691,475 |
| GF.EXACT | 580,691 | 16,015 | 4,689,940 |
| GF.STAGE | 581,555 | 16,030 | 4,708,107 |

GF.DEMAND costs 580,866 nodes for the retained context or 581,338 including the entire original module its procedure reads. Its emitted source falls from 460,295 to 460,130 nodes and 92,959 to 92,907 lines. Control count stays 14,277 and cognitive score 17,340. GF.EXACT and GF.STAGE have identical runtime instructions, public forms, trusted runtime operations, caller work, proof formats and search behavior to the reference. Their new cost falls at generation and verification time. Common build tooling, third party dependencies and the independent measurement harness are outside the authoring totals on both sides. GF.STAGE adds a build dependency on Lean. No runtime speed improvement is inferred.

[GF.REACH](reach.mjs) measures opportunity, **not** independent semantics. Among 14,277 runtime control sites, 4,278 fall in fifteen solver or proof files. Of 12,537 sites with a classified predicate, 768 directly test a public name, 6,867 repeat a predicate after local renaming and 2,241 repeat both predicate and immediate action. Even eliminating every repeated pair would touch under 16% of sites. A shared predicate can have opposite continuations. Replacing every spec and all extractor inputs at zero cost removes only 139,540 authored nodes, or 24.02%. These screens motivate cross-module changes. No node or site count by itself establishes that an independent rule disappeared.

### Can optional answers determine what to do next?

The [synthesis work on refinement types](https://cseweb.ucsd.edu/~npolikarpova/publications/pldi16.pdf#page=10) needs constraints on the meaning of a value. [Bidirectional tree transformations](https://www.cis.upenn.edu/~bcpierce/papers/lenses-full.pdf#page=6) require that the hidden information suffice to recover a source. [GF.PARTIAL](partial.mjs) asks how much information a producer type could supply. A forecast that even a generous count would fall short of a quarter failed. There were 2,110 direct comparisons, 821 defaults and 586 optional selections, totalling 3,517 sites. Including another 889 enclosing tests gives 4,406. Some are in nested callbacks. No elimination is credited for containing another decision.

The solver normalizes both equations and inequalities. Both consumers abort on false and omit undefined. With a useful result, one substitutes and the other keeps a constraint. After fixing other inputs, both stripVar and mergeWitnessMaps map optional assignments to optional assignments. On a missing assignment one propagates absence, the other returns the second witness. Changing either an omission into an abort or an available witness into a missing witness fails. The policy must come from the question asked of the result.

The first GF.LINK checker accepted a second isGoal call, a premature value test and an out-of-scope variable masked by a false conjunction. Classification can have an observable effect through a host prototype lookup. The revised check fixes the single classification site and checks declaration order before proof. All 28 unsafe substitutions are rejected. The isolated property run at 3,000 trials per main property covers 11 such properties and 300 integrated trials. Two of these properties test the generated table and independent changes to its roles.

## Decisions recorded in Lion

**Keep the full package comparison as a gate.** An unchanged sample cannot exclude behavior outside that sample. Comparing the complete package is sufficient for a fixed-context preservation proof. Cost can rise and shared defects can survive. Account for retained modules and generation separately, use independent observers and require the same implementation to demonstrate both results. The observation model and provisional threshold are inferred, and production adoption remains outside this work.

| Study | Claim in the project database |
|---|---|
| GF.EXACT | Compare both source and product on every replay. |
| GF.BUILD | Retain full input equality and separate it from comparing two runs of the build. |
| GF.REACH | A common test can have different effects. |
| GF.PIN | The build with its recorded module input matches the complete earlier package. |
| GF.DEMAND | One rule preserves every request to evaluate an argument in the model for all five operations. |
| GF.LINK | The five rules agree on every combination of the values their conditions read. |
| GF.STAGE | The new code produces the entire original package and preserves both observed host results. |
| GF.PARTIAL | The same type allows different behavior when a result is missing. |

### GF.CLAUSE across all handwritten core modules

[Ordered guard trees](https://www.microsoft.com/en-us/research/wp-content/uploads/2020/03/lower-your-guards-icfp20.pdf#page=1) suggest one ordered interpretation for several surface constructs. [Guarded commands](https://www.cs.utexas.edu/~EWD/transcriptions/EWD04xx/EWD472.html) also permit a choice between enabled guards. For Lion, swapping enabled alternatives can change the answer representative or reach a failing effect.

One ordered question determines every choice in a group of tests. The [authoring language](clause/language.mjs) requests each expression in order until the first accepted reply. If none passes, it returns the very last reply, including its identity. For example, the expression `$ask(present,lookup(x), parent?.query(x), defaults(x))` asks for the first non-null, defined answer. No callback runs for a skipped operand. The other two policies ask for a falsy or truthy value. The current notation is an implementation language for Lion. Public programs stay unchanged. [Clause.lean](../../proofs/parity/Clause.lean) proves exact request trees for arbitrary nonempty sequences and stable pure classifications. It distinguishes returning null versus undefined, effects, identity and policy. The [migration and compiler check](clause.mjs) additionally checks 3,000 actual answer and effect traces, rejects four malformed programs and reconstructs the complete package.

The generator reads only the migrated program. The one-time migration reads the original implementation and retains every original operand in order. Both directions are included in the cost of the language. The compiler checks a canonical round trip, rejecting ambiguous groupings. An initial accounting comparison omitted the three files owned by the other studies from the host subtotal. Restoring all three recovers the independent 13,481 handwritten control sites.

All 172 handwritten runtime TypeScript files round trip through the language. Among 4,042 edge operators, there are 3,232 groups, 2,669 of them binary. The 563 longer questions save 810 local edge selections. Charging 3,232 policies, three policy definitions and 12 generator branches gives 15,216 control specifications, down 795 from 16,011 (4.97%). Nodes rise by 2,140 and bytes by 35,934. This counts authored sites. Existing authors can already regard a chain as one decision. Counting that way would eliminate the apparent gain. Tests changing the first result show that one cannot simply drop the policy. There is no corresponding reduction in user obligations. The separate compiler and types still have to be understood.

```sh
d=.lion/research/parity
scratch=$(mktemp -d)
bun "$d/clause.mjs" emit "$scratch/questions"
bun "$d/clause.mjs" compile "$scratch/questions" "$scratch/host"
bun "$d/clause.mjs"
```

The first two commands expose editable question programs and regenerate source in a new directory. The final command compares a complete build, including the unchanged data, extracted code, configuration and declarations. The original and reconstructed packages have the same public syntax, library, solver, behavior, complexity of executed code and proof requirements.

**Correction to the first trial.** A group can parse and still fail when run. Four combinations of Boolean short circuits and an unparenthesized nullish fallback passed the TypeScript parser but produced invalid JavaScript. The [property suite](clause.test.mjs) varies the outer and inner policy and side. The compiler now checks the boundary between operator families. It rejects those four errors while preserving every source file. The two new checks change the total to 15,218, a net saving of **793 sites (4.95%)**, with 2,183 extra nodes and 36,369 extra bytes. This supersedes the earlier 795-site trial. The original corpus digest stayed fixed.

### GF.CONTRACT and the missing choices

A unique local choice need not determine a unique program. [TypeScript control flow analysis](https://www.typescriptlang.org/docs/handbook/2/narrowing) can narrow a value following an earlier test. Unlike an explicit [refinement specification](https://cseweb.ucsd.edu/~npolikarpova/publications/pldi16.pdf), those constraints need not distinguish outcomes of the same type. [The experiment](contract.mjs) held all other policies fixed, parenthesized operands, and tested all three options at every group. Each variant lives inside a copy of the enclosing declaration in the same module. Only diagnostics local to that declaration count. This deliberately omits effects on other clients.

Two initial option checks failed when declaration-map settings lost their project context. Passing the complete config with its original filename resolved these. Original policies then failed in 49 cloned declaration contexts. Classes may have distinct private identity when copied. For every such context we retried all three options by replacing the declaration in its real file in an in-memory language service. All 49 original policies then passed. Do not infer that every affected diagnostic was caused by private identity.

| Original question | Only one accepted | Several accepted |
|---|---:|---:|
| First falsy | 657 | 765 |
| First truthy | 439 | 633 |
| First present | 0 | 738 |
| All | 1,096 | 2,136 |

For example, narrowing can require the first half of a conjunction before a string operation. Choosing whether to replace a false value by a default can be left open by the type. A second control requires a pair of equal Boolean literals. In each position the question chooses between false and true. Starting at true/true, both individual flips fail and both flips together pass. These nine combinations bring the first run to 9,705 checks, plus 147 retries. The 1,096 isolated successes supply **no joint recovery credit**.

[Choice.lean](../../proofs/parity/Choice.lean) proves an exact criterion. With the residual program and its obligations fixed, an author must disclose enough choices to differ from every alternative accepted assignment in at least one disclosed position, and the intended assignment must itself be accepted. This is a hitting set. For minimum cost, exhibit a still compatible alternative for every cheaper disclosure. The single-coordinate test suffices if every changed coordinate of an admissible variant can occur alone against the original while retaining admissibility. The equal-pair example lacks that property. Even perfect use of all 1,096 local choices plus the 793 grouping savings would reach only 1,889 of the 16,011 charged sites. This screen cannot establish a quarter reduction.

## Evidence and replay

[Coverage](coverage.json) joins the independent 1,668 identities by area, name and source. GF.STAGE has 625 inherited core observations, 47 generated core outputs, 956 observations involving an external client or host, and 40 broad audit claims with no independent implementation credit. In particular, registration of 26 forms and the additional five staged operand rules are partial derivations. Nine excluded unsafe bindings and an explicitly rejecting proof kind stay visible. The [audit](coverage.mjs) rejects six incorrect matrices and seven substituted proof receipts. It checks current package coverage separately from old capability evidence.

From a built checkout with the recorded Git history, Bun 1.4.3, Node 26.7.0 and Lean 4.21.0 on PATH, run these from the repository root.

```sh
d=.lion/research/parity
bun "$d/verify.mjs"
LION_RUNS=3000 bun "$d/demand/run.mjs" test
bun "$d/demand/run.mjs" suite
bun "$d/demand/probe.mjs"
bun .lion/research/greenfield/verify.mjs
bun run packages/cli/src/bin.ts --read-only -e "$(cat .lion/proofs/parity/evidence.lion.json)"
```

The property command runs 16 properties at 3,000 trials and 300 integrated cases, 48,300 trials total. The deliberately nondeterministic raw build studies run separately with `bun .lion/research/parity/repeat.mjs` and `RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=1 bun .lion/research/parity/repeat.mjs`. Fresh frequencies may differ. The deterministic [verifier](verify.mjs) checks the original trials and replays the pinned builds. [Transcript](../../proofs/parity/transcript.jsonl) and [log](../../proofs/parity/evidence.log) bind inputs and outputs. The [Lion proof](../../proofs/parity/evidence.lion.json) verifies the assessment on that basis. Missing, inconsistent, stale or substituted evidence must fail. None of the current candidates earns a completion certificate.

## Proof search and replay

The same rule supplies the search for a counterexample and the test of a supplied certificate. [GF.MODE](../mode/report.md) generated the three finite invariant phases from the implications over a state graph. The complete package matched under the pinned build. The program author specifies each implication once. Search and replay shared the same wrong conclusion in 84 cases after a change to one obligation, so the external oracle still matters. [The proof](../../proofs/mode/Invariant.lean) establishes safety along every finite path of the supplied graph. Its authority cannot extend to a different graph. The implementation adds 346 syntax nodes while removing 15 control sites. That is a local gain in consistency with a cost in source size.

## The 40 historical sections

Inventory entries can combine current operations and older proposals. [A second pass](../atlas-parity/facets.json) accounts for all 40 bundles without turning descriptions into delivered capabilities. It assigns 24 primarily to core, ten to surrounding clients, four to governance and two to workflows without substantiated endpoints. Those two concern the advertised vector search with object storage and the ingestion of prose citations. Of 101 path citations, 54 resolve in core, 31 outside it, three have counterparts under other packages, and 13 lack evidenced counterparts. Seventeen of the 237 historical symbol occurrences have no matched route. The original coverage table keeps these broad sections distinct from current executable operations. [The checker](../atlas-parity/check.mjs) binds the fixed revisions and tests nine kinds of damage. There is no language feature credit for an absent historical endpoint. All existing functions of the exact package remain available under the same public imports.

## Combined implementation

One implementation with all four changes builds the same package and passes all six examples. [GF.UNIT](../unit/report.md) rebuilds from its own 421 inputs after removing access to the original sources. It checks that changing each of the four rules changes the intended file. All 469 final files match. Both symmetric counts of authored control add 60 sites. Counting raw branches alone would show a spurious saving of 4,006 sites. The generator adds 3,632 syntax nodes plus 372 lines of Lean to the baseline. The cost of the shared code still dominates.

## Incremental answers and evidence

The first changed read gives each changed path once. [GF.DELTA](../delta/report.md) derives updates from the same dependent questions that produce the answer and its evidence. Signed updates agreed with all 2,112 observed changes at the production reader. A further 136,000 changes agreed with independent enumeration, including negative observations. Reversing the owner changes 1,344 attributions. Omitting the guard adds 1,856 repeated paths.

The same paths give both orders when each change runs in sequence. [GF.ORDER](../delta/report.md#public-order) reproduced 240 complete transitions including previews, restoration and committed row order. Combining edits into a batch failed 35 times. The proof of signed changes alone cannot justify replacing the exposed order. The finite implementation and its programs cost 1,375 nodes. It replaces no full module yet.

## Whole-program inference

Together the type checks reject 4490 possible changes. [GF.CONSUMER](../consumer/report.md) adds 3,394 rejected changes to the 1,096 individually constrained chain policies. That result exceeds the forecast ceiling. It gives no joint recovery guarantee.

The compiler restores all 586 optional operations with 153 explicit corrections. [GF.INFER](../consumer/report.md#one-compiler-for-the-whole-program) eliminates the original optional operators, then reconstructs all 172 modules from erased inputs, types and the corrections. The complete package matches. Charging the compiler and the exceptions gives 408 fewer authored control sites and 293 more syntax nodes. Missing Node types exposed a silent error in two files and now prevent compilation.

## Deriving comparisons and receiver behavior together

The same type information gives 1803 tests and 520 optional operations. [GF.PRESENCE](../presence/report.md) erased 2,489 comparisons and all 586 optional operators. The program then needed 1,936 corrections. Losing the comparisons made many later operations look as though they required additional handling for missing values.

Checking the tests first gives the same package with fewer choices and less code. [GF.PHASE](../presence/report.md#why-the-order-matters) retained 686 comparisons that the default could not recover, suppressed 136 unwanted ones and restored the exact input and 153 corrections of GF.INFER. It removes 3,528 syntax nodes, 13,947 bytes and 233 charged control sites. It adds 247 lines and 91 points to the cognitive score. All 469 final files and the six comparison results match. The new source has fewer independent entries for these particular tests. Global simplification remains below the provisional criterion.

The [proof](../../proofs/presence/Guard.lean) gives a coarsest classification for the requested guard family and a minimum pointwise correction set for any fixed predictor and stable input. The classification keeps null and undefined separate and returns original payloads to the appropriate continuation. It neither determines the intended operation from a type alone nor proves the predictor is optimal.

## Can an unsuccessful observation determine how to leave a computation?

The same test and the same type can require different answers. [GF.EXIT](../exit/coverage.mjs) tests an optimistic limit for deriving immediate handlers. [Koka](https://pblevy.github.io/msfp2014/koka.pdf#page=1) uses types to describe effects. Which successful answer should replace a failed observation still depends on the question. An immediate exit is a then arm with just a return, throw, break or continue. Count each control in the union of those statements, their conditions and result expressions once even if nested. Leave outside the bound all other arms, other control forms and changes of representation.

* With arbitrary payloads 3,188 exits, 1,300 further controls inside their tests and 219 inside their results cover 4,707 sites. This generous bound would erase the author’s handlers and tests for free.
* Restrict to unlabelled breaks and continues, empty return, undefined, null, Booleans, zero, one, minus one, the empty string, empty array and empty object. There are 1,214 such exits. Even erasing their predicates for free covers just 1,815 sites. The first test of the counting procedure omitted an enclosing loop from its expectation. The corrected [properties](../exit/coverage.test.mjs) count it and require nested coverage only once.
* Of 1,069 distinct guard texts in the fixed family, 43 have more than one response. [The module test](../exit/effects.mjs) supplies the identical number schema function to two Boolean computations in symbols.ts. The same expression, built === undefined, observes the same missing metadata. The number schema is inhabited and is not inductive. Reversing either response type checks yet changes the corresponding classification. The integer and string schemas also distinguish both changes. An array constructor with metadata leaves the results unchanged.

A shared effect signature is insufficient to derive the answer. Retain the consumer’s question. The two counts bound only the stated grammar in this checkout. No reduction gets credited here.

```sh
bun .lion/research/exit/coverage.mjs
bun .lion/research/exit/effects.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/exit/vitest.config.mjs
```

## Which answers survive a change in consumer?

The time of a question and the identity of its answers both matter. The [independent interpreter](../requests/report.md) implements GF.REQUEST. After an edit a suspended proof check may see a different database from an immediate one. A shared witness has a different identity from two witnesses, even when they carry the same value. The same ordered requests give truth, rows, values, ground facts and their explanations. The interpreter agrees with installed Lion on all 8,192 crossed programs. The theorem about all one-step consumers links their answers to the order of replies and the worlds in which their continuations start and finish. It is a theorem about the pure model. The executable interpreter remains a fragment.

Checking all values and stopping after the first answer give different results. [GF.LIFT](../lift/report.md) exercises all 95 named symbolic call routes from that inventory. In 93 cases three inputs each yielded the expected answer and the expected witness to the reversed claim. Range and time construction refused some queries. Ordinary array quantifiers skip an invalid suffix in a case where the symbolic interpreter inspects it and the query fails. A symbolic evaluator derived by simply applying each concrete computation to candidate inputs would lose that distinction.

## Which facts must a change touch?

A check can omit a fact that matters to the answer. [GF.CHANGES](../changes/report.md#how-a-witness-becomes-a-check) preserves the native bounded response and returns a separate complete certificate on the tested positive programs. The same one-fact edit can be missed under negation. Branching on displayed positive evidence alone is unsound.

An observed fact can matter to the order without changing the answer. [GF.READS](../changes/report.md#recovering-enough-evidence-from-reads) derives sound conflicts from deterministic read paths for arbitrary Boolean decisions under deletion. All 2,048 ground cases agree with Lion and all 2,318 checked certificates agree with an independent Lean evaluator. That proof covers the decision model. Both studies concern subsets of the language.

## What if the question inherits its policy?

A choice between answers can change when the same function has a different name. [GF.IMPLICIT](../implicit/report.md) obtains the exact package from a rule for ordered groups plus 727 explicit exceptions. The forecast that this would miss a quarter of the individual control sites was wrong. Savings at that level are 4,200 of 16,011. Collapsing each existing homogeneous chain to one choice gives 3,108 of 14,919. Charging the decision to use each group as well adds 70. A rename can change effects in the new authoring language. The result depends on convention and the unit of account. It does not establish a substantial reduction in independent rules.

## Does binding a missing result determine the response?

A common response to a missing value can depend on the use of that value. [GF.BIND](../bind/report.md) finds 217 fixed exits among 395 direct absence tests. A spelling-independent rule for ordered questions preserves its predictions across a renaming of 174,005 identifier occurrences. This removes the demonstrated dependence on predicate spelling, at a cost of 53 additional explicit policies.

## How do recursive questions behave?

A proof of progress can allow a state with no next step. [GF.CYCLE](../cycle/report.md) gives one recursive definition of possible and guaranteed success. Lean connects it to the original tree law in both modes and proves composition on arbitrary transition graphs. Total guarantee requires progress on every path and rules out infinite delay. Across 4,374 indexed systems the independent fair-progress search agrees with every verdict. It selects different cycles in 2,070 answers.

The order of tasks can determine which proof a program returns. [GF.WALK](../walk/report.md) recovers the exact component and member lists for all 65,536 graphs on four vertices and every serialized answer on the 4,374 labeled cases. A single list of reached states is enough to produce the proof in the original order. [GF.EMIT](../walk/report.md#what-it-costs) reduces this indexed search from 2,441 to 1,557 JavaScript nodes and from 91 to 48 control sites, with a measured slowdown for a fair chain. This is one independently implemented operation. Its smaller source does not establish a whole-package result.


## What is guaranteed by a positive proof check?

All 27 proof kinds have public examples. For 26 a witness is accepted in isolation. An accepted proof can still fail to justify a changed statement. [GF.AUTH](../authority/report.md) checks actual public calls, including changed claims and live database withdrawals. Lean proves when evidence is sufficient for a client across all indistinguishable alternatives, and when that rule composes. The original checker can accept a contradiction relabeled as a satisfiable formula. Preserving the checker's behavior and establishing a statement for action require separate evidence.

## How much control can be inferred from the surrounding expressions?

The first complete program derives 2003 of 3905 group policies. It preserves the package. A revision derives 3060 but moving a condition into a binding can change the effects. [GF.MATCH](../match/report.md) includes both builds, the 52 specifications, measurement sensitivities and a callback counterexample. The revision saves 27.86% of explicit policies but the application count rises by 161 and source size rises by 2,024 nodes.

## Can explicit sharing remove repeated choices?

Explicit sharing removes 3430 of 29310 control and comparison operations. Sharing expressions alone can save at most 7208 when counting each root separately. [GF.SHARE](../sharing/report.md) charges every application and tests a library of repeated expressions. A guard and the corresponding branch cannot share a call in that grammar.

On 29310 control and comparison operations the full program removes 7403 after counting every call, definition and compiler. A separate choice per conditional call reduces this saving to 3061. [GF.BRANCH](../branch/report.md) passes the explicit site threshold, contrary to the prediction. The revision retains the original executable and user language. The separate charge tests whether packaging a comparison with its branch eliminated both decisions for the author. Its failure and the growth in source bytes leave the stronger claim open.

## Which choices change together?

Two of 8 matched operator changes were inside shared rules. Changing both definitions would alter 1320 applications. [GF.EDIT](../edit/report.md) tests one-token interventions on 6,207 comparisons and checks 24 first-parent revisions against an opaque dictionary. None of the changed operators kept the enclosing statement otherwise fixed. The result concerns maintenance of source. The strengthened structural audit additionally compares the text around all application spans.

## What can be derived from the empty answer?

One Boolean rule restores 23 source choices in four modules. The compiler adds 58 control and comparison operations. [GF.DUAL](../dual/report.md) proves uniqueness under the three stated laws and checks the two different inspection contracts against ordinary and symbolic calls. The full implementation retains all the consumers and increases the source size by 889 nodes.

## Which traversals does a question determine?

One ordered search generates four symbolic loops and preserves all 469 files. The whole implementation grows by 164 syntax nodes. [GF.FIRST](../first/report.md) proves first-hit coverage and tests the effects of pruning separately. Uniform pruning changes known errors.

One program supplies both query dispatch paths and three loops. It removes 17 control and comparison operations and adds 7 syntax nodes. [GF.FLOW](../flow/report.md) shares the dispatcher and keeps both join executors. Forcing the same projection changes the budget needed for one small query from twelve slots to six. Both complete packages match. Neither reduction is substantial across the entire system.

## How often is a caller’s world already determined?

[GF.ARGS](../arguments/report.md) · A unique input rule removes 2986 arguments and removes 2114 syntax nodes across the implementation. All package files agree. Even free derivation of every direct TypeScript parameter transfer would remove only 16.18% after including the cost of all ordinary operands on both sides. The executable convention takes the count from 82,956 to 80,100 and adds 48 control sites. The same abbreviated call can observe a different world after a binding change. A unique choice need not be justified by the question. Preserve that choice in the next design.

## What can be derived from the same rule?

One rule interpretation matches 6144 ground queries and 15360 minimum change requests at the tested inputs. [GF.SIGNED](../signed/report.md) checks the native JSON queries against Lion, the edits against independent exhaustive search and the mathematical rule against an independent definition of well-founded truth. [Try changing the possible worlds](../signed/exhibit.html). Of the edit requests, 3,872 have solutions in each world but no common solution.

One rule evaluator matches 131072 finite planning cases and all 421 grant inputs. [GF.STRATEGY](../strategy/report.md) connects the original guarantee semantics to the same signed evaluator in Lean. It verifies shortest worst-case depth and all tied first choices. A local decision table replaces the search trace for this observation. Ordered public histories require additional data. The new compiler and checker cost 1,357 nodes on top of the shared evaluator. These two studies establish new derivations, with no whole-language credit for either finite restriction.

One rule program matches all 96 small plans and the 256 edit case but changes the work limit. [GF.FAMILY](../family/report.md) lifts the same rules to decision diagrams. The live recursive example distinguishes every planning call. At 1,346 steps Lion supplies a plan costing 3. The new interpreter raises a limit error with 1,584 charged steps. With no outer cap both agree. The combined implementation loses 33 syntax nodes and gains nine control and comparison sites. This is a failed replacement under the current contract.

## What if we compare all future interactions?

The same package needs 3835 fewer control and comparison operations after sharing ordered questions. [GF.RESIDUAL](../residual/report.md) tests agreement at every reply, including requests before a failure. The staged program recovers all package files and all three native work limits. With ordinary operand and branch costs the largest possible saving in this disjoint grammar is 7,135 sites even with a free compiler and library. A quarter would need 7,328. The implementation retains the original native schedule. There is no evidence that ordered question sharing alone is sufficient to simplify the whole language.

The first workspace verification after adding the [interactive example](../signed/exhibit.html) flagged its generated CSS, button markup and script. The generator now sets button types, uses strict mode and formats its output. All 720 views and six evidence choices per width worked at 390 and 1,420 pixels with no browser errors. This changes the presentation of the example. Its six rule programs, 180 observations and answer calculations are unchanged.

## When is a question ready?

Three binding forms supply 24 parts of four modules at a cost of 1004 additional syntax nodes. [GF.DIRECTION](../direction/report.md) establishes all 64 readiness outcomes and distinguishes five necessary directions. Preserving the order of calls requires a schedule. The direct law changes 58 traces. The scheduled implementation reproduces the public package and all three work thresholds. Each supplied name can affect compilation, evaluation, explanation and terms. The presence of a name in a scope or explanation does not establish what can be produced. Examples supplied by proof search for the five existential claims failed validation against those claims. Ground relation proofs passed.

## Can Lion execute its own compiler without the duplicate translator?

One definition generates three equal compilers and all 52 targets with 328 proof checks. [GF.SEED](../seed/report.md) removes three handwritten compiler modules, retaining the types, grammar, proof checks and a 61-operation interpreter of the compiler definition. The [whole-package comparison](../seed/coverage.json) preserves the same 469 files, six examples and three planning budgets. The combined implementation has 24,782 control and comparison sites, down 4,528 from 29,310. It has 559,163 syntax nodes, down 21,640. The public language is unchanged. The internal compiler development helpers are outside the core API, and the experiment drops some of them. Among the 17 guards merged in these 52 targets, one has different Boolean behavior from the source tree. The compatibility build retains that behavior. A separate synthetic test reproduces the difference and distinguishes repaired grouping. Reproducing the package cannot establish correctness of its original translation.

## When must a first answer still complete the search?

One search for answers and evidence needs one fewer operation and 184 more syntax nodes. [GF.DRAIN](../drain/report.md) separates returning a batch, completing a search and keeping its first result. The three replaced declarations passed all 1,144 core tests. The proof of the abstract search law and the 1,125 concrete comparisons do not transfer the package equality proof to the new runtime. A public proof with 2,049 checked cases validates. One more case adds an assumption and fails validation. Flattening the answer rows loses evidence about nested empty domains.

## Can an entire public operation be defined from the others?

One operation gives all 590 trees but six are needed for the answers and the evidence. [GF.TERM](../term/report.md) checks all 64 subsets of a grammar with Boolean operands and no binding. The 590 count covers up to two requests. The Lean proof rules out expressing the conditional with the other five operations at any expression size. Ten Boolean rewrites all agree on existential queries and all change the evidence a Lion caller reads. The six-operation bound assumes each operator can introduce only its own tag or pass on one that it receives. A different representation of evidence or a binding could change that bound.

## What changes if an answer can be reused?

One local binding gives all 590 trees but changes the proof of a question. [GF.CELL](../cell/report.md) recovers the 90 previously impossible cases using one immutable Boolean per decision. A private result cell permits arbitrary payloads in the model. In ordinary Lion a dynamically computed name can expose the extra cell. Suspending the branches outside its scope restores these examples. Both cell versions still lose a positive existential proof and all three rewrites use additional steps. Keeping the direct conditional costs less in the measured programs.

### All public programs at the cheapest depth

[The new interpretation](../forest/report.md) uses proof trees of the same signed rules. The same rules give every best plan, including 888 cases with more than one plan from the same first action. This statement concerns complete finite games with ordered public replies. Across 131,072 games the earlier first choices are unchanged. The additional continuations are essential for a later question about a particular plan. The new executable matched every grant observation on 421 inputs. Ownership and unsuccessful trials had to survive separately from the enabled actions. The full measured planning example grew from 185 sites to 252. No full-package substitution or whole-language saving follows.

### One rule for the next request and its evidence

The search and its check agree on all 5832 tests with the same answers to each request. [The isolated implementation](../trace/report.md) emits the original search expression and checks the exact transcript with an explicit stack. All 49 real planner cases match. The separate public probe retained limits of 240, 160 and 268 steps. Repeating the search for verification instead added 45 to each limit. The rule costs 476 more syntax nodes even when the rival is removed. A self-negating rule violates the equal-answer assumption in the original planner. All implementations reject the inconsistent evidence. Neither the conditional theorem nor the public test proves full language parity.

### Which choices are forced by the rest of a program?

The same type check accepts a change to the order of two numbers. [GF.FORCED](../forced/report.md) keeps an ascending result but loses a callback, changes the descending result, and confuses a missing comparator with a supplied zero. At most 2,776 of the 5,107 measured runtime positions could be recovered from the local constraints used here. Counting every extraction tool candidate as removable raises the ceiling to 3,421. This exceeded the forecast. Neither ceiling measures an implementation saving. The initial question comparison tied and did not support an information ranking. The next study compares the same three methods on all positions.

### Could the unmeasured files or one more alternative change the conclusion?

In all 785 cases another test passed the same type check. [GF.RIVAL](../rival/report.md) restores all 432 runtime positions and checks all 645 extraction positions under both the original and revised dependencies. The new ceiling of 2,816 was 16 below the conservative requirement. Trying a second form of condition reduces it to 2,031. One such alternative passes the module check and reverses the default order of zero and negative one. These bounds apply to recovery from the specified local checks. Neither experiment implements a reduction.

### Can querying and checking evidence use the same rule?

One rule gives both checks for all 27 kinds of proof. [GF.JUDGMENT](../judgment/report.md) compares the two outer checking routes over their existing kernels. The interpreter matches 405 observations on each route. Refreshing only a root accepted a stale child. The staged version produces all 469 core files, including the 57 published entries. The shared definition, finite search, interpreter and compiler cost 1,368 additional nodes and 107 additional control and comparison sites relative to the seed. The relation supports supplied witnesses and a finite candidate domain. It does not derive the individual kernels.

### Where could shared decisions save enough?

Sharing rules across a whole function can cover more choices than sharing within one expression. [GF.NESTING](../nesting/report.md) compares disjoint and nested tests, statements and function bodies. The 52 specifications remain in scope. Under the stricter charge even free unrestricted definitions inside expression regions save at most 6,015 sites against the 6,252 still needed from the seed alone. Paying for a dictionary across whole functions leaves 7,436 projected savings before connecting any operands. Equal label sequences do not imply equal requests. This result gives no credit toward package parity or simplification. An independent exhaustive check finds 114 missed optima in 2,047 short binary words.

### Which plans follow from the same proof as a query?

[GF.RANK](../rank/report.md) derives all the minimum-depth public strategies from the same costs used for signed inference. One rule gives both answers and all best plans in a finite game. [Change the reader, a hold or a permit](../rank/exhibit.html) to try it. A local checker must rule out circular denials that give the correct-looking equality. Without its progress condition there are 295 spurious assignments on 1,024 programs. The joint result has 84 axiom-free Lean checks and 101 rejected typed changes. The 6,144 query observations agree with native Lion. All 15,360 edit results and 25,386 plans agree with their finite oracles. Matching the previous routines costs 3,637 syntax nodes and 252 sites, up from 3,227 and 194. The package implementation is unchanged.

### Does checking need a second rule?

[GF.BALANCE](../balance/report.md) removes the separate progress condition. One step both derives and checks the answer to a finite set of rules. The producer repeats the step until stable. The checker applies the very same step once. Lean proves that the answer is unique and projects to the earlier signed answers and minimum public programs. Shortening the available range gives 304 incorrect projections even though each test still has a unique answer. The independent threshold test and two implementations agree on 1,638,400 decisions. The joint implementation falls to 3,517 nodes and 226 sites, still above the original 3,227 and 194. The supplied basis and public actions remain essential.

### Can a cheaper checker miss a reply?

[GF.REPLIES](../replies/report.md) derives the full signed table from ordinary plan depths. A plan and its cost can be checked from the same rules used to find the plan. Both executable variants preserve all 25,386 optimal plans on the measured games. One reader of the command rules leaves 2,997 nodes and 174 sites, down from 3,227 and 194. Removing a single reply from that reader can preserve the full external price certificate while losing half the plans. Independently reconstructing the rules catches the unilateral fault. With that check the totals are 3,266 nodes and 185 sites. This is an improvement on GF.BALANCE and leaves full language simplification open.

### Which evidence is still missing after an answer fails?

The same rule determines which evidence a query and its explanation need. [GF.BOUNDS](../bounds/report.md) derives the bound to consult in a negative question, the additional read for an explanation, implication and quantified proof obligations and a symbolic Boolean formula from the same counterexample definition. Changing just the explanation left all tested queries intact and changed six proofs. Three wrong bounds undetected by the query tests changed six, six and twelve answers when used as values. The new complete package matches 469 built files under the [pinned equality argument](#what-the-package-proof-means). The implementation uses 560,092 nodes and 24,853 sites, 929 nodes and 71 sites more than GF.SEED. The twelve generated regions do not count as twelve eliminated language rules. The independent witness policy still distinguishes a true implication from a nonvacuous proof.

### How many decisions have actually disappeared?

Five calls identify the reference among 512 implementations. [GF.DISCLOSURE](../disclosure/report.md) checks all combinations of nine specific choices. The 374 initial calls missed a symbolic reversal. A separate integer example catches it at zero. Requiring a shared direction for four consumers reduces nine adjustable choices to six, at the price of three constraints. This restriction gives the same count in either language. The compiler enforces the agreement. No reduction in what a programmer has to learn follows just from that count. The same signed planner finds a shortest test of the target, and Lean proves why this works. Those five calls distinguish only 80 of 480 observed behaviors. The [inventory audit](../disclosure/inventory.mjs) includes all 1,668 identities, 182 skipped cells and two refusals.

### Which questions need every source of candidates?

One coverage rule settles both the choice and the shared witness. [GF.WITNESS](../witness/report.md) derives when one complete source suffices from the question about a supplied value. All 2,688 increasing cases agree with an independent test. Reusing membership directly fails 884 cases. The condition for keeping one value per key exposes a defect in Lion. Two equal records have different first keys. Three of six schemas miss a binding, and three accept a universal with one case checked despite an admitted counterexample. The combined implementation reproduces the 469 files including this behavior. Sharing the question across six modules costs 405 nodes and 37 sites above GF.BOUNDS. The theorem explains the joint rule, while ordering, observable effects and the work limit still require policies.

### Can one obstruction explain a query, a change and a plan?

One family of minimal failures explains both what an answer needs and when a plan can supply it. [GF.CONFLICT](../conflict/report.md) propagates the worlds ruling out a common answer through public commands. The held-out publication case has two losing triples even though every pair agrees. All ten shortest plans and seventy traces agree with independent enumeration. Disabling activation leaves one losing triple forever. The proof links failure at each budget to the original winning strategy. The same operation derives the smallest changes and sufficient observations across 2,048 Boolean questions. It matches 131,072 finite games. Order, evidence and occurrence counts still need the original inputs. Retaining those obligations raises the measured subsystem from 3,266 nodes and 185 sites to 3,948 and 199. This supplies no full-language credit.

### Can the same rule produce a plan and check its price?

A single price rule produces the optimizer and the lower bound. [GF.OPTIMA](../optima/report.md) projects the cheapest assignments to their price. Omitting a tie changes every one of the 330 tied cases without changing price. A wrong branch preference shared by both projections passes public verification and replay at cost three even though cost one is feasible. Either unilateral change fails. The unaltered assembly matches the 469 files including the build products. The shared policy costs 200 extra authored nodes and thirteen additional sites versus GF.WITNESS. Its agreement with itself cannot establish optimality.

### Which facts make an answer affordable at every price?

The same minimal sets decide feasibility and price comparison. [GF.SUPPORTS](../supports/report.md) proves the correspondence for alternatives that pay once per ingredient. If implication fails, setting the missing alternative free and charging one elsewhere exhibits a price error. The explanation calculus checks the two emitted price calculations. It stops a shared faulty build and accepts the repair. It needs separate checks on repeated charges, ties and order. All 4,194,304 numerical comparisons and the 51 independent build challenges agree. The new check adds 1,310 authored nodes and 62 control sites to GF.OPTIMA. Its reconstructed implementation matches the full package. The candidate retains the public language and remains above the provisional cost target.

### Which decisions can a simpler Lion actually eliminate?

Equal observations after every change require the same minimum number of states. [GF.CHOICES](../choices/report.md) separates that information from repeated specification and implementation. The 8,192 native programs give 132 answers but require 2,048 states to preserve the record after future edits. Eight bits represent facts, three represent client policy. Two extra tests recover the remaining fact and policy. Sharing a definition in native Lion already brings three binder positions down to one. Computing a guard eagerly changes 4,096 results. Delaying the guard recovers the answers but changes execution limits. Native staging recovers every original program and its limits in a second run. The smaller notation still requires an expander and has the same one change point. The six application comparisons and a new independent rail planning problem illustrate the distinction between remembering an answer and retaining everything needed to update it. No full-language simplification credit.

### When can the same question serve every conditional program?

One rule checks every finite conditional program for both tests. [GF.LANGUAGES](../languages/report.md) recognizes either a guaranteed answer or the absence of any possible answer. A command matters when it has a successful continuation for every public reply in that interpretation. Refining just these commands gives exactly the necessary states for the fixed question. All 3,670,016 pairs in 131,072 games match the independent calculation. All 25,386 shortest plans match in order. The shared table saves 25.53% of states against separate tables. Giving both sides the two constant answers leaves 3.19%. Wider references cost more bits overall. Final-state tests and ordered evidence can invalidate a merge. The general theorem concerns the stated observations, without full-language credit.

### What can a later caller still observe?

One rule gives a completion and a test of safe replacement for all public programs at a fixed question. [GF.PORTS](../ports/report.md) combines all possible worlds behind each public result before asking for one continuation. The criterion reduces 9,148,992 raw effects to 4,602,901 behaviors across 131,072 games. A direct encoding costs more bits in 127,391 games. The proof covers the original well-founded trees. Changing the goal or requesting traces can undo the reduction.

### What change does a displayed answer require?

One view gives the ground evidence and the goals for 580 verified changes. [GF.FOCUS](../focus/report.md) pulls a condition on a displayed list back to a question about ground matches. Closing a selected route costs 1, removing the displayed city costs 6 and preserving the other city’s count raises the cost to 9. All 580 plans match independently calculated optima. The method uses 10,190 goal nodes against 8,878 in a native helper. The full build preserves all 469 package files and charges 1,417 extra nodes for the new client. It still explores every allowed history to discover the bindings.

### How much of the future must a view predict?

One total and the existing counts can preserve every other value after an edit. [GF.GROUPING](../grouping/report.md) removes the need to discover potential matches by exploring 9,280 hypothetical states. Exact prices and replays agree for all 580 plans. Counting the added rules brings the generated total to 9,135 nodes against 10,190 in the earlier construction. Two unused aggregate rules also raised the minimum visit budget for an unrelated optimum from 2 to 79. Both clients now return a provisional witness without attempting replay when search is incomplete.

### What follows from the same preference?

One preference determines the winning value but equal values can still expose a different winner. [GF.PREFERENCE](../preference/report.md) derives window comparisons and symbolic guards from the existing preference rule. One edit changes the observed winner in all three algorithms. The window at 32 rows can present the last tied record before the first one. On a singleton containing key 1 and value 2 the current rule proof accepts the claim that the returned value is 1. A projection change restores agreement in 22 tests. This intervention remains separate from the compatible build. The derivation adds 542 nodes to the preceding combined implementation. The full replay also exposed a reused claim identifier for GF.GROUPING. Distinct claims now have distinct identifiers and the new check rejects a collision before executing the studies.

### Can proof reuse an ordinary query?

A proof about several selected fields may need a different witness for each field. [GF.BREADTH](../breadth/report.md) proves a tight bound of one contributing row per stable selection for tests of their joint result. Up to four facts suffice in the positive two-input carrier example. An integrity condition or a negative premise can raise the minimum to five. Six public induction proofs accept equal minima and maxima while returning 1 and 2. A separate checker reuses the original queries on 209 of 1,141 groups, preserving the complete set of answers in each case. It adds 820 nodes while retaining the original checker.

### What must stay true and what has to change?

The conditions for an answer also give every change of least cost that makes it true. [GF.INTERVALS](../intervals/report.md) constructs 46 such descriptions from 129 ordinary evaluations. They give the exact answer, explanation, possible and guaranteed consequences and minimum independent edit cost on all 512 sets of nine offers. All 64,512 requests agreed with an exhaustive oracle, including every tied endpoint. Two actions priced at 2 each can lose to a single bundled action priced at 3. The calculation depends on independent changes. Retaining the full candidate and adding this client costs another 995 syntax nodes.

### Did removing the second compiler remove a check?

Two runs of the same compiler can agree on the wrong answer. [GF.EVOLUTION](../evolution/report.md) tests the current boot against 17 historical compiler definitions. It reproduces 16 compiler bodies. Across 634 transitions on fixed paths, even erasing three old modules for free could remove only 33 of 1,234 changed file occurrences. Just one paired change reached any of the 51 fixed client sources and Bun emitted identical JavaScript there. In a separate control two runs accepted multiplication in place of division and the source theorem passed. The old independent check caught it. Retaining that implementation as an additional checker would bring the cost to 579,356 syntax nodes and 4,762,014 bytes before integration. The pinned package proof stands. The lower figure for the smaller boot does not include equivalent detection of shared compiler errors on subsequent revisions.

### Can the emitted code answer its own source question?

A proof about the source can miss a wrong implementation. [GF.EXECUTED](../executed/report.md) uses the same claims with the functions that actually run. The first comparison found 158 of 328 passing on both sides with at least one exported target call, and 14 disagreements. Two representation rules resolve all 14. The revised check exercises 181 of 295 exports across 172 claims. It rejects multiplication and accepts extra spacing. A change confined to 16 still passes the question about 12 and 20. The new adapter, replay and inventory cost 3,026 nodes plus the existing support. The check is useful additional evidence, with no general replacement of the independent compiler.

### When can finitely many calls settle every input?

The order of inputs and constants can determine the answer on every input. [GF.ORBITS](../orbits/report.md) checks the complete set of 295 generated exports. Both readers admit 61 functions from 29 modules. All 6,266 realizable combinations of order and Boolean values agree. Lean proves equality of the 61 translated pairs over arbitrary integers and Booleans. A tie-rule change at −17 escapes all 18 ordinary sign combinations, but the new literal creates a required test. Correct parsing, the specified domains and the pinned host remain assumptions. The test adds 5,659 syntax nodes on top of existing support. It does not replace the remaining 234 implementations or establish a net simplification.

### Can ordinary evaluation settle the source claim on the generated code?

A test of a claim must include the constants in the claim as well as the constants in the program. [GF.TRANSFER](../transfer/report.md) applies the order calculation to the 150 claims that previously returned something other than a Boolean. Forty complete claims across 22 modules pass in both implementations. All 41 quantified clauses and 50 ground clauses agree across 6,355 representative inputs. Ignoring the caller's 7 misses a false universal statement about stock. Including it yields the counterexample on both implementations. Lean proves the substitution and coverage laws under explicit assumptions. The check adds 2,059 syntax nodes beyond the order machinery. The broader proof and compiler obligations remain.

### What happens if a selected answer fails?

The first successful test determines which action runs even when that action fails. The [complete GF.COMMIT implementation](../commit/report.md) derives ordered exits for 1,607 branches in 136 modules and keeps both compilers. All 469 package files and six client tasks match. The cost falls from 580,803 to 572,317 syntax nodes and from 29,310 to 24,911 control and comparison sites when every open response is counted. Charging all converted branches separately gives 25,556, which is 81 higher than the earlier residual program. Reversing the shared test for returning null spoils both timestamp parsing and bid selection. Those two decisions have independent reasons to change.

### Which question is supposed to change?

A negative question can determine the bound, evidence and test for no matching answer. A query and its explanation can agree even after a change has broken the planner’s own proof of coverage. [GF.ABSENCE and GF.PREMISE](../absence/report.md) derive the first witness, exhaustion, interrupted prefixes and the combination of matching edit sets from a signed search. The full regenerated package matches all 469 files at the pinned inputs. Reversing the test globally changed all eight query and explanation cases as expected. All 16 planning calls failed. The planner uses the same operation in its independent check. When two visits are required and only the second occurred, both versions report one missing visit but disagree on which one. Changing a single rule preserves the independent check for missing evidence. Changing the premise in the application alone yields all 16 changed optima with successful verification and replay. Native Lion needs the same one edit. The complete design adds 1,493 nodes and 118 sites to its parent. The schedules producing the matching rows remain separate.

### What does sharing one answer determine?

A single condition on shared values determines which assignments qualify. [GF.WIRING](../wiring/report.md) proves when ground examples identify that condition and when counting the indexed rows can establish absence. Across 2,248 binding cases the count loses necessary information in 744. For three approval policies all three verdicts are true, two explanations cite the same event, and the cheapest verified remedies cost 4, 9 and 5. After a hypothetical withdrawal the new explanation changes, while an immediate check of the old proof still sees the original basis. Both the direct calculation and a named native rule need one edit. Even deleting eleven entire modules for free leaves the stricter count 696 sites above the provisional target. The binding calculation and checker are separate experiments. The whole package receives no simplification credit for them.

### When can a program resume?

One traversal can keep the order of results and still fail to preserve a program. [GF.RESUME](../resume/report.md) replaces the separate loops for arguments, sequencing and conditional choice in a complete build. Six comparisons and 1,144 tests agree. A 267-byte Lion program returns 42 on the reference build and overflows the stack on the new one under Node. A host can also observe two fewer object checks. The finite-prefix theorem allows an arbitrary common caller over the recorded requests. It gives no guarantee about unrecorded work. The emitted source removes 103 of 580,803 nodes and 17 of 29,310 sites. Charging the installer reverses both savings. Whether an expression constructs an independent field or waits for a previous question still affects which facts its proof check sees.

### When must Lion reconsider an earlier answer?

A waiting test can change the result of an earlier test in the same expression. [GF.REOPEN](../reopen/report.md) recovers the distinction between captured results and reopening a decision. The previous evaluator missed 36 of 216 comparable programs. The new finite evaluator matches 888 new and 8,192 earlier programs. Separately, the complete reconstruction preserves the built files and both earlier stack and host observations. It adds 764 nodes and 76 sites to its predecessor. Two predictions failed in Lion itself. A warmed lookup still succeeded after its proof became invalid and an invariant permitted a withdrawal that removed its only answer.

### Which observations can share a dependency rule?

The same answer can require different evidence after a change. [GF.FOOTPRINT](../footprint/report.md) derives sufficient inputs by separating worlds whose results differ. One alert rule needs one input for truth, two for evidence and three for the price of a remedy. Single edits can miss a difference in 1,024 of 52,480 checks over constrained and unconstrained worlds. In an isolated package, omitting one declaration about what the proof checker reads repairs all eight observed cases of withdrawal without raising an unrelated two-step limit. All 1,144 core tests pass. This changes the original answers and adds one comparison. The result establishes neither compatibility nor a smaller language.

### Which work can a restarted question forget?

A search can drop its first answers while keeping the effects of finding them. [GF.RETRY](../retry/report.md) proves that reducing a private count to one bit preserves the result of a truth check for every future sequence of replies. The proof covers reentry, failure, nondeterminism and infinite histories under a specified interface. Both executable controllers and both answer consumers agree with the proof on 20,784 traces. A real query gets 12, restarts, gets 22, and returns only 22. The public host can still inspect an extra frame and return a different Boolean. The replacement adds 28 nodes and three sites. The model proof cannot supply package parity.

### Can the same proof direct a change and check every cheapest answer?

One proof at a time can establish which changes have the least cost. [GF.CUTS](../cuts/report.md) derives a constraint on proposals from each surviving explanation. In 72 versions of the same problem a fresh proof reader needed five calls per case. The original sensitivity procedure found the unique defeating pair only in the first 64 positions. In 150 smaller planning cases the new procedure matches the price and recovers all 202 optimal sets. The checker can verify a complete set of answers without the search transcript. With six optional facts, a change in rule order preserves the ground answer under every tested withdrawal and reduces the search from 65 calls to two. The surviving evidence also changes. The method requires sufficient explanations and positive prices. The implementation adds 209 control and comparison sites including the bridge. Verification drivers are counted separately.

### What does one arithmetic comparison determine?

One comparison determines how to reverse and combine arithmetic claims. [GF.SIGNS](../signs/report.md) derives denial, reversal, allowed weights and the signs of independent sums. Sharing this rule costs 1,135 nodes and 20 sites. Combined with the bootstrap and shared exits the implementation uses 557,244 nodes, 24,192 sites, 24,912 under the stricter charge and 4,641,295 bytes. All 469 package files match. A shared faulty rule can fool both consumers. A separate Lion theorem rejects the fault. The exact package also reproduces an existing false acceptance of a refutation of a satisfiable problem.

### Which changes would invalidate the proof?

A fixed proof determines which variables must be integers. [GF.DOMAIN](../domain/report.md) derives the least sufficient set by replay under one common assignment and tests an independent arithmetic reader. All 136 assignments agree. Alternative proofs can lose this property. In the isolated build, requiring permission from the original question rejects four false acceptances and keeps all 33 solver proofs. Five more sites and four changed public answers rule out a simplification at parity. Production remains unchanged.

### What can a selected proof tell us about other possible inputs?

One answer and its required facts can determine both the selected evidence and the price of changing it. [GF.MAXIMA](../maxima/report.md) proves the minimum number of questions needed if the entire reply survives every withdrawal outside its stated requirements. Of 60,750 readers on three facts, 492 meet this premise. They force 1,422 replies from 2,514 observations. Seven actual calls recover 64 answers and proofs in a chain of positive facts. With negation or a hidden question the cited facts may miss a change. Even identical proofs can require eight steps or three.

### What does the program itself tell us?

The questions a program asks determine where it can return the same result. [GF.DIALOGUE](../dialogue/report.md) proves this for terminating deterministic interactions with all variability visible through fixed Boolean inputs. An ordered record of the questions and replies determines the execution, possible and guaranteed answers, and a check on completeness. Independent positive prices give every cheapest change. One lazy search uses 73 executions for 72 bits. Eagerly loading six facts still takes all 64 executions. Native comparisons include 5,152 calls with limits and 3,412 stops. Sixteen live proposals fail in another session even though their projected outcomes agree.

The first two checks accepted a change in the order of keys. The change is observable in Lion. It changed a guarantee and raised the apparent minimum price from zero to one. Both repaired checkers compare ordered payloads and reject asynchronous predicates. [The first measurements](../../proofs/maxima/before.json) remain available. The repair raises the GF.MAXIMA overhead from 169 to 171 sites.

The combined compiler has 556,109 authored nodes and 24,172 control and comparison sites. Adding the entire service gives 558,388 nodes, 24,275 sites, 24,917 under the stricter count and 4,651,305 bytes. The restored 469 package files match, but the public planner and proof checker remain and the author must identify all varying inputs. This demonstrates a shared derivation with a restricted input contract. It removes zero native operations.
