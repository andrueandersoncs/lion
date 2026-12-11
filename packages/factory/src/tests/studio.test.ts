import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  type AcpServerCommand,
  buildFactoryStudioSnapshot,
  buildSanitizedGitEnv,
  createFactoryOrchestrator,
  createInitialUiState,
  evaluateFactoryUiTree,
  type FactoryUiTab,
  formatAcpSessionUpdate,
  isAcpSuccessStopReason,
  renderFactoryStudioHtml,
  type StudioSnapshot,
  startFactoryStudioServer,
  verifyFactoryUiTree,
} from "../index.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const REPO_FACTORY_DIR = resolve(REPO_ROOT, "factory");
const REPO_INTENT_DB = resolve(REPO_FACTORY_DIR, "intent/intent-db.json");
const REPO_SPECS_DIR = resolve(REPO_ROOT, "specs/factory");

const adversarialTextArb = Arbitrary.schema(
  Schema.Literals([
    "</script><script>alert(1)</script>",
    '<img src=x onerror="evil()">',
    "Normal text & quotes \" ' < >",
    "Line separator \u2028 and paragraph \u2029",
    `Backtick \`template\` ${"$"}{injection}`,
  ])
);

const uiTabArb = Arbitrary.schema(
  Schema.Literals(["workbench", "blueprint", "proofs", "workers", "intent"])
);

const liveMutationArb = Arbitrary.schema(
  Schema.Literals(["bypass_gate", "leak_secret", "infinite_loop"])
);

const makeHermeticAcpCommand = (commitSlug?: string): AcpServerCommand => {
  const script = `
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const commitSlug = ${JSON.stringify(commitSlug ?? "")};
let buf = "";
let cwd = process.cwd();
let model = "";
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (d) => {
  buf += d.toString("utf8");
  const lines = buf.split("\\n");
  buf = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Test Server", version: "1.5.29" } } });
    } else if (msg.method === "session/new") {
      cwd = msg.params.cwd;
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-test-0001", models: { currentModelId: "gemini-4-neon-high" } } });
    } else if (msg.method === "session/set_model") {
      model = msg.params.modelId;
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/set_mode") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/prompt") {
      const text = msg.params?.prompt?.[0]?.text ?? "";
      if (commitSlug && text.includes("Stage: implement")) {
        writeFileSync(cwd + "/" + commitSlug + ".txt", "delivered " + commitSlug + "\\n", "utf8");
        spawnSync("git", ["add", commitSlug + ".txt"], { cwd });
        spawnSync("git", ["commit", "-q", "-m", "feat: " + commitSlug], { cwd });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-test-0001", update: { sessionUpdate: "tool_call_update", name: "run_command", status: "completed", args: { CommandLine: "git commit" } } } });
      }
      const reply = text.includes("Stage: review")
        ? "Clean-context ACP review complete (model=" + model + ").\\nVERDICT: APPROVED"
        : "ACP stage completed (model=" + model + ").";
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-test-0001", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn", usage: { totalTokens: 1200 } } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      process.exit(0);
    }
  }
});
`;
  return { args: ["-e", script], command: "bun" };
};

const makeMinimalSnapshot = (payload: string): StudioSnapshot => ({
  generatedAt: "2026-12-10T00:00:00.000Z",
  intent: {
    appliesTo: [],
    intents: [
      {
        conf: 9000,
        ev: [{ loc: "turn:1", quote: payload, src: "session:test" }],
        id: "intent_test",
        pol: "must",
        scope: "factory",
        stmt: payload,
        topic: "security",
      },
    ],
    report: {
      conflicts: [],
      missingEvidence: [],
      obligations: [
        {
          name: "zero-intent-conflicts",
          proved: true,
          vacuous: false,
          valid: true,
        },
      ],
      ok: true,
      uncovered: [],
    },
    rules: [],
    sessions: [
      {
        branch: "main",
        cwd: "lion",
        sid: "test:1",
        src: "test:1",
        started: "2026-12-10",
        tool: "antigravity",
      },
    ],
    whySample: null,
  },
  kernels: [],
  ofs: {
    automations: [],
    benchTasks: [],
    breakScenarios: {},
    dominators: [],
    edges: [{ cond: payload, from: "triage", to: "end" }],
    effModels: [{ m: "gemini-4-carbon-medium", w: "foreman" }],
    effRunners: [{ r: "linux-bun-lion", w: "foreman" }],
    effSecrets: [],
    effSkills: [],
    gates: [],
    ofsCerts: {},
    report: {
      calmSummary: { confluentCount: 1, coordinatedCount: 1, pointCount: 2 },
      envelopeHash: "deadbeef",
      loopStages: [],
      obligations: [
        {
          applicable: true,
          name: "zero-ofs-violations",
          proved: true,
          vacuous: false,
          valid: true,
        },
      ],
      ok: true,
      violations: [],
    },
    requiredDoms: [],
    runners: [],
    scorerModels: [],
    scorers: [],
    stages: [
      {
        kind: "leaf",
        promptFile: "stages/triage.md",
        stage: "triage",
        valid: true,
        worker: "foreman",
      },
    ],
    webhooks: [],
    whySamples: {},
    workers: [{ desc: payload, isForeman: true, name: "foreman" }],
  },
  runtime: {
    envelopeHash: "cafebabe",
    pastRevInit: [],
    timeline: [
      {
        label: payload,
        note: payload,
        proposedActs: [],
        revision: 1,
        traceTip: null,
      },
    ],
    traceReport: {
      kernelValid: true,
      matchedActions: [],
      proof: {},
      proved: true,
      steps: 1,
    },
  },
});

