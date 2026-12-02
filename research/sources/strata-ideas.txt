Ideas for possible future changes to Strata and its tools: not built, not decided. Bugs are in BUGS.md, design problems in ISSUES.md, decisions in REBUILD.md.

## Language

### Named arguments at calls
Proposed (user, 2026-11-27): arguments named at every call (`send(to: user, message: text)`), as in Swift and Flutter, so parameters get full-word names that say what a comment would. Rules so far:
- **Punning** as in records: an argument that is a variable of the parameter's name is written bare (`send(to: admin, message)`).
- **One-parameter functions are named too** (the name is often useful). A parameter whose name starts with `_` may be written without its name at calls: any parameter, not only the first (`fn max(_a, _b: T)` is called `max(x, y)`), read as `_a` in the body. Every other parameter is named at calls. Unnamed arguments fill the `_` parameters in order, named ones go by name; the `_` parameters come before the named ones, so `f(x, y, limit: 3)` reads left to right (to settle in the spec). A bare `_` keeps its one meaning, a value thrown away (user, 2026-11-28). Note: in Rust and Python `_x` means "unused", which agents may read into it.
- **Grouped parameters**: `fn max(a, b: T)` means `a: T, b: T`, as in Go. Sugar only: the stored form lists each parameter with its type, and the printer groups them back (user, 2026-11-28).
- **`self`** is never named (method calls use dot syntax). **Spreads** give no names (the spread record's type says which fields fill which parameters).
- **`mut` and `cap` stay written**, on the value: `grow(items: mut list)`, punned `grow(mut items)`, the same text as the declaration `fn grow(mut items: List[T])`.
- **Function types carry parameter names** (user, 2026-11-27): `(item: T) -> U`, so calls through a function value are named too, and a lambda's parameters take the names its expected type gives (`xs.map(item -> item.price)`): the lambda passed to `map` always reads the same. A lambda may bind its own names (`xs.map(p -> p.price)`); a named function passed as a value must have the expected type's parameter names as well as its types, since equal types can mean different things; otherwise the call site wraps it in a lambda that maps the arguments, where the call shows each name (user, 2026-11-27).
- **Result names are optional**, as in Go: `-> (low: I64, high: I64)` names them for `ensures`; otherwise `it` is the result, `it.0`, `it.1` its parts. In `requires`, `it` is the parameter when there is only one.
- Stored as core in parameter order; the printer writes the names and leaves out punned ones, so renaming a parameter renames it at every call site with no edit.
- A parameter's name is part of the interface: renaming it is a breaking change, and `rename` rewrites every call site in the package (user, 2026-11-27).
- **Optional arguments can be left out**: a parameter with a default (`timeout: Duration = seconds(30)`, `limit: Option[I64] = None`) is omitted at calls that don't need it; no `None` written (user, 2026-11-27; see "Parameter defaults").
- **An impl may add parameters to a trait's method only if they have defaults**, so a call through the trait still fits. A capability can't have a default (that would be authority from nowhere), so a method that may need capabilities takes them as a trait argument chosen per impl (`Component[E, O, C]` with `C` the exact record of capabilities, `{}` for none). Where that record type is `{}`, the argument is left out at calls (sugar for passing `{}`), so pure impls show no capabilities anywhere (user, 2026-11-27).
### A power operator: `x ** 2` (user, 2026-11-28)
`a ** b` is the trait call `Pow.pow(a, b)`, like every operator. It binds tighter than unary minus and is right-associative, as in Python: `-x ** 2` is `-(x ** 2)`, `2 ** 3 ** 2` is `2 ** (3 ** 2)`. Core implements it for the number types (integer powers with a natural exponent, floats); array types implement it per element, for NumPy-like code.

### Pipes: `print(t, view) |> parse |> desugar` (user, 2026-11-28; to try with lab trial 5)
- `a |> f` is `f(a)`: the piped value fills `f`'s first `_` parameter; a later step's other arguments go in parentheses (`|> parse(mode: strict)`). A function with no `_` parameter can't be piped into: an error at the pipe.
- A pipe starts from an ordinary call, whose arguments are all written as usual (`print(t, view) |> parse`). The parser also accepts a plain value first (`x |> print |> parse`), which gives the same tree.
- Sugar only: the stored form is the nested calls. The printer shows a call whose `_` argument is itself a call as a pipe, so only chains of two or more calls are piped (`print(x)` stays as it is). A call that gets the chain in another argument stays a call, with the pipe inside: `max(5, [x ** 2 for x in xs] |> sum |> sqrt)`.
- `|>` binds more loosely than calls and `!`/`?`, more tightly than comparisons, so laws read without parentheses: `holds print(t, view) |> parse |> desugar |> elaborate == t`. A pipeline as a value is a lambda: `x -> x |> parse |> desugar`.
- Open: `it` in a step's arguments to place the piped value elsewhere (`|> max(5, it)`); left out until the trial shows chains that read badly without it.

### `Option` and `Result` without wrapping
Proposed (user, 2026-11-27; to settle in the spec, section 6). The type notations here (`T?`, `A ! E`) are optional view settings; the default shows `Option[T]` and `Result[A, E]`, which read clearer (REBUILD.md "Notation is a reader's setting"). Aim: no `Some`, `Ok` or `Err` written, and errors from callees added to a function's errors with no wrapper types or conversions.
- **First idea: plain unions** (`T? = T | None`, `Result = T | E`). Two costs ended it: flattening (`T?` of a `U?` is `U?`, so `get` on a `Dict[K, V?]` can't tell a missing key from a stored `None`), and the need for success and error types to be disjoint, which needs negative bounds (`T` not `None`, `T` not `Error`). Negative bounds make adding an impl a breaking change and can't be checked once for generic code.
- **Recommended: sums with implicit wrapping**, as Swift does for `Optional`. `Option[T]` and `Result[T, E]` stay sums underneath, so nothing flattens and `T` may be anything, an error type or another option. But where a `T?` is expected, a `T` is wrapped as `Some` by the checker, and where a result is expected, a success value or an error value is wrapped as `Ok` or `Err` by its type. `None` is written as is. Patterns match the inner value directly (`u: User =>`, `None =>`, `NotFound { path } =>`). The stored tree holds the wrapping (it is sugar, rule 7), and the printer hides it.
- **The error side is a union of error types**: `fn load(...) -> Config ! NotFound | Denied | BadToml` (syntax to settle) is `Result[Config, NotFound | Denied | BadToml]`. `x!` returns `x`'s errors from the function (each must be in its declared union) and gives the value; `x?` does the same for `None`. `x except NotFound { … }` handles one error, and the rest remain. As in Zig's error sets: no wrapper enums, no `From`, no `map_err`. Members of the error union are distinct types, so they never overlap.
- **Merging in generic code**: `fn retry[T, E: Error](attempt: () -> T ! E) -> T ! E | TimedOut` called with an `attempt` whose `E` is itself `TimedOut` returns `T ! TimedOut`: the caller can't tell an attempt that timed out from `retry` giving up, and in `except { e: E => …, TimedOut => … }` both arms match one value. Wrappers would be common, since generic code over errors is common (user), so: the union merges and arms are tried in order (the first that matches wins, the same for every instance, so generic code is verified once). No `without` bounds (user, 2026-11-27): traces say which layer failed. Every error type with `Error` carries its trace, readable in code (`e.trace`: the sites it was raised at and passed up through, each `!` adding one), so a program can also act on it. Not a capability: the trace depends only on the code that ran, so a function stays pure.
- **Why the error side may merge and `Option` may not**: a union merges only equal types. `NotFound | NotFound` is one `NotFound`, the same error, whoever raised it (as in Zig; a caller that must know which callee failed names its own error type holding it). Two `None`s of a `V??` mean different things, so `Option` (and `Result`'s `Ok`/`Err`) stay sums.
- **Three forms of `except`** (user, 2026-11-27), each sugar for the next:
  - `x except { block }`: the error is ignored, the block (any code, ending in a value) gives the result: `get_user(name: "bob") except { None }`.
  - `x except { Pattern => … }`, arms over the error's members, is `x except e { match e { Pattern => … } }`.
  - `x except e { block }` is `match x { Ok(v) => v, Err(e) => block }`.
  The arms form is told from a plain block by its `=>`. With arms for every error the result is a `T`. With arms for some, the unhandled members stay errors (the core adds an arm per remaining member returning it as `Err`), so the result is `T ! Remaining`, followed by `!` or another handler. `or { block }` is the same for `None`.
- **Precedence in types**: `!` binds loosest and splits a whole type into success and errors, at most once at the top: `A ! B | C` is `Result[A, B | C]`, `A | B ! C | D` is `Result[A | B, C | D]`. Any other reading needs parentheses: `(A ! B) | C`, `A | (B ! C | D)`. Postfix `?` binds tightest: `User? ! DbError` is `Result[Option[User], DbError]`; `A | B?` is `A | Option[B]`, `(A | B)?` is `Option[A | B]`.
- Matching on `Ok`/`Err` is rarely needed (`except`, `or`, `!`); the core keeps the constructors, so a `match` can still name them.
- **Constructors are left out only where the types decide them** (user's concern, 2026-11-27: people who never see `Some`/`Ok`/`Err` must still meet them when they matter). Where the types don't decide, the checker asks for the constructor: the inner `None` of a `T??` is written `Some(None)` (a bare `None` is always the outermost); `Result[NotFound, Denied]`, whose sides overlap under `e: Error`, needs `Ok(…)`/`Err(…)` in its arms. A value is wrapped as many times as its expected type needs (`String` into `String??` is `Some(Some(s))`); a pattern of a bare type matches through every layer when that type is in only one place; `?`, `??`, `or` and `except` each handle one layer. Messages and hover show the full types; `view --core` prints the tree with every constructor.
- **An optional type always defaults to `None`** (user, 2026-11-27; replaces `p?: T`): a parameter or record field declared `Option[T]` (or `T?` in that view) may always be left out and is then `None`. One notation, one meaning: no TypeScript-style split between "may be left out" (`p?: T`) and "may hold nothing" (`p: T | undefined`, `null`). The default comes from the declared type as written, not from a type parameter that happens to be instantiated with an `Option`, so generic code means the same for every instance.
  Where `None` would carry a meaning that must not be forgotten ("never expires", "no timeout", "leave unchanged" in a patch), the type should be its own sum with no default (`Expiry = Never | At(Time)`, `Change[T] = Keep | Set(T)`), so every writer has to choose.
- Aliases name groups (`type ConfigError = NotFound | Denied | BadToml`); a tool can show or write the union a body actually returns.

### Sugar never depends on types (user, 2026-11-28, after lab trial 3, #648)
The pipeline is `parse` (text to a surface tree: the core nodes plus markers for what is left to infer: a type, a constructor), `desugar` (surface to surface, by syntax only, never by types), `elaborate` (type check, fill the markers, record call targets; gives the stored, fully typed core) and `print` (core to text, with a reader's settings). Rules:
1. Parsing only turns sugar into core, never the reverse: a hand-written `match` is stored as a `match` even when it has a handler's shape; only `except` makes an `except`.
2. Choosing sugar is the printer's, on the typed core, where every constructor is explicit: it shows a sugar or hides a constructor only where reading the text back gives the same node.
3. A left-out constructor is inference, like a left-out type: a marker the elaborator fills, not sugar.

The laws, with `t` a stored core tree, `s` any text and `view` a reader's settings:
```
law stored_round_trip(t: Core, view: Settings)
  holds elaborate(desugar(parse(print(t, view)))) == t

law printing_is_stable(t: Core, view: Settings)
  holds print(elaborate(desugar(parse(print(t, view)))), view) == print(t, view)   // follows from stored_round_trip

law sugar_choice(n: Node, context: Context, view: Settings)
  requires shown: chosen_sugar(n, context, view) == Some(text)
  holds elaborate_in(context, desugar(parse_node(text))) == n
```
`stored_round_trip` holds for every tree and every setting; `sugar_choice` is the per-node form the printer is checked against, and the whole law follows from it by induction over the tree. The other direction, text back to the same text (`print(elaborate(desugar(parse(s))), view) == s`), does not hold and isn't wanted: layout, a written `Some` the types decide, a hand-written handler-shaped `match`, or a written type that inference gives are all printed in the one canonical form. What holds instead is `printing_is_stable`: text the printer made comes back unchanged. Also from `stored_round_trip`: two different trees never print the same under one setting.

From #648 for the spec: constructors are decided at every path that stores a tree (`edit`, `merge-file`, upgrades); sites include list and dict elements and lambda bodies; traces cover sums as well as records; a pattern binding one member of an error union (`e: NotFound =>`) is needed; a hidden `Ok(())` prints as a plain `return`. Errors that must stay apart (a request never sent, a response failed) are different types; a union merges only values of one type.

### `derive Error` from a type's text
`derive Error` makes `message` the value's ordinary text (its `Debug`/`Display` form: `NotFound { path: "app.toml" }`), so an error type needs no hand-written method unless it wants a better message (user, 2026-11-27).
### `[]T` for lists
Proposed (user, 2026-11-27; spec sections 2 and 6): `[]T` is sugar for `List[T]`, as in Go and Zig. A prefix binds tighter than `|` and looser than postfix `?`:
- `[]A | B` is `List[A] | B`; a list of either is `[](A | B)`.
- `[]User?` is `List[Option[User]]`; an optional list is `([]User)?`.
- `[]T ! E` is `Result[List[T], E]` (`!` loosest, as above).
Why `[]T` and not Swift's `[T]`: with types as values (generics as functions over types, `comptime`), `[I64]` would also read as a list holding the type `I64`; `[]I64` can't be an expression. It also leaves `[4]T` for a fixed-size array ("Unboxed fixed-size arrays in the language"). `Dict[K, V]` and `Set[T]` keep their names.

### Types as values (lab trial; REBUILD.md "Types are values")
The test case (user, 2026-11-27): `type Patch[T: Record] = Record { fields: [for f in T.fields: Field { name: f.name, type: Change[f.type], default: Keep }] }`, and `impl[T: Record] Patchable for T` with `patched` and `apply` written once using `T.make(for f in T.fields: …)` and `self.(f.name)`. So `bob.patched(Patch[User] { title: Set(None) })` works for every record, with no derive. In the lab today only part of this exists (`derived fn`, `Self.fields`, `f.of(x)`, `Self.make`, `comptime for`); missing are types made by a function, generics applied to compile-time types, field access by a compile-time name, and writing a field by one. Laws to prove once: `x.patched(Patch[T] {}) == x`; a `Set(v)` field is `v` and the others unchanged; `apply` agrees with `patched`.

Built in the lab (branch `lab-types-as-values`, for everyone, no flag; Claude, 2026-11-28). Open points it raised:
- A type function is stored as `comptime fn Patch(comptime T: Type where it.kind is Record) -> Type`, and `Record { fields: e }`, `Change[t]` as calls of `std.typing.record` and `std.typing.applied("Change", …)`. `applied` names the type by a string: the stored form needs a reference by id. A `Type` made by `applied` has only its name and arguments (its kind is `Param`).
- A made type is a record keyed by its type function's id and its arguments' ids, named as its call is written with qualified names (`patching.Patch[shop.User]`); it exists only while compiling, never stored. `Patch[User] { .. }` is stored as a constructor named `Patch[User]`, read back by parsing the name: constructors need a type node.
- In a type function, `default: Keep` is code: stored as `Some(std.typing.default_of(Keep))`, it is the made type's default as an expression. `std.typing.Field.default` stays text for the descriptions derives read (`std.cli`'s help).
- A blanket impl's body is checked once against its kind (a model type whose field has an unknown type), then written out for each type the program uses, made types included; a type lacking what it requires gets none, and the use that needs it says why. Still per type: the checker's and `verify`'s view of the body, and its compile cost (a used patch type gets its own impl, so 40 records make 80 impls). Making an impl only where a call resolves to it needs the checker's resolution (the rebuild's "calls record what they resolved to"). Two blanket impls of one trait with the same parameter name are one definition (`impl Show for T`). A blanket impl outside its trait's package is an error.
- `verify` can't prove the Patch laws: not for every `T` (no sort for "any record", the template has `x.(e)`), and not per type (calls through a trait with type arguments see only the trait's contract; a law with a trait parameter isn't compiled for fuzzing).
### Parameter defaults
Only record fields have defaults. A parameter default would let a spread or a call leave that parameter out. Open: whether a default is filled in where it is stored or where it is called, as for record fields. (Claude, 2026-11-25)

### Operators through special methods
The syntax for ranges, slices and steps (`a..b`, `xs[a..b]`, `0..n by 2`) could desugar to special methods (`@range`, `@slice`, `@step`) that std traits implement. The same mechanism would give `==` and `<` on user types, so an ORM condition reads `Todo.done == false`. Open: which operators are special, and how the prover sees a user's `==`. (user, 2026-11-21)

### Indexing dicts: `d[k]` and `d[k] = v`
`at` has no `Dict` version. `d[k]` would require the key to be present, an obligation for `verify` as an index in range is. (Claude, 2026-11-20)

### A filter written on a value: `xs where it > 0`
The refinement syntax could filter a list. It reads like a refinement type, which may confuse. (user, 2026-11-20)

### More patterns in lambdas
Lambdas take patterns as parameters, but not an explicit tuple pattern `((i, x)) -> …`, a nested one `(acc, (k, v)) -> …`, or typed parameters where a pair is expected. A bare record pattern `{ x, y }` (without the type's name) is not a pattern anywhere. Each is a syntax change to ask about. (agent report, 2026-11-25)

### Defaults for refined aliases
`type Port = Int where … = 8080` would give a default to every field or option of that type. The user set it aside. (user, 2026-11-20)

### Structural records: a refinement that implies the bound's
A nominal record's refined field must have the same written type as the structural bound's. Accepting a refinement that implies it would need the solver at check time. (Claude, 2026-11-26)

### One form for builtin calls in printed code
`len(xs)` and `xs.len()` are both accepted. The printer could pick one form (the method form in chains) so code reads the same everywhere. (Claude, 2026-11-20)


### Capabilities marked in types
A capability parameter is marked with a keyword, the way `mut` marks a parameter changed in place: `fn main(cap console: Console, cap fs: Files)`. A reader sees at once which parameters reach the outside world. Clearer than a sigil (`*Console` reads as a pointer, `@Console` as an annotation), and agents already know the `mut` pattern. Call sites are marked too, as `mut` arguments are (`greet(cap console)`), so a reader sees a capability being handed on. That is the point (user): every call that hands on a capability, and so may have effects, is visibly marked. It is function colouring by a keyword, written at every signature and call site on the path, as `async` is; the threading refactor (REBUILD.md L5) is only an edit aid that writes the parameters and marks for you. To settle in the spec, sections 1 and 6: whether `cap` is also required on fields and locals that hold a capability. (user, 2026-11-27)
### Assurance levels
Per package or module, like SPARK's levels: default (unproven checks run, a broken one panics); checked (a function with unproven contracts gives callers a `Result` with a contract error); proven (the build refuses any unproven contract or partial operation); bounded (termination, stack depth and memory proven too). Open: names, and whether "bounded" is within reach with counted, immutable values. (user, 2026-11-22)

### Two solvers, each for its strengths
Z3 and cvc5 are both wired in. A query could go to cvc5 when it holds strings or large Unicode regex classes, to Z3 otherwise, or to both with the first definite answer taken. This pairs with full-Unicode regex proofs, which Z3 can't decide. (user, 2026-11-20)

### Cost of a function
A function can terminate and still take exponential time. A cost class per function (constant, linear in a list, ...) would also let `build` flag a contract that walks the whole data through a helper, not only through `all`, `map` and the like. Nothing is designed. (user, 2026-11-20)

### Verification fast enough to run with every check
Two tiers: a fast pass next to the type check with a small budget per query, then a slow pass in the background with full limits and fuzzing. A long-running verification server would keep the tree, the call graph and the verdicts, and re-verify on each change. Open: what an agent sees while the slow pass runs, and whether `edit` waits for the fast pass. (user, 2026-11-20)

### More loop invariants derived from the code
Not derived yet: a prefix fact for a list only pushed to (`take(xs, len(xs₀)) == xs₀`), frame facts for dicts (keys not inserted keep their entries), modular facts of induction variables (`i % 2 == i₀ % 2`), steps by a variable amount, and relevance by data dependence instead of by name. Each removes some written invariants. (Claude, 2026-11-25)

### Quantifiers over a dict's entries
`all(d.items(), f)` is modelled only at the keys the code reads, and `all(d, f)` on a `Dict` or `Set` itself has no overload. A real quantifier over the entries would let helpers over dicts become SMT definitions stated once per query, which examples/tasks needs. Mutually recursive helpers could be seen through the same way (`define-funs-rec`). (Claude, 2026-11-25)

### Fuzzing code that reaches `extern`
`verify` never runs code that reaches an `extern` function, so it stays unproven or skipped. Options: run only pure C, allow C only inside capabilities, or run such code in a child process. (user, 2026-11-26)

### Solver-made inputs when few random ones pass
Today the solver is asked for inputs only when every random one fails a `requires`. Asking it when the acceptance rate is low, and mutating its models, would help types the solver models that the program has no builder for. (Claude, 2026-11-25)

### State graphs, cheaper
`view --graph` is off: on examples/tasks it took minutes and gigabytes with most moves unknown. A cheaper design would ask fewer questions per function, give a cheap answer when the solver can't settle one, and bound memory. A run's graph could also show `mut` parameters if the trace printed them. (user, 2026-11-26)

### Laws under interleavings
A law says what one worker sees alone. Laws over interleaved calls on a `shared` trait would say what holds when workers race. (Claude, 2026-11-25)

### `assumed` for dependencies
A dependency's contracts could be taken as assumed, so a package is verified against them without verifying the dependency. (roadmap, 2026-11-22)

### Lemmas inside traits and impls
Lemmas are top-level only. Lemmas in `impl` and trait blocks, and a `calc` step with its own `by`, would let proofs sit next to what they are about. (Claude, 2026-11-26)

### Revisit the `decreases` defaults
Picked without asking: one clause per loop or function (a tuple for several), stored as the body's first statement, an unproven clause makes the verdict "may not terminate", and the runtime check covers only direct self-calls (mutual recursion has none). Each is easy to change. (Claude, 2026-11-25)

### Proofs for the kernel: laws, obligations and tactics
Proposed (user asked, 2026-11-28; spec section 8; tried by lab-trials.md trial 1).
- **`law` is the one keyword for a named, proven statement**; `lemma` and a trait's `invariant` fold into it. `invariant` stays only on loops. A law has parameters (the universally quantified variables), optional `requires` (hypotheses), `holds` (the statement: an expression, or a block of statements ending in one, so `mut` methods can be stated without `old`), and an optional `by` proof; with no `by`, the ladder tries static analysis, then Z3.
- **Where a law sits says who proves it**: at the top level or in a module, it is a theorem, proven once (generic laws by parametricity, from their bounds' laws); in a trait, an obligation every impl proves (`proof name by …` in the impl, or nothing for the ladder); a generic law at the top level (`law equal_means_same_hash[T: Eq + Hash](a: T, b: T)`) is a theorem too: it must follow from its bounds' laws, and if it doesn't, that is an error, never a silent new obligation. An obligation across traits goes in a trait: `trait Hash: Eq { law agrees_with_eq(a: Self, b: Self) requires a == b holds a.hash() == b.hash() }`, so the trait that adds the requirement names the other as a supertrait (user, 2026-11-28). A proven law is a fact callers can use (the lab's laws aren't).
- **A trait's invariant becomes a law over `Self`** (`law size_nonnegative(s: Self) holds s.size() >= 0`); each impl proves it, usually from a refinement on its own type. A type's own invariant is a refinement (`where`).
- **Induction is recursion**: a proof is a `match` on the value, and a recursive variant's arm calls the law on the smaller value (`append_assoc(rest, b, c)`), checked for termination like any recursive function. There is no separate `induction` or `cases`: splitting on a value is `match`, splitting on a condition is `if`, as in code (user, 2026-11-28).
- **Proof steps in programmers' words, not Lean's** (user, 2026-11-28): `match x { … }` and `if c { … } else { … }` split a proof; `simplify by law1, law2` rewrites with the named laws until nothing changes (`by` names laws as everywhere else; `simplify once by law` for a single step); `use law(args)` finishes with a proven law or a named assumption (Lean's `exact`/`apply`); `lemma h: p by …` proves and names a step; `unfold f` uses `f`'s definition; `calc` chains equalities and inequalities; `witness e` gives the value for an `exists`; `arithmetic` (linear integer arithmetic), `nonlinear`, `bits`, `compute` (evaluation); `auto` is the ladder. No `intro`: assumptions are named in `requires` and variables are the law's parameters, so nothing needs introducing; a `for all` or `==>` inside a goal is stated as a lemma with its own parameters and `requires` instead. Small Lean steps (`constructor`, `left`, `right`, `rfl`) are left to `simplify` and `auto` until a trial shows one is needed.
- **Proofs are Strata code**: laws and their proofs are definitions in modules, stored in the tree and checked by `verify`; no separate proof file format. The lab's `.kp` files are a trial convenience only.
- **Full names in the kernel** (user, 2026-11-28): `TypeVariable`, `TypeApplication { name, arguments }` (generic types and functions are both applications: `List[Int]` is `TypeApplication { name: "List", arguments: [Int] }`, `Int -> Bool` is `TypeApplication { name: "Function", arguments: [Int, Bool] }`); terms `Variable`, `Constant`, `Application`, `Lambda`, `LambdaParameter`; a theorem's parts `assumptions`, `conclusion`, `depends_on`; rules by what they do (`equal_to_itself`, `chain_equalities`, `for_all_from_arbitrary`, …), never `refl`, `mk`, `dest_eq`.

## Memory and speed

### Axioms as definitions (user, 2026-11-28)
Each kernel axiom is its own public function, taking the statements it is about and returning the theorem: `pub fn and_gives_left(p: Statement, q: Statement) -> Theorem` (`Statement`: a `Term` of type `Bool`, a refinement). No lookup by name (`axiom("…")`), no `Result` for a missing name, no placeholders `P`/`Q` substituted afterwards, no `axiom_names()` list (the list is made from the definitions). They are built as terms in the kernel, not written in law syntax, so the untrusted translator never makes an axiom.

### Datatypes for the kernel from type values (user, 2026-11-28)
The kernel's datatypes are made from the same `std.typing.Type` values as everything else ("Types are values"), by one ordinary function, replacing the type half of the lab's `kernel_translate`:
```strata
fn datatype_of(T: Type) -> DatatypeDefinition {
  DatatypeDefinition {
    name: T.name,
    type_parameters: T.parameters,
    variants: match T.kind {
      Record => [(T.name, [for f in T.fields: logic_type(f.type)])],
      Union => [for v in T.variants: (v.name, [for f in v.fields: logic_type(f.type)])],
    },
  }
}
```
- A function over types whose result is a `Type` is written `type` (`Patch[T]`); one whose result is any other value is a `fn` (`datatype_of`). Both run at compile time; a `Type` parameter needs no `comptime`.
- Made types (`Patch[User]`) become datatypes with no extra code.
- `datatype_of` is untrusted; the kernel's `define_datatype` still checks what it is given (nesting it supports, an inhabited type) before stating any fact.
- This gives laws per type. One law for every type (the Patch laws for every record `T`) needs the logic to talk about type values: records as maps from field names, `x.(f.name)` as a lookup. That is the Patch-laws trial's question.

### Mutability belongs to the variable, and reaches everything it holds (user, 2026-11-28; for the memory trial)
Values are values: `xs[i].age = 31` makes a list whose element `i` differs, so "an immutable list of mutable records" would change a value that is meant to be fixed, and its `==`, hash and proven facts (`ensures xs == old(xs)`) would stop holding. So, as in Swift (`let`/`var`) and Rust (`let`/`let mut` over owned data):
- `xs: List[Account]`: nothing reachable from `xs` changes. `mut xs: List[Account]`: its length, its elements and their fields may all change.
- No `mut` inside types (`List[mut T]`) and none in comprehensions.
- Changing one element without the rest: `bump(mut xs[i])`. The callee can change that record and nothing else of the list; the limit is in the call.
- Some fields fixed: the type's own API (private fields, methods, invariants), not each list of it.
- Many places seeing the same changing thing is shared identity, not mutability: a separate, visible type, `Shared[T]` (below, open). Most shared state stays in actors or channels.

It fits frozen snapshots (spec §10): an immutable value is immutable all the way down, so it can be shared between tasks unchanged. The memory trial checks the rule on its program.

`Shared[T]` (user, 2026-11-28; proposal for the memory trial):
- **What it is:** a box with its own count. Copying the handle shares the box. `s.snapshot()` returns the value inside, as an ordinary value (its count goes up). `s.mutate(mut x -> …)` writes inside the box in place, even when the box is shared. The value inside follows the usual rule, so a snapshot taken earlier is copied before the write and never changes. Only the box is changed from more than one place.
- **Example:** one document in two panes, `type Pane = { doc: Shared[Doc], scroll: Int }`. Typing in one pane shows in the other. With plain values each pane has a copy. With ids into a store (`docs: Dict[DocId, Doc]`), every function drawing or editing a pane needs `docs`. Ids into a store stay the first recommendation, and `Shared` is for when passing the store everywhere is too heavy.
- **Writes need `mut` on the handle:** `fn f(s: Shared[T])` reads, `fn f(mut s: Shared[T])` may change it, and the caller writes `mut s`.
- **Not across tasks:** no sending, no capture by `spawn`, so counts stay non-atomic and there are no races. Shared between tasks is an actor.
- **No `==` or hash:** content changes over time. `same(a, b)` compares identity.
- **Cycles:** a `Shared` type may reach itself only through `Weak[T]`, a handle that doesn't count. `w.shared()` gives `Option[Shared[T]]`: `None` once the box is freed, else a handle to snapshot or mutate through. A cycle of strong handles is a type error, so leaks are impossible. The error names the cycle and suggests where a `Weak` goes, for example: "`Doc` reaches `Pane` and `Pane` reaches `Doc` through `Shared`: they would keep each other alive. Make one of the links `Weak`, usually the one back to the owner: `panes: List[Weak[Pane]]`." Back pointers are `Weak` (`Doc` holds `List[Weak[Pane]]`). A general graph is a store holding every node strongly, `type Graph = { nodes: List[Shared[Node]] }`, with every edge `Weak[Node]`. It's the ids-into-a-store pattern with handles for ids, and a removed node's edges read `None`. No shape of data is ruled out. Rejected: freeing cycles per scope (a handle couldn't outlive its scope) and a cycle collector (pauses, costs you can't predict).
- **Verification:** facts about what a box held last until a call that may write a box of that type (one taking `mut Shared[T]`, directly or through its callees). `Shared[T] where invariant` is assumed on `snapshot` and required by `mutate`.
- **The trial measures:** how often the real program needs `Shared` beside ids and actors, and how often `Weak`.

Open: whether `Locked[T]` between tasks is ever needed beside actors.

### Self-compile in under a second
`check` after a one-function edit is under a second; `build` after one is about 4 s. Left: keep resolver errors, lint and unused-definition results per definition; decode lazily or hold the trees in a long-running process; keep each definition's expanded and typed tree by its key; make `unique` and `kept_by` incremental over the call graph; reuse each function's IR; link packages with C through lld; compile std's library in parts. (user, 2026-11-24)

### Names as symbols throughout the tree
Names in the tree are strings. Symbols (integers into one table) would make comparing and hashing names cheap, but the change touches about 3000 sites and gains a few percent now. Worth doing once the tree is stable. (user, 2026-11-24)

### The stored tree without sugar
Store the program desugared and let only the printer put sugar back. Fewer node kinds for every pass and nothing desugared twice. Each piece of sugar needs a shape of its own so the printer gives back what was written; sugar that depends on other definitions (`derive`, `comptime`) stays as written. (user, 2026-11-24)

### Codegen through LLVM's builder
Codegen writes IR text that is then read back. Calling the builder from codegen's emit sites, with operands as handles, would save the string building (about 0.3 s on compiler/). (Claude, 2026-11-24)

### Fully in-place functions
After Koka's `fip`: a marked function is checked to run without allocating, each constructor reusing memory an input gave up. Then no counting in hot loops and bounded memory, as properties the checker or `verify` proves. (user, 2026-11-21)

### Less counting
Ideas not built: values of types whose values are all constants (enums) as immortal; a dict lookup that returns a borrowed slot instead of an `Option`; arenas for decoding and compile-time values; string interpolation as one runtime call; tracking fields in the static uniqueness analysis; moving a variable at its last use (needs liveness). (Claude, 2026-11-24)

### Lanes for growing lists
After Goose: a list grown in a loop gets its own bump area, so it stays at the top while the loop's other objects go elsewhere. Large lists outside arenas are also not handled. (coordinator, 2026-11-26)


### Lists sized from the loop that fills them
A list made empty before a loop that pushes onto it in most iterations is made with room for the loop's count (`len(xs)` of a `for` over `xs`, `b - a` of a range), so it is never grown. Pushes under a branch still count: room for the count is at most one oversized block, freed or shrunk when the list is done. Growth itself stays lazy: a buffer grows only when a push finds it full (as the lab does: `list_push_owned` checks `used == cap` before writing), so filling a list to its capacity and emptying it never reallocates. (user, 2026-11-27)

### Flat and interned representations by derive
A sum type keeps its meaning in code (`type MyTree = Atom | Children(List[MyTree])`, built with constructors, taken apart with `match`, recursion as usual), and a derive picks how it is stored:
- `derive Flat`: the nodes of one tree in arrays, one entry per node in postorder (a tag array, a payload array, children as index ranges into a child array). A value of `MyTree` is a handle: the tree's arrays (counted once, as one block) and a node index. `match t { Children(cs) => … }` reads the tag at the index and gives `cs` as a list of handles into the same arrays; constructors append to the arrays of the tree being built, children first, which is the order a bottom-up build makes them anyway. Costs: a subtree is never changed in place (a change copies the path to the root, or rebuilds); keeping one small subtree keeps the whole tree's arrays alive.
- `derive Interned`: each distinct value stored once in a table; a constructor looks its value up before making it, so equal values are the same index and `==` is one comparison. For names, types and prover terms; diff, merge and the prover then compare subtrees in one step.
- Both are representation, not type: the derive generates the constructors, the pattern readers (the views `match` uses) and `Eq`, and proves them against the plain sum's (`match` on a flat value gives what it would on the plain one), so code and proofs never see the difference.
- Parallel: a frozen flat tree is read by any task without counting. Built in parallel, each task fills its own arrays and a join concatenates them, shifting the indices; an interned table is sharded by hash, or each task interns locally and a merge renumbers.
- Known in other systems as data-oriented ASTs (Zig's compiler, Carbon), struct-of-arrays layouts, and hash-consing. Without this, `derive Tree` gives only the traversal interface (fold, rewrite, find over the plain layout). (user, 2026-11-27; L6 for the derive, L7 for the layouts)
### Unboxed fixed-size arrays in the language
A built-in `Array` with unboxed elements (`Array[U8]` as bytes), written in place, indices proven in bounds. Open: whether its size is known at compile time (`Array[U8, 64]`), and how it relates to `std.array`. (user, 2026-11-24)

### The runtime optimized with the program
The runtime is a native object linked into each program, so its calls are never inlined. LTO of the runtime into the program would need bitcode parts and LTO at each link. (Claude, 2026-11-25)

### A larger stack for native `main`
The JIT runs `main` on a larger stack; a native binary could too, so recursion depth doesn't depend on how a program is run. (Claude, 2026-11-23)

## Concurrency

### A deterministic scheduler for tests
`strata test` could run tasks on a seeded scheduler, try several orders and replay a failing one, as loom and shuttle do, chosen by the test runner's `RunMode`. (user, 2026-11-22)

### Blocking `extern c` calls on a scheduler
A blocked C call holds a whole OS thread. Go hands that thread's other tasks to a new one; Strata could do the same. (Claude, 2026-11-22)

### Cancelling a `blocking` C call
A `blocking` `extern c` call (#714) runs on a helper thread while its task is parked, and runs to its end: cancelling the task waits for it. It could be cancelled through a hook the declaration names (as `sqlite3_interrupt` does for SQLite), or by leaving the helper to finish alone while the task unwinds. (green-tasks merge, 2026-11-29)

### Logging as a value, and `debug`
(user, 2026-11-27; replaces an ambient log channel)
- **A log is a value**: `Logger` is a buffer of entries, made anywhere (`log := Logger {}`) and passed as `mut log: Logger` to what logs. Writing to it changes only that value, so a function that logs stays pure and verifiable, and its signature shows that it logs. Nothing is written out until a function with a capability does it: `fn main(cap files: Files) { … files.append("app.log", log.text()) }`. No singleton (an implicit global, written to by many tasks at once); a task logs into its own `Logger`, and the parts are joined when the tasks finish (in order, or by time).
- **`debug e`**, a statement for looking at a value while developing: `debug f"step {i}: {total}"`, or `debug total`, shown with its expression's text, like Rust's `dbg!`. It prints to stderr under `strata run` only; `build`, `test` and `verify` remove it, so it can appear in any function without a capability and never changes a result. Its expression must be pure (no capability, no `mut`), since it is removed.

### Supervision beyond one task
Memory budgets per supervised task (running out as that task's panic), restart helpers in std (one-for-one, all-for-one), supervised scopes, and cancelling every blocking I/O call, not only `read_line`. (user, 2026-11-22)


### Shared state across tasks
Values are never shared mutably; a task that owns state serves it to others (an actor). Sketch:

```strata
type CacheRequest =
  | Get { key: String, reply: Sender[Option[Bytes]] }
  | Put { key: String, value: Bytes }

/// A cache shared by any number of tasks; copies of it are cheap (a sender).
type Cache = { requests: Sender[CacheRequest] }

fn serve_cache(requests: Receiver[CacheRequest]) {
  mut entries: Dict[String, Bytes] = dict()
  for r in requests {          // ends when the last Cache is dropped
    match r {
      Get { key, reply } => reply.send(entries.get(key))
      Put { key, value } => entries[key] = value
    }
  }
}

impl Cache {
  fn get(self, key: String) -> Option[Bytes] {
    (reply, answer) := channel()
    self.requests.send(Get { key, reply })
    answer.receive() or None
  }
  fn put(self, key: String, value: Bytes) { self.requests.send(Put { key, value }) }
}

fn start_cache(s: Scope) -> Cache {
  (requests, inbox) := channel()
  s.spawn(serve_cache(inbox))
  Cache { requests }
}
```

- **A shared capability** is the same shape: `impl Db for Pool` where `Pool` is a handle to the task that owns the connections; tasks receive `db: @Db` (a copy of the handle), and the trait hides that a message is sent. A test passes a `mock Db` instead.
- **Read-mostly state** (configuration, route tables, a game world's static map): the owner publishes frozen snapshots on a watch channel (it keeps only the latest value); readers take the current snapshot and read it without counting or copying.
- **std could give the generic form**: `actor(initial, (state, request) -> state)` returning a handle, with `ask` for requests that reply, so most programs write only the state type and the update.
- Cost: one message hop per access on the green scheduler; batched requests or snapshots where that is too much. (user asked for the sketch, 2026-11-27; REBUILD.md L3)
## Tools

### Fuzzy pickers for people at a terminal (user, 2026-11-28; for the lab)
Commands given no target, at a terminal, open a fuzzy picker; with a target, or not at a terminal (agents, scripts), they behave as now.
- `strata` writes candidates as lines (`module.name  kind  first doc line`) and runs `fzf` with a preview of `strata view` on the highlighted line. fzf isn't shipped: without it on the PATH, a numbered list (or, later, our own matcher in Strata).
- `strata edit`: pick a definition, edit that definition's text in `$EDITOR`, store it on save as `edit` stores what it is given.
- `strata view`: pick a definition, view it with its slice folded around it (what it calls, what calls it); in the picker `ctrl-r` references, `ctrl-c` callers, `ctrl-t` tests and laws that mention it.
- `strata find`: fuzzy over names, doc lines and contracts at once, previewed in context.
- `strata log`, `strata tour`: pick a change or a stop, previewed as its node diff.
- Fuzzy ranks text; it complements `strata search` (structural), and can pick among a structural search's results.

### Structural search and rewrite: `strata search`
A pattern is Strata code with holes (`?x`, `...`, `(?x: T)` for a typed hole), with `--where` conditions on types, regexes and modules, `--text` over strings, comments and docs, and `--rewrite` that previews and applies an edit. Saved rules in strata.toml could run in `check` as lint. Names in a pattern mean what they resolve to. (user, 2026-11-24)

### Fault locations
Runtime faults could print each frame as a location (`DEF@HASH/PATH`) shown as code, with `view --last-fault`, `--trace` saying where each call came from, and refutations naming the failing call's place. Needs paths carried through desugaring and instantiation. (user, 2026-11-24)

### Undo and rebase on trees
Undo a change as a three-way merge with the roles turned (`tree.merge(after, now, before)`), per log entry or per node change. Rebase a branch by replaying each commit with the tree merge, conflicts as holes, `strata rebase --continue` once filled. The user said later, not now. (user, 2026-11-26)

### Better tree merges and history
Pair definitions by stable id instead of similarity, so a rename on one side and an edit on the other merge node by node. Keep both sides' items when both add to an unordered list (methods, fields). Show a conflict's three sides apart and pick one with `strata resolve --ours/--theirs NAME`. A `revert` that keeps later changes (three-way), and `history` that follows `strata move`. (user, 2026-11-26)

### Live edits that change types
Live edits swap function bodies only. Left: edits that change types, with values converted (a record gaining a field with a default); changes to `main` taking effect at its loop's next pass; edits sent straight to the running process instead of through the files; watching dependencies; per-function verify so a swap waits only for the changed functions' proofs. (user, 2026-11-24)

### References by hash and a names table
Unison's model: definitions stored by hash, references by hash, names in a separate table. Renames become free, merges of new code can't conflict, and several agents can add to one module at once. Open: how it relates to module files, and how a hole keeps what it replaced. (user, 2026-11-20)

### Agents working side by side
`--json` on every command, trace queries, and scoped workspaces with leases so several agents work on different slices at once. The CLI is the agent API. (roadmap, 2026-11-20)

### A Strata IDE
The viewer as a desktop app speaking ACP, so agents run inside it, with a Strata MCP server giving them structural tools (slices, check, edit, rename), and live marks of where each agent is working. Idea stage. (user, 2026-11-20)

### REPL: the package compiled once
A line compiles the package functions it reaches. A package library loaded once would make lines faster, if a line's redefinition can reach the library's callers. Also: tasks kept between lines, and output shown as it is printed. (user, 2026-11-25)

### Docs: checked examples and links
Compile and run the examples in doc comments; link a signature to the types it names; print links between pages as `strata doc PAGE#ANCHOR`; full-text search over the pages; pages for core's builtins. (user, 2026-11-25)

### Tour: jump, wrap, HTML
Jump to a definition by name in `strata tour`, wrap long lines instead of cutting them, and render a tour as HTML. (user, 2026-11-26)

### Faster decoding of module files
A built-in string table shared by every file (`Int`, `List`, `self`, …) with fixed indices, and a flat tree (nodes in arrays, children as indices) freed in one go. (user, 2026-11-20)

### Viewer hints
Holding a key could show hints in the viewer: a type expanded into its members, parameter names at a call. (user, 2026-11-21)

## Standard library

### Web pages and apps
Typed attributes (`href` taking a `Url` type instead of `safe_url` at render, `class` from a list); keyed lists in the client's morph; forms read into a typed record with per-field errors; typed route parameters checked against the handler, `*` wildcards, static files; an app and routes in one program; sessions kept through the ORM; Elm-style commands for slow work in `update`, run in tasks; the site's, terminal's and VS Code's highlighters knowing markup. Open: can `view` use capabilities, and whole page or diff per message. (user, 2026-11-20)

### Apps in the browser
A WebAssembly build of a web app, so the same code runs client-side. (user, 2026-11-20)


### UI components with their own state
The Elm architecture keeps one model for the whole app, which grows unwieldy. Components with local state, as in React, SwiftUI, Flutter and Iced: a component is a type with its own state, an `update` from its events, and a `view`; the runtime keeps each component's state at its place in the view tree (by position, or by a key in lists), so its parent never holds it.

```strata
type Button = { label: String }                 // what the parent passes in
type ButtonState = { pressed: Bool }            // private to the module
type ButtonEvent = | Down | Up

impl Component for Button {
  type State = ButtonState
  type Event = ButtonEvent
  fn initial(self) -> ButtonState { ButtonState { pressed: false } }
  fn update(self, state: ButtonState, e: ButtonEvent) -> (ButtonState, Option[Clicked]) {
    match e { Down => ({ pressed: true }, None), Up => ({ pressed: false }, Some(Clicked)) }
  }
  fn view(self, state: ButtonState) -> Html[ButtonEvent] {
    button(color: if state.pressed { dark } else { light }, on_down: Down, on_up: Up, self.label)
  }
}
```

- Encapsulation: the state type isn't public, so a parent sees only what goes in (the props, `Button`) and what comes out (`Clicked`), as an object's private fields and public methods would give.
- State stays a value: `update` returns the new state; the runtime stores it. Nothing is mutated behind the program's back, so updates stay provable (`ensures` on `update`) and replayable.
- When `update` runs: on events, not every frame. A `view` attaches each handler to its component's place in the tree (`on_down: Down`), so the runtime knows which component an event belongs to. Events are queued and handled one at a time on the UI's loop. For each event the runtime:
  1. calls that component's `update` with its stored state;
  2. stores the new state;
  3. if the state changed (equality on immutable values is cheap), calls that component's `view` again, and its children's only where their props changed;
  4. diffs the new tree against the old one and patches the screen.
  An event the component sends out (`Clicked`) is delivered to its parent's `update` the same way. Async work (a request, a timer) is a task that posts an event back when it is done. Per-frame work (a game, an animation) subscribes to a `Tick(dt)` event, which only subscribed components receive. Finer-grained updates later, as in Solid or Svelte: record which state each part of a view reads and change only those nodes, with no diff.
- Nothing global is threaded into components. The runtime owns the event sources, and only it holds capabilities (`run_app(cap screen, cap net, App {})`). A component describes, as data, what it wants:
  - the handlers in its `view`;
  - `subscriptions(self, state) -> List[Sub[Event]]` (`every_frame(Tick)`, `key_down(Pressed)`), read again after each update;
  - commands returned from `update` (`Fetch { url, done: Loaded }`), which the runtime runs with its own capabilities and whose results come back as events.
  So `update` and `view` stay pure: provable, and tested by calling them, with no mocks. A child is placed with `mount(child, on_out: f)`, which maps the child's output events to the parent's events.
- **Types inside an impl.** The sketch uses associated types (`type State = ButtonState` in an `impl`), which the lab doesn't have. Either the spec adds them (section 6), or the trait takes them as arguments, as operator traits already do (`impl Component[ButtonState, ButtonMessage, Clicked] for Button`). Associated types read better and let `C.Out` be named; tried in the lab first.
- **Messages.** A component's own message type (Elm's `Msg`) is what its view's handlers send to its own `update`; its `Out` is the message it sends up. Unlike Elm, the parent doesn't wrap and forward its children's messages: the runtime routes each message straight to the instance whose view made it, and only `Out` goes up, through `mount`'s `on_out`.
- **The runtime keeps the whole instance tree.** Each mounted component is an instance (its props, its state, its children); a node of the screen's tree records the path of the instance that rendered it (child indices from the root, or keys in lists) and its handler's index. A click is routed down that path; the target's `update` runs, its `Out` is mapped by the parent's `on_out` and handed to the parent's `update`, and so on up. Typed with no `Any`: an instance is a trait value `Live[P]`, where `P` is its parent's message type.
- **Sending nothing**: a component that never sends anything up has `update` return `None`, the variant type, which is a subtype of every `Option[T]` (variants are types), so it fits the trait's `-> Option[O]` with no `Never`; `mount` then needs no `on_out`. `None` is a value, not `()`: the only value it can send.
- **Props and state are one**: every field is state; a parent's constructor may set any of them, the others take their defaults. When the parent renders again, the fields its constructor writes take the new values and the rest are kept. Which fields a parent may not set is the question of private fields, separate (user, 2026-11-27).
- **State in `self`, changed in place** (user, 2026-11-27; replaces the Elm shape above): a component is a record whose fields have defaults (`type CounterPage = { count: I64 = 0, panel_open: Bool = false }`), so no `initial`. `fn update(mut self, event: E) -> Option[O]` changes the fields in place and maybe sends one event up; `fn view(self) -> Html[E]`. Strata's `mut` has no aliasing, so this keeps Elm's safety (nothing else sees the change) with React's ease. Open: when the parent renders again with new field values, which fields are its props (taken from the new value) and which are state (kept): marked fields, or "fields the parent's constructor wrote are props".
- **I/O in components** (user, 2026-11-27): a component may take capabilities in `update`, so it can fetch without sending a message all the way to the runtime. The trait can't know which ones, so `update` takes one extra argument whose type each component chooses: `fn update(self, cap world: W, state, message)`, with `W` a record of capabilities (`{ net: Net }`, or `{}` for a button). The runtime passes the app's record of capabilities, which must have every field some mounted component asks for (a structural bound, checked at `mount`). Long requests run in a task that posts a message back, so the UI loop never waits.
- **Testing with do-nothing capabilities** (user, 2026-11-27; the default for every `mock`, see "Mocks do nothing by default"): a test passes capabilities that do nothing and hold no state (`noop Net`): methods returning `()` do nothing, `Option` gives `None`, `Result` an error variant named for it (`Unavailable`), other results a value from `Default`, or a compile error naming the methods that need a choice. A test could take them all at once (`test "x" with noop { … }`). The lab's `mock T = {}` with every method left out comes close (its missing methods are generated); what those return isn't recorded, so the spec states the rule.
- Shared state (the signed-in user, a cart): one or two stores passed down as context, each an ordinary state and update, which any component may read and send events to. (user, 2026-11-27)
### `std.http` and `std.net`
Streaming bodies (server-sent events), a client connection pool, `expect: 100-continue`, timeouts beyond a caller's `race`, binary bodies. (Claude, 2026-11-26)

### ORM: relations and keys
Joins and relations (a project's to-dos), a `Key[T]` over several columns, `WeakKey[T]` without `REFERENCES` for history that outlives its row (the user's call, later), and a second model of each key column's values so `verify` can require a delete to leave no reference behind. (user, 2026-11-25)

### Mocks do nothing by default
(user, 2026-11-27) `mock T` with no methods written gives a value that does nothing and holds no state: `()` results do nothing, `Option` gives `None`, `Result` an error variant, other results a `Default` value or a compile error naming the methods that need a choice. Anything more is asked for: a method written in the mock, data in its record, a simulated model (today's `mock Db` for a trait with models simulates them by default; under this rule it would be opt-in), random answers. A test can take do-nothing mocks for every capability at once (`test "x" with mocks { … }`).

### Mocks: recording and inline mocks
Recording a mock's calls (open: per value or per type), inline mocks (`mock Db { find(id) => None }`, the rest generated), and std's stand-ins as `pub mock`s. (user, 2026-11-21)

### `std.array`
`exp`, `log` and the trigonometric functions, `concatenate`, masks, `cumsum`, `linspace`, `solve`, and operators once special methods exist. (user, 2026-11-26)

### `std.toml` writer that keeps layout
A writer that keeps comments and layout, so `strata.toml` can be edited in place. (Claude, 2026-11-22)

### String functions in Strata
`trim`, case mappings, `is_digit`/`is_alpha`/`is_space` and number parsing are still C. Moving them to Strata needs the compiled prelude to reach std.unicode's tables. (user, 2026-11-22)

## Interop

### Foreign objects by handle
Values cross `extern python` and friends as JSON, which is slow for large data. Opaque handles to foreign objects (`extern python type Model`) or a binary path would keep NumPy arrays and models on their side. (user, 2026-11-21)

### More from `derive C for f`
Static libraries, Linux `.so`, `mut` parameters, calls from several host threads, wrappers that check a function's `requires` and answer an error, and a trait giving a file's head once. (user, 2026-11-25)

### `derive Rust for f`
Calling Strata from Rust, the other direction of `extern rust`. (user, 2026-11-25)

### Linking Rust with lld
Built executables with `extern rust` are linked by clang. Linking with lld would need a libSystem stub with what Rust's std calls. (Claude, 2026-11-26)

### The host layer as `extern c`
The `host_*` I/O layer as `extern c` declarations over the runtime, instead of cases per builtin. (Claude, 2026-11-21)

### A pool of foreign workers
`extern python` and `extern ts` use one worker per program with calls serialized. A pool would let tasks call at once. (Claude, 2026-11-25)
