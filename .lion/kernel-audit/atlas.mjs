// Run from the checkout after surveys.mjs. A new, missing, duplicated or renamed
// atlas section should fail this mapping before the HTML is emitted.
import { strict as assert } from "node:assert"
import { readFileSync, writeFileSync } from "node:fs"
const inventory=JSON.parse(readFileSync(import.meta.dir+"/inventory.json","utf8"))
const sections=inventory.families.flatMap(f=>f.sections.map(s=>({family:f.id,title:s.title})))
const {functions:fn,modes,certs,cli,ui,skills,policy}=inventory.regs
const count=prefix=>fn.filter(x=>x.startsWith(prefix+"/")).length
const rows=[]
function entry(key,recipe,limit){
 const matches=sections.filter(({title})=>title.startsWith(key))
 assert.equal(matches.length,1,key)
 rows.push({...matches[0],recipe,limit})
}
entry("Functional Core",
 "Represent code by tagged, positioned nodes. Evaluate in a lexical environment of locations. A store maps them to values or suspended computations. Quoting returns nodes, sequencing threads the store, closures capture locations and forcing records a result.",
 "The atlas includes call dispatch in its functional count. Calls need no separate keyword. Dynamic eval needs inspectable syntax. Unbounded recursion and waiting for unbound inputs exceed a fixed fold over syntax.")
entry("Scheme / Racket",
 "Represent the rest of a computation as frames up to a prompt. Capture that prefix on shift and consume its ID on resume. Route tagged failures to the nearest handler. Bind and apply arguments by position. Mocks advance explicit model state and holes report an unmet requirement.",
 "A copied pure function can be invoked twice. One-shot behavior requires shared consumption state or a linear use rule. A JavaScript callback also needs its external caller and scheduling.")
entry("Universal Exact",
 "Represent a rational by a reduced numerator and positive denominator, a dimension by a map of unit exponents and an instant by an integer count of milliseconds. Add compatible quantities, add exponent maps on multiplication and drain virtual timers by deadline.",
 "GCD, digit conversion and calendar parsing assume traversable integers or supplied scalar operations. Parsing through a rounded host number can lose the original rational. A virtual clock supplies no wall time.")
entry("Standard Library",
 "Build an environment by excluding disallowed bindings. Carry counters and permission checks through evaluation, group the resulting trace by operation and encode tagged values with escape tags and explicit node IDs for sharing.",
 "Registry correction. "+fn.length+" functions in "+new Set(fn.map(n=>n.split('/')[0])).size+" namespaces, with "+inventory.regs.unsafe.length+" names excluded from safeStdlib. Elapsed time, external capabilities and real host identity require a runtime boundary.")
entry("Universal Schemas",
 "Interpret a schema as a predicate plus paths witnessing failures. Combine conjunction, alternatives and optional fields by Boolean operations. Extend the environment for dependent fields. In logic, return all matching bindings. Eliminate inductive values by constructor and recursively computed fields.",
 "A Boolean fit result discards diagnostic paths and bindings. A function contract constrains future calls, which requires wrapping the function. Structural recursion requires well-founded constructors.")
entry("Recursive Schemas",
 "For finite domains close recursive membership rules, seek a member of the narrower schema outside the wider one and subtract earlier match cases to test reachability. Wrap calls with contravariant input and covariant output checks and track the offending side.",
 "Enumeration must be complete to establish inclusion. Arbitrary predicates and recursive functions can diverge. A claim about every call needs a proof or a restricted language.")
entry("JSON Schema",
 "Traverse schema definitions once per name. Emit references for recursion, alternatives for unions and tuple bounds for arity. Build a program grammar from legal forms, call signatures and declared relations. Check generated candidates again against Lion.",
 "A structural decoder can admit a well-shaped value violating a dependent predicate. Provider behavior and enforcement require separate observations.")
entry("19 Logic",
 "Represent a goal by compatible binding rows. Join conjunctions, union alternatives and project local variables. Iterate rule consequences over finite candidates, track support counts for updates and maintain separate true and possible sets through negation. Evaluate assumptions on a local copy.",
 "A single Boolean erases undecided cases under recursive negation. Deleting one support can leave an answer true. Finite closure needs a bound on invented values.")
entry("Aggregates,",
 "Group derivation occurrences, then reduce by count, sum, order or lattice join. Keep witnesses and equality classes for existential rules and unification. Restrict joins to demanded keys. Build explanations from supporting rule applications or failed alternatives.",
 "Registry correction. "+count("aggregate")+" aggregate functions. Arbitrary merge order needs associativity, commutativity and idempotence for duplicate tolerance. Value invention can make closure infinite.")
