import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { generateSigningKeyPair } from "@lionlang/core/logic";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildAcpSpawnArgs,
  buildSanitizedGitEnv,
  buildWorkerEnv,
  createAcpHarness,
  createMockHarness,
  formatAcpSessionUpdate,
  isAcpSuccessStopReason,
  loadStagePoliciesFromFactory,
  openFactoryRuntime,
  resolveNextStage,
  runAcpStage,
  selectAcpPermissionOption,
  verifyFactoryEnvelope,
} from "../index.ts";
import { makeHermeticAcpCommand } from "./hermetic.ts";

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

import { predictionScript } from "./hermetic.ts";

const FAKE_ACP_SERVER_SCRIPT = `
import { readFileSync } from "node:fs";
let buf = "";
let cwd = process.cwd();
let selectedModel = "";
let permApproved = false;
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (d) => {
  buf += d.toString("utf8");
  const lines = buf.split("\\n");
  buf = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Fake Antigravity ACP", version: "1.5.29" } } });
    } else if (msg.method === "session/new") {
      cwd = msg.params.cwd;
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-sess-12345678", models: { currentModelId: "gemini-4-neon-high" } } });
    } else if (msg.method === "session/set_model") {
      selectedModel = msg.params.modelId;
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/set_mode") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        id: 9001,
        method: "session/request_permission",
        params: {
          sessionId: "acp-sess-12345678",
          options: [
            { optionId: "deny-1", kind: "reject_once", name: "Deny" },
            { optionId: "allow-1", kind: "allow_once", name: "Allow once" }
          ]
        }
      });
      const text=msg.params.prompt[0].text;
      ${predictionScript}
      globalThis.forecast="PREDICT "+nonce+" "+predictions+"\\n";
      globalThis.__promptId = msg.id;
    } else if (msg.id === 9001) {
      permApproved = msg.result?.outcome?.optionId === "allow-1";
      const marker = readFileSync(cwd + "/marker.txt", "utf8").trim();
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-sess-12345678", update: { sessionUpdate: "tool_call_update", name: "read_file", status: "completed", args: { Path: "marker.txt" } } } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-sess-12345678", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: globalThis.forecast+marker + "|model=" + selectedModel + "|perm=" + String(permApproved) } } } });
      send({ jsonrpc: "2.0", id: globalThis.__promptId, result: { stopReason: "end_turn", usage: { totalTokens: 512 } } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      process.exit(0);
    }
  }
});
`;

