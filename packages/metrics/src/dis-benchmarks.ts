/**
 * Permanent query-planner, existential semi-join, streaming aggregate, and static EXPLAIN regression benchmarks appended to `BENCHMARKS`.
 */

import type { Benchmark } from "./benchmarks.ts";

const range = (n: number): readonly number[] =>
  Array.from({ length: n }, (_, i) => i);

const NAMES = ["Ivan", "Petr", "Sergei", "Anna", "Maria", "Elena", "Olga"];
const LASTS = ["Ivanov", "Petrov", "Sidorov", "Smirnov", "Kuznetsov", "Popov"];

const PEOPLE_N = 2000;

const PEOPLE_SETUP: readonly unknown[] = [
  ["relation", "p_name", ["e", "name"], { key: ["e"] }],
  ["relation", "p_last", ["e", "last"], { key: ["e"] }],
  ["relation", "p_sex", ["e", "sex"], { key: ["e"] }],
  ["relation", "p_age", ["e", "age"], { key: ["e"] }],
  ["relation", "p_salary", ["e", "salary"], { key: ["e"] }],
  [
    "fact",
    ...range(PEOPLE_N).flatMap((i) => [
      ["p_name", i + 1, NAMES[i % NAMES.length]],
      ["p_last", i + 1, LASTS[i % LASTS.length]],
      ["p_sex", i + 1, i % 2 === 0 ? "male" : "female"],
      ["p_age", i + 1, 20 + (i % 60)],
      ["p_salary", i + 1, 30_000 + (i % 100) * 1000],
    ]),
  ],
];

export const DIS_BENCHMARKS: readonly Benchmark[] = [
  {
    name: "rules: 300 rules added one form at a time, then a query",
    program: [
      "begin",
      ...range(301).map((index) => ["relation", `r${index}`, ["x"]]),
      ["fact", ...range(50).map((index) => ["r0", index])],
      ...range(300).map((index) => [
        "rule",
        [`r${index + 1}`, "?x"],
        [`r${index}`, "?x"],
        ["number/greaterThan", "?x", -1],
      ]),
      ["aggregate/count", ["find", "?x", ["r300", "?x"]]],
    ],
  },
  {
    name: "join: DP reorders reversed selective clause before full scan (2,000 rows)",
    program: [
      "begin",
      ...PEOPLE_SETUP,
      [
        "array/length",
        ["query", ["and", ["p_age", "?e", "?a"], ["p_name", "?e", "Ivan"]]],
      ],
    ],
  },
  {
    name: "join: 5-clause entity join across 2,000 entities",
    program: [
      "begin",
      ...PEOPLE_SETUP,
      [
        "array/length",
        [
          "query",
          [
            "and",
            ["p_name", "?e", "?n"],
            ["p_last", "?e", "?l"],
            ["p_age", "?e", "?a"],
            ["p_salary", "?e", "?s"],
            ["p_sex", "?e", "male"],
          ],
        ],
      ],
    ],
  },
  {
    name: "join: existential semi-join value join (2,000 entities)",
    program: [
      "begin",
      ...PEOPLE_SETUP,
      [
        "array/length",
        [
          "query",
          [
            "exists",
            ["?e"],
            [
              "and",
              ["p_name", "?e", "Ivan"],
              ["p_age", "?e", "?a"],
              ["p_age", "?e1", "?a"],
              ["p_last", "?e1", "?l"],
            ],
          ],
        ],
      ],
    ],
  },
  {
    name: "aggregates: grouped exact mean+count & filtered min/max (2,000 rows)",
    program: [
      "begin",
      ...PEOPLE_SETUP,
      ["relation", "sal_by_sex", ["sex", "avg_s", "cnt"]],
      [
        "rule",
        [
          "sal_by_sex",
          "?sex",
          ["aggregate/mean", "?s"],
          ["aggregate/count", "?e"],
        ],
        ["p_sex", "?e", "?sex"],
        ["p_salary", "?e", "?s"],
      ],
      ["relation", "hi_sal", ["sex", "avg_s", "min_s", "max_s"]],
      [
        "rule",
        [
          "hi_sal",
          "?sex",
          ["aggregate/mean", "?s"],
          ["aggregate/min", "?s"],
          ["aggregate/max", "?s"],
        ],
        ["p_sex", "?e", "?sex"],
        ["p_salary", "?e", "?s"],
        ["number/greaterThan", "?s", 50_000],
      ],
      [
        "number/add",
        ["array/length", ["query", ["sal_by_sex", "?sex", "?avg", "?cnt"]]],
        ["array/length", ["query", ["hi_sal", "?sex", "?avg", "?lo", "?hi"]]],
      ],
    ],
  },
  {
    name: "explain: static DP query plan without execution (2,000 rows)",
    program: [
      "begin",
      ...PEOPLE_SETUP,
      [
        "object/get",
        [
          "query",
          [
            "and",
            ["p_age", "?e", "?a"],
            ["p_salary", "?e", "?s"],
            ["p_name", "?e", "Ivan"],
          ],
          { explain: true },
        ],
        "totalEstimatedCost",
      ],
    ],
  },
];
