import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { methodRevision } from "../engineering.ts";
import {
  computeFactoryHealthMetrics,
  evaluateTaskMergeAuthorization,
} from "../factory-metrics.ts";
import {
  buildSanitizedGitEnv,
  createFactoryOrchestrator,
  createInitialUiState,
  evaluateFactoryUiTree,
  type FactoryUiTab,
  formatAcpSessionUpdate,
  isAcpSuccessStopReason,
  loadFactoryConfigSnapshot,
  startFactoryStudioServer,
  verifyFactoryUiTree,
} from "../index.ts";
import { evaluateApplicableScorers } from "../scorers.ts";
import { makeHermeticAcpCommand } from "./hermetic.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const REPO_FACTORY_DIR = resolve(REPO_ROOT, "factory");
const REPO_INTENT_DB = resolve(REPO_FACTORY_DIR, "project.json");

const uiTabArb = Arbitrary.schema(
  Schema.Literals(["runs", "guardrails", "factory"])
);

const deliveryIdArb = Arbitrary.schema(
  Schema.Literals(["deliv-alpha-1", "deliv-beta-2", "deliv-gamma-3"])
);

const initTempRepo = (dir: string): void => {
  const env = buildSanitizedGitEnv();
  spawnSync("git", ["init", "-q"], { cwd: dir, env });
  spawnSync("git", ["config", "user.email", "test@lion.local"], {
    cwd: dir,
    env,
  });
  spawnSync("git", ["config", "user.name", "Lion Factory Test"], {
    cwd: dir,
    env,
  });
  writeFileSync(join(dir, "README.md"), "# temp repo\n", "utf8");
  spawnSync("git", ["add", "README.md"], { cwd: dir, env });
  spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, env });
};

