import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createRexClient } from "@lionlang/rex";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseProcEvalArgs } from "../../proc-eval.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { cleanGitEnv } from "../git-env.ts";
import { startOpsServer } from "../ops-server.ts";
import { runLiveAgentProcedureSuite } from "../proc-eval.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { enqueueWorkTask } from "../work-queue.ts";
import { runWorkerPool } from "../worker-cli.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const initTempRepo = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const git = (args: readonly string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      env: {
        ...cleanGitEnv(),
        GIT_AUTHOR_EMAIL: "test@lionlang.dev",
        GIT_AUTHOR_NAME: "Lion Test",
        GIT_COMMITTER_EMAIL: "test@lionlang.dev",
        GIT_COMMITTER_NAME: "Lion Test",
      },
      stdio: "pipe",
    });
  git(["init", "-b", "main"]);
  writeFileSync(join(dir, "README.md"), "# temp\n", "utf8");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  return dir;
};

describe("@lionlang/metrics gated @lionlang/rex supervision across worker, ops, and proc-eval", () => {
  it.prop(
    "CLI parsers for worker, ops, and proc-eval accept --rex with zero unknownFlags",
    {
      includeRex: pick([true, false]),
      includeJson: pick([true, false]),
    },
    ({ includeRex, includeJson }) => {
      const baseFlags = [
        ...(includeRex ? ["--rex"] : []),
        ...(includeJson ? ["--json"] : []),
      ];
      const w = parseWorkerArgs(baseFlags);
      expect(w.unknownFlags).toEqual([]);
      expect(w.rex).toBe(includeRex);
      expect(w.json).toBe(includeJson);

      const o = parseOpsArgs(baseFlags);
      expect(o.unknownFlags).toEqual([]);
      expect(o.rex).toBe(includeRex);
      expect(o.json).toBe(includeJson);

      const p = parseProcEvalArgs(baseFlags);
      expect(p.unknownFlags).toEqual([]);
      expect(p.rex).toBe(includeRex);
      expect(p.json).toBe(includeJson);
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "runWorkerPool gates OSC 7501 emission on --rex/TTY/!json and routes --rex --runner cmd through watchable RexShellAdapter with 600s timeout",
    {
      isTty: pick([true, false]),
      jsonMode: pick([true, false]),
      rexFlag: pick([true, false]),
    },
    ({ isTty, jsonMode, rexFlag }) =>
      Effect.promise(async () => {
        const prevBlock = process.env.REX_BLOCK;
        const prevServer = process.env.REX_SERVER;
        const prevNoOsc = process.env.LION_NO_OSC;
        Reflect.deleteProperty(process.env, "REX_BLOCK");
        Reflect.deleteProperty(process.env, "REX_SERVER");
        Reflect.deleteProperty(process.env, "LION_NO_OSC");
        const repoDir = initTempRepo("lion-rex-worker-");
        const storePath = join(repoDir, ".git", "lion-project.sqlite");
        try {
          const h = await openSharedQueueSession(repoDir, storePath);
          try {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: Date.now(),
              id: "rex-smoke-task",
              magnitude: "XS",
              title: "Verify rex worker supervision",
            });
          } finally {
            h.close();
          }

          const oscWrites: string[] = [];
          const observedTimeouts: (number | undefined)[] = [];
          const observedArgs: (readonly string[])[] = [];
          const mockClient = createRexClient({
            binary: "/usr/local/bin/rex-mock",
            runner: (_bin, args, opts) => {
              observedArgs.push(args);
              observedTimeouts.push(opts?.timeoutMs);
              const cwdIdx = args.indexOf("-c");
              const runCwd = cwdIdx >= 0 ? args[cwdIdx + 1] : undefined;
              if (args.includes("run") && runCwd !== undefined) {
                writeFileSync(join(runCwd, "rex-smoke.txt"), "rex-ok\n");
              }
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  block_ids: ["blk-worker-1"],
                  exit_code: 0,
                  session_id: "lion-worker",
                }),
              });
            },
          });

          const report = await runWorkerPool({
            concurrency: 1,
            customCmd: "echo rex-ok > rex-smoke.txt",
            json: jsonMode,
            once: true,
            repoRoot: repoDir,
            rex: rexFlag,
            rexClient: mockClient,
            rexOscStream: {
              isTTY: isTty,
              write: (chunk) => oscWrites.push(chunk),
            },
            runner: "cmd",
            storePath,
            targetBranch: "main",
          });

          expect(report.completed).toBe(1);
          expect(report.failed).toBe(0);

          const shouldEmit = rexFlag && isTty && !jsonMode;
          if (shouldEmit) {
            expect(oscWrites.length).toBeGreaterThanOrEqual(3);
            expect(oscWrites.some((w) => w.includes("app=lion-worker"))).toBe(
              true
            );
            expect(oscWrites.at(-1)?.includes("state=clear")).toBe(true);
          } else {
            expect(oscWrites.length).toBe(0);
          }

          if (rexFlag) {
            const runIdx = observedArgs.findIndex((a) => a.includes("run"));
            expect(runIdx).toBeGreaterThanOrEqual(0);
            expect(observedTimeouts[runIdx]).toBe(600_000);
            expect(
              (observedArgs[runIdx] ?? []).some((a) =>
                a.startsWith("LION_TASK_ID=rex-smoke-task")
              )
            ).toBe(true);
          } else {
            expect(observedArgs.length).toBe(0);
          }
        } finally {
          if (prevBlock !== undefined) {
            process.env.REX_BLOCK = prevBlock;
          }
          if (prevServer !== undefined) {
            process.env.REX_SERVER = prevServer;
          }
          if (prevNoOsc !== undefined) {
            process.env.LION_NO_OSC = prevNoOsc;
          }
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "startOpsServer gates OSC 7501 emission strictly behind --rex / $REX_BLOCK and clears on close",
    {
      rexFlag: pick([true, false]),
    },
    ({ rexFlag }) =>
      Effect.promise(async () => {
        const prevBlock = process.env.REX_BLOCK;
        const prevServer = process.env.REX_SERVER;
        const prevNoOsc = process.env.LION_NO_OSC;
        Reflect.deleteProperty(process.env, "REX_BLOCK");
        Reflect.deleteProperty(process.env, "REX_SERVER");
        Reflect.deleteProperty(process.env, "LION_NO_OSC");
        const repoDir = initTempRepo("lion-rex-ops-");
        const storePath = join(repoDir, ".git", "lion-project.sqlite");
        const oscWrites: string[] = [];
        try {
          const handle = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: repoDir,
            rex: rexFlag,
            rexOscStream: {
              isTTY: true,
              write: (chunk) => oscWrites.push(chunk),
            },
            storePath,
          });
          await handle.close();
          if (rexFlag) {
            expect(oscWrites.some((w) => w.includes("app=lion-ops"))).toBe(
              true
            );
            expect(oscWrites.some((w) => w.includes("state=clear"))).toBe(true);
          } else {
            expect(oscWrites.length).toBe(0);
          }
        } finally {
          if (prevBlock !== undefined) {
            process.env.REX_BLOCK = prevBlock;
          }
          if (prevServer !== undefined) {
            process.env.REX_SERVER = prevServer;
          }
          if (prevNoOsc !== undefined) {
            process.env.LION_NO_OSC = prevNoOsc;
          }
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "runLiveAgentProcedureSuite gates OSC 7501 progress on --rex/TTY/!json and clears on exit",
    {
      jsonMode: pick([true, false]),
      rexFlag: pick([true, false]),
    },
    ({ jsonMode, rexFlag }) =>
      Effect.promise(async () => {
        const prevBlock = process.env.REX_BLOCK;
        const prevServer = process.env.REX_SERVER;
        const prevNoOsc = process.env.LION_NO_OSC;
        Reflect.deleteProperty(process.env, "REX_BLOCK");
        Reflect.deleteProperty(process.env, "REX_SERVER");
        Reflect.deleteProperty(process.env, "LION_NO_OSC");
        const repoDir = initTempRepo("lion-rex-proceval-");
        const outDir = join(repoDir, "out-eval");
        const oscWrites: string[] = [];
        try {
          const traces = await runLiveAgentProcedureSuite({
            budgetUsd: 5,
            concurrency: 1,
            customCmd: "echo ok",
            json: jsonMode,
            maxTurns: 2,
            model: "test-model",
            outDir,
            procedureMode: "db-first-v3",
            repoRoot: repoDir,
            rex: rexFlag,
            rexOscStream: {
              isTTY: true,
              write: (chunk) => oscWrites.push(chunk),
            },
            rounds: 1,
            runner: "cmd",
            taskBudgetUsd: 0.5,
            tasks: [
              {
                baselineTurns: 3,
                description: "smoke",
                gradeCmd: "true",
                id: "rex-eval-smoke",
                magnitude: "XS",
                targetPaths: ["README.md"],
              },
            ],
          });
          expect(traces.length).toBe(1);
          const shouldEmit = rexFlag && !jsonMode;
          if (shouldEmit) {
            expect(
              oscWrites.some((w) => w.includes("app=lion-proc-eval"))
            ).toBe(true);
            expect(oscWrites.some((w) => w.includes("progress=100"))).toBe(
              true
            );
            expect(oscWrites.at(-1)?.includes("state=clear")).toBe(true);
          } else {
            expect(oscWrites.length).toBe(0);
          }
        } finally {
          if (prevBlock !== undefined) {
            process.env.REX_BLOCK = prevBlock;
          }
          if (prevServer !== undefined) {
            process.env.REX_SERVER = prevServer;
          }
          if (prevNoOsc !== undefined) {
            process.env.LION_NO_OSC = prevNoOsc;
          }
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
