# Issues

Design problems in the lab that are larger than a bug: choices that keep producing bugs, slow the compiler down, or limit what Strata can be used for. Found by reading the code of v0.5.0 (2026-11-27) and by comparing with other languages. Each issue says what is wrong, where it shows, and the direction the rebuild takes (REBUILD.md). Single bugs are in BUGS.md.

## How the compiler passes facts around

### 1. Nodes have no identity, so facts travel by name and printed text

Passes can't attach a result to a node, so they hand results on by renaming nodes, by writing them back as source, or by matching printed text:

- The checker writes inferred types back as annotations (`x: T := e`), wraps generic calls as `{ $result: T := call; $result }`, and tags calls by renaming them (`f#3`, `$lam…`, `$dec…`). It finds the variables again by counting `let`s in order; when the counts differ, the body silently gets no types.
- Codegen infers most types a second time instead of reading the checker's.
- `unique` and `roots` key their verdicts by a function's name and the hash of a statement's text. A text that occurs twice in a function is proven only when every occurrence is.
- Codegen removes proven checks by check name, not by site: one proven "index in range" in a function removes them all (BUGS.md).
- Assumed contract clauses are matched to checks by text prefix; derive state is keyed by printed text; refinements are identified by their printed text; errors are told apart by substring.
- Reserved names carry structure: `$rec:a:b`, `$where_k`, `$mock_T`, `T$own`, `$unbound.f`.

