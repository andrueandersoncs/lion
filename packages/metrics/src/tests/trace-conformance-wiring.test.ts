import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { handleOpsBoardAction, OPS_BOARD_QUERY_PRESETS } from "../ops-board.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  auditStateMachineBugModel,
  collectVerificationBugModelAtoms,
} from "../policy/verification-bug-model.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  projectRuntimeTrace,
  type TraceConformanceModel,
  verifyBugModelRejectsTrace,
  verifyRuntimeTraceConformance,
} from "../trace-conformance.ts";
import {
  queryWorkFeatureWiring,
  recordWorkFeatureWiring,
} from "../work-provenance.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const auditEventArb = Arbitrary.schema(
  Schema.Literals(["step", "stutter", "reset"])
);

const auditConformanceModel: TraceConformanceModel = {
  actionProperty: [
    "lambda",
    ["s", "s2"],
    ["number/greaterThanOrEqualTo", ["object/get", "s2", "count"], 0],
  ],
  actions: {
    reset: ["lambda", ["s", "s2"], ["=", ["object/get", "s2", "count"], 0]],
    step: [
      "lambda",
      ["s", "s2"],
      [
        "=",
        ["object/get", "s2", "count"],
        ["number/add", ["object/get", "s", "count"], 1],
      ],
    ],
  },
  init: ["lambda", ["s"], ["=", ["object/get", "s", "count"], 0]],
  invariant: [
    "lambda",
    ["s"],
    ["number/greaterThanOrEqualTo", ["object/get", "s", "count"], 0],
  ],
  stuttering: true,
};