entry("12 First-Class",
 "Close edge relations for reachability and components. Minimize weighted paths, count path participation, intersect predecessor sets for dominators and iterate influence scores. Profile keys and join paths for ontology queries. Invert tokens into postings for text lookup.",
 "Mixed. "+count("graph")+" graph functions and ontology code are present. The cited OSSIE CLI and full-text source paths are missing. No db/search binding. Ranked or iterative answers need tie, precision and stopping rules.")
entry("Time-Travel",
 "Select transaction records by cutoff or valid interval and fold them in occurrence order. Reify history for inspection. Follow forward and reverse references under a finite pull pattern. Remove excised data while retaining a distinct audit record.",
 "Registry correction. "+count("db")+" db functions. Current rules over old facts can differ from old rules over old facts. A retained snapshot cannot recover missing transaction history or ensure physical erasure.")
entry("Runnable Snapshots",
 "Encode declarations, rules and current rows as a runnable program. Compare query answers before and after a committed transaction. Derive pending requests by subtracting completed IDs. Replay the ordered event sequence against trajectory properties.",
 "A query difference omits timing and listener delivery. A claim with no completion can follow a crash either before or after execution. Safe retries need evidence from the recipient.")
entry("Trusted Proof",
 "Treat a proof as data. Check premises by inference rule, recompute each derived judgment and compare the root with the requested goal and assumptions. For recursive relations check base and recursive rule obligations separately.",
 "Registry correction. "+certs.length+" entries across two verifier maps. Rule induction uses the rules mode of proof/prove. Search failure proves nothing. Soundness depends on the trusted inference checks.")
entry("Automated Induction",
 "Split a recursive claim into base and step cases with an explicit decreasing argument. Check algebraic laws as quantified obligations. A calculational chain would check each edge, rewriting would cite equalities and transport would require a preservation theorem.",
 "Mixed. Induction and the laws mode are present. The atlas paths for calc, simp and transport are absent and those names are missing from the proof registry. The proposed reductions do not assert those tactics ship.")
entry("Graduated Verification",
 "Classify a proof, failure witness, sample run or assumption by its evidence. Compute sensitivity by removing each support and asking again. Extract leaves and negative premises. Bind a canonical evidence payload and context to a signed envelope.",
 "Verification uses the verify mode of proof/prove. Sample success is weaker than universal proof. A signature authenticates bytes relative to a trusted key. Key custody and trust remain external.")
entry("Native CDCL",
 "Generate all Boolean assignments by doubling a set of partial assignments per variable. Retain models satisfying each clause. A compressed refutation can be checked by assuming each learned clause false and propagating units to a contradiction.",
 "The public entry is proof/prove in sat mode. Enumeration has 2^n candidates. An empty search prefix is inconclusive and a satisfying assignment gives no refutation.")
entry("Native Lazy",
 "Search Boolean abstractions and reject inconsistent atom assignments by theory evidence. Replay arithmetic combinations, equality closure, bit decomposition, constructor clashes, array witnesses, quantified instances and polynomial identities in their respective theories.",
 "The public entry is proof/prove in smt mode. A finite set of instances need not cover an infinite theory. Each theory needs sound rules, explicit grounding conditions and an inconclusive result when limits bind.")
entry("Exact Symbolic",
 "Evaluate the objective on feasible finite assignments and discard dominated candidates. For symbolic bounds combine inequalities, split integer cases or transform ratios with justified denominator signs. Check both a bound and an attaining witness where required.",
 "Rational points cannot be exhaustively listed in an interval. A strict upper bound may have no attaining witness. Polynomial techniques and optimization guarantees are fragment-specific.")
entry("Two-State",
 "Represent transitions as pairs and evaluate was against the first state. Unroll paths up to k to seek bad states or transitions. For induction check initialization and preservation. PDR proposes stronger clauses whose adequacy must also be checked.",
 "Use bmc and invariant modes of proof/prove. Passing depth k leaves longer traces unresolved. A proposed strengthening must include all initial states and survive every allowed transition.")
entry("LTL-to-",
 "Pair each state with outstanding temporal obligations. Search the reachable product graph for a cycle satisfying acceptance and the chosen fairness conditions while violating the property. Alternatively certify strict progress with a well-founded ranking.",
 "A long finite delay and permanent starvation may share every observed event. Fairness is an assumption about infinite runs. A ranking needs a lower bound and a justified decrease on the relevant steps.")
