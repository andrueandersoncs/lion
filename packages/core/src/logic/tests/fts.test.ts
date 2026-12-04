import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { exciseDatabase, LogicDatabase } from "@/logic/database";
import {
  describeRelation,
  type FtsSearchHit,
  type RelationDescription,
  searchFulltext,
} from "@/logic/fts";
import {
  clampDescribeCount,
  ftsIdfNumerator,
  ftsTermScore,
  snippetWindowStart,
} from "@/logic/fts-kernel";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { spillRelation } from "@/logic/spine";
import { stdlib } from "@/modules";

const posInt = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }))
  );

const tokenArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isPattern(/^[a-z]{3,10}$/),
    Schema.isMinLength(3),
    Schema.isMaxLength(10)
  )
);

describe("fts-kernel exact integer scoring and bounds", () => {
  it.prop(
    "ftsTermScore is an exact integer, strictly monotonic in tf, and rewards rarer terms",
    {
      docCount: posInt(3, 500),
      tf: posInt(1, 20),
      dfLow: posInt(1, 50),
      dfDelta: posInt(1, 50),
    },
    ({ docCount, tf, dfLow, dfDelta }) => {
      const df1 = Math.min(dfLow, docCount);
      const df2 = Math.min(df1 + dfDelta, docCount);
      const s1 = ftsTermScore(tf, df1, docCount);
      const sMoreTf = ftsTermScore(tf + 1, df1, docCount);
      const sHigherDf = ftsTermScore(tf, df2, docCount);

      expect(Number.isInteger(s1)).toBe(true);
      expect(s1).toBeGreaterThan(0);
      expect(sMoreTf).toBeGreaterThan(s1);
      if (df2 > df1) {
        expect(s1).toBeGreaterThanOrEqual(sHigherDf);
      }
      expect(ftsIdfNumerator(df1, docCount)).toBeGreaterThanOrEqual(1);
    }
  );

  it.prop(
    "clampDescribeCount and snippetWindowStart stay within non-negative bounds",
    {
      total: posInt(0, 200),
      cursor: posInt(0, 250),
      limit: posInt(0, 100),
      firstIndex: posInt(0, 500),
      radius: posInt(0, 120),
    },
    ({ total, cursor, limit, firstIndex, radius }) => {
      const count = clampDescribeCount(total, cursor, limit);
      expect(count).toBeGreaterThanOrEqual(0);
      expect(count).toBeLessThanOrEqual(limit);
      expect(cursor + count).toBeLessThanOrEqual(Math.max(total, cursor));

      const start = snippetWindowStart(firstIndex, radius);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start).toBeLessThanOrEqual(firstIndex);
    }
  );
});

