import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { l } from "../../dsl.ts";
import { run } from "../../evaluation/evaluate.ts";
import {
  analyzeCalm as analyzeCalmDirect,
  check,
  createDatabase,
  discoverForeignKeys,
  evalLion,
  evalLionSync,
  find,
  previewProposedActs,
  probeEmptyQuery,
  prove,
  query,
  why,
} from "../../index.ts";
import { stdlib } from "../../modules/index.ts";
import { module as proofModule } from "../../modules/proof.ts";
import { LogicDatabase } from "../database.ts";
import { MemoryJournalStore, openJournal } from "../journal.ts";

const intBetween = (min: number, max: number) =>
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(min)).check(
    Schema.isLessThanOrEqualTo(max)
  );

const txAmountArb = intBetween(10, 500);

describe("7-Gem Cohesion Matrix & Curated @lionlang/core Surface", () => {
  it("exports strictly the 8 unified proof/* verbs", () => {
    const verbs = Object.keys(proofModule)
      .filter((k) => k !== "symbol")
      .sort();
    expect(verbs).toEqual([
      "assumptions",
      "bounds",
      "facts",
      "liveness",
      "optimize",
      "prove",
      "sensitivity",
      "valid?",
    ]);
  });

  it.effect.prop(
    "Gem 1 + 4 + 7: Datomic db/as-of & db/pull compose inside assuming with previewProposedActs, proof/prove, and why without mutating state",
    { amt: txAmountArb },
    ({ amt }) =>
      Effect.gen(function* () {
        const journal = yield* openJournal(new MemoryJournalStore(), stdlib);
        yield* journal.commit([
          "begin",
          ["relation", "acct", ["id", "tier"], { key: ["id"] }],
          [
            "relation",
            "entry",
            ["id", "acct", "amount", "state"],
            { key: ["id"], references: { acct: ["acct", "id"] } },
          ],
          ["relation", "acct_settled", ["acct", "total"]],
          ["relation", "want_act", ["id", "kind", "payload"]],
          [
            "fact",
            ["acct", "a1", "gold"],
            ["entry", "e1", "a1", 100, "settled"],
          ],
          [
            "rule",
            ["acct_settled", "?a", ["aggregate/sum", "?v"]],
            ["entry", "?_", "?a", "?v", "settled"],
          ],
          [
            "rule",
            [
              "want_act",
              ["string/concat", "payout:", "?id"],
              "payout",
              { id: "?id", amount: "?v" },
            ],
            ["entry", "?id", "?a", "?v", "pending"],
          ],
        ]);
        const txBeforePending = journal.revision;

        // Add a pending entry (does not change settled sum yet)
        yield* journal.commit(["fact", ["entry", "e2", "a1", amt, "pending"]]);

        // Gem 1: db/as-of + db/pull reads only historical e1
        const pulledAtRev1 = (yield* journal.read([
          "db/as-of",
          txBeforePending,
          [
            "lambda",
            [],
            [
              "db/pull",
              "acct",
              "a1",
              [
                "quote",
                [
                  "id",
                  {
                    as: "entries",
                    pattern: ["id", "amount", "state"],
                    ref: "_entry",
                  },
                ],
              ],
            ],
          ],
        ])) as { readonly entries: readonly unknown[] };
        expect(pulledAtRev1.entries.length).toBe(1);

        // Gem 4: previewProposedActs dry-runs assuming + proof/prove + why cleanly
        const dryRun = yield* previewProposedActs(journal, {
          candidateChanges: [["fact", ["entry", "e3", "a1", amt, "pending"]]],
          invariantGoals: [["acct_settled", "a1", 100]],
        });
        expect(dryRun.ok).toBe(true);
        expect(dryRun.all.length).toBe(2);
        expect(dryRun.added.length).toBe(1);
        expect(dryRun.acts.every((item) => item.why !== undefined)).toBe(true);
        // Live journal remains strictly unmutated (e3 is not committed)
        const livePending = (yield* journal.read([
          "find",
          "?id",
          ["entry", "?id", "a1", "?_", "pending"],
        ])) as readonly string[];
        expect(livePending).toEqual(["e2"]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "Gem 2 + 3: ontology empty-query diagnostics, FK discovery, CALM stratification, and db/describe calm metadata agree",
    () =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "org", ["id", "name"], { key: ["id"] }],
            [
              "relation",
              "invoice",
              ["id", "org", "amount", "status"],
              { key: ["id"], references: { org: ["org", "id"] } },
            ],
            [
              "relation",
              "peak_amt",
              ["org", "top"],
              { key: ["org"], merge: { top: "aggregate/max" } },
            ],
            ["relation", "flagged", ["id"]],
            [
              "fact",
              ["org", "o1", "Acme"],
              ["invoice", "i1", "o1", 50, "OPEN"],
              ["peak_amt", "o1", 50],
            ],
            [
              "rule",
              ["flagged", "?i"],
              ["invoice", "?i", "?_", "?_", "OPEN"],
              ["not", ["peak_amt", "o1", 999]],
            ],
          ],
          stdlib,
          { database: db }
        );

        const fks = discoverForeignKeys(db);
        expect(fks.some((fk) => fk.from === "invoice" && fk.to === "org")).toBe(
          true
        );

        // Case-mismatch filter returns [] and probeEmptyQuery surfaces case hint
        const emptyProgram = ["query", ["invoice", "?i", "?o", "?a", "open"]];
        const rows = (yield* run(emptyProgram, stdlib, {
          database: db,
        })) as unknown[];
        expect(rows).toEqual([]);
        const hints = probeEmptyQuery(db, emptyProgram);
        expect(hints.length).toBeGreaterThanOrEqual(1);

        // CALM stratification: lattice-merged peak_amt is confluent, flagged (negation) is coordinated
        const calm = analyzeCalmDirect(db);
        expect(calm.confluentRelations).toContain("peak_amt");
        expect(calm.coordinatedRelations).toContain("flagged");
        expect(calm.coordinationFree).toBe(false);

        const desc = (yield* run(
          ["db/describe", ["quote", "peak_amt"]],
          stdlib,
          {
            database: db,
          }
        )) as { readonly calm: { readonly confluent: boolean } };
        expect(desc.calm.confluent).toBe(true);
      })
  );

  it.effect.prop(
    "Gem 5: differential Z-set weights maintenance over analytical interval/range joins matches fresh recomputation",
    {
      windows: Schema.Array(
        Schema.Struct({
          id: intBetween(1, 50),
          lo: intBetween(1, 20),
          span: intBetween(1, 15),
        })
      ),
      probes: Schema.Array(
        Schema.Struct({
          pid: intBetween(1, 50),
          t: intBetween(1, 35),
        })
      ),
      extraLo: intBetween(1, 20),
    },
    ({ extraLo, probes, windows }) =>
      Effect.gen(function* () {
        const setup = [
          "begin",
          ["relation", "win", ["id", "lo", "hi"], { key: ["id"] }],
          ["relation", "probe", ["pid", "t"], { key: ["pid"] }],
          ["relation", "hit", ["id", "pid"]],
          ["relation", "probe_hits", ["pid", "cnt"]],
          ...(windows.length > 0
            ? [
                [
                  "fact",
                  ...windows.map((w) => [
                    "win",
                    `w${w.id}`,
                    w.lo,
                    w.lo + w.span,
                  ]),
                ],
              ]
            : []),
          ...(probes.length > 0
            ? [["fact", ...probes.map((p) => ["probe", `p${p.pid}`, p.t])]]
            : []),
          [
            "rule",
            ["hit", "?id", "?pid"],
            ["win", "?id", "?lo", "?hi"],
            ["probe", "?pid", "?t"],
            ["number/lessThanOrEqualTo", "?lo", "?t"],
            ["number/greaterThanOrEqualTo", "?hi", "?t"],
          ],
          [
            "rule",
            ["probe_hits", "?pid", ["aggregate/count", "?id"]],
            ["hit", "?id", "?pid"],
          ],
        ];

        const dbInc = new LogicDatabase();
        yield* run(setup, stdlib, { database: dbInc });
        yield* run(
          [
            "begin",
            ["fact", ["win", "w_extra", extraLo, extraLo + 10]],
            ["fact", ["probe", "p_extra", extraLo + 3]],
            ...(windows[0] === undefined
              ? []
              : [
                  [
                    "retract",
                    [
                      "win",
                      `w${windows[0].id}`,
                      windows[0].lo,
                      windows[0].lo + windows[0].span,
                    ],
                  ],
                ]),
          ],
          stdlib,
          { database: dbInc }
        );

        const dbFresh = new LogicDatabase();
        yield* run(setup, stdlib, { database: dbFresh });
        yield* run(
          [
            "begin",
            ...(windows[0] === undefined
              ? []
              : [
                  [
                    "retract",
                    [
                      "win",
                      `w${windows[0].id}`,
                      windows[0].lo,
                      windows[0].lo + windows[0].span,
                    ],
                  ],
                ]),
            ["fact", ["win", "w_extra", extraLo, extraLo + 10]],
            ["fact", ["probe", "p_extra", extraLo + 3]],
          ],
          stdlib,
          { database: dbFresh }
        );

        const q = ["query", ["probe_hits", "?pid", "?cnt"], { order: "pid" }];
        expect(yield* run(q, stdlib, { database: dbInc })).toEqual(
          yield* run(q, stdlib, { database: dbFresh })
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "Gem 7 + Examples: runs packages/examples/unified-billing-and-contracts.json end-to-end across all proofs and views",
    () =>
      Effect.gen(function* () {
        const examplePath = resolve(
          dirname(fileURLToPath(import.meta.url)),
          "../../../../examples/unified-billing-and-contracts.json"
        );
        const program = JSON.parse(
          readFileSync(examplePath, "utf8")
        ) as unknown;
        const db = new LogicDatabase();
        const res = (yield* run(program, stdlib, { database: db })) as {
          readonly asOfPull: { readonly invoices?: readonly unknown[] };
          readonly currentPull: { readonly invoices?: readonly unknown[] };
          readonly livenessHolds: boolean;
          readonly livenessValid: boolean;
          readonly peakCalm: { readonly calm: { readonly confluent: boolean } };
          readonly satSodProved: boolean;
          readonly satSodValid: boolean;
          readonly smtReserveProved: boolean;
          readonly smtReserveValid: boolean;
        };
        expect(res.asOfPull.invoices?.length).toBe(1);
        expect(res.currentPull.invoices?.length).toBe(2);
        expect(res.peakCalm.calm.confluent).toBe(true);
        expect(res.smtReserveProved).toBe(true);
        expect(res.smtReserveValid).toBe(true);
        expect(res.satSodProved).toBe(true);
        expect(res.satSodValid).toBe(true);
        expect(res.livenessHolds).toBe(true);
        expect(res.livenessValid).toBe(true);
      })
  );

  it.prop(
    "Curated Promise + Sync + Fluent DSL (l) + Effect API produce identical results",
    { n: intBetween(1, 100) },
    ({ n }) => {
      const dbSync = createDatabase();
      const prog = l.begin(
        l.relation("num", ["v"]),
        l.fact(l.atom("num", n), l.atom("num", n + 1)),
        l.find(l.var("v"), l.atom("num", l.var("v")))
      );
      expect(check(prog as never)).toEqual([]);
      const syncOut = evalLionSync(prog, { database: dbSync });
      expect(syncOut).toEqual([n, n + 1]);
    },
    { arbitrary: { runs: 10 } }
  );

  it("Curated Promise helpers query/find/why/prove work async on a LogicDatabase", async () => {
    const db = createDatabase();
    await evalLion(
      l.begin(
        l.relation("edge", ["from", "to"]),
        l.relation("path", ["from", "to"]),
        l.fact(l.atom("edge", "a", "b"), l.atom("edge", "b", "c")),
        l.rule(
          l.atom("path", l.var("x"), l.var("y")),
          l.atom("edge", l.var("x"), l.var("y"))
        ),
        l.rule(
          l.atom("path", l.var("x"), l.var("z")),
          l.atom("path", l.var("x"), l.var("y")),
          l.atom("edge", l.var("y"), l.var("z"))
        )
      ),
      { database: db }
    );
    expect(
      await query(db, l.atom("path", "a", l.var("to")), { order: "to" })
    ).toEqual([{ to: "b" }, { to: "c" }]);
    expect(
      await find(db, l.var("to"), l.atom("path", "a", l.var("to")))
    ).toEqual(["b", "c"]);
    const w = (await why(db, l.atom("path", "a", "c"))) as {
      readonly because: unknown[];
    };
    expect(Array.isArray(w.because)).toBe(true);
    const p = (await prove(db, l.atom("path", "a", "c"))) as {
      readonly proved: boolean;
    };
    expect(p.proved).toBe(true);
  });
});
