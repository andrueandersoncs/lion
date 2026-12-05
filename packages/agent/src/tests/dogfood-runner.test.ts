import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { runLionAgentWorktreeTask } from "../dogfood-runner.ts";
import {
  AGENT_TOOL_SCHEMAS,
  buildAgentToolSchemas,
  parseClaudeCliJsonOutput,
  parseClaudeCliStructuredTurn,
  resolveAgentModelFromEnv,
} from "../models.ts";
import {
  createMemoryWorkspace,
  createNodeWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const safeSegment = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(14),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

const safePayload = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(4),
    Schema.isMaxLength(40),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 _.:-]*$/)
  )
);

describe("@lionlang/agent Stage-4 dogfooding properties", () => {
  it.effect.prop(
    "write-file creates nested confined files, rejects path escape, and mirrors createMemoryWorkspace",
    {
      content: safePayload,
      dirName: safeSegment,
      fileName: safeSegment,
    },
    ({ content, dirName, fileName }) =>
      Effect.gen(function* () {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-agent-wf-"));
        try {
          const relPath = `${dirName}/${fileName}.txt`;
          const nodeWs = createNodeWorkspace(tmpRoot);
          const memWs = createMemoryWorkspace({});

          expect(nodeWs.writeFile).toBeDefined();
          expect(memWs.writeFile).toBeDefined();
          if (nodeWs.writeFile === undefined || memWs.writeFile === undefined) {
            return;
          }

          yield* nodeWs.writeFile(relPath, content);
          yield* memWs.writeFile(relPath, content);

          const nodeRead = yield* nodeWs.readFile(relPath);
          const memRead = yield* memWs.readFile(relPath);
          expect(nodeRead).toBe(content);
          expect(memRead).toBe(content);
          expect(existsSync(join(tmpRoot, relPath))).toBe(true);
          expect(readFileSync(join(tmpRoot, relPath), "utf8")).toBe(content);

          const escaped = yield* Effect.result(
            nodeWs.writeFile(`../escape-${fileName}.txt`, "blocked")
          );
          expect(escaped._tag).toBe("Failure");
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "exposes write-file schema, resolves LION_AGENT_PROVIDER=claude, and parses claude CLI JSON turns losslessly",
    {
      costCents: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      inTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4000, minimum: 10 }))
      ),
      modelId: safeSegment,
      outTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2000, minimum: 5 }))
      ),
      text: safePayload,
    },
    ({ costCents, inTok, modelId, outTok, text }) => {
      expect(AGENT_TOOL_SCHEMAS["write-file"]).toBeDefined();
      expect(
        buildAgentToolSchemas({ tier: "frontier-minimal" })["write-file"]
      ).toBeDefined();

      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_CLAUDE_MODEL: modelId,
        LION_AGENT_PROVIDER: "claude",
      });
      expect(resolved.provider).toBe("claude");
      expect(resolved.modelId).toBe(modelId);

      const cliRaw = JSON.stringify({
        is_error: false,
        result: `\`\`\`json\n${JSON.stringify({ answer: text })}\n\`\`\``,
        total_cost_usd: costCents / 100,
        usage: {
          cache_read_input_tokens: 12,
          input_tokens: inTok,
          output_tokens: outTok,
        },
      });
      const parsedOut = parseClaudeCliJsonOutput(cliRaw);
      expect(parsedOut.usage.promptTokens).toBe(inTok);
      expect(parsedOut.usage.completionTokens).toBe(outTok);
      expect(parsedOut.usage.cachedTokens).toBe(12);
      expect(parsedOut.costUsd).toBeCloseTo(costCents / 100, 6);

      const turn = parseClaudeCliStructuredTurn(parsedOut.result);
      expect(turn.text).toBe(text);
      expect(turn.toolCalls).toBeUndefined();

      const toolTurn = parseClaudeCliStructuredTurn(
        JSON.stringify({
          thought: "creating file",
          toolCalls: [
            {
              args: { content: text, path: "a.txt" },
              id: "c1",
              tool: "write-file",
            },
          ],
        })
      );
      expect(toolTurn.toolCalls?.length).toBe(1);
      expect(toolTurn.toolCalls?.[0]?.tool).toBe("write-file");
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "runLionAgentWorktreeTask seeds memory forms, executes write-file/edit-file/shell-exec, streams tool logs, and exports ATIF-v1.6",
    {
      fileStem: safeSegment,
      initialVal: safeSegment,
      updatedVal: safeSegment,
    },
    ({ fileStem, initialVal, updatedVal }) =>
      Effect.promise(async () => {
        const targetVal =
          updatedVal === initialVal ? `${updatedVal}-v2` : updatedVal;
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-dogfood-wt-"));
        try {
          const relFile = `src/${fileStem}.txt`;
          let turnIdx = 0;
          const scriptedModel: ModelAdapter = {
            generate: () =>
              Effect.sync(() => {
                turnIdx += 1;
                if (turnIdx === 1) {
                  return {
                    text: "write and query seed memory",
                    toolCalls: [
                      {
                        args: {
                          content: `value=${initialVal}\n`,
                          path: relFile,
                        },
                        id: "tc_1",
                        tool: "write-file",
                      },
                      {
                        args: {
                          programJson: JSON.stringify([
                            "query",
                            [
                              "l0_entry",
                              "?id",
                              "?topic",
                              "?content",
                              "?_s",
                              "?_u",
                              "?_lu",
                              "?_exp",
                            ],
                          ]),
                        },
                        id: "tc_2",
                        tool: "memory-query",
                      },
                    ],
                    usage: { completionTokens: 40, promptTokens: 80 },
                  };
                }
                if (turnIdx === 2) {
                  return {
                    text: "edit and inspect",
                    toolCalls: [
                      {
                        args: {
                          "new-string": `value=${targetVal}`,
                          "old-string": `value=${initialVal}`,
                          path: relFile,
                        },
                        // Intentionally repeat tc_1/tc_2 across turns to verify cross-turn ID disambiguation
                        id: "tc_1",
                        tool: "edit-file",
                      },
                      {
                        args: { command: `cat ${relFile}` },
                        id: "tc_2",
                        tool: "shell-exec",
                      },
                    ],
                    usage: { completionTokens: 50, promptTokens: 90 },
                  };
                }
                return {
                  text: `Updated ${relFile} to ${targetVal}`,
                  usage: { completionTokens: 30, promptTokens: 50 },
                };
              }),
            summarize: () => Effect.succeed("summary"),
          };

          const streamedLogs: string[] = [];
          const res = await runLionAgentWorktreeTask({
            cwd: tmpRoot,
            maxBudgetUsd: 1,
            maxTurns: 6,
            modelAdapter: scriptedModel,
            onLogChunk: (_stream, chunk) => {
              streamedLogs.push(chunk);
            },
            prompt: `Create and update ${relFile}`,
            seedMemoryForms: [
              [
                "fact",
                [
                  "l0_entry",
                  ["quote", `seed:${fileStem}`],
                  ["quote", fileStem],
                  ["quote", `Always verify ${fileStem} via shell-exec`],
                  ["quote", [0]],
                  1,
                  0,
                  null,
                ],
              ],
            ],
          });

          expect(res.ok).toBe(true);
          expect(res.turns).toBe(3);
          expect(res.toolCalls).toContain("write-file");
          expect(res.toolCalls).toContain("memory-query");
          expect(res.toolCalls).toContain("edit-file");
          expect(res.toolCalls).toContain("shell-exec");
          expect(res.finalText).toContain(targetVal);
          expect(readFileSync(join(tmpRoot, relFile), "utf8")).toBe(
            `value=${targetVal}\n`
          );
          expect(res.atif.schemaVersion).toBe("ATIF-v1.6");
          expect(res.atif.steps.length).toBeGreaterThanOrEqual(3);
          expect(streamedLogs.some((l) => l.includes("write-file"))).toBe(true);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