entry("Stuttering",
 "Map concrete states to abstract states. Check each reachable transition for an abstract match or a permitted stutter. Identify symmetric states only under property-preserving permutations. Replay observed traces against initial conditions and step rules.",
 "Use refines and trace modes of proof/prove. One conforming trace is evidence for that run alone. Quotienting states that differ on an observed label can hide a violation.")
entry("Prolly Merkle",
 "Sort canonical key and value encodings, split at content-defined boundaries and hash nodes up to a root. Subtract reachable block sets for sync. A sorted-run store could merge signed updates by key and prune by range summaries.",
 "Mixed. Tree and store adapters exist, including relocated S3 and SQLite code. The atlas spine path is absent. Physical durability, atomic writes, collision assumptions and performance need separate checks.")
entry("WAL Journal",
 "Thread a log through expected-revision checks, idempotent receipts, checkpoints and replica replay. Merge eligible monotone facts by set union or lattice join. A model of consensus could count distinct eligible votes per term and log position.",
 "Mixed. The cited quorum path is missing. Local vote arithmetic alone cannot enforce persistent votes, delivery, leader authority or progress. Nonmonotone changes may require coordination.")
entry("Object-Store SPANN",
 "For the advertised design, partition vectors by centroid, encode residuals, prune under checked distance bounds, rank surviving vectors and combine lexical and vector ranks over permitted rows.",
 "Atlas claim only for this ANN and BM25 pipeline. The cited vector-ann path is absent. The separate core vector index returned different top hits at equal score and equal digest when insertion order reversed.")
entry("Sandboxed HTTP",
 "Decode requests, check admission and session state, dispatch the operation, then encode results or stream ordered changes. A tenant scheduler could fold queued requests with per-tenant credits, idle timers and persisted state.",
 "Mixed. HTTP, SSE, MCP and clients exist. The CLI registry lacks serve and the cited tenant and admission paths are absent. Real transport, authentication, isolation and fair scheduling require host guarantees.")
entry("Self-Hosted",
 "Represent the specification and target program as tagged trees. Check declarative obligations, fold child results into generated TypeScript, recompile the compiler using its own output and compare successive outputs against the seed and each other.",
 "The atlas count of 182 specs is stale. This checkout has 99 tracked .lion.json files under specs. Self-reproduction checks a fixed point. A consistently incorrect translator can reach one too.")
entry("Static Analysis",
 "Emit syntax facts keyed by position and lexical scope. Join references to bindings, arities and usage profiles. Query warnings and typed holes. Fold ordered patch operations over a copy and recheck the resulting syntax.",
 "A locally valid patch can change behavior or resolve a name in another scope. Binding and equivalence checks need the relevant program context. Dynamic eval limits static coverage.")
entry("Typed-Hole AST",
 "Represent holes and conflicts as typed nodes with source positions. A rename would replace only references resolving to the chosen binder. Three-way merge could compare each side against the base and leave unresolved conflicts as holes.",
 "Mixed. The "+cli.length+" registered commands include holes, fmt and check. The atlas AST command path is missing. The advertised view, edit, rename, merge-file, verify and doc commands are absent from this registry.")
entry("Declarative UI",
 "Build typed node descriptions from props and indexed children. Fold UI actions over state, lower the resulting tree to virtual nodes and derive patches by matching keys, types and positions. Preserve opaque island boundaries.",
 "Registry correction. "+ui.length+" UI bindings including node?. Equal rendered markup can hide different focus or selection. Actual patching, user events and imperative islands require the browser.")
entry("Formal UI/UX",
 "Turn nodes, styles and measured rectangles into facts. Evaluate hard constraints and skill rubrics separately. Gate generation on required checks, emit HTML or React from the tree and compare measured browser results with predicted geometry.",
 "The registry contains "+skills.length+" skills. Layout assumptions and empirical rubrics are distinct from browser observations. A checked viewport cannot establish every font, translation or device. No ui command appears in the current CLI registry.")
entry("Graph-as-Code Layout",
 "Join graph versions on stable IDs, label changes, collapse group members, route edges and derive enclosing regions from positions. Serialize the view and its inputs into standalone HTML or an encoded fragment.",
 "Geometry depends on the layout procedure, tie order, text dimensions and viewport. Round-tripping an encoded graph does not establish that a browser can render every possible artifact.")
