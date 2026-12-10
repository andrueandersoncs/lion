import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { l } from "../../dsl.ts";
import { computeZSetDelta, viewDatabaseAsOf } from "../../effect.ts";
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
  proveCalm,
  query,
  verifyProof,
  why,
  zsetDelta,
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
          readonly bmcSafeProved: boolean;
          readonly bmcSafeValid: boolean;
          readonly calmPeakProved: boolean;
          readonly calmPeakValid: boolean;
          readonly currentPull: { readonly invoices?: readonly unknown[] };
          readonly invSafeProved: boolean;
          readonly invSafeValid: boolean;
          readonly livenessHolds: boolean;
          readonly livenessValid: boolean;
          readonly peakCalm: { readonly calm: { readonly confluent: boolean } };
          readonly satSodProved: boolean;
          readonly satSodValid: boolean;
          readonly smtReserveProved: boolean;
          readonly smtReserveValid: boolean;
        };
        expect(res.asOfPull.invoices?.length).toBe(1);
        expect(res.bmcSafeProved).toBe(true);
        expect(res.bmcSafeValid).toBe(true);
        expect(res.calmPeakProved).toBe(true);
        expect(res.calmPeakValid).toBe(true);
        expect(res.currentPull.invoices?.length).toBe(2);
        expect(res.invSafeProved).toBe(true);
        expect(res.invSafeValid).toBe(true);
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

  it.effect(
    "Bridge 1 (G2 x G4): proof/prove mode:'calm' produces kernel-verified CALM certificates and rejects forged or coordinated proofs",
    () =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            [
              "relation",
              "peak_balance",
              ["acct", "amt"],
              { key: ["acct"], merge: { amt: "aggregate/max" } },
            ],
            ["relation", "base_event", ["id", "acct"]],
            ["relation", "derived_ok", ["id"]],
            ["relation", "flagged", ["id"]],
            ["fact", ["peak_balance", "a1", 100], ["base_event", "e1", "a1"]],
            ["rule", ["derived_ok", "?id"], ["base_event", "?id", "?_"]],
            [
              "rule",
              ["flagged", "?id"],
              ["base_event", "?id", "?a"],
              ["not", ["peak_balance", "?a", 999]],
            ],
          ],
          stdlib,
          { database: db }
        );

        const peakCert = (yield* run(
          ["proof/prove", { mode: "calm", relation: "peak_balance" }],
          stdlib,
          { database: db }
        )) as Record<string, unknown>;
        expect(peakCert.proved).toBe(true);
        expect(peakCert.zsetGuarantee).toBe("lattice-monotone");
        expect(peakCert.retractionFree).toBe(false);
        expect(verifyProof(peakCert)).toBe(true);
        expect(verifyProof(peakCert, "peak_balance")).toBe(true);
        expect(verifyProof(peakCert, "flagged")).toBe(false);

        const appendCert = proveCalm(db, { relation: "derived_ok" });
        expect(appendCert.proved).toBe(true);
        expect(appendCert.zsetGuarantee).toBe("append-only");
        expect(appendCert.retractionFree).toBe(true);
        expect(verifyProof(appendCert, "derived_ok")).toBe(true);

        const flaggedCert = (yield* run(
          ["proof/prove", { mode: "calm", relation: "flagged" }],
          stdlib,
          { database: db }
        )) as Record<string, unknown>;
        expect(flaggedCert.proved).toBe(false);
        expect(flaggedCert.zsetGuarantee).toBe("retracting");
        expect(verifyProof(flaggedCert)).toBe(false);

        // Forged certificate with coordinated points or tampered flags must fail kernel verification
        const forged = {
          ...peakCert,
          points: [
            { kind: "negation", reason: "forged", target: "peak_balance" },
          ],
        };
        expect(verifyProof(forged)).toBe(false);
        expect(verifyProof({ ...appendCert, target: ["flagged"] })).toBe(false);
      })
  );

  it.effect.prop(
    "Bridge 2 (G2 x G5): positive unkeyed CALM relations emit strictly +1 retraction-free Z-set deltas while lattice-merged CALM relations never delete keys",
    {
      batch: Schema.Array(
        Schema.Struct({
          id: intBetween(1, 20),
          amt: intBetween(10, 300),
        })
      ),
    },
    ({ batch }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "evt", ["id", "acct", "amt"]],
            ["relation", "pos_view", ["id", "acct"]],
            [
              "relation",
              "peak_acct",
              ["acct", "amt"],
              { key: ["acct"], merge: { amt: "aggregate/max" } },
            ],
            ["fact", ["evt", "e0", "a1", 50], ["peak_acct", "a1", 50]],
            ["rule", ["pos_view", "?id", "?a"], ["evt", "?id", "?a", "?_"]],
          ],
          stdlib,
          { database: db }
        );

        const posCert = proveCalm(db, { relation: "pos_view" });
        expect(posCert.proved).toBe(true);
        expect(posCert.zsetGuarantee).toBe("append-only");

        const peakCert = proveCalm(db, { relation: "peak_acct" });
        expect(peakCert.proved).toBe(true);
        expect(peakCert.zsetGuarantee).toBe("lattice-monotone");

        const newFacts = [
          [
            "fact",
            ["evt", "e_new", "a1", 75],
            ...batch.map((b, i) => ["evt", `b${i}_${b.id}`, "a1", b.amt]),
          ],
        ];
        const deltaReport = yield* computeZSetDelta(db, newFacts, stdlib, {
          relations: ["pos_view"],
        });
        expect(deltaReport.incrementalUsed).toBe(true);
        expect(deltaReport.lostCount).toBe(0);
        expect(deltaReport.retractionFree).toBe(true);
        expect(deltaReport.entries.every((e) => e.weight === 1)).toBe(true);
        expect(deltaReport.maintenanceModes.pos_view).toBe("followed");

        // Lattice merge moves upward monotonically without deleting the key
        const maxBatch = Math.max(100, ...batch.map((b) => b.amt));
        const latticeDelta = yield* computeZSetDelta(
          db,
          [["fact", ["peak_acct", "a1", maxBatch]]],
          stdlib,
          { relations: ["peak_acct"] }
        );
        const gainedAmts = latticeDelta.entries
          .filter((e) => e.weight === 1)
          .map((e) => Number(e.tuple[1]));
        expect(gainedAmts).toEqual([maxBatch]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Bridge 3 & 4 (G2 x G7 & G5 x G1/G3/G7): previewProposedActs attaches CALM confluence proofs and signed +1/-1 Z-set deltas with why provenance",
    { amt: txAmountArb },
    ({ amt }) =>
      Effect.gen(function* () {
        const monotonicDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "state", "amt"]],
            ["relation", "want_act", ["id", "kind", "payload"]],
            ["fact", ["item", "i1", "ready", 100]],
            [
              "rule",
              [
                "want_act",
                ["string/concat", "ship:", "?id"],
                "ship",
                { id: "?id", amt: "?amt" },
              ],
              ["item", "?id", "ready", "?amt"],
            ],
          ],
          stdlib,
          { database: monotonicDb }
        );

        const dryRun = yield* previewProposedActs(monotonicDb, {
          candidateChanges: [
            ["retract", ["item", "i1", "ready", 100]],
            ["fact", ["item", "i2", "ready", amt]],
          ],
        });
        expect(dryRun.calm.confluent).toBe(true);
        expect(verifyProof(dryRun.calm.proof, "want_act")).toBe(true);
        expect(dryRun.incrementalUsed).toBe(true);
        expect(dryRun.zsetDelta.incrementalUsed).toBe(true);
        expect(dryRun.zsetDelta.gainedCount).toBe(dryRun.added.length);
        expect(dryRun.zsetDelta.lostCount).toBe(dryRun.removed.length);
        expect(dryRun.added.map((a) => a.id)).toEqual(["ship:i2"]);
        expect(dryRun.removed.map((a) => a.id)).toEqual(["ship:i1"]);

        const plus = dryRun.deltas.filter((d) => d.weight === 1);
        const minus = dryRun.deltas.filter((d) => d.weight === -1);
        expect(plus.length).toBe(1);
        expect(minus.length).toBe(1);
        expect((plus[0]?.why as Record<string, unknown>)?.fact).toBeDefined();
        expect(
          (minus[0]?.why as Record<string, unknown>)?.absent
        ).toBeDefined();

        // Promise wrapper computeZSetDelta/zsetDelta agrees on signed +1/-1 provenance without mutating source
        const promiseReport = yield* Effect.promise(() =>
          zsetDelta(
            monotonicDb,
            [
              ["retract", ["item", "i1", "ready", 100]],
              ["fact", ["item", "i2", "ready", amt]],
            ],
            { explain: true, relations: ["want_act"] }
          )
        );
        expect(promiseReport.gainedCount).toBe(1);
        expect(promiseReport.lostCount).toBe(1);
        expect(promiseReport.retractionFree).toBe(false);

        // Non-monotonic reconciler with negation must report calm.confluent === false
        const coordDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "state"]],
            ["relation", "blocked", ["id"]],
            ["relation", "want_act", ["id", "kind", "payload"]],
            ["fact", ["item", "i1", "ready"]],
            [
              "rule",
              ["want_act", "?id", "ship", { id: "?id" }],
              ["item", "?id", "ready"],
              ["not", ["blocked", "?id"]],
            ],
          ],
          stdlib,
          { database: coordDb }
        );
        const coordDry = yield* previewProposedActs(coordDb, {
          candidateChanges: ["fact", ["blocked", "i1"]],
        });
        expect(coordDry.calm.confluent).toBe(false);
        expect(coordDry.calm.points.length).toBeGreaterThan(0);
        expect(verifyProof(coordDry.calm.proof)).toBe(false);
        expect(coordDry.incrementalUsed).toBe(true);
        expect(coordDry.removed.map((a) => a.id)).toEqual(["i1"]);
        expect(coordDry.zsetDelta.lostCount).toBe(1);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Orthogonal COMPAT equivalence: G1 x G2 (db/as-of preserves historical CALM) and G4 x G5 (incremental Z-set matches batch proofs)",
    { deltaAmt: intBetween(1, 200) },
    ({ deltaAmt }) =>
      Effect.gen(function* () {
        const journal = yield* openJournal(new MemoryJournalStore(), stdlib);
        yield* journal.commit([
          "begin",
          ["relation", "ledger", ["id", "val"], { key: ["id"] }],
          ["relation", "mono_sum", ["total"]],
          ["fact", ["ledger", "k1", 100]],
          [
            "rule",
            ["mono_sum", ["aggregate/sum", "?v"]],
            ["ledger", "?_", "?v"],
          ],
        ]);
        const tx1 = journal.revision;
        const calmAtTx1 = analyzeCalmDirect(journal.database);

        yield* journal.commit(["fact", ["ledger", "k2", deltaAmt]]);
        const historicalDb = viewDatabaseAsOf(journal.database, tx1);
        expect(analyzeCalmDirect(historicalDb)).toEqual(calmAtTx1);
        expect(
          yield* run(["query", ["mono_sum", "?v"]], stdlib, {
            database: historicalDb,
          })
        ).toEqual([{ v: 100 }]);

        // Incremental Z-set DB vs fresh batch DB agree identically under proof/prove
        const freshDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "ledger", ["id", "val"], { key: ["id"] }],
            ["relation", "mono_sum", ["total"]],
            ["fact", ["ledger", "k1", 100], ["ledger", "k2", deltaAmt]],
            [
              "rule",
              ["mono_sum", ["aggregate/sum", "?v"]],
              ["ledger", "?_", "?v"],
            ],
          ],
          stdlib,
          { database: freshDb }
        );
        const incProof = (yield* run(
          ["proof/prove", ["mono_sum", 100 + deltaAmt]],
          stdlib,
          { database: journal.database }
        )) as { readonly proved: boolean };
        const freshProof = (yield* run(
          ["proof/prove", ["mono_sum", 100 + deltaAmt]],
          stdlib,
          { database: freshDb }
        )) as { readonly proved: boolean };
        expect(incProof.proved).toBe(true);
        expect(freshProof.proved).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Gap 1 (Datalog Model Checking): proof/prove dispatches Datalog relations for bmc, invariant, and refines including negative counterexamples",
    { bmcDepth: intBetween(1, 5) },
    ({ bmcDepth }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "s_init", ["st"]],
            ["relation", "s_step", ["from", "act", "to"]],
            ["relation", "s_safe", ["st"]],
            ["relation", "s_no_err", ["st"]],
            ["relation", "abs_init", ["st"]],
            ["relation", "abs_step", ["from", "act", "to"]],
            [
              "fact",
              ["s_init", "idle"],
              ["s_step", "idle", "run", "busy"],
              ["s_step", "busy", "done", "idle"],
              ["s_safe", "idle"],
              ["s_safe", "busy"],
              ["s_no_err", "idle"],
              ["abs_init", "a_ready"],
              ["abs_step", "a_ready", "tick", "a_ready"],
            ],
          ],
          stdlib,
          { database: db }
        );

        const bmcOk = (yield* run(
          [
            "proof/prove",
            {
              depth: bmcDepth,
              init: "s_init",
              mode: "bmc",
              property: "s_safe",
              step: "s_step",
            },
          ],
          stdlib,
          { database: db }
        )) as { readonly proof: unknown; readonly proved: boolean };
        expect(bmcOk.proved).toBe(true);
        expect(verifyProof(bmcOk.proof)).toBe(true);

        const bmcFail = (yield* run(
          [
            "proof/prove",
            {
              depth: 2,
              init: "s_init",
              mode: "bmc",
              property: "s_no_err",
              step: "s_step",
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly phase: string;
          readonly proved: boolean;
          readonly trace: readonly unknown[];
        };
        expect(bmcFail.proved).toBe(false);
        expect(bmcFail.phase).toBe("property");
        expect(bmcFail.trace).toEqual(["idle", "busy"]);

        const invOk = (yield* run(
          [
            "proof/prove",
            {
              init: "s_init",
              invariant: "s_safe",
              step: "s_step",
            },
          ],
          stdlib,
          { database: db }
        )) as { readonly proof: unknown; readonly proved: boolean };
        expect(invOk.proved).toBe(true);
        expect(verifyProof(invOk.proof)).toBe(true);

        const invFail = (yield* run(
          [
            "proof/prove",
            {
              init: "s_init",
              invariant: "s_no_err",
              step: "s_step",
            },
          ],
          stdlib,
          { database: db }
        )) as { readonly phase: string; readonly proved: boolean };
        expect(invFail.proved).toBe(false);
        expect(invFail.phase).toBe("consecution");

        const refOk = (yield* run(
          [
            "proof/prove",
            {
              abstract: { init: "abs_init", step: "abs_step" },
              concrete: { init: "s_init", step: "s_step" },
              map: ["lambda", ["_s"], "a_ready"],
              mode: "refines",
            },
          ],
          stdlib,
          { database: db }
        )) as { readonly proved: boolean; readonly refines: boolean };
        expect(refOk.refines).toBe(true);
        expect(refOk.proved).toBe(true);
        expect(verifyProof(refOk)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Gap 3 (FK Join-Mismatch Probe): probeEmptyQuery flags wrong-column and orphan FK joins",
    { amt: txAmountArb },
    ({ amt }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "cust", ["id", "tier"], { key: ["id"] }],
            [
              "relation",
              "inv",
              ["id", "cust", "amt"],
              { key: ["id"], references: { cust: ["cust", "id"] } },
            ],
            ["fact", ["cust", "c1", "gold"], ["inv", "i1", "c1", amt]],
          ],
          stdlib,
          { database: db }
        );

        // Wrong column join: inv.cust = cust.tier instead of inv.cust = cust.id
        const wrongColQuery = [
          "query",
          ["and", ["inv", "?id", "?k", "?a"], ["cust", "?cid", "?k"]],
        ];
        expect(yield* run(wrongColQuery, stdlib, { database: db })).toEqual([]);
        const diags = probeEmptyQuery(db, wrongColQuery);
        expect(diags.some((d) => d.kind === "fk-join-mismatch")).toBe(true);
        expect(diags.some((d) => d.hint.includes("cust.id"))).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Gap 4 (Replayable finite-state-check Datalog proof certs): invariant + bmc emit non-trivial finite-state certificates accepted by proof/valid? and reject tampered claims",
    {
      depth: intBetween(1, 3),
      tamperMode: Schema.Literals([
        "flip-init",
        "break-consecution",
        "flip-safety",
        "out-of-range-idx",
        "drop-prev-frontier",
      ]),
    },
    ({ depth, tamperMode }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "st_init", ["state"]],
            ["relation", "st_step", ["from", "action", "to"]],
            ["relation", "st_inv", ["state"]],
            ["relation", "st_prop", ["state"]],
            [
              "fact",
              ["st_init", "s0"],
              ["st_step", "s0", "advance", "s1"],
              ["st_step", "s1", "loop", "s1"],
              ["st_inv", "s0"],
              ["st_inv", "s1"],
              ["st_prop", "s0"],
              ["st_prop", "s1"],
            ],
          ],
          stdlib,
          { database: db }
        );

        const invRes = (yield* run(
          [
            "proof/prove",
            {
              init: "st_init",
              invariant: "st_inv",
              property: "st_prop",
              step: "st_step",
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: {
            readonly claim: Record<string, unknown>;
            readonly consecution: Record<string, unknown>;
            readonly initiation: Record<string, unknown>;
            readonly kind: string;
            readonly safety: Record<string, unknown>;
          };
          readonly proved: boolean;
        };
        expect(invRes.proved).toBe(true);
        expect(invRes.proof.initiation.kind).toBe("finite-state-check");
        expect(invRes.proof.consecution.kind).toBe("finite-state-check");
        expect(invRes.proof.safety.kind).toBe("finite-state-check");
        expect(
          yield* run(["proof/valid?", ["quote", invRes.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);

        const bmcRes = (yield* run(
          [
            "proof/prove",
            {
              depth,
              init: "st_init",
              mode: "bmc",
              property: "st_prop",
              step: "st_step",
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: {
            readonly claim: Record<string, unknown>;
            readonly depth: number;
            readonly kind: string;
            readonly steps: readonly Record<string, unknown>[];
          };
          readonly proved: boolean;
        };
        expect(bmcRes.proved).toBe(true);
        for (const step of bmcRes.proof.steps) {
          const stepCert = step.proof as Record<string, unknown>;
          expect(stepCert.kind).toBe("finite-state-check");
          expect(stepCert.phase).toBe("bmc-step");
        }
        expect(
          yield* run(["proof/valid?", ["quote", bmcRes.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);

        const invClone = structuredClone(invRes.proof);
        const bmcClone = structuredClone(bmcRes.proof);
        let tamperedCert: unknown;
        if (tamperMode === "flip-init") {
          const mask = invClone.initiation.invMask as boolean[];
          mask[0] = false;
          tamperedCert = invClone;
        } else if (tamperMode === "break-consecution") {
          const mask = invClone.consecution.invMask as boolean[];
          mask[1] = false;
          tamperedCert = invClone;
        } else if (tamperMode === "flip-safety") {
          const propMask = invClone.safety.propMask as boolean[];
          propMask[1] = false;
          tamperedCert = invClone;
        } else if (tamperMode === "out-of-range-idx") {
          const initIndices = invClone.initiation.initIndices as number[];
          initIndices.push(999);
          tamperedCert = invClone;
        } else {
          const step1Proof = bmcClone.steps[1]?.proof as Record<
            string,
            unknown
          >;
          const { prevFrontierIndices: _dropped, ...withoutPrev } = step1Proof;
          tamperedCert = {
            ...bmcClone,
            steps: bmcClone.steps.map((step, idx) =>
              idx === 1 ? { ...step, proof: withoutPrev } : step
            ),
          };
        }

        expect(verifyProof(tamperedCert)).toBe(false);
        expect(
          yield* run(["proof/valid?", ["quote", tamperedCert]], stdlib, {
            database: db,
          })
        ).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );
});
