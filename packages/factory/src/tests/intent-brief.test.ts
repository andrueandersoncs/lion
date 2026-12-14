import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { prepareCodexBrief, submitCodexBrief } from "../codex-intent.ts";
import {
  assembleStagePrompt,
  buildSanitizedGitEnv,
  classifyChangeRisk,
  createFactoryOrchestrator,
  createInitialUiState,
  evaluateFactoryUiTree,
  loadFactoryConfigSnapshot,
  openIntentDatabase,
  startFactoryStudioServer,
  verifyFactoryUiTree,
} from "../index.ts";
import { readBrief, resolveBrief, workerBrief } from "../intent-brief.ts";
import { makeHermeticAcpCommand } from "./hermetic.ts";

const factoryDir = resolve(import.meta.dirname, "../../../../factory");
const brief = {
  domain: "extra-review",
  context: "A one-file change can affect the entire runtime.",
  current: "The proposal uses only file count.",
  question: "What should trigger additional review?",
  options: [
    {
      name: "Impact",
      benefit: "Covers sensitive changes",
      tradeoff: "Requires impact classification",
    },
    {
      name: "File count",
      benefit: "Easy to reproduce",
      tradeoff: "Misses small critical changes",
    },
    {
      name: "Both",
      benefit: "Catches either signal",
      tradeoff: "More reviews",
    },
  ],
  evidence:
    "Compare a one-file kernel edit and a one-file spelling correction.",
  recommendation: "Impact",
  rationale: "A critical change can be small.",
  reversibility: "Disable the rule, then re-evaluate.",
};
const env = buildSanitizedGitEnv();
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const repo = async (run: (root: string, db: string) => Promise<void>) => {
  const root = mkdtempSync(join(tmpdir(), "lion-brief-"));
  try {
    const db = join(root, "factory/intent/intent-db.json");
    mkdirSync(join(root, "factory/intent"), { recursive: true });
    copyFileSync(join(factoryDir, "intent/intent-db.json"), db);
    git(root, "init", "-q");
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@local");
    git(root, "add", "factory");
    git(root, "commit", "-qm", "fixture");
    await run(root, db);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};
const small = { arbitrary: { runs: 2 } };
describe("Full policy briefs", () => {
  it.prop(
    "distinguishes review consequences at the same file count",
    { max: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })) },
    ({ max }) => {
      expect(classifyChangeRisk(["notes/example.txt"], max)).toBe("low");
      expect(
        classifyChangeRisk(["specs/new-area/new-kernel.lion.json"], max)
      ).toBe("high");
    }
  );
  it.effect.prop(
    "saves only a matching explicit Codex turn, pins the choice and never reinterprets prose",
    { last: Schema.Boolean },
    ({ last }) =>
      Effect.promise(() =>
        repo(async (root, db) => {
          const option = last ? 3 : 1;
          const session = "isolated";
          git(root, "checkout", "--detach", "-q");
          const start = readFileSync(db);
          const ask = await prepareCodexBrief(brief, root, session);
          const prompt = ask.replies[option - 1];
          if (!prompt) {
            throw new Error("No answer available");
          }
          const event = {
            hook_event_name: "UserPromptSubmit",
            session_id: session,
            turn_id: "human-turn",
            cwd: root,
            prompt,
          };
          expect(ask.paragraphs.join(" ")).toContain(brief.question);
          for (const text of [
            "yes",
            "approved",
            `${prompt} please`,
            `a quote ${prompt}`,
          ]) {
            expect(
              await submitCodexBrief({ ...event, prompt: text })
            ).toBeUndefined();
          }
          await expect(
            submitCodexBrief({ ...event, session_id: "another" })
          ).rejects.toThrow();
          expect(readFileSync(db)).toEqual(start);
          const hook = resolve(factoryDir, "../.codex/intent.mjs");
          const run = (e: unknown) =>
            execFileSync("bun", [hook], {
              cwd: root,
              env,
              input: JSON.stringify(e),
              encoding: "utf8",
            });
          expect(run({ ...event, prompt: "yes" })).toBe("");
          expect(run(event)).toContain("Factory saved");
          expect(run(event)).toContain("could not save");
          const fresh = await prepareCodexBrief(brief, root, session);
          expect(fresh.selected).toBe(brief.options[option - 1]?.name);
          expect(fresh.replies).toEqual([]);
          const saved = await openIntentDatabase(db);
          expect((await saved.verify()).ok).toBe(true);
          await expect(submitCodexBrief(event)).rejects.toThrow();
        })
      ),
    small
  );
  it.effect.prop(
    "checks for stale source, incomplete briefs, unsafe text and extra worker fields",
    { move: Schema.Boolean },
    ({ move }) =>
      Effect.promise(() =>
        repo(async (root, db) => {
          const source = readFileSync(db);
          for (const line of [
            "INTENT {",
            `INTENT ${JSON.stringify(brief)}\nINTENT {}`,
            "INTENT " +
              JSON.stringify(brief).replace("{", '{"domain":"other",'),
          ]) {
            expect(workerBrief(line).intentBrief).toBe("invalid");
          }
          for (const bad of [
            { ...brief, evidence: "" },
            { ...brief, options: [brief.options[0], brief.options[0]] },
            { ...brief, current: "Bearer test" },
            { ...brief, program: [] },
          ]) {
            expect(() => readBrief(bad)).toThrow();
          }
          const ask = await prepareCodexBrief(brief, root, "test");
          if (move) {
            git(root, "commit", "--allow-empty", "-qm", "next");
          } else {
            await prepareCodexBrief(
              { ...brief, context: "New facts" },
              root,
              "test"
            );
          }
          await expect(
            submitCodexBrief({
              hook_event_name: "UserPromptSubmit",
              session_id: "test",
              turn_id: "u",
              cwd: root,
              prompt: ask.replies[0],
            })
          ).rejects.toThrow();
          expect(readFileSync(db)).toEqual(source);
        })
      ),
    small
  );
  it.effect.prop(
    "keeps a genuine ACP policy choice at signoff separate from approval, including after restart",
    { last: Schema.Boolean },
    ({ last }) =>
      Effect.promise(() =>
        repo(async (root, db) => {
          const options = {
            repoRoot: root,
            runtimeDir: join(root, ".runtime"),
            factoryDir,
            intentDbPath: db,
            autonomyMode: "risk_tiered" as const,
            verifyCandidate: (dir: string) => ({
              ok:
                readFileSync(join(dir, "proof.txt"), "utf8") ===
                "delivered proof\n",
              output: "Checked candidate file",
            }),
            acpCommand: makeHermeticAcpCommand("proof", {
              triage: `NEXT_STAGE: end\nINTENT ${JSON.stringify(brief)}`,
            }),
          };
          const server = await startFactoryStudioServer({
            ...options,
            port: 0,
            autoResume: false,
            enableScheduler: false,
          });
          let host = server.orchestrator;
          try {
            const task = await host.createTask({
              title: "Check review policy",
              goal: "Adjust example docs",
              targetPaths: ["notes/example.txt"],
              autoStart: false,
            });
            const gate = await host.runTaskUntilPause(task.id);
            expect(gate.status).toBe("waiting_gate");
            expect(gate.gate?.gateName).toBe("proof_architecture_signoff");
            const initial = gate.gate?.intent;
            if (!initial || initial === "invalid") {
              throw new Error("Missing initial brief");
            }
            await expect(
              host.decideGate(task.id, {
                decision: "revise",
                feedback: "INTENT {}",
              })
            ).rejects.toThrow();
            const correction = {
              ...brief,
              question:
                "Which changes warrant extra review, regardless of file count?",
            };
            await host.decideGate(task.id, {
              decision: "revise",
              feedback: `INTENT ${JSON.stringify(correction)}`,
            });
            await host.runTaskUntilPause(task.id);
            await expect(
              host.decideGate(task.id, {
                decision: "answer",
                id: initial.id,
                option: 2,
              })
            ).rejects.toThrow();
            const choice = gate.gate?.intent;
            if (!choice || choice === "invalid") {
              throw new Error("No decision brief");
            }
            const config = await loadFactoryConfigSnapshot({
              factoryDir,
              intentDbPath: db,
            });
            const tree = await evaluateFactoryUiTree(
              config,
              [gate],
              createInitialUiState(config)
            );
            expect(JSON.stringify(tree)).toContain(correction.question);
            expect(JSON.stringify(tree)).toContain(brief.reversibility);
            expect((await verifyFactoryUiTree(tree)).hardPassed).toBe(true);
            await expect(
              host.decideGate(task.id, { decision: "approved" })
            ).rejects.toThrow();
            const answer = {
              decision: "answer" as const,
              id: choice.id,
              option: last ? 3 : 1,
            };
            await expect(
              host.decideGate(task.id, { ...answer, id: "stale" })
            ).rejects.toThrow();
            const send = (body: Record<string, unknown>, ui = false) =>
              fetch(
                server.url +
                  (ui
                    ? "/api/ops/action"
                    : `/api/factory/tasks/${task.id}/gate`),
                {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-lion-ops": "1",
                  },
                  body: JSON.stringify(
                    ui ? { action: { type: "decide-gate", ...body } } : body
                  ),
                }
              );
            const before = readFileSync(db);
            expect((await send({ decision: "stale" })).ok).toBe(false);
            expect((await send({})).ok).toBe(false);
            expect(await (await send({}, true)).text()).toContain(
              "explicit gate decision"
            );
            expect((await send({ ...answer, option: 0 })).ok).toBe(false);
            expect(readFileSync(db)).toEqual(before);
            expect((await send(answer, last)).ok).toBe(true);
            const replay = await send(answer, !last);
            if (last) {
              expect(replay.ok).toBe(false);
            } else {
              expect(await replay.text()).toContain(
                "No current policy question"
              );
            }
            const updated = host.getTask(task.id);
            if (!updated) {
              throw new Error("Task disappeared");
            }
            expect(updated.gate?.decision).toBe("pending");
            expect(updated.status).toBe("waiting_gate");
            expect(updated.mergeAuthorized).toBe(false);
            await expect(host.decideGate(task.id, answer)).rejects.toThrow();
            await server.close();
            host = createFactoryOrchestrator(options);
            const still = await host.runTaskUntilPause(task.id);
            expect(still.status).toBe("waiting_gate");
            expect(still.gate?.decision).toBe("pending");
            const saved = await resolveBrief(db, brief, "another-task");
            expect(saved.selected).toBe(brief.options[answer.option - 1]?.name);
            if (!still.gate) {
              throw new Error("No persisted gate");
            }
            const approved = {
              ...still,
              gate: { ...still.gate, decision: "approved" as const },
            };
            const ctx = {
              task: approved,
              taskId: task.id,
              stage: "spec",
              worker: "architect",
              title: task.title,
              goal: task.goal,
              gitDiff: "",
              baseSha: task.baseSha,
              headSha: task.headSha,
              factoryDir,
              intentDbPath: db,
              priorOutputs: [],
            };
            expect(
              (await assembleStagePrompt(ctx))
                .split("## Active Mandatory User Intents")[1]
                ?.split("\n")[1]
            ).toContain("policy/extra-review");
            const handle = await openIntentDatabase(db);
            const [record] = await handle.queryIntents([
              "intent_applies_to",
              "?id",
              ["quote", "policy/extra-review"],
            ]);
            if (typeof record?.id !== "string") {
              throw new Error("Missing saved choice");
            }
            await handle.disableIntent(record.id);
            handle.saveToFile(db);
            await expect(
              host.decideGate(task.id, { decision: "approved" })
            ).rejects.toThrow();
            await expect(assembleStagePrompt(ctx)).rejects.toThrow();
            await handle.restoreIntent(record.id);
            handle.saveToFile(db);
            await host.decideGate(task.id, { decision: "approved" });
            const finished = await host.runTaskUntilPause(task.id);
            expect(finished.status).toBe("completed");
            expect(finished.gate?.decision).toBe("approved");
            expect(finished.mergedAt).toBeNull();
            expect(finished.autoLanded).not.toBe(true);
            await expect(host.mergeTaskBranch(task.id)).rejects.toThrow(
              "pending edits"
            );
            await handle.disableIntent(record.id);
            handle.saveToFile(db);
            await expect(host.mergeTaskBranch(task.id)).rejects.toThrow(
              "Policy changed"
            );
          } finally {
            if (host === server.orchestrator) {
              await server.close();
            } else {
              host.dispose();
            }
          }
        })
      ),
    small
  );
});