Direction: every node has an id (its definition's stable id and its index in the definition). Each pass returns a table keyed by node id. A check is removed by its node id.

### 2. Answers that default to yes

When a pass doesn't know, it accepts:

- `TAny` fits and unifies with every type. It is the type of every field of sum or union type, every variable matched anywhere in a function (narrowing has no scopes), every `match` with no expected type, and unknown type names. A mismatch is reported only when both types print.
- `unify` has no occurs check and answers true when its fuel runs out. `implements` ends in `_ => true`; any trait value fits any other trait.
- Exhaustiveness answers "exhaustive" past nesting depth 12; one guard turns off the check for a whole `match`.
- Termination counts an iterator it can't type, or one past its depth limit, as finite.
- A check whose goal is `"true"` because a type wasn't found counts as proven, and codegen then removes its run-time check.

Direction: "not modelled" is an error or an open obligation where it arises. Every limit answers "unknown". No catch-all `true`.

### 3. Hand-written tree walks drift apart

About 50 functions in 17 modules walk the whole tree by hand, and they disagree about what is in it:

- `store.refs`, from which verify's cache keys are built, misses impl method contracts, inherent method calls, refinement predicates and bounds. A changed contract can leave a cached "proven" in place.
- `walk` misses derivable conditions; `without_notes` misses proof blocks; the printer drops `select`/`race` arm comments and a derive's `model` lines.
- `compiler/tree` has a uniform interface (slots, `rebuilt`), but only diff and merge use it.

Direction: one traversal interface per tree type, generated; folds and rewrites written once; dependencies computed from the same interface.

### 4. Names in flat, string-keyed tables

- Inherent and trait methods are entered as `module.name` in the module's global table, always public. They collide with functions, with each other, and across types.
- Traits are keyed by short name, types by qualified name, impls as `"Trait for Type"` strings, patched up with `last_part` and `ends_with`.
- `lower` in the checker and again in codegen recognises `Natural`, `Positive`, `Probability`, `NonEmpty` and others by spelling, before the program's own types.
- Escape analysis and `unique` find callees by short name, so a local closure takes the summary of a global function with the same name.
- Renaming a trait method renames every method of that name.
- verify's `extern_reach` is over-approximate by method name: `std.orm.read_column.for.Todo` is "not run" because `Row.value` is taken for `Statement.value`; typed method calls in std's code would remove it.

Direction: stable ids for every definition, variant, method and impl. Built-in types declared once in core, never named in the compiler.

### 5. One module, many jobs

- `codegen` (22,700 lines) interleaves type re-derivation, reference counting, monomorphization, helper generation, contract checks and instruction selection, writing IR as strings. Temporaries are tracked with linear scans; expressions are printed again as lookup keys.
- `main` (23,900 lines) holds about 20 unrelated commands, with STRATA_HOME setup copied 18 times, 20 swallowed errors, three hand-written JSON writers and three hard-coded lists of core files.
- The checker's type tables are rebuilt by about nine entry points that disagree; the passes that write types back for codegen use tables missing fields that checking had.
- The prover's state is one record of about 120 fields, saved and restored by hand.

Direction: a small mid-level IR between the typed tree and LLVM; counts inserted on it; one module per concern; one type table, built once.

## Verification

### 6. Terms are strings

The prover's values hold SMT-LIB text. A merged value is written out in full wherever it is used, so formula text doubles at each `if` that updates a variable (the pattern behind a 41 GB build). There are four s-expression readers, and `compiler/sorts` exists to re-check the sorts of text the prover itself wrote. Batches are built and parsed up to three times.

Direction: terms as a hash-consed datatype, printed once at the end.

### 7. Termination is the weak link

Contracts see through functions that termination accepted. A wrong "terminates" makes the unfolded definition contradictory (`f(x) = f(x) + 1`), and every check that can reach it becomes "proven". Own-method calls are missing from the call graph, recursion through function values and inside `spawn`/`scope`/`comptime` is not seen, and `self.field.m()` is assumed to descend. `smt` and `termination` decide separately, with different rules, which functions contracts may see through.

Direction: termination proven before a body is ever used in a proof; one decision about transparency, made in one place.

### 8. Three paths from solver answers to verdicts

`verify`, the obligations output and the state graphs each turn solver output into verdicts their own way, and can disagree on one function. The recorded "build and verify disagree" fits this.

Direction: one verdict function.

### 9. Cache keys and trust

Verify's keys come from `store.refs` (issue 3) and from module headers, whose hashes, dependencies and names the reader never checks. A callee's body change re-proves every caller, even callers that rely only on its contract.

Direction: keys from the definition's interface and its callees' interfaces, a body only when it is seen through.

### 10. Specs are not checked for meaning

Nothing flags a `requires` that can never hold (everything proven) or an `ensures` that follows from the types alone (nothing proven). Agents weaken specs to make proofs pass.

Direction: vacuity checks in `verify`; spec changes shown apart from code in tours.

### 21. Proofs need proof-shaped code

examples/tasks needed proof-shaped code: an opaque predicate over a value merged at a branch join compares arrays (timeouts); an `assert` with no `by` sees a helper only by its contract; a call made only by its contract is a new value at each use; refinement validity is stated per term, not once per type; encode time dominates. The prover's coverage is partial: positions are lost through `filter` and `sort`, and floats, dicts and sets are partly modelled (BUGS.md lists the single gaps).

Direction: open (not decided).

### 22. Verification is slow and little is cached

A loop's queries carry the whole function's context (2-4 MB, no cone across a pass), so loop proofs over dict models time out. The encode path still does per-line work: `piece`'s key lookups per line (index terms by key), `cone_in`, `keys_in`, `word_spans`, `command_heads`. cvc5 still runs as a process per script. Little of a run is cached (nothing of `--termination`, BUGS.md).

Direction: open (not decided).

## Runtime and memory

### 11. One OS thread per task

Each task is an OS thread with a 64 MB stack reservation; macOS allows 4,096 threads per process. A server can't hold thousands of connections. All channels and tasks share one mutex and wake every waiter on every change. A long-lived `scope` frees finished tasks only when it ends, so an accept loop leaks one task per request.

Direction: a green-task scheduler, single-threaded first; every wait through one park interface; a task freed when it ends and its handle is dropped.

### 12. Thread safety rests on one global flag

Allocator safety depends on a flag only the task API sets; code running on other threads (`--lib` exports, C callbacks) uses the shared free lists unlocked. Arenas open when a task starts are never freed, and which arena receives allocations depends on that flag at call time. Senders are tracked per thread, not per value. The call stack and fault raising are still in C, not in core.rt (an open question).

Direction: the runtime's invariants written as contracts on core.runtime's declarations, and one owner per allocator.

### 13. Values cost a word per field and a block per element

Every field and every list slot takes 8 bytes: a `Bool` field is a word, a `List[U8]` uses 8 times its bytes, a `List` of records is a list of pointers to separate blocks. Trees are one block per node, and a name is a separate string block each time it appears. A `mut` argument is decided to be passed by reference without overlap, but each goes through its own slot, copied in and out.

Direction: fields and elements at their own size, `Array[T]` with records inline, an `Option` of a pointer as a nullable pointer, flat trees with interned names.

### 14. Copies across tasks are invisible

Sending a large value to 8 workers makes 8 copies, and nothing reports it. Caches, connection pools, route tables and game worlds can't be shared between tasks.

Direction: frozen values (immutable, never counted) readable by any task; copies reported per `spawn` and `send`.

### 15. Strings trust their bytes

Strings from files, stdin, the environment, arguments and child processes are never checked to be UTF-8, and several string functions read past their end on invalid input. The fuzzer generates only ASCII, so it can't find these. Paths and arguments drop everything after a NUL.

Direction: one boundary where bytes become text, returning a `Result`; a byte buffer type for everything else.

### 23. Little crosses `extern c`

An `extern c` result can't be refined (`-> I32 where it >= 0` "doesn't cross to C"; an `ensures it >= 0` is the way round it), and blobs don't cross `extern c`.

Direction: open (not decided).

### 28. What `Taken` and `Filtered` promise

`Taken` is a `FiniteIterator` over any iterator, but its `next` need not end: `Filtered.next` loops over an inner iterator that may not end, while `take`'s doc says "Finite even when this iterator is not" and `FiniteIterator`'s says `verify` proves a `for` over one ends. `len` on `Taken` and `Filtered` counts by running a copy (`for _ in self { n += 1 }`), with the side effects of a real run: on a `Receiver` the copy shares the channel, so `rx.take(3).len()` consumes up to 3 messages, and a `Mapped` or `Filtered` closure runs twice (also `FiniteIterator.get` and `at`). Making `Taken` finite only over a `FiniteIterator` (`len` the smaller of `left` and the inner `len`) takes `to_list`, `fold` and `for`'s termination away from `gen.take(n)`.

Direction: a language question, not decided. (From BUGS.md, review core-runtime and the codegen-runtime-2 PR; moved by the codegen-runtime-3 PR.)

### 29. Text from the outside that isn't UTF-8

A line of input, a variable, an argument and the current folder read bytes that aren't UTF-8 as U+FFFD (`str_lossy` in runtime.c's `strata_host_read_line`, `strata_host_env_var`, `strata_host_args`, `strata_host_current_dir`), since `Console.read_line` and std.process's `Environment` give no `Result` for it. `read_line` also gives `None` on a read error, as at the end of the input. Giving them a `Result` (or bytes) changes std's API for every program that reads input.

