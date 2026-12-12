import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { makeEnvironment } from "@/evaluation/environment";
import { createDatabase, evalLion, query, why } from "@/index";
import { LogicDatabase } from "@/logic/database";
import {
  fastRowKey,
  fastScalarKey,
  fastTupleKey,
} from "@/logic/fast-aggregates";
import { createDistinctQueryRowSink } from "@/logic/fast-single-query";
import { TupleSet } from "@/logic/model";
import { valueKey } from "@/logic/terms";
import { quotient } from "@/numbers/exact";
import { LionEnvironmentService } from "@/services/evaluation";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Fast scalar/row keys, synchronous plain aggregates, existential semi-join, and single-atom query parity", () => {
  it.prop(
    "fastScalarKey, fastTupleKey, and fastRowKey match canonical valueKey bit-for-bit including Object.prototype keys",
    {
      a: Arbitrary.schema(Schema.String),
      b: intBetween(-10_000, 10_000),
      c: Arbitrary.schema(Schema.Boolean),
      d: intBetween(1, 50),
    },
    ({ a, b, c, d }) => {
      const trickyStrings = [
        a,
        "",
        `"quoted"`,
        "back\\slash",
        "\u0000nul",
        "line\nbreak",
        "plain_ascii_123",
      ];
      const samples: readonly unknown[] = [
        ...trickyStrings,
        b,
        -0,
        0,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        c,
        null,
        quotient(b, d),
        [b, a],
        { z: b, a: c },
      ];
      for (const sample of samples) {
        expect(fastScalarKey(sample)).toBe(valueKey(sample));
      }
      expect(fastTupleKey([a, b, c, null, quotient(b, d)])).toBe(
        valueKey([a, b, c, null, quotient(b, d)])
      );
      const row = { z: a, a: b, m: c, q: quotient(b, d) };
      const sorted = ["a", "m", "q", "z"];
      expect(fastRowKey(sorted, row)).toBe(valueKey(row));
      // Regression: Object.prototype property names unbound in a row must NOT serialize as undefined
      expect(fastRowKey(["constructor", "toString", "x"], { x: b })).toBe(
        valueKey({ x: b })
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "existential semi-join (S-first, R-first, and closed-S) matches non-semijoin observed evaluation and preserves budget",
    {
      n: intBetween(6, 18),
      seed: intBetween(1, 100),
    },
    ({ n, seed }) =>
      Effect.promise(async () => {
        const db = new LogicDatabase();
        const facts: unknown[] = [
          "begin",
          ["relation", "tag", ["e", "t"]],
          ["relation", "grp", ["e", "g"]],
          ["relation", "lbl", ["e", "l"]],
          ["relation", "flag", ["x"]],
        ];
        for (let i = 0; i < n; i += 1) {
          const t = (i + seed) % 3 === 0 ? "hot" : "cold";
          const g = (i * 7 + seed) % 4;
          facts.push(["fact", ["tag", i, t]]);
          facts.push(["fact", ["grp", i, g]]);
          facts.push(["fact", ["lbl", i, `L${i}`]]);
        }
        facts.push(["fact", ["flag", "on"]]);
        await evalLion(facts, { database: db });

        const qSFirst = [
          "exists",
          ["?e"],
          [
            "and",
            ["tag", "?e", "hot"],
            ["grp", "?e", "?g"],
            ["grp", "?e1", "?g"],
            ["lbl", "?e1", "?l"],
          ],
        ];
        const qRFirst = [
          "exists",
          ["?e"],
          [
            "and",
            ["grp", "?e", "?g"],
            ["lbl", "?e", "?_"],
            ["tag", "?e1", "hot"],
            ["grp", "?e1", "?g"],
          ],
        ];
        const qClosedS = [
          "exists",
          ["?x"],
          ["and", ["flag", "?x"], ["tag", "?e1", "hot"], ["lbl", "?e1", "?l"]],
        ];

        const qWildcardTrailing = [
          "and",
          ["tag", "?e1", "?t"],
          ["tag", "?e1", "hot"],
          ["lbl", "?_", "?l"],
        ];
        const qRAfterSubOrder = [
          "exists",
          ["?e"],
          [
            "and",
            ["tag", "?e1", "hot"],
            ["grp", "?e1", "?g"],
            ["grp", "?e", "?g"],
            ["lbl", "?e", "?_"],
          ],
        ];

        // Passing `{ stats: true }` attaches a QueryObserver which bypasses semi-join pushdown,
        // giving a genuine independent baseline for non-vacuous exact-order parity comparison.
        for (const goal of [
          qSFirst,
          qRFirst,
          qClosedS,
          qWildcardTrailing,
          qRAfterSubOrder,
        ]) {
          const fastRows = await query(db, goal);
          const refEnvelope = (await evalLion(
            ["query", goal, { stats: true }],
            { database: db }
          )) as unknown as {
            readonly rows: readonly Record<string, unknown>[];
          };
          expect(fastRows).toEqual(refEnvelope.rows);
        }

        await expect(
          evalLion(["query", qSFirst], {
            database: db,
            limits: { maxSlots: 1 },
          })
        ).rejects.toThrow(/slot/i);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "synchronous plain aggregates match exact rational mean, sum, count, linear min/max, and incremental add/retract",
    {
      baseSal: intBetween(10_000, 90_000),
      bump: intBetween(500, 5000),
      count: intBetween(4, 15),
    },
    ({ baseSal, bump, count }) =>
      Effect.promise(async () => {
        const db = createDatabase();
        await evalLion(
          [
            "begin",
            ["relation", "emp", ["id", "dept", "sal"], { key: ["id"] }],
            [
              "relation",
              "dept_stats",
              ["dept", "cnt", "tot", "avg", "lo", "hi"],
            ],
            [
              "rule",
              [
                "dept_stats",
                "?d",
                ["aggregate/count", "?id"],
                ["aggregate/sum", "?s"],
                ["aggregate/mean", "?s"],
                ["aggregate/min", "?s"],
                ["aggregate/max", "?s"],
              ],
              ["emp", "?id", "?d", "?s"],
            ],
            [
              "fact",
              ...Array.from({ length: count }, (_, i) => [
                "emp",
                i,
                i % 2 === 0 ? "eng" : "ops",
                baseSal + i * bump,
              ]),
            ],
          ],
          { database: db }
        );

        const checkParity = async (
          rows: readonly [number, string, number][]
        ) => {
          const got = await query(db, [
            "dept_stats",
            "?d",
            "?cnt",
            "?tot",
            "?avg",
            "?lo",
            "?hi",
          ]);
          const byDept = new Map<string, number[]>();
          for (const [, dept, sal] of rows) {
            const list = byDept.get(dept) ?? [];
            list.push(sal);
            byDept.set(dept, list);
          }
          expect(got.length).toBe(byDept.size);
          for (const r of got as readonly Record<string, unknown>[]) {
            const sals = byDept.get(r.d as string) ?? [];
            const tot = sals.reduce((acc, x) => acc + x, 0);
            expect(r.cnt).toBe(sals.length);
            expect(r.tot).toBe(tot);
            expect(r.lo).toBe(Math.min(...sals));
            expect(r.hi).toBe(Math.max(...sals));
            expect(valueKey(r.avg)).toBe(valueKey(quotient(tot, sals.length)));
          }
        };

        const initial = Array.from(
          { length: count },
          (_, i) =>
            [i, i % 2 === 0 ? "eng" : "ops", baseSal + i * bump] as [
              number,
              string,
              number,
            ]
        );
        await checkParity(initial);
        // Warm cached fast-path query + why provenance
        const warmAgain = await query(db, [
          "dept_stats",
          "?d",
          "?cnt",
          "?tot",
          "?avg",
          "?lo",
          "?hi",
        ]);
        expect(warmAgain.length).toBe(2);

        // Incremental add + retract
        await evalLion(["fact", ["emp", 999, "eng", baseSal + 100 * bump]], {
          database: db,
        });
        await checkParity([...initial, [999, "eng", baseSal + 100 * bump]]);

        await evalLion(["retract", ["emp", 0, "eng", baseSal]], {
          database: db,
        });
        await checkParity([
          ...initial.slice(1),
          [999, "eng", baseSal + 100 * bump],
        ]);

        const engRow = (
          await query(db, [
            "dept_stats",
            "eng",
            "?cnt",
            "?tot",
            "?avg",
            "?lo",
            "?hi",
          ])
        )[0] as Record<string, unknown>;
        const explained = await why(db, [
          "dept_stats",
          "eng",
          engRow.cnt,
          engRow.tot,
          engRow.avg,
          engRow.lo,
          engRow.hi,
        ]);
        expect(explained).toBeDefined();
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "single-atom fast query respects externalView, namespaced typos, define-bound ?var, queryOptions/evalOptions bypass, and undirectedGoals invalidation",
    { v: intBetween(1, 50) },
    ({ v }) =>
      Effect.promise(async () => {
        const db = new LogicDatabase();
        await evalLion(
          [
            "begin",
            ["define", "alias_const", v, { persist: true }],
            ["define", "?boundVar", v, { persist: true }],
            ["relation", "pair", ["a", "b"]],
            ["relation", "derived_pair", ["a", "b"]],
            ["rule", ["derived_pair", "?x", "?y"], ["pair", "?x", "?y"]],
            ["fact", ["pair", v, v], ["pair", v, v + 1], ["pair", v + 1, v]],
          ],
          { database: db }
        );
        // Bound identifier as constant must resolve via evalLion
        expect((await query(db, ["pair", "alias_const", "?b"])).length).toBe(2);
        // Define-bound ?var must resolve as constant, not unbound logic variable
        expect(await query(db, ["pair", "?boundVar", v])).toEqual([{}]);
        // Misspelled namespaced identifier must throw UnboundNameError, not act as literal string
        await expect(query(db, ["pair", "number/addd", "?b"])).rejects.toThrow(
          /Nothing is bound/i
        );
        // queryOptions and evalOptions must bypass fast single-atom path
        const limited = await query(db, ["pair", "?a", "?b"], { limit: 1 });
        expect(limited.length).toBe(1);
        await expect(
          query(db, ["pair", "?a", "?b"], undefined, {
            limits: { maxSteps: 1 },
          })
        ).rejects.toThrow();

        // Duplicate variable self-check & anonymous deduplication
        expect(await query(db, ["pair", "?x", "?x"])).toEqual([{ x: v }]);
        expect((await query(db, ["pair", "?a", "?_"])).length).toBe(2);

        // Pure-gain and pure-loss mutations must clear model.undirectedGoals
        await evalLion(["query", ["derived_pair", "?a", "?b"]], {
          database: db,
        });
        expect(db.model?.undirectedGoals.size).toBeGreaterThan(0);
        await evalLion(["fact", ["pair", v + 2, v + 2]], { database: db });
        expect(db.model?.undirectedGoals.size).toBe(0);

        await evalLion(["query", ["derived_pair", "?a", "?b"]], {
          database: db,
        });
        expect(db.model?.undirectedGoals.size).toBeGreaterThan(0);
        await evalLion(["retract", ["pair", v + 2, v + 2]], { database: db });
        expect(db.model?.undirectedGoals.size).toBe(0);

        // externalView (used by DIS lazy snapshots) must never be bypassed by runFastSingleAtomQuery
        const extDb = new LogicDatabase();
        await evalLion(["relation", "ext", ["id", "val"]], { database: extDb });
        const extSet = new TupleSet();
        extSet.add([v, "from-external"]);
        extDb.externalView = (name) => (name === "ext" ? extSet : undefined);
        expect(await query(extDb, ["ext", "?id", "?val"])).toEqual([
          { id: v, val: "from-external" },
        ]);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "partitioned IEJoin precedes joinBlock and 2-atom range joins preserve SortedColumnIndex.lookupRange",
    {
      lo: intBetween(10, 80),
      extraLeft: intBetween(0, 6),
    },
    ({ lo, extraLeft }) =>
      Effect.promise(async () => {
        // 1. Partitioned IEJoin: n=80 (>= IEJOIN_THRESHOLD=64) in 1 partition with O(n) matches
        const n = 80;
        const ieDb = new LogicDatabase();
        const leftFacts: unknown[] = [];
        const rightFacts: unknown[] = [];
        for (let i = 0; i < n + extraLeft; i += 1) {
          leftFacts.push(["ie_l", "p0", i, i]);
        }
        for (let j = 0; j < n; j += 1) {
          rightFacts.push(["ie_r", "p0", j, j - 2]);
        }
        await evalLion(
          [
            "begin",
            ["relation", "ie_l", ["p", "t", "v"]],
            ["relation", "ie_r", ["p", "t", "v"]],
            ["fact", ...leftFacts, ...rightFacts],
          ],
          { database: ieDb }
        );
        const ieGoal = [
          "and",
          ["ie_l", "?p", "?t1", "?v1"],
          ["ie_r", "?p", "?t2", "?v2"],
          ["number/lessThan", "?t1", "?t2"],
          ["number/greaterThan", "?v1", "?v2"],
        ];
        // Tight slot budget: passes with O(n) IEJoin (79 rows * 6 cols = 474 slots < 2000),
        // fails if joinBlock runs O(n^2) = 6,400+ rows, AND fails when maxSlots/maxSteps is below IEJoin's own cost (non-vacuous).
        const ieRows = (await evalLion(["query", ieGoal], {
          database: ieDb,
          limits: { maxSlots: 2000 },
        })) as readonly Record<string, unknown>[];
        expect(ieRows.length).toBe(n - 1);
        await expect(
          evalLion(["query", ieGoal], {
            database: ieDb,
            limits: { maxSlots: 10 },
          })
        ).rejects.toThrow(/slot/i);
        await expect(
          evalLion(["query", ieGoal], {
            database: ieDb,
            limits: { maxSteps: 10 },
          })
        ).rejects.toThrow(/step/i);
        await expect(
          evalLion(["query", ieGoal, { stats: true }], {
            database: ieDb,
            limits: { maxSlots: 10 },
          })
        ).rejects.toThrow(/slot/i);

        // Domain-mismatched IEJoin (strings compared with number/lessThan) must fall back and fail with type error.
        const badTypeDb = new LogicDatabase();
        await evalLion(
          [
            "begin",
            ["relation", "ie_l", ["p", "t", "v"]],
            ["relation", "ie_r", ["p", "t", "v"]],
            [
              "fact",
              ...Array.from({ length: n }, (_, i) => [
                "ie_l",
                "p0",
                `s${i}`,
                i,
              ]),
              ...Array.from({ length: n }, (_, i) => [
                "ie_r",
                "p0",
                `s${i}`,
                i,
              ]),
            ],
          ],
          { database: badTypeDb }
        );
        await expect(
          evalLion(["query", ieGoal], { database: badTypeDb })
        ).rejects.toThrow();
        const ieObserved = (await evalLion(["query", ieGoal, { stats: true }], {
          database: ieDb,
        })) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: {
            readonly clauses: readonly { readonly rowsOut: number }[];
          };
        };
        expect(ieObserved.rows.length).toBe(n - 1);
        expect(ieObserved.stats.clauses.length).toBe(1);
        expect(ieObserved.stats.clauses[0]?.rowsOut).toBe(n - 1);

        // 2. 2-atom range join uses SortedColumnIndex.lookupRange (not full scan in joinBlock),
        // while 2-atom non-range join and 3-atom range join still execute via joinBlock
        const raCount = 20;
        const rbCount = 200;
        const rangeDb = new LogicDatabase();
        const aFacts: unknown[] = [];
        const bFacts: unknown[] = [];
        const cFacts: unknown[] = [];
        for (let i = 0; i < raCount; i += 1) {
          aFacts.push(["ra", i, "k0"]);
        }
        for (let j = 0; j < rbCount; j += 1) {
          bFacts.push(["rb", j, "k0", j]);
          cFacts.push(["rc", j, j * 10]);
        }
        await evalLion(
          [
            "begin",
            ["relation", "ra", ["a", "k"]],
            ["relation", "rb", ["b", "k", "v"]],
            ["relation", "rc", ["b", "z"]],
            ["fact", ...aFacts, ...bFacts, ...cFacts],
          ],
          { database: rangeDb }
        );
        const cutoff = rbCount - 2;
        const twoAtomRangeGoal = [
          "and",
          ["ra", "?a", "?k"],
          ["rb", "?b", "?k", "?v"],
          ["number/greaterThanOrEqualTo", "?v", cutoff],
        ];
        // Tight slot budget: passes with lookupRange (20 * 2 = 40 rows), fails if joinBlock scans 20 * 200 = 4,000 rows
        const rangeRows = (await evalLion(["query", twoAtomRangeGoal], {
          database: rangeDb,
          limits: { maxSlots: 400 },
        })) as readonly Record<string, unknown>[];
        expect(rangeRows.length).toBe(raCount * 2);
        const rangeObserved = (await evalLion(
          ["query", twoAtomRangeGoal, { stats: true }],
          { database: rangeDb }
        )) as unknown as {
          readonly stats: {
            readonly clauses: readonly { readonly rowsOut: number }[];
          };
        };
        expect(rangeObserved.stats.clauses.length).toBe(3);
        expect(rangeObserved.stats.clauses[1]?.rowsOut).toBe(raCount * 2);

        // Cross-atom 2-atom range predicate (?v >= ?lo where ?lo is bound by atom 0)
        // must also yield to matchRows -> SortedColumnIndex.lookupRange (3 steps, exact rows, tight slot budget!)
        const crossDb = createDatabase();
        const threshold = (rbCount - 1) * 10;
        await evalLion(
          [
            "begin",
            ["relation", "lim", ["k", "lo"]],
            ["relation", "val", ["k", "v"]],
            ["fact", ["lim", "k0", threshold]],
            [
              "fact",
              ...Array.from({ length: rbCount }, (_, i) => [
                "val",
                "k0",
                (i + 1) * 10,
              ]),
            ],
          ],
          { database: crossDb }
        );
        const crossGoal = [
          "and",
          ["lim", "?k", "?lo"],
          ["val", "?k", "?v"],
          ["number/greaterThanOrEqualTo", "?v", "?lo"],
        ];
        const crossRows = (await evalLion(["query", crossGoal], {
          database: crossDb,
          limits: { maxSlots: 20 },
        })) as readonly Record<string, unknown>[];
        expect(crossRows).toEqual([
          { k: "k0", lo: threshold, v: threshold },
          { k: "k0", lo: threshold, v: threshold + 10 },
        ]);
        const crossObserved = (await evalLion(
          ["query", crossGoal, { stats: true }],
          { database: crossDb }
        )) as unknown as {
          readonly stats: {
            readonly clauses: readonly { readonly rowsOut: number }[];
          };
        };
        expect(crossObserved.stats.clauses.length).toBe(3);
        expect(crossObserved.stats.clauses[1]?.rowsOut).toBe(2);

        // Flipped cross-atom bound, monotone arithmetic wrapper (1 * ?v >= ?lo + 0, binary 0 - ?v <= 0 - ?lo),
        // and string cross-atom bound must also preserve range lookup; whereas non-invertible divisor
        // (?lo / ?v >= 1) and all-bound second atom must still merge into joinBlock!
        const flippedArithGoal = [
          "and",
          ["lim", "?k", "?lo"],
          ["val", "?k", "?v"],
          [
            "number/lessThanOrEqualTo",
            ["number/add", "?lo", 0],
            ["number/multiply", 1, "?v"],
          ],
        ];
        const flippedObs = (await evalLion(
          ["query", flippedArithGoal, { stats: true }],
          { database: crossDb }
        )) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(flippedObs.rows.length).toBe(2);
        expect(flippedObs.stats.clauses.length).toBe(3);

        const subNegGoal = [
          "and",
          ["lim", "?k", "?lo"],
          ["val", "?k", "?v"],
          [
            "number/lessThanOrEqualTo",
            ["number/subtract", 0, "?v"],
            ["number/subtract", 0, "?lo"],
          ],
        ];
        const subNegObs = (await evalLion(
          ["query", subNegGoal, { stats: true }],
          { database: crossDb }
        )) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(subNegObs.rows.length).toBe(2);
        expect(subNegObs.stats.clauses.length).toBe(3);

        const divLeftTargetGoal = [
          "and",
          ["lim", "?k", "?lo"],
          ["val", "?k", "?v"],
          ["number/greaterThanOrEqualTo", ["number/divide", "?v", 1], "?lo"],
        ];
        const divLeftObs = (await evalLion(
          ["query", divLeftTargetGoal, { stats: true }],
          { database: crossDb }
        )) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(divLeftObs.rows.length).toBe(2);
        expect(divLeftObs.stats.clauses.length).toBe(3);

        const divRightOnlyGoal = [
          "and",
          ["lim", "?k", "?lo"],
          ["val", "?k", "?v"],
          ["number/lessThanOrEqualTo", ["number/divide", "?lo", "?v"], 1],
        ];
        const divRightObs = (await evalLion(
          ["query", divRightOnlyGoal, { stats: true }],
          { database: crossDb }
        )) as unknown as {
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        // Non-invertible target in denominator cannot use lookupRange -> stays in joinBlock (2 steps)
        expect(divRightObs.stats.clauses.length).toBe(2);

        const strRangeDb = createDatabase();
        await evalLion(
          [
            "begin",
            ["relation", "slim", ["k", "lo"]],
            ["relation", "sval", ["k", "s"]],
            ["fact", ["slim", "k0", "m"]],
            [
              "fact",
              ["sval", "k0", "a"],
              ["sval", "k0", "n"],
              ["sval", "k0", "z"],
            ],
          ],
          { database: strRangeDb }
        );
        const strCrossObs = (await evalLion(
          [
            "query",
            [
              "and",
              ["slim", "?k", "?lo"],
              ["sval", "?k", "?s"],
              ["string/greaterThan", "?s", "?lo"],
            ],
            { stats: true },
          ],
          { database: strRangeDb }
        )) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(strCrossObs.rows).toEqual([
          { k: "k0", lo: "m", s: "n" },
          { k: "k0", lo: "m", s: "z" },
        ]);
        expect(strCrossObs.stats.clauses.length).toBe(3);

        // 2-atom join WITHOUT range predicates executes via joinBlock (1 combined step)
        const twoAtomPlainObs = (await evalLion(
          [
            "query",
            ["and", ["ra", "?a", "?k"], ["rb", "?b", "?k", "?v"]],
            { stats: true },
          ],
          { database: rangeDb }
        )) as unknown as {
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(twoAtomPlainObs.stats.clauses.length).toBe(1);

        // Disconnected 2-atom query (no shared variable) must NOT be merged into joinBlock (2 separate steps)
        const disconnectedObs = (await evalLion(
          [
            "query",
            ["and", ["ra", "?a", "k0"], ["rc", 0, "?z"]],
            { stats: true },
          ],
          { database: rangeDb }
        )) as unknown as {
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(disconnectedObs.stats.clauses.length).toBe(2);

        // 3-atom join WITH trailing range predicate on 3rd atom still executes via joinBlock (1 joined block + 1 comparison = 2 steps)
        const threeAtomRangeObs = (await evalLion(
          [
            "query",
            [
              "and",
              ["ra", "?a", "?k"],
              ["rb", "?b", "?k", "?v"],
              ["rc", "?b", "?z"],
              ["number/greaterThanOrEqualTo", "?z", lo * 10],
              ["number/lessThan", "?z", (lo + 2) * 10],
            ],
            { stats: true },
          ],
          { database: rangeDb }
        )) as unknown as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: { readonly clauses: readonly unknown[] };
        };
        expect(threeAtomRangeObs.rows.length).toBe(raCount * 2);
        expect(threeAtomRangeObs.stats.clauses.length).toBe(3);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "createDistinctQueryRowSink deduplicates ground rows and rejects non-ground values",
    { n: intBetween(1, 100) },
    ({ n }) =>
      Effect.gen(function* () {
        const [rows, sink] = createDistinctQueryRowSink(["b", "a"]);
        yield* sink([
          new Map<string, unknown>([
            ["a", n],
            ["b", "ok"],
          ]),
          new Map<string, unknown>([
            ["a", n],
            ["b", "ok"],
          ]),
          new Map<string, unknown>([
            ["a", n + 1],
            ["b", null],
          ]),
          new Map<string, unknown>([["a", n + 2]]),
        ]);
        expect([...rows.values()]).toEqual([
          { a: n, b: "ok" },
          { a: n + 1, b: null },
          { a: n + 2 },
        ]);

        // Non-ground values (functions, NaN, undefined) must fail with LogicError.
        for (const badVal of [() => n, Number.NaN, undefined]) {
          const [, badSink] = createDistinctQueryRowSink(["a"]);
          const exit = yield* Effect.exit(
            badSink([new Map<string, unknown>([["a", badVal]])])
          );
          expect(Exit.isFailure(exit)).toBe(true);
        }
      }).pipe(
        Effect.provideService(LionEnvironmentService, makeEnvironment({}))
      ),
    { arbitrary: { runs: 10 } }
  );
});
