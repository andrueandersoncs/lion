# Lion with first-class observations

[Open the side-by-side lab](lab.html) · [Four runnable programs](programs/) · [Interpreter](language.mjs) · [Recorded results](observations.json)

**Design study at `081721ec4`, 14 December 2026**. This is a working language experiment. It leaves the repository’s grammar, runtime and recorded decisions unchanged.

## What I would want to write

Start with an ordinary function that reads something. For example, a ledger client can see the number of committed entries.

```json
["let",
  ["entries", ["fn", ["s"], "$s.c"]],
  {
    "read": ["$entries", "$init"],
    "compare": ["compare", "$entries", "$init", "$queued"]
  }
]
```

On the commit-log inputs that returns 0 and a verdict of same. Now give the observer the right to exercise the machine’s interface.

```json
["compare", ["follow", "$entries", "$moves"], "$init", "$queued"]
```

The answer changes to different. Only the queued state can flush. That is an observable difference even before the committed count changes. In this interface enabled action names are visible. If a client cannot inspect the actions, that contract must change.

The central choice is to let **the question itself specify the equivalence**. A programmer writes the read once. The same function can then answer a question, compare states, group them, test the sufficiency of a cache or define the observations of a protocol.

## What the language promises

| Expression | Meaning |
|---|---|
| `["$q", "$s"]` | Apply the ordinary function q to state s. |
| `["compare", "$q", "$a", "$b"]` | Do the two states agree under q? Return the common read or a difference. |
| `["classes", "$q", "$states"]` | Partition the supplied states according to q. The result preserves the first-seen order of the groups. No member is silently chosen to replace the group. |
| `["determines", "$q", "$r", "$states"]` | Whenever q agrees on two supplied states, must r agree? Return a violating pair of positions when possible. |
| `["follow", "$read", "$moves"]` | Observe the current read, enabled labels and the same interface after each permitted step. This makes a behavioral observer for compare, classes, determines and refines. |
| `["refines", "$machine", "$start", 0, "$legal"]` | Require initial reading 0 and require every reachable projected step to satisfy the binary predicate legal. |

For a read q, define a relation E(q) on states by equality of their answers. Grouping computes its equivalence classes. The finite sufficiency check is E(q) ⊆ E(r). When that holds on a domain, a function mapping observed q values to r values exists on that domain. One constructive implementation groups by q and associates each group with its sole observed r answer. It must reject or recheck unseen inputs. If the domain has just one element every sufficiency check succeeds, so that alone is weak evidence.

A useful design consequence is that an ordinary data key and an **adequate** key have different meanings. A report is adequate for a decision only if it determines the decision on the relevant inputs. A state key adequate for future interaction must additionally preserve the observed successors. A key adequate for the verdict may still lose the reason, audit trail or delivery cost.

For a deterministic finite graph, follow compares two roots by exploring pairs. Each pair must have equal current reads and the same available labels. For each label the two successors must again be related. A repeated pair needs no more work. The set of visited pairs supplies a finite argument for every path when the queue empties successfully. Breadth-first search finds a minimum-depth separating observation. Labels are sorted to make ties reproducible. Comparing two graphs can visit the product of their state counts. This is a reference algorithm. A partition-refinement implementation would often be more appropriate for large inputs.

Refinement is directional. The prototype asks whether each concrete edge projects to an allowed step. It does not require the abstract machine to exhibit exactly the same choices. Stuttering is explicit in the predicate. This check alone establishes neither progress nor fairness. Keeping this direction visible avoids turning every relation between programs into a claim of equivalence.

## Four real programs

The lab has full source, focused excerpts, runtime outputs and editable proposed code. The left side is the checked-in syntax with lexical scopes preserved by the runners. The right side is complete for the selected computation. Source UI rendering, explanation panels, unrelated proof modes, parsing and validation are outside the rewritten slices. Input adapters are part of the comparison.

### 1. Can we tell a loop from a cycle?

