import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase, type TxReport } from "@/logic/database";
import {
  type JournalStore,
  MemoryJournalStore,
  openJournal,
} from "@/logic/journal";
import {
  type BlockStore,
  MemoryBlockStore,
  type ProllyNode,
  snapshotDatabaseToProlly,
} from "@/logic/prolly";
import { SortedColumnIndex } from "@/logic/range-index";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { watchQuery } from "@/logic/watch";
import { safeStdlib, stdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);
const opChoice = Arbitrary.schema(
  Schema.Literals([
    "number/greaterThan",
    "number/greaterThanOrEqualTo",
    "number/lessThan",
    "number/lessThanOrEqualTo",
  ])
);

class CountingBlockStore implements BlockStore {
  readonly inner = new MemoryBlockStore();
  gets = 0;

  get(hash: string) {
    this.gets += 1;
    return this.inner.get(hash);
  }

  has(hash: string) {
    return this.inner.has(hash);
  }

  put(hash: string, node: ProllyNode) {
    return this.inner.put(hash, node);
  }
}

const cmpKey = (
  a: { readonly k: string },
  b: { readonly k: string }
): number => {
  if (a.k < b.k) {
    return -1;
  }
  return a.k > b.k ? 1 : 0;
};

describe("Datomic & DataScript architectural mechanisms", () => {
  it.effect.prop(
    "ordered range indexes return identical rows to linear scan across numeric bounds, retractions, and rollbacks",
    {
      values: Arbitrary.array(smallInt, { maxLength: 25, minLength: 4 }),
      lo: smallInt,
      hi: smallInt,
      op: opChoice,
      retractIndex: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 24 }))
      ),
    },
    ({ hi, lo, op, retractIndex, values }) =>
      Effect.gen(function* () {
        const low = Math.min(lo, hi);
        const high = Math.max(lo, hi);
        const db = new LogicDatabase();
        const facts = values.map((v, i) => ["score", `k${i}`, v]);
        yield* run(
          [
            "begin",
            ["relation", "score", ["k", "v"], { key: "k" }],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: db }
        );

        const singleRows = (yield* run(
          [
            "query",
            ["and", ["score", "?k", "?v"], [op, "?v", low]],
            { order: "k" },
          ],
          safeStdlib,
          { database: db }
        )) as readonly { readonly k: string; readonly v: number }[];

        const cmp = (v: number): boolean => {
          if (op === "number/greaterThan") {
            return v > low;
          }
          if (op === "number/greaterThanOrEqualTo") {
            return v >= low;
          }
          if (op === "number/lessThan") {
            return v < low;
          }
          return v <= low;
        };
        const expectedSingle = values
          .map((v, i) => ({ k: `k${i}`, v }))
          .filter(({ v }) => cmp(v))
          .sort(cmpKey);
        expect(singleRows).toEqual(expectedSingle);

        const boundedBefore = (yield* run(
          [
            "query",
            [
              "and",
              ["score", "?k", "?v"],
              ["number/greaterThanOrEqualTo", "?v", low],
              ["number/lessThanOrEqualTo", "?v", high],
            ],
            { order: "k" },
          ],
          safeStdlib,
          { database: db }
        )) as readonly { readonly k: string; readonly v: number }[];

        const expectedBounded = values
          .map((v, i) => ({ k: `k${i}`, v }))
          .filter(({ v }) => v >= low && v <= high)
          .sort(cmpKey);
        expect(boundedBefore).toEqual(expectedBounded);

        // Retract one row and verify incremental sorted-index maintenance
        const idx = retractIndex % values.length;
        yield* run(["retract", ["score", `k${idx}`, values[idx]]], safeStdlib, {
          database: db,
        });

        const boundedAfter = (yield* run(
          [
            "query",
            [
              "and",
              ["score", "?k", "?v"],
              ["number/greaterThanOrEqualTo", "?v", low],
              ["number/lessThanOrEqualTo", "?v", high],
            ],
            { order: "k" },
          ],
          safeStdlib,
          { database: db }
        )) as readonly { readonly k: string; readonly v: number }[];

        const expectedAfter = values
          .map((v, i) => ({ i, k: `k${i}`, v }))
          .filter(({ i, v }) => i !== idx && v >= low && v <= high)
          .map(({ k, v }) => ({ k, v }))
          .sort(cmpKey);
        expect(boundedAfter).toEqual(expectedAfter);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "SortedColumnIndex enforces strict lower bounds and returns undefined on heterogeneous columns",
    {
      values: Arbitrary.array(smallInt, { maxLength: 30, minLength: 8 }),
      pivotIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 29 }))
      ),
    },
    ({ pivotIdx, values }) =>
      Effect.sync(() => {
        const idx = new SortedColumnIndex(
          1,
          values.map((v, i) => [`k${i}`, [`k${i}`, v], i] as const)
        );
        const sorted = [...values].sort((a, b) => a - b);
        const pivot = sorted[Math.floor((sorted.length * 3) / 4)] ?? 0;
        const strictRes = idx.lookupRange({
          hasLower: true,
          hasUpper: false,
          kind: "number",
          lower: pivot,
          lowerInclusive: false,
          position: 1,
          upper: undefined,
          upperInclusive: false,
        });
        if (strictRes !== undefined) {
          for (const tuple of strictRes) {
            expect(tuple[1] as number).toBeGreaterThan(pivot);
          }
        }
        const exactUpper = sorted[pivotIdx % sorted.length] ?? 0;
        const strictPoint = idx.lookupRange({
          hasLower: true,
          hasUpper: true,
          kind: "number",
          lower: exactUpper,
          lowerInclusive: false,
          position: 1,
          upper: exactUpper,
          upperInclusive: true,
        });
        expect(strictPoint).toEqual([]);

        // Inserting a string into a numeric column must make lookupRange("number") return undefined
        idx.add("hetero", ["hetero", "not-a-number"], values.length);
        expect(
          idx.lookupRange({
            hasLower: true,
            hasUpper: true,
            kind: "number",
            lower: exactUpper,
            lowerInclusive: true,
            position: 1,
            upper: exactUpper,
            upperInclusive: true,
          })
        ).toBeUndefined();
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "lazy Prolly restore performs bounded prelude-only reads on open and O(log N) point reads while matching full snapshots",
    {
      count: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 260, maximum: 340 }))
      ),
      probeOffset: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 259 }))
      ),
    },
    ({ count, probeOffset }) =>
      Effect.gen(function* () {
        const blocks = new CountingBlockStore();
        const store: JournalStore = Object.assign(new MemoryJournalStore(), {
          blockStore: blocks,
        });
        const journal = yield* openJournal(store, safeStdlib);
        const facts = Array.from({ length: count }, (_, i) => [
          "item",
          `k${String(i).padStart(4, "0")}`,
          i * 3,
        ]);
        yield* journal.commit([
          "begin",
          ["relation", "item", ["k", "v"], { key: "k" }],
          ["fact", ...facts],
        ]);
        const cp = yield* journal.compact();
        const totalBlocks = blocks.inner.size;

        blocks.gets = 0;
        const reopened = yield* openJournal(store, safeStdlib);
        const openGets = blocks.gets;
        // Open only reads prelude + invariant range (never all fact leaves when tree has multiple blocks)
        expect(totalBlocks).toBeGreaterThan(6);
        expect(openGets).toBeLessThan(totalBlocks);

        blocks.gets = 0;
        const targetKey = `k${String(probeOffset).padStart(4, "0")}`;
        const point = (yield* reopened.read([
          "query",
          ["item", targetKey, "?v"],
        ])) as readonly { readonly v: number }[];
        expect(point).toEqual([{ v: probeOffset * 3 }]);
        // Narrowing prefix to bound key columns reads strictly fewer blocks than a full relation scan
        expect(blocks.gets).toBeLessThan(totalBlocks - 2);

        // Full snapshot & Prolly Merkle root remain identical
        const rootAfter = yield* snapshotDatabaseToProlly(
          reopened.database,
          new MemoryBlockStore()
        );
        expect(rootAfter.hash).toBe(cp.prollyRoot?.hash);
        const saved = yield* saveDatabase(reopened.database);
        const reloaded = yield* loadDatabase(saved, safeStdlib);
        const all = (yield* run(["query", ["item", "?k", "?v"]], safeStdlib, {
          database: reloaded,
        })) as readonly unknown[];
        expect(all.length).toBe(count);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "TxReport deltas, listen, and relation-scoped watchQuery deliver exact diffs and skip unrelated writes",
    {
      aVals: Arbitrary.array(smallInt, { maxLength: 5, minLength: 1 }),
      bVals: Arbitrary.array(smallInt, { maxLength: 5, minLength: 1 }),
    },
    ({ aVals, bVals }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "begin",
          ["relation", "a", ["k", "v"], { key: "k" }],
          ["relation", "b", ["k", "v"], { key: "k" }],
          ["relation", "derived_a", ["k", "v"]],
          ["rule", ["derived_a", "?k", "?v"], ["a", "?k", "?v"]],
        ]);

        const reports: TxReport[] = [];
        const unsub = journal.listen((r) => {
          reports.push(r);
        });

        let aAskCount = 0;
        let aChanges = 0;
        const watchedA = yield* watchQuery(
          journal.database,
          () => {
            aAskCount += 1;
            return run(["query", ["derived_a", "?k", "?v"]], safeStdlib, {
              database: journal.database,
            });
          },
          () => {
            aChanges += 1;
          },
          { relations: ["derived_a"] }
        );
        expect(aAskCount).toBe(1);

        // Writes to unrelated relation `b` must NOT re-execute `watchedA.ask`
        for (const [i, v] of bVals.entries()) {
          const res = yield* journal.commit(["fact", ["b", `b${i}`, v]], {
            meta: { batch: i },
          });
          expect(res.changed).toBe(true);
          expect(res.touchedRelations).toEqual(["b"]);
          expect(res.txData.some((d) => d.relation === "b" && d.added)).toBe(
            true
          );
        }
        expect(aAskCount).toBe(1);
        expect(aChanges).toBe(0);

        // Writes to `a` (which `derived_a` depends on) MUST re-execute `watchedA.ask`
        for (const [i, v] of aVals.entries()) {
          const res = yield* journal.commit(["fact", ["a", `a${i}`, v]]);
          expect(res.changed).toBe(true);
          expect(res.touchedRelations).toEqual(["a"]);
          expect(res.txData.length).toBe(1);
        }
        expect(aAskCount).toBe(1 + aVals.length);
        expect(aChanges).toBe(aVals.length);
        expect(reports.length).toBe(aVals.length + bVals.length);

        watchedA.stop();
        unsub();
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "query stats returns identical rows, accurate per-clause counts, and warns on Cartesian joins",
    {
      prices: Arbitrary.array(smallPos, { maxLength: 8, minLength: 2 }),
      cutoff: smallPos,
    },
    ({ cutoff, prices }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const items = prices.map((p, i) => ["item", `i${i}`, p]);
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "price"], { key: "id" }],
            ["relation", "tag", ["name"]],
            ["fact", ...items],
            ["fact", ["tag", "t1"], ["tag", "t2"]],
          ],
          safeStdlib,
          { database: db }
        );

        const plain = yield* run(
          [
            "query",
            [
              "and",
              ["item", "?id", "?p"],
              ["number/greaterThan", "?p", cutoff],
            ],
            { order: "id" },
          ],
          safeStdlib,
          { database: db }
        );
        const profiled = (yield* run(
          [
            "query",
            [
              "and",
              ["item", "?id", "?p"],
              ["number/greaterThan", "?p", cutoff],
            ],
            { order: "id", stats: true },
          ],
          safeStdlib,
          { database: db }
        )) as {
          readonly rows: unknown[];
          readonly stats: {
            readonly clauses: readonly {
              readonly rowsIn: number;
              readonly rowsOut: number;
            }[];
            readonly resultCount: number;
            readonly warnings: readonly { readonly kind: string }[];
          };
        };

        expect(profiled.rows).toEqual(plain);
        expect(profiled.stats.resultCount).toBe(profiled.rows.length);
        expect(profiled.stats.clauses.length).toBe(2);
        expect(profiled.stats.clauses[0]?.rowsOut).toBeGreaterThanOrEqual(
          profiled.rows.length
        );
        expect(profiled.stats.clauses[0]?.rowsOut).toBeLessThanOrEqual(
          prices.length
        );
        expect(profiled.stats.clauses[1]?.rowsOut).toBe(profiled.rows.length);
        expect(profiled.stats.warnings.length).toBe(0);

        // Disjoint Cartesian join triggers unbound-vars warning
        const cartesian = (yield* run(
          [
            "query",
            ["and", ["item", "?id", "?p"], ["tag", "?t"]],
            { stats: true },
          ],
          safeStdlib,
          { database: db }
        )) as {
          readonly rows: unknown[];
          readonly stats: {
            readonly warnings: readonly { readonly kind: string }[];
          };
        };
        expect(cartesian.rows.length).toBe(prices.length * 2);
        expect(
          cartesian.stats.warnings.some((w) => w.kind === "unbound-vars")
        ).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "db/pull projects forward/reverse FKs, aliases, defaults, limits, and terminates safely on cycles",
    {
      chainLen: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 8 }))
      ),
      limitVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
    },
    ({ chainLen, limitVal }) =>
      Effect.gen(function* () {
        const nodes = Array.from({ length: chainLen }, (_, i) => [
          "node",
          `n${i}`,
          `label-${i}`,
        ]);
        const edges = Array.from({ length: chainLen }, (_, i) => [
          "next_node",
          `n${i}`,
          `n${(i + 1) % chainLen}`,
        ]);
        const children = Array.from({ length: 4 }, (_, i) => [
          "child",
          `c${i}`,
          "n0",
          i,
        ]);

        const pulled = (yield* run(
          [
            "begin",
            ["relation", "node", ["id", "name"], { key: "id" }],
            [
              "relation",
              "next_node",
              ["from_id", "to_id"],
              {
                references: {
                  from_id: ["node", "id"],
                  to_id: ["node", "id"],
                },
              },
            ],
            [
              "relation",
              "child",
              ["cid", "parent_id", "ord"],
              { key: "cid", references: { parent_id: ["node", "id"] } },
            ],
            ["fact", ...nodes],
            ["fact", ...edges],
            ["fact", ...children],
            [
              "db/pull",
              "node",
              "n0",
              [
                "quote",
                [
                  { as: "title", attr: "name" },
                  { attr: "x", default: "fallback", ref: "_missing" },
                  {
                    as: "kids",
                    limit: limitVal,
                    pattern: ["cid"],
                    ref: "_child",
                  },
                  {
                    pattern: ["id", { depth: "...", ref: "next_node" }],
                    ref: "next_node",
                  },
                ],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(pulled.title).toBe("label-0");
        expect(pulled.missing).toBe("fallback");
        expect((pulled.kids as unknown[]).length).toBe(Math.min(4, limitVal));

        // Walk the cyclic chain — must visit all chainLen - 1 successors and stop before repeating n0
        let depth = 0;
        let cur = pulled.next_node as readonly Record<string, unknown>[];
        while (cur.length > 0) {
          depth += 1;
          expect(cur[0]?.id).toBe(`n${depth}`);
          cur = cur[0]?.next_node as readonly Record<string, unknown>[];
        }
        expect(depth).toBe(chainLen - 1);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "reified tx log, history: false, db/as-of, and db/since accurately replay any mutation sequence",
    {
      steps: Arbitrary.array(smallInt, { maxLength: 6, minLength: 2 }),
      cutIndex: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
      ),
    },
    ({ cutIndex, steps }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "begin",
          ["relation", "val", ["k", "v"], { key: "k" }],
          ["relation", "temp", ["k", "v"], { history: false, key: "k" }],
        ]);

        const txIds: number[] = [];
        for (const [i, v] of steps.entries()) {
          yield* journal.commit(
            [
              "begin",
              ["fact", ["val", "only", v]],
              ["fact", ["temp", "only", v]],
            ],
            { meta: { step: i } }
          );
          const log = journal.database.txLog;
          txIds.push(log.at(-1)?.tx ?? 0);
        }

        const chosenIdx = cutIndex % steps.length;
        const cutTx = txIds[chosenIdx] ?? 1;

        const asOfVal = (yield* journal.read([
          "db/as-of",
          cutTx,
          ["lambda", [], ["find", "?v", ["val", "only", "?v"]]],
        ])) as readonly number[];
        expect(asOfVal).toEqual([steps[chosenIdx]]);

        const sinceVals = (yield* journal.read([
          "db/since",
          cutTx,
          ["lambda", [], ["find", "?v", ["val", "only", "?v"]]],
        ])) as readonly number[];
        const lastStep = steps.at(-1);
        const hadLaterChange = steps
          .slice(chosenIdx + 1)
          .some((v, offset) => v !== steps[chosenIdx + offset]);
        if (hadLaterChange && lastStep !== undefined) {
          expect(sinceVals).toEqual([lastStep]);
        } else {
          expect(sinceVals).toEqual([]);
        }

        // `history: false` relation never records in `db/history`
        const tempHist = (yield* journal.read([
          "db/history",
          "temp",
        ])) as readonly unknown[];
        expect(tempHist.length).toBe(0);

        // `history: false` persists across saveDatabase/loadDatabase round-trip
        const saved = yield* saveDatabase(journal.database);
        const reloaded = yield* loadDatabase(saved, safeStdlib);
        expect(reloaded.relations.get("temp")?.history).toBe(false);

        // Reopened journal preserves transaction meta in db/tx-log
        const reopened = yield* openJournal(store, safeStdlib);
        const reopenedLog = (yield* reopened.read(["db/tx-log"])) as readonly {
          readonly meta?: Record<string, unknown>;
        }[];
        expect(reopenedLog.some((r) => r.meta?.step === 0)).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "db/filter isolates predicate-filtered views across queries, rules, and db/pull without mutating the DB",
    {
      values: Arbitrary.array(smallInt, { maxLength: 10, minLength: 2 }),
      threshold: smallInt,
    },
    ({ threshold, values }) =>
      Effect.gen(function* () {
        const facts = values.map((v, i) => ["entry", `e${i}`, v]);
        const result = (yield* run(
          [
            "begin",
            ["relation", "entry", ["id", "v"], { key: "id" }],
            ["relation", "high", ["id"]],
            ["rule", ["high", "?id"], ["entry", "?id", "?_"]],
            ["fact", ...facts],
            [
              "define",
              "filtered_ids",
              [
                "db/filter",
                [
                  "lambda",
                  ["d"],
                  [
                    "number/greaterThanOrEqualTo",
                    ["array/at", ["object/get", "d", "tuple"], 1],
                    threshold,
                  ],
                ],
                ["lambda", [], ["find", "?id", ["high", "?id"]]],
              ],
            ],
            ["define", "all_ids", ["find", "?id", ["high", "?id"]]],
            { all: "all_ids", filtered: "filtered_ids" },
          ],
          safeStdlib
        )) as { readonly all: string[]; readonly filtered: string[] };

        const expectedFiltered = values
          .map((v, i) => ({ id: `e${i}`, v }))
          .filter(({ v }) => v >= threshold)
          .map(({ id }) => id)
          .sort();
        const expectedAll = values.map((_, i) => `e${i}`).sort();
        expect(result.filtered).toEqual(expectedFiltered);
        expect(result.all).toEqual(expectedAll);
      }),
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "audit-preserving physical excision scrubs live facts, txLog, WAL, and checkpoints while retaining ExcisionRecord",
    {
      users: Arbitrary.array(smallPos, { maxLength: 6, minLength: 2 }),
      targetIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
      ),
    },
    ({ targetIdx, users }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "relation",
          "secret",
          ["uid", "token"],
          { key: "uid" },
        ]);

        const uniqueIds = [...new Set(users)].map((u) => `u${u}`);
        for (const uid of uniqueIds) {
          yield* journal.commit(["fact", ["secret", uid, `tok-${uid}`]]);
        }
        const targetUid = uniqueIds[targetIdx % uniqueIds.length] as string;

        const record = yield* journal.excise(
          (d) => d.relation === "secret" && d.tuple[0] === targetUid,
          "GDPR erasure"
        );
        expect(record.id).toBe(1);
        expect(record.reason).toBe("GDPR erasure");
        expect(record.relations).toContain("secret");
        expect(record.excisedCount).toBeGreaterThanOrEqual(2); // live + txLog

        // Scrubbed from live DB, history, and as-of
        const live = (yield* journal.read([
          "find",
          "?u",
          ["secret", "?u", "?_"],
        ])) as readonly string[];
        expect(live).not.toContain(targetUid);
        expect(live.length).toBe(uniqueIds.length - 1);

        const hist = (yield* journal.read([
          "db/history",
          "secret",
        ])) as readonly {
          readonly tuple: readonly unknown[];
        }[];
        expect(hist.some((d) => d.tuple[0] === targetUid)).toBe(false);

        // Audit record persists via db/excisions
        const excisions = (yield* journal.read(["db/excisions"])) as readonly {
          readonly reason?: string;
        }[];
        expect(excisions.length).toBe(1);
        expect(excisions[0]?.reason).toBe("GDPR erasure");

        // Scrubbed from persisted WAL & checkpoints — reopen cannot recover targetUid
        const walAfter = yield* store.readRange(0);
        expect(walAfter.length).toBe(0);
        const reopened = yield* openJournal(store, safeStdlib);
        const reopenedLive = (yield* reopened.read([
          "find",
          "?u",
          ["secret", "?u", "?_"],
        ])) as readonly string[];
        expect(reopenedLive).not.toContain(targetUid);
        expect(reopenedLive.length).toBe(uniqueIds.length - 1);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "db/as-of composed with aggregate/count of find respects per-transaction boundaries identically in plain code and inside rules",
    {
      earlyTargets: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
        ),
        { maxLength: 4, minLength: 1 }
      ),
      lateTargets: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 6, maximum: 10 }))
        ),
        { maxLength: 4, minLength: 1 }
      ),
    },
    ({ earlyTargets, lateTargets }) =>
      Effect.gen(function* () {
        const earlyUnique = [...new Set(earlyTargets)];
        const lateUnique = [...new Set(lateTargets)];
        const expr = [
          "db/as-of",
          1,
          [
            "lambda",
            [],
            ["aggregate/count", ["find", "?y", ["link", 1, "?y"]]],
          ],
        ];
        const result = (yield* run(
          [
            "begin",
            ["relation", "n", ["x"]],
            ["relation", "link", ["from", "to"]],
            ["relation", "counted", ["x", "c"]],
            ["fact", ["n", 1], ...earlyUnique.map((y) => ["link", 1, y])],
            ["fact", ...lateUnique.map((y) => ["link", 1, y])],
            ["rule", ["counted", "?x", expr], ["n", "?x"]],
            {
              plain: expr,
              fromRule: ["find", "?c", ["counted", 1, "?c"]],
              liveCount: ["aggregate/count", ["find", "?y", ["link", 1, "?y"]]],
            },
          ],
          safeStdlib
        )) as {
          readonly fromRule: readonly number[];
          readonly liveCount: number;
          readonly plain: number;
        };

        expect(result.plain).toBe(earlyUnique.length);
        expect(result.fromRule).toEqual([earlyUnique.length]);
        expect(result.liveCount).toBe(earlyUnique.length + lateUnique.length);
      }),
    { arbitrary: { runs: 25 } }
  );
});
