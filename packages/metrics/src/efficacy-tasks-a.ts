/**
 * Efficacy benchmark KB_TASKS shard A extracted from metrics/efficacy.
 */

import type { KbTask } from "./efficacy.ts";

export const KB_TASKS_PART_A: readonly KbTask[] = [
  {
    id: "kb-timezone-timeline",
    category: "chronology",
    description:
      "Normalize timestamps across UTC/Eastern/Tokyo zones, reject invalid dates, compute elapsed minutes, and format UTC ISO timestamps",
    nativeProgram: [
      "begin",
      ["relation", "raw_event", ["event", "stamp"]],
      ["relation", "happened", ["event", "ms", "utc"]],
      ["relation", "elapsed", ["from", "to", "minutes"]],
      [
        "fact",
        ["raw_event", "detected", "2026-03-03T14:05:00Z"],
        ["raw_event", "mitigated", "2026-03-03T11:40:00-05:00"],
        ["raw_event", "mitigated", "2026-03-04T01:40:00+09:00"],
        ["raw_event", "bogus", "2026-02-29T12:00:00Z"],
      ],
      [
        "rule",
        ["happened", "?e", "?ms", ["time/format", "?ms", "minute"]],
        ["raw_event", "?e", "?s"],
        ["=", "?ms", ["time/parse", "?s"]],
        ["value/integer?", "?ms"],
      ],
      [
        "rule",
        ["elapsed", "?a", "?b", ["time/diff", "?tb", "?ta", "minutes"]],
        ["happened", "?a", "?ta", "?_"],
        ["happened", "?b", "?tb", "?_"],
        ["number/lessThan", "?ta", "?tb"],
      ],
      {
        timeline: [
          "query",
          ["happened", "?event", "?ms", "?utc"],
          { order: "ms" },
        ],
        elapsed: ["query", ["elapsed", "?from", "?to", "?minutes"]],
      },
    ],
    workaroundProgram: [
      "begin",
      [
        "define",
        "utc-minutes",
        [
          "lambda",
          ["year", "month", "day", "hour", "minute", "offset"],
          [
            "number/divide",
            [
              "time/fromParts",
              "year",
              "month",
              "day",
              "hour",
              "minute",
              0,
              "offset",
            ],
            60_000,
          ],
        ],
      ],
      [
        "define",
        "utc-text",
        [
          "lambda",
          ["minutes"],
          [
            "begin",
            [
              "define",
              "parts",
              [
                "string/split",
                [
                  "time/format",
                  ["number/multiply", "minutes", 60_000],
                  ["quote", "minute"],
                ],
                ["quote", "T"],
              ],
            ],
            [
              "string/concat",
              ["array/at", "parts", 0],
              ["quote", " "],
              ["string/slice", ["array/at", "parts", 1], 0, 5],
              ["quote", " UTC"],
            ],
          ],
        ],
      ],
      ["relation", "raw_event", ["event", "parts", "offset"]],
      ["relation", "happened", ["event", "m", "utc"]],
      ["relation", "elapsed", ["from", "to", "minutes"]],
      [
        "fact",
        ["raw_event", "detected", ["quote", [2026, 3, 3, 14, 5]], 0],
        ["raw_event", "mitigated", ["quote", [2026, 3, 3, 11, 40]], -300],
        ["raw_event", "mitigated", ["quote", [2026, 3, 4, 1, 40]], 540],
      ],
      [
        "rule",
        [
          "happened",
          "?e",
          "?m",
          [
            "string/concat",
            [
              "string/replaceAll",
              ["string/slice", ["utc-text", "?m"], 0, 16],
              " ",
              "T",
            ],
            "Z",
          ],
        ],
        [
          "raw_event",
          "?e",
          ["array/make", "?y", "?mo", "?d", "?h", "?mi"],
          "?off",
        ],
        ["=", "?m", ["utc-minutes", "?y", "?mo", "?d", "?h", "?mi", "?off"]],
      ],
      [
        "rule",
        ["elapsed", "?a", "?b", ["number/subtract", "?tb", "?ta"]],
        ["happened", "?a", "?ta", "?_"],
        ["happened", "?b", "?tb", "?_"],
        ["number/lessThan", "?ta", "?tb"],
      ],
      {
        timeline: [
          "query",
          ["happened", "?event", "?ms", "?utc"],
          { order: "ms" },
        ],
        elapsed: ["query", ["elapsed", "?from", "?to", "?minutes"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["array/length", ["object/get", "out", "timeline"]], 2],
        [
          "=",
          [
            "object/get",
            ["array/at", ["object/get", "out", "timeline"], 0],
            "utc",
          ],
          "2026-03-03T14:05Z",
        ],
        [
          "=",
          [
            "object/get",
            ["array/at", ["object/get", "out", "timeline"], 1],
            "utc",
          ],
          "2026-03-03T16:40Z",
        ],
        [
          "=",
          ["object/get", "out", "elapsed"],
          ["quote", [{ from: "detected", to: "mitigated", minutes: 155 }]],
        ],
      ],
    ],
  },
  {
    id: "kb-quote-verification",
    category: "text-extraction",
    description:
      "Verify claim quotes against raw saved source text with smart quotes, en-dashes, ellipses, and line breaks inside Lion rules",
    nativeProgram: [
      "begin",
      ["relation", "source_text", ["id", "body"], { key: "id" }],
      ["relation", "claim", ["id", "source", "quote"], { key: "id" }],
      ["relation", "verified", ["claim"]],
      ["relation", "unverified", ["claim"]],
      [
        "fact",
        [
          "source_text",
          "s1",
          [
            "quote",
            "Acme’s FY25 filing reports “revenue of $409.8M”\n— up 12%… after restatement.",
          ],
        ],
        [
          "claim",
          "c1",
          "s1",
          [
            "quote",
            'Acme\'s FY25 filing reports "revenue of $409.8M" - up 12%...',
          ],
        ],
        ["claim", "c2", "s1", ["quote", "Acme posted $412.6M in revenue"]],
      ],
      [
        "rule",
        ["verified", "?c"],
        ["claim", "?c", "?s", "?q"],
        ["source_text", "?s", "?body"],
        [
          "string/includes",
          ["string/normalize", "?body"],
          ["string/normalize", "?q"],
        ],
      ],
      [
        "rule",
        ["unverified", "?c"],
        ["claim", "?c", "?_", "?_"],
        ["not", ["verified", "?c"]],
      ],
      {
        verified: ["find", "?c", ["verified", "?c"]],
        unverified: ["find", "?c", ["unverified", "?c"]],
      },
    ],
    workaroundProgram: [
      "begin",
      [
        "define",
        "norm",
        [
          "lambda",
          ["t"],
          [
            "string/join",
            [
              "array/filter",
              [
                "string/split",
                [
                  "string/replaceAll",
                  [
                    "string/replaceAll",
                    [
                      "string/replaceAll",
                      [
                        "string/replaceAll",
                        [
                          "string/replaceAll",
                          [
                            "string/replaceAll",
                            ["string/replaceAll", "t", "\n", " "],
                            "’",
                            "'",
                          ],
                          "“",
                          '"',
                        ],
                        "”",
                        '"',
                      ],
                      "—",
                      "-",
                    ],
                    "–",
                    "-",
                  ],
                  "…",
                  "...",
                ],
                " ",
              ],
              ["lambda", ["w"], ["not", ["string/equals?", "w", ""]]],
            ],
            " ",
          ],
        ],
      ],
      ["relation", "source_text", ["id", "body"], { key: "id" }],
      ["relation", "claim", ["id", "source", "quote"], { key: "id" }],
      ["relation", "verified", ["claim"]],
      ["relation", "unverified", ["claim"]],
      [
        "fact",
        [
          "source_text",
          "s1",
          [
            "quote",
            "Acme’s FY25 filing reports “revenue of $409.8M”\n— up 12%… after restatement.",
          ],
        ],
        [
          "claim",
          "c1",
          "s1",
          [
            "quote",
            'Acme\'s FY25 filing reports "revenue of $409.8M" - up 12%...',
          ],
        ],
        ["claim", "c2", "s1", ["quote", "Acme posted $412.6M in revenue"]],
      ],
      [
        "rule",
        ["verified", "?c"],
        ["claim", "?c", "?s", "?q"],
        ["source_text", "?s", "?body"],
        ["string/includes", ["norm", "?body"], ["norm", "?q"]],
      ],
      [
        "rule",
        ["unverified", "?c"],
        ["claim", "?c", "?_", "?_"],
        ["not", ["verified", "?c"]],
      ],
      {
        verified: ["find", "?c", ["verified", "?c"]],
        unverified: ["find", "?c", ["unverified", "?c"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      ["=", "out", ["quote", { verified: ["c1"], unverified: ["c2"] }]],
    ],
  },
  {
    id: "kb-citation-extraction",
    category: "text-extraction",
    description:
      "Extract all bracketed citations and named CVE identifiers from raw claim text inside Datalog rules and join with a catalog",
    nativeProgram: [
      "begin",
      ["relation", "note", ["id", "text"]],
      ["relation", "advisory", ["cve", "severity"]],
      ["relation", "note_cve", ["note", "cve", "severity"]],
      [
        "fact",
        [
          "note",
          "n1",
          ["quote", "Patched CVE-2025-1042 and CVE-2026-0091 in release 2.4."],
        ],
        ["note", "n2", ["quote", "No vulnerabilities reported."]],
        ["advisory", "CVE-2025-1042", "high"],
        ["advisory", "CVE-2026-0091", "critical"],
      ],
      [
        "rule",
        ["note_cve", "?id", "?cve", "?sev"],
        ["note", "?id", "?text"],
        [
          "in",
          { match: "?cve", index: "?_", groups: "?_", named: "?_" },
          ["string/matchAll", "?text", "CVE-\\d{4}-\\d{4}"],
        ],
        ["advisory", "?cve", "?sev"],
      ],
      ["query", ["note_cve", "?note", "?cve", "?severity"], { order: "cve" }],
    ],
    check: [
      "lambda",
      ["out"],
      [
        "=",
        "out",
        [
          "quote",
          [
            { note: "n1", cve: "CVE-2025-1042", severity: "high" },
            { note: "n1", cve: "CVE-2026-0091", severity: "critical" },
          ],
        ],
      ],
    ],
  },
  {
    id: "kb-provenance-lineage",
    category: "provenance",
    description:
      "Extract ground claim/source facts and closed-world absences from why trees inside rules to build a reverse source-impact index",
    nativeProgram: [
      "begin",
      ["relation", "source", ["id", "publisher"]],
      ["relation", "claim", ["id", "source", "topic", "val"]],
      ["relation", "attributed", ["claim", "to"]],
      ["relation", "firsthand", ["topic", "val", "pub"]],
      ["relation", "corroborated", ["topic", "val"]],
      ["relation", "rests_on_source", ["topic", "source"]],
      ["relation", "rests_on_absence", ["topic", "absent"]],
      [
        "fact",
        ["source", "s1", "Acme"],
        ["source", "s2", "Registry"],
        ["source", "s3", "Wire"],
        ["claim", "c1", "s1", "warehouses", 37],
        ["claim", "c2", "s2", "warehouses", 37],
        ["claim", "c3", "s3", "warehouses", 37],
        ["attributed", "c3", "s1"],
      ],
      [
        "rule",
        ["firsthand", "?t", "?v", "?pub"],
        ["claim", "?c", "?s", "?t", "?v"],
        ["not", ["attributed", "?c", "?_"]],
        ["source", "?s", "?pub"],
      ],
      [
        "rule",
        ["corroborated", "?t", "?v"],
        ["firsthand", "?t", "?v", "?p1"],
        ["firsthand", "?t", "?v", "?p2"],
        ["string/lessThan", "?p1", "?p2"],
      ],
      [
        "rule",
        ["rests_on_source", "?t", "?s"],
        ["corroborated", "?t", "?v"],
        [
          "in",
          ["array/make", ["quote", "source"], "?s", "?_"],
          ["proof/facts", ["why", ["corroborated", "?t", "?v"]]],
        ],
      ],
      [
        "rule",
        ["rests_on_absence", "?t", "?a"],
        ["corroborated", "?t", "?v"],
        [
          "in",
          "?a",
          ["proof/assumptions", ["why", ["corroborated", "?t", "?v"]]],
        ],
      ],
      {
        sources: ["find", "?s", ["rests_on_source", "warehouses", "?s"]],
        absences: ["find", "?a", ["rests_on_absence", "warehouses", "?a"]],
      },
    ],
    workaroundProgram: [
      "begin",
      [
        "define",
        "collect-facts",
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
                "array/concat",
                [
                  "array/flat-map",
                  ["object/get", "node", "because", ["quote", []]],
                  "collect-facts",
                ],
                [
                  "array/flat-map",
                  ["object/get", "node", "matches", ["quote", []]],
                  ["lambda", ["m"], ["array/flat-map", "m", "collect-facts"]],
                ],
                [
                  "cond",
                  [
                    ["object/has?", "node", "but"],
                    ["collect-facts", ["object/get", "node", "but"]],
                  ],
                  ["else", ["quote", []]],
                ],
              ],
            ],
          ],
        ],
      ],
      [
        "define",
        "collect-absent",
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
              [
                "and",
                ["object/has?", "node", "absent"],
                [
                  "=",
                  [
                    "array/length",
                    ["object/get", "node", "because", ["quote", []]],
                  ],
                  0,
                ],
              ],
              ["array/make", ["object/get", "node", "absent"]],
            ],
            [
              "else",
              [
                "array/concat",
                [
                  "array/flat-map",
                  ["object/get", "node", "because", ["quote", []]],
                  "collect-absent",
                ],
                [
                  "array/flat-map",
                  ["object/get", "node", "matches", ["quote", []]],
                  ["lambda", ["m"], ["array/flat-map", "m", "collect-absent"]],
                ],
                [
                  "cond",
                  [
                    ["object/has?", "node", "but"],
                    ["collect-absent", ["object/get", "node", "but"]],
                  ],
                  ["else", ["quote", []]],
                ],
              ],
            ],
          ],
        ],
      ],
      ["relation", "source", ["id", "publisher"]],
      ["relation", "claim", ["id", "source", "topic", "val"]],
      ["relation", "attributed", ["claim", "to"]],
      ["relation", "firsthand", ["topic", "val", "pub"]],
      ["relation", "corroborated", ["topic", "val"]],
      ["relation", "rests_on_source", ["topic", "source"]],
      ["relation", "rests_on_absence", ["topic", "absent"]],
      [
        "fact",
        ["source", "s1", "Acme"],
        ["source", "s2", "Registry"],
        ["source", "s3", "Wire"],
        ["claim", "c1", "s1", "warehouses", 37],
        ["claim", "c2", "s2", "warehouses", 37],
        ["claim", "c3", "s3", "warehouses", 37],
        ["attributed", "c3", "s1"],
      ],
      [
        "rule",
        ["firsthand", "?t", "?v", "?pub"],
        ["claim", "?c", "?s", "?t", "?v"],
        ["not", ["attributed", "?c", "?_"]],
        ["source", "?s", "?pub"],
      ],
      [
        "rule",
        ["corroborated", "?t", "?v"],
        ["firsthand", "?t", "?v", "?p1"],
        ["firsthand", "?t", "?v", "?p2"],
        ["string/lessThan", "?p1", "?p2"],
      ],
      [
        "rule",
        ["rests_on_source", "?t", "?s"],
        ["corroborated", "?t", "?v"],
        [
          "in",
          ["array/make", ["quote", "source"], "?s", "?_"],
          [
            "aggregate/unique",
            ["collect-facts", ["why", ["corroborated", "?t", "?v"]]],
          ],
        ],
      ],
      [
        "rule",
        ["rests_on_absence", "?t", "?a"],
        ["corroborated", "?t", "?v"],
        [
          "in",
          "?a",
          [
            "aggregate/unique",
            ["collect-absent", ["why", ["corroborated", "?t", "?v"]]],
          ],
        ],
      ],
      {
        sources: ["find", "?s", ["rests_on_source", "warehouses", "?s"]],
        absences: ["find", "?a", ["rests_on_absence", "warehouses", "?a"]],
      },
    ],
    check: [
      "lambda",
      ["out"],
      [
        "and",
        ["=", ["object/get", "out", "sources"], ["quote", ["s1", "s2"]]],
        ["=", ["array/length", ["object/get", "out", "absences"]], 2],
      ],
    ],
  },
  {
    id: "kb-ontology-lca",
    category: "ontology",
    description:
      "Compute all Lowest Common Ancestors and shortest taxonomic distances in a diamond multiple-inheritance ontology DAG",
    nativeProgram: [
      "begin",
      ["relation", "isa", ["child", "parent"]],
      [
        "fact",
        ["isa", "seaplane", "aircraft"],
        ["isa", "seaplane", "watercraft"],
        ["isa", "amphibious_drone", "aircraft"],
        ["isa", "amphibious_drone", "watercraft"],
        ["isa", "aircraft", "vehicle"],
        ["isa", "watercraft", "vehicle"],
      ],
      [
        "query",
        [
          "graph/lca",
          "isa",
          "seaplane",
          "amphibious_drone",
          "?lca",
          "?d1",
          "?d2",
        ],
        { order: "lca" },
      ],
    ],
    workaroundProgram: [
      "begin",
      ["relation", "isa", ["child", "parent"]],
      ["relation", "node", ["x"]],
      ["relation", "anc", ["x", "y"]],
      ["relation", "dist", ["x", "y", "d"]],
      ["relation", "common", ["x"]],
      ["relation", "lca_out", ["x", "d1", "d2"]],
      [
        "fact",
        ["isa", "seaplane", "aircraft"],
        ["isa", "seaplane", "watercraft"],
        ["isa", "amphibious_drone", "aircraft"],
        ["isa", "amphibious_drone", "watercraft"],
        ["isa", "aircraft", "vehicle"],
        ["isa", "watercraft", "vehicle"],
      ],
      ["rule", ["node", "?x"], ["isa", "?x", "?_"]],
      ["rule", ["node", "?y"], ["isa", "?_", "?y"]],
      ["rule", ["anc", "?x", "?y"], ["isa", "?x", "?y"]],
      ["rule", ["anc", "?x", "?z"], ["anc", "?x", "?y"], ["isa", "?y", "?z"]],
      ["rule", ["dist", "?x", "?x", ["aggregate/min", 0]], ["node", "?x"]],
      [
        "rule",
        ["dist", "?x", "?z", ["aggregate/min", ["number/add", "?d", 1]]],
        ["dist", "?x", "?y", "?d"],
        ["isa", "?y", "?z"],
      ],
      [
        "rule",
        ["common", "?x"],
        ["dist", "seaplane", "?x", "?_"],
        ["dist", "amphibious_drone", "?x", "?_"],
      ],
      [
        "rule",
        ["lca_out", "?x", "?d1", "?d2"],
        ["common", "?x"],
        ["not", ["and", ["common", "?y"], ["anc", "?y", "?x"]]],
        ["dist", "seaplane", "?x", "?d1"],
        ["dist", "amphibious_drone", "?x", "?d2"],
      ],
      ["query", ["lca_out", "?lca", "?d1", "?d2"], { order: "lca" }],
    ],
    check: [
      "lambda",
      ["out"],
      [
        "=",
        "out",
        [
          "quote",
          [
            { lca: "aircraft", d1: 1, d2: 1 },
            { lca: "watercraft", d1: 1, d2: 1 },
          ],
        ],
      ],
    ],
  },
  {
    id: "kb-ownership-all-paths",
    category: "graph-investigation",
    description:
      "Enumerate every cycle-free weighted ownership/attribution chain between two entities up to 4 hops despite cycles in the graph",
    nativeProgram: [
      "begin",
      ["relation", "owns", ["from", "to", "hops"]],
      [
        "fact",
        ["owns", "holding", "shell_a", 1],
        ["owns", "shell_a", "target", 2],
        ["owns", "holding", "shell_b", 2],
        ["owns", "shell_b", "shell_c", 1],
        ["owns", "shell_c", "target", 1],
        ["owns", "shell_c", "holding", 1],
      ],
      [
        "query",
        ["graph/simplePaths", "owns", "holding", "target", 4, "?cost", "?path"],
        { order: ["cost", "path"] },
      ],
    ],
    check: [
      "lambda",
      ["out"],
      [
        "=",
        "out",
        [
          "quote",
          [
            { cost: 3, path: ["holding", "shell_a", "target"] },
            { cost: 4, path: ["holding", "shell_b", "shell_c", "target"] },
          ],
        ],
      ],
    ],
  },
];
