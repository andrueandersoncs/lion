import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
  type WorkspaceAdapter,
} from "../runtime.ts";
import {
  canPrefetchReadOnlyBatch,
  clampToolBatchConcurrency,
  isReadOnlyParallelTool,
} from "../tool-batch-kernel.ts";

const intSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 40, minimum: -10 })
);
const tagSchema = Schema.String.check(
  Schema.isMinLength(3),
  Schema.isMaxLength(10),
  Schema.isPattern(/^[a-z0-9]+$/)
);

describe("@lionlang/agent verified parallel read-only tool batching", () => {
  it.prop(
    "tool-batch-kernel bounds concurrency in [1, 8] and strictly rejects mutating tools or mixed waves",
    {
      allRead: Arbitrary.schema(Schema.Boolean),
      anyMut: Arbitrary.schema(Schema.Boolean),
      maxConc: Arbitrary.schema(intSchema),
      pending: Arbitrary.schema(intSchema),
    },
    ({ allRead, anyMut, maxConc, pending }) => {
      const clamped = clampToolBatchConcurrency(pending, maxConc);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(8);
      if (pending >= 1) {
        expect(clamped).toBeLessThanOrEqual(pending);
      }

      const allow = canPrefetchReadOnlyBatch(pending, allRead, anyMut);
      expect(allow).toBe(pending >= 2 && allRead && !anyMut);

      for (const readTool of [
        "read-file",
        "read-directory",
        "grep-files",
        "glob-files",
        "log-search",
        "log-read",
        "memory-query",
        "lion-check",
        "board-eval",
      ]) {
        expect(isReadOnlyParallelTool(readTool)).toBe(true);
      }
      for (const mutTool of [
        "edit-file",
        "multi-edit",
        "write-file",
        "shell-exec",
        "memory-commit",
        "board-post",
        "board-commit",
        "context-curate",
        "subagent-invoke",
      ]) {
        expect(isReadOnlyParallelTool(mutTool)).toBe(false);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "executes pure read-only multi-tool waves concurrently while keeping mixed read+write waves strictly sequential and deterministic",
    { tag: Arbitrary.schema(tagSchema) },
    ({ tag }) =>
      Effect.promise(async () => {
        const baseWs = createMemoryWorkspace({
          "a.txt": `alpha-${tag}`,
          "b.txt": `beta-${tag}`,
          "c.txt": `gamma-${tag}`,
        });

        let activeReads = 0;
        let maxReadConcurrency = 0;
        let activeMixed = 0;
        let maxMixedConcurrency = 0;
        let phase: "mixed" | "read-only" = "read-only";
        const readWaiters: (() => void)[] = [];

        const instrumentedWs: WorkspaceAdapter = {
          ...baseWs,
          readFile: (path) =>
            Effect.promise(async () => {
              if (phase === "read-only") {
                activeReads += 1;
                if (activeReads > maxReadConcurrency) {
                  maxReadConcurrency = activeReads;
                }
                if (activeReads < 3) {
                  await new Promise<void>((resolve) => {
                    readWaiters.push(resolve);
                  });
                } else {
                  while (readWaiters.length > 0) {
                    readWaiters.pop()?.();
                  }
                }
              } else {
                activeMixed += 1;
                if (activeMixed > maxMixedConcurrency) {
                  maxMixedConcurrency = activeMixed;
                }
                await Promise.resolve();
              }
              const content = await Effect.runPromise(baseWs.readFile(path));
              if (phase === "read-only") {
                activeReads -= 1;
              } else {
                activeMixed -= 1;
              }
              return content;
            }),
          writeFile: (path, content) =>
            Effect.promise(async () => {
              activeMixed += 1;
              if (activeMixed > maxMixedConcurrency) {
                maxMixedConcurrency = activeMixed;
              }
              await Promise.resolve();
              const writeFn = baseWs.writeFile;
              if (writeFn === undefined) {
                throw new Error("Expected memory workspace writeFile");
              }
              const res = await Effect.runPromise(writeFn(path, content));
              activeMixed -= 1;
              return res;
            }),
        };

        let turn = 0;
        const model: ModelAdapter = {
          generate: () =>
            Effect.sync(() => {
              turn += 1;
              if (turn === 1) {
                phase = "read-only";
                return {
                  text: "Reading three files in parallel",
                  toolCalls: [
                    {
                      args: { path: "c.txt" },
                      id: "call-3",
                      tool: "read-file",
                    },
                    {
                      args: { path: "a.txt" },
                      id: "call-1",
                      tool: "read-file",
                    },
                    {
                      args: { path: "b.txt" },
                      id: "call-2",
                      tool: "read-file",
                    },
                  ],
                  usage: { completionTokens: 20, promptTokens: 50 },
                };
              }
              if (turn === 2) {
                phase = "mixed";
                return {
                  text: "Running mixed read + write sequentially",
                  toolCalls: [
                    { args: { path: "a.txt" }, id: "mix-1", tool: "read-file" },
                    {
                      args: { content: `out-${tag}`, path: "out.txt" },
                      id: "mix-2",
                      tool: "write-file",
                    },
                  ],
                  usage: { completionTokens: 20, promptTokens: 60 },
                };
              }
              return {
                text: `DONE_${tag}`,
                usage: { completionTokens: 10, promptTokens: 40 },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            workspace: instrumentedWs,
          })
        );
        const res = await host.submitUserMessage(`Inspect and write ${tag}`);
        expect(res.status).toBe("idle");
        expect(res.assistantMessages.at(-1)?.content).toBe(`DONE_${tag}`);

        // Pure read-only wave ran concurrently (>= 2 in flight simultaneously).
        expect(maxReadConcurrency).toBeGreaterThanOrEqual(2);
        // Mixed read + write wave NEVER prefetched concurrently (strictly 1 in flight).
        expect(maxMixedConcurrency).toBe(1);

        // Deterministic journal ordering: call-1, call-2, call-3 committed in sorted act.id order!
        const toolResults = (await Effect.runPromise(
          host.journal.read([
            "query",
            ["tool_result", "?id", "?seq", "?tool", "?status", "?content"],
            { order: "seq" },
          ])
        )) as readonly { readonly id: string; readonly content: string }[];
        const readWaveIds = toolResults.slice(0, 3).map((r) => r.id);
        expect(readWaveIds).toEqual(["call-1", "call-2", "call-3"]);
        expect(toolResults[0]?.content).toContain(`alpha-${tag}`);
        expect(toolResults[1]?.content).toContain(`beta-${tag}`);
        expect(toolResults[2]?.content).toContain(`gamma-${tag}`);
      }),
    { arbitrary: { runs: 4 } }
  );
});