[Original](../../packages/examples/bisimulation-cofix.json) · [Proposal](programs/bisim.json) · [Adapter](bisim-source.mjs) · [Lab](lab.html#bisim/1)

Today the programmer supplies positive rules for finding distinguishing observations, including mismatched tags or payloads, missing child slots and a recursive difference through a shared slot. A final rule derives equivalence by absence of a distinction. An excerpt of the recursive rule follows.

```json
["rule", ["not_bisim", "?x", "?y"],
  ["datalog_gate_ok", "?_"],
  ["coalg_child", "?x", "?slot", "?cx"],
  ["coalg_child", "?y", "?slot", "?cy"],
  ["not_bisim", "?cx", "?cy"]]
```

In the proposed program the developer declares what a consumer may read and follow. The traversal is common to all such programs.

```json
["let",
  ["label", ["fn", ["id"], ["get", "$labels", "$id"]]],
  ["children", ["fn", ["id"], ["get", "$slots", "$id"]]],
  ["tree", ["follow", "$label", "$children"]],
  {
    "here": ["compare", "$label", "n0", "n1"],
    "anyDepth": ["compare", "$tree", "n0", "n1"],
    "groups": ["classes", "$tree", "$roots"]
  }
]
```

In the original graph, n0 loops and n1 alternates with n2. Both unfold to the same labeled tree. All seven nodes give four classes and 15 ordered equivalent pairs. Redirect n2.left from c1 to c0. The number becomes six classes and nine pairs. The label at either root is still Mul. The shortest path that exposes the difference is right then left, ending at Const(1) versus Const(0).

The input adapter indexes nodes by their existing string IDs and folds tag and payload into a lossless display label on this fixture. The relation is closed and has one target per slot. The existing example gates Datalog above 500 nodes. The prototype instead caps exploration at 400 pairs per comparison by default. It can report open. Neither the rest of the cofix library nor unrestricted infinite generators are being replaced here.

### 2. Is the blast radius a sufficient cache key?

[Original](../../packages/examples/engineering-dev-graph.json) · [Proposal](programs/engineering.json) · [Adapter](engineering-source.mjs) · [Lab](lab.html#engineering/0)

The source defines impacts by transitive closure. Its displayed shortcut adds a dependency from PR #418 to Billing using assuming. It does not remove the migration edge. The UI’s hypothetical scope ends after the edge list. The harness moves two observations together into a fresh hypothetical scope. Here is the comparison request written in today’s Lion for the original declarations.

```json
["assuming",
  ["fact", ["dep", "pr_418", "billing_svc", "UNMIGRATED_WRITE (P0 RISK)", "warn"]],
  {
    "blast": ["find", "?dst", ["impacts", "pr_418", "?dst"]],
    "direct": ["find", "?dst", ["dep", "pr_418", "?dst", "?r", "?t"]]
  }
]
```

The proposed version gives both questions the same input type.

```json
["let",
  ["next", ["fn", ["edges", "node"],
    ["distinct", ["for", ["e", "$edges"],
      ["where", ["=", "$e.from", "$node"]], "$e.to"]]]],
  ["direct", ["fn", ["edges"], ["$next", "$edges", "pr_418"]]],
  ["blast", ["fn", ["edges"],
    ["reach", "pr_418", ["fn", ["n"], ["$next", "$edges", "$n"]]]]],
  ["after", ["concat", "$before", "$extra"]],
  {
    "impact": ["compare", "$blast", "$before", "$after"],
    "dependency": ["compare", "$direct", "$before", "$after"],
    "sufficient": ["determines", "$blast", "$direct", ["list", "$before", "$after"]]
  }
]
```

The reachable set still contains Migration, Checkout, Billing and Release. The direct set goes from Migration alone to Migration and Billing. No function supplied with only the reachable set can recover both correct direct sets. This is a concrete reason to reject a proposed cache or refactor. Try the back edge preset for a change in the opposite direction.

### 3. Can we split a shipment without changing the dashboard?

[Original](../../packages/examples/governed-enterprise-ontology.json) · [Proposal](programs/ontology.json) · [Adapter](ontology-source.mjs) · [Lab](lab.html#ontology/0)

Today the rollup is a relation with a key. The rule-head position gives the sum its collection of inputs.

```json
["rule",
  ["shipped_per_supplier", "?sid", ["aggregate/sum", "?u"]],
  ["shipment", "?_id", "?sid", "?u"]]
```

In the proposed program the collection is explicit. The dashboard consumes a manifest that applies the region filter. The following is the row-producing expression inside that function.

```json
["for",
  ["g", ["group", ["$manifest", "$db"], "supplier_id"]],
  ["s", "$db.suppliers"],
  ["where", ["=", "$s.id", "$g.key"]],
  ["r", "$db.regions"],
  ["where", ["=", "$r.id", "$s.region_id"]],
  {"supplier": "$s.name", "region": "$r.name",
   "budget": "$s.budget", "units": ["sum", "$g.items", "units"]}]
```

The original one-line aggregate is terser. The new construction makes which rows are summed visible even outside a rule. It retains the original assumption of unique keys and valid references. The input adapter supplies normalized records. The new program itself does not enforce the source schema.

The same comparison works for two different consumers.

```json
{
  "summary": ["compare", "$dashboard", "$before", "$after"],
  "detail": ["compare", "$manifest", "$before", "$after"]
}
```

Splitting 25 units into 10 and 15 preserves all three displayed supplier rows, 230 units and $3.6 million in budget. It changes five shipment records to six. The European slice sees neither change. Adding one extra unit changes the overall dashboard. Sorting by supplier and shipment ID is part of the comparison. A client that observes source insertion order asks a stronger question.

### 4. What does the commit proof actually guarantee?

[Original](../../packages/examples/consensus-liveness-refinement.json) · [Proposal](programs/consensus.json) · [Adapter](consensus-source.mjs) · [Lab](lab.html#consensus/0)

The source already approaches this design. Its refinement check has an explicit map, which reads the committed count. The abstract transition checks for an increment. The current checker also allows stuttering.

```json
["lambda", ["s"], ["object/get", "s", "c"]]
```

The proposed code reuses the same machine with two different readings. These are the bindings following the actions definition in the runnable program.

```json
["let",
  ["entries", ["fn", ["s"], "$s.c"]],
  ["pairs", ["fn", ["s"], ["floor", ["/", "$s.c", 2]]]],
  ["legal", ["fn", ["a", "b"],
    ["or", ["=", "$b", "$a"], ["=", "$b", ["+", "$a", 1]]]]],
  ["log", ["follow", "$entries", "$moves"]],
  ["batched", ["follow", "$pairs", "$moves"]],
  {
    "now": ["compare", "$entries", "$init", "$queued"],
    "future": ["compare", "$log", "$init", "$queued"],
    "perEntry": ["refines", "$log", "$init", 0, "$legal"],
    "perPair": ["refines", "$batched", "$init", 0, "$legal"]
  }
]
```

When crash_skip is enabled, the entry counter jumps from 0 to 2. The pairs counter goes from 0 to 1. The latter passes all 21 reachable transitions at depth 3. It does change during the execution, so simply rejecting constant observers would fail to catch this weakening. A code review should treat changing the observer as changing the claim. In the lab, edit the divisor from 2 to 1 and run the same faulty machine again.

The current reference check uses the actual checker and validates the resulting evidence. The prototype enumerates the same finite transition obligation. Its verdict carries no Lion certificate. The queue state used for the now/future comparison is an additional control.

## Surface design and tradeoffs

I retained JSON Lisp for the design exercise. A second textual grammar would make it harder to separate the effect of notation from the effect of making questions reusable. Within the new notation a function is written with fn, let binds sequentially, and a dollar sign references a bound name. Other strings are data. Quote supplies literal data including strings that start with a dollar sign. Dot selection is for simple field names. Get accepts a computed key. Ordinary functions are pure lexical closures. Comparisons use canonical record equality and ordered list equality. For preserves occurrences. Distinct deliberately forgets duplicates and source order. Reach means one or more edges.

The core insight does not require every operator to be primitive. Compare over reads is application plus equality. Classes and determines reduce to comparisons. Follow adds an explicit account of what subsequent interactions are permitted. Refines checks a different, directed obligation. The prototype gives all five names so these claims remain legible. It leaves specialized storage, inference and evaluation strategies open.

| Choice and purpose | Alternative and tradeoff | Mitigation, target and result |
|---|---|---|
| Keep the observer explicit where two states are identified. | Global equality is shorter but cannot distinguish the manifest and dashboard contracts. | Ordinary reads stay simple. Require all 72 shipment comparisons and 26 graph cases to agree with source queries. Both targets met. |
| Share one behavioral observer for graph navigation and protocol steps. | Per-domain recursion exposes every rule but duplicates the traversal and witness logic. | Restrict to deterministic labeled transitions. Target zero differing pairs over 48 redirects. All 2,352 matched. Nondeterministic matching remains open. |
| Separate direction and observation in verification. | A single undifferentiated equivalence test would require both systems to match all choices. | Test both projection maps at six depths, with and without the fault. All 24 verdicts matched the current checker. Weakening the projection hid the skip as predicted. |
| Use supplied JSON data and local finite exploration. | A full runtime port could preserve every UI, proof and error path but would mix the language question with backend decisions. | Mark input adapters, limits and scope. The reference implementations stay available side by side. All ten presets replayed at two browser widths. No global compatibility or performance result follows. |

For production I would keep a semantic answer separate from its exploration report. Counts, witness choices and source locations can distinguish executions that agree on the underlying verdict. The lab returns both together for inspection. If an observer reads those fields, they are part of that observer’s contract. A public abstraction boundary would also need to prevent clients from bypassing a view to inspect the underlying inputs. This prototype demonstrates the questions and counterexamples, with no encapsulation enforcement.

The [project items](project.json) U.1c, U.1d, U.3 and methods 4.5, 4.8, 4.10 and 5.4 informed the priorities of clarity, correctness, composition and falsifiable examples. DEC-DATALOG-HOLES-001 makes the scope of incomplete answers especially important. K.recall, K.priority, K.search, K.experiment and K.evidence informed the comparisons and controls. DB.2 concerns historical access. This exercise treats alternative states as supplied inputs and grants no persistence or migration approval.

## Run and inspect

Open [lab.html](lab.html) directly for the standalone comparison. Choose a preset, inspect the original and edit the right side. Changing the program runs only the prototype. Today’s Lion results are recorded on the pinned checkout. The HTML contains its own evaluator and needs no external service.

From the built checkout run the following commands.

```sh
bun .lion/observations/run.mjs bisim
bun .lion/observations/run.mjs engineering
bun .lion/observations/run.mjs ontology
bun .lion/observations/run.mjs consensus
bun .lion/observations/check.mjs
bun .lion/observations/verify.mjs
```

The runner also accepts paths to a program and its inputs, followed by an optional positive exploration limit. The prototype uses bounded JavaScript numbers, a work allowance and a default limit of 400 states or pairs per search. An unfinished comparison or finite refinement returns open. Incomplete reachability or exhausted work stops with a diagnostic. The browser also stops long-running edits. There is no unbounded solver, general recursive negation, typed-hole semantics, foreign execution or arbitrary function equality in the prototype.

[Comparison log](seen/compare.txt) · [Browser log](seen/browser.txt) · [Checker](verify.mjs) · [Transcript](transcript.jsonl) · [Lion receipt](../proofs/observations.lion.json) · [Verification result](verify.log)

The browser’s first run timed out because the page created a worker but did not send it the program. After adding the message, ten presets, custom edits, syntax errors and reset passed at both 390 and 1,420 pixels. The verifier checks the revision, source and program hashes, recomputes both sets of results and checks the logged measurements in Lion. Omitting a required result, substituting or contradicting it, or changing the revision each defeated the receipt. The receipt covers the measured cases. General equivalence is unproved.