Direction: not decided. (From BUGS.md, PR runtime-concurrency-strings; moved by the codegen-runtime-3 PR.)

## Tools

### 16. Writing before checking

A plain `edit` merges in memory, checks, then writes. Rename, move, fix, done, revert, resolve, upgrade, abort and sync write before checking, write unchecked, or ignore write errors. Writes are atomic per file, not per change.

Direction: every command that changes code goes through one path: merge in memory, check, write all files of a change atomically.

### 17. Edits reach outside the change

Each edit runs `git add -A` on the package folder, may fetch git dependencies and rewrite `strata.lock`, and commits all of it. A pending change is blind to writes made outside `edit`, and `abort` reverts them silently. There is one pending change per package. Dependencies by git URL were planned with fetching, `strata.lock` and `strata update`; what compiler/deps builds differs from that plan (`strata update` is a test-internal command, BUGS.md). merge-file merges printed text and parses it back.

Direction: an edit touches only its definitions; dependencies are fetched only on request; merges work on trees.

## std and domains

### 18. The web server isn't safe to expose

The path is decoded before it is split. (A connection limit and read and write timeouts came with the codegen-runtime-3 PR: `ServerLimits`.)

Direction: supervised tasks per connection, deadlines from the clock, a connection cap, and a request parser written against the RFCs.

