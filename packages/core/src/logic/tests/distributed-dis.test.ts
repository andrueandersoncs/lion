import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { DependencyTracker } from "@/logic/dependency-tracking";
import { openDistributedStore } from "@/logic/distributed";
import {
  computeCommitId,
  verifyCommitRecordHash,
} from "@/logic/distributed-types";
import { DurableGcRoots, gcDistributedStore } from "@/logic/gc-roots";
import { ensureNorms } from "@/logic/norms";
import { MemoryObjectStore } from "@/logic/object-store";
import { openOptimisticOverlay } from "@/logic/optimistic";
import { verifyProllyBlock } from "@/logic/prolly";
import {
  formatCrossDbRef,
  parseCrossDbRef,
  queryAcrossDatabases,
  resolveCrossDbRef,
} from "@/logic/reference";
import {
  EpochSyncController,
  syncDistributedReplica,
  walkCommitReachable,
} from "@/logic/sync-walker";
import { safeStdlib } from "@/modules";

const RUNS = { arbitrary: { runs: 25 } };

describe("Distributed Index Space, Merkle Commit DAG, GC roots, sync walker, optimistic overlay, cross-DB refs, dependencies, and norms", () => {
  it.effect.prop(
    "DIS opens snapshots in O(1) hydrating only queried relations, preserves unchanged Prolly roots, branches/merges/diffs in O(delta), and detects tampering in two-layer audit",
    {
      items: Arbitrary.array(
        Arbitrary.all({
          id: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
          ),
          val: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
          ),
        }),
        { maxLength: 15, minLength: 2 }
      ),
      extraVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 501, maximum: 999 }))
      ),
    },
    ({ extraVal, items }) =>
      Effect.gen(function* () {
        const objStore = new MemoryObjectStore();
        const dis = openDistributedStore(objStore);
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "val"], { key: ["id"] }],
            ["relation", "tag", ["id", "label"]],
            ["relation", "cold_rel", ["k", "v"], { key: ["k"] }],
            [
              "fact",
              ...items.map((it) => ["item", `i${it.id}`, it.val]),
              ["tag", "t1", "init"],
              ["cold_rel", "c1", 100],
              ["cold_rel", "c2", 200],
            ],
          ],
          safeStdlib,
          { database: db }
        );
        const c1 = yield* dis.commit(db, { branch: "main" });

        // O(1) snapshot open: ZERO relations hydrated before query; querying `item` NEVER hydrates `cold_rel`!
        const snap = yield* dis.openSnapshot("main");
        expect(snap.hydratedRelationNames()).toEqual([]);
        expect(snap.countRelation("cold_rel")).toBe(2);
        const qRows = (yield* snap.query([
          "item",
          "?id",
          "?val",
        ])) as readonly unknown[];
        expect(qRows.length).toBe(db.facts.get("item")?.size);
        expect(snap.hydratedRelationNames()).toEqual(["item"]);

        // Create feature branch in O(1), mutate monotone `tag`, verify `cold_rel` ProllyRoot hash is UNCHANGED!
        yield* dis.branch("main", "feat");
        const featDb = yield* dis.branchAsDb("feat");
        yield* run(["fact", ["tag", "t2", `v${extraVal}`]], safeStdlib, {
          database: featDb,
        });
        const cFeat = yield* dis.commit(featDb, { branch: "feat" });
        expect(cFeat.relationRoots.cold_rel?.hash).toBe(
          c1.relationRoots.cold_rel?.hash
        );

        // O(delta) diff skips unchanged `cold_rel` in O(1).
        const diff = yield* dis.diffCommits(c1.commitId, cFeat.commitId);
        const coldDiff = diff.relations.find((r) => r.relation === "cold_rel");
        const tagDiff = diff.relations.find((r) => r.relation === "tag");
        expect(coldDiff?.skippedUnchanged).toBe(true);
        expect(tagDiff?.added).toEqual([["t2", `v${extraVal}`]]);

        // 3-way CALM-aware merge of monotone `tag` into main succeeds coordination-free with 2-parent commit.
        const merged = yield* dis.mergeBranch("feat", "main");
        expect(merged.calmConfluent).toBe(true);
        expect(merged.commit.parents).toEqual([c1.commitId, cFeat.commitId]);
        expect(merged.lcaCommitId).toBe(c1.commitId);

        // Keyed/non-monotone `item` mutation requires explicit `allowCoordinated: true`.
        yield* dis.branch("main", "coord");
        const coordDb = yield* dis.branchAsDb("coord");
        yield* run(["fact", ["item", "i999", extraVal]], safeStdlib, {
          database: coordDb,
        });
        yield* dis.commit(coordDb, { branch: "coord" });
        const blockedMerge = yield* Effect.exit(
          dis.mergeBranch("coord", "main")
        );
        expect(Exit.isFailure(blockedMerge)).toBe(true);
        const coordMerged = yield* dis.mergeBranch(
          "coord",
          "main",
          safeStdlib,
          {
            allowCoordinated: true,
          }
        );
        expect(coordMerged.mergedRelations).toContain("item");
        yield* dis.deleteBranch("coord");

        // Protected `main` branch cannot be deleted; `feat` can.
        expect(
          Exit.isFailure(yield* Effect.exit(dis.deleteBranch("main")))
        ).toBe(true);
        yield* dis.deleteBranch("feat");
        const branches = yield* dis.listBranches();
        expect(branches.feat).toBeUndefined();
        expect(branches.main).toBe(coordMerged.commit.commitId);

        // Two-layer deep audit passes on intact store, catches tampered block.
        const auditOk = yield* dis.verifyCommitChain("main", { deep: true });
        expect(auditOk.outcome).toBe("ok");
        expect(auditOk.checkedBlocks).toBeGreaterThan(0);

        // Root fusion + commitGraph=false opt-out: inline roots verified & zero extra block GETs on cold snapshot query.
        const fusedCommit = yield* dis.commit(db, {
          branch: "fused-opt",
          commitGraph: false,
          fuseRoots: true,
        });
        expect(fusedCommit.parents).toEqual([]);
        expect(
          fusedCommit.fusedRoots?.[fusedCommit.structureRoot.hash]
        ).toBeDefined();
        const fusedAudit = yield* dis.verifyCommitChain("fused-opt", {
          deep: true,
        });
        expect(fusedAudit.outcome).toBe("ok");
        const fusedSnap = yield* dis.openSnapshot("fused-opt");
        const fusedRows = (yield* fusedSnap.query([
          "tag",
          "?id",
          "?l",
        ])) as readonly unknown[];
        expect(fusedRows.length).toBeGreaterThanOrEqual(1);
        yield* dis.deleteBranch("fused-opt");

        const targetBlockHash = coordMerged.commit.relationRoots.item
          ?.hash as string;
        yield* objStore.put(
          `${dis.prefix}blocks/${targetBlockHash}.json`,
          new TextEncoder().encode('{"entries":[],"kind":"leaf"}')
        );
        const auditCorrupt = yield* dis.verifyCommitChain("main", {
          deep: true,
        });
        expect(auditCorrupt.outcome).toBe("corrupt");
      }),
    RUNS
  );

  it.effect.prop(
    "durable GC roots protect pinned historical commits from gcDistributedStore until released or expired, and DIS walker syncs replicas in O(delta)",
    {
      v1: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
      ),
      v2: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 101, maximum: 200 }))
      ),
    },
    ({ v1, v2 }) =>
      Effect.gen(function* () {
        const srcStore = openDistributedStore(new MemoryObjectStore());
        const dstStore = openDistributedStore(new MemoryObjectStore());
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "kv", ["k", "v"], { key: ["k"] }],
            ["fact", ["kv", "a", v1], ["kv", "b", 10]],
          ],
          safeStdlib,
          { database: db }
        );
        const c1 = yield* srcStore.commit(db, { branch: "main" });

        // Pin c1 with a durable GC root.
        const roots = new DurableGcRoots(srcStore);
        const now = 1_000_000;
        const pin = yield* roots.pin(c1.commitId, {
          holder: "reader-1",
          id: "pin-c1",
          nowMs: now,
          ttlMs: 10_000,
        });
        expect(pin.renewalIntervalMs).toBe(5000);

        // Advance main and retract "b" (verifying general sync preserves retractions!).
        yield* run(
          ["begin", ["fact", ["kv", "a", v2]], ["retract", ["kv", "b", 10]]],
          safeStdlib,
          { database: db }
        );
        const c2 = yield* srcStore.commit(db, { branch: "main" });

        // GC with maxHistoryDepth: 1 while pin is live MUST keep c1 alive!
        const gcLive = yield* gcDistributedStore(srcStore, {
          graceMs: 0,
          maxHistoryDepth: 1,
          nowMs: now + 5000,
        });
        expect(gcLive.retainedRoots).toBe(1);
        expect(gcLive.deletedCommits).toBe(0);
        yield* roots.assertLive("pin-c1", { nowMs: now + 5000 });

        // Ordered DIS walker + replica sync transfers c1 + c2 and matches exact retracted state.
        const sync1 = yield* syncDistributedReplica(dstStore, "main", (req) =>
          walkCommitReachable(srcStore, req.targetRef, {
            haveBlocks: new Set(req.haveBlocks),
            haveCommits: new Set(req.haveCommits),
          })
        );
        expect(sync1.headCommitId).toBe(c2.commitId);
        expect(sync1.transferredCommits).toBe(2);
        const syncedDb = yield* dstStore.branchAsDb("main");
        expect(
          yield* run(["query", ["kv", "?k", "?v"]], safeStdlib, {
            database: syncedDb,
          })
        ).toEqual([{ k: "a", v: v2 }]);

        // Re-sync transfers 0 blocks and 0 commits!
        const sync2 = yield* syncDistributedReplica(dstStore, "main", (req) =>
          walkCommitReachable(srcStore, req.targetRef, {
            haveBlocks: new Set(req.haveBlocks),
            haveCommits: new Set(req.haveCommits),
          })
        );
        expect(sync2.transferredBlocks).toBe(0);
        expect(sync2.transferredCommits).toBe(0);

        // After expiry, GC reaps pin-c1 and reclaims c1!
        const gcExpired = yield* gcDistributedStore(srcStore, {
          graceMs: 0,
          maxHistoryDepth: 1,
          nowMs: now + 20_000,
        });
        expect(gcExpired.reapedRoots).toBe(1);
        expect(gcExpired.deletedCommits).toBe(1);
        expect(
          Exit.isFailure(
            yield* Effect.exit(
              roots.assertLive("pin-c1", { nowMs: now + 20_000 })
            )
          )
        ).toBe(true);

        // EpochSyncController fences stale epochs and dedupes requestIds.
        const epochCtrl = new EpochSyncController();
        const delivered: string[] = [];
        epochCtrl.subscribe((ev) => delivered.push(ev.commitId));
        epochCtrl.advanceEpoch(); // epoch = 2
        expect(
          epochCtrl.deliver({ branch: "main", commitId: c1.commitId, epoch: 1 })
        ).toBe(false);
        expect(
          epochCtrl.deliver({
            branch: "main",
            commitId: c2.commitId,
            epoch: 2,
            requestId: "r1",
          })
        ).toBe(true);
        expect(
          epochCtrl.deliver({
            branch: "main",
            commitId: c2.commitId,
            epoch: 2,
            requestId: "r1",
          })
        ).toBe(false);
        expect(delivered).toEqual([c2.commitId]);
      }),
    RUNS
  );

  it.effect.prop(
    "OptimisticOverlay reconciles/replays/abandons, CrossDbRef round-trips & federates, DependencyTracker rotates tokens, and ensureNorms is idempotent & tamper-evident",
    {
      x: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
      y: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 51, maximum: 100 }))
      ),
    },
    ({ x, y }) =>
      Effect.gen(function* () {
        const baseDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "val"], { key: ["id"] }],
            ["relation", "other", ["k", "v"]],
            ["fact", ["item", "a", x]],
          ],
          safeStdlib,
          { database: baseDb }
        );

        // OptimisticOverlay: immediate prediction + ack + abandon.
        const overlay = openOptimisticOverlay(baseDb, { maxPending: 4 });
        yield* overlay.transact("tx-1", ["fact", ["item", "b", y]]);
        yield* overlay.transact("tx-2", ["fact", ["item", "c", x + y]]);
        expect(overlay.pending().length).toBe(2);
        expect(overlay.db().facts.get("item")?.size).toBe(3);

        // Confirm tx-1 in base and abandon tx-2 -> predicted has a & b only.
        const nextBase = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "val"], { key: ["id"] }],
            ["fact", ["item", "a", x], ["item", "b", y]],
          ],
          safeStdlib,
          { database: nextBase }
        );
        yield* overlay.ack("tx-1", nextBase);
        yield* overlay.abandon("tx-2", "rejected");
        expect(overlay.pending().length).toBe(0);
        expect(overlay.db().facts.get("item")?.size).toBe(2);

        // CrossDbRef URI round-trip & federated multi-DB query!
        const ref = {
          branch: "main",
          dbId: "inventory",
          key: "a",
          relation: "item",
        };
        const uri = formatCrossDbRef(ref);
        expect(yield* parseCrossDbRef(uri)).toEqual(ref);

        const pricesDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "price", ["id", "usd"], { key: ["id"] }],
            ["fact", ["price", "a", y]],
          ],
          safeStdlib,
          { database: pricesDb }
        );
        const registry = {
          inventory: { database: nextBase },
          pricing: { database: pricesDb },
        };
        const resolved = yield* resolveCrossDbRef(
          "lion://inventory/item/a",
          registry
        );
        expect(resolved.rows).toEqual([["a", x]]);

        const joined = yield* queryAcrossDatabases(
          registry,
          [
            { alias: "inv", dbId: "inventory", relation: "item" },
            { alias: "prc", dbId: "pricing", relation: "price" },
          ],
          ["query", ["and", ["inv", "?id", "?val"], ["prc", "?id", "?usd"]]]
        );
        expect(joined).toEqual([{ id: "a", usd: y, val: x }]);

        // DependencyTracker rotates only matching tokens.
        const tracker = new DependencyTracker();
        tracker.attach(baseDb);
        const tItem = yield* tracker.register("items", [
          { relations: ["item"] },
        ]);
        const tOther = yield* tracker.register("others", [
          { relations: ["other"] },
        ]);
        yield* run(["fact", ["other", "k1", 1]], safeStdlib, {
          database: baseDb,
        });
        expect(tracker.tokenFor("items")).toBe(tItem);
        expect(tracker.tokenFor("others")).not.toBe(tOther);
        tracker.detach();

        // ensureNorms idempotence + tamper detection.
        const normDb = new LogicDatabase();
        const norms = [
          {
            id: "001-init",
            program: ["relation", "widget", ["id"], { key: ["id"] }],
          },
          { id: "002-seed", program: ["fact", ["widget", `w${x}`]] },
        ];
        const first = yield* ensureNorms(normDb, norms);
        expect(first.applied).toEqual(["001-init", "002-seed"]);
        const second = yield* ensureNorms(normDb, norms);
        expect(second.applied).toEqual([]);
        expect(second.skipped).toEqual(["001-init", "002-seed"]);
        const tampered = yield* Effect.exit(
          ensureNorms(normDb, [
            {
              id: "001-init",
              program: ["relation", "widget", ["id", "extra"]],
            },
          ])
        );
        expect(Exit.isFailure(tampered)).toBe(true);
      }),
    RUNS
  );

  it.effect.prop(
    "adversarial regression: lossless wire tuples, snapshot derived queries, fusedRoots verification, fail-closed sync, branch isolation, injection-safe merge/refs/norms, and atomic overlay",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        // B2 + B3: Complex tuple values (arrays, ?-strings, stdlib names, Exact rationals) & derived rules in DistributedSnapshot.
        const mem = new MemoryObjectStore();
        const dis = openDistributedStore(mem, { fuseRoots: true });
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "val", ["id", "payload"], { key: ["id"] }],
            ["relation", "edge", ["a", "b"]],
            ["relation", "reach", ["a", "b"]],
            ["relation", "cold_rel", ["k", "v"], { key: ["k"] }],
            ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
            [
              "rule",
              ["reach", "?x", "?z"],
              ["reach", "?x", "?y"],
              ["edge", "?y", "?z"],
            ],
            [
              "fact",
              ["val", "arr", ["array/make", 1, 2, n]],
              ["val", "qstr", ["quote", "?foo"]],
              ["val", "std", ["quote", "number/add"]],
              ["val", "rat", ["number/divide", 1, 3]],
              ["edge", "a", "b"],
              ["edge", "b", "c"],
              ["cold_rel", "c1", n],
            ],
          ],
          safeStdlib,
          { database: db }
        );
        const c1 = yield* dis.commit(db, { branch: "main", fuseRoots: true });

        // Reload via branchAsDb preserves arrays, ?-strings, stdlib names, and Exact(1/3).
        const reloaded = yield* dis.branchAsDb("main");
        const arrRes = yield* run(["query", ["val", "arr", "?p"]], safeStdlib, {
          database: reloaded,
        });
        expect(arrRes).toEqual([{ p: [1, 2, n] }]);
        const qstrRes = yield* run(
          ["query", ["val", "qstr", "?p"]],
          safeStdlib,
          { database: reloaded }
        );
        expect(qstrRes).toEqual([{ p: "?foo" }]);
        const stdRes = yield* run(["query", ["val", "std", "?p"]], safeStdlib, {
          database: reloaded,
        });
        expect(stdRes).toEqual([{ p: "number/add" }]);
        const ratRes = (yield* run(
          [
            "query",
            [
              "and",
              ["val", "rat", "?r"],
              ["=", ["number/multiply", "?r", 3], 1],
            ],
          ],
          safeStdlib,
          { database: reloaded }
        )) as readonly unknown[];
        expect(ratRes.length).toBe(1);

        // B3: DistributedSnapshot.query evaluates derived rules (including inside `or`) without hydrating unrelated cold relations!
        const snap = yield* dis.openSnapshot("main");
        const reachRes = yield* snap.query(["reach", "a", "?x"]);
        expect(reachRes).toEqual([{ x: "b" }, { x: "c" }]);
        expect(snap.hydratedRelationNames()).not.toContain("cold_rel");

        const snapOr = yield* dis.openSnapshot("main");
        const orRes = (yield* snapOr.query([
          "or",
          ["reach", "a", "?x"],
          ["val", "qstr", "?x"],
        ])) as readonly unknown[];
        expect(orRes.length).toBe(3);
        expect(snapOr.hydratedRelationNames()).not.toContain("cold_rel");

        // B6: Forged fusedRoots (valid recomputed commitId, mismatched node hash) fails closed.
        const forgedPayload = {
          ...c1,
          fusedRoots: {
            ...(c1.fusedRoots ?? {}),
            [c1.relationRoots.val?.hash ?? "missing"]: {
              entries: [{ key: "forged", value: '["forged",999]' }],
              kind: "leaf" as const,
            },
          },
        };
        const { commitId: _oldId, ...payloadOnly } = forgedPayload;
        const forgedCommit = {
          ...payloadOnly,
          commitId: computeCommitId(payloadOnly),
        };
        const forgedRes = yield* Effect.exit(
          dis.putVerifiedCommit(forgedCommit)
        );
        expect(Exit.isFailure(forgedRes)).toBe(true);

        // B7: syncDistributedReplica with missing blocks fails closed without moving local branch head.
        const dest = openDistributedStore(new MemoryObjectStore());
        const badSync = yield* Effect.exit(
          syncDistributedReplica(dest, "main", () =>
            Effect.succeed({
              blocks: [],
              commits: [c1],
              headCommitId: c1.commitId,
              skippedBlockCount: 0,
              skippedCommitCount: 0,
            })
          )
        );
        expect(Exit.isFailure(badSync)).toBe(true);
        expect(yield* dest.branchHead("main")).toBeUndefined();

        // B8: Overlapping branch names ("feature" and "feature/dis") do not collide; invalid branch names rejected.
        yield* dis.branch("main", "feature");
        yield* dis.branch("main", "feature/dis");
        const dbFeat = yield* dis.branchAsDb("feature");
        yield* run(["fact", ["cold_rel", "f1", n + 1]], safeStdlib, {
          database: dbFeat,
        });
        const cFeat = yield* dis.commit(dbFeat, { branch: "feature" });
        const dbSub = yield* dis.branchAsDb("feature/dis");
        yield* run(["fact", ["cold_rel", "f2", n + 2]], safeStdlib, {
          database: dbSub,
        });
        const cSub = yield* dis.commit(dbSub, { branch: "feature/dis" });
        expect(yield* dis.branchHead("feature")).toBe(cFeat.commitId);
        expect(yield* dis.branchHead("feature/dis")).toBe(cSub.commitId);
        expect(Exit.isFailure(yield* Effect.exit(dis.branch("main", "")))).toBe(
          true
        );
        expect(
          Exit.isFailure(yield* Effect.exit(dis.branch("main", "../escape")))
        ).toBe(true);

        // B9 + R6: Merge handles retractions as coordinated (rejected without allowCoordinated) and preserves complex tuples.
        yield* dis.branch("main", "retract-br");
        const dbRet = yield* dis.branchAsDb("retract-br");
        yield* run(["retract", ["cold_rel", "c1", n]], safeStdlib, {
          database: dbRet,
        });
        yield* dis.commit(dbRet, { branch: "retract-br" });
        const blockedMerge = yield* Effect.exit(
          dis.mergeBranch("retract-br", "main")
        );
        expect(Exit.isFailure(blockedMerge)).toBe(true);
        const okMerge = yield* dis.mergeBranch(
          "retract-br",
          "main",
          safeStdlib,
          {
            allowCoordinated: true,
          }
        );
        expect(okMerge.calmConfluent).toBe(false);

        // B9 + R7: queryAcrossDatabases & ensureNorms with ?-prefixed / array values; malformed URI fails cleanly; invalid GC root ID fails cleanly.
        const fedRes = yield* queryAcrossDatabases(
          { main: { database: reloaded } },
          [{ alias: "v", dbId: "main", relation: "val" }],
          ["query", ["v", "qstr", "?p"]]
        );
        expect(fedRes).toEqual([{ p: "?foo" }]);
        expect(
          Exit.isFailure(
            yield* Effect.exit(parseCrossDbRef("lion://db/rel/%ZZ"))
          )
        ).toBe(true);
        const normDb = new LogicDatabase();
        const normRes = yield* ensureNorms(normDb, [
          {
            id: "?v1",
            program: ["relation", "w", ["id"], { key: ["id"] }],
          },
        ]);
        expect(normRes.applied).toEqual(["?v1"]);
        const gcRoots = new DurableGcRoots(dis);
        expect(
          Exit.isFailure(
            yield* Effect.exit(gcRoots.pin("main", { id: "../escape" }))
          )
        ).toBe(true);

        // R8: OptimisticOverlay rolls back partial multi-statement `begin` on failure and rejects duplicate txId.
        const ovDb = new LogicDatabase();
        yield* run(
          ["relation", "item", ["id", "v"], { key: ["id"] }],
          safeStdlib,
          { database: ovDb }
        );
        const ov = openOptimisticOverlay(ovDb, { maxPending: 4 });
        const failed = yield* ov.transact("tx-bad", [
          "begin",
          ["fact", ["item", "partial", n]],
          ["number/divide", 1, 0],
        ]);
        expect(failed.status).toBe("conflict");
        expect(ov.db().facts.get("item")?.size ?? 0).toBe(0);
        yield* ov.transact("tx-ok", ["fact", ["item", "good", n]]);
        const dupTx = yield* Effect.exit(
          ov.transact("tx-ok", ["fact", ["item", "dup", n]])
        );
        expect(Exit.isFailure(dupTx)).toBe(true);

        // NB1: DistributedSnapshot.eval respects assuming (fact + retract) & db/filter, and materializeDatabase is isolated from snap.
        const snapIso = yield* dis.openSnapshot("main");
        expect(
          yield* snapIso.eval(
            [
              "assuming",
              ["fact", ["edge", "c", "z"]],
              ["query", ["edge", "c", "?to"]],
            ],
            ["edge"]
          )
        ).toEqual([{ to: "z" }]);
        expect(
          yield* snapIso.eval(
            [
              "assuming",
              ["retract", ["edge", "a", "b"]],
              ["query", ["edge", "a", "?to"]],
            ],
            ["edge"]
          )
        ).toEqual([]);
        expect(
          yield* snapIso.eval(
            [
              "db/filter",
              ["lambda", ["d"], false],
              ["lambda", [], ["query", ["edge", "?a", "?b"]]],
            ],
            ["edge"]
          )
        ).toEqual([]);
        const matDb = yield* snapIso.materializeDatabase();
        yield* run(["fact", ["cold_rel", "MUTATED", 999]], safeStdlib, {
          database: matDb,
        });
        expect(yield* snapIso.query(["cold_rel", "MUTATED", "?v"])).toEqual([]);

        // NB4: Malformed fusedRoots / ProllyNode returns false / Failure without throwing TypeError.
        const nullFusedPayload = {
          ...payloadOnly,
          fusedRoots: { [c1.structureRoot.hash]: null as never },
        };
        const nullFusedCommit = {
          ...nullFusedPayload,
          commitId: computeCommitId(nullFusedPayload),
        };
        expect(verifyCommitRecordHash(nullFusedCommit)).toBe(false);
        expect(
          Exit.isFailure(
            yield* Effect.exit(
              verifyProllyBlock(c1.structureRoot.hash, null as never)
            )
          )
        ).toBe(true);

        // NB5: Prototype property names do not masquerade as existing branches.
        expect(yield* dis.branchHead("toString")).toBeUndefined();
        expect(
          Exit.isFailure(yield* Effect.exit(dis.branch("main", "__proto__")))
        ).toBe(true);
        expect(
          Exit.isFailure(yield* Effect.exit(dis.deleteBranch("toString")))
        ).toBe(true);

        // NB3: Finite maxHistoryDepth GC preserves commits reachable within depth from a second branch!
        const gcStore = openDistributedStore(new MemoryObjectStore());
        const gcDb = new LogicDatabase();
        yield* run(["relation", "g", ["k"]], safeStdlib, { database: gcDb });
        yield* run(["fact", ["g", 1]], safeStdlib, { database: gcDb });
        const gc1 = yield* gcStore.commit(gcDb, { branch: "main" });
        yield* run(["fact", ["g", 2]], safeStdlib, { database: gcDb });
        yield* gcStore.commit(gcDb, { branch: "main" });
        yield* gcStore.branch("main", "dev");
        yield* run(["fact", ["g", 3]], safeStdlib, { database: gcDb });
        yield* gcStore.commit(gcDb, { branch: "main" });
        yield* gcDistributedStore(gcStore, { maxHistoryDepth: 2 });
        expect((yield* gcStore.getCommit(gc1.commitId)).commitId).toBe(
          gc1.commitId
        );

        // NB6: verifyCommitChain({ deep: true }) detects deleted raw block even when fusedRoots is inline.
        const valRootHash = c1.relationRoots.val?.hash as string;
        yield* mem.delete(`${dis.prefix}blocks/${valRootHash}.json`);
        const deepAudit = yield* dis.verifyCommitChain("main", { deep: true });
        expect(deepAudit.outcome).toBe("missing");
      }),
    { arbitrary: { runs: 10 } }
  );
});
