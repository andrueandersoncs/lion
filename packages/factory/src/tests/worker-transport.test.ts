import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { runAcpStage } from "../acp-client.ts";
import { workerFinished } from "../bench-report.ts";
import { loadBenchmarkSuite } from "../bench-runner.ts";
import { runFactoryCli } from "../cli.ts";
import { buildWorkerEnv } from "../harness.ts";
import { makeHermeticAcpCommand } from "./hermetic.ts";

it.effect.prop(
  "invalid protocol or UTF-8 cannot erase an early rejection even with a valid terminal result",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const msg = {
        method: "session/update",
        params: {
          sessionId: "acp-test-0001",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `VERDICT: CHANGES_REQUESTED ${n}` },
          },
        },
      };
      const prefix = Buffer.from(JSON.stringify({ ...msg, jsonrpc: "2.0" }));
      prefix[prefix.indexOf("CHANGES")] = 255;
      for (const frame of [
        prefix,
        Buffer.from(JSON.stringify({ ...msg, jsonrpc: "1.0" })),
        Buffer.from("null"),
        Buffer.from('{"jsonrpc":"2.0"}'),
      ]) {
        const server = makeHermeticAcpCommand();
        const script = server.args?.[1];
        if (!script) {
          throw new Error("Missing test worker");
        }
        const injection = `process.stdout.write(Buffer.from("${frame.toString("base64")}","base64"));process.stdout.write("\\n");`;
        const result = await runAcpStage({
          acpCommand: {
            command: "bun",
            args: [
              "-e",
              script.replace("const reply =", `${injection}const reply =`),
            ],
          },
          cwd: process.cwd(),
          env: buildWorkerEnv(),
          modelId: "fixture",
          prompt:
            "# Lion Software Factory — Stage: review (test)\nRECEIVED test",
        });
        expect(result).toMatchObject({ ok: false, stopReason: "rpc_error" });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.prop(
  "a score needs every completion signal to agree",
  { n: Schema.Int },
  ({ n }) => {
    const run = {
      capturedIntentExcerpts: [],
      executionMode: "child_run" as const,
      exitCode: 0,
      nextHeadSha: "head",
      ok: true,
      output: String(n),
    };
    expect(workerFinished(run)).toBe(true);
    expect(workerFinished({ ...run, stopReason: "end_turn" })).toBe(true);
    for (const fault of [
      { ok: false },
      { exitCode: Math.abs(n) + 1 },
      { faultKind: "harness" as const },
      { stopReason: "idle_timeout" },
    ]) {
      expect(workerFinished({ ...run, ...fault })).toBe(false);
    }
  }
);

it.prop(
  "honors pinned local references and refuses malformed benchmark path inventories",
  { n: Schema.Int },
  ({ n }) => {
    const root = mkdtempSync(join(tmpdir(), "lion-coverage-bench-"));
    try {
      const suite = join(root, "benchmarks", "probe");
      mkdirSync(join(suite, "tasks"), { recursive: true });
      writeFileSync(
        join(suite, "suite.yaml"),
        "name: probe\nstage: implement\nconfigurations:\n  - name: run\n    workers:\n      - worker: implementer\n        model: fixed\ntasks:\n  - task\n"
      );
      const sha = "a".repeat(40);
      const task = (paths: string, ref = `@${sha}`) => {
        writeFileSync(
          join(suite, "tasks/task.yaml"),
          `title: change\nprompt: edit ${n}\nsuccessCriteria: pass\nstartingRepoRefs:\n  - "${ref}"\n${paths}`
        );
        return loadBenchmarkSuite(root, "probe").tasks[0];
      };
      expect(task("")?.startingRefSha).toBe(sha);
      expect(task("targetPaths:\n  - source.ts\n")?.targetPaths).toEqual([
        "source.ts",
      ]);
      expect(() => task("", sha)).toThrow("invalid benchmark ref");
      for (const paths of [
        "source.ts",
        "\n  - 123",
        "\n  - '  '",
        "\n  - valid\n  - false",
      ]) {
        expect(() => task(`targetPaths: ${paths}\n`)).toThrow("targetPaths");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);

it.effect.prop(
  "ablation requires the exact mode and arity before dispatch",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const args = ["bench", `nonexistent-${n}`, "--ablate", "property"];
      await expect(runFactoryCli(args)).rejects.toThrow(
        "Benchmark suite manifest not found"
      );
      expect(await runFactoryCli([...args, "extra"])).toBe(2);
    }),
  { arbitrary: { runs: 2 } }
);
