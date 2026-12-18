import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { canonicalSortedJson, sha256Hex } from "@lionlang/core";
import { FsObjectStore } from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import { vi } from "vitest";
import {
  classifyChangeRisk,
  createMockHarness,
  isProtectedPath,
  loadStagePoliciesFromFactory,
  openFactoryRuntime,
} from "../index.ts";
import {
  buildTraceProof,
  ObjectStoreJournalStore,
  openJournal,
  type TraceProofCertificate,
  verifyTraceProof,
} from "../lion-journal.ts";
import {
  copyDb,
  evalLion,
  evalLionSync,
  generateSigningKeyPair,
  quoteFactExpr,
} from "../lion-runtime.ts";
import { verifyFactoryRunTrace } from "../runtime-trace.ts";

const root = resolve(import.meta.dirname, "../../../..");
const ids = Arbitrary.schema(Schema.Literals(["alpha", "beta-2", "task:3"]));
const seed = (taskId: string) => ({
  deliveryId: taskId,
  headSha: "abc123",
  maxRetries: 2,
  sourceKind: "webhook",
  stage: "triage",
  taskId,
  worker: "triage",
});
const retries = { arbitrary: { runs: 3 } };

it.effect.prop(
  "every non-success exhausts consistently and reset changes durable action identity",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      for (const mode of ["throw", "cancel", "malformed", "returned"]) {
        const storeDir = mkdtempSync(join(tmpdir(), "runtime-fail-"));
        const seen: string[] = [];
        const harness = createMockHarness((req) => {
          seen.push(req.idempotencyKey ?? "");
          if (seen.length > 2) {
            return {};
          }
          switch (mode) {
            case "throw":
              throw new Error("worker died");
            case "cancel":
              return { stopReason: "cancelled" };
            case "malformed":
              return { nextHeadSha: "" };
            default:
              return { ok: false };
          }
        });
        const options = { harness, maxRetries: 2, storeDir };
        try {
          let rt = await openFactoryRuntime(options);
          const delivery = await rt.enqueueTask(seed(taskId));
          expect((await rt.verifyRunTrace()).report.proved).toBe(false);
          for (const [attempt, status] of [
            [1, "running"],
            [2, "failed"],
            [0, "running"],
          ] as const) {
            if (attempt === 0) {
              await rt.resetTaskForRetry(taskId);
            }
            await rt.step();
            const stage = attempt === 0 ? "spec" : "triage";
            const expected = [{ taskId, stage, status }];
            expect(await rt.inspectAsOf(rt.journal.revision)).toEqual(expected);
            const before = rt.trace();
            rt = await openFactoryRuntime(options);
            expect(rt.trace()).toEqual(before);
            expect(rt.trace().at(-1)?.state).toMatchObject({
              stage,
              status,
              retries: attempt,
            });
            expect(await rt.previewNextActs()).toHaveLength(
              status === "failed" ? 0 : 1
            );
          }
          expect(await rt.enqueueTask(seed(taskId))).toBe(delivery);
          expect(seen.every(Boolean)).toBe(true);
          expect(new Set(seen).size).toBe(3);
          const { report } = await rt.verifyRunTrace();
          expect(report.matchedActions).toEqual([
            "dispatch_stage",
            "dispatch_stage",
            "retry_reset",
            "dispatch_stage",
          ]);
          expect(report.completed).toBe(false);
          expect(rt.authorizeMerge(true, true, report)).toBe(false);
        } finally {
          rmSync(storeDir, { recursive: true, force: true });
        }
      }
    }),
  retries
);

