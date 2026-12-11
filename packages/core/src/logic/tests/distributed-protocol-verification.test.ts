/**
 * Formal TLA+ safety (`proof/invariant`), negative counterexample (`proof/bmc`),
 * fairness liveness (`proof/liveness`), stuttering refinement (`proof/refines`),
 * and live runtime trace conformance (`proof/trace`) for Lion's Distributed Index
 * Space (DIS) protocols:
 *
 * 1. DIS Values-Before-Pointer Publish Barrier + negative broken-barrier BMC counterexample.
 * 2. OptimisticOverlay Convergence Liveness (WF) & Stuttering Refinement.
 * 3. DurableGcRoots Pinning Safety + live runtime `proof/trace` conformance over
 *    randomized `DistributedStore`, `DurableGcRoots`, `OptimisticOverlay`, and `EpochSyncController`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { openDistributedStore } from "@/logic/distributed";
import { DurableGcRoots, gcDistributedStore } from "@/logic/gc-roots";
import { MemoryObjectStore } from "@/logic/object-store";
import { openOptimisticOverlay } from "@/logic/optimistic";
import { EpochSyncController } from "@/logic/sync-walker";
import { safeStdlib, stdlib } from "@/modules";

const smallStepsArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 }))
);
const bmcDepthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))
);
const disOpArb = Arbitrary.schema(
  Schema.Literals(["commit", "pin", "release", "gc"])
);
const overlayOpArb = Arbitrary.schema(
  Schema.Literals(["enqueue", "ack", "abandon"])
);

describe("formal TLA+ verification and live trace conformance of DIS protocols", () => {
  it.effect.prop(
    "DIS Values-Before-Pointer Publish Barrier proves safety universally (proof/invariant) and broken barrier yields BMC counterexample",
    { bmcDepth: bmcDepthArb },
    ({ bmcDepth }) =>
      Effect.gen(function* () {
        // 1. Inductive Safety Proof: published <= committed <= writtenBlocks always holds.
        const safeProgram = [
          "begin",
          [
            "define",
            "res",
            [
              "proof/prove",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "blocks"], 0],
                    ["=", ["object/get", "s", "commits"], 0],
                    ["=", ["object/get", "s", "published"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "published"],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "published"],
                      ["object/get", "s", "commits"],
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "commits"],
                      ["object/get", "s", "blocks"],
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Action 1: Write new content-addressed Prolly block.
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "blocks"],
                        ["number/add", ["object/get", "s", "blocks"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "commits"],
                        ["object/get", "s", "commits"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "published"],
                        ["object/get", "s", "published"],
                      ],
                    ],
                    // Action 2: Write CommitRecord referencing already-written blocks.
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", "commits"],
                        ["object/get", "s", "blocks"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "blocks"],
                        ["object/get", "s", "blocks"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "commits"],
                        ["number/add", ["object/get", "s", "commits"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "published"],
                        ["object/get", "s", "published"],
                      ],
                    ],
                    // Action 3: CAS branch pointer to an already-written CommitRecord.
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", "published"],
                        ["object/get", "s", "commits"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "blocks"],
                        ["object/get", "s", "blocks"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "commits"],
                        ["object/get", "s", "commits"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "published"],
                        ["number/add", ["object/get", "s", "published"], 1],
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "published"],
                    ["object/get", "s", "blocks"],
                  ],
                ],
                vars: {
                  blocks: "value/integer?",
                  commits: "value/integer?",
                  published: "value/integer?",
                },
              },
            ],
          ],
          {
            proved: ["object/get", "res", "proved"],
            valid: ["proof/valid?", ["object/get", "res", "proof"]],
          },
        ];

        const safeOut = (yield* run(safeProgram, stdlib)) as {
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(safeOut.proved).toBe(true);
        expect(safeOut.valid).toBe(true);

        // 2. Negative BMC test: removing the values-before-pointer guard produces a concrete counterexample.
        const brokenOut = (yield* run(
          [
            "proof/prove",
            {
              depth: bmcDepth,
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "blocks"], 0],
                  ["=", ["object/get", "s", "published"], 0],
                ],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "and",
                  [
                    "=",
                    ["object/get", "s2", "blocks"],
                    ["object/get", "s", "blocks"],
                  ],
                  [
                    "=",
                    ["object/get", "s2", "published"],
                    ["number/add", ["object/get", "s", "published"], 1],
                  ],
                ],
              ],
              property: [
                "lambda",
                ["s"],
                [
                  "number/lessThanOrEqualTo",
                  ["object/get", "s", "published"],
                  ["object/get", "s", "blocks"],
                ],
              ],
              vars: {
                blocks: "value/integer?",
                published: "value/integer?",
              },
            },
          ],
          stdlib
        )) as {
          readonly depth: number;
          readonly proved: boolean;
        };
        expect(brokenOut.proved).toBe(false);
        expect(brokenOut.depth).toBeGreaterThanOrEqual(1);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "OptimisticOverlay proves drain liveness under WF (proof/liveness) and stuttering refinement (proof/refines)",
    { maxSteps: smallStepsArb },
    ({ maxSteps }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // Drain liveness: from pending = maxSteps, under WF(reconcile), eventually reaches pending = 0.
          [
            "define",
            "drain_step",
            [
              "lambda",
              ["p", "act"],
              [
                "cond",
                [["=", "act", "read"], "p"],
                [
                  ["number/greaterThan", "p", 0],
                  ["number/subtract", "p", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "live",
            [
              "proof/liveness",
              {
                actions: ["array/make", "read", "reconcile"],
                init: ["array/make", maxSteps],
                p: maxSteps,
                q: 0,
                step: "drain_step",
                wf: ["array/make", "reconcile"],
              },
            ],
          ],
          // Refinement: optimistic overlay (base, pending) with enqueue/ack/abandon refines monotonic authoritative base counter.
          [
            "define",
            "overlay_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "boolean/and",
                    ["=", "act", "enqueue"],
                    ["number/lessThan", ["object/get", "s", "pending"], 2],
                  ],
                  {
                    base: ["object/get", "s", "base"],
                    pending: ["number/add", ["object/get", "s", "pending"], 1],
                  },
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "ack"],
                    [
                      "boolean/and",
                      ["number/greaterThan", ["object/get", "s", "pending"], 0],
                      [
                        "number/lessThan",
                        ["object/get", "s", "base"],
                        maxSteps,
                      ],
                    ],
                  ],
                  {
                    base: ["number/add", ["object/get", "s", "base"], 1],
                    pending: [
                      "number/subtract",
                      ["object/get", "s", "pending"],
                      1,
                    ],
                  },
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "abandon"],
                    ["number/greaterThan", ["object/get", "s", "pending"], 0],
                  ],
                  {
                    base: ["object/get", "s", "base"],
                    pending: [
                      "number/subtract",
                      ["object/get", "s", "pending"],
                      1,
                    ],
                  },
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "ref_proof",
            [
              "proof/prove",
              {
                abstract: {
                  init: ["array/make", 0],
                  step: [
                    "lambda",
                    ["a1", "a2"],
                    ["=", "a2", ["number/add", "a1", 1]],
                  ],
                },
                concrete: {
                  actions: ["array/make", "enqueue", "ack", "abandon"],
                  init: ["array/make", { base: 0, pending: 0 }],
                  step: "overlay_step",
                },
                map: ["lambda", ["s"], ["object/get", "s", "base"]],
              },
            ],
          ],
          {
            liveHolds: ["object/get", "live", "holds"],
            liveValid: ["proof/valid?", "live"],
            refinesHolds: ["object/get", "ref_proof", "refines"],
            refinesValid: ["proof/valid?", "ref_proof"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly liveHolds: boolean;
          readonly liveValid: boolean;
          readonly refinesHolds: boolean;
          readonly refinesValid: boolean;
        };
        expect(out.liveHolds).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refinesHolds).toBe(true);
        expect(out.refinesValid).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "Live runtime traces of DistributedStore + DurableGcRoots + OptimisticOverlay + EpochSyncController conform to specs via proof/trace",
    {
      disOps: Arbitrary.array(disOpArb, { maxLength: 8, minLength: 3 }),
      overlayOps: Arbitrary.array(overlayOpArb, { maxLength: 8, minLength: 3 }),
    },
    ({ disOps, overlayOps }) =>
      Effect.gen(function* () {
        // 1. Live DIS + DurableGcRoots trace: pinned DETACHED commits (unreachable from `main`) are NEVER collected while pinned, and ARE reclaimed after release!
        const objStore = new MemoryObjectStore();
        const dis = openDistributedStore(objStore);
        const gcRoots = new DurableGcRoots(dis);
        const db = new LogicDatabase();
        yield* run(["relation", "kv", ["k", "v"], { key: ["k"] }], safeStdlib, {
          database: db,
        });
        yield* run(["fact", ["kv", "k0", 0]], safeStdlib, { database: db });
        yield* dis.commit(db, { branch: "main" });

        // Create a detached commit on a temporary branch, pin it before deleting the branch, then prove GC respects the pin AND sweeps it once released.
        const pinnedIds: string[] = [];
        const pinnedCommitIds = new Set<string>();
        const releasedCommitIds = new Set<string>();
        let liveCommits = 1;
        const disTrace: {
          readonly action?: string;
          readonly state: {
            readonly liveCommits: number;
            readonly pinnedLive: number;
            readonly pinnedLost: number;
          };
        }[] = [{ state: { liveCommits, pinnedLive: 0, pinnedLost: 0 } }];

        let step = 1;
        for (const op of disOps) {
          step += 1;
          if (op === "commit") {
            yield* run(["fact", ["kv", `k${step}`, step]], safeStdlib, {
              database: db,
            });
            yield* dis.commit(db, { branch: "main" });
            liveCommits += 1;
            disTrace.push({
              action: "commit",
              state: {
                liveCommits,
                pinnedLive: pinnedCommitIds.size,
                pinnedLost: 0,
              },
            });
          } else if (op === "pin") {
            const tmpBranch = `detached-${step}`;
            yield* dis.branch("main", tmpBranch);
            const detDb = yield* dis.branchAsDb(tmpBranch);
            yield* run(["fact", ["kv", `det${step}`, step]], safeStdlib, {
              database: detDb,
            });
            const detCommit = yield* dis.commit(detDb, { branch: tmpBranch });
            const pin = yield* gcRoots.pin(detCommit.commitId, {
              ttlMs: 60_000,
            });
            yield* dis.deleteBranch(tmpBranch);
            pinnedIds.push(pin.id);
            pinnedCommitIds.add(detCommit.commitId);
            disTrace.push({
              action: "pin",
              state: {
                liveCommits,
                pinnedLive: pinnedCommitIds.size,
                pinnedLost: 0,
              },
            });
          } else if (op === "release" && pinnedIds.length > 0) {
            const id = pinnedIds.pop() as string;
            const rec = yield* gcRoots.assertLive(id);
            yield* gcRoots.release(id);
            pinnedCommitIds.delete(rec.commitId);
            releasedCommitIds.add(rec.commitId);
            disTrace.push({
              action: "release",
              state: {
                liveCommits,
                pinnedLive: pinnedCommitIds.size,
                pinnedLost: 0,
              },
            });
          } else {
            yield* gcDistributedStore(dis);
            let lost = 0;
            for (const cid of pinnedCommitIds) {
              const check = yield* Effect.result(dis.getCommit(cid));
              if (check._tag === "Failure") {
                lost += 1;
              }
            }
            for (const cid of releasedCommitIds) {
              if (!pinnedCommitIds.has(cid)) {
                const swept = yield* Effect.result(dis.getCommit(cid));
                expect(swept._tag).toBe("Failure");
              }
            }
            releasedCommitIds.clear();
            disTrace.push({
              action: "gc",
              state: {
                liveCommits,
                pinnedLive: pinnedCommitIds.size,
                pinnedLost: lost,
              },
            });
          }
        }

        const disTraceCheck = (yield* run(
          [
            "proof/prove",
            {
              actions: {
                commit: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "liveCommits"],
                      ["number/add", ["object/get", "s", "liveCommits"], 1],
                    ],
                    ["=", ["object/get", "s2", "pinnedLost"], 0],
                  ],
                ],
                gc: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "liveCommits"],
                      ["object/get", "s", "liveCommits"],
                    ],
                    ["=", ["object/get", "s2", "pinnedLost"], 0],
                  ],
                ],
                pin: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "pinnedLive"],
                      ["object/get", "s", "pinnedLive"],
                    ],
                    ["=", ["object/get", "s2", "pinnedLost"], 0],
                  ],
                ],
                release: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s2", "pinnedLive"],
                      ["object/get", "s", "pinnedLive"],
                    ],
                    ["=", ["object/get", "s2", "pinnedLost"], 0],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "liveCommits"], 1],
                  ["=", ["object/get", "s", "pinnedLive"], 0],
                  ["=", ["object/get", "s", "pinnedLost"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                ["=", ["object/get", "s", "pinnedLost"], 0],
              ],
              trace: ["quote", disTrace],
            },
          ],
          stdlib
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(disTraceCheck.valid).toBe(true);
        expect(disTraceCheck.proved).toBe(true);
        const disValid = yield* run(
          ["proof/valid?", ["quote", disTraceCheck.proof]],
          stdlib
        );
        expect(disValid).toBe(true);

        // 2. Live OptimisticOverlay + EpochSyncController trace: epoch & watermark monotonic, pending <= maxPending.
        const baseDb = new LogicDatabase();
        yield* run(["relation", "m", ["k", "v"], { key: ["k"] }], safeStdlib, {
          database: baseDb,
        });
        const overlay = openOptimisticOverlay(baseDb, { maxPending: 16 });
        const epochs = new EpochSyncController();
        const pendingReqs: string[] = [];
        let reqSeq = 0;
        const overlayTrace: {
          readonly action?: string;
          readonly state: {
            readonly epoch: number;
            readonly pending: number;
          };
        }[] = [{ state: { epoch: epochs.epoch, pending: 0 } }];

        for (const op of overlayOps) {
          if (op === "enqueue" || pendingReqs.length === 0) {
            reqSeq += 1;
            const reqId = `req-${reqSeq}`;
            yield* overlay.transact(reqId, [
              "fact",
              ["m", `k${reqSeq}`, reqSeq],
            ]);
            pendingReqs.push(reqId);
            overlayTrace.push({
              action: "enqueue",
              state: {
                epoch: epochs.epoch,
                pending: overlay.pending().length,
              },
            });
          } else if (op === "ack") {
            const reqId = pendingReqs.shift() as string;
            const nextBase = new LogicDatabase();
            yield* run(
              ["relation", "m", ["k", "v"], { key: ["k"] }],
              safeStdlib,
              { database: nextBase }
            );
            epochs.advanceEpoch();
            yield* overlay.ack(reqId, nextBase);
            overlayTrace.push({
              action: "ack",
              state: {
                epoch: epochs.epoch,
                pending: overlay.pending().length,
              },
            });
          } else {
            const reqId = pendingReqs.shift() as string;
            yield* overlay.abandon(reqId, "cancelled");
            overlayTrace.push({
              action: "abandon",
              state: {
                epoch: epochs.epoch,
                pending: overlay.pending().length,
              },
            });
          }
        }
        overlay.close();

        const overlayCheck = (yield* run(
          [
            "proof/prove",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "epoch"],
                  ["object/get", "s", "epoch"],
                ],
              ],
              actions: {
                abandon: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "epoch"],
                      ["object/get", "s", "epoch"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "pending"],
                      ["number/subtract", ["object/get", "s", "pending"], 1],
                    ],
                  ],
                ],
                ack: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "epoch"],
                      ["number/add", ["object/get", "s", "epoch"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "pending"],
                      ["number/subtract", ["object/get", "s", "pending"], 1],
                    ],
                  ],
                ],
                enqueue: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "epoch"],
                      ["object/get", "s", "epoch"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "pending"],
                      ["number/add", ["object/get", "s", "pending"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "epoch"], 1],
                  ["=", ["object/get", "s", "pending"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "pending"],
                    0,
                  ],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "pending"],
                    16,
                  ],
                ],
              ],
              trace: ["quote", overlayTrace],
            },
          ],
          stdlib
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(overlayCheck.valid).toBe(true);
        expect(overlayCheck.proved).toBe(true);
        const overlayValid = yield* run(
          ["proof/valid?", ["quote", overlayCheck.proof]],
          stdlib
        );
        expect(overlayValid).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );
});