### 19. Formats and engines are partial

std.regex can only test a whole match (no search, captures, replace), recompiles its pattern on every call and always runs the Pike VM. std.json refuses integers beyond 2^53 and has no depth limit. The ORM builds SQL by re-lexing refinement source and stores `Real` as text. std.web's session runtime was deleted with Rust, so its apps can't run, and it has no commands. Reflection hands derives source text instead of trees.

Direction: each std module owns one format fully, with its spec's edge cases as proven properties.

### 20. Missing pieces for real programs

No terminal input beyond `read_line` (no text UI or game loop), no byte buffer, no path type or file handles, no dates or time zones, no deque, no Linux release. A release can't target WebAssembly. `strata run`'s subprocesses get no standard input, no environment changes, no streaming output and no timeout.

Direction: the std work stream, in the order the rebuild's layers make each possible.

### 30. A query on a `Real` column is refused only when it runs

`Item.price.lt(v)` and `order_by(Item.price)` give `NotRepresentable` from `all`, `first`, `count` and `delete`, not an error at check time: `match comptime T` isn't compiled in a generic function, and a bound can't say "not `Real`". A trait for SQL-ordered types would need user `distinct` types to implement it.

Direction: needs a language feature (a negative bound, or `comptime` matches in generic code), not decided. (From BUGS.md, std-correctness; moved by the codegen-runtime-3 PR.)

## Language

### 24. Reads and spreads the reference leaves out

A dict can't be read as `d[k]` (docs/language-reference.md: "a dict key (`d[k]`, which can't be read either) can't be assigned"; `at` is declared for `List` only), and a record can't be spread into a builtin or a function stored in a variable.

Direction: a language question, not decided.

### 25. A sum's positional variant named like one of core's

`type Outcome = Ok(Int) | Fail` makes `Ok(Int)` a member that is core's `Ok[Int]` (`resolve`, around `core.types_and_variants`), as the language reference documents for `type Answer = Some(Int) | None` ("is `Option[Int]`"). SPEC.md's "Core gives way" says a module may define a name core also has, and its sums declare named types in place (`Named` in a `SumType`), which would make `Ok(Int)` the program's own variant. Which reading holds is undecided; a program can't have a positional variant `Ok` or `Some` of its own until it is. (From BUGS.md, core-types-by-path-2 PR; moved by the full-names-2 PR.)

### 26. A trait's methods as names of its module

A trait's methods are names of the module that declares the trait (`resolve.names_of`, the `TraitDef` arm): `describe(p)` calls `Describe.describe`, `from m use describe` imports it, and `from m use Describe` imports the trait's methods with it. SPEC.md names a method only after a value (`p.describe()`) or its trait (`Describe.describe(p)`), and the language reference says `handle(app, req)` calls a function, not a method. Whether trait methods stay callable and importable as functions is undecided; making them not would need every such call in std, the compiler and the examples rewritten. (From BUGS.md, review front-end; moved by the full-names-2 PR.)

### 27. Type checker gaps kept as design questions

Moved from BUGS.md's "Type checker" section in wave 4 (checker-holes-3): entries marked "Known:", or whose fix decides a language question. Undecided.

- **Known: a match on a value the checker doesn't type is covered by no one.** A method of a std type the checker doesn't see (`SortedDict.get`) or a built-in method it doesn't type (`xs.first()`) gives `TAny`, and `coverage_checked` skips `TAny`: `match xs.first() { Some(x) => x }` passes `check`, and `verify` skips the function ("not covered by compiler/smt yet: the method `first`").
  Where: compiler.check.coverage_checked, infer_method. Source: review checker; ledger C20. Confidence: sure.
