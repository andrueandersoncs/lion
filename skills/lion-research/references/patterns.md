# Patterns for Research Models (Canonical 5-in-1)

Reusable canonical 5-in-1 `@lionlang/core` v0.29.0 patterns for common research modeling tasks. Every rule uses `["rel", ...]`, individual `["fact", rel, ...]`, named `["rule", id, head, ...body]`, quoted string literals `["quote", "..."]`, and ground `not` goals.

## Contents

- [Extracting structured claims into `answer`](#extracting-structured-claims-into-answer)
- [Boolean facts and denials](#boolean-facts-and-denials)
- [Source acceptance policy](#source-acceptance-policy)
- [Unit conversion in rules](#unit-conversion-in-rules)
- [Ambiguous senses (`reading`, `decided`, `meant`)](#ambiguous-senses-reading-decided-meant)
- [Dependency networks and cycles](#dependency-networks-and-cycles)
- [Assumptions and violation rules](#assumptions-and-violation-rules)
- [Counterfactual checks (`assuming`)](#counterfactual-checks-assuming)
- [Cross-source arithmetic impossibility & feasibility (`prove` + `verify`)](#cross-source-arithmetic-impossibility--feasibility-prove--verify)
- [Active hypothesis disambiguation (`disambiguate`)](#active-hypothesis-disambiguation-disambiguate)

## Extracting structured claims into `answer`

Extract fields from each claim's `says` record with `when` + `bind`, building the canonical question object cleanly:

```json
[
  "rule",
  "answer-users-affected",
  ["answer", "?q", "?n", "?c"],
  ["claim", "?c", "?_", "?_", "?says"],
  ["when", ["and", ["=", ["typeof", "?says"], ["quote", "obj"]], ["not", ["=", ["get", "?says", ["quote", "users affected"]], null]]]],
  ["bind", "?region", ["get", "?says", ["quote", "users affected"]]],
  ["bind", "?n", ["get", "?says", ["quote", "count"]]],
  ["bind", "?q", {"users affected": "?region"}]
]
```

## Boolean facts and denials

Record denials explicitly as `false` so `disputed` and `corroborated` compare confirmations and denials directly:

```json
[
  "begin",
  ["fact", "claim", ["quote", "c16"], ["quote", "status"], ["quote", "Checkout is degraded. Payouts are not affected."], ["quote", {"affected": "checkout", "is": true}]],
  ["fact", "claim", ["quote", "c17"], ["quote", "status"], ["quote", "Checkout is degraded. Payouts are not affected."], ["quote", {"affected": "payouts", "is": false}]],
  ["fact", "claim", ["quote", "c19"], ["quote", "blog"], ["quote", "payouts were frozen for hours too"], ["quote", {"affected": "payouts", "is": true}]],
  [
    "rule",
    "answer-affected",
    ["answer", "?q", "?is", "?c"],
    ["claim", "?c", "?_", "?_", "?says"],
    ["when", ["and", ["=", ["typeof", "?says"], ["quote", "obj"]], ["not", ["=", ["get", "?says", ["quote", "affected"]], null]]]],
    ["bind", "?svc", ["get", "?says", ["quote", "affected"]]],
    ["bind", "?is", ["get", "?says", ["quote", "is"]]],
    ["bind", "?q", {"affected": "?svc"}]
  ]
]
```

## Source acceptance policy

Prefer unattributed primary sources when they unanimously agree, leaving disputed primary answers unresolved:

```json
[
  "begin",
  ["rel", "primary_answer", ["quote", ["any", "any"]]],
  ["rel", "other_primary", ["quote", ["any", "any"]]],
  ["rel", "is_disputed", ["quote", ["any"]]],
  ["rel", "accepted", ["quote", ["any", "any", "str"]]],
  [
    "rule",
    "primary-firsthand",
    ["primary_answer", "?q", "?v"],
    ["answer", "?q", "?v", "?c"],
    ["claim", "?c", "?s", "?_", "?_"],
    ["not", ["is_attributed", "?c"]],
    ["source", "?s", "?_", "?_", "?_", ["quote", "primary"], "?_"]
  ],
  [
    "rule",
    "other-primary-val",
    ["other_primary", "?q", "?v"],
    ["primary_answer", "?q", "?v"],
    ["primary_answer", "?q", "?other"],
    ["when", ["not", ["=", "?other", "?v"]]]
  ],
  ["rule", "is-disputed-q", ["is_disputed", "?q"], ["disputed", "?q", "?_"]],
  [
    "rule",
    "accept-undisputed",
    ["accepted", "?q", "?v", ["quote", "only active value reported"]],
    ["active_answer", "?q", "?v"],
    ["not", ["is_disputed", "?q"]]
  ],
  [
    "rule",
    "accept-unanimous-primary",
    ["accepted", "?q", "?v", ["quote", "unanimous primary first-hand"]],
    ["is_disputed", "?q"],
    ["primary_answer", "?q", "?v"],
    ["not", ["other_primary", "?q", "?v"]]
  ]
]
```

## Unit conversion in rules

Record figures exactly as written in the quote (e.g. `usd_bn: 0.41`) and convert to canonical units via exact rational arithmetic in `bind`:

```json
[
  "rule",
  "answer-revenue-bn",
  ["answer", "?q", "?usd_m", "?c"],
  ["claim", "?c", "?_", "?_", "?says"],
  ["when", ["and", ["=", ["typeof", "?says"], ["quote", "obj"]], ["not", ["=", ["get", "?says", ["quote", "usd_bn"]], null]]]],
  ["bind", "?co", ["get", "?says", ["quote", "revenue"]]],
  ["bind", "?p", ["get", "?says", ["quote", "period"]]],
  ["bind", "?usd_m", ["*", ["get", "?says", ["quote", "usd_bn"]], 1000]],
  ["bind", "?q", {"revenue": "?co", "period": "?p", "rounded_bn": true}]
]
```

## Ambiguous senses (`reading`, `decided`, `meant`)

Declare sense keys with `["fact", "reading", ["quote", "basis"]]` and `["fact", "reading", ["quote", "period"]]`. Query `["query", ["ambiguous", "?key", "?val"]]` before deciding; once the reader chooses, assert `["fact", "decided", ["quote", "basis"], ["quote", "reported"], ["quote", "Use reported revenue"]]`, and read through `meant`:

```json
[
  "begin",
  ["rel", "gross_margin", ["quote", ["str", "str", "str", "rat"]]],
  [
    "rule",
    "derive-gross-margin",
    ["gross_margin", "?co", "?p", "?b", "?ratio"],
    ["meant", "?q"],
    ["when", ["and", ["=", ["typeof", "?q"], ["quote", "obj"]], ["not", ["=", ["get", "?q", ["quote", "revenue"]], null]]]],
    ["bind", "?co", ["get", "?q", ["quote", "revenue"]]],
    ["bind", "?p", ["get", "?q", ["quote", "period"]]],
    ["bind", "?b", ["get", "?q", ["quote", "basis"]]],
    ["firsthand", "?q", "?rev", "?_"],
    ["bind", "?cq", {"cost": "?co", "period": "?p"}],
    ["firsthand", "?cq", "?cost", "?_"],
    ["when", [">", "?rev", 0]],
    ["bind", "?ratio", ["/", ["-", "?rev", "?cost"], "?rev"]]
  ]
]
```

## Dependency networks and cycles

Express reachability and cycle detection cleanly in pure recursive WFS Datalog:

```json
[
  "begin",
  ["rel", "depends", ["quote", ["str", "str"]]],
  ["rel", "downstream", ["quote", ["str", "str"]]],
  ["rel", "in_cycle", ["quote", ["str"]]],
  ["rule", "downstream-base", ["downstream", "?on", "?s"], ["depends", "?s", "?on"]],
  ["rule", "downstream-step", ["downstream", "?root", "?s"], ["downstream", "?root", "?mid"], ["depends", "?s", "?mid"]],
  ["rule", "cycle-node", ["in_cycle", "?s"], ["downstream", "?s", "?s"]]
]
```

## Assumptions and violation rules

Always assert the `assumption` fact alongside the rule that derives `violated`:

```json
[
  "begin",
  ["fact", "assumption", ["quote", "a-order"], ["quote", "Mitigation occurred after detection"]],
  [
    "rule",
    "violated-order",
    ["violated", ["quote", "a-order"], "?detail"],
    ["happened", ["quote", "detected"], "?td"],
    ["happened", ["quote", "mitigated"], "?tm"],
    ["when", ["<", "?tm", "?td"]],
    ["bind", "?detail", {"detected": "?td", "mitigated": "?tm"}]
  ]
]
```

## Counterfactual checks (`assuming`)

Test what follows if a new assumption, decision, or claim were asserted — without mutating `model.json`:

```json
[
  "assuming",
  [["decided", ["quote", "basis"], ["quote", "reported"], ["quote", "What if reported?"]]],
  ["query", ["meant", "?q"]]
]
```

## Cross-source arithmetic impossibility & feasibility (`prove` + `verify`)

Use `prove` (`lra`, `lia`, `sat`, `sos`, or `wfs`) and verify the resulting `certId` through the 9-primitive De Bruijn kernel:

```json
[
  "let",
  [
    [
      "res",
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
    ]
  ],
  {
    "status": ["get", "res", ["quote", "status"]],
    "verified": ["verify", ["get", "res", ["quote", "certId"]]]
  }
]
```

- When inconsistent across sources, `status` is `"unsat"` and `["verify", certId]` returns `{"ok": true, "truth": ...}` (certified by a Farkas / branch-and-bound split proof).
- When consistent, `status` is `"sat"` and `["get", "res", ["quote", "model"]]` returns an exact rational/integer witness vector!
- To certify a derived Datalog conclusion (e.g. `corroborated`), use `{"kind": ["quote", "wfs"], "rel": ["quote", "corroborated"], "args": ["list", ["quote", {"headcount": "acme"}], 1150]}` followed by `["verify", certId]`.

## Active hypothesis disambiguation (`disambiguate`)

When multiple hypotheses remain consistent with recorded observations, ask the kernel for the distinguishing probe:

```json
[
  "disambiguate",
  {
    "hypotheses": {
      "h-cache": {"fresh_proc": ["quote", "5"], "same_proc": ["quote", "3"]},
      "h-mutate": {"fresh_proc": ["quote", "5"], "same_proc": ["quote", "5"]}
    },
    "observations": ["list", {"probe": ["quote", "fresh_proc"], "outcome": ["quote", "5"]}],
    "probes": ["quote", ["fresh_proc", "same_proc"]]
  }
]
```
