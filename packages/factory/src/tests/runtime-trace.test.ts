import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { generateSigningKeyPair } from "@lionlang/core/logic";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildSanitizedGitEnv,
  createLocalCliHarness,
  createMockHarness,
  isAgySuccessStatus,
  loadStagePoliciesFromFactory,
  openFactoryRuntime,
  resolveNextStage,
  verifyFactoryEnvelope,
} from "../index.ts";

const REPO_FACTORY_DIR = resolve(import.meta.dirname, "../../../../factory");

const taskSlug = Arbitrary.schema(
  Schema.Literals(["issue-101", "issue-202", "cve-303", "perf-404"])
);

const shaHex = Arbitrary.schema(
  Schema.Literals([
    "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    "833a96d204bcd59f28d6be420c5de1a747093d9a",
    "cae0a752099e396040e45cf13961258c46f135f0",
  ])
);

describe("Durable Lion Factory runtime, reconciler, WAL idempotency, and live proof/trace conformance", () => {
  it.effect.prop(
    "reconciler enforces human gates, SHA-pinned reviews, idempotent webhooks, Datomic time travel, and kernel-valid proof/trace conformance",
    { headSha: shaHex, taskId: taskSlug },
    ({ headSha, taskId }) =>
      Effect.promise(async () => {
        const storeDir = mkdtempSync(join(tmpdir(), "lion-factory-store-"));
        try {
          const harness = createMockHarness((req) =>
            req.stage === "review" ? { reviewVerdict: "approved" } : {}
          );
          const rt = await openFactoryRuntime({ harness, storeDir });

          // Enqueue task + verify idempotency on duplicate delivery ID
          const rev1 = await rt.enqueueTask({
            deliveryId: `del-${taskId}`,
            headSha,
            maxRetries: 3,
            sourceKind: "webhook",
            stage: "triage",
            taskId,
            worker: "triage",
          });
          const revDup = await rt.enqueueTask({
            deliveryId: `del-${taskId}`,
            headSha,
            maxRetries: 3,
            sourceKind: "webhook",
            stage: "triage",
            taskId,
            worker: "triage",
          });
          expect(revDup).toBe(rev1);

          // Step 1: triage -> spec
          const s1 = await rt.step();
          expect(s1.executedCount).toBe(1);

          // Preview shows open_gate (cannot skip required spec human gate!)
          const gatePreview = await rt.previewNextActs();
          expect(gatePreview.some((a) => a.kind === "open_gate")).toBe(true);
          expect(gatePreview.some((a) => a.kind === "dispatch_stage")).toBe(
            false
          );

          // Step 2: opens gate and pauses in waiting_gate
          await rt.step();

          // Approve human gate on exact head SHA -> unlocks spec -> implement -> review -> verify -> handoff
          await rt.approveGate(
            taskId,
            "proof_architecture_signoff",
            headSha,
            "approved"
          );

          for (let i = 0; i < 6; i += 1) {
            const st = await rt.step();
            if (st.idle) {
              break;
            }
          }

          // Datomic time travel back to rev1 shows original triage state
          const past = await rt.inspectAsOf(rev1);
          expect(past).toEqual([
            { stage: "triage", status: "running", taskId },
          ]);

          // Live proof/trace conformance + Ed25519 ProofEnvelope
          const keyPair = await Effect.runPromise(generateSigningKeyPair());
          const { envelope, report } = await rt.verifyRunTrace(keyPair);
          expect(report.proved).toBe(true);
          expect(report.kernelValid).toBe(true);
          expect(report.steps).toBeGreaterThanOrEqual(6);
          expect(envelope).toBeDefined();
          const envCheck = await verifyFactoryEnvelope(
            envelope as NonNullable<typeof envelope>
          );
          expect(envCheck.valid).toBe(true);

          // Fail-closed merge guard
          expect(rt.authorizeMerge(false, true, report)).toBe(false);
          expect(rt.authorizeMerge(true, false, report)).toBe(false);
          expect(rt.authorizeMerge(true, true, report)).toBe(true);

          // CALM analysis reports structured coordination points
          expect(rt.calm().effectTiers.run_task).toBe("cartesian");
        } finally {
          rmSync(storeDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "LocalCliHarness executes shell stages cleanly inside isolated git worktrees with sanitized git env",
    { marker: taskSlug },
    ({ marker }) =>
      Effect.promise(async () => {
        const repoDir = mkdtempSync(join(tmpdir(), "lion-factory-repo-"));
        const env = buildSanitizedGitEnv();
        try {
          spawnSync("git", ["init", "-q"], { cwd: repoDir, env });
          spawnSync("git", ["config", "user.email", "test@lion.local"], {
            cwd: repoDir,
            env,
          });
          spawnSync("git", ["config", "user.name", "Lion Factory Test"], {
            cwd: repoDir,
            env,
          });
          writeFileSync(join(repoDir, "marker.txt"), `${marker}\n`, "utf8");
          spawnSync("git", ["add", "marker.txt"], { cwd: repoDir, env });
          spawnSync("git", ["commit", "-q", "-m", "init"], {
            cwd: repoDir,
            env,
          });
          const sha = spawnSync("git", ["rev-parse", "HEAD"], {
            cwd: repoDir,
            encoding: "utf8",
            env,
          }).stdout.trim();

          const localHarness = createLocalCliHarness({
            defaultHarness: "shell",
            isolateWorktree: true,
          });
          const out = await localHarness.executeStage({
            attempt: 0,
            explicitHarness: "shell",
            headSha: sha,
            prompt: "cat marker.txt",
            repoRoot: repoDir,
            scopeWorker: "foreman",
            stage: "verify",
            taskId: marker,
            worker: "verifier",
          });
          expect(out.ok).toBe(true);
          expect(out.harness).toBe("shell");
          expect(out.executionMode).toBe("child_run");
          expect(out.output.trim()).toBe(marker);
          expect(out.nextHeadSha).toBe(sha);
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "compiles stage policies directly from factory/factory.yaml via Lion Datalog and routes dynamic transitions with verified runtime-kernel",
    {
      gateDecision: Arbitrary.schema(
        Schema.Literals(["approved", "revise", ""])
      ),
      requested: Arbitrary.schema(Schema.Literals(["", "end", "implement"])),
      verdict: Arbitrary.schema(
        Schema.Literals(["approved", "changes_requested", "none"])
      ),
    },
    ({ gateDecision, requested, verdict }) =>
      Effect.promise(async () => {
        const policies = await loadStagePoliciesFromFactory(REPO_FACTORY_DIR);
        const byStage = new Map(policies.map((p) => [p.stage, p]));
        expect(byStage.get("triage")?.nextStage).toBe("spec");
        expect(byStage.get("spec")?.requiresGate).toBe(true);
        expect(byStage.get("spec")?.gateName).toBe(
          "proof_architecture_signoff"
        );
        expect(byStage.get("review")?.nextStage).toBe("verify");
        expect(byStage.get("verify")?.nextStage).toBe("handoff");
        expect(byStage.get("handoff")?.requiresReview).toBe(true);

        // Verified kernel routing invariants
        expect(
          resolveNextStage("review", "verify", true, verdict, "", requested)
        ).toBe(verdict === "changes_requested" ? "implement" : "verify");
        expect(
          resolveNextStage("triage", "spec", true, "none", "", requested)
        ).toBe(requested === "end" ? "end" : "spec");
        expect(
          resolveNextStage("verify", "handoff", false, "none", "", "")
        ).toBe("implement");
        expect(
          resolveNextStage("spec", "implement", true, "none", "revise", "")
        ).toBe("spec");
        expect(
          resolveNextStage(
            "spec",
            "implement",
            true,
            verdict,
            gateDecision,
            requested
          )
        ).toBe(gateDecision === "revise" ? "spec" : "implement");
        expect(isAgySuccessStatus("SUCCESS")).toBe(true);
        expect(isAgySuccessStatus("ERROR")).toBe(false);
        expect(isAgySuccessStatus("CANCELLED")).toBe(false);
      }),
    { arbitrary: { runs: 6 } }
  );
});
