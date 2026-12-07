import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  shouldAutoFlagDemotion,
  shouldDistillContrastiveBounce,
} from "../guardrail-utility-kernel.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
  type ShellAdapter,
  type WorkspaceAdapter,
} from "../runtime.ts";
import {
  formatGrepFilesOutput,
  grepTextLinesWithContext,
  sliceReadFileContent,
} from "../runtime-tools.ts";
import {
  isReadOnlyParallelAct,
  isReadOnlyShellCommand,
} from "../tool-batch-kernel.ts";

const safeWordSchema = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(12),
  Schema.isPattern(/^[a-z0-9_.-]+$/)
);

const lineCountSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 40, minimum: 3 })
);

const boundSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 50, minimum: -5 })
);

const UNSAFE_SHELL_METACHARS = [
  "|",
  ">",
  "<",
  ";",
  "&",
  "`",
  "$(",
  "\n",
  "\r",
  "\\",
  " -i",
  "--in-place",
  "-delete",
  "-exec",
  "--output",
] as const;

describe("@lionlang/agent Stage-9 read-only shell batching, line-sliced reads, bounded grep, and phase latency", () => {
  it.prop(
    "isReadOnlyShellCommand and isReadOnlyParallelAct fail closed on all shell metacharacters and mutating commands while allowing read-only inspection prefixes",
    {
      arg: Arbitrary.schema(safeWordSchema),
      metaIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            maximum: UNSAFE_SHELL_METACHARS.length - 1,
            minimum: 0,
          })
        )
      ),
    },
    ({ arg, metaIdx }) => {
      const meta = UNSAFE_SHELL_METACHARS[metaIdx] ?? "|";
      const safeReadCmds = [
        "git status",
        `git status --short ${arg}`,
        `git diff --stat ${arg}`,
        `git log -n 5 ${arg}`,
        `git show ${arg}`,
        `git ls-files ${arg}`,
        "git branch --show-current",
        "pwd",
        `ls -la ${arg}`,
        `wc -l ${arg}`,
        `head -n 20 ${arg}`,
        `tail -n 20 ${arg}`,
        `cat ${arg}`,
        `rg ${arg} packages`,
        `grep ${arg} packages`,
        `stat ${arg}`,
        `file ${arg}`,
      ];

      for (const cmd of safeReadCmds) {
        expect(isReadOnlyShellCommand(cmd)).toBe(true);
        expect(isReadOnlyParallelAct("shell-exec", cmd)).toBe(true);
        // Any metacharacter or mutating flag immediately forces rejection (fail-closed)
        const poisoned = `${cmd} ${meta} ${arg}`;
        expect(isReadOnlyShellCommand(poisoned)).toBe(false);
        expect(isReadOnlyParallelAct("shell-exec", poisoned)).toBe(false);
      }

      for (const mutCmd of [
        "",
        "   ",
        `rm -rf ${arg}`,
        `git commit -m ${arg}`,
        `git push origin ${arg}`,
        `mv ${arg} ${arg}.bak`,
        "bun run extract",
        `touch ${arg}`,
      ]) {
        expect(isReadOnlyShellCommand(mutCmd)).toBe(false);
        expect(isReadOnlyParallelAct("shell-exec", mutCmd)).toBe(false);
      }

      // Mutating built-in tools are NEVER read-only even if given a benign shellCommand string
      for (const mutTool of [
        "write-file",
        "edit-file",
        "multi-edit",
        "memory-commit",
        "board-post",
        "subagent-invoke",
      ]) {
        expect(isReadOnlyParallelAct(mutTool, "git status")).toBe(false);
      }
      // Read-only built-in tools are always read-only parallel acts
      expect(isReadOnlyParallelAct("read-file", "")).toBe(true);
      expect(isReadOnlyParallelAct("grep-files", "")).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "guardrail-utility-kernel fails closed on low sample counts and unverified bounces",
    {
      applied: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -2 }))
      ),
      bounces: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -2 }))
      ),
      finalPassed: Arbitrary.schema(Schema.Boolean),
      hasDiff: Arbitrary.schema(Schema.Boolean),
      passes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -2 }))
      ),
    },
    ({ applied, bounces, finalPassed, hasDiff, passes }) => {
      if (applied < 3) {
        expect(shouldAutoFlagDemotion(applied, passes, bounces)).toBe(false);
      }
      expect(
        shouldDistillContrastiveBounce(bounces, finalPassed, hasDiff)
      ).toBe(bounces >= 1 && finalPassed && hasDiff);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "sliceReadFileContent, formatGrepFilesOutput, and grepTextLinesWithContext enforce exact 1-indexed bounds and byte caps",
    {
      contextLines: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: -2 }))
      ),
      endLine: Arbitrary.schema(boundSchema),
      lineCount: Arbitrary.schema(lineCountSchema),
      maxBytes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1200, minimum: 64 }))
      ),
      startLine: Arbitrary.schema(boundSchema),
    },
    ({ contextLines, endLine, lineCount, maxBytes, startLine }) => {
      const lines = Array.from(
        { length: lineCount },
        (_, i) => `line-${i + 1}-${"x".repeat(24)}`
      );
      const raw = lines.join("\n");

      // Unbounded read preserves exact raw content without header
      expect(sliceReadFileContent(raw)).toBe(raw);

      // Bounded read clamps into [1, lineCount] and returns exact inclusive slice
      const sliced = sliceReadFileContent(raw, startLine, endLine);
      const expectedStart = Math.max(
        1,
        Math.min(lineCount, Math.floor(startLine))
      );
      const expectedEnd = Math.max(
        expectedStart,
        Math.min(lineCount, Math.floor(endLine))
      );
      expect(
        sliced.startsWith(
          `[lines ${expectedStart}-${expectedEnd} of ${lineCount}]\n`
        )
      ).toBe(true);
      const bodyLines = sliced.split("\n").slice(1);
      expect(bodyLines).toEqual(lines.slice(expectedStart - 1, expectedEnd));

      // formatGrepFilesOutput preserves raw when maxBytes omitted, truncates cleanly when exceeded
      expect(formatGrepFilesOutput(raw)).toBe(raw);
      const bounded = formatGrepFilesOutput(raw, maxBytes);
      const effectiveCap = Math.max(
        256,
        Math.min(65_536, Math.floor(maxBytes))
      );
      if (Buffer.byteLength(raw, "utf8") <= effectiveCap) {
        expect(bounded).toBe(raw);
      } else {
        expect(bounded).toContain(
          `[grep-files truncated at ${effectiveCap} bytes]`
        );
      }

      // grepTextLinesWithContext emits ":" on match line and "-" on surrounding context lines
      const midLine = Math.ceil(lineCount / 2);
      const matcher = new RegExp(`^line-${midLine}-`);
      const hits = grepTextLinesWithContext(
        raw,
        matcher,
        "sample.ts",
        10,
        contextLines
      );
      expect(hits.some((h) => h.startsWith(`sample.ts:${midLine}:`))).toBe(
        true
      );
      const clampedCtx = Math.max(0, Math.min(5, Math.floor(contextLines)));
      if (clampedCtx > 0 && midLine > 1) {
        expect(
          hits.some((h) => h.startsWith(`sample.ts-${midLine - 1}-`))
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "batches read-only shell-exec and line-sliced read-file concurrently while keeping piped/mutating shell-exec waves strictly sequential and recording AgentPhaseLatency",
    { tag: Arbitrary.schema(safeWordSchema) },
    ({ tag }) =>
      Effect.promise(async () => {
        const sixLines = [
          `L1-${tag}`,
          `L2-${tag}`,
          `L3-${tag}`,
          `L4-${tag}`,
          `L5-${tag}`,
          `L6-${tag}`,
        ].join("\n");
        const baseWs = createMemoryWorkspace({
          "notes.txt": sixLines,
        });

        let activeParallel = 0;
        let maxParallel = 0;
        let activeMixed = 0;
        let maxMixed = 0;
        let phase: "mixed" | "parallel" = "parallel";
        const waiters: (() => void)[] = [];

        const barrier = async (): Promise<void> => {
          if (phase === "parallel") {
            activeParallel += 1;
            if (activeParallel > maxParallel) {
              maxParallel = activeParallel;
            }
            if (activeParallel < 3) {
              await new Promise<void>((resolve) => {
                waiters.push(resolve);
              });
            } else {
              while (waiters.length > 0) {
                waiters.pop()?.();
              }
            }
          } else {
            activeMixed += 1;
            if (activeMixed > maxMixed) {
              maxMixed = activeMixed;
            }
            await Promise.resolve();
          }
        };

        const release = (): void => {
          if (phase === "parallel") {
            activeParallel -= 1;
          } else {
            activeMixed -= 1;
          }
        };

        const ws: WorkspaceAdapter = {
          ...baseWs,
          readFile: (path) =>
            Effect.promise(async () => {
              await barrier();
              const text = await Effect.runPromise(baseWs.readFile(path));
              release();
              return text;
            }),
        };

        const shell: ShellAdapter = {
          defaultTimeoutS: 10,
          exec: (command) =>
            Effect.promise(async () => {
              await barrier();
              release();
              return {
                durationMs: 1,
                exitCode: 0,
                killed: false,
                output: `OK:${command}:${tag}`,
                timedOut: false,
                truncated: false,
              };
            }),
          maxTimeoutS: 30,
        };

        let turn = 0;
        const model: ModelAdapter = {
          generate: () =>
            Effect.sync(() => {
              turn += 1;
              if (turn === 1) {
                phase = "parallel";
                return {
                  text: "Wave 1: read-only shell-exec + line-sliced read-file",
                  toolCalls: [
                    {
                      args: { command: "git status" },
                      id: "w1-2",
                      tool: "shell-exec",
                    },
                    {
                      args: { endLine: 4, path: "notes.txt", startLine: 2 },
                      id: "w1-1",
                      tool: "read-file",
                    },
                    {
                      args: { command: "wc -l notes.txt" },
                      id: "w1-3",
                      tool: "shell-exec",
                    },
                  ],
                  usage: { completionTokens: 15, promptTokens: 40 },
                };
              }
              if (turn === 2) {
                phase = "mixed";
                return {
                  text: "Wave 2: read-only + piped shell-exec (must serialize)",
                  toolCalls: [
                    {
                      args: { command: "git status" },
                      id: "w2-1",
                      tool: "shell-exec",
                    },
                    {
                      args: { command: "git status | cat" },
                      id: "w2-2",
                      tool: "shell-exec",
                    },
                  ],
                  usage: { completionTokens: 15, promptTokens: 50 },
                };
              }
              return {
                text: `STAGE9_DONE_${tag}`,
                usage: { completionTokens: 10, promptTokens: 30 },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            shell,
            workspace: ws,
          })
        );
        const res = await host.submitUserMessage(
          `Run Stage-9 checks for ${tag}`
        );
        expect(res.status).toBe("idle");
        expect(res.assistantMessages.at(-1)?.content).toBe(
          `STAGE9_DONE_${tag}`
        );

        // Wave 1 (read-file + 2 read-only shell-execs) ran in parallel!
        expect(maxParallel).toBeGreaterThanOrEqual(3);
        // Wave 2 (contains piped shell-exec) ran strictly sequentially!
        expect(maxMixed).toBe(1);

        // Per-phase latency telemetry populated accurately
        expect(res.latency).toBeDefined();
        expect(res.latency?.parallelReadWaves).toBe(1);
        expect(res.latency?.parallelReadCalls).toBe(3);
        expect(res.latency?.totalTurns).toBe(3);
        expect(res.latency?.modelMs).toBeGreaterThanOrEqual(0);
        expect(res.latency?.toolMs).toBeGreaterThanOrEqual(0);
        expect(res.latency?.reconcileMs).toBeGreaterThanOrEqual(0);

        // Deterministic journal order & sliced read-file content
        const toolResults = (await Effect.runPromise(
          host.journal.read([
            "query",
            ["tool_result", "?id", "?seq", "?tool", "?status", "?content"],
            { order: "seq" },
          ])
        )) as readonly { readonly id: string; readonly content: string }[];
        expect(toolResults.slice(0, 3).map((r) => r.id)).toEqual([
          "w1-1",
          "w1-2",
          "w1-3",
        ]);
        expect(toolResults[0]?.content).toContain("[lines 2-4 of 6]");
        expect(toolResults[0]?.content).toContain(`L2-${tag}`);
        expect(toolResults[0]?.content).toContain(`L4-${tag}`);
        expect(toolResults[0]?.content).not.toContain(`L1-${tag}`);
        expect(toolResults[0]?.content).not.toContain(`L5-${tag}`);
      }),
    { arbitrary: { runs: 3 } }
  );
});
