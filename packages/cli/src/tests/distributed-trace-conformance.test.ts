/**
 * Closed-loop runtime trace conformance tests for @lionlang/cli distributed
 * protocols (`TenantHost`, `FairSemaphore` + `ApiKeyRegistry`, and
 * `startLionServer` HTTP journal + CAS), paired with live execution of the
 * formal TLA+ protocol spec and its mandatory negative bug-model counterexamples
 * (`packages/cli/specs/distributed-protocols-tla.lion.json`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { MemoryObjectStore } from "@lionlang/core/logic/object-store";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { ApiKeyRegistry, FairSemaphore } from "../admission.ts";
import { startLionServer } from "../server.ts";
import { TenantHost } from "../tenants.ts";

interface TraceEntry<S> {
  readonly action?: string;
  readonly state: S;
}

interface TraceCheckOutcome {
  readonly certificateValid: boolean;
  readonly failedAt?: number;
  readonly matchedActions: readonly string[];
  readonly proved: boolean;
  readonly reason?: string;
  readonly steps: number;
  readonly valid: boolean;
}

const runTraceConformance = (
  spec: {
    readonly actionProperty?: unknown;
    readonly actions?: Readonly<Record<string, unknown>>;
    readonly init: unknown;
    readonly invariant?: unknown;
    readonly next?: unknown;
    readonly stuttering?: boolean;
  },
  trace: readonly TraceEntry<unknown>[]
): Effect.Effect<TraceCheckOutcome, unknown> => {
  const db = new LogicDatabase();
  const program = [
    "begin",
    [
      "define",
      "res",
      [
        "proof/trace",
        {
          ...spec,
          trace: ["quote", trace],
        },
      ],
    ],
    {
      certificateValid: [
        "cond",
        [
          ["=", ["object/get", "res", "proved"], true],
          ["proof/valid?", ["object/get", "res", "proof"]],
        ],
        ["else", false],
      ],
      result: "res",
    },
  ];
  return Effect.map(run(program, stdlib, { database: db }), (raw) => {
    const out = raw as {
      readonly certificateValid: boolean;
      readonly result: {
        readonly failedAt?: number;
        readonly matchedActions?: readonly string[];
        readonly proved: boolean;
        readonly reason?: string;
        readonly steps?: number;
        readonly valid: boolean;
      };
    };
    return {
      certificateValid: out.certificateValid === true,
      ...(out.result.failedAt === undefined
        ? {}
        : { failedAt: out.result.failedAt }),
      matchedActions: out.result.matchedActions ?? [],
      proved: out.result.proved === true,
      ...(out.result.reason === undefined ? {} : { reason: out.result.reason }),
      steps: out.result.steps ?? 0,
      valid: out.result.valid === true,
    };
  });
};

const tenantOpArb = Arbitrary.schema(
  Schema.Literals(["wakeA", "wakeB", "wakeC", "busyCommitA", "hibernateIdle"])
);

const admissionOpArb = Arbitrary.schema(
  Schema.Literals(["acquire", "release", "authValid", "authRevoked"])
);

const serverOpArb = Arbitrary.schema(
  Schema.Literals(["commitOk", "casStale", "readCheck"])
);

const tenantHostSpec = {
  actionProperty: [
    "lambda",
    ["s", "s2"],
    [
      "and",
      ["=", ["object/get", "s2", "evictedInFlight"], 0],
      [
        "number/greaterThanOrEqualTo",
        ["object/get", "s2", "rev"],
        ["object/get", "s", "rev"],
      ],
    ],
  ],
  actions: {
    busyCommit: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "evictedInFlight"], 0],
        ["=", ["object/get", "s2", "inFlight"], 0],
        [
          "=",
          ["object/get", "s2", "rev"],
          ["number/add", ["object/get", "s", "rev"], 1],
        ],
        ["number/greaterThanOrEqualTo", ["object/get", "s2", "active"], 1],
      ],
    ],
    hibernate: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "evictedInFlight"], 0],
        ["=", ["object/get", "s2", "inFlight"], 0],
        ["=", ["object/get", "s2", "rev"], ["object/get", "s", "rev"]],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "active"],
          ["object/get", "s", "active"],
        ],
      ],
    ],
    wake: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "evictedInFlight"], 0],
        ["=", ["object/get", "s2", "inFlight"], 0],
        ["=", ["object/get", "s2", "rev"], ["object/get", "s", "rev"]],
        ["number/greaterThanOrEqualTo", ["object/get", "s2", "active"], 1],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "active"],
          ["object/get", "s2", "maxActive"],
        ],
      ],
    ],
  },
  init: [
    "lambda",
    ["s"],
    [
      "and",
      ["=", ["object/get", "s", "active"], 0],
      ["=", ["object/get", "s", "inFlight"], 0],
      ["=", ["object/get", "s", "maxActive"], 2],
      ["=", ["object/get", "s", "rev"], 0],
      ["=", ["object/get", "s", "evictedInFlight"], 0],
    ],
  ],
  invariant: [
    "lambda",
    ["s"],
    [
      "and",
      ["number/greaterThanOrEqualTo", ["object/get", "s", "active"], 0],
      ["number/greaterThanOrEqualTo", ["object/get", "s", "inFlight"], 0],
      [
        "number/lessThanOrEqualTo",
        ["object/get", "s", "inFlight"],
        ["object/get", "s", "active"],
      ],
      ["=", ["object/get", "s", "evictedInFlight"], 0],
    ],
  ],
  stuttering: true,
};

const admissionSpec = {
  actionProperty: [
    "lambda",
    ["s", "s2"],
    [
      "and",
      ["=", ["object/get", "s2", "unauthAdmitted"], 0],
      [
        "number/greaterThanOrEqualTo",
        ["object/get", "s2", "shed"],
        ["object/get", "s", "shed"],
      ],
    ],
  ],
  actions: {
    acquire: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "unauthAdmitted"], 0],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "active"],
          ["object/get", "s2", "maxConc"],
        ],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "queued"],
          ["object/get", "s2", "maxQueue"],
        ],
      ],
    ],
    authCheck: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "active"], ["object/get", "s", "active"]],
        ["=", ["object/get", "s2", "queued"], ["object/get", "s", "queued"]],
        ["=", ["object/get", "s2", "shed"], ["object/get", "s", "shed"]],
        ["=", ["object/get", "s2", "unauthAdmitted"], 0],
      ],
    ],
    release: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "unauthAdmitted"], 0],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "active"],
          ["object/get", "s", "active"],
        ],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "queued"],
          ["object/get", "s", "queued"],
        ],
      ],
    ],
  },
  init: [
    "lambda",
    ["s"],
    [
      "and",
      ["=", ["object/get", "s", "active"], 0],
      ["=", ["object/get", "s", "queued"], 0],
      ["=", ["object/get", "s", "shed"], 0],
      ["=", ["object/get", "s", "maxConc"], 2],
      ["=", ["object/get", "s", "maxQueue"], 2],
      ["=", ["object/get", "s", "unauthAdmitted"], 0],
    ],
  ],
  invariant: [
    "lambda",
    ["s"],
    [
      "and",
      ["number/greaterThanOrEqualTo", ["object/get", "s", "active"], 0],
      [
        "number/lessThanOrEqualTo",
        ["object/get", "s", "active"],
        ["object/get", "s", "maxConc"],
      ],
      ["number/greaterThanOrEqualTo", ["object/get", "s", "queued"], 0],
      [
        "number/lessThanOrEqualTo",
        ["object/get", "s", "queued"],
        ["object/get", "s", "maxQueue"],
      ],
      ["=", ["object/get", "s", "unauthAdmitted"], 0],
    ],
  ],
  stuttering: true,
};

const serverCasSpec = {
  actionProperty: [
    "lambda",
    ["s", "s2"],
    [
      "and",
      ["=", ["object/get", "s2", "staleAccepted"], 0],
      [
        "number/greaterThanOrEqualTo",
        ["object/get", "s2", "rev"],
        ["object/get", "s", "rev"],
      ],
    ],
  ],
  actions: {
    casConflict: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "rev"], ["object/get", "s", "rev"]],
        ["=", ["object/get", "s2", "prevRev"], ["object/get", "s", "rev"]],
        [
          "=",
          ["object/get", "s2", "casConflicts"],
          ["number/add", ["object/get", "s", "casConflicts"], 1],
        ],
        ["=", ["object/get", "s2", "staleAccepted"], 0],
      ],
    ],
    commit: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "prevRev"], ["object/get", "s", "rev"]],
        [
          "=",
          ["object/get", "s2", "rev"],
          ["number/add", ["object/get", "s", "rev"], 1],
        ],
        [
          "=",
          ["object/get", "s2", "casConflicts"],
          ["object/get", "s", "casConflicts"],
        ],
        ["=", ["object/get", "s2", "staleAccepted"], 0],
      ],
    ],
    read: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s2", "rev"], ["object/get", "s", "rev"]],
        ["=", ["object/get", "s2", "prevRev"], ["object/get", "s", "rev"]],
        [
          "=",
          ["object/get", "s2", "casConflicts"],
          ["object/get", "s", "casConflicts"],
        ],
        ["=", ["object/get", "s2", "staleAccepted"], 0],
      ],
    ],
  },
  init: [
    "lambda",
    ["s"],
    [
      "and",
      ["=", ["object/get", "s", "rev"], 1],
      ["=", ["object/get", "s", "prevRev"], 1],
      ["=", ["object/get", "s", "casConflicts"], 0],
      ["=", ["object/get", "s", "staleAccepted"], 0],
    ],
  ],
  invariant: [
    "lambda",
    ["s"],
    [
      "and",
      [
        "number/greaterThanOrEqualTo",
        ["object/get", "s", "rev"],
        ["object/get", "s", "prevRev"],
      ],
      ["=", ["object/get", "s", "staleAccepted"], 0],
    ],
  ],
  stuttering: true,
};

describe("CLI distributed protocol closed-loop trace conformance & bug models", () => {
  it.effect.prop(
    "TenantHost live wake/lease/hibernate trace conforms to formal LRU + lease spec and rejects in-flight eviction bug trace",
    {
      ops: Arbitrary.array(tenantOpArb, { maxLength: 10, minLength: 2 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const host = new TenantHost({
          idleTimeoutMs: 10,
          maxActiveTenants: 2,
          objectStore: new MemoryObjectStore(),
        });
        let totalCommits = 0;
        let evictedInFlight = 0;
        let clockMs = 1000;
        const trace: TraceEntry<{
          readonly active: number;
          readonly evictedInFlight: number;
          readonly inFlight: number;
          readonly maxActive: number;
          readonly rev: number;
        }>[] = [
          {
            state: {
              active: 0,
              evictedInFlight: 0,
              inFlight: 0,
              maxActive: 2,
              rev: 0,
            },
          },
        ];

        for (const [idx, op] of ops.entries()) {
          clockMs += 5;
          if (op === "wakeA" || op === "wakeB" || op === "wakeC") {
            let tenant = "gamma";
            if (op === "wakeA") {
              tenant = "alpha";
            } else if (op === "wakeB") {
              tenant = "beta";
            }
            yield* Effect.promise(() => host.getOrWake(tenant, clockMs));
            trace.push({
              action: "wake",
              state: {
                active: host.activeCount,
                evictedInFlight,
                inFlight: 0,
                maxActive: host.maxActiveTenants,
                rev: totalCommits,
              },
            });
          } else if (op === "busyCommitA") {
            yield* Effect.promise(() =>
              host.withTenant(
                "alpha",
                async (session) => {
                  const attempt = await host.hibernate("alpha");
                  if (attempt.hibernated || !host.isActive("alpha")) {
                    evictedInFlight += 1;
                  }
                  if (session.revision === 0) {
                    await Effect.runPromise(
                      session.commit([
                        "begin",
                        ["relation", "kv", ["k", "v"], { key: ["k"] }],
                        ["fact", ["kv", `k${idx}`, idx]],
                      ])
                    );
                  } else {
                    await Effect.runPromise(
                      session.commit(["fact", ["kv", `k${idx}`, idx]])
                    );
                  }
                  totalCommits += 1;
                },
                clockMs
              )
            );
            trace.push({
              action: "busyCommit",
              state: {
                active: host.activeCount,
                evictedInFlight,
                inFlight: 0,
                maxActive: host.maxActiveTenants,
                rev: totalCommits,
              },
            });
          } else {
            clockMs += 50;
            yield* Effect.promise(() => host.hibernateIdle(clockMs));
            trace.push({
              action: "hibernate",
              state: {
                active: host.activeCount,
                evictedInFlight,
                inFlight: 0,
                maxActive: host.maxActiveTenants,
                rev: totalCommits,
              },
            });
          }
        }

        const ok = yield* runTraceConformance(tenantHostSpec, trace);
        expect(ok.proved).toBe(true);
        expect(ok.valid).toBe(true);
        expect(ok.certificateValid).toBe(true);

        // Negative bug-model trace: illegal eviction of an in-flight tenant.
        const buggyTrace = [
          ...trace,
          {
            action: "hibernate",
            state: {
              active: 0,
              evictedInFlight: 1,
              inFlight: 1,
              maxActive: 2,
              rev: totalCommits,
            },
          },
        ];
        const bug = yield* runTraceConformance(tenantHostSpec, buggyTrace);
        expect(bug.proved).toBe(false);
        expect(bug.valid).toBe(false);
        expect(bug.certificateValid).toBe(false);
        expect(bug.failedAt).toBe(trace.length);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "FairSemaphore + ApiKeyRegistry live admission trace conforms to bounded-queue & auth spec and rejects overcommit bug trace",
    {
      ops: Arbitrary.array(admissionOpArb, { maxLength: 14, minLength: 3 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const sem = new FairSemaphore({
          maxConcurrent: 2,
          maxQueueDepth: 2,
          maxTenantQueueDepth: 2,
          queueTimeoutMs: 5000,
        });
        const keys = new ApiKeyRegistry();
        const good = keys.create({
          scopes: ["read", "write"],
          tenants: ["t1"],
        });
        const revoked = keys.create({ scopes: ["write"], tenants: ["t1"] });
        keys.revoke(revoked.id);

        const heldReleases: (() => void)[] = [];
        const pendingWaiters: Promise<void>[] = [];
        let unauthAdmitted = 0;

        const snap = () => {
          const st = sem.stats();
          return {
            active: st.active,
            maxConc: sem.maxConcurrent,
            maxQueue: sem.maxQueueDepth,
            queued: st.queued,
            shed: st.shed,
            unauthAdmitted,
          };
        };

        const trace: TraceEntry<ReturnType<typeof snap>>[] = [
          { state: snap() },
        ];

        for (const op of ops) {
          if (op === "acquire") {
            const p = sem.acquire("t1").then(
              (release) => {
                heldReleases.push(release);
              },
              () => {
                // Shed on overload: tracked in sem.stats().shed.
              }
            );
            pendingWaiters.push(p);
            // Flush microtasks so immediate acquires/sheds settle before snapshot.
            yield* Effect.promise(() => Promise.resolve());
            trace.push({ action: "acquire", state: snap() });
          } else if (op === "release") {
            const rel = heldReleases.shift();
            if (rel !== undefined) {
              rel();
              yield* Effect.promise(() => Promise.resolve());
            }
            trace.push({ action: "release", state: snap() });
          } else if (op === "authValid") {
            const chk = keys.authenticate(good.secret, "read", "t1");
            expect(chk.ok).toBe(true);
            trace.push({ action: "authCheck", state: snap() });
          } else {
            const chk = keys.authenticate(revoked.secret, "write", "t1");
            if (chk.ok) {
              unauthAdmitted += 1;
            }
            expect(chk.ok).toBe(false);
            trace.push({ action: "authCheck", state: snap() });
          }
        }

        // Drain any held leases so all queued waiters settle cleanly without timers lingering.
        while (heldReleases.length > 0) {
          const rel = heldReleases.shift();
          rel?.();
          yield* Effect.promise(() => Promise.resolve());
        }
        yield* Effect.promise(() => Promise.allSettled(pendingWaiters));

        const ok = yield* runTraceConformance(admissionSpec, trace);
        expect(ok.proved).toBe(true);
        expect(ok.valid).toBe(true);
        expect(ok.certificateValid).toBe(true);

        // Negative bug-model trace: active overcommits past maxConc = 2.
        const last = trace.at(-1)?.state ?? snap();
        const buggyTrace = [
          ...trace,
          {
            action: "acquire",
            state: {
              ...last,
              active: sem.maxConcurrent + 1,
            },
          },
        ];
        const bug = yield* runTraceConformance(admissionSpec, buggyTrace);
        expect(bug.proved).toBe(false);
        expect(bug.valid).toBe(false);
        expect(bug.certificateValid).toBe(false);
        expect(bug.failedAt).toBe(trace.length);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "startLionServer live HTTP commit + CAS conflict trace conforms to monotonic revision spec and rejects revision-regression bug trace",
    {
      ops: Arbitrary.array(serverOpArb, { maxLength: 8, minLength: 2 }),
    },
    ({ ops }) =>
      Effect.promise(async () => {
        const srv = await startLionServer({ port: 0 });
        try {
          const initRes = await fetch(`${srv.url}/v1/commit`, {
            body: JSON.stringify({
              program: ["relation", "item", ["id", "val"], { key: ["id"] }],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(initRes.status).toBe(200);
          const initBody = (await initRes.json()) as { revision: number };
          expect(initBody.revision).toBe(1);

          let rev = initBody.revision;
          let prevRev = rev;
          let casConflicts = 0;
          let staleAccepted = 0;

          const trace: TraceEntry<{
            readonly casConflicts: number;
            readonly prevRev: number;
            readonly rev: number;
            readonly staleAccepted: number;
          }>[] = [{ state: { casConflicts, prevRev, rev, staleAccepted } }];

          for (const [idx, op] of ops.entries()) {
            if (op === "commitOk") {
              const res = await fetch(`${srv.url}/v1/commit`, {
                body: JSON.stringify({
                  expectedRevision: rev,
                  program: ["fact", ["item", `k${idx}`, idx]],
                }),
                headers: { "content-type": "application/json" },
                method: "POST",
              });
              expect(res.status).toBe(200);
              const body = (await res.json()) as { revision: number };
              prevRev = rev;
              rev = body.revision;
              trace.push({
                action: "commit",
                state: { casConflicts, prevRev, rev, staleAccepted },
              });
            } else if (op === "casStale") {
              const res = await fetch(`${srv.url}/v1/commit`, {
                body: JSON.stringify({
                  expectedRevision: 0,
                  program: ["fact", ["item", `stale${idx}`, idx]],
                }),
                headers: { "content-type": "application/json" },
                method: "POST",
              });
              prevRev = rev;
              if (res.status === 409) {
                casConflicts += 1;
              } else {
                staleAccepted += 1;
              }
              trace.push({
                action: "casConflict",
                state: { casConflicts, prevRev, rev, staleAccepted },
              });
            } else {
              const res = await fetch(`${srv.url}/v1/eval`, {
                body: JSON.stringify({
                  program: ["query", ["item", "?id", "?v"]],
                }),
                headers: { "content-type": "application/json" },
                method: "POST",
              });
              expect(res.status).toBe(200);
              prevRev = rev;
              trace.push({
                action: "read",
                state: { casConflicts, prevRev, rev, staleAccepted },
              });
            }
          }

          const ok = await Effect.runPromise(
            runTraceConformance(serverCasSpec, trace)
          );
          expect(ok.proved).toBe(true);
          expect(ok.valid).toBe(true);
          expect(ok.certificateValid).toBe(true);

          // Negative bug-model trace: stale write regresses revision below prevRev.
          const buggyTrace = [
            ...trace,
            {
              action: "commit",
              state: {
                casConflicts,
                prevRev: rev,
                rev: Math.max(0, rev - 1),
                staleAccepted: 1,
              },
            },
          ];
          const bug = await Effect.runPromise(
            runTraceConformance(serverCasSpec, buggyTrace)
          );
          expect(bug.proved).toBe(false);
          expect(bug.valid).toBe(false);
          expect(bug.certificateValid).toBe(false);
          expect(bug.failedAt).toBe(trace.length);
        } finally {
          await srv.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect(
    "formal CLI distributed-protocols TLA+ spec verifies all safety, liveness, refinement, and mandatory negative bug-model proofs",
    () =>
      Effect.gen(function* () {
        const specPath = join(
          import.meta.dirname,
          "../../specs/distributed-protocols-tla.lion.json"
        );
        const program = JSON.parse(readFileSync(specPath, "utf8")) as unknown;
        const db = new LogicDatabase();
        const rows = (yield* run(program, stdlib, {
          database: db,
        })) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(rows.length).toBe(8);
        for (const row of rows) {
          expect(row.holds, `expected ${row.name} to hold`).toBe(true);
          expect(row.valid, `expected ${row.name} proof to be valid`).toBe(
            true
          );
        }
        const negModels = rows.filter((r) => r.kind.includes("(neg)"));
        expect(negModels.length).toBeGreaterThanOrEqual(3);
      })
  );
});