entry("@lionlang/repl",
 "Track selection, open groups and edits as state. Project visible nodes and boundary edges into portals. Select inspectors by schema predicates and derive proof and trace views from recorded evidence. Treat worker and live server messages as events.",
 "A local projection cannot predict remote commits or worker results. Preserve source revisions, event order and actual certificate checks. An inspector label alone grants no proof credit.")
entry("TypeSafe AI",
 "Fold labeled requests into token counts, agreement windows, graduation state and an audit counter. Compare confidence thresholds, select local or teacher routes and derive rules from graduated observations.",
 "A classifier snapshot that drops sampling phase may change the next route despite identical predictions. Teacher labels, model availability and external calls must be supplied. Statistical confidence differs from a deductive guarantee.")
entry("Code-Attached",
 "For the advertised workflow, divide text into positioned passages, associate claims with exact source spans, conjoin quality checks and invalidate linked claims when a source is withdrawn or its relevant facts change.",
 "Atlas claim only. The cited citation-ingest implementation is absent. The current ingest command handles structured rows. Even a verbatim quote needs a judgment about relevance and evidential support.")
entry("Diátaxis",
 "Treat the documentation model as data. Evaluate embedded examples in pinned environments, join required topics against covered ones, render each target from the same definitions and stamp content hashes on assets.",
 "A synchronized export can repeat an inaccurate source claim. Execution results depend on the actual evaluator, versions and resource limits. Writing files and publishing the site are host actions.")
entry("3 Formal",
 "Encode expected architecture links, revisioned reasoning claims and research citations as relations. Join claims to evidence, detect stale hashes and missing or conflicting links, and retain quoted spans and origins.",
 "These are project workflows. Their predicates need current files and source material. A passing structural check cannot establish completeness of the source set or accuracy of interpretation.")
entry("Quality Proofs",
 "Enumerate required cases independently from observed runs. Anti-join for omissions, mutate code at identified positions, compare against independent oracles and group traces by workload, revision and outcome. Apply declared formulas to produce metrics.",
 "Coverage depends on the inventory and oracle. Agreement can miss shared errors. Benchmarks, process failures and resource consumption require observations. Finite examples do not bound all inputs.")
entry("Declarative Policy",
 "Materialize repository facts, derive violations per invariant, compare package and lockfile versions and order release waves by dependency closure. Recheck packed contents and observed publication state before advancing.",
 "Registry check. "+policy.length+" policy identifiers are listed, a different unit from the atlas extension count. Operating system state, credentials, registry responses and publication authority lie outside the pure checks.")
entry("Formal Verification &",
 "Compile cost and pricing scenarios to feasible sets and objectives, IAM and compliance to satisfiability, treasury and escrow to transition obligations, consensus to liveness and refinement, and UI cases to layout predicates. Render evidence and counterexamples.",
 "The eight named examples appear in the showcase inventory. Some labels retain earlier proof names while calls use proof/prove modes. A result covers the supplied model, assumptions and inputs. It cannot certify a deployed service.")
entry("Graph-as-Code,",
 "Use typed edges and path queries for company, research and engineering graphs. Join agents to eligible work, check booking and deployment rules, and select conflict-free subsets of hyperedges for schedules. Replay persisted requests for the edge example.",
 "The examples directory includes demonstrations beyond the "+inventory.regs.showcases.length+" named showcases. A model omitting a dependency can admit an invalid schedule. Durable Object execution needs external storage and request delivery.")
assert.equal(inventory.families.length,14)
assert.equal(sections.length,40)
assert.deepEqual(rows.map(({family,title})=>({family,title})),sections)
assert.equal(new Set(rows.map(x=>x.title)).size,sections.length)
for (const row of rows) {
 assert.ok(row.limit.length>=40 && row.recipe.length>=40)
 assert.ok(!row.limit.includes(";")&&!row.recipe.includes(";"))
}
assert.ok(["rules","laws","verify","sat","smt","bmc","invariant","refines","trace"].every(m=>modes.includes(m)))
assert.ok(["serve","view","edit","rename","merge-file","verify","doc","ui"].every(c=>!cli.includes(c)))
assert.ok(["db/search","proof/calc","proof/simp","proof/transport"].every(s=>!fn.includes(s)))
writeFileSync(import.meta.dir+"/atlas.json",JSON.stringify(rows,null,2)+"\n")
console.log(JSON.stringify({families:inventory.families.length,sections:sections.length,classified:rows.length}))