it.effect.prop(
  "checks exact durable actions, decisions and policy before authorizing a completed run",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const rt = await openFactoryRuntime({
        maxRetries: 2,
        harness: createMockHarness((req) =>
          req.stage === "review" ? { reviewVerdict: "approved" } : {}
        ),
      });
      await rt.enqueueTask(seed(taskId));
      await rt.step();
      await rt.step();
      await expect(
        rt.approveGate(taskId, "wrong", "abc123", "approved")
      ).rejects.toThrow();
      await expect(
        rt.approveGate(
          taskId,
          "proof_architecture_signoff",
          "def456",
          "approved"
        )
      ).rejects.toThrow();
      await rt.approveGate(
        taskId,
        "proof_architecture_signoff",
        "abc123",
        "approved"
      );
      for (let i = 0; i < 5; i += 1) {
        await rt.step();
      }
      const { report } = await rt.verifyRunTrace();
      expect(report.completed).toBe(true);
      expect(rt.authorizeMerge(true, true, report)).toBe(true);
      expect(rt.authorizeMerge(true, true, { ...report })).toBe(false);
      const trace = rt.trace();
      for (let i = 1; i < trace.length; i += 1) {
        const step = trace[i];
        const previous = trace[i - 1];
        if (!(step && previous)) {
          throw new Error("Missing step");
        }
        const prefix = trace.slice(0, i);
        const suffix = trace.slice(i + 1);
        for (const traceEntries of [
          [...prefix, ...suffix],
          [...prefix, step, step, ...suffix],
          [...prefix.slice(0, -1), step, previous, ...suffix],
          [
            ...prefix,
            {
              ...step,
              action:
                step.action === "record_review"
                  ? "dispatch_stage"
                  : "record_review",
            },
            ...suffix,
          ],
          [
            ...prefix,
            { ...step, state: { ...step.state, headSha: "other" } },
            ...suffix,
          ],
        ]) {
          expect(
            (
              await verifyFactoryRunTrace({
                traceEntries,
                database: rt.journal.database,
                maxRetriesBound: 2,
              })
            ).report.proved
          ).toBe(false);
        }
      }
      await rt.journal.commit(
        quoteFactExpr(["review_verdict", taskId, "abc123", "changes_requested"])
      );
      expect(rt.authorizeMerge(true, true, report)).toBe(false);
      expect((await rt.verifyRunTrace()).report.proved).toBe(false);
    }),
  retries
);

