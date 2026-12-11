/**
 * Permanent scaling workloads for DP join reordering, existential semi-join projection pushdown, grouped exact aggregates, and bitemporal `db/valid-at` lookups.
 */

import type { Workload } from "./workloads.ts";

const range = (n: number): readonly number[] =>
  Array.from({ length: n }, (_, i) => i);

const size = (expr: unknown) => ["array/length", expr];

const NAMES = ["Ivan", "Petr", "Sergei", "Anna", "Maria", "Elena", "Olga"];
const LASTS = ["Ivanov", "Petrov", "Sidorov", "Smirnov", "Kuznetsov", "Popov"];

export const buildPeopleSetup = (n: number): readonly unknown[] => [
  ["relation", "p_name", ["e", "name"], { key: ["e"] }],
  ["relation", "p_last", ["e", "last"], { key: ["e"] }],
  ["relation", "p_sex", ["e", "sex"], { key: ["e"] }],
  ["relation", "p_age", ["e", "age"], { key: ["e"] }],
  ["relation", "p_salary", ["e", "salary"], { key: ["e"] }],
  [
    "fact",
    ...range(n).flatMap((i) => [
      ["p_name", i + 1, NAMES[i % NAMES.length]],
      ["p_last", i + 1, LASTS[i % LASTS.length]],
      ["p_sex", i + 1, i % 2 === 0 ? "male" : "female"],
      ["p_age", i + 1, 20 + (i % 60)],
      ["p_salary", i + 1, 30_000 + (i % 100) * 1000],
    ]),
  ],
];

const peopleFacts = buildPeopleSetup;

const countIvans = (n: number): number => Math.ceil(n / NAMES.length);

const countSharedAgeWithIvan = (n: number): number => {
  const ivanAges = new Set<number>();
  for (let i = 0; i < n; i += NAMES.length) {
    ivanAges.add(20 + (i % 60));
  }
  let matched = 0;
  for (let i = 0; i < n; i += 1) {
    if (ivanAges.has(20 + (i % 60))) {
      matched += 1;
    }
  }
  return matched;
};

export const DIS_WORKLOADS: readonly Workload[] = [
  {
    gives: () => 1,
    name: "join: sparse-closing bow-tie over n rows",
    setup: (n) => {
      const half = Math.max(1, Math.floor(n / 2));
      return [
        "begin",
        ["relation", "r", ["x", "y"]],
        ["relation", "s", ["y", "z"]],
        ["relation", "t", ["x", "z"]],
        [
          "fact",
          ...range(half).map((i) => ["r", i + 1, 0]),
          ...range(half).map((i) => ["s", 0, i + 1]),
          ["t", 1, half],
        ],
        true,
      ];
    },
    timed: () => [
      size([
        "query",
        ["and", ["r", "?x", "?y"], ["s", "?y", "?z"], ["t", "?x", "?z"]],
      ]),
    ],
  },
  {
    gives: countIvans,
    name: "join: DP-reordered reversed selective join over n rows",
    setup: (n) => ["begin", ...peopleFacts(n), true],
    timed: () => [
      size(["query", ["and", ["p_age", "?e", "?a"], ["p_name", "?e", "Ivan"]]]),
    ],
  },
  {
    gives: countSharedAgeWithIvan,
    name: "join: existential semi-join value join over n entities",
    setup: (n) => ["begin", ...peopleFacts(n), true],
    timed: () => [
      size([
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
      ]),
    ],
  },
  {
    gives: (n) => Math.min(n, 2),
    name: "aggregates: grouped exact mean+count over n rows",
    setup: (n) => [
      "begin",
      ...peopleFacts(n),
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
      true,
    ],
    timed: () => [size(["query", ["sal_by_sex", "?sex", "?avg", "?cnt"]])],
  },
  {
    gives: (n) => n,
    name: "bitemporal: valid-at lookup over n history-tracked rows",
    setup: (n) => [
      "begin",
      ["relation", "sal", ["emp", "amount"], { history: true, key: ["emp"] }],
      ["fact", ...range(n).map((i) => ["sal", i, 50_000 + i])],
      true,
    ],
    timed: () => [
      size([
        "db/valid-at",
        "2099-01-01T00:00:00Z",
        ["lambda", [], ["query", ["sal", "?e", "?a"]]],
      ]),
    ],
  },
];