describe("Lion Factory Studio @lionlang/ui program, SSR, live-shell HTTP server & Antigravity ACP branch merge", () => {
  it.effect.prop(
    "escapes arbitrary adversarial strings through @lionlang/ui SSR without raw script/HTML injection",
    [adversarialTextArb],
    ([payload]) =>
      Effect.promise(async () => {
        const snap = makeMinimalSnapshot(payload);
        const html = await renderFactoryStudioHtml(snap, {
          liveApi: false,
          mode: "standalone",
        });
        expect(html).toContain("<!DOCTYPE html>");
        expect(html.includes("<script>alert(1)</script>")).toBe(false);
        expect(html.includes('<img src=x onerror="evil()">')).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "evaluates declarative Lion factory-ui.json (without multi-harness picker) and passes @lionlang/ui/verify across every tab",
    [uiTabArb],
    ([tab]) =>
      Effect.promise(async () => {
        const snapshot = await buildFactoryStudioSnapshot({
          factoryDir: REPO_FACTORY_DIR,
          intentDbPath: REPO_INTENT_DB,
          specsDir: REPO_SPECS_DIR,
        });
        const ui = createInitialUiState(snapshot);
        ui.activeTab = tab as FactoryUiTab;
        const tree = await evaluateFactoryUiTree(snapshot, [], ui);
        expect(JSON.stringify(tree)).not.toContain("wb-harness-select");
        expect(JSON.stringify(tree)).not.toContain("claude-code");
        const report = await verifyFactoryUiTree(tree);
        expect(report.violations).toEqual([]);
        expect(report.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "serves @lionlang/ui live-shell assets, CSRF-protected /api/ops/action, counterfactual diffs, and real Antigravity ACP task lifecycle",
    [liveMutationArb],
    ([mutationKind]) =>
      Effect.promise(async () => {
        const snapshot = await buildFactoryStudioSnapshot({
          factoryDir: REPO_FACTORY_DIR,
          intentDbPath: REPO_INTENT_DB,
          specsDir: REPO_SPECS_DIR,
        });
        expect(snapshot.ofs.report.ok).toBe(true);
        expect(snapshot.ofs.report.obligations.length).toBe(8);
        expect(snapshot.kernels.length).toBe(3);
        expect(snapshot.intent?.report.ok).toBe(true);
        expect(snapshot.runtime.traceReport.proved).toBe(true);
        expect(snapshot.runtime.timeline.length).toBe(9);
        expect(snapshot.runtime.timeline.at(-1)?.traceTip?.state.status).toBe(
          "completed"
        );

        const tempRoot = mkdtempSync(join(tmpdir(), "lion-srv-repo-"));
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-srv-rt-"));
        const env = buildSanitizedGitEnv();
        spawnSync("git", ["init", "-q"], { cwd: tempRoot, env });
        spawnSync("git", ["config", "user.email", "test@lion.local"], {
          cwd: tempRoot,
          env,
        });
        spawnSync("git", ["config", "user.name", "Lion Factory Test"], {
          cwd: tempRoot,
          env,
        });
        writeFileSync(join(tempRoot, "README.md"), "# temp repo\n", "utf8");
        spawnSync("git", ["add", "README.md"], { cwd: tempRoot, env });
        spawnSync("git", ["commit", "-q", "-m", "init"], {
          cwd: tempRoot,
          env,
        });

        const handle = await startFactoryStudioServer({
          acpCommand: makeHermeticAcpCommand(),
          factoryDir: REPO_FACTORY_DIR,
          intentDbPath: REPO_INTENT_DB,
          port: 0,
          repoRoot: tempRoot,
          runtimeDir,
          specsDir: REPO_SPECS_DIR,
        });
        try {
          // 1. Live-shell HTML & @lionlang/ui static assets
          const homeRes = await fetch(`${handle.url}/`);
          expect(homeRes.status).toBe(200);
          const homeHtml = await homeRes.text();
          expect(homeHtml).toContain('id="lion-live-root"');
          expect(homeHtml).toContain('data-api-base="/api/ops"');
          expect(homeHtml).toContain("/assets/live-shell.js");
          expect(homeHtml).toContain("/assets/styles.css");

          const jsRes = await fetch(`${handle.url}/assets/live-shell.js`);
          expect(jsRes.status).toBe(200);
          expect((await jsRes.text()).length).toBeGreaterThan(1000);
          const cssRes = await fetch(`${handle.url}/assets/styles.css`);
          expect(cssRes.status).toBe(200);
          expect((await cssRes.text()).length).toBeGreaterThan(500);

          // 2. /api/ops/ui & CSRF-protected /api/ops/action
          const uiRes = await fetch(`${handle.url}/api/ops/ui?tab=blueprint`);
          expect(uiRes.status).toBe(200);
          const uiJson = (await uiRes.json()) as {
            readonly activeTab: string;
            readonly rev: number;
            readonly tree: { readonly $ui: string };
          };
          expect(uiJson.activeTab).toBe("blueprint");
          expect(uiJson.tree.$ui).toBe("stack");

          const csrfFail = await fetch(`${handle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { tab: "proofs", type: "set-tab" },
              value: "proofs",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(csrfFail.status).toBe(403);

          const actRes = await fetch(`${handle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { tab: "workbench", type: "set-tab" },
              value: "workbench",
            }),
            headers: {
              "content-type": "application/json",
              "x-lion-ops": "1",
            },
            method: "POST",
          });
          expect(actRes.status).toBe(200);
          const actJson = (await actRes.json()) as {
            readonly activeTab: string;
            readonly rev: number;
          };
          expect(actJson.activeTab).toBe("workbench");
          expect(actJson.rev).toBeGreaterThan(uiJson.rev);

          // 3. Counterfactual mutation diff & runtime replay APIs
          const body =
            mutationKind === "bypass_gate"
              ? { from: "triage", kind: "add_edge", to: "implement" }
              : mutationKind === "leak_secret"
                ? {
                    kind: "grant_secret",
                    secret: "NPM_PUBLISH_TOKEN",
                    worker: "implementer",
                  }
                : { from: "verify", kind: "remove_edge", to: "handoff" };
          const simRes = await fetch(`${handle.url}/api/simulate`, {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(simRes.status).toBe(200);
          const simJson = (await simRes.json()) as {
            readonly gainedViolations: readonly { readonly code: string }[];
            readonly ok: boolean;
          };
          expect(simJson.ok).toBe(false);
          expect(simJson.gainedViolations.length).toBeGreaterThan(0);

          const rtRes = await fetch(`${handle.url}/api/runtime`, {
            body: JSON.stringify({
              rejectReviewOnce: mutationKind === "bypass_gate",
              skipGateApproval: mutationKind === "infinite_loop",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(rtRes.status).toBe(200);
          const rtJson = (await rtRes.json()) as {
            readonly timeline: readonly unknown[];
            readonly traceReport: { readonly proved: boolean };
          };
          expect(rtJson.traceReport.proved).toBe(true);
          expect(rtJson.timeline.length).toBeGreaterThanOrEqual(3);

          // 4. Live Factory Workbench HTTP task enqueue -> ACP triage -> gate -> approval -> completed + proof/trace
          const createRes = await fetch(`${handle.url}/api/factory/tasks`, {
            body: JSON.stringify({
              autoStart: false,
              goal: `Verify Antigravity ACP task lifecycle for ${mutationKind}`,
              title: `Live ACP task ${mutationKind}`,
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(createRes.status).toBe(201);
          const created = (await createRes.json()) as {
            readonly task: { readonly harness: string; readonly id: string };
          };
          expect(created.task.harness).toBe("agy-acp");
          const paused = await handle.orchestrator.runTaskUntilPause(
            created.task.id
          );
          const pausedSnap = structuredClone(paused);
          expect(pausedSnap.status).toBe("waiting_gate");
          expect(pausedSnap.gate?.gateName).toBe("proof_architecture_signoff");
          await handle.orchestrator.decideGate(created.task.id, {
            decision: "approved",
            feedback: "Approved after inspecting ACP triage outputs",
          });
          const completed = await handle.orchestrator.runTaskUntilPause(
            created.task.id
          );
          expect(completed.status).toBe("completed");
          expect(completed.traceReport?.proved).toBe(true);
          expect(completed.mergeAuthorized).toBe(true);

          // Verify rendered Lion UI tree passes @lionlang/ui/verify WITH live task states too
          const gateUiState = createInitialUiState(snapshot);
          gateUiState.selectedTaskId = pausedSnap.id;
          const gateTree = await evaluateFactoryUiTree(
            snapshot,
            [pausedSnap],
            gateUiState
          );
          const gateReport = await verifyFactoryUiTree(gateTree);
          expect(gateReport.violations).toEqual([]);
          expect(gateReport.hardPassed).toBe(true);

          const doneTree = await evaluateFactoryUiTree(
            snapshot,
            [completed],
            gateUiState
          );
          const doneReport = await verifyFactoryUiTree(doneTree);
          expect(doneReport.violations).toEqual([]);
          expect(doneReport.hardPassed).toBe(true);
        } finally {
          await handle.close();
          rmSync(runtimeDir, { force: true, recursive: true });
          rmSync(tempRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "FactoryOrchestrator executes real ACP stages, enforces fail-closed mergeTaskBranch, and lands real git --no-ff commits",
    [Arbitrary.schema(Schema.Literals(["audit-proofs", "verify-gates"]))],
    ([slug]) =>
      Effect.promise(async () => {
        const tempRoot = mkdtempSync(join(tmpdir(), "lion-merge-repo-"));
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-factory-rt-"));
        const env = buildSanitizedGitEnv();
        try {
          spawnSync("git", ["init", "-q"], { cwd: tempRoot, env });
          spawnSync("git", ["config", "user.email", "test@lion.local"], {
            cwd: tempRoot,
            env,
          });
          spawnSync("git", ["config", "user.name", "Lion Factory Test"], {
            cwd: tempRoot,
            env,
          });
          writeFileSync(join(tempRoot, "README.md"), "# temp repo\n", "utf8");
          spawnSync("git", ["add", "README.md"], { cwd: tempRoot, env });
          spawnSync("git", ["commit", "-q", "-m", "init"], {
            cwd: tempRoot,
            env,
          });

          const orch = createFactoryOrchestrator({
            acpCommand: makeHermeticAcpCommand(slug),
            factoryDir: REPO_FACTORY_DIR,
            intentDbPath: REPO_INTENT_DB,
            repoRoot: tempRoot,
            runtimeDir,
          });
          try {
            const task = await orch.createTask({
              autoStart: false,
              goal: `Execute real Lion Antigravity ACP task for ${slug}`,
              title: `Task ${slug}`,
            });
            expect(task.harness).toBe("agy-acp");
            expect(task.branch).toBe(`factory/${task.id}`);
            expect(task.worktreePath).not.toBeNull();

            const atGate = await orch.runTaskUntilPause(task.id);
            expect(atGate.status).toBe("waiting_gate");
            expect(atGate.stageRuns[0]?.sessionId).toBe("acp-test-0001");
            expect(atGate.stageRuns[0]?.promptPreview).toContain(
              "stages/triage.md"
            );

            // Fail-closed: attempting merge before gate approval + review + proof/trace MUST throw
            await expect(orch.mergeTaskBranch(task.id)).rejects.toThrow(
              "Fail-closed merge guard rejected"
            );

            await orch.decideGate(task.id, {
              decision: "approved",
              feedback: "Proceed to implementation and adversarial review",
            });
            const done = await orch.runTaskUntilPause(task.id);
            expect(done.status).toBe("completed");
            const reviewRun = done.stageRuns.find((r) => r.stage === "review");
            expect(reviewRun?.promptPreview).toContain(
              "Clean-Context Review Diff"
            );
            expect(reviewRun?.modelId).toBe("gemini-4-neon-high");
            expect(done.traceReport?.kernelValid).toBe(true);
            expect(done.mergeAuthorized).toBe(true);

            // Authorized merge executes real git merge --no-ff and lands the file on tempRoot
            const merged = await orch.mergeTaskBranch(task.id);
            expect(merged.mergedAt).not.toBeNull();
            expect(merged.mergedSha).not.toBeNull();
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
        args: { Path: "packages/factory/src/acp-client.ts" },
        name: toolName,
        sessionUpdate: "tool_call_update",
        status: "completed",
      });
      expect(toolEv.text).toContain(`[acp:tool:${toolName}]`);
      expect(toolEv.text).toContain("packages/factory/src/acp-client.ts");

      const usageEv = formatAcpSessionUpdate({
        sessionUpdate: "usage_update",
        size: 1_048_576,
        used: 4200,
      });
      expect(usageEv.totalTokens).toBe(4200);
    },
    { arbitrary: { runs: 20 } }
  );
});
