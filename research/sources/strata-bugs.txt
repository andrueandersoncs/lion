# Bugs to fix

Bugs to fix in Strata, newest review 2026-11-27 at v0.5.0 (origin/main 5f039e07), found by reading the code; remove an entry in the PR that fixes it.

## Verification (soundness)

- [ ] **`mock Database` (a capability trait with a model) can't be generated.** Without models (as before) its contracts name `self.rows`, which `mock_method` refuses; letting `mock_of` hold the model for a capability trait gives `$mock_Database does not implement Database`, since `mock_of` leaves out the methods its `ensures` don't determine (`insert_row`'s is a `match`, `select_rows` has none). The mock needs, for a method left out, a generated result checked against its `ensures` with the models as its fields, and a new model value chosen to satisfy them. build-std_sqlite keeps its `Unreachable` stand-in until then.
  Where: compiler desugar `mock_of`, codegen `mock_method`. Source: orm-through-capability PR #737. Confidence: confirmed.

- [ ] **The solver ignores a record literal's field defaults.** `Query {}` with `limit: Option[Natural] = None`, and `Todo { project: p, title: "x" }` with `id: Int = 0`, leave the record's checks unproven; written out in full they are proven (std.orm's queries are written in full for this reason).
  Where: compiler.smt (record literals). Source: orm-through-capability PR #737. Confidence: likely (seen; a one-field reproduction still to write).

- [ ] **verify fuzzes an `impl`'s model and can't compile it.** In build-std_sqlite, `impl Database for Unreachable { model rows = no_rows(self) … }` gives `- Unreachable.rows skipped: it can't be compiled yet: error: can't compile the fuzzing of \`strata_verify_0_rows\`: no such function` (also with `model rows = Set[(String, KeyValue)] {}`). The case's verify step allows `skipped` until this is fixed.
  Where: compiler verify (fuzz-compile of models). Source: orm-through-capability PR #737. Confidence: confirmed.

- [ ] **A capability's model read as a field in a caller's contract is unknown.** In a user function taking `mut db: Database`, `ensures match it { Err(_) => db.rows == old db.rows, Ok(_) => true }` around `mut db.insert_row(s, [1])` is "not proven (values of the generic type `std.sqlite.Database` are not known)"; written `db.rows() == old db.rows()` it is proven. Inside the trait's default methods `self.rows` works.
  Where: compiler.smt (a model read on a trait-typed parameter). Source: orm-through-capability PR #737. Confidence: confirmed.

- [ ] **`extern c` results' `ensures it >= 0` are kept checks in a verified build.** `sqlite3_bind_parameter_count`'s and `sqlite3_column_count`'s (in `cli-a_transactions_insert_requires_its_rows`). `error_of`'s `% 256` isn't kept in that program.
  Where: compiler.codegen (kept checks of `extern c` results). Source: orm-through-capability PR #737. Confidence: confirmed.
- [ ] **An insert after `db.load` of the row it names is not proven inside a transaction.** `load`'s `ensures` names the table as `R.table().schema.table`, and `Table::table` (a derived function with a `comptime for`) is seen only through its contract, so it is not the `"project"` that `references_held` names. An `ensures it.schema.table == Self.table_name()` on `table` (or a static `table_name`) isn't compiled: codegen keeps it as a check and can't compile `comptime snake(Self.name or "")` there, nor `R.table_name()` in `Connection.load`. (The earlier "a value of an unexpected shape" for callers of `db.insert` no longer appears.)
  Where: compiler.smt (static calls of derived methods on a type parameter), compiler.codegen (kept checks with `comptime`). Source: orm-through-capability PR #737. Confidence: confirmed.


- [ ] **A cached verdict can go stale when a callee's body changes a caller's errors.** A function's key holds its callees' interfaces only (`"interface " + e.interface` for any `fn` not in `run`). Some of a caller's errors depend on a callee's body.
  One such error: a generic function whose body calls a method on a type parameter (`T.empty()`, `calls_on_type`) can't be passed as a value, so a body change of the callee adds or removes an error of each caller that passes it. The callee's interface hash doesn't hold that, and `keys_of` sees only headers; the interface hash could (a change to `binary.interface_hash` re-encodes the repository).
  Where: compiler.checked.keys_of; main.loaded_check; check.type_errors_with (`on_type`, `calls_on_type`). Source: review checker. Confidence: likely.
- [ ] **With a type that can hold a function taking it, every call of a function value of an unknown type is "may not terminate".** termination's `self_applied_call` flags a call through a function value whose type reaches such a type (`type Knot = { f: (Knot, Int) -> Int }`), a type parameter, or a type `expr_type` can't read, and a function value of such a type given to a builtin. In a program without such a type nothing changes (std has none). Sound but coarse: a call `g(x)` with `g` an untyped lambda parameter is flagged in any function of such a program.
  Where: termination.self_applied_call, termination.may_self_apply. Source: verify-precision-6. Confidence: sure.
- [ ] **A method call named like a total builtin is taken as the builtin when the function is judged for failing.** `smt.method_call_seen` (the one `cannot_fail` rule) answers yes for `x.push(v)` or `x.len()` without the receiver's type, so a type's own `push` that can fail (a `requires`) doesn't stop a caller from being seen through. Its value is still the method's, by its contract; only a run that fails inside the method differs. The receiver's type would tell them apart (`termination.expr_type` has it, `cannot_fail` walks without types). Counting every own method of the name instead made 6 std functions opaque (`mut out.push(x)` with some type's own `push`).
  Where: smt.method_call_seen. Source: verify-precision-6. Confidence: sure.
- [ ] **Recursive calls in `spawn`/`scope`/`race`/`await`/`select`/`comptime` are not looked at.** The arm that recurses lists `Interp | IfExpr | Binary | Unary | ListExpr | TupleExpr | CtorExpr | FieldOf | IsExpr | Return | Try | MutExpr | Fallback`.
  Where: termination.struct_expr (the last arm, `_ => ()`). Source: review prover. Confidence: sure.
- [ ] **A `for` over an adapter of a value whose type termination can't read stays unknown.** `termination.expr_type` reads types from bindings in scope, calls of the program's functions, builtins whose overload the arguments' types settle, fields, tuples, lists, and `match`/`if` values whose branches agree. It reads no type from a block with statements, a lambda parameter without a written type, a builtin result whose overload or type arguments aren't settled (`get(d, k)` with `d` a `Dict` literal), or a `match` with a branch it can't type. 28 compiler/ functions are unknown this way (`codegen.builtin_call`'s `drop(args, 1)`, `smt.shape`'s `rc.fields or []`), 20 compiler/ and 2 std for a `for` over a value the encoder doesn't model (`check.union_conflicts`, `std.orm.Query.all`).
  Where: termination.expr_type, termination.source_of. Source: termination-modelling PR. Confidence: sure.
- [ ] **A method call on a receiver of unknown type reaches every type's own method of that name.** Sound but imprecise: `d.members.filter(..).map(..)` in std.json.tags_of reached `std.array.Array.map`; it is proven now only because `Array.map` is. The checker's resolution (`check.mark_method_calls`, #626) tags a call only as a trait's or "other", not with the receiver's type, so it can't narrow these.
  Where: termination.calls_in, termination.recv_head. Source: termination-modelling PR. Confidence: sure.
- [ ] **Mutual recursion always unknown; tree recursion not proven to terminate (known).** Recorded in ~/dev/strata-bench/STRATA-ISSUES.md ("Tree recursion isn't proven to terminate. 52 and 68 functions respectively are reported 'may not terminate'"). The code has no measure search for components larger than one.
  Where: termination.analyze_with (`Some(other) => Err("it is recursive through ...")`). Source: review prover; ledger V7. Confidence: sure.
- [ ] **`build` and `verify` may still disagree on what is proven.** STRATA-ISSUES.md (ob-verify): "`strata build` lists 35 clauses as 'not proven' that `strata verify` reports as proven". One cause fixed in PR verify-soundness-3: an `ensures`, `assert` or call's `requires` holding a lambda was named with its parameters typed by `verify` and untyped by codegen, so `build` kept it. Codegen still matches checks by their text (`codegen.proven`, `check_hit`); the 35 were not re-counted.
  Where: codegen.proven, codegen.proven_fn, main.proofs_lines, main.check_key. Source: review prover; ledger V22. Confidence: possible.
- [ ] **Refined fields of recursive types make the solver reject checks.** STRATA-ISSUES.md (sql arms): "the solver itself reported this as its own bug". Not reproduced 2026-11-28 with `type Expr = | Lit(Int where it >= 0) | Add { l: Expr, r: Expr, n: Int where it > 0 }` (proven); the sql arms' own type is still to try.
  Where: smt sorts / datatype declarations. Source: review prover; ledger V8, V9. Confidence: sure.
- [ ] **A literal in an arm that can't be taken fails a `where it` result refinement at compile time.** `fn h(v: Int) -> Bool where it { match Some(v) { Some(s) => s == v, None => false } }` is rejected: "refinement violated at compile time in the value `h` returns: false does not satisfy `Bool where it`". The `None => false` arm is never taken.
  Where: check (compile-time refinement of a function's result). Source: smt-datatypes. Confidence: sure (reproduced).
- [ ] **An implementation's `requires` stronger than its trait's isn't reported on the `impl`.** `impl Div for Int` requires `other != 0`, which `Div.div` doesn't. A call through a bound is unknown for it (`smt.impl_requires`), but the `impl` itself is not flagged. `lint` sees one definition at a time, and core's and std's traits aren't among a program's own definitions; `verify` builds an implementation's method with the trait's `requires` then its own (`main.generic_method_decl`), so it could be a note on that method's verdict, or an obligation that the trait's `requires` imply the implementation's (core's `Div`/`Rem` for `Int` would then be reported).
  Where: smt.impl_requires; core.ops impl Div/Rem for Int. Source: PR runtime-memory-safety; verify-soundness-2 PR. Confidence: sure.
- [ ] **`verify` loses the value under `x!` for capability or trait calls in std.** When `x` is a call on a capability or a trait inside std, the facts about `x!` are lost.
  Where: verify. Source: ledger V3 (#574). Confidence: likely.
- [ ] **Callees in other modules are not analysed for termination in a by-name run.** A verify run naming some functions sees their callees in other modules only through their contracts.
  Where: verify (by name). Source: ledger V12. Confidence: possible.
- [ ] **Float fields compared as reflexive datatype terms.** A record with a `Float` field is a datatype term over an uninterpreted `Float` sort. `p == p` is `"true"` and `(= p p)` holds. If run-time equality compares floats IEEE-wise, a NaN field makes `p == p` false.
  Where: smt.sort_type (`"Float" | "_" => Some(opaque_sort(...))`), smt.eq (`VData` with `x == y` gives `"true"`, else `(= x y)`). Source: review prover. Confidence: possible.
- [ ] **A set made of a list of refined values isn't known to be valid.** `fn ids(xs: List[TaskId]) -> Set[TaskId] { set(xs) }` leaves its result unknown: `list_set` doesn't state that a set of valid elements is valid (that needs every member, a quantifier; the elements' facts are stated per position). The other half is fixed: a member of a valid `Set[TaskId]` or key of a `Dict[TaskId, _]` is a valid key (`smt.map_op`'s `contains`).
  Where: smt.list_set, smt.valid_term. Source: ledger V11; verify-precision-6. Confidence: sure (reproduced).
- [ ] **`old` inside a trait `ensures` lambda makes the method "skipped".** The method is not verified.
  Where: verify. Source: ledger V14 (#529). Confidence: likely.
- [ ] **`verify` reports an insert naming a missing row as "not proven" instead of refuted.** `sqlite.memory()` doesn't carry its empty model through `create`; a `delete` of a referenced row is refused only at run time.
  Where: std.sqlite models. Source: ledger V27. Confidence: likely.
- [ ] **A refinement evaluated where a value is made makes no obligation for the checks inside it, unless its type is in a signature.** The checks inside a refinement nested in a parameter's, result's or `let` annotation's type are obligations (at any depth: elements, fields, payloads, union members, function types). A type met only where a value is built in a body (`Box { h: xs }` with `Box` in no signature) has its refinement checked there, and the checks inside it are neither proven nor reported.
  Where: smt.own_parts (called from smt.function and smt.annotated), smt.check_type_at (refinements evaluated through `pred`). Source: nested-refinements PR. Confidence: sure.
- [ ] **A contract's function value passed to `find` leaves its checks unknown.** In a function's own contract, the checks of a function value passed to `map`, `filter`, `count`, `fold` or a function of the program are obligations for any element or argument. `find` applies its function itself, at a nested level, so it reports one unknown obligation, "the checks inside `…`". `fold`'s accumulator is an unknown value, so checks on it are unknown.
  Where: smt.builtin (`find`), smt.call_exprs (the `find` exception), smt.fn_arg_run (`fold`). Source: nested-refinements PR. Confidence: sure.
- [ ] **A bound trait's methods in another module are not modelled.** A call of one is "`get` is not modelled", so an impl's or method's bound can't change a verdict the prover reaches.
  Where: smt (methods of a bound's trait). Source: PR #629. Confidence: likely.
- [ ] **The fuzzer builds values of std types that break their own invariants.** Fuzzing a function taking a record with a `std.collections.SortedSet` field gave `SortedSet { root: Leaf, size: -325 }` and `SortedSet { root: Node { key: 1000, .. }, size: 484 }`: a size that is negative or doesn't count the tree. A failure found on such an input may be one no caller can reach.
  Where: the fuzzer's value generation for std types (main fuzz drivers / codegen `--fuzz-text`). Source: verify-crashes PR. Confidence: sure of the inputs, possible of a false counterexample.
- [ ] **`verify` of a small loop over a dict goes past 300 s.** `fn add(d: Dict[Id, Int], tasks: List[Task]) -> Dict[Id, Int] ensures all(tasks, t -> known(it, t.id))` with a `for t in tasks { mut out.insert(t.id, t.n) }` body (`Id = String where len(it) > 0`, `known` a `contains`) didn't finish in 300 s.
  Where: verify (loop invariant search or the solver on dict facts). Source: verify-soundness-4. Confidence: sure (seen once, under load).
- [ ] **Per-position facts aren't made where a nested element or a slice's set needs them.** By default a fact about every element is stated at the positions the code takes (`all_of`); `ms[k].content[j] > 0` from `all(1..len(it), i -> all(it[i].content, c -> c > 0))`, and `done == set(ks[..i])` kept by a loop, "need a lemma" and are fuzzed. Under `STRATA_QUANTIFIERS=forall` both are proven. The cases check both modes.
  The same at more places (old IDEAS.md, "Facts about every element, per instance"): With `all` facts and sets made of lists stated at the elements and keys the code reads (smt `all_of`, `list_set`), 16 functions proven with `STRATA_QUANTIFIERS=forall` are reported as needing a lemma. Equality of sets made of lists, where z3 compares at a key no term names (examples/tasks `memory.ids_none`, `id_set_step`, `ids_step`, `got_step`, `done_step`, `frame_ids`, `frame_got`, `outside_ids`, `outside_done`); an `all` over a dict's entries whose element fact is an `any` (`memory.listed_push`: `all(table.items(), (id, _) -> order.contains(id))`; the `any`'s witness as a function of the position, taken where the fact is applied, is made for lists only: smt `every`, `take_witnesses`); facts over slices and sets of ids through `with` and `unique` (`memory.some_new_here`, `some_new_kept`, `settled_insert`, `unlocked_insert`, `locked_insert`, `unique_push`), instances not traced. Also `cli-smt_proves_nested_quantifiers`'s `two_calls`, `reply`, `reply_last`, `prefix` need a lemma by default (proven with `STRATA_QUANTIFIERS=forall`): the input's fact at the result's witness (another range's element), and the inner `any`'s witness inside a named `all` fact (a skolem no goal instance reaches). Branch `quantifier-instances` made both and pushed the queries to the 2M budget (congruences over `Message`s with list fields).
  Where: smt.all_of, smt.forall_positions; tests/cases/cli-lists_are_known_by_position, cli-assert_by_proves_from_its_steps_alone. Source: quantifier-instances PR (#677; `zeroed` was proven at d7db1ada); `inner` gave up from contract-obligations (#656). Confidence: sure.
- [ ] **A generic callee's type arguments come only from a `let` annotation.** `mut q := empty_queue(policy)` stays at the generic sort for the prover; `mut q: Queue[T] := …` doesn't.
  Where: smt (type arguments of a generic call). Source: old IDEAS.md (1799da47), "Open questions" and "A script the solver rejects". Confidence: not rechecked.
- [ ] **A loop doesn't carry facts about a dict's values or a list's set.** `frequencies`' loop doesn't carry "every count is Positive" (a dict's values through a loop) nor `set(ws)` facts.
  Where: smt (loop invariants over dicts and sets). Source: old IDEAS.md, "Open questions". Confidence: not rechecked.
- [ ] **`excluding` with `List` keys of a generic key type, and `unique(xs + [x])`, aren't modelled.**
  Where: smt (written proofs' helpers). Source: old IDEAS.md, "Written proofs". Confidence: not rechecked.
- [ ] **Termination's and the invariant search's rejected queries count as not proven, with no message.** A script the solver rejects there is reported as not proven, and the solver's error isn't shown.
  Where: termination, smt.infer_invariants (rejected scripts). Source: old IDEAS.md, "A script the solver rejects". Confidence: not rechecked.
- [ ] **A `for`'s whole-list `ensures` isn't proven.** `ensures it == xs.map(x -> x * 2)` on a `for` that pushes `x * 2`: "not proven: … possible counterexample: xs = [] (depends on comparing lists (their elements are equal only where taken)) … after `for`, no invariant bounds `out`" (rechecked). Counting through `filter`, and `ensures` that call functions leaving a `for` unindexed (query size): not rechecked.
  Where: smt (list models, `for` loops). Source: old IDEAS.md, "A for keeps its ensures"; rechecked 2026-11-30 with v0.5.5. Confidence: confirmed for the first.
- [ ] **Table models: a model named `keys`, sets of lists, nesting depth, a concrete `Connection`'s empty model.** A trait model named `keys` is read as the builtin; the solver has no sets of `List`s nor of unions holding `Float`; contracts nest only 4 deep; a concrete `Connection` doesn't carry its empty model through `create` and inserts. (An insert of a missing row and `delete`/`all` found by short name are entries above.)
  Where: smt (models, sets of compound values). Source: old IDEAS.md, "Keys of tables". Confidence: not rechecked.
- [ ] **A caller relying on a shared law's model across calls gets "not proven", with no counterexample.**
  Where: smt (models across calls). Source: old IDEAS.md, "Shared laws". Confidence: not rechecked.
- [ ] **Generic traits have no mocks, and std's traits have no models when a program is desugared without std.**
  Where: desugar (mock_of, trait models). Source: old IDEAS.md, "Trait models". Confidence: not rechecked.
- [ ] **Mutually recursive helpers in contracts aren't seen through.**
  Where: smt (helpers as SMT definitions). Source: old IDEAS.md, "Helpers in contracts as SMT definitions". Confidence: not rechecked.
- [ ] **Nested quantifiers: a witness moved by a concatenation in front (`a + b`) isn't found.** `drop_first` is neither proven nor refuted; helper calls in a body (not a contract) are known by their contract only.
  Where: smt (witnesses of nested quantifiers). Source: old IDEAS.md, "Nested quantifiers by polarity". Confidence: not rechecked.
- [ ] **A dict's `keys` and `values` are known by length only, and `map_values` isn't modelled.** `keys`, `values`, `items` and `to_list` of a dict make a list of its length whose elements are untracked; smt has no case for `map_values`. A dict nested in a datatype isn't shown in a counterexample (not rechecked).
  Where: smt.builtin (`keys`/`values`/`items`/`to_list`: `new_list(…, Untracked)`). Source: old IDEAS.md, "Dicts and sets in the solver"; rechecked by reading smt. Confidence: sure for the first two.
- [ ] **String functions unknown to the prover.** `to_upper`, `to_lower`, `is_alpha`, `split`, `lines`, `repeat` and a string's `reversed` aren't modelled; `trim` is, by its length bound only.
  Where: smt.builtin (no case for them; `reverse` only for lists). Source: old IDEAS.md, "Verification: SMT"; rechecked by reading smt. Confidence: sure.
- [ ] **A lambda's call of another recursive helper is seen through at each element.**
  Where: termination, smt (helpers called from a lambda). Source: old IDEAS.md, "Termination and helpers". Confidence: not rechecked.
- [ ] **A user's own `it.next()` loop over an iterator isn't shown to end.**
  Where: termination (loops calling `next`). Source: old IDEAS.md, "Iterators and FiniteIterator". Confidence: not rechecked.
- [ ] **Nested quantified facts with strings time out; `lex.lex`'s and `main.verify_file`'s invariant searches pass the 2M budget.** (A non-empty list is shown as a counterexample now: `input: [3, 0, 0]`, found by the solver.)
  Where: smt.infer_invariants. Source: old IDEAS.md, "Loops and invariants"; the counterexample part rechecked 2026-11-30 with v0.5.5. Confidence: not rechecked for the rest.
- [ ] **A refinement calling a function with a `requires` is evaluated without the call site's path condition.**
  Where: smt (refinements checked where values are made). Source: old IDEAS.md, "Values made as they are read". Confidence: not rechecked.
- [ ] **Values don't keep their facts through loops and `mut` calls.** They are refreshed to their type's guarantees.
  Where: smt (datatype values across loops and `mut` calls). Source: old IDEAS.md, "Values as SMT datatypes". Confidence: not rechecked.
- [ ] **No obligation per `match` arm that it can match.** Arms the checker can't see are unreachable aren't reported.
  Where: smt (match coverage). Source: old IDEAS.md, "Match coverage with the SMT solver". Confidence: not rechecked.
- [ ] **Floats in the prover: what was left.** In order: cheaper bound checks at unproven calls (a magnitude kept with the array, set by the constructors and operations, so `within` is O(1)); asymmetric bounds (`mul` of 1e200 and 1e-200); exact facts where proofs need them (integer-valued results, or the FP theory for one small query); the fuzz JIT of a large module (std.array's verify).
  Where: smt (floats). Source: old IDEAS.md, "Floats in the prover", its "Left, in order" (git show 1799da47:IDEAS.md). Confidence: not rechecked.
- [ ] **The prover writes a query that mixes sorts for a record field of a sized type.** `binary.encode_module_kept`'s `e.offset + e.size`: "the prover wrote a query that mixes sorts" (`Int` and `U32`); the function is fuzzed.
  Where: smt (sized integer fields). Source: REBUILD.md, "The format trials as recorded in the lab" (stable ids, found, not fixed). Confidence: not rechecked.
- [ ] **`cli-smt_proves_nested_quantifiers`' `stray` is found by the fuzzer before the solver.** The case accepts either; not looked into.
  Where: smt, verify's order of solver and fuzzer. Source: REBUILD.md, "The format trials as recorded in the lab". Confidence: not rechecked.

## Type checker

- [ ] **`view` rewraps a long doc line, so its first round trip changes the definition.** A stored `///` line past the width is written as two; edited back it is stored as two (std.json, std.http, std.agent and 13 compiler modules were re-stored so in the core-types-by-path PR); the second round trip changes nothing.
  Where: compiler.text (doc wrapping), edit. Source: core-types-by-path PR. Confidence: sure.
- [ ] **A bound with type arguments met through a supertrait or a blanket `impl` is unknown.** `bound_args_met` reads the arguments from the type's own `impl` of the trait or a type parameter's bound on that trait; reached any other way, the call is "could not work out whether `X` implements `Tr[A]`".
  Where: compiler.check.implemented_args. Source: full-names PR. Confidence: sure.

- [ ] **A concrete value isn't taken as a trait value in `+` and `==`.** With `xs: List[Out]`, `xs + [Tally { n: 7 }]` gives "`+` operands: expected `List[Out]`, found `List[Tally]`"; with `one: Shape`, `one == Square { side: 1.0 }` gives "`==` operands: expected `Shape`, found `Square`". A `let` with the trait type takes both. Codegen builds the original forms, but `one == Square { side: 1.0 }` gave `false` (the golden recorded it), where `one == same` with `let same: Shape = Square { side: 1.0 }` gives `true`. `codegen-constructs` (trait_places) and `codegen-programs-4` (methods_and_traits) go through a `let` until this is fixed.
  Where: compiler.check, binary operators' operand types (no wanted type from the other operand). Source: build-fails-on-errors PR. Confidence: sure.
- [ ] **In std.array, a decimal literal beside `max` or `min` called as a function is a `Real`.** `max(k, 1.0)` and `min(k, 1.0)` with `k: Float`, in a function of std.array, give the literal the type `Real`, so smt reads it as an unknown value ("a value of an unexpected shape"). The same function in std.time, or in a `--file` program with types that have methods `max` and `min`, types it as a `Float`; `k.max(1.0)` is a `Float` in std.array too. std.array's three array types have methods `max` and `min`, and `Array.scale` keeps `float(1)` for this reason.
  Where: not found; to look at: check.infer_call (the built-in branch), check.dec_unmarked (a literal with no recorded type becomes a `Real`). Source: nested-refinements PR. Confidence: sure of the behaviour, not of the place.
- [ ] **Trait obligations are not tracked in packages.** `ast.TraitDef(t) => if d.module == "" { own_traits.insert }`, with the comment "In a package, names are qualified in ways the obligations don't follow." In a package, `own_trait_of` always gives `None`, so a trait method used as a function (`price(x)`, `xs.map(price)`) is `TAny`, and `true.price()` makes no obligation.
  Where: compiler.check.type_errors_with (`own_traits`), own_trait_of, trait_fn_of. Source: review checker. Confidence: sure.
- [ ] **`noalloc` trusts every receiver it can't type.** `TList(_) | TAny | TVar(_) => ()` for loops, `TAny` for method receivers, and `_ => None` for arithmetic.
  Where: compiler.check.noalloc_typed, allocating_arith. Source: review checker. Confidence: sure.
- [ ] **A type nothing fixes stays `_`, and `==`/hashing skip it.** A `_` part of a value is compared as `true`; there is no error for a value with a `_` part that is made.
  Where: checker / codegen. Source: ledger C16 (#563, #565 partial). Confidence: likely.
- [ ] **The lint rewrite renames `it` by substitution.** A refinement conjunct that holds a lambda with its own `it`, or that names a variable called like the parameter, would be captured or renamed wrongly when it is moved into a `requires`.
  Where: compiler.lint.fn_shapes (`renamed(c, "it", p.name)`). Source: review checker. Confidence: possible.
- [ ] **A match the syntax check can't type is found only by `verify`.** `match p.op` errors surface only in `verify`.
  Where: checker. Source: ledger C21 (#416). Confidence: likely.

- [ ] **Narrowing by a proven `ensures`: a field read of a variable bound from an undecided call is an error, and a trait's default method isn't narrowed.** (A match on a method the checker doesn't type is the "Known:" entry above.)
  Where: check (narrowing of results). Source: old IDEAS.md, "Proven ensures narrow the result". Confidence: not rechecked.
- [ ] **An operator call of two literals is an `Int` where a builtin wants an `I64`.** In the runtime's own check (`main.core_rt_text`), `raw_alloc(1024 * 24)` is refused; a plain function's argument is fine. core.rt writes `raw_alloc(24576)`.
  Where: check (literal types in operator calls given to builtins). Source: REBUILD.md, "The format trials as recorded in the lab" (found, not fixed). Confidence: not rechecked.
- [ ] **`select` and `race` bodies aren't checked, nor `close` on every path, and `Task` isn't in written types.** `compiler/check` doesn't look inside `select`/`race`.
  Where: check (concurrency forms). Source: old IDEAS.md, "Concurrency". Confidence: not rechecked.
- [ ] **In a package, a call of another module's `T: Json` function with a record of the caller's is "could not work out which type must implement".** Module `a`: `from std.json use Json` and `pub fn h[T: Json](x: T) -> Int`; module `main`: `type Plain = { n: Int }` and `a.h(Plain { n: 1 })` is "calling `a.h`: could not work out which type must implement `std.json.Json`; add a type annotation", where a script says "`Plain` does not implement `std.json.Json`". `a.h(1)` passes, and `a.ident(Plain { n: 1 })` binds `T` to `Plain`.
  Where: check (bounds of another module's function, std.json read in part). Source: checker-holes-3. Confidence: sure (reproduced on main).

## Front end

- [ ] **Refinements written as type arguments are hoisted to root-level aliases keyed by their printed text.** `text := type_text(a); if !contains(all, text) { … made.push((base, pred)) }`.
  Where: desugar.inline_refinements (compiler.desugar.st:1431), desugar.unrefined_type. Source: review front-end. Confidence: likely.
- [ ] **Pattern parameters become `$pN` with `let`s at the top of the body, so `decreases` is refused.** `"a function with a parameter written as a pattern can't have a decreases clause yet"`. Recorded in IDEAS.md:1051. The `$p{len(out)}` rename is information passed by naming, and `text.fn_view` and `text.lambda_view` have to reverse it by matching `Let { value: Var(v) }` shapes.
  Where: parse.fn_rest (compiler.parse.st:3159), parse.params_bound. Source: review front-end. Confidence: sure.
- [ ] **A bare record pattern `{ x, y }` is not a pattern anywhere.** `for` and `:=` now refuse a pattern that may not match (`check.unmatched_by`); a record pattern without its type's name is still not read as a pattern.
  Where: parse (patterns). Source: front-end-roundtrip PR. Confidence: sure.
- [ ] **A module has one import line per module.** Stored definitions are named by `desugar.decl_name`, and `use m`, `use m as x` and `from m use …` are all named `use m`, so `edit` refuses two of them for one module ("`m` is imported twice"). Step 1 is done: `binary.entry_with` reads a `from m use …` entry named `from m use` too (`binary.header_names`). Left, once a release has step 1: name `from m use …` that way in `decl_name` (and `codebase.edit_key`, `main.given_twice`), and re-encode the repository's files.
  Where: desugar.decl_name, binary (header entry names), main.given_twice. Source: front-end-roundtrip PR. Confidence: sure.
- [ ] **Derives and `comptime`: an element at an index known only at compile time can't be read; "more than one `List` field" isn't reported.** (`setting(..)` reads strata.toml now, for the keys `deps.package_settings` lists: checked by front-end-3.)
  Where: derive, comptime. Source: old IDEAS.md, "Derived traits, comptime". Confidence: not rechecked.
- [ ] **Desugared code names `take`, `len`, `to_list` and `real_of` plainly.** compiler/smt's loop rewriting (beside its `$for_xs{n}` names) and check's and codegen's internal `to_list`/`real_of` aren't hygienic, so a program's own function of that name may be taken.
  Where: smt (loop rewriting: `take(xs, i)` for a `for`'s visited prefix, smt.st's `Var("take")`), check, codegen. Source: old IDEAS.md, "Desugared code calls the built-ins". Confidence: possible: a program with its own `take`, `to_list` and `real_of` beside a `for` over a list and over a set runs and verifies as without them (front-end-tools-leftovers PR); a case where the loop's prefix matters to the proof wasn't found.
- [ ] **A root-module local named like a rewritten function is rewritten too.**
  Where: desugar (rewritten calls). Source: old IDEAS.md, "Networking". Confidence: possible: locals named `print`, `len` and `to_string` in `main` run as written (front-end-tools-leftovers PR); which functions are "rewritten" isn't recorded.
- [ ] **A spread into a method is shown written out when another method of that name takes other parameters anywhere in the program or std.** std.array's `add(self, other)` beside a program's `add(mut self, x, y)`: `cli-spread_a_record_into_a_call` expects `mut t.add(p.x, p.y)`. Operator traits' impls don't count.
  Where: sugar (spreads shown again). Source: REBUILD.md, "The format trials as recorded in the lab" (found, not fixed). Confidence: not rechecked.

## Code generation

- [ ] **A program's own function named like one std calls takes std's calls in a `--target wasm32` build.** A package defining `pub fn at(xs: List[Int], i: Int) -> Int` with `derive TypeScript` fails to build for wasm32: std.json's `json_number_end` calls core's `at` (a string's character), and the IR calls `strata:at`, the program's, comparing its `i64` with a string constant (`clang for wasm64 failed: constant expression type mismatch`). The native build of the same names works (std precompiled).
  Where: codegen's call lookup by short name when std is compiled with the program (wasm32). Source: main-cases-green-6 PR (writing build-wasm_ts's fault step). Confidence: sure (reproduced; renaming the function to `element` builds).
- [ ] **Building, running and verifying deeply nested code takes much more memory than checking it.** A list nested 600 deep (`len([[[…1…]]])`): `check` 63 MB, `build --no-verify` 560 MB, `run` 580 MB, `verify` 720 MB (uncached); 1000 deep: `run` 2.2 GB, `verify` past 2.3 GB (killed). A 990-term sum: `build` 98 MB, `verify` 244 MB.
  Where: codegen (lowering of nested literals), the JIT, verify (where it goes not measured). Source: front-end-tools-leftovers PR (measured with /usr/bin/time). Confidence: sure (the numbers); unknown (the cause).
- [ ] **A `match` on a sum holding core's `Ok[Int]` beside an atom doesn't compile.** `type Outcome = Ok(Int) | Fail` (a union of core's `Ok[Int]` and `Fail`, ISSUES.md 25) checks, but `match o { Ok(n) => f"ok {n}", Fail => "fail" }` fails in `run` with "not compiled yet: `n` as a value, in `n`" at the pattern's `n`.
  In codegen the scrutinee's type is `Outcome$own | _`: the member `Ok[Int]` lowers to `TAny`, and the pattern keeps the short name `Ok`, which `types.ctors` doesn't hold (it holds `core.types.Ok`), so `binds` binds nothing (seen with a debug build in the codegen-runtime-3 PR). Which reading of `Ok(Int)` holds is ISSUES.md 25.
  Where: compiler.codegen (patterns on a union member that is one of core's variants). Source: full-names-2 PR. Confidence: sure (reproduced).
- [ ] **A method's type parameter known only from an untyped lambda argument is compiled as unknown, and the value it carries reads as 0.** std.actor's `Actor.ask[A](self, make: (Reply[A]) -> R) -> Option[A]` called as `counter.ask(reply -> Get(reply))` gives `Some(0)` where the server answered 3; `counter.ask((reply: Reply[Int]) -> Get(reply))` gives `Some(3)`. The checker infers `A = Int` either way. (Lab trial 11, case build-an_actor_serves_shared_state.)

- [ ] **A proven check at an expression written twice in a function stays.** A site is its expression's text (`text.check_site`), so `codegen.proven` leaves a check out only where its text occurs once in the function: `xs[i] + xs[i]` keeps both index checks though both are proven. An integer literal's check is decided while compiling (`codegen.literal_satisfies`), so two `mut i: Natural = 0` lose theirs; any other value keeps it. Node ids for sites would let it leave them out.
  Where: text.check_site, codegen.proven, smt (`Vc.here`). Source: verify-soundness-2 PR. Confidence: sure. Not done in the codegen-runtime-2 PR: smt and codegen would have to number the occurrences of a text the same way (both see only the expression, no position), so it is one change across smt and codegen.

- [ ] **A list literal of tuples or records is built again on every evaluation.** `constant_list` makes a constant block only of `Int` literals, string constants and field-less constructors, so `comptime decode(…)` in std.unicode (`perl_word`, `perl_space`, `perl_digit`, the grapheme tables) allocates hundreds of tuples on each call. std.unicode's property tests use flat `Int` tables (`flat`, `contains_bound`) for this reason.
  Where: codegen.constant_list. Source: speed-2 PR. Confidence: sure.
- [ ] **`matches` still parses and compiles its pattern on each call when the pattern isn't a literal or needs the Pike VM.** Only a literal pattern a DFA can match (`std.regex.matcher` gives `Deterministic`) is compiled while compiling; `\b`, line anchors and patterns past the DFA's limits go through `match_code` each time.
  Where: codegen.regex_matches, std.regex.match_code. Source: speed-2 PR. Confidence: sure.
- [ ] **Cancellation checks match methods by name.** `Fixed.take` checks for cancellation because `Line.take` waits.
  Where: codegen (cancellation). Source: ledger G13 (#435). Confidence: likely.
- [ ] **Remaining codegen gaps.** A list of a union of records inside a run-time `ensures`, the built-in `level_or_empty` on a Dict, the constructor `Cancel` in `strata_run_call`. (`[]` in a record literal compiles and frees everything: `Bag { items: [], name: "a" }`, checked in the codegen-runtime-3 PR.)
  Where: codegen. Source: ledger G21 (#455 partial). Confidence: possible.
- [ ] **Cold and warm builds of the same compiler differ by a few bytes.** `compile_part` reads parts with LLVM's IR parser, not c/ir.c's; one `eval` function's alignment differs.
  Where: codegen.compile_part. Source: ledger G26 (#434, #427). Confidence: likely.
- [ ] **Memory verdicts fall back to the worst case in five places.** Calls of a local closure keep every argument (`is_it(x)` in `codegen.hint_subject`). Operators other than comparisons keep their operands even when the result is only read, because an operator's `impl` isn't looked up. Built-ins that take a function (`map`, `filter`) count as storing their arguments. `stack_let` and `stack_arg` use roots' `kept` and run without types, so a kept field path also keeps a record off the stack. `builtin_head` counts the program's functions of that short name for a `String` receiver, so a std function named `split` makes `s.split(..)` keep `s`. An `Interp` with one part may give back its part, so `f"{p.name}"` stays kept.
  Where: codegen.kept_by, codegen.escapes, codegen.stack_let, unique.head_of, unique.builtin_head. Source: PR #654, PR #662, PR #669. Confidence: sure.
- [ ] **`mut_method` trusts `exit` of every short-name candidate for an unresolved receiver.** That is sound while every `impl` method is registered, and only while built-ins and mocks keep a `mut self` held once.
  Where: unique.mut_method. Source: PR #647. Confidence: possible.
- [ ] **A concrete variable passed as a `mut` trait parameter that the callee assigns a trait value is refused while compiling.** `for_impls` compiles the callee for the argument's own type (`impl.N`), so `b = after` (a trait value, from `(k, after) := grown(b)`) can't be stored in the concrete slot: `run` and `build` say "not compiled yet: assigning a trait value to `b`, a `mut` trait parameter given a concrete variable (ISSUES.md 31)" (it crashed with signal 11 or grew past 2 GB before the checker-codegen-leftovers PR). Assigning a value of the instance's own type (`mut c := b; …; b = c`) runs, and so does a caller's variable of the trait's type (`mut c: Box = Named { … }`). Keeping the parameter a trait value in the callee instead makes every such call crash, as the caller passes the concrete slot. Whether such an argument is refused by the checker, or the caller's variable must be a trait value, is ISSUES.md 31; std.http's `answer` writes `mut c: Stream = conn` until then (`serve_connection` assigns `conn`). Case: `build-a_trait_value_assigned_to_a_concrete_mut_parameter`.
  Where: codegen.for_impls (instances for trait parameters), codegen.stmt_node (the refusal). Source: codegen-runtime-3 PR (std.http's server hung); checker-codegen-leftovers PR. Confidence: confirmed.
- [ ] **Proven checks stay in trait methods' compiled code.** Compiled names differ from verify's labels.
  Where: codegen (removing proven checks). Source: old IDEAS.md, "Proven checks leave the compiled code". Confidence: not rechecked.
- [ ] **A nested comprehension whose inner source is an iterator is built as a list, not lazily.** `[x + b for x in xs for b in s.bytes()]` joins each inner iterator's list to the list made so far (`$acc + inner`); a lazy `flat_map` would keep it an iterator. (Before the checker-codegen-leftovers PR the inner iterator's bytes were read as a list's and the program grew past 5 GB; case `build-a_nested_comprehension_over_an_iterator`.)
  Where: desugar/codegen (comprehensions over iterators). Source: old IDEAS.md, "Iterators and FiniteIterator"; checker-codegen-leftovers PR. Confidence: sure.
- [ ] **In-place updates don't reach paths deeper than one field, sums with several variants, or a `mut` field.**
  Where: codegen (in-place field updates). Source: old IDEAS.md, "Error handling, strings and mutation". Confidence: not rechecked.
- [ ] **A miscompile found with regions forced on is not fixed.** No reproduction was recorded with it.
  Where: codegen (scoped allocation from roots). Source: old IDEAS.md, "Memory: scoped allocation from roots". Confidence: possible.
- [ ] **The verifier crashed on body-walking functions (`smt.pass_walk`) at main b5ab99e1.** No function was recorded with it.
  Where: smt.pass_walk, unique. Source: old IDEAS.md, "Memory: static uniqueness". Confidence: possible.
- [ ] **`mut v.m(…)` reading `v` in another argument still finds it shared.**
  Where: unique (a mut receiver read by another argument). Source: old IDEAS.md, "A mut variable read by another argument". Confidence: not rechecked.
- [ ] **`unique`'s analyses each run in their own arena, a workaround for a flaky dup of a freed object.** The old note says it can go; it is still there (`arena(() -> analyzed(…))`).
  Where: unique (the per-analysis arena). Source: old IDEAS.md, "A flaky dup of a freed object". Confidence: possible (the cause may be fixed).
- [ ] **The empty list literal `[]` is allocated each time.**
  Where: codegen (list literals). Source: old IDEAS.md, "Memory: fixes by per-site counters". Confidence: not rechecked.
- [ ] **An assertion's message shows a record update lowered.** `p == Point { y: 3, x: p.x }` for `Point { ..p, y: 3 }`: `desugar.records_lowered` runs before codegen prints the expression (case `codegen-programs-4` blessed).
  Where: desugar.records_lowered, codegen (assertion messages). Source: REBUILD.md, "The format trials as recorded in the lab" (found, not fixed). Confidence: confirmed (`assertion failed: p == Point { y: 3, x: p.x }`, checker-codegen-leftovers PR).

## Runtime and core

- [ ] **A connect to 127.0.0.1 fails at once with "connect: Operation timed out" on a loaded machine.** build-std_net's HTTP program, run once right after its build at load ~10, gave `Failed { message: "connect: Operation timed out" }` for 3 of its 4 requests within seconds (a real connect timeout takes 75 s, `net.inet.tcp.keepinit`); 246 runs after it, up to 16 at once at load 16-18, all passed. A suspect, not tested: the Mac's Proton VPN transparent-proxy network extension, which sees every new process's flows. The case now makes a request again while its connect fails (up to 4 times), and cli-markup_pages waits up to 40 s for its server, with curl's retries.
  Where: runtime.c `std_net_connect` (or the machine), tests/cases/build-std_net/http.st. Source: main-cases-green-6 PR (bugfix-wave-4 log: "build-std_net failed once with connect timeouts at load ~80"). Confidence: unsure (seen once; cause not found).
- [ ] **The JIT never frees modules.** `jit_fuzz_load` keeps up to 4096 (`static LLVMOrcLLJITRef fuzz_jits[4096]`), so a long-lived process grows with every `check`, then fails with "too many modules compiled".
  Where: compiler/c/jit.c. Source: ledger R2. Confidence: sure.
- [ ] **Every program linked with std polls for cancellation after each runtime call that may panic.** Recorded in IDEAS.md lab-fleet bugs: "Every program linked with std counts as supervising, so it polls for cancellation after every runtime call that may panic".
  Where: runtime.c soft_fault / strata_cancel_any (and codegen's cancel points). Source: review core-runtime; ledger G12. Confidence: sure.
- [ ] **A big integer literal is re-parsed on every evaluation.** `int_lit(s)` builds the number from its decimal digits each time it is called. IDEAS.md lab-fleet bugs: "An integer literal of 2^62 or more is re-parsed from its digits each time it is evaluated; `to_u64`'s precondition holds one, so every `n.to_u64()` allocates".
  Where: core.int.int_lit. Source: review core-runtime; ledger G11. Confidence: sure.
- [ ] **The prover takes `matches` and `sum` of Floats to always return.** They have no `requires`, but `matches` fails on an invalid pattern and `sum(xs: List[Float])` on a total that isn't finite (core.builtins' header says so). `verify` of `print(matches("abc", "a(b"))` proves every check, then the cross-check faults ("a bug in the prover").
  Where: core.builtins `matches`, `sum`; smt (how a builtin without `requires` is encoded). Source: review core-runtime; codegen-runtime-2 PR. Confidence: sure.
- [ ] **`strata_host_run` is macOS-only.** It uses `posix_spawn_file_actions_addinherit_np` and `addchdir_np` (Apple or very recent glibc), and `F_SETNOSIGPIPE` (macOS). (Its leak of `argv` on early errors was fixed in the codegen-runtime-3 PR.)
  Where: runtime.c strata_host_run. Source: review core-runtime. Confidence: sure.
- [ ] **Recursion depth depends on how a program runs.** A native binary's `main` runs on the default stack; the JIT uses a larger one.
  Where: runtime (stack). Source: ledger R6. Confidence: likely.
- [ ] **The task runtime builds only on arm64 macOS.** Tasks are coroutines on carriers (#709): the context switch (`strata_context_swap`) is arm64 assembly, I/O waits use kqueue, and `strata_blocking_call` relies on arm64's argument registers (8 integer, 8 float, in their own order). Another architecture stops at `#error`, and a system without kqueue doesn't build. Linux needs an epoll carrier and x86-64 its own switch and argument registers (6 integer, 8 float).
  Where: runtime.c (strata_context_swap, the carrier's kqueue, park_fd, blocking_call_job). Source: green-tasks PRs #709, #714. Confidence: sure.
- [ ] **A `blocking` `extern c` function takes at most 8 integer and 8 float arguments, and no struct by value.** Codegen copies the arguments into a 20-word block (`BlockingCall`), and refuses more with `not_yet`.
  Where: codegen.foreign_call / blocking_call; runtime.c BlockingCall. Source: green-tasks PR #714. Confidence: sure.
- [ ] **`all` and `any` have no `Dict` or `Set` overloads.** core/builtins declares them on `List` only.
  Where: core/builtins, smt.builtin. Source: old IDEAS.md, "Frames, key sets and uniqueness"; rechecked by reading core. Confidence: sure.
- [ ] **A string's `reversed` and `repeat` go through `join`.** Their costs are O(n log n) and O(t log n) (core/builtins' docs), where O(n) is possible. (`range(a, b)` outside a `for` builds the list, as its type `List[Int]` says.)
  Where: core/builtins `reversed(String)`, `repeat`. Source: old IDEAS.md, "Builtins viewable"; rechecked by reading core. Confidence: sure.
- [ ] **core.float's `float_show`, `float_fixed` and `float_parse` are unused.** No caller in core, the runtime or the compiler (runtime.c has its own `strata_show_float`, and codegen calls `strata_show_float_fixed`).
  Where: core/float. Source: old IDEAS.md, "Speed"; rechecked by grep. Confidence: sure.
- [ ] **Unused prelude dict and set functions.**
  Where: runtime/prelude.strata. Source: old IDEAS.md, "Known gaps" (lab-fleet tool bugs). Confidence: not rechecked.
- [ ] **A blocking wait looks at every thread.** O(threads) per blocking wait.
  Where: runtime.c (blocking waits). Source: old IDEAS.md, "Concurrency". Confidence: possible (the green tasks of #725 changed the scheduler since).
- [ ] **Counts by allocation site leave things out.** core.rt's and runtime.c's own operations, arena blocks and dups through trait tables aren't counted by site, and there are no counts of live objects by type.
  Where: runtime.c, core.rt (per-site counters). Source: old IDEAS.md, "Memory: per-site counters", "Memory: where memory goes". Confidence: not rechecked.

## std

- [ ] **The fuzzer overflows its stack on a recursive union parameter.** Fuzzing a function taking std.orm's `Cond[R]`/std.sqlite's `Filter` (`Both`, `Either`, `Negated` holding filters) crashed with a stack overflow; generation needs a depth bound. Proven functions avoid it (`Todo.filter`).
  Where: verify's value generator. Source: orm-through-capability PR #737. Confidence: likely.

- [ ] **A refinement of a record read through `db.load` is unknown.** In `examples/todos_db`'s `finish`, `{ ..t, done: true }` of a `t` from `db.load(k)` keeps its refinement check at run time, since `R` is generic in `load`'s contract (see "The result of a generic record operation...").
  Where: compiler.smt. Source: orm-through-capability PR #737. Confidence: confirmed in todos_db.

- [ ] **A key of several columns can't be loaded or deleted through `Key[R]`.** `key_value_of` gives such a key as one `String` (`debug` of its values), and `Key.values` gives back one value, so `db.load(k)` of a `Key[Slot]` (`derive Table for Slot { key (shelf, slot) }`) is `Err(WrongParameters { given: 1, wanted: 2 })`. `build-std_orm` inserts its `Slot`s without loading them back. `KeyValue` needs a variant holding a list of values, or `Key[R]` the values themselves.
  Where: std.sqlite.key_value_of, std.orm.Key.values. Source: orm-through-capability PR #737. Confidence: confirmed.

- [ ] **Bodies are UTF-8 text only, and have no streaming limit.** Recorded in IDEAS.md (std.http, "bodies are UTF-8 text. Not built: streaming bodies…, binary bodies"). So no images, uploads or gzip. `Body.rest()` reads with no `body_limit`.
  Where: std.http (Request.body, Response.body: String), Body.rest. Source: review std. Confidence: sure.
- [ ] **`Real` in a declared union is a new atom.** `type V = String | Real` makes `Real` an atom member of `V` (`V$own`), not core's `Real`: `Real.from_int(1)` as a `V` is "the built-in `from_int` on (V$own, Int)", and `derive Json for V` fails with "`make()` builds an atom". A union written inline (`{ v: String | Real }`) holds core's `Real`.
  Where: compiler resolve/check of union declarations. Source: std-correctness. Confidence: sure.
- [ ] **The prover gives up on `byte_slice` and `replace` of text that may not be ASCII.** `event_data(line)` (`byte_slice(line, 6, …)` after `starts_with(line, "data: ")`) can't be proven to satisfy `"data: " + it == line`, and `py_doc_line` can't keep `!contains(out, "\"\"")` through `out += "\\\""` (the solver gives up), so both carry weaker contracts than they meet.
  Where: compiler/smt string encoding (byte offsets, `str.contains` over concatenation). Source: std-correctness. Confidence: sure.
- [ ] **std.regex.samples has no law: the one tried is unprovable.** The invariant fails when the predicate's receiver is a sum-typed value (element facts dropped), and `matcher`/`run_matcher` aren't shown to terminate. Work in progress on branch `regex-samples-law` (714f5aa). On main, `samples` has no `ensures`.
  Where: std.regex.samples, smt (element facts of sum-typed receivers), termination. Source: old IDEAS.md, "std.regex.samples matches its pattern"; rechecked by reading std.regex. Confidence: sure.
- [ ] **Two tasks using copies of one connection aren't synchronized.**
  Where: std.net. Source: old IDEAS.md, "Networking". Confidence: not rechecked.
- [ ] **A web page's handler number can be stale if the page changes before its turn.** std.web's session runtime was deleted with Rust (ISSUES.md 19), so this holds once it is back.
  Where: std.web (handlers). Source: old IDEAS.md, "Web UIs". Confidence: possible.
- [ ] **`std.json.parse` makes one-character strings.** 65% of the peak memory on an 8 MB input.
  Where: std.json.parse. Source: old IDEAS.md, "Known gaps" (speed and memory). Confidence: not rechecked.

## Tools

- [ ] **`strata edit` of a compiler module used over 3 GB while the package didn't check.** In lab trial 13, re-editing `compiler/main` partway through a port, while the package had type errors, passed the guard's 3000 MB cap and was killed. The remaining module edits ran under 4 GB. The cause isn't known; a guess, untested, is that `edit` re-checks the whole package and a broken package is expensive to check.
  Where: compiler main (edit). Source: lab trial 13, PR #781. Confidence: seen once.

- [ ] **Making std's library writes `std/strata.proofs` into the home.** `std_proofs` runs `verify --silent --proofs FILE` on the home's `std/`, and that run also writes the package's certificate there: a 470 KB untracked `std/strata.proofs` appears in a repository checkout after the library is made (seen in this branch's worktree and in strata-release-0.5.6's), and in an installed home that isn't the release's std (its sources changed) it would write into the install.
  Where: main.std_proofs, main.verify_program (certificate written with `--silent`). Source: main-green-7 PR. Confidence: confirmed (the file appears; whether `--silent` is meant to write it is not known).

- [ ] **A module's comment before its first definition can be stored on another definition, and `edit` of its view moves it.** core/channel.strata held `// core.channel: channels between tasks.` on `Sender`, while `view` shows it first, above `Receiver`; reading the view back put it on `Receiver` (2 definitions changed, the view the same). core/builtins.strata's `i64` read back with one byte changed the same way. Both files are now stored as `edit` reads their views; what wrote them so (a merge or an upgrade) wasn't found.
  Where: merge-file or upgrade (the comment's owner), cli-core_modules_round_trip_through_view_and_edit. Source: main-cases-green-6 PR. Confidence: likely (the effect seen; the writer not).
- [ ] **cli-tasks_port_checks_tests_and_verifies writes examples/tasks/strata.proofs into the repository.** Its `verify --file $ROOT/examples/tasks` keeps the package's certificate there, an untracked file after every suite run.
  Where: tests/cases/cli-tasks_port_checks_tests_and_verifies (verify of a package under `$ROOT`). Source: main-cases-green-6 PR. Confidence: sure.

- [ ] **`strata move` refuses a function that uses `Array`'s impl.** Moving `schema_of` from std.orm to std.sqlite failed with "uses `std.array.impl std.array.Array`, which is private"; an `impl` isn't private and should move with no error. The code was copied by hand.
  Where: compiler (move's visibility check). Source: orm-through-capability PR #737. Confidence: confirmed once.

- [ ] **`sync` checks every package in the repository, core included, with a reduced check.** It runs `discover` and then, for every package and script under the git top, `check_errors_of(program, std_imports(…), core, values)`. That includes `compiler/`, `core/` (checked like any package, though core "checks only as the runtime's compilation does"), `std/` and every example.
  Where: main.merged_checks. Source: review tools. Confidence: likely.
- [ ] **Round-tripping `core/builtins` through a non-core file loses overloads.**
  Where: edit / view. Source: ledger T8. Confidence: likely.
- [ ] **`piped_input` with `--rm` ignores slow piped input.** `if console.interactive() || driver_stdin_idle().to_int() == 1 { return if removing { Ok("") } … }`. `driver_stdin_idle` is "silent for 100 ms". `slow_producer | strata edit --rm X` then applies only the removal and drops the piped definitions without an error.
  Where: main.piped_input. Source: review tools. Confidence: possible.
- [ ] **`edit` can't delete a detached `//` section banner.**
  Where: edit. Source: ledger T4. Confidence: likely.
- [ ] **`strata diff` and `tour --check` report untouched `noalloc` functions as changed.** About 35 functions in untouched core modules show "signature changed".
  Where: diff. Source: ledger T9. Confidence: likely.
- [ ] **An edit turns a compatibly broken use in an erroring definition into a hole.**
  Where: edit (pending changes). Source: ledger T15. Confidence: likely.
- [ ] **Calls in contracts are not marked before a rename.** `mark_method_calls` doesn't infer calls in `requires`, `ensures`, invariants and models, so a method rename there follows the "no other method of that name" rule. `merge.follow_rename` and `diff` call `rename_all` without marking calls at all. A missed call makes the post-rename check fail, so nothing is changed silently.
  Where: check.mark_method_calls, rename.rename_all, merge.follow_rename, diff. Source: PR #626. Confidence: sure.
- [ ] **Inserting an `else if` shows edits to every later branch.** The tree nests the chain, so diff pairs branches by position. Lining chains up as lists would fix it.
  Where: tree.changes, diff. Source: PR #630. Confidence: sure.
- [ ] **The claim lint is tested by examples only.** `compiler/claims` has `test` blocks and no contract. In a sample of 25 flags, 3 were false positives; rule lists and term definitions are the usual kind.
  Where: claims. Source: PR #622. Confidence: sure.
- [ ] **A whole-std `verify --require proven` takes more than 300 s: some std.array cross-checks run for minutes.** `verify 'std.array.*' --require proven --no-cache` prints 118 verdicts and is stopped at 300 s; the solver's share is 10 s. Alone, `std.array.ArrayI32.reshape`, `.row`, `.sum_axis` and `.dot` each go past 120 s, `.add`, `.sub` and `.mul` take about 30 s; `reshape` with `--cross-check 0` is proven in 6 s. A fuzz case's step budget (`cross_checked`: 200,000) counts loop passes and calls (runtime.c `strata_step`), not the work of a builtin: a sample of the stuck run sits in `strata_concat`'s `memmove`, so a few steps on large generated arrays (a stride-0 view's `count(shape)` can be far beyond its data; `gather` does `out.grow(n)`) take minutes.
  Where: main.cross_checked, main.fuzz_run, runtime.c `strata_step` (what a step counts), std.array.gather. Source: verify-speed PR. Confidence: sure (the time and where it goes); likely (which builtin).
- [ ] **The invariants an edit's search writes are committed apart from the edit.** `write_found` writes them (with their log entry, in one step) after the edit is logged and committed, then commits again. A refused second commit now fails the command (exit 1; `verify --find-invariants` exits 4).
  Where: main.write_found, main.search_invariants, main.apply_edit. Source: tools-dataloss-3 PR; tools-4 PR. Confidence: sure.

- [ ] **`--file core edit builtins` with one new builtin reports 37 definitions changed.** `cd core && strata edit builtins` with the same text was not compared; the other 36 may be re-encoded with no change of code.
  Where: main.edit_file (core's folder). Source: tools-4 PR. Confidence: possible.

- [ ] **`refs` doesn't find a program's uses of a builtin.** With `print(xs.reversed())` in `main`, `strata --file h.strata refs reversed` says "`reversed` names nothing here (try `strata find reversed`)".
  Where: main refs. Source: old IDEAS.md, "Builtins viewable"; rechecked 2026-11-30 with v0.5.5. Confidence: confirmed.
- [ ] **`--json` is missing on `view`, `render`, `interface`, `status`, `done`, `test` and `run`.** `view regex --json`: "unknown option `--json`"; `test --json` prints text.
  Where: main (those commands). Source: old IDEAS.md, "Known gaps"; rechecked 2026-11-30 with v0.5.5 for `view` and `test`. Confidence: confirmed for those two.
- [ ] **The header hashes the stored bytes, while the log and verdicts hash the written form.** A module shown alone can't tell apart names from two `*` imports.
  Where: binary (header hashes), store, views. Source: old IDEAS.md, "Storage: the tree, in binary". Confidence: not rechecked.
- [ ] **The open-holes count after an edit covers only the changed definitions.**
  Where: main edit. Source: old IDEAS.md, "Speed". Confidence: not rechecked.
- [ ] **`desugar(lib)` runs twice per check.**
  Where: main (check). Source: old IDEAS.md, "Speed". Confidence: not rechecked.
- [ ] **PR tours: a fold inside an open left-out change toggles only when first on screen; a diff fold holds one level; doc diffs show as one line.**
  Where: tour. Source: old IDEAS.md, "PR tours". Confidence: not rechecked.
- [ ] **Docs in the terminal: a colored span wrapped keeps its color on the indentation; code in a heading isn't colored; core modules list no builtins.** (Trimmed `///` lines are the Front end entry.)
  Where: markdown, main doc. Source: old IDEAS.md, "Docs in the terminal". Confidence: not rechecked.
- [ ] **`views.depth_first`'s worklist isn't shown to terminate.**
  Where: views.depth_first. Source: old IDEAS.md, "view in reading order". Confidence: not rechecked.
- [ ] **About 2 s of a `strata diff` is spent outside the diff, and log-mode verdict lookups encode every definition.** Reading std, hashing the tree, git.
  Where: diff, main. Source: old IDEAS.md, "strata diff in seconds". Confidence: not rechecked.
- [ ] **`strata resolve core/rt.strata` stores core calls qualified, so core.rt's build drops every function.**
  Where: main resolve, merge. Source: old IDEAS.md, "Diff and three-way merge on trees". Confidence: not rechecked.
- [ ] **`view --graph` passes 4.5 GB, and `check` of compiler keeps 112 MB read by `read_bytes`.**
  Where: views (graph), main check. Source: old IDEAS.md, "Known gaps" (speed and memory). Confidence: not rechecked.
- [ ] **Tests compiled bare aren't run.**
  Where: main test. Source: old IDEAS.md, "Tool fixes". Confidence: not rechecked.
- [ ] **In the REPL, `process.args()` under `--allow process` is the REPL's command line.**
  Where: main repl. Source: old IDEAS.md, "strata repl". Confidence: not rechecked.

## Test cases failing on main

- [ ] **`verify --termination`'s invariant search runs questions to the 20M-unit search limit, and nothing of it is cached.** A `while` whose bound isn't shown with the code's own invariants is encoded again with the search (`Methods.search` 2, `--termination` only), and its Houdini questions over string facts (`utf8_len`, `str.in_re` ASCII tests, `str.substr`) ran to the limit, 3-6 s each, finding nothing: 70-90 s in `markdown.render` alone, whose loops are now shown without the search (the table and quote branches take their first line before their inner loop; `inline`'s code span starts after its first backquote; `link_at` ensures its end is past its start), so `markdown.*` takes 2 s and `tour.*` 19 s (from about 120). Any other such loop still pays the same, and `main.*`, `tour.*` and each other selection search it again.
  Where: termination.analyze_with (`verify: termination: searched`), smt.drop_falsifiable, smt.infer_invariants, main.termination_file (no cache). Source: verify-speed PR; narrowed by main-cases-green-6 PR. Confidence: sure (`STRATA_SOLVER_LOG`, `--timings`).
