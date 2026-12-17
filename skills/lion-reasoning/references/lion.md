# Lion for Reasoning Models (Canonical 5-in-1)

The part of the unified 5-in-1 `@lionlang/core` v0.29.0 kernel you need to write rules, queries, and proofs for a reasoning model. The notes you record with `record.mjs` are plain JSON; you need canonical Lion S-expressions when writing your own rules in `steps/` or ad-hoc queries.

## Contents

- [How Lion reads JSON](#how-lion-reads-json)
- [Relations and facts](#relations-and-facts)
- [Rules (Datalog+- with WFS)](#rules-datalog--with-wfs)
- [Asking: query, truth, why, assuming](#asking-query-truth-why-assuming)
- [Proofs and disambiguation](#proofs-and-disambiguation)
- [Canonical primitives](#canonical-primitives)
- [CLI usage](#cli-usage)

## How Lion reads JSON

Every Lion program is one canonical JSON S-expression:

| JSON | Means |
|---|---|
| number, `true`, `false`, `null` | Self-evaluating canonical literal (numbers are exact Q rationals; `["rat", 1, 3]` writes exact fractions). |
| `"name"` | A symbol lookup in the current environment (`+`, `map`, `let`-bound names). **Bare strings are symbols, never string literals.** |
| `["quote", x]` | Data literal `x` exactly as written — required for every string literal (`["quote", "now"]`) and literal array (`["quote", ["str", "int"]]`). |
| `"?name"` | A logic variable inside `rule` and `query`. `"?_"` is an anonymous wildcard in positive body goals. |
| `[head, ...args]` | A special form (`begin`, `let`, `fn`, `if`, `match`, `rel`, `fact`, `retract`, `rule`, `query`, `truth`, `why`, `assuming`, `prove`, `verify`, `check-system`, `disambiguate`) or function application. |
| `{k: expr, ...}` | A canonical key-sorted object whose values are evaluated. |

`["begin", e1, e2, ...]` evaluates forms in sequence and returns the last value. A JSON object of queries `{"a": ["query", ...], "b": ["query", ...]}` evaluates every query and returns one object of results — this is how `assets/checks.json` runs all standing questions together.

## Relations and facts

```json
[
  "begin",
  ["rel", "breaks", ["quote", ["str"]]],
  ["fact", "breaks", ["quote", "eval"]],
  ["retract", "breaks", ["quote", "eval"]]
]
```

- Declare every relation with `["rel", name, ["quote", [colSchema, ...]]]` where column schemas are `"any"`, `"null"`, `"bool"`, `"int"`, `"rat"`, `"str"`, `["arr", s]`, `["obj", {...}]`, or `["range", lo, hi]`.
- Assert one tuple per `["fact", rel, arg1, ...]` form, with every string literal wrapped in `["quote", "..."]`.
- `["retract", rel, arg1, ...]` removes a single ground base fact.

## Rules (Datalog+- with WFS)

Every rule takes a unique string `id`, a head atom, and one or more body goals:

```json
[
  "begin",
  ["rel", "breaks", ["quote", ["str"]]],
  [
    "rule",
    "breaks-on-throw",
    ["breaks", "?m"],
    ["answer", "?q", ["quote", "throws"], "?_"],
    ["when", ["=", ["typeof", "?q"], ["quote", "obj"]]],
    ["bind", "?m", ["get", "?q", ["quote", "loads first"]]],
    ["when", ["not", ["=", "?m", null]]]
  ],
  ["quote", "rules"]
]
```

Supported rule body goals:
- Positive relation goal: `[rel, arg1, ...]` (supports `?var`, `?_`, or constant/quoted values).
- Ground negation: `["not", [rel, arg1, ...]]`. **Every variable inside `not` must be bound by earlier positive goals** — never put `?_` directly inside `not`. To negate an existential (`¬∃y. R(x, y)`), project a helper relation `has_R(x) :- R(x, ?_)` and write `["not", ["has_R", "?x"]]`.
- Equality / EGD: `["=", a, b]`.
- Deferred pure filter: `["when", pureBoolExpr]` (evaluated under `PURE_RULE_INTERFACE` once all referenced `?vars` are bound).
- Pure computation: `["bind", "?target", pureExpr]` (binds `?target` from already-bound logic variables).
- Existential head (Skolem chase): `["rule", id, ["exists", ["?y"], [rel, "?x", "?y"]], ...body]`.

### Extremum and multiplicity patterns without aggregates

In pure stratified WFS Datalog, express min/max and "at least two distinct" cleanly with ground negation:

```json
[
  "begin",
  ["rule", "has-smaller", ["has_smaller", "?g", "?x"], ["val", "?g", "?x"], ["val", "?g", "?y"], ["when", ["<", "?y", "?x"]]],
  ["rule", "min-val", ["min_val", "?g", "?x"], ["val", "?g", "?x"], ["not", ["has_smaller", "?g", "?x"]]]
]
```

## Asking: query, truth, why, assuming

- **Multi-goal query:** `["query", goal1, goal2, ...]` returns an array of binding objects (omitting `?_`):
  ```json
  ["query", ["stale", "?source", "?path"], ["source", "?source", "?_", "?what"]]
  ```
- **3-valued Belnap truth:** `["truth", ["settled", ["quote", "p1"], ["quote", "cached"]]]` returns `BEL_T`, `BEL_F`, or `BEL_U`.
- **Provenance explanation:** `["why", ["settled", ["quote", "p1"], ["quote", "cached"]]]` returns the full derivation tree (`kind: "derived"`, `ruleId`, `premises`, `absentNegs`, down to `kind: "base"` facts) or `"absent"` / `"undecided"`.
- **Counterfactual query (non-mutating):** `["assuming", [[rel, ...args], ...], body]` forks the database in memory, asserts temporary facts, evaluates `body`, and discards the fork:
  ```json
  [
    "assuming",
    [
      ["source", ["quote", "maybe"], ["quote", "ran"], ["quote", "imagined"]],
      ["observed", ["quote", "o-maybe"], ["quote", "maybe"], ["quote", "x"], ["quote", {"keeps": "total"}], false]
    ],
    {"holds": ["query", ["holds", "?b"]], "unexplained": ["query", ["unexplained", "?p"]]}
  ]
  ```

## Proofs and disambiguation

- **Certify a WFS derivation or arithmetic/SAT/SOS claim:** `["prove", {"kind": ["quote", "wfs"], "rel": ["quote", "settled"], "args": ["list", ["quote", "p1"], ["quote", "cached"]]}]` (also supports `"sat"`, `"lra"`, `"lia"`, `"sos"`). Verify any registered `certId` with `["verify", certId]`.
- **Active disambiguation:** `["disambiguate", {"hypotheses": {"h1": {...}, "h2": {...}}, "observations": ["list", {"probe": ..., "outcome": ...}], "probes": ["quote", [...]]}]` selects the optimal next distinguishing probe between competing consistent hypotheses.

## Canonical primitives

One canonical operator per concept (no synonym aliases):
- Arithmetic & order (exact Q): `+`, `-`, `*`, `/`, `=`, `<`, `<=`, `>`, `>=`
- Booleans & Belnap: `and`, `or`, `not`, `bel/and`, `bel/or`, `bel/not`, `bel/join-k`, `bel/meet-k`
- Collections & objects: `list`, `len`, `nth`, `concat`, `get`, `set`, `del`, `merge`, `keys`, `vals`, `map`, `filter`, `fold`
- Strings & encoding: `str/join`, `str/split`, `str/trim`, `str/lower`, `str/includes?`, `sha256`, `json/encode`, `json/decode`
- Types & schemas: `typeof`, `fits?`, `subschema?`
- Storage: `prolly-root`, `store/get`, `store/rev`, `store/commit`, `bitemp/append`, `bitemp/query`, `bitemp/excise`, `bitemp/audit-len`, `merge-kv3`

## CLI usage

```bash
lion check steps/00-core.json
lion inspect model.json --derived
lion --read-only --database model.json --max-steps 500000 -e '["query", ["violated", "?b", "?w"]]'
lion diff model.json --apply steps/03-fix.json --derived --format markdown
lion fmt steps/02-rules.json
```