it.effect.prop(
  "routes by explicit events despite declaration order and rejects unsupported selectors",
  [ids],
  ([id]) =>
    Effect.promise(async () => {
      const dir = mkdtempSync(join(tmpdir(), "runtime-policy-"));
      const raw = readFileSync(
        join(root, "factory/factory.yaml"),
        "utf8"
      ).replace("proof_architecture_signoff", id);
      const file = join(dir, "factory.yaml");
      const review = raw.indexOf("    review:\n");
      const verify = raw.indexOf("    verify:\n");
      const handoff = raw.indexOf("    handoff:\n");
      const reordered =
        raw.slice(0, review) +
        raw.slice(verify, handoff) +
        raw.slice(review, verify) +
        raw.slice(handoff);
      try {
        writeFileSync(file, reordered);
        const policies = await loadStagePoliciesFromFactory(dir);
        expect(policies.find((p) => p.stage === "review")?.routes.success).toBe(
          "verify"
        );
        const options = {
          factoryDir: dir,
          maxRetries: 2,
          storeDir: join(dir, "store"),
        };
        const rt = await openFactoryRuntime(options);
        await rt.enqueueTask(seed(id));
        await rt.step();
        await rt.step();
        await rt.approveGate(id, id, "abc123", "revise");
        expect((await rt.previewNextActs())[0]?.kind).toBe("open_gate");
        expect((await rt.verifyRunTrace()).report.proved).toBe(true);
        writeFileSync(
          file,
          reordered.replace(
            `${id}:\n          x-lion-on`,
            "alternate:\n          x-lion-on"
          )
        );
        expect((await rt.verifyRunTrace()).report.proved).toBe(false);
        const reopened = await openFactoryRuntime(options);
        expect(reopened.trace()).toEqual(rt.trace());
        expect((await reopened.verifyRunTrace()).report.proved).toBe(false);
        await expect(reopened.step()).rejects.toThrow();
        for (const bad of [
          raw.replace(
            "x-lion-on: answered",
            "if: free form\n          x-lion-on: answered"
          ),
          raw.replace("x-lion-on: answered", "x-lion-on: unknown"),
          raw.replace("x-lion-on: answered", "x-lion-on: success"),
          raw.replace(
            "      gates:",
            "      gates:\n        other:\n          when: always"
          ),
        ]) {
          writeFileSync(file, bad);
          await expect(loadStagePoliciesFromFactory(dir)).rejects.toThrow();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  retries
);

it.prop(
  "protects core kernel, Lean proofs, factory rules, and policy targets including normalized paths",
  [ids],
  ([id]) => {
    for (const target of [
      "packages/core/src/index.ts",
      `packages/core/src/${id}.ts`,
      `packages/factory/src/${id}.ts`,
      `.lion/proofs/kernel-v2/${id}.mjs`,
      `factory/${id}.yaml`,
      `policy/${id}.json`,
      `docs-model/${id}.json`,
      "package.json",
      "bun.lock",
    ]) {
      expect(isProtectedPath(target), target).toBe(true);
      expect(classifyChangeRisk([target], 10)).toBe("high");
      expect(classifyChangeRisk([`./${target}`], 10)).toBe("high");
    }
    expect(isProtectedPath(`packages/core/src/tests/${id}.test.ts`)).toBe(
      false
    );
    expect(isProtectedPath(`packages/factory/src/tests/${id}.test.ts`)).toBe(
      false
    );
  }
);

it.effect.prop(
  "the journal stays authoritative when completion fails after the worker returns",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const storeDir = mkdtempSync(join(tmpdir(), "factory-interrupt-"));
      const effects: string[] = [];
      const options = {
        maxRetries: 2,
        storeDir,
        harness: createMockHarness((req) => {
          effects.push(req.idempotencyKey ?? "");
          return {};
        }),
      };
      try {
        const rt = await openFactoryRuntime(options);
        await rt.enqueueTask(seed(taskId));
        const before = rt.trace();
        const commit = rt.journal.commit.bind(rt.journal);
        const intercept = vi
          .spyOn(rt.journal, "commit")
          .mockImplementation((program, opts) =>
            opts?.idempotencyKey?.startsWith("act:")
              ? Promise.reject(new Error("simulated crash"))
              : commit(program, opts)
          );
        try {
          await expect(rt.step()).rejects.toThrow("simulated crash");
        } finally {
          intercept.mockRestore();
        }
        expect(rt.trace()).toEqual(before);
        const reopened = await openFactoryRuntime(options);
        expect(reopened.trace()).toEqual(before);
        await expect(reopened.step()).rejects.toThrow(
          "Unresolved worker delivery"
        );
        expect(effects).toHaveLength(1);
        expect((await reopened.verifyRunTrace()).report.proved).toBe(false);
      } finally {
        rmSync(storeDir, { force: true, recursive: true });
      }
    }),
  retries
);

it.effect.prop(
  "v1 trace history remains readable and cannot be advanced or promoted to v2 evidence",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const storeDir = mkdtempSync(join(tmpdir(), "factory-history-"));
      try {
        const journal = await openJournal(
          new ObjectStoreJournalStore(new FsObjectStore(storeDir))
        );
        await journal.commit([
          "begin",
          [
            "rel",
            "run_task",
            ["quote", ["any", "any", "any", "any", "any", "any", "any"]],
          ],
          [
            "rel",
            "trace_step",
            [
              "quote",
              [
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
                "any",
              ],
            ],
          ],
          quoteFactExpr([
            "run_task",
            taskId,
            "handoff",
            "foreman",
            "abc123",
            0,
            2,
            "completed",
          ]),
          quoteFactExpr([
            "trace_step",
            0,
            "",
            taskId,
            "init",
            "triage",
            "running",
            "abc123",
            0,
            false,
            false,
            false,
          ]),
          quoteFactExpr([
            "trace_step",
            1,
            "",
            taskId,
            "emit_handoff",
            "handoff",
            "completed",
            "abc123",
            0,
            false,
            false,
            true,
          ]),
        ]);
        const opened = await openFactoryRuntime({ storeDir, maxRetries: 2 });
        expect(opened.trace().map((e) => e.action)).toEqual([
          "init",
          "emit_handoff",
        ]);
        expect(await opened.inspectAsOf(opened.journal.revision)).toEqual([
          { taskId, stage: "handoff", status: "completed" },
        ]);
        const { report } = await opened.verifyRunTrace();
        expect(report.proved).toBe(false);
        expect(opened.authorizeMerge(true, true, report)).toBe(false);
        await expect(opened.step()).rejects.toThrow("Legacy");
      } finally {
        rmSync(storeDir, { force: true, recursive: true });
      }
    }),
  retries
);

