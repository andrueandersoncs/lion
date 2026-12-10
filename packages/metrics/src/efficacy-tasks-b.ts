/**
 * Efficacy benchmark KB_TASKS shard B extracted from metrics/efficacy.
 */

import type { KbTask } from "./efficacy.ts";

export const KB_TASKS_PART_B: readonly KbTask[] = [
  {
    id: "kb-bottleneck-dominators",
    category: "graph-investigation",
    description:
      "Compute immediate dominator tree from a root source/service and compose with graph/lca to find the shared bottleneck of two targets",
    nativeProgram: [
      "begin",
      ["relation", "feeds", ["from", "to"]],
      ["relation", "idom", ["node", "dominator"]],
      [
        "fact",
        ["feeds", "filing", "pr"],
        ["feeds", "pr", "wire_a"],
        ["feeds", "pr", "wire_b"],
        ["feeds", "wire_a", "blog_1"],
        ["feeds", "wire_b", "blog_1"],
        ["feeds", "wire_b", "blog_2"],
      ],
      [
        "rule",
        ["idom", "?n", "?d"],
        ["graph/dominators", "feeds", "filing", "?n", "?d"],
      ],
      {
        doms: ["query", ["idom", "?node", "?dominator"], { order: "node" }],
        shared: [
          "find",
          "?lca",
          ["graph/lca", "idom", "blog_1", "blog_2", "?lca", "?_", "?_"],
        ],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "shared"], ["quote", ["pr"]]],
        [
          "=",
          ["object/get", "out", "doms"],
          [
            "quote",
            [
              { node: "blog_1", dominator: "pr" },
              { node: "blog_2", dominator: "wire_b" },
              { node: "pr", dominator: "filing" },
              { node: "wire_a", dominator: "pr" },
              { node: "wire_b", dominator: "pr" },
            ],
          ],
        ],
      ],
    ],
  },
  {
    id: "kb-epistemic-reconciliation",
    category: "epistemics",
    description:
      "Reconcile multi-publisher claims with mixed-timezone ISO timestamps where lexicographic order disagrees with chronological order",
    nativeProgram: [
      "begin",
      ["relation", "source", ["id", "pub", "published"]],
      ["relation", "claim", ["id", "src", "q", "val"]],
      ["relation", "credits", ["claim", "to"]],
      ["relation", "said", ["q", "val", "pub", "ts"]],
      ["relation", "latest", ["q", "pub", "ts"]],
      ["relation", "current", ["q", "val", "pub"]],
      ["relation", "corroborated", ["q", "val"]],
      [
        "fact",
        ["source", "pr", "Acme", "2025-03-15T15:00:00Z"],
        ["source", "10k", "Acme", "2025-03-15T11:00:00-05:00"],
        ["source", "reg", "State", "2025-03-15T17:00:00Z"],
        ["source", "wire", "News", "2025-03-15T15:30:00Z"],
        ["claim", "c1", "pr", "rev", 120],
        ["claim", "c2", "10k", "rev", 118.6],
        ["claim", "c3", "reg", "rev", 118.6],
        ["claim", "c4", "wire", "rev", 120],
        ["credits", "c4", "pr"],
      ],
      [
        "rule",
        ["said", "?q", "?v", "?pub", ["time/parse", "?d"]],
        ["claim", "?c", "?s", "?q", "?v"],
        ["not", ["credits", "?c", "?_"]],
        ["source", "?s", "?pub", "?d"],
      ],
      [
        "rule",
        ["latest", "?q", "?pub", ["aggregate/max", "?ts"]],
        ["said", "?q", "?_", "?pub", "?ts"],
      ],
      [
        "rule",
        ["current", "?q", "?v", "?pub"],
        ["latest", "?q", "?pub", "?ts"],
        ["said", "?q", "?v", "?pub", "?ts"],
      ],
      [
        "rule",
        ["corroborated", "?q", "?v"],
        ["current", "?q", "?v", "?p1"],
        ["current", "?q", "?v", "?p2"],
        ["string/lessThan", "?p1", "?p2"],
      ],
      ["query", ["corroborated", "?q", "?v"]],
    ],
    check: [
      "lambda",
      ["out"],
      ["=", "out", ["quote", [{ q: "rev", v: 118.6 }]]],
    ],
  },
  {
    id: "kb-counterfactual-revision",
    category: "belief-revision",
    description:
      "Simulate retracting a source via assuming and inspect how derived conclusions and their ground support facts change",
    nativeProgram: [
      "begin",
      ["relation", "edge", ["from", "to"]],
      ["relation", "reach", ["from", "to"]],
      ["fact", ["edge", "a", "b"], ["edge", "b", "c"], ["edge", "a", "c"]],
      ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
      [
        "rule",
        ["reach", "?x", "?z"],
        ["reach", "?x", "?y"],
        ["edge", "?y", "?z"],
      ],
      {
        before: ["proof/facts", ["why", ["reach", "a", "c"]]],
        after: [
          "assuming",
          ["retract", ["edge", "a", "c"]],
          ["proof/facts", ["why", ["reach", "a", "c"]]],
        ],
      },
    ],
    workaroundProgram: [
      "begin",
      [
        "define",
        "leaves",
        [
          "lambda",
          ["node"],
          [
            "cond",
            [
              ["not", ["value/object?", "node"]],
              ["quote", []],
            ],
            [
              ["=", ["object/get", "node", "given", false], true],
              ["array/make", ["object/get", "node", "fact"]],
            ],
            [
              "else",
              [
                "array/flat-map",
                ["object/get", "node", "because", ["quote", []]],
                "leaves",
              ],
            ],
          ],
        ],
      ],
      ["relation", "edge", ["from", "to"]],
      ["relation", "reach", ["from", "to"]],
      ["fact", ["edge", "a", "b"], ["edge", "b", "c"], ["edge", "a", "c"]],
      ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
      [
        "rule",
        ["reach", "?x", "?z"],
        ["reach", "?x", "?y"],
        ["edge", "?y", "?z"],
      ],
      {
        before: ["aggregate/unique", ["leaves", ["why", ["reach", "a", "c"]]]],
        after: [
          "assuming",
          ["retract", ["edge", "a", "c"]],
          ["aggregate/unique", ["leaves", ["why", ["reach", "a", "c"]]]],
        ],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "before"], ["quote", [["edge", "a", "c"]]]],
        [
          "=",
          ["object/get", "out", "after"],
          [
            "quote",
            [
              ["edge", "a", "b"],
              ["edge", "b", "c"],
            ],
          ],
        ],
      ],
    ],
  },
  {
    id: "kb-ontology-synthesis",
    category: "synthesis",
    description:
      "Audit DAG hierarchy via transitive reduction, compute exact median/argMax across estimates, and check dimensional quantities",
    nativeProgram: [
      "begin",
      ["relation", "sub", ["child", "parent"]],
      ["relation", "estimate", ["source", "usd_m"]],
      ["relation", "summary", ["med", "top"]],
      [
        "fact",
        ["sub", "cat", "mammal"],
        ["sub", "mammal", "animal"],
        ["sub", "cat", "animal"],
        ["estimate", "a", 100],
        ["estimate", "b", 120],
        ["estimate", "c", 115],
        ["estimate", "d", 110],
      ],
      [
        "rule",
        [
          "summary",
          ["aggregate/median", "?v"],
          ["aggregate/argMax", ["array/make", "?v", "?s"]],
        ],
        ["estimate", "?s", "?v"],
      ],
      {
        minimal: [
          "find",
          ["array/make", "?u", "?v"],
          ["graph/transitiveReduction", "sub", "?u", "?v"],
        ],
        summary: ["query", ["summary", "?med", "?top"]],
        perShare: [
          "quantity/in",
          [
            "quantity/divide",
            { value: 450, unit: { usd: 1 } },
            { value: 15, unit: { share: 1 } },
          ],
          { usd: 1, share: -1 },
        ],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        [
          "=",
          ["object/get", "out", "minimal"],
          [
            "quote",
            [
              ["cat", "mammal"],
              ["mammal", "animal"],
            ],
          ],
        ],
        [
          "=",
          ["object/get", "out", "summary"],
          ["quote", [{ med: 112.5, top: "b" }]],
        ],
        ["=", ["object/get", "out", "perShare"], 30],
      ],
    ],
  },
  {
    id: "kb-proof-counterexample",
    category: "verification",
    description:
      "Prove a margin floor holds across rounded revenue/cost intervals with a kernel-valid certificate, and synthesize a concrete counterexample for a tighter floor",
    nativeProgram: [
      "begin",
      [
        "define",
        "holds25",
        [
          "proof/prove",
          [
            "not",
            [
              "exists",
              ["?rev", "?cost"],
              [
                "and",
                ["schema/fits?", "?rev", "value/number?"],
                ["schema/fits?", "?cost", "value/number?"],
                ["number/greaterThanOrEqualTo", "?rev", 405],
                ["number/lessThanOrEqualTo", "?rev", 415],
                ["number/greaterThanOrEqualTo", "?cost", 300],
                ["number/lessThanOrEqualTo", "?cost", 303],
                [
                  "number/lessThan",
                  [
                    "number/divide",
                    ["number/subtract", "?rev", "?cost"],
                    "?rev",
                  ],
                  0.25,
                ],
              ],
            ],
          ],
        ],
      ],
      [
        "define",
        "holds26",
        [
          "proof/prove",
          [
            "not",
            [
              "exists",
              ["?rev", "?cost"],
              [
                "and",
                ["schema/fits?", "?rev", "value/number?"],
                ["schema/fits?", "?cost", "value/number?"],
                ["number/greaterThanOrEqualTo", "?rev", 405],
                ["number/lessThanOrEqualTo", "?rev", 415],
                ["number/greaterThanOrEqualTo", "?cost", 300],
                ["number/lessThanOrEqualTo", "?cost", 303],
                [
                  "number/lessThan",
                  [
                    "number/divide",
                    ["number/subtract", "?rev", "?cost"],
                    "?rev",
                  ],
                  0.26,
                ],
              ],
            ],
          ],
        ],
      ],
      {
        proved25: ["object/get", "holds25", "proved"],
        valid25: ["proof/valid?", "holds25"],
        proved26: ["object/get", "holds26", "proved"],
        hasCounterexample: ["object/has?", "holds26", "counterexample"],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "proved25"], true],
        ["=", ["object/get", "out", "valid25"], true],
        ["=", ["object/get", "out", "proved26"], false],
        ["=", ["object/get", "out", "hasCounterexample"], true],
      ],
    ],
  },
  {
    id: "kb-ratio-interval-bounds",
    category: "verification",
    description:
      "Compute exact tight [min, max] gross margin bounds and endpoint witnesses over rounded revenue/cost intervals with kernel-checked bound certificates",
    nativeProgram: [
      "begin",
      [
        "define",
        "b",
        [
          "proof/bounds",
          ["number/divide", ["number/subtract", "?rev", "?cost"], "?rev"],
          [
            "and",
            ["schema/fits?", "?rev", "value/number?"],
            ["schema/fits?", "?cost", "value/number?"],
            ["number/greaterThanOrEqualTo", "?rev", 405],
            ["number/lessThanOrEqualTo", "?rev", 415],
            ["number/greaterThanOrEqualTo", "?cost", 300],
            ["number/lessThanOrEqualTo", "?cost", 303],
          ],
        ],
      ],
      {
        minExact: [
          "=",
          ["object/get", "b", "min"],
          ["number/divide", 102, 405],
        ],
        maxExact: [
          "=",
          ["object/get", "b", "max"],
          ["number/divide", 115, 415],
        ],
        minCert: ["proof/valid?", ["object/get", "b", "minProof"]],
        maxCert: ["proof/valid?", ["object/get", "b", "maxProof"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "minExact"], true],
        ["=", ["object/get", "out", "maxExact"], true],
        ["=", ["object/get", "out", "minCert"], true],
        ["=", ["object/get", "out", "maxCert"], true],
      ],
    ],
  },
  {
    id: "kb-frame-rule-soundness",
    category: "verification",
    description:
      "Prove universally via proof/rules that a research frame with column-level Says invariant, record destructuring, and count/sum/mean rules preserves output schemas",
    nativeProgram: [
      "begin",
      [
        "schema",
        "Pos",
        [
          "schema/allOf",
          "value/number?",
          ["lambda", ["n"], ["number/greaterThan", "n", 0]],
        ],
      ],
      [
        "schema",
        "Says",
        ["schema/anyOf", { revenue: "value/string?", usd_m: "Pos" }],
      ],
      ["relation", "claim", ["id", "source", "quote", "says"]],
      [
        "invariant",
        [
          "and",
          ["claim", "?id", "?_", "?_", "?says"],
          ["not", ["Says", "?says"]],
        ],
        { assert: "none" },
      ],
      ["relation", "ans", ["co", "v"]],
      [
        "rule",
        ["ans", "?co", "?v"],
        ["claim", "?_", "?_", "?_", { revenue: "?co", usd_m: "?v" }],
      ],
      ["relation", "tot", ["co", "s"]],
      ["rule", ["tot", "?co", ["aggregate/sum", "?v"]], ["ans", "?co", "?v"]],
      ["schema", "AnsRow", { co: "value/string?", v: "Pos" }],
      ["schema", "TotRow", { co: "value/string?", s: "Pos" }],
      ["define", "p", ["proof/rules", { ans: "AnsRow", tot: "TotRow" }]],
      { proved: ["object/get", "p", "proved"], valid: ["proof/valid?", "p"] },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "proved"], true],
        ["=", ["object/get", "out", "valid"], true],
      ],
    ],
  },
  {
    id: "kb-temporal-window-proof",
    category: "chronology",
    description:
      "Bound incident outage duration and prove minimum SLA breach across uncertain UTC detection windows using symbolic time/add and time/diff",
    nativeProgram: [
      "begin",
      ["define", "t0", ["time/parse", "2026-03-03T14:00:00Z"]],
      ["define", "tMit", ["time/parse", "2026-03-03T16:40:00Z"]],
      [
        "define",
        "b",
        [
          "proof/bounds",
          ["time/diff", "tMit", "?det", "minutes"],
          [
            "and",
            ["schema/fits?", "?det", "value/integer?"],
            ["number/greaterThanOrEqualTo", "?det", "t0"],
            [
              "number/lessThanOrEqualTo",
              "?det",
              ["time/add", "t0", 10, "minutes"],
            ],
          ],
        ],
      ],
      {
        min: ["object/get", "b", "min"],
        max: ["object/get", "b", "max"],
        cert: ["proof/valid?", ["object/get", "b", "minProof"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "min"], 150],
        ["=", ["object/get", "out", "max"], 160],
        ["=", ["object/get", "out", "cert"], true],
      ],
    ],
  },
  {
    id: "kb-obligation-counterfactual",
    category: "epistemics",
    description:
      "Prove an empirical corroborated finding with ground facts and closed-world assumptions, then prove its fragility under counterfactual retraction via assuming",
    nativeProgram: [
      "begin",
      ["relation", "backs", ["pub", "q", "v"]],
      ["relation", "corroborated", ["q", "v"]],
      ["fact", ["backs", "acme", "wh", 37], ["backs", "registry", "wh", 37]],
      [
        "rule",
        ["corroborated", "?q", "?v"],
        ["backs", "?p1", "?q", "?v"],
        ["backs", "?p2", "?q", "?v"],
        ["not", ["=", "?p1", "?p2"]],
      ],
      ["define", "now", ["proof/prove", ["corroborated", "wh", 37]]],
      [
        "define",
        "withoutReg",
        [
          "assuming",
          ["retract", ["backs", "registry", "wh", 37]],
          ["proof/prove", ["corroborated", "wh", 37]],
        ],
      ],
      {
        provedNow: ["object/get", "now", "proved"],
        validNow: ["proof/valid?", "now"],
        factCount: ["array/length", ["object/get", "now", "facts"]],
        provedWithoutReg: ["object/get", "withoutReg", "proved"],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "provedNow"], true],
        ["=", ["object/get", "out", "validNow"], true],
        ["=", ["object/get", "out", "factCount"], 2],
        ["=", ["object/get", "out", "provedWithoutReg"], false],
      ],
    ],
  },
  {
    id: "kb-bulk-counterfactual-where",
    category: "belief-revision",
    description:
      "Test whether a majority-control conclusion survives retracting ALL tertiary-source claims via a live reactive retract-where counterfactual rule",
    nativeProgram: [
      "begin",
      ["relation", "source", ["id", "kind"], { key: "id" }],
      [
        "relation",
        "stake",
        ["id", "src", "owner", "target", "pct"],
        { key: "id" },
      ],
      ["relation", "direct_sum", ["owner", "target", "pct"]],
      [
        "fact",
        ["source", "filing", "primary"],
        ["source", "blog1", "tertiary"],
        ["source", "blog2", "tertiary"],
        ["stake", "k1", "filing", "helios", "vespera", 34],
        ["stake", "k2", "blog1", "helios", "vespera", 12],
        ["stake", "k3", "blog2", "helios", "vespera", 9],
      ],
      [
        "rule",
        ["direct_sum", "?o", "?t", ["aggregate/sum", "?p"]],
        ["stake", "?_", "?_", "?o", "?t", "?p"],
      ],
      {
        withAll: ["find", "?p", ["direct_sum", "helios", "vespera", "?p"]],
        withoutTertiary: [
          "assuming",
          [
            "retract",
            ["stake", "?id", "?s", "?_", "?_", "?_"],
            { where: ["source", "?s", "tertiary"] },
          ],
          ["find", "?p", ["direct_sum", "helios", "vespera", "?p"]],
        ],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "withAll"], ["quote", [55]]],
        ["=", ["object/get", "out", "withoutTertiary"], ["quote", [34]]],
      ],
    ],
  },
  {
    id: "kb-integer-ratio-claim-bound",
    category: "verification",
    description:
      "Compute exact integer-ratio bounds via Dinkelbach and certify threshold compliance directly with 2-arg claim-bound proof/valid?",
    nativeProgram: [
      "begin",
      [
        "define",
        "b",
        [
          "proof/bounds",
          ["number/divide", "?pass", ["number/add", "?pass", "?fail"]],
          [
            "and",
            ["schema/fits?", "?pass", "value/integer?"],
            ["schema/fits?", "?fail", "value/integer?"],
            ["number/greaterThanOrEqualTo", "?pass", 17],
            ["number/lessThanOrEqualTo", "?pass", 20],
            ["number/greaterThanOrEqualTo", "?fail", 2],
            ["number/lessThanOrEqualTo", "?fail", 5],
            ["number/lessThanOrEqualTo", ["number/add", "?pass", "?fail"], 22],
          ],
        ],
      ],
      {
        minPct: [
          "number/round",
          ["number/multiply", 100, ["object/get", "b", "min"]],
          2,
        ],
        maxPct: [
          "number/round",
          ["number/multiply", 100, ["object/get", "b", "max"]],
          2,
        ],
        clears77: ["proof/valid?", "b", { atLeast: 0.77 }],
        clears80: ["proof/valid?", "b", { atLeast: 0.8 }],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "minPct"], 77.27],
        ["=", ["object/get", "out", "maxPct"], 90.91],
        ["=", ["object/get", "out", "clears77"], true],
        ["=", ["object/get", "out", "clears80"], false],
      ],
    ],
  },
  {
    id: "kb-coupled-bilinear-bounds",
    category: "verification",
    description:
      "Bound exact product of coupled uncertain quantities hitting an interior edge stationary point via 2D FM polygon projection",
    nativeProgram: [
      "begin",
      [
        "define",
        "b",
        [
          "proof/bounds",
          ["number/multiply", "?a", "?b"],
          [
            "and",
            ["schema/fits?", "?a", "value/number?"],
            ["schema/fits?", "?b", "value/number?"],
            ["number/greaterThanOrEqualTo", "?a", 2],
            ["number/lessThanOrEqualTo", "?a", 9],
            ["number/greaterThanOrEqualTo", "?b", 2],
            ["number/lessThanOrEqualTo", "?b", 9],
            ["number/lessThanOrEqualTo", ["number/add", "?a", "?b"], 12],
          ],
        ],
      ],
      { min: ["object/get", "b", "min"], max: ["object/get", "b", "max"] },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "min"], 4],
        ["=", ["object/get", "out", "max"], 36],
      ],
    ],
  },
  {
    id: "kb-multihop-weighted-influence",
    category: "graph-investigation",
    description:
      "Compute exact multi-hop effective voting ownership across direct and 3-hop indirect chains with graph/influence",
    nativeProgram: [
      "begin",
      ["relation", "owns", ["owner", "target", "share"]],
      [
        "fact",
        ["owns", "helios", "vespera", 0.18],
        ["owns", "helios", "apex", 0.6],
        ["owns", "apex", "midco", 0.5],
        ["owns", "midco", "vespera", 0.8],
        ["owns", "apex", "vespera", 0.2],
      ],
      ["query", ["graph/influence", "owns", "helios", "vespera", "?stake"]],
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["array/length", "out"], 1],
        ["=", ["object/get", ["array/at", "out", 0], "stake"], 0.54],
      ],
    ],
  },
  {
    id: "kb-all-derivations-sensitivity",
    category: "epistemics",
    description:
      "Distinguish single-point-of-failure facts from redundant multi-derivation facts and compute minimal retraction cut-sets with proof/sensitivity",
    nativeProgram: [
      "begin",
      ["relation", "backs", ["pub", "q", "v"]],
      ["relation", "corroborated", ["q", "v"]],
      [
        "fact",
        ["backs", "sec", "rev", 410],
        ["backs", "auditor", "rev", 410],
        ["backs", "registry", "rev", 410],
      ],
      [
        "rule",
        ["corroborated", "?q", "?v"],
        ["backs", "?p1", "?q", "?v"],
        ["backs", "?p2", "?q", "?v"],
        ["not", ["=", "?p1", "?p2"]],
      ],
      ["define", "s3", ["proof/sensitivity", ["corroborated", "rev", 410]]],
      [
        "define",
        "s2",
        [
          "assuming",
          ["retract", ["backs", "registry", "rev", 410]],
          ["proof/sensitivity", ["corroborated", "rev", 410]],
        ],
      ],
      {
        threeResilient: ["object/get", "s3", "resilient"],
        threeCutSize: ["object/get", "s3", "minCutSize"],
        twoResilient: ["object/get", "s2", "resilient"],
        twoCriticalCount: ["array/length", ["object/get", "s2", "critical"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "threeResilient"], true],
        ["=", ["object/get", "out", "threeCutSize"], 2],
        ["=", ["object/get", "out", "twoResilient"], false],
        ["=", ["object/get", "out", "twoCriticalCount"], 2],
      ],
    ],
  },
];