describe("Durable Lion Factory runtime, reconciler, WAL idempotency, Antigravity ACP, and live proof/trace conformance", () => {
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
    "parallel Codex and Antigravity sessions keep independent modes and reject unconfirmed Codex settings before prompt",
    { readOnly: Schema.Boolean, modelId: taskSlug },
    ({ readOnly, modelId }) =>
      Effect.promise(async () => {
        const cwd = mkdtempSync(join(tmpdir(), "lion-acp-"));
        try {
          const params = {
            cwd,
            env: { ...buildWorkerEnv(), AGY_SESSION_MARKER: modelId },
            modelId,
            prompt: "probe",
            readOnly,
            acpCommand: makeHermeticAcpCommand(),
          };
          const codex = {
            ...params,
            provider: "codex" as const,
            reasoningLevel: "xhigh",
          };
          const [a, b] = await Promise.all([
            runAcpStage(codex),
            runAcpStage({ ...params, provider: "antigravity" }),
          ]);
          expect(a.ok, a.output).toBe(true);
          expect(b.ok, b.output).toBe(true);
          expect(a.output).toContain(
            readOnly ? "mode=read-only" : "mode=agent"
          );
          expect(b.output).toContain("mode=auto");
          expect(a.output).toContain(`model=${modelId}`);
          expect(b.output).toContain(`model=${modelId}`);
          for (const key of [
            "model",
            "reasoning_effort",
            "mode",
            "active mode",
          ]) {
            const out = await runAcpStage({
              ...codex,
              acpCommand: makeHermeticAcpCommand(undefined, undefined, key),
            });
            expect(out.ok).toBe(false);
            expect(out.stopReason).toBe("rpc_error");
            expect(out.output).toContain(key);
            expect(existsSync(join(cwd, "prompt-sent"))).toBe(false);
          }
        } finally {
          rmSync(cwd, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "AcpHarness executes stages over JSON-RPC 2.0 ACP inside isolated git worktrees with model selection and permission approval",
    {
      marker: taskSlug,
      modelId: Arbitrary.schema(
        Schema.Literals(["gemini-4-neon-high", "gemini-4-carbon-medium"])
      ),
    },
    ({ marker, modelId }) =>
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

          const acpHarness = createAcpHarness({
            acpCommand: {
              args: ["-e", FAKE_ACP_SERVER_SCRIPT],
              command: "bun",
            },
            isolateWorktree: true,
          });
          const out = await acpHarness.executeStage({
            attempt: 0,
            headSha: sha,
            modelId,
            prompt: "Inspect marker.txt",
            repoRoot: repoDir,
            scopeWorker: "foreman",
            stage: "verify",
            taskId: marker,
            worker: "verifier",
          });
          expect(out.ok).toBe(true);
          expect(out.executionMode).toBe("child_run");
          expect(out.sessionId).toBe("acp-sess-12345678");
          expect(out.timing).toMatchObject({
            idleTimeoutMs: 600_000,
            timeoutMs: null,
            inherited: true,
          });
          expect(out.modelId).toBe(modelId);
          expect(out.stopReason).toBe("end_turn");
          expect(out.output).toContain("[acp:tool:read_file] marker.txt");
          expect(out.output).toContain(`${marker}|model=${modelId}|perm=true`);
          expect(out.nextHeadSha).toBe(sha);
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "compiles stage policies directly from factory/factory.yaml via Lion Datalog and validates verified ACP/routing contracts",
    {
      gateDecision: Arbitrary.schema(
        Schema.Literals(["approved", "revise", ""])
      ),
      requested: Arbitrary.schema(Schema.Literals(["", "end", "implement"])),
      stopReason: Arbitrary.schema(
        Schema.Literals(["end_turn", "cancelled", "max_tokens", "refusal", ""])
      ),
      verdict: Arbitrary.schema(
        Schema.Literals(["approved", "changes_requested", "none"])
      ),
    },
    ({ gateDecision, requested, stopReason, verdict }) =>
      Effect.promise(async () => {
        const policies = await loadStagePoliciesFromFactory(REPO_FACTORY_DIR);
        const byStage = new Map(policies.map((p) => [p.stage, p]));
        expect(byStage.get("triage")?.routes.success).toBe("spec");
        expect(byStage.get("spec")?.requiresGate).toBe(true);
        expect(byStage.get("spec")?.gateName).toBe(
          "proof_architecture_signoff"
        );
        expect(byStage.get("review")?.routes.success).toBe("verify");
        expect(byStage.get("verify")?.routes.success).toBe("handoff");
        expect(byStage.get("handoff")?.requiresReview).toBe(true);

        // Verified kernel routing & fail-closed ACP completion invariants
        const route = (name: string, event: string) => {
          const p = byStage.get(name);
          if (!p) {
            throw new Error(`Missing stage ${name}`);
          }
          return resolveNextStage(p.routes, event);
        };
        expect(
          route("review", verdict === "changes_requested" ? verdict : "success")
        ).toBe(verdict === "changes_requested" ? "implement" : "verify");
        expect(
          route("triage", requested === "end" ? "answered" : "success")
        ).toBe(requested === "end" ? "end" : "spec");
        expect(route("spec", "revise")).toBe("spec");
        expect(
          route("spec", gateDecision === "revise" ? "revise" : "success")
        ).toBe(gateDecision === "revise" ? "spec" : "implement");
        expect(route("verify", "failure")).toBe("implement");
        expect(route("triage", "failure")).toBe("triage");
        expect(isAcpSuccessStopReason(stopReason)).toBe(
          stopReason === "end_turn"
        );

        // ACP spawn args, permission selection, and update formatting contracts
        const args = buildAcpSpawnArgs(["/tmp/git-common"]);
        expect(args).toEqual([
          "acp",
          "--stdio",
          "--sandbox",
          "--dangerously-skip-permissions",
          "--add-dir",
          "/tmp/git-common",
        ]);
        expect(
          selectAcpPermissionOption([
            { kind: "reject_once", optionId: "deny" },
            { kind: "allow_once", optionId: "once" },
            { kind: "allow_always", optionId: "always" },
          ])
        ).toBe("always");
        expect(
          formatAcpSessionUpdate({
            content: { text: "VERDICT: APPROVED", type: "text" },
            sessionUpdate: "agent_message_chunk",
          }).text
        ).toBe("VERDICT: APPROVED");
      }),
    { arbitrary: { runs: 8 } }
  );
});
