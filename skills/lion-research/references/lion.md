# Lion for Research Models (Canonical 5-in-1)

Reference for the unified 5-in-1 `@lionlang/core` v0.29.0 kernel used in research models.

## Contents

- [How Lion reads JSON](#how-lion-reads-json)
- [Relations, facts, and retraction](#relations-facts-and-retraction)
- [Rules (3-valued WFS Datalog+-)](#rules-3-valued-wfs-datalog-)
- [Querying, truth, why, and assuming](#querying-truth-why-and-assuming)
- [Formal proofs (`prove`, `verify`) and temporal/disambiguation forms](#formal-proofs-prove-verify-and-temporaldisambiguation-forms)
- [Canonical primitives](#canonical-primitives)
- [CLI commands](#cli-commands)

## How Lion reads JSON

Every Lion program is one canonical JSON S-expression:

| JSON | Means |
|---|---|
| number, `true`, `false`, `null` | Self-evaluating canonical literal (exact Q rational; write fractions with `["rat", 1, 3]`). |
| `"name"` | Symbol lookup in the environment (`+`, `get`, `let` bindings). **Bare strings are symbols, never string literals.** |
| `["quote", x]` | Literal data value `x` exactly as written — required for every string literal (`["quote", "primary"]`) and literal array (`["quote", ["str", "int"]]`). |
| `"?name"` | Logic variable inside `rule` and `query`. `"?_"` is a fresh anonymous wildcard in positive goals. |
| `[head, ...args]` | Special form (`quote`, `rat`, `adt`, `hole`, `begin`, `let`, `fn`, `if`, `match`, `perform`, `handle`, `raise`, `catch`, `delay`, `force`, `eval`, `rel`, `fact`, `retract`, `rule`, `query`, `truth`, `why`, `assuming`, `prove`, `verify`, `check-system`, `disambiguate`) or function call. |
| `{k: expr, ...}` | Canonical key-sorted object whose values are evaluated. |

`["begin", e1, e2, ...]` runs forms sequentially and returns the last value. A JSON object `{"q1": ["query", ...], "q2": ["query", ...]}` evaluates all entries and returns one result record.

## Relations, facts, and retraction

```json
[
  "begin",
  ["rel", "status", ["quote", ["str", "str"]]],
  ["fact", "status", ["quote", "a"], ["quote", "open"]],
  ["fact", "status", ["quote", "b"], ["quote", "open"]],
  ["retract", "status", ["quote", "b"], ["quote", "open"]]
]
```

- Column schemas inside `["rel", name, ["quote", [...]]]` support `"any"`, `"null"`, `"bool"`, `"int"`, `"rat"`, `"str"`, `["arr", s]`, `["obj", {...}]`, `["adt", ctor, ...args]`, and `["range", lo, hi]`.
- Each `["fact", rel, arg1, ...]` asserts one ground tuple; each `["retract", rel, arg1, ...]` removes one ground tuple.
- Always wrap source text, URLs, titles, quotes, and structured `says` payloads in `["quote", ...]`.

## Rules (3-valued WFS Datalog+-)

```json
[
  "rule",
  "controls-step",
  ["controls", "?owner", "?company"],
  ["controls", "?owner", "?middle"],
  ["owns", "?middle", "?company"]
]
```

Every rule has the canonical form `["rule", id, head, ...body]`:
- `id`: unique rule identifier string (surfaced in `why` trees and WFS certificates).
- `head`: relation atom `[rel, ...args]`, existential head `["exists", ["?y"], [rel, ...]]` (Skolem chase), or EGD equality `["=", a, b]`.
- `body` goals:
  - Positive relation atom `[rel, ...args]` (`?var`, `?_`, or evaluated constant).
  - Ground negation `["not", [rel, ...args]]` — **all variables inside `not` must be bound by positive goals** (never place `?_` inside `not`; project a helper relation `has_X(k) :- X(k, ?_)` and negate `["not", ["has_X", "?k"]]`).
  - Equality `["=", a, b]`.
  - Pure deferred filter `["when", boolExpr]` (runs under `PURE_RULE_INTERFACE` once all referenced `?vars` are bound).
  - Pure computation `["bind", "?target", expr]` (computes `?target` from bound `?vars`).

## Querying, truth, why, and assuming

- **Multi-goal query:** `["query", goal1, goal2, ...]` returns an array of binding objects (omitting `?_`):
  ```json
  ["query", ["corroborated", "?question", "?value"]]
  ```
- **3-valued truth:** `["truth", ["corroborated", ["quote", {"headcount": "acme"}], 1150]]` returns Belnap truth (`BEL_T`, `BEL_F`, or `BEL_U`).
- **Provenance explanation:** `["why", ["corroborated", ["quote", {"headcount": "acme"}], 1150]]` returns a structured derivation tree (`kind: "derived"`, `ruleId`, `premises`, `absentNegs`, down to `kind: "base"` facts) or `kind: "absent" | "undecided"`.
- **Counterfactual query (non-mutating):** `["assuming", [[rel, ...args], ...], body]` clones the database speculatively, asserts the temporary facts, evaluates `body`, and discards the clone:
  ```json
  [
    "assuming",
    [["decided", ["quote", "basis"], ["quote", "reported"], ["quote", "Use as-reported"]]],
    ["query", ["meant", "?q"]]
  ]
  ```

## Formal proofs (`prove`, `verify`) and temporal/disambiguation forms

All verification runs through the tiny 9-primitive De Bruijn kernel (`verifyProof`) — only kernel-verified certificates are registered, and typed holes (`["hole", label]`) are strictly rejected from certification:

- **WFS derivation certificate:**
  ```json
  ["prove", {"kind": ["quote", "wfs"], "rel": ["quote", "corroborated"], "args": ["list", ["quote", {"headcount": "acme"}], 1150]}]
  ```
  Returns `{"status": "proved", "truth": ..., "certId": "cert:1"}` (or `"unproved"`).
- **Exact-Q Linear Real / Integer Arithmetic (`lra` / `lia`):**
  Proves feasibility (returning an exact rational/integer `model`) or infeasibility (returning a Farkas / branch-and-bound split `certId`):
  ```json
  [
    "prove",
    {
      "kind": ["quote", "lia"],
      "sys": [
        "list",
        {"coeffs": ["list", 1, 1, 1], "rhs": 43},
        {"coeffs": ["list", -1, 0, 2], "rhs": -2},
        {"coeffs": ["list", 0, -1, 1], "rhs": -5},
        {"coeffs": ["list", 0, 0, -1], "rhs": -9},
        {"coeffs": ["list", -1, 1, 0], "rhs": -7}
      ]
    }
  ]
  ```
  Each inequality represents `sum(coeffs[i] * x_i) <= rhs` (with optional `"strict": true` for `<`).
- **Propositional SAT/UNSAT (`sat`):**
  ```json
  ["prove", {"kind": ["quote", "sat"], "cnf": ["quote", [[1, 2], [-1], [-2]]]}]
  ```
- **Exact-Q Sum-of-Squares polynomial non-negativity (`sos`):**
  ```json
  ["prove", {"kind": ["quote", "sos"], "poly": {"x^2": 1, "x": -2, "1": 1}}]
  ```
- **Certificate verification (`verify`):**
  ```json
  ["verify", certId]
  ```
  Re-checks the registered certificate (and rejects stale WFS certs if the database changed since registration).
- **Temporal state machine checking (`check-system`):**
  Supports `kind: "safety"`, `"liveness"` (with `WF`/`SF` fairness), `"refinement"`, and `"symmetry"` (safety-only).
- **Active disambiguation (`disambiguate`):**
  Given candidate `hypotheses`, `observations`, and `probes`, selects the probe that splits remaining consistent hypotheses most cleanly.

## Canonical primitives

One canonical name per concept:
- Arithmetic & order (exact Q): `+`, `-`, `*`, `/`, `=`, `<`, `<=`, `>`, `>=`
- Booleans & Belnap: `and`, `or`, `not`, `bel/and`, `bel/or`, `bel/not`, `bel/join-k`, `bel/meet-k`
- Collections & objects: `list`, `len`, `nth`, `concat`, `get`, `set`, `del`, `merge`, `keys`, `vals`, `map`, `filter`, `fold`
- Strings, hashing & JSON: `str/join`, `str/split`, `str/trim`, `str/lower`, `str/includes?`, `sha256`, `json/encode`, `json/decode`
- Types & schemas: `typeof`, `fits?`, `subschema?`
- Layer-B storage: `prolly-root`, `store/get`, `store/rev`, `store/commit`, `bitemp/append`, `bitemp/query`, `bitemp/excise`, `bitemp/audit-len`, `merge-kv3`

## CLI commands

```bash
lion check steps/01-frame.json
lion steps/00-core.json steps/01-frame.json --database model.json
lion inspect model.json --derived
lion diff model.json --apply steps/02-batch.json --derived --format markdown
lion --read-only --database model.json --max-steps 500000 checks.json
lion fmt steps/01-frame.json
lion worker > worker.js
```
