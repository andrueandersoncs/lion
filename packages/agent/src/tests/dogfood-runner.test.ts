import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { runLionAgentWorktreeTask } from "../dogfood-runner.ts";
import {
  AGENT_TOOL_SCHEMAS,
  AGY_DEFAULT_MODEL_ID,
  buildAgentToolSchemas,
  buildAgyCliArgs,
  parseAgyCliJsonOutput,
  parseAgyStreamJsonOutput,
  parseAgyStructuredTurn,
  resolveAgentModelFromEnv,
} from "../models.ts";
import {
  applyMultiEditOperations,
  buildDiagnosticBundle,
  collectRedactionSecrets,
  createMemoryWorkspace,
  createNodeWorkspace,
  DIAGNOSTIC_REDACTED,
  type ModelAdapter,
  redactDiagnosticText,
  redactSessionNonce,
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
    "exposes write-file and multi-edit schemas, resolves LION_AGENT_PROVIDER=agy with Gemini 4 Neon, and parses Agy stream-json NDJSON turns losslessly",
    {
      inTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4000, minimum: 10 }))
      ),
      modelId: safeSegment,
      outTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2000, minimum: 5 }))
      ),
      text: safePayload,
    },
    ({ inTok, modelId, outTok, text }) => {
      expect(AGENT_TOOL_SCHEMAS["write-file"]).toBeDefined();
      expect(AGENT_TOOL_SCHEMAS["multi-edit"]).toBeDefined();
      const minimal = buildAgentToolSchemas({ tier: "frontier-minimal" });
      expect(minimal["write-file"]).toBeDefined();
      expect(minimal["multi-edit"]).toBeDefined();

      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_AGY_MODEL: modelId,
        LION_AGENT_PROVIDER: "agy",
      });
      expect(resolved.provider).toBe("agy");
      expect(resolved.modelId).toBe(modelId);

      // Stream-json NDJSON output with init + step_update deltas + final result
      const answerJson = JSON.stringify({ answer: text });
      const ndjson = [
        JSON.stringify({
          conversation_id: "conv-stream-1",
          event: "init",
          init: { model: modelId },
        }),
        JSON.stringify({
          conversation_id: "conv-stream-1",
          event: "step_update",
          step_update: {
            step_type: "agent_response",
            text_delta: answerJson.slice(0, 4),
          },
        }),
        JSON.stringify({
          conversation_id: "conv-stream-1",
          event: "step_update",
          step_update: {
            step_type: "agent_response",
            text_delta: answerJson.slice(4),
          },
        }),
        JSON.stringify({
          conversation_id: "conv-stream-1",
          event: "result",
          result: {
            conversation_id: "conv-stream-1",
            duration_seconds: 1.75,
            response: `\`\`\`json\n${answerJson}\n\`\`\``,
            status: "SUCCESS",
            usage: {
              cache_read_tokens: 12,
              input_tokens: inTok,
              output_tokens: outTok,
              thinking_tokens: 7,
            },
          },
        }),
      ].join("\n");

      const parsedStream = parseAgyStreamJsonOutput(ndjson);
      expect(parsedStream.conversationId).toBe("conv-stream-1");
      expect(parsedStream.status).toBe("SUCCESS");
      expect(parsedStream.durationMs).toBe(1750);
      expect(parsedStream.usage).toEqual({
        cachedTokens: 12,
        completionTokens: outTok,
        promptTokens: inTok,
        reasoningTokens: 7,
      });

      const turn = parseAgyStructuredTurn(parsedStream.result);
      expect(turn.text).toBe(text);
      expect(turn.toolCalls).toBeUndefined();

      // Delta-only stream (without final result event) still recovers accumulated text
      const deltaOnly = parseAgyStreamJsonOutput(
        [
          JSON.stringify({
            conversation_id: "conv-delta-only",
            event: "step_update",
            step_update: { text_delta: answerJson },
          }),
        ].join("\n")
      );
      expect(parseAgyStructuredTurn(deltaOnly.result).text).toBe(text);

      // Non-stream single JSON falls back cleanly to parseAgyCliJsonOutput
      const singleJson = parseAgyStreamJsonOutput(
        JSON.stringify({
          response: answerJson,
          status: "SUCCESS",
          usage: { input_tokens: inTok, output_tokens: outTok },
        })
      );
      expect(parseAgyStructuredTurn(singleJson.result).text).toBe(text);

      const toolTurn = parseAgyStructuredTurn(
        JSON.stringify({
          thought: "editing multiple hunks",
          toolCalls: [
            {
              args: {
                edits: [{ newString: text, oldString: "old" }],
                path: "a.txt",
              },
              id: "c1",
              tool: "multi-edit",
            },
          ],
        })
      );
      expect(toolTurn.toolCalls?.length).toBe(1);
      expect(toolTurn.toolCalls?.[0]?.tool).toBe("multi-edit");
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

          // Failing ModelAdapter must fail closed (ok=false + error populated from failedActs)
          const failingAdapter: ModelAdapter = {
            generate: () => Effect.fail(new Error(`model-boom-${fileStem}`)),
            summarize: () => Effect.succeed("summary"),
          };
          const failRes = await runLionAgentWorktreeTask({
            cwd: tmpRoot,
            maxTurns: 2,
            modelAdapter: failingAdapter,
            prompt: "trigger failure",
          });
          expect(failRes.ok).toBe(false);
          expect(failRes.error).toContain(`model-boom-${fileStem}`);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Stage-5: parses agy CLI JSON output (response & structured_output), exposes glob-files/grep-files schemas, and resolves LION_AGENT_PROVIDER=agy",
    {
      cacheTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2000, minimum: 0 }))
      ),
      inTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20_000, minimum: 10 }))
      ),
      outTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4000, minimum: 5 }))
      ),
      text: safePayload,
      thinkTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2000, minimum: 0 }))
      ),
    },
    ({ cacheTok, inTok, outTok, text, thinkTok }) => {
      expect(AGENT_TOOL_SCHEMAS["glob-files"]).toBeDefined();
      expect(AGENT_TOOL_SCHEMAS["grep-files"]).toBeDefined();
      const minimal = buildAgentToolSchemas({ tier: "frontier-minimal" });
      expect(minimal["glob-files"]).toBeDefined();
      expect(minimal["grep-files"]).toBeDefined();

      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_PROVIDER: "agy",
      });
      expect(resolved.provider).toBe("agy");
      expect(resolved.modelId).toBe(AGY_DEFAULT_MODEL_ID);

      // Conflict-free CLI arg builder: emits stream-json and omits --effort when modelId already embeds -low/-medium/-high/-xhigh
      const suffixedArgs = buildAgyCliArgs("gemini-4-neon-medium", "low", text);
      expect(suffixedArgs).not.toContain("--effort");
      expect(suffixedArgs).toContain("gemini-4-neon-medium");
      expect(suffixedArgs).toContain("stream-json");
      expect(suffixedArgs.at(-2)).toBe("-p");
      expect(suffixedArgs.at(-1)).toBe(text);
      const unsuffixedArgs = buildAgyCliArgs("gemini-4-neon", "low", text);
      expect(unsuffixedArgs).toContain("--effort");
      expect(unsuffixedArgs).toContain("low");
      expect(unsuffixedArgs).toContain("stream-json");

      const agyStdout = `preamble info\n${JSON.stringify({
        conversation_id: "conv-neon-1",
        duration_seconds: 2.345,
        response: JSON.stringify({ answer: text }),
        status: "SUCCESS",
        usage: {
          cache_read_tokens: cacheTok,
          input_tokens: inTok,
          output_tokens: outTok,
          thinking_tokens: thinkTok,
        },
      })}`;
      const parsed = parseAgyCliJsonOutput(agyStdout);
      expect(parsed.conversationId).toBe("conv-neon-1");
      expect(parsed.status).toBe("SUCCESS");
      expect(parsed.durationMs).toBe(2345);
      expect(parsed.usage).toEqual({
        cachedTokens: cacheTok,
        completionTokens: outTok,
        promptTokens: inTok,
        reasoningTokens: thinkTok,
      });
      const turn = parseAgyStructuredTurn(parsed.result);
      expect(turn.text).toBe(text);

      const structuredOut = parseAgyCliJsonOutput(
        JSON.stringify({
          response: "ignored",
          status: "SUCCESS",
          structured_output: { answer: text },
          usage: { input_tokens: 10, output_tokens: 5 },
        })
      );
      expect(parseAgyStructuredTurn(structuredOut.result).text).toBe(text);
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Stage-5: confined glob-files and grep-files match identically across Node and memory workspaces, block escapes, and execute inside runLionAgentWorktreeTask",
    {
      dirName: safeSegment,
      fileName: safeSegment,
      needle: safeSegment,
    },
    ({ dirName, fileName, needle }) =>
      Effect.promise(async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-agent-gg-"));
        try {
          const relTs = `${dirName}/${fileName}.ts`;
          const relMd = `${dirName}/notes.md`;
          const fileBody = `export const token = "${needle}";\n`;
          const nodeWs = createNodeWorkspace(tmpRoot);
          const memWs = createMemoryWorkspace({});

          if (
            nodeWs.writeFile === undefined ||
            nodeWs.globFiles === undefined ||
            nodeWs.grepFiles === undefined ||
            memWs.writeFile === undefined ||
            memWs.globFiles === undefined ||
            memWs.grepFiles === undefined
          ) {
            throw new Error(
              "Expected globFiles/grepFiles/writeFile on workspaces"
            );
          }

          await Effect.runPromise(nodeWs.writeFile(relTs, fileBody));
          await Effect.runPromise(nodeWs.writeFile(relMd, "unrelated text\n"));
          await Effect.runPromise(
            nodeWs.writeFile("node_modules/ignored.ts", `token = "${needle}"`)
          );
          await Effect.runPromise(memWs.writeFile(relTs, fileBody));
          await Effect.runPromise(memWs.writeFile(relMd, "unrelated text\n"));

          const nodeGlob = await Effect.runPromise(nodeWs.globFiles("**/*.ts"));
          const memGlob = await Effect.runPromise(memWs.globFiles("**/*.ts"));
          expect(nodeGlob).toEqual([relTs]);
          expect(memGlob).toEqual([relTs]);

          const nodeGrep = await Effect.runPromise(nodeWs.grepFiles(needle));
          const memGrep = await Effect.runPromise(memWs.grepFiles(needle));
          expect(nodeGrep).toContain(`${relTs}:1:`);
          expect(nodeGrep).not.toContain("node_modules");
          expect(memGrep).toContain(`${relTs}:1:`);

          // Invalid regex falls back safely to literal substring search without throwing
          const literalGrep = await Effect.runPromise(
            nodeWs.grepFiles(`"${needle}"[`)
          );
          expect(literalGrep).toBe("No matches found.");

          // Escape attempts fail closed
          const escapedGlob = await Effect.runPromise(
            Effect.result(nodeWs.globFiles("*", ".."))
          );
          const escapedGrep = await Effect.runPromise(
            Effect.result(nodeWs.grepFiles(needle, "../"))
          );
          expect(escapedGlob._tag).toBe("Failure");
          expect(escapedGrep._tag).toBe("Failure");

          // End-to-end tool dispatch inside runLionAgentWorktreeTask
          let step = 0;
          let observedGrep = "";
          const adapter: ModelAdapter = {
            generate: (req) =>
              Effect.sync(() => {
                step += 1;
                if (step === 1) {
                  return {
                    text: "search workspace",
                    toolCalls: [
                      {
                        args: { pattern: "**/*.ts" },
                        id: "g1",
                        tool: "glob-files",
                      },
                      {
                        args: { pattern: needle },
                        id: "g2",
                        tool: "grep-files",
                      },
                    ],
                    usage: { completionTokens: 20, promptTokens: 40 },
                  };
                }
                const toolMsgs = req.messages.filter((m) => m.role === "tool");
                observedGrep = toolMsgs.map((m) => m.content).join("\n");
                return {
                  text: `found ${needle}`,
                  usage: { completionTokens: 15, promptTokens: 50 },
                };
              }),
            summarize: () => Effect.succeed("summary"),
          };

          const runRes = await runLionAgentWorktreeTask({
            cwd: tmpRoot,
            enableShellExec: false,
            maxTurns: 4,
            modelAdapter: adapter,
            prompt: `Locate ${needle}`,
          });
          expect(runRes.ok).toBe(true);
          expect(runRes.toolCalls).toContain("glob-files");
          expect(runRes.toolCalls).toContain("grep-files");
          expect(observedGrep).toContain(relTs);
          expect(observedGrep).toContain(needle);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Stage-5: redacts purely numeric >= 12-digit session nonces universally while keeping short port numbers unredacted",
    {
      hi: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ maximum: 99_999_999, minimum: 10_000_000 })
        )
      ),
      lo: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ maximum: 99_999_999, minimum: 10_000_000 })
        )
      ),
    },
    ({ hi, lo }) => {
      const numericNonce = `${hi}${lo}`;
      expect(numericNonce.length).toBe(16);
      const secrets = collectRedactionSecrets({}, [numericNonce, "8080"]);
      expect(secrets).toContain(numericNonce);
      expect(secrets).not.toContain("8080");

      const sample = `[user-steer:${numericNonce}] listen on port 8080`;
      expect(redactSessionNonce(sample, numericNonce)).toBe(
        `[user-steer:${DIAGNOSTIC_REDACTED}] listen on port 8080`
      );
      const redacted = redactDiagnosticText(sample, { secrets });
      expect(redacted).not.toContain(numericNonce);
      expect(redacted).toContain("8080");

      const bundle = buildDiagnosticBundle({
        env: {},
        extraSecrets: [numericNonce],
        metadata: { note: sample },
        transcript: [{ content: sample, role: "user", seq: 1 }],
      });
      expect(bundle.files["summary.json"]).not.toContain(numericNonce);
      expect(bundle.files["transcript.json"]).not.toContain(numericNonce);
      expect(bundle.files["transcript.json"]).toContain("8080");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Stage-6: atomic multi-edit applies all hunks across Node & memory workspaces with zero partial writes on failure, blocks path escape, and dispatches inside runLionAgentWorktreeTask",
    {
      aVal: safeSegment,
      bVal: safeSegment,
      fileName: safeSegment,
    },
    ({ aVal, bVal, fileName }) =>
      Effect.promise(async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-agent-me-"));
        try {
          const relPath = `src/${fileName}.ts`;
          const original = `export const alpha = "orig_a";\nexport const beta = "orig_b";\n`;
          const expected = `export const alpha = "${aVal}";\nexport const beta = "${bVal}";\n`;

          // Pure atomic helper check: valid multi-hunk succeeds; invalid 2nd hunk throws without partial mutation
          expect(
            applyMultiEditOperations(original, [
              { newString: `alpha = "${aVal}"`, oldString: 'alpha = "orig_a"' },
              { newString: `beta = "${bVal}"`, oldString: 'beta = "orig_b"' },
            ])
          ).toBe(expected);
          expect(() =>
            applyMultiEditOperations(original, [
              { newString: `alpha = "${aVal}"`, oldString: 'alpha = "orig_a"' },
              { newString: "nope", oldString: "missing_sentinel" },
            ])
          ).toThrow("expected exactly 1 match");

          const nodeWs = createNodeWorkspace(tmpRoot);
          const memWs = createMemoryWorkspace({});
          if (
            nodeWs.writeFile === undefined ||
            nodeWs.multiEdit === undefined ||
            memWs.writeFile === undefined ||
            memWs.multiEdit === undefined
          ) {
            throw new Error("Expected multiEdit & writeFile on workspaces");
          }

          await Effect.runPromise(nodeWs.writeFile(relPath, original));
          await Effect.runPromise(memWs.writeFile(relPath, original));

          // Failing 2nd hunk must leave file completely untouched on disk & in memory (atomicity)
          const failNode = await Effect.runPromise(
            Effect.result(
              nodeWs.multiEdit(relPath, [
                {
                  newString: `alpha = "${aVal}"`,
                  oldString: 'alpha = "orig_a"',
                },
                { newString: "bad", oldString: "nonexistent_hunk" },
              ])
            )
          );
          const failMem = await Effect.runPromise(
            Effect.result(
              memWs.multiEdit(relPath, [
                {
                  newString: `alpha = "${aVal}"`,
                  oldString: 'alpha = "orig_a"',
                },
                { newString: "bad", oldString: "nonexistent_hunk" },
              ])
            )
          );
          expect(failNode._tag).toBe("Failure");
          expect(failMem._tag).toBe("Failure");
          expect(readFileSync(join(tmpRoot, relPath), "utf8")).toBe(original);
          expect(await Effect.runPromise(memWs.readFile(relPath))).toBe(
            original
          );

          // Path escape fails closed
          const escaped = await Effect.runPromise(
            Effect.result(
              nodeWs.multiEdit(`../escape-${fileName}.ts`, [
                { newString: "x", oldString: "y" },
              ])
            )
          );
          expect(escaped._tag).toBe("Failure");

          // Memory workspace atomic multi-edit matches Node workspace via runLionAgentWorktreeTask
          await Effect.runPromise(
            memWs.multiEdit(relPath, [
              { newString: `alpha = "${aVal}"`, oldString: 'alpha = "orig_a"' },
              { newString: `beta = "${bVal}"`, oldString: 'beta = "orig_b"' },
            ])
          );
          expect(await Effect.runPromise(memWs.readFile(relPath))).toBe(
            expected
          );

          // End-to-end tool dispatch inside runLionAgentWorktreeTask
          let step = 0;
          const adapter: ModelAdapter = {
            generate: () =>
              Effect.sync(() => {
                step += 1;
                if (step === 1) {
                  return {
                    text: "apply atomic multi-edit",
                    toolCalls: [
                      {
                        args: {
                          edits: [
                            {
                              newString: `alpha = "${aVal}"`,
                              oldString: 'alpha = "orig_a"',
                            },
                            {
                              "new-string": `beta = "${bVal}"`,
                              "old-string": 'beta = "orig_b"',
                            },
                          ],
                          path: relPath,
                        },
                        id: "me1",
                        tool: "multi-edit",
                      },
                    ],
                    usage: { completionTokens: 25, promptTokens: 50 },
                  };
                }
                return {
                  text: `multi-edited ${relPath}`,
                  usage: { completionTokens: 15, promptTokens: 40 },
                };
              }),
            summarize: () => Effect.succeed("summary"),
          };

          const runRes = await runLionAgentWorktreeTask({
            cwd: tmpRoot,
            enableShellExec: false,
            maxTurns: 4,
            modelAdapter: adapter,
            prompt: `Update alpha and beta in ${relPath}`,
          });
          expect(runRes.ok).toBe(true);
          expect(runRes.toolCalls).toContain("multi-edit");
          expect(readFileSync(join(tmpRoot, relPath), "utf8")).toBe(expected);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