describe("Closed-loop trace conformance & negative bug-model Mission Control + AGENTS.md wiring", () => {
  it("verifies all 11 modular Mission Control formal/SMT/trace and TLA+ proofs", () => {
    const checks = runOpsFormalVerification(REPO_ROOT);
    for (const reqName of [
      "trace_conformance:projected_trace_length_exact",
      "trace_conformance:bug_model_rejection_fail_closed",
      "trace_conformance:policy_missing_bug_model_exact",
      "trace_conformance:live_proof_trace_positive_and_negative",
      "trace_conformance:conformance_budget_smt",
      "trace_conformance:define_then_enumerate_surface",
      "tla:trace_conformance_and_bug_model_safety",
      "tla:buggy_missing_negative_bug_model_caught",
      "tla:buggy_certify_invalid_trace_caught",
      "tla:trace_conformance_audit_liveness",
      "tla:trace_conformance_refines_audit_contract",
    ]) {
      const match = checks.find((c) => c.name === reqName);
      expect(match, `Missing Mission Control proof ${reqName}`).toBeDefined();
      expect(
        match?.holds,
        `Mission Control proof ${reqName} failed: ${match?.detail ?? ""}`
      ).toBe(true);
      expect(match?.valid, `Proof ${reqName} proof/valid? false`).toBe(true);
    }
  });

  it("audits distributed-protocols-tla and trace-conformance TLA+ shards with positive models paired to negative bug models", () => {
    const distributedPath =
      "packages/cli/specs/distributed-protocols-tla.lion.json";
    const opsTlaPath =
      "packages/metrics/ops/proofs/trace-conformance-and-bug-models.tla.lion.json";
    for (const rel of [distributedPath, opsTlaPath]) {
      const parsed = JSON.parse(readFileSync(join(REPO_ROOT, rel), "utf8"));
      const audit = auditStateMachineBugModel(rel, parsed);
      expect(audit).toBeDefined();
      expect(audit?.positiveModelCount ?? 0).toBeGreaterThanOrEqual(1);
      expect(audit?.negativeBugModelCount ?? 0).toBeGreaterThanOrEqual(1);
    }
    const atoms = collectVerificationBugModelAtoms(
      REPO_ROOT
    ) as readonly (readonly unknown[])[];
    expect(atoms.length).toBeGreaterThanOrEqual(2);
    for (const atom of atoms) {
      const pos = Number(atom[2] ?? 0);
      const neg = Number(atom[4] ?? 0);
      if (pos > 0) {
        expect(
          neg,
          `Missing negative bug model for ${JSON.stringify(atom[1])}`
        ).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it.effect.prop(
    "dogfoods closed-loop runtime trace projection, proof/trace certification, and fail-closed bug-model rejection",
    {
      events: Arbitrary.array(auditEventArb, { maxLength: 10, minLength: 1 }),
    },
    ({ events }) =>
      Effect.gen(function* () {
        const trace = projectRuntimeTrace({ count: 0 }, events, (prev, ev) => {
          if (ev === "step") {
            return { action: "step", state: { count: prev.count + 1 } };
          }
          if (ev === "reset") {
            return { action: "reset", state: { count: 0 } };
          }
          return { state: { count: prev.count } };
        });
        expect(trace.length).toBe(events.length + 1);

        const okReport = yield* verifyRuntimeTraceConformance(
          "ops-trace-conformance-dogfood",
          auditConformanceModel,
          trace
        );
        expect(okReport.proved).toBe(true);
        expect(okReport.valid).toBe(true);
        expect(okReport.certificateValid).toBe(true);
        expect(okReport.steps).toBe(events.length);

        const buggyTrace = [...trace, { action: "step", state: { count: -1 } }];
        const rejected = yield* verifyBugModelRejectsTrace(
          "ops-trace-conformance-bug-dogfood",
          auditConformanceModel,
          buggyTrace
        );
        expect(rejected).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "dogfoods Mission Control Board trace-conformance-smt preset, work/feature_wiring, and verified UI tabs",
    () =>
      Effect.gen(function* () {
        expect(OPS_BOARD_QUERY_PRESETS["trace-conformance-smt"]).toBeDefined();

        const tmp = mkdtempSync(join(tmpdir(), "lion-trace-conf-wiring-"));
        try {
          const storePath = join(tmp, "project.sqlite");
          const handle = yield* Effect.promise(() =>
            openSharedQueueSession(REPO_ROOT, storePath)
          );
          try {
            const defaults = createDefaultOpsUiState();
            const boardRes = yield* Effect.promise(() =>
              handleOpsBoardAction({
                action: {
                  preset: "trace-conformance-smt",
                  type: "board-eval-preset",
                },
                drafts: defaults.drafts,
                replicaHandle: handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            expect(boardRes.boardEvalResult?.ok).toBe(true);
            expect(boardRes.boardEvalResult?.holds).toBe(true);
            expect(boardRes.boardEvalResult?.valid).toBe(true);
            expect(boardRes.boardEvalResult?.engine).toBe("proof/smt");

            yield* Effect.promise(() =>
              recordWorkFeatureWiring(handle.session, {
                agentsMdWired: true,
                area: "metrics",
                dogfoodStatus: "active",
                featureId: "res-closed-loop-trace-conformance-and-bug-models",
                opsWired: true,
              })
            );
            const wiringRows = yield* Effect.promise(() =>
              queryWorkFeatureWiring(handle.session)
            );
            expect(
              wiringRows.some(
                (w) =>
                  w.featureId ===
                    "res-closed-loop-trace-conformance-and-bug-models" &&
                  w.opsWired &&
                  w.agentsMdWired &&
                  w.dogfoodStatus === "active"
              )
            ).toBe(true);

            const snap = yield* Effect.promise(() =>
              collectOpsSnapshot({
                handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            const cleanSnap = {
              ...snap,
              inboxItems: [],
              researchRuns: [],
              roadmap: [],
              scoutLeads: [],
              workerRuns: [],
            };
            for (const tab of ["overview", "board", "proofs"] as const) {
              const ui = buildOpsDashboardUi(
                cleanSnap,
                { ...defaults, activeTab: tab },
                [],
                REPO_ROOT
              );
              const report = yield* verifyUiTree(ui);
              expect(report.violations).toEqual([]);
            }
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it("documents closed-loop runtime trace conformance and negative bug-model policy in docs-model/repo/{agents,guidelines}.json", () => {
    const agentsModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/agents.json"),
      "utf8"
    );
    const guidelinesModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/guidelines.json"),
      "utf8"
    );
    expect(agentsModel).toContain("trace-conformance.ts");
    expect(agentsModel).toContain("verification-bug-model.json");
    expect(guidelinesModel).toContain("projectRuntimeTrace");
    expect(guidelinesModel).toContain("verifyBugModelRejectsTrace");
    expect(guidelinesModel).toContain("trace-conformance-smt");
  });
});