- **Known: a generic `List` overload and a `String` overload let a call that fits neither pass.** IDEAS.md line ~2535: "`xs["a"]` on a `List[Int]` … fixed on branch `std-math`, #573, not on main". Assumed still present at v0.5.0.
  Where: compiler.check.builtin_call / fitting_builtins. Source: review checker; ledger C2 (fixed only on unmerged #573). Confidence: sure.
- **Known: core is never type-checked.** IDEAS.md line ~2558: "`strata --file core check` only decodes core's files; it never type-checks core's code". Not claimed fixed.
  Where: main / check entry for `--file core`. Source: review checker; ledger C18. Confidence: sure.
- **A `comptime` parameter is `TAny`.** `fn_inferred` gives it `TAny` ("worked on while compiling: not modelled"), so a union asked for of it passes unchecked. Three comparisons in std: `std.orm.key_value` (twice) and `impl std.sqlite.Sql for Option[T]`, the last of the 18 that #628 let through as unknown. Typing it needs dependent parameters: `comptime t: Type` typed as its declared type, `x: t` as an opaque type named by `t`, `match comptime t { Int => … }` arms substituting the arm's type for `t` in the environment (`Option[y]` binding `y` as a type parameter), and a call instantiating `t` in the later parameters' types with the type its argument names (`key_value(y, v)`).
  Where: compiler.check.fn_inferred (`p.compile_time`). Source: checker-narrowing. Confidence: sure.
- **Known: a non-exhaustive error is reported against the wrong function on a rejected edit.** IDEAS.md "Known gaps" (line ~2532): "On a rejected edit, non-exhaustive-match errors are reported against the wrong functions (e.g. `lint.refined_by` …)". No PR claims a fix.
  Where: compiler.exhaustive / main error labelling. Source: review checker; ledger C11. Confidence: sure.
- **Known: what is left of a mixed union isn't narrowed after its variants are matched.** IDEAS.md "Known gaps" line ~2529 (std-net). Not claimed fixed.
  Where: compiler.check.arm_members / arm_variants. Source: review checker; ledger C9. Confidence: sure.
- **Known: `List[B[M]] =>` refused for a local generic record.** IDEAS.md line ~2530 (std-pages): "unknown constructor `M` in pattern". Not claimed fixed.
  Where: compiler.check.cover_of / declarations.pattern_errors. Source: review checker; ledger C10. Confidence: sure.
- **A record's fields have no `pub` of their own.** Outside its module, a `pub` record shows every field and a private record none.
  Where: check.closed_fields, check.Types.private. Source: PR #649. Confidence: sure.
- **List length conditions in unions are only "empty" or "not empty".**
  Where: check (variants as types). Source: old IDEAS.md, "Unions, variants as types". Confidence: not rechecked.

### 31. A concrete variable given as a `mut` trait parameter

`f(mut c)` with `c: Named` and `fn f(mut b: Box)` is accepted, and codegen compiles `f` for `Named` so `c` stays a `Named`. But `f` may assign `b` a value of another type that implements `Box`, which `c` can't hold (BUGS.md, "A concrete value passed as a `mut` trait parameter that the callee assigns crashes"). Either the checker refuses such an argument when the callee assigns the parameter, or the caller's variable must be a trait value. Until decided, codegen refuses the assignment of a trait value in such an instance ("not compiled yet"), where it crashed or grew past 2 GB; assigning a value of the instance's own type still runs.

Direction: a language question, not decided. (Found by the codegen-runtime-3 PR.)

### 32. SPEC's "no shadowing" isn't enforced

SPEC.md section 5.3 says a binder may not take a name already in scope: a local's, a definition's, an import's or core's. The compiler accepts `x := 3` inside a function whose parameter is `x`, a local named `len`, and a type parameter `Item` beside a type `Item`. The checker then mixes the two meanings: in a module with `from m use T`, the type parameter `T` of `fn none_like[T: Empty](x: T) -> T { T.empty() }` is read as `m.T` ("function body: expected `T`, found `m.T`"). Enforcing the rule refuses code std and compiler/ hold (`x := x.trimmed()` shapes).

BUGS.md had the expression half as a bug ("Type parameters are not locals in expressions": `resolve.expr` reads `Var("T")` through `r.visible`, not `r.tparams`). Reading type parameters as locals there makes `view` show `m.T.empty()` for the same code, so it waits for this question.

Direction: a language question, not decided (front-end wave 4).