describe("db/search full-text indexing, snippets, and view composability", () => {
  it.effect.prop(
    "matches unordered multi-term queries with [[term]] snippets, compound underscore tokens, and deterministic tie-breaking",
    {
      a: tokenArb,
      b: tokenArb,
      c: tokenArb,
    },
    ({ a, b, c }) =>
      Effect.gen(function* () {
        if (a === b || b === c || a === c) {
          return;
        }
        const program = [
          "begin",
          [
            "relation",
            "msg",
            ["seq", "content"],
            { fulltext: ["content"], key: ["seq"] },
          ],
          [
            "fact",
            ["msg", 1, `first ${c}_v2 record`],
            ["msg", 2, `mentioning ${a} then ${b} together`],
            ["msg", 3, `only ${a} appears here`],
          ],
          {
            compound: ["db/search", "msg", c],
            exactCompound: ["db/search", "msg", `${c}_v2`],
            multi: ["db/search", "msg", `${b} ${a}`],
          },
        ];
        const res = (yield* run(program, stdlib)) as {
          readonly compound: readonly FtsSearchHit[];
          readonly exactCompound: readonly FtsSearchHit[];
          readonly multi: readonly FtsSearchHit[];
        };

        // Row 2 matches both a and b so it outranks row 3 (which only matches a).
        expect(res.multi.length).toBe(2);
        expect((res.multi[0]?.row as { seq: number }).seq).toBe(2);
        expect(res.multi[0]?.score).toBeGreaterThan(res.multi[1]?.score ?? 0);
        expect(res.multi[0]?.snippet).toContain(`[[${a}]]`);
        expect(res.multi[0]?.snippet).toContain(`[[${b}]]`);

        // Compound identifier c_v2 is matched by both bare part `c` and exact `c_v2`.
        expect(res.compound.length).toBe(1);
        expect((res.compound[0]?.row as { seq: number }).seq).toBe(1);
        expect(res.exactCompound.length).toBe(1);
        expect((res.exactCompound[0]?.row as { seq: number }).seq).toBe(1);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "isolates FTS results across assuming, db/filter, db/as-of, db/since, and excise without cache leaks",
    {
      secret: tokenArb,
      pub: tokenArb,
      hypo: tokenArb,
    },
    ({ secret, pub, hypo }) =>
      Effect.gen(function* () {
        if (secret === pub || pub === hypo || secret === hypo) {
          return;
        }
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            [
              "relation",
              "doc",
              ["id", "body"],
              { fulltext: ["body"], key: ["id"] },
            ],
            ["fact", ["doc", 1, `shared ${secret}`]],
          ],
          stdlib,
          { database: db }
        );
        const txAfterFirst = db.nextTxId - 1;
        yield* run(["fact", ["doc", 2, `shared ${pub}`]], stdlib, {
          database: db,
        });

        const viewResults = (yield* run(
          [
            "begin",
            {
              asOfFirst: [
                "db/as-of",
                txAfterFirst,
                ["lambda", [], ["db/search", "doc", "shared"]],
              ],
              assumed: [
                "assuming",
                ["fact", ["doc", 3, `counterfactual ${hypo}`]],
                ["db/search", "doc", hypo],
              ],
              filtered: [
                "db/filter",
                [
                  "lambda",
                  ["d"],
                  [
                    "not",
                    ["=", ["array/head", ["object/get", "d", "tuple"]], 1],
                  ],
                ],
                ["lambda", [], ["db/search", "doc", "shared"]],
              ],
              sinceFirst: [
                "db/since",
                txAfterFirst,
                ["lambda", [], ["db/search", "doc", "shared"]],
              ],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly asOfFirst: readonly FtsSearchHit[];
          readonly assumed: readonly FtsSearchHit[];
          readonly filtered: readonly FtsSearchHit[];
          readonly sinceFirst: readonly FtsSearchHit[];
        };

        expect(viewResults.asOfFirst.map((h) => h.row.id)).toEqual([1]);
        expect(viewResults.sinceFirst.map((h) => h.row.id)).toEqual([2]);
        expect(viewResults.filtered.map((h) => h.row.id)).toEqual([2]);
        expect(viewResults.assumed.map((h) => h.row.id)).toEqual([3]);

        // Base DB was not polluted by `assuming`.
        const afterAssuming = yield* searchFulltext(db, "doc", hypo);
        expect(afterAssuming).toEqual([]);

        // Excising doc 1 scrubs secret term from FTS cache completely.
        yield* exciseDatabase(db, (datom) => datom.tuple[0] === 1, "gdpr-test");
        const afterExcise = yield* searchFulltext(db, "doc", secret);
        expect(afterExcise).toEqual([]);
        const remaining = yield* searchFulltext(db, "doc", pub);
        expect(remaining.map((h) => h.row.id)).toEqual([2]);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "refuses spilled LsmSpine relations unless allowSpilled is true",
    { term: tokenArb, count: posInt(2, 8) },
    ({ term, count }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = Array.from({ length: count }, (_, i) => [
          "note",
          i + 1,
          `entry ${i + 1} with ${term}`,
        ]);
        yield* run(
          [
            "begin",
            [
              "relation",
              "note",
              ["id", "text"],
              { fulltext: ["text"], key: ["id"] },
            ],
            ["fact", ...facts],
          ],
          stdlib,
          { database: db }
        );
        yield* spillRelation(db, "note");

        const refused = yield* Effect.exit(searchFulltext(db, "note", term));
        expect(Exit.isFailure(refused)).toBe(true);

        const allowed = yield* searchFulltext(db, "note", term, {
          allowSpilled: true,
        });
        expect(allowed.length).toBe(count);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("db/describe bounded introspection and payload shape discovery", () => {
  it.effect.prop(
    "reports exact bounds, nested JSON payload keys, respects cursor/limit, and omits samples by default",
    {
      values: Arbitrary.array(posInt(-50, 50), { maxLength: 8, minLength: 2 }),
      limit: posInt(1, 4),
      keyName: tokenArb,
    },
    ({ values, limit, keyName }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = values.map((v, i) => [
          "evt",
          i + 1,
          v,
          { [keyName]: v > 0 ? "pos" : 0, nested: { flag: true } },
        ]);
        yield* run(
          [
            "begin",
            ["relation", "evt", ["seq", "val", "payload"], { key: ["seq"] }],
            ["fact", ...facts],
          ],
          stdlib,
          { database: db }
        );

        const page1 = (yield* describeRelation(db, "evt", {
          limit,
        })) as RelationDescription;
        expect(page1.totalRows).toBe(values.length);
        expect(page1.sampledRows).toBe(Math.min(limit, values.length));
        expect(page1.truncated).toBe(values.length > limit);
        expect(page1.nextCursor).toBe(values.length > limit ? limit : null);
        expect("samples" in page1).toBe(false);
        expect(page1.payloadFields.payload?.[keyName]).toBeDefined();
        expect(page1.payloadFields.payload?.["nested.flag"]).toEqual([
          "boolean",
        ]);

        const full = (yield* describeRelation(db, "evt", {
          includeSamples: true,
          limit: values.length + 5,
        })) as RelationDescription;
        expect(full.samples?.length).toBe(values.length);
        expect(full.numericBounds.val?.min).toBe(Math.min(...values));
        expect(full.numericBounds.val?.max).toBe(Math.max(...values));
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("JournaledDatabase.compact({ retainHistory })", () => {
  it.effect.prop(
    "retains tx history across compaction and cold reopen only when opted in, and scrubs excised facts",
    {
      a: posInt(1, 100),
      b: posInt(101, 200),
    },
    ({ a, b }) =>
      Effect.gen(function* () {
        // Opt-in retainHistory: true preserves full txLog across cold reopen.
        const storeRetain = new MemoryJournalStore();
        const j1 = yield* openJournal(storeRetain, stdlib);
        yield* j1.commit([
          "begin",
          ["relation", "kv", ["k", "v"], { key: ["k"] }],
          ["fact", ["kv", "x", a]],
        ]);
        const tx1 = j1.database.nextTxId - 1;
        yield* j1.commit(["fact", ["kv", "x", b]]);
        const cp = yield* j1.compact({ retainHistory: true });
        expect(cp.txHistory).toBeDefined();

        const reopened = yield* openJournal(storeRetain, stdlib);
        expect(reopened.database.txLog.length).toBe(j1.database.txLog.length);
        expect(reopened.database.nextTxId).toBeGreaterThanOrEqual(
          j1.database.nextTxId
        );
        const asOfFirst = yield* reopened.read([
          "db/as-of",
          tx1,
          ["lambda", [], ["find", "?v", ["kv", "x", "?v"]]],
        ]);
        expect(asOfFirst).toEqual([a]);

        // Excision scrubs excised facts from checkpoint txHistory too.
        yield* reopened.excise((d) => d.tuple[1] === a, "scrub-history-test");
        const afterExciseReopen = yield* openJournal(storeRetain, stdlib);
        const leaked = afterExciseReopen.database.txLog.some((rec) =>
          rec.txData.some((d) => d.tuple[1] === a)
        );
        expect(leaked).toBe(false);

        // Default compact() stays space-bounded (omits txHistory).
        const storeDefault = new MemoryJournalStore();
        const jDef = yield* openJournal(storeDefault, stdlib);
        yield* jDef.commit([
          "begin",
          ["relation", "kv", ["k", "v"], { key: ["k"] }],
          ["fact", ["kv", "x", a]],
        ]);
        const cpDef = yield* jDef.compact();
        expect(cpDef.txHistory).toBeUndefined();
      }),
    { arbitrary: { runs: 20 } }
  );
});
