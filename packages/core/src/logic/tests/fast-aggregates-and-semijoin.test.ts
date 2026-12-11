import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { createDatabase, evalLion, query, why } from "@/index";
import { LogicDatabase } from "@/logic/database";
import {
  fastRowKey,
  fastScalarKey,
  fastTupleKey,
} from "@/logic/fast-aggregates";
import { TupleSet } from "@/logic/model";
import { valueKey } from "@/logic/terms";
import { quotient } from "@/numbers/exact";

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
});