describe("Lion Software Factory operational console, editable guardrails, webhooks, automations & branch merge", () => {
  it.effect.prop(
    "evaluates 3-tab operational Lion UI (without demo clutter or harness pickers) and passes @lionlang/ui/verify across every tab",
    [uiTabArb],
    ([tab]) =>
      Effect.promise(async () => {
        const config = await loadFactoryConfigSnapshot({
          factoryDir: REPO_FACTORY_DIR,
          projectDbPath: REPO_INTENT_DB,
        });
        expect(config.ofsReport.ok).toBe(true);
        expect(config.intentReport?.ok).toBe(true);
        expect(config.guardrails.length).toBeGreaterThanOrEqual(8);
        expect(
          config.workers
            .filter(
              (w) => w.provider === "codex" && w.reasoningLevel === "xhigh"
            )
            .map((w) => w.name)
        ).toEqual(["architect", "implementer", "reviewer"]);
        expect(
          config.workers.filter((w) => w.provider === "antigravity")
        ).toHaveLength(3);

        const ui = createInitialUiState(config);
        ui.activeTab = tab as FactoryUiTab;
        const tree = await evaluateFactoryUiTree(config, [], ui);
        const serialized = JSON.stringify(tree);
        expect(serialized).not.toContain("wb-harness-select");
        expect(serialized).not.toContain("Break-It");
        expect(serialized).not.toContain("Fill Example");
        expect(serialized).not.toContain("Step 1 Act");
        // Every ui/badge must render visible child text (not an empty pill)
        const assertBadgesNonEmpty = (node: unknown): void => {
          if (node === null || typeof node !== "object") {
            return;
          }
          const rec = node as {
            readonly $ui?: string;
            readonly children?: readonly unknown[];
          };
          if (rec.$ui === "badge") {
            expect((rec.children ?? []).join("").trim().length).toBeGreaterThan(
              0
            );
          }
          for (const child of rec.children ?? []) {
            assertBadgesNonEmpty(child);
          }
        };
        assertBadgesNonEmpty(tree);
        const report = await verifyFactoryUiTree(tree);
        expect(report.violations).toEqual([]);
        expect(report.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "serves operational live-shell UI, CSRF-protected actions, editable guardrails, config reload, HMAC webhooks, and automation triggers",
    [deliveryIdArb],
    ([deliveryId]) =>
      Effect.promise(async () => {
        const tempRoot = mkdtempSync(join(tmpdir(), "lion-srv-repo-"));
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-srv-rt-"));
        const tempIntentDb = join(runtimeDir, "project.json");
        copyFileSync(REPO_INTENT_DB, tempIntentDb);
        initTempRepo(tempRoot);

        const webhookSecret = "test-hmac-secret-key";
        const handle = await startFactoryStudioServer({
          acpCommand: makeHermeticAcpCommand("studio"),
          verifyCandidate: (dir) => ({
            ok:
              readFileSync(join(dir, "studio.txt"), "utf8") ===
              "delivered studio\n",
          }),
          factoryDir: REPO_FACTORY_DIR,
          projectDbPath: tempIntentDb,
          port: 0,
          repoRoot: tempRoot,
          runtimeDir,
          webhookSecrets: { GITHUB_TOKEN: webhookSecret },
        });
        try {
          // 1. Live-shell HTML & @lionlang/ui static assets
          const homeRes = await fetch(`${handle.url}/`);
          expect(homeRes.status).toBe(200);
          const homeHtml = await homeRes.text();
          expect(homeHtml).toContain('id="lion-live-root"');
          expect(homeHtml).toContain("/assets/live-shell.js");
          expect(homeHtml).toContain("/assets/styles.css");

          const jsRes = await fetch(`${handle.url}/assets/live-shell.js`);
          expect(jsRes.status).toBe(200);
          expect((await jsRes.text()).length).toBeGreaterThan(1000);

          // 2. /api/ops/ui & CSRF-protected /api/ops/action
          const uiRes = await fetch(`${handle.url}/api/ops/ui?tab=factory`);
          expect(uiRes.status).toBe(200);
          const uiJson = (await uiRes.json()) as {
            readonly activeTab: string;
            readonly rev: number;
            readonly tree: { readonly $ui: string };
          };
          expect(uiJson.activeTab).toBe("factory");
          expect(uiJson.tree.$ui).toBe("stack");

          const csrfFail = await fetch(`${handle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { tab: "guardrails", type: "set-tab" },
              value: "guardrails",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(csrfFail.status).toBe(403);

          const owned = `${handle.url}/api/ops`;
          const draft = `client-bound-${deliveryId}`;
          await fetch(`${owned}/action?client=first`, {
            body: JSON.stringify({
              action: { type: "update-draft", field: "goal" },
              value: draft,
            }),
            headers: { "content-type": "application/json", "x-lion-ops": "1" },
            method: "POST",
          });
          expect(
            await (await fetch(`${owned}/ui?client=first&tab=runs`)).text()
          ).toContain(draft);
          expect(
            await (await fetch(`${owned}/ui?client=second&tab=runs`)).text()
          ).not.toContain(draft);
          await fetch(`${owned}/ui?client=second&tab=factory`);
          expect(
            await (await fetch(`${owned}/ui?client=first`)).text()
          ).toContain(draft);
          const stream = await fetch(`${owned}/events?client=first&tab=runs`);
          const reader = stream.body?.getReader();
          const firstFrame = await reader?.read();
          await reader?.cancel();
          expect(new TextDecoder().decode(firstFrame?.value)).toContain(draft);
          // 3. Add and then disable a guardrail live via UI actions
          const initialCount = handle.getConfig().guardrails.length;
          const retired = handle.getConfig().disabledGuardrails;
          expect(retired.map((g) => g.topic)).toEqual([
            "antigravity-acp-transport",
          ]);
          expect(handle.getConfig().guardrails.map((g) => g.topic)).toContain(
            "factory-acp-providers"
          );
          await fetch(`${handle.url}/api/ops/action?client=first`, {
            body: JSON.stringify({
              action: { field: "guardrailStatement", type: "update-draft" },
              value: `Always verify ACP telemetry on ${deliveryId}`,
            }),
            headers: {
              "content-type": "application/json",
              "x-lion-ops": "1",
            },
            method: "POST",
          });
          const addRes = await fetch(
            `${handle.url}/api/ops/action?client=first`,
            {
              body: JSON.stringify({
                action: { type: "add-guardrail" },
                value: null,
              }),
              headers: {
                "content-type": "application/json",
                "x-lion-ops": "1",
              },
              method: "POST",
            }
          );
          expect(addRes.status).toBe(200);
          expect(handle.getConfig().guardrails.length).toBe(initialCount + 1);

          const disableRes = await fetch(
            `${handle.url}/api/ops/action?client=first`,
            {
              body: JSON.stringify({
                action: { type: "disable-guardrail" },
                value: null,
              }),
              headers: {
                "content-type": "application/json",
                "x-lion-ops": "1",
              },
              method: "POST",
            }
          );
          expect(disableRes.status).toBe(200);
          expect(handle.getConfig().guardrails.length).toBe(initialCount);
          expect(handle.getConfig().disabledGuardrails).toHaveLength(
            retired.length + 1
          );

          // Restore disabled guardrail cleanly via UI action
          const disabledId = handle
            .getConfig()
            .disabledGuardrails.find((g) =>
              g.statement.includes(deliveryId)
            )?.id;
          expect(disabledId).toBeDefined();
          await fetch(`${handle.url}/api/ops/action?client=first`, {
            body: JSON.stringify({
              action: { type: "select-intent" },
              value: disabledId,
            }),
            headers: {
              "content-type": "application/json",
              "x-lion-ops": "1",
            },
            method: "POST",
          });
          const restoreRes = await fetch(
            `${handle.url}/api/ops/action?client=first`,
            {
              body: JSON.stringify({
                action: { type: "restore-guardrail" },
                value: null,
              }),
              headers: {
                "content-type": "application/json",
                "x-lion-ops": "1",
              },
              method: "POST",
            }
          );
          expect(restoreRes.status).toBe(200);
          expect(handle.getConfig().guardrails.length).toBe(initialCount + 1);
          expect(handle.getConfig().disabledGuardrails).toEqual(retired);

          // 4. Config hot-reload endpoint
          const reloadRes = await fetch(`${handle.url}/api/factory/reload`, {
            method: "POST",
          });
          expect(reloadRes.status).toBe(200);

          // 5. Real HMAC-SHA256 webhook verification + delivery deduplication
          const payload = JSON.stringify({
            autoStart: false,
            goal: `Investigate CI failure ${deliveryId}`,
            title: `CI hook ${deliveryId}`,
          });
          const badSigRes = await fetch(
            `${handle.url}/api/webhooks/ci-failure-hook`,
            {
              body: payload,
              headers: {
                "content-type": "application/json",
                "x-github-delivery": deliveryId,
                "x-hub-signature-256": "sha256=deadbeef",
              },
              method: "POST",
            }
          );
          expect(badSigRes.status).toBe(401);

          const unresolved = JSON.stringify({
            autoStart: false,
            title: "Investigate CI failure",
            goal: "Test UnnamedGadget and UnlistedDevice",
          });
          const invalid = await fetch(
            `${handle.url}/api/webhooks/ci-failure-hook`,
            {
              body: unresolved,
              headers: {
                "content-type": "application/json",
                "x-github-delivery": deliveryId,
                "x-hub-signature-256": `sha256=${createHmac("sha256", webhookSecret).update(unresolved).digest("hex")}`,
              },
              method: "POST",
            }
          );
          expect(invalid.status).toBe(400);
          expect(await invalid.text()).toMatch(
            /unnamedgadget.*unlisteddevice/u
          );
          expect(handle.orchestrator.listTasks()).toHaveLength(0);

          const validSig = `sha256=${createHmac("sha256", webhookSecret).update(payload).digest("hex")}`;
          const hookRes = await fetch(
            `${handle.url}/api/webhooks/ci-failure-hook`,
            {
              body: payload,
              headers: {
                "content-type": "application/json",
                "x-github-delivery": deliveryId,
                "x-hub-signature-256": validSig,
              },
              method: "POST",
            }
          );
          expect(hookRes.status).toBe(201);

          const dupHookRes = await fetch(
            `${handle.url}/api/webhooks/ci-failure-hook`,
            {
              body: payload,
              headers: {
                "content-type": "application/json",
                "x-github-delivery": deliveryId,
                "x-hub-signature-256": validSig,
              },
              method: "POST",
            }
          );
          expect(dupHookRes.status).toBe(200);
          const dupJson = (await dupHookRes.json()) as {
            readonly deduplicated: boolean;
          };
          expect(dupJson.deduplicated).toBe(true);

          // 6. Real automation trigger endpoint
          const autoRes = await fetch(
            `${handle.url}/api/automations/weekly-proof-health/trigger`,
            {
              body: JSON.stringify({ autoStart: false }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }
          );
          expect(autoRes.status).toBe(201);
          const autoJson = (await autoRes.json()) as {
            readonly task: { readonly id: string; readonly title: string };
          };
          expect(autoJson.task.title).toContain("Weekly Proof Health");

          // 7. Run task through gate -> approve -> complete -> verify telemetry & @lionlang/ui/verify -> delete
          const paused = await handle.orchestrator.runTaskUntilPause(
            autoJson.task.id
          );
          const pausedSnap = structuredClone(paused);
          expect(pausedSnap.status).toBe("waiting_gate");
          expect(pausedSnap.stageRuns[0]?.totalTokens).toBe(1450);
          expect(pausedSnap.stageRuns[0]?.durationMs).toBeGreaterThanOrEqual(0);

          await handle.orchestrator.decideGate(autoJson.task.id, {
            decision: "approved",
            feedback: "Proceed through clean-context review",
          });
          const completed = await handle.orchestrator.runTaskUntilPause(
            autoJson.task.id
          );
          expect(completed.status).toBe("completed");
          expect(completed.mergeAuthorized).toBe(true);

          const config = handle.getConfig();
          const ui = createInitialUiState(config);
          ui.selectedTaskId = pausedSnap.id;
          const gateReport = await verifyFactoryUiTree(
            await evaluateFactoryUiTree(config, [pausedSnap], ui)
          );
          expect(gateReport.violations).toEqual([]);
          expect(gateReport.hardPassed).toBe(true);

          const doneReport = await verifyFactoryUiTree(
            await evaluateFactoryUiTree(config, [completed], ui)
          );
          expect(doneReport.violations).toEqual([]);
          expect(doneReport.hardPassed).toBe(true);

          const delRes = await fetch(
            `${handle.url}/api/factory/tasks/${encodeURIComponent(autoJson.task.id)}`,
            { method: "DELETE" }
          );
          expect(delRes.status).toBe(200);
          expect(handle.orchestrator.getTask(autoJson.task.id)).toBeUndefined();
        } finally {
          await handle.close();
          rmSync(runtimeDir, { force: true, recursive: true });
          rmSync(tempRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "FactoryOrchestrator executes real ACP stages, enforces fail-closed mergeTaskBranch, and lands real git --ff-only commits",
    [Arbitrary.schema(Schema.Literals(["audit-proofs", "verify-gates"]))],
    ([slug]) =>
      Effect.promise(async () => {
        const tempRoot = mkdtempSync(join(tmpdir(), "lion-merge-repo-"));
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-factory-rt-"));
        try {
          initTempRepo(tempRoot);
          let checks = 0;
          const orch = createFactoryOrchestrator({
            acpCommand: makeHermeticAcpCommand(slug),
            idleTimeoutMs: 60_000 + slug.length,
            verifyCandidate: (dir) => ({
              output: "counterexample from controller",
              ok:
                ++checks > 1 &&
                readFileSync(join(dir, `${slug}.txt`), "utf8") ===
                  `delivered ${slug}\n`,
            }),
            factoryDir: REPO_FACTORY_DIR,
            projectDbPath: REPO_INTENT_DB,
            repoRoot: tempRoot,
            runtimeDir,
          });
          try {
            const task = await orch.createTask({
              autoStart: false,
              goal: `Execute mixed-provider Lion ACP task for ${slug}`,
              title: `Task ${slug}`,
            });
            expect(task.branch).toBe(`factory/${task.id}`);
            expect(task.worktreePath).not.toBeNull();

            const atGate = await orch.runTaskUntilPause(task.id);
            expect(atGate.status).toBe("waiting_gate");
            expect(atGate.stageRuns[0]?.sessionId).toBe("acp-test-0001");
            expect(atGate.stageRuns[0]?.totalTokens).toBe(1450);
            expect(atGate.stageRuns[0]?.timing).toMatchObject({
              idleTimeoutMs: 60_000 + slug.length,
              timeoutMs: null,
              inherited: false,
            });

            await expect(orch.mergeTaskBranch(task.id)).rejects.toThrow(
              "Fail-closed merge guard rejected"
            );

            await orch.decideGate(task.id, {
              decision: "approved",
              feedback: "Proceed to implementation and adversarial review",
            });
            const done = await orch.runTaskUntilPause(task.id);
            expect(done.status).toBe("completed");
            expect(done.intervened).toBe(true);
            expect(
              done.stageRuns.findLast((r) => r.stage === "verify")?.acceptedSha
            ).toBe(done.headSha);
            expect(
              done.stageRuns
                .filter((r) => r.stage === "verify")
                .map((r) => r.ok)
            ).toEqual([false, true]);
            expect(
              done.stageRuns.findLast((r) => r.stage === "implement")
                ?.promptPreview
            ).toContain("counterexample from controller");
            expect(done.headSha).not.toBe(done.baseSha);
            const reviewRun = done.stageRuns.find((r) => r.stage === "review");
            expect(reviewRun?.promptPreview).toContain(
              "Clean-Context Review Diff"
            );
            for (const run of done.stageRuns) {
              const codex = ["spec", "implement", "review"].includes(run.stage);
              expect(run.provider).toBe(codex ? "codex" : "antigravity");
              expect(run.modelId).toBe(
                codex ? "gpt-6.3-astra" : "gemini-4-carbon-medium"
              );
              expect(run.reasoningLevel).toBe(codex ? "xhigh" : undefined);
              expect(run.output).toContain(
                "mode=" +
                  (codex
                    ? run.stage === "review"
                      ? "read-only"
                      : "agent"
                    : "auto")
              );
            }
            expect(done.traceReport?.kernelValid).toBe(true);
            expect(done.mergeAuthorized).toBe(true);

            const authorized = (task: typeof done) =>
              evaluateTaskMergeAuthorization({
                task,
                autonomyMode: "risk_tiered",
                maxAutoFiles: 10,
                circuitBreakerOpen: false,
                traceOk: true,
                revision: methodRevision(task, REPO_INTENT_DB),
              }).mergeAuthorized;
            expect(authorized(done)).toBe(true);
            expect(
              authorized({ ...done, gitDiff: `${done.gitDiff}changed` })
            ).toBe(false);
            for (const stage of ["review", "verify"]) {
              const stageRuns = done.stageRuns.map((r) => {
                if (r.stage !== stage) {
                  return r;
                }
                const { application, ...rest } = r;
                expect(application).toBeDefined();
                return rest;
              });
              expect(authorized({ ...done, stageRuns })).toBe(false);
            }
            const merged = await orch.mergeTaskBranch(task.id);
            expect(merged.mergedAt).not.toBeNull();
            expect(checks).toBe(3);
            expect(orch.getMetrics().outcomes.verifiedUnreverted).toBe(1);
            expect(orch.getMetrics().outcomes.verificationRejections).toBe(1);
            expect(merged.mergedSha).toBe(merged.headSha);
            const outcomes = (change: Partial<typeof merged>) =>
              computeFactoryHealthMetrics({
                tasks: [{ ...merged, ...change }],
                maxConcurrentWorkers: 1,
                runningWorkers: 0,
                failureThreshold: 3,
              }).outcomes;
            for (const change of [
              { mergedSha: merged.baseSha },
              { revertedAt: new Date().toISOString() },
              {
                stageRuns: merged.stageRuns.filter(
                  (r) => r.stage !== "verify" || !r.ok
                ),
              },
            ]) {
              expect(outcomes(change)).toMatchObject({
                verifiedUnreverted: 0,
                tokensPerVerifiedChange: null,
              });
            }
            expect(
              outcomes({
                stageRuns: merged.stageRuns.map((r) => ({
                  ...r,
                  totalTokens: -1,
                })),
              })
            ).toMatchObject({
              verifiedUnreverted: 1,
              tokensPerVerifiedChange: null,
            });
            const review = merged.stageRuns.findLast(
              (r) => r.stage === "review"
            );
            if (!review) {
              throw new Error("Missing review");
            }
            for (const verdict of ["approved", "changes_requested"] as const) {
              const scores = await evaluateApplicableScorers({
                projectDbPath: REPO_INTENT_DB,
                factoryDir: REPO_FACTORY_DIR,
                isTaskComplete: false,
                stage: "verify",
                task: {
                  ...merged,
                  stageRuns: [
                    ...merged.stageRuns,
                    { ...review, reviewVerdict: verdict },
                  ],
                },
              });
              expect(scores.map((s) => s.passed)).toEqual([
                verdict === "approved",
              ]);
            }
            expect(merged.worktreePath).toBeNull();
            expect(readFileSync(join(tempRoot, `${slug}.txt`), "utf8")).toBe(
              `delivered ${slug}\n`
            );
          } finally {
            orch.dispose();
          }
        } finally {
          rmSync(tempRoot, { force: true, recursive: true });
          rmSync(runtimeDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "formats ACP session/update notifications and validates ACP stopReason fail-closed",
    [
      Arbitrary.schema(
        Schema.Literals(["end_turn", "cancelled", "max_tokens", "refusal"])
      ),
      Arbitrary.schema(
        Schema.Literals(["run_command", "write_to_file", "read_file"])
      ),
    ],
    ([stopReason, toolName]) => {
      expect(isAcpSuccessStopReason(stopReason)).toBe(
        stopReason === "end_turn"
      );

      const deltaEv = formatAcpSessionUpdate({
        content: { text: "VERDICT: APPROVED", type: "text" },
        sessionUpdate: "agent_message_chunk",
      });
      expect(deltaEv.text).toBe("VERDICT: APPROVED");

      const toolEv = formatAcpSessionUpdate({
        args: {
          CommandLine: `bun -e '\nconst x = "${toolName}";\nconsole.log(x);\n'`,
          Path: "packages/factory/src/acp-client.ts",
        },
        name: toolName,
        sessionUpdate: "tool_call_update",
        status: "completed",
      });
      expect(toolEv.text).toContain(`[acp:tool:${toolName}]`);
      expect(toolEv.text.trim().includes("\n")).toBe(false);

      const usageEv = formatAcpSessionUpdate({
        sessionUpdate: "usage_update",
        size: 1_048_576,
        used: 4200,
      });
      expect(usageEv.totalTokens).toBe(4200);
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "isolates multiline [acp:tool:*] commands from Decision Brief / Summary prose and strips file:// links",
    [
      Arbitrary.schema(
        Schema.Literals(["openIntentDatabase", "verifyFactory", "auditProofs"])
      ),
    ],
    ([leakToken]) =>
      Effect.promise(async () => {
        const config = await loadFactoryConfigSnapshot({
          factoryDir: REPO_FACTORY_DIR,
          projectDbPath: REPO_INTENT_DB,
        });
        const ui = createInitialUiState(config);
        ui.selectedTaskId = "task-multiline-test";
        const mockTask = {
          activeStageRunning: false,
          autoRunning: false,
          baseSha: "111111111111",
          branch: "factory/task-multiline-test",
          createdAt: "2026-12-11T14:00:00.000Z",
          envelopeHash: null,
          gate: {
            decision: "pending" as const,
            gateName: "proof_architecture_signoff",
            requiredSha: "111111111111",
            stage: "spec",
          },
          gitDiff: "",
          gitStatus: "",
          goal: "Verify multiline tool traces stay out of Decision Brief",
          harness: "agy-acp" as const,
          headSha: "111111111111",
          id: "task-multiline-test",
          mergeAuthorized: false,
          mergedAt: null,
          mergedSha: null,
          proposedActs: [],
          revision: 1,
          stage: "spec",
          stageRuns: [
            {
              durationMs: 4200,
              executionMode: "child_run" as const,
              exitCode: 0,
              finishedAt: "2026-12-11T14:00:04.200Z",
              harness: "agy-acp" as const,
              headSha: "111111111111",
              modelId: "gemini-4-carbon-medium",
              ok: true,
              output: [
                '[acp:init] server="Antigravity ACP" session=s1',
                "[acp:tool:run_command] $ bun -e '",
                `import { ${leakToken} } from "./packages/factory/src/index.ts";`,
                "console.log(1);",
                "'",
                "[acp:tool:read_file] /tmp/.lion/factory/worktrees/task-multiline-test/factory/factory.yaml",
                "## Scope Classification",
                "",
                "- **Plan**: Update [`factory.yaml`](file:///tmp/repo/factory/factory.yaml#L1-L5) safely.",
                "[acp:result] stopReason=end_turn tokens=1234",
              ].join("\n"),
              promptPreview: "Stage: triage",
              sessionId: "s1",
              stage: "triage",
              startedAt: "2026-12-11T14:00:00.000Z",
              stopReason: "end_turn",
              totalTokens: 1234,
              worker: "foreman",
            },
          ],
          status: "waiting_gate" as const,
          title: "Multiline test",
          traceReport: null,
          updatedAt: "2026-12-11T14:00:04.200Z",
          worktreePath: "/tmp/.lion/factory/worktrees/task-multiline-test",
        };
        const tree = await evaluateFactoryUiTree(config, [mockTask], ui);
        const findNode = (
          node: unknown,
          key: string
        ): Record<string, unknown> | null => {
          if (node === null || typeof node !== "object") {
            return null;
          }
          const rec = node as {
            readonly children?: readonly unknown[];
            readonly props?: Record<string, unknown>;
          };
          if (rec.props?.key === key) {
            return rec as Record<string, unknown>;
          }
          for (const ch of rec.children ?? []) {
            const hit = findNode(ch, key);
            if (hit !== null) {
              return hit;
            }
          }
          return null;
        };
        const brief = findNode(tree, "gate-brief-prose");
        expect(brief).not.toBeNull();
        const briefText = JSON.stringify(brief);
        expect(briefText).not.toContain(leakToken);
        expect(briefText).not.toContain("file://");
        expect(briefText).toContain("Scope Classification");
        expect(briefText).toContain("`factory.yaml`");

        const report = await verifyFactoryUiTree(tree);
        expect(report.violations).toEqual([]);
        expect(report.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 3 } }
  );
});
