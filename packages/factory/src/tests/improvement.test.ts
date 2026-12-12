import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { evalLion, evalLionSync } from "@lionlang/core";
import { Effect, Schema } from "effect";
import { freezeAcceptance } from "../acceptance.ts";
import { computeFactoryHealthMetrics } from "../factory-metrics.ts";
import type { LiveFactoryTask } from "../factory-types.ts";
import { buildSanitizedGitEnv } from "../harness.ts";
import { chooseFinding, followUp } from "../improvement.ts";
import { createFactoryOrchestrator, createFactoryScheduler } from "../index.ts";
import { findingPriority, verifiedLanding } from "../runtime-kernel.ts";
import { makeHermeticAcpCommand } from "./hermetic.ts";

const evidence = (ids: string) =>
  ids
    .split(" ")
    .map(
      (id) =>
        `EVIDENCE ${JSON.stringify({ id, source: "installed example", state: "reported", claim: `tested ${id}`, ...(id === "forecast" ? { metric: "errors", baseline: 1, value: 0 } : {}), ...(id === "outcome" ? { metric: "errors", value: 0 } : {}) })}`
    )
    .join("\n");
const flags = { a: Schema.Boolean, b: Schema.Boolean };
describe("Factory observation and evaluation", () => {
  it.prop(
    "checks safety, bounded traces, fair completion, refinement and an injected approval bypass",
    flags,
    ({ a }) => {
      const model = JSON.parse(
        readFileSync(
          join(import.meta.dirname, "../lion/plan-model.json"),
          "utf8"
        )
      );
      const definitions = new Map<string, unknown[]>(
        model.slice(1, -1).map((row: unknown[]) => [row[1], row[2]])
      );
      const obligation = (name: string) => definitions.get(name)?.[1];
      expect(obligation("safety")).toMatchObject({
        init: "start",
        next: "transition",
        invariant: "safe",
      });
      expect(obligation("bounded")).toMatchObject({
        init: "start",
        next: "transition",
        property: "safe",
      });
      for (const name of ["unchecked", "unapproved"]) {
        expect(obligation(name)).toMatchObject({
          init: "start",
          property: "safe",
          next: [
            "lambda",
            ["s", "n"],
            ["or", ["transition", "s", "n"], expect.any(Array)],
          ],
        });
      }
      const result = evalLionSync(model);
      expect(result).toMatchObject({
        invariant: true,
        bounded: true,
        boundedValid: true,
        fairProgress: true,
        refines: true,
        liveValid: true,
        refinementValid: true,
        safetyValid: true,
        unchecked: {
          proved: false,
          depth: 2,
          trace: [
            { phase: 0, verified: 0, approved: 0 },
            { phase: 1, verified: 0, approved: 0 },
            { phase: 3, verified: 0, approved: 1 },
          ],
        },
        unapproved: {
          proved: false,
          depth: 3,
          trace: [
            { phase: 0, verified: 0, approved: 0 },
            { phase: 1, verified: 0, approved: 0 },
            { phase: 2, verified: 1, approved: 0 },
            { phase: 4, verified: 1, approved: 0 },
          ],
        },
        terminal: [false, false, false, false, true, true],
        initial: [true, false, false, false, false, false],
        successful: [0, 1, 2, 3, 4],
        projection: [0, 0, 0, 0, 1, 0],
        premature: null,
        stale: null,
      });
      const from = a ? 2 : 1;
      const transition = definitions.get("transition");
      if (!transition) {
        throw new Error("Missing transition");
      }
      // Add a replay from a state that has no approval, even when already verified.
      const bypass = [
        "and",
        ["=", ["object/get", "s", "phase"], from],
        ["=", ["object/get", "n", "phase"], 4],
        ["=", ["object/get", "n", "approved"], 0],
      ];
      const corrupted = [
        "begin",
        [
          "define",
          "transition",
          ["lambda", ["s", "n"], ["or", transition[2], bypass]],
        ],
        ...model.slice(2, 6),
        {
          inductive: ["object/get", "safety", "proved"],
          bounded: ["object/get", "bounded", "proved"],
        },
      ];
      expect(evalLionSync(corrupted)).toEqual({
        inductive: false,
        bounded: false,
      });
    },
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "a seeded regression drives a single proposal, rejection, repair, verified landing and later recheck",
    { regress: Schema.Boolean },
    ({ regress }) =>
      Effect.promise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-scout-loop-"));
        const repoRoot = join(root, "repo");
        const runtimeDir = join(root, "runtime");
        const factoryDir = join(repoRoot, "factory");
        const git = (...args: string[]) =>
          execFileSync("git", args, {
            cwd: repoRoot,
            env: buildSanitizedGitEnv(),
            encoding: "utf8",
            stdio: "pipe",
          }).trim();
        try {
          mkdirSync(join(repoRoot, "packages/metrics/corpus/tasks"), {
            recursive: true,
          });
          mkdirSync(join(repoRoot, "specs"), { recursive: true });
          cpSync(join(import.meta.dirname, "../../../../factory"), factoryDir, {
            recursive: true,
          });
          writeFileSync(join(repoRoot, "specs/sample.lion.json"), "[]");
          writeFileSync(
            join(repoRoot, "packages/metrics/corpus/tasks/demo.json"),
            "{}"
          );
          writeFileSync(
            join(repoRoot, "packages/metrics/capability.ts"),
            `import {existsSync} from "node:fs";
        const passed=existsSync("solution.txt");
        console.log(JSON.stringify({public:{verdicts:{demo:{passed}}}}));
        process.exitCode=passed?0:1;`
          );
          git("init", "-q", "-b", "main");
          git("config", "user.email", "test@example.invalid");
          git("config", "user.name", "Test");
          git("add", ".");
          git("commit", "-qm", "seed");
          let checks = 0;
          const orchestrator = createFactoryOrchestrator({
            repoRoot,
            runtimeDir,
            factoryDir,
            autonomyMode: "manual",
            intentDbPath: join(factoryDir, "intent/intent-db.json"),
            acpCommand: makeHermeticAcpCommand("solution", {
              triage: evidence("purpose assumptions diagnosis"),
              spec: evidence(
                "forecast contracts alternatives competitor existence limitations"
              ),
              implement: evidence("composition property structure prevention"),
              review: evidence(
                "integration intent-fit adversarial completeness consistency trade-off proof-integrity"
              ),
              verify: evidence("outcome provenance learning"),
            }),
            verifyCandidate: (cwd) => ({
              ok:
                ++checks > 1 &&
                readFileSync(join(cwd, "solution.txt"), "utf8") ===
                  "delivered solution\n",
              output: "controller rejection",
            }),
          });
          try {
            const scheduler = createFactoryScheduler({
              factoryDir,
              orchestrator,
              stateFile: join(runtimeDir, "state.json"),
              cooldownMs: 1,
              autoStart: false,
            });
            const start = new Date("2026-12-15T06:00:00Z");
            expect(await scheduler.tick(start)).toEqual(["health-scout"]);
            const task = orchestrator.listTasks()[0];
            if (!task) {
              throw new Error("No repair proposed");
            }
            expect(task.findingKey).toBe("capability:demo");
            expect(task.goal).toContain("Hypothesis:");
            expect(
              (await scheduler.observe(new Date(+start + 50))).enqueuedTaskIds
            ).toEqual([]);
            expect((await orchestrator.runTaskUntilPause(task.id)).status).toBe(
              "waiting_gate"
            );
            await orchestrator.decideGate(task.id, { decision: "approved" });
            const completed = await orchestrator.runTaskUntilPause(task.id);
            expect(
              completed.stageRuns
                .filter((r) => r.stage === "verify")
                .map((r) => r.ok)
            ).toEqual([false, true]);
            expect(completed.traceReport?.kernelValid).toBe(true);
            expect(
              completed.mergeAuthorized,
              JSON.stringify(completed.scores?.filter((s) => !s.passed))
            ).toBe(true);
            await orchestrator.mergeTaskBranch(task.id);
            expect(checks).toBe(3);
            const observe = (offset: number) =>
              scheduler.observe(new Date(+start + offset), false, false);
            const last = () =>
              JSON.parse(
                readFileSync(join(runtimeDir, "improvement.jsonl"), "utf8")
                  .trim()
                  .split("\n")
                  .at(-1) ?? "{}"
              );
            expect((await observe(100)).healthy).toBe(true);
            expect(last().outcomes[0].status).toBe("pending");
            expect(last().health.recoveredTasks).toBe(1);
            expect(
              last().engineering.matchedReports,
              JSON.stringify({
                report: last().engineering,
                gate: completed.gate,
                actions: completed.traceReport?.matchedActions,
              })
            ).toEqual([{ task: task.id, head: completed.headSha }]);
            if (regress) {
              git("rm", "solution.txt");
            }
            git("commit", "--allow-empty", "-qm", "later");
            expect((await observe(200)).healthy).toBe(!regress);
            expect(last().outcomes[0].status).toBe(
              regress ? "regressed" : "survived"
            );
            expect(last().delta.capabilities).toBe(regress ? -1 : 0);
            expect(orchestrator.listTasks()).toHaveLength(1);
            expect(
              last().engineering.reminders.map((r: { id: string }) => r.id)
            ).toEqual(regress ? ["prevention"] : []);
            if (!regress) {
              git("rm", "solution.txt");
              git("commit", "-qm", "induce regression");
            }
            await scheduler.observe(new Date(+start + 220), false, true);
            const next = orchestrator.listTasks().find((t) => t.id !== task.id);
            expect(next?.goal).toContain("Revisit prevention.");
            writeFileSync(
              join(repoRoot, "packages/metrics/corpus/tasks/demo.json"),
              '{"revised":true}'
            );
            git("commit", "-qam", "change the detector");
            await observe(250);
            expect(last().outcomes[0].status).toBe("incomparable");
            expect(last().delta).toBeNull();
            writeFileSync(join(repoRoot, "untracked"), "ignored?");
            expect((await observe(300)).status).toBe("unavailable");
          } finally {
            orchestrator.dispose();
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "a recurring issue outranks new issues only when dependencies are met and one worker fits",
    flags,
    ({ a, b }) =>
      Effect.promise(async () => {
        const cases = [
          {
            findingKey: "again",
            priority: findingPriority(true, a),
            dependencies: a ? ["first"] : [],
            blocked: false,
          },
          {
            findingKey: "first",
            priority: findingPriority(false, true),
            blocked: b,
            dependencies: [],
          },
          {
            findingKey: "third",
            priority: findingPriority(false, false),
            blocked: false,
            dependencies: [],
          },
        ];
        const result = await chooseFinding(cases, 1, 2);
        expect(result?.id).toBe(a ? (b ? 2 : 1) : 0);
        expect(result?.alternative).not.toBe(
          cases[result?.id ?? -1]?.findingKey
        );
        expect(result?.provenance.length).toBeGreaterThan(0);
        expect(await chooseFinding(cases, 2, 2)).toBeNull();
        expect(
          await chooseFinding(
            cases.map((c) => ({ ...c, blocked: true })),
            0,
            2
          )
        ).toBeNull();
        expect(await chooseFinding([], 0, 1)).toBeNull();
      }),
    { arbitrary: { runs: 6 } }
  );
  it.effect.prop(
    "the model reaches a rejection or a checked outcome under fair scheduling and catches bypass at the proposal",
    flags,
    ({ a, b }) =>
      Effect.promise(async () => {
        const model = JSON.parse(
          readFileSync(
            join(import.meta.dirname, "../lion/improvement-model.json"),
            "utf8"
          )
        );
        expect(await evalLion(model)).toMatchObject({
          invariant: true,
          bounded: true,
          boundedValid: true,
          fairProgress: true,
          refines: true,
          liveValid: true,
          refinementValid: true,
          safetyValid: true,
          bug: {
            proved: false,
            depth: 2,
            trace: [
              { phase: 0, accepted: 0 },
              { phase: 1, accepted: 0 },
              { phase: 3, accepted: 0 },
            ],
          },
        });
        expect(verifiedLanding("a", "b", "b", "b", "b", a, b)).toBe(a && !b);
      }),
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "a later detector recheck differs from same-head acceptance, rejection and reversal",
    flags,
    ({ a, b }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-outcomes-"));
      try {
        const git = (...args: string[]) =>
          execFileSync("git", args, {
            cwd: dir,
            env: buildSanitizedGitEnv(),
            encoding: "utf8",
            stdio: "pipe",
          }).trim();
        git("init", "-q");
        git("config", "user.email", "test@example.invalid");
        git("config", "user.name", "Test");
        const commit = (s: string) => {
          writeFileSync(join(dir, "sample"), s);
          git("add", "sample");
          git("commit", "-qm", s);
          return git("rev-parse", "HEAD");
        };
        const base = commit("base");
        const head = commit("land");
        const later = commit("later");
        const task = {
          id: "test",
          sourceAutomation: "health-scout",
          status: "completed",
          findingKey: "check",
          mergedSha: head,
          mergedAt: "date",
          headSha: head,
          baseSha: base,
          intervened: true,
          gate: null,
          stageRuns: [
            { ok: false, stage: "verify" },
            { ok: true, stage: "verify", headSha: head, acceptedSha: head },
          ],
        } as LiveFactoryTask;
        const keys = new Set(a ? ["check"] : []);
        expect(followUp(dir, head, [task], keys)[0]?.status).toBe("pending");
        expect(followUp(dir, later, [task], keys)[0]).toMatchObject({
          depth: 1,
          status: a ? "regressed" : "survived",
        });
        expect(followUp(dir, base, [task], keys)[0]?.status).toBe(
          "unreachable"
        );
        expect(
          followUp(dir, later, [{ ...task, revertedAt: "later" }], keys)[0]
            ?.status
        ).toBe("reverted");
        const health = computeFactoryHealthMetrics({
          tasks: [
            task,
            {
              ...task,
              status: "failed",
              intervened: false,
              mergedAt: a ? "date" : null,
              mergedSha: head,
            },
          ],
          failureThreshold: 3,
          runningWorkers: 0,
          maxConcurrentWorkers: 2,
        });
        expect(health.scoutEnqueuedCount).toBe(2);
        expect(health.scoutLandedCount).toBe(1);
        expect(
          computeFactoryHealthMetrics({
            tasks: [{ ...task, mergedAt: null }],
            failureThreshold: 3,
            runningWorkers: 0,
            maxConcurrentWorkers: 2,
          }).outcomes.verifiedUnreverted
        ).toBe(0);
        expect(health.outcomes).toMatchObject({
          independentCompletionRate: 0.5,
          recoveredTasks: 1,
          recoveryRate: 0.5,
          interventionRate: 0.5,
          tokensPerVerifiedChange: null,
        });
        const external = join(dir, "sample");
        const verifier = freezeAcceptance(
          dir,
          base,
          "calibration",
          external,
          head
        );
        expect(
          freezeAcceptance(dir, later, undefined, external)(dir, later).output
        ).toContain("must change the pinned");
        expect(verifier.digest).toHaveLength(64);
        expect(verifier(dir, "HEAD")).toMatchObject({
          ok: false,
          output: "Missing exact candidate SHA",
        });
        expect(verifier(dir, base).output).toContain(
          "Commit the exact candidate"
        );
        expect(verifier(join(dir, "unknown"), later).output).toContain(
          "Commit the exact candidate"
        );
        writeFileSync(external, "changed");
        expect(
          freezeAcceptance(dir, base, "calibration", external, head).digest
        ).not.toBe(verifier.digest);
        expect(verifier(dir, later).output).toContain(
          "Commit the exact candidate"
        );
        expect(verifier(dir, b ? later : base).ok).toBe(false);
        git("restore", "sample");
        git("checkout", "-q", "--detach", head);
        expect(verifier(dir, head)).toMatchObject({
          ok: false,
          output: "Candidate must change the pinned starting tree",
        });
        git("checkout", "-q", "--detach", later);
        writeFileSync(join(dir, "vitest.shared.ts"), "export {}");
        git("add", "vitest.shared.ts");
        const modified = commit("alter evaluator");
        expect(verifier(dir, modified).output).toContain("Evaluator changes");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );
});