it.effect.prop(
  "only evidence matching the reviewed head can enter verification and an informational exit cannot authorize merge",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const answer = await openFactoryRuntime({
        maxRetries: 2,
        harness: createMockHarness(() => ({ requestedNextStage: "end" })),
      });
      await answer.enqueueTask(seed(taskId));
      await answer.step();
      const { report } = await answer.verifyRunTrace();
      expect(report.completed).toBe(true);
      expect(answer.authorizeMerge(true, true, report)).toBe(false);
      const rt = await openFactoryRuntime({
        maxRetries: 2,
        harness: createMockHarness(({ stage }) =>
          stage === "review"
            ? { nextHeadSha: "stale", reviewVerdict: "approved" }
            : {}
        ),
      });
      await rt.enqueueTask(seed(taskId));
      await rt.step();
      await rt.step();
      await rt.approveGate(taskId, rt.gateFor("spec"), "abc123", "approved");
      for (let n = 0; n < 3; n += 1) {
        await rt.step();
      }
      expect(rt.trace().at(-1)?.state).toMatchObject({
        stage: "review",
        reviewPassed: false,
        retries: 1,
        headSha: "abc123",
      });
      await expect(
        rt.recordReviewVerdict(taskId, "stale", "approved")
      ).rejects.toThrow();
      await rt.recordReviewVerdict(taskId, "abc123", "changes_requested");
      expect(rt.trace().at(-1)?.state).toMatchObject({
        stage: "implement",
        status: "failed",
        reviewPassed: false,
      });
      expect((await rt.verifyRunTrace()).report.matchedActions.at(-1)).toBe(
        "record_review"
      );
    }),
  retries
);

it.effect.prop(
  "invalidates handoff evidence on direct edits, swapped databases and writes during verification",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const rt = await openFactoryRuntime({
        maxRetries: 2,
        harness: createMockHarness(({ stage }) =>
          stage === "review" ? { reviewVerdict: "approved" } : {}
        ),
      });
      await rt.enqueueTask(seed(taskId));
      await rt.step();
      await rt.step();
      await rt.approveGate(taskId, rt.gateFor("spec"), "abc123", "approved");
      for (let i = 0; i < 5; i += 1) {
        await rt.step();
      }
      const { database, revision } = rt.journal;
      const first = await rt.verifyRunTrace();
      expect(rt.authorizeMerge(true, true, first.report)).toBe(true);
      const edit = (verdict: string) =>
        quoteFactExpr(["review_verdict", taskId, "abc123", verdict]);
      const initialRev = database.revision;
      await evalLion(edit("changes_requested"), { database });
      expect(database.revision).toBeGreaterThan(initialRev);
      expect(rt.journal.revision).toBe(revision);
      expect(rt.authorizeMerge(true, true, first.report)).toBe(false);
      expect((await rt.verifyRunTrace()).report.proved).toBe(false);
      await evalLion(edit("approved"), { database });
      expect(rt.authorizeMerge(true, true, first.report)).toBe(false);
      const fresh = await rt.verifyRunTrace();
      expect(rt.authorizeMerge(true, true, fresh.report)).toBe(true);
      const other = copyDb(database);
      // A replacement snapshot can carry the same numeric revision.
      other.revision = database.revision;
      const replaced = vi
        .spyOn(rt.journal, "database", "get")
        .mockReturnValue(other);
      try {
        expect(rt.authorizeMerge(true, true, fresh.report)).toBe(false);
      } finally {
        replaced.mockRestore();
      }
      const keyPair = await generateSigningKeyPair();
      const inFlight = rt.verifyRunTrace(keyPair);
      evalLionSync(
        quoteFactExpr([
          "score_record",
          taskId,
          "probe",
          "review",
          0,
          "new",
          1,
          true,
          "now",
        ]),
        { database }
      );
      const raced = await inFlight;
      expect(raced.report.proved).toBe(false);
      expect(raced.envelope).toBeUndefined();
      expect(rt.authorizeMerge(true, true, raced.report)).toBe(false);
    }),
  retries
);

it.effect.prop(
  "trace proof rejects unsafe states, bypassed gates, unreviewed handoffs, decreasing seq, and arbitrary garbage even with valid chained digests",
  [ids],
  ([taskId]) =>
    Effect.promise(async () => {
      const rt = await openFactoryRuntime({
        maxRetries: 2,
        harness: createMockHarness((req) =>
          req.stage === "review" ? { reviewVerdict: "approved" } : {}
        ),
      });
      await rt.enqueueTask(seed(taskId));
      await rt.step();
      await rt.step();
      await rt.approveGate(taskId, rt.gateFor("spec"), "abc123", "approved");
      for (let i = 0; i < 5; i += 1) {
        await rt.step();
      }
      const genuine = (await rt.verifyRunTrace()).report
        .proof as TraceProofCertificate;
      expect(genuine).not.toBeNull();
      expect(verifyTraceProof(genuine)).toBe(true);

      const forgeCert = (
        concrete: readonly {
          readonly action?: string;
          readonly state: unknown;
        }[],
        matchedActions: readonly string[],
        revision: string,
        policy?: TraceProofCertificate["spec"]["policy"]
      ): Record<string, unknown> => {
        const stateDigests: string[] = [];
        for (let idx = 0; idx < concrete.length; idx += 1) {
          stateDigests.push(
            sha256Hex(
              canonicalSortedJson({
                action: idx === 0 ? null : (concrete[idx]?.action ?? null),
                index: idx,
                prevDigest: idx === 0 ? null : stateDigests[idx - 1],
                revision,
                state: concrete[idx]?.state,
              })
            )
          );
        }
        return {
          cert: { inv: stateDigests, tag: "inv" },
          kind: "trace",
          matchedActions,
          revision,
          spec: {
            ...(policy === undefined ? {} : { policy }),
            trace: ["quote", concrete],
          },
          stateDigests,
          steps: matchedActions.length,
        };
      };

      const origTrace = genuine.spec.trace[1] as readonly {
        readonly action?: string;
        readonly state: Record<string, unknown>;
      }[];

      // 1. Arbitrary non-Factory garbage objects (previously passed tautological prop = new Set(stateDigests))
      const garbageTrace = [
        { state: { bogus: "step0" } },
        { action: "fake", state: { bogus: "step1" } },
      ];
      expect(
        buildTraceProof({
          concrete: garbageTrace,
          matchedActions: ["fake"],
          revision: genuine.revision,
        })
      ).toBeNull();
      expect(
        verifyTraceProof(forgeCert(garbageTrace, ["fake"], genuine.revision))
      ).toBe(false);

      // 2. Premature completed handoff with reviewPassed = false
      const unreviewed = origTrace.map((entry, idx) =>
        idx === origTrace.length - 1
          ? {
              ...entry,
              state: {
                ...entry.state,
                state: {
                  ...(entry.state.state as Record<string, unknown>),
                  reviewPassed: false,
                  status: "completed",
                },
              },
            }
          : entry
      );
      expect(
        buildTraceProof({
          concrete: unreviewed,
          matchedActions: genuine.matchedActions,
          ...(genuine.spec.policy === undefined
            ? {}
            : { policy: genuine.spec.policy }),
          revision: genuine.revision,
        })
      ).toBeNull();
      expect(
        verifyTraceProof(
          forgeCert(
            unreviewed,
            genuine.matchedActions,
            genuine.revision,
            genuine.spec.policy
          )
        )
      ).toBe(false);

      // 3. Bypassed required gate (removing open_gate + approve_gate steps)
      const bypassed = origTrace.filter(
        (e) => e.action !== "open_gate" && e.action !== "approve_gate"
      );
      const bypassedActions = bypassed.slice(1).map((e) => e.action as string);
      expect(
        buildTraceProof({
          concrete: bypassed,
          matchedActions: bypassedActions,
          ...(genuine.spec.policy === undefined
            ? {}
            : { policy: genuine.spec.policy }),
          revision: genuine.revision,
        })
      ).toBeNull();
      expect(
        verifyTraceProof(
          forgeCert(
            bypassed,
            bypassedActions,
            genuine.revision,
            genuine.spec.policy
          )
        )
      ).toBe(false);

      // 4. Decreasing seq number
      const badSeq = origTrace.map((entry, idx) =>
        idx === 1 ? { ...entry, state: { ...entry.state, seq: 0 } } : entry
      );
      expect(
        verifyTraceProof(
          forgeCert(
            badSeq,
            genuine.matchedActions,
            genuine.revision,
            genuine.spec.policy
          )
        )
      ).toBe(false);

      // 5. Policy-stripped forged trace (policy: undefined) with fabricated headSha MUST be rejected!
      const forgedNoPolicy = [
        {
          state: {
            event: {
              action: "init",
              headSha: "sha-init",
              stage: "triage",
              worker: "w1",
            },
            revision: genuine.revision,
            seq: 1,
            state: {
              gateApproved: false,
              gateRequired: false,
              headSha: "sha-init",
              retries: 0,
              reviewPassed: false,
              stage: "triage",
              status: "running",
            },
            taskId: "t-forged",
          },
        },
        {
          action: "dispatch_stage",
          state: {
            event: { action: "dispatch_stage", result: "failure" },
            revision: genuine.revision,
            seq: 2,
            state: {
              gateApproved: true,
              gateRequired: false,
              headSha: "malicious-unreviewed-sha",
              retries: 0,
              reviewPassed: true,
              stage: "handoff",
              status: "running",
            },
            taskId: "t-forged",
          },
        },
        {
          action: "emit_handoff",
          state: {
            event: { action: "emit_handoff" },
            revision: genuine.revision,
            seq: 3,
            state: {
              gateApproved: true,
              gateRequired: false,
              headSha: "malicious-unreviewed-sha",
              retries: 0,
              reviewPassed: true,
              stage: "handoff",
              status: "completed",
            },
            taskId: "t-forged",
          },
        },
      ];
      expect(
        buildTraceProof({
          concrete: forgedNoPolicy,
          matchedActions: ["dispatch_stage", "emit_handoff"],
          revision: genuine.revision,
        })
      ).toBeNull();
      expect(
        verifyTraceProof(
          forgeCert(
            forgedNoPolicy,
            ["dispatch_stage", "emit_handoff"],
            genuine.revision
          )
        )
      ).toBe(false);

      // 6. Round-2 Blocker 8: malformed policy.policies[0].routes = null with matching digest MUST return false (never throw TypeError!)
      const badPolicy = {
        maxRetries: 3,
        policies: [
          {
            gateName: null,
            requiresGate: false,
            requiresReview: false,
            routes: null,
            stage: "triage",
          },
        ],
      };
      const badRev = sha256Hex(
        canonicalSortedJson([
          "factory:2",
          badPolicy.maxRetries,
          badPolicy.policies,
        ])
      );
      const badPolicyTrace = forgedNoPolicy.map((entry) => ({
        ...entry,
        state: { ...entry.state, revision: badRev },
      }));
      expect(
        verifyTraceProof(
          forgeCert(
            badPolicyTrace,
            ["dispatch_stage", "emit_handoff"],
            badRev,
            badPolicy as unknown as TraceProofCertificate["spec"]["policy"]
          )
        )
      ).toBe(false);

      // 7. Round-3 Risk 5: sparse policy.policies MUST NOT crash buildTraceProof;
      // verifyTraceProof MUST reject extra top-level keys and mutated concrete[0].action!
      const sparsePolicies = new Array(
        1
      ) as TraceProofCertificate["spec"]["policy"] extends {
        readonly policies: infer P;
      }
        ? P
        : never;
      const sparseRev = sha256Hex(
        canonicalSortedJson(["factory:2", 3, sparsePolicies])
      );
      expect(
        buildTraceProof({
          concrete: forgedNoPolicy,
          matchedActions: ["dispatch_stage", "emit_handoff"],
          policy: { maxRetries: 3, policies: sparsePolicies },
          revision: sparseRev,
        })
      ).toBeNull();
      expect(verifyTraceProof({ ...genuine, evilExtra: true })).toBe(false);
      const mutatedFirst = {
        ...genuine,
        spec: {
          ...genuine.spec,
          trace: [
            "quote",
            [
              { ...(origTrace[0] as object), action: "forged_init_action" },
              ...origTrace.slice(1),
            ],
          ],
        },
      };
      expect(verifyTraceProof(mutatedFirst)).toBe(false);

      // 8. Round-4 Risk 3: extra keys on spec.policy MUST be rejected, and buildTraceProof rejects concrete[0].action!
      expect(
        verifyTraceProof({
          ...genuine,
          spec: {
            ...genuine.spec,
            policy: { ...genuine.spec.policy, spoofed: "evil" },
          },
        })
      ).toBe(false);
      expect(
        buildTraceProof({
          concrete: [
            {
              ...(origTrace[0] as { readonly state: unknown }),
              action: "forged_init_action",
            },
            ...origTrace.slice(1),
          ],
          matchedActions: genuine.matchedActions,
          ...(genuine.spec.policy === undefined
            ? {}
            : { policy: genuine.spec.policy }),
          revision: genuine.revision,
        })
      ).toBeNull();
    }),
  retries
);
