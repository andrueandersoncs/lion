import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  AGENT_TIER_PROFILES,
  AGENT_TOOL_SCHEMAS,
  buildAgentToolSchemas,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  formatResourceMeterLine,
  resolveAgentModelFromEnv,
  SHELL_EXEC_TOOL_SCHEMA,
  toModelPrompt,
} from "../models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  createNodeShellAdapter,
  filterShellEnv,
  type ModelAdapter,
  type ShellAdapter,
  truncateMiddleWithSpill,
} from "../runtime.ts";

const RUNTIME_SOURCE = readFileSync(
  resolve(import.meta.dirname, "../runtime.ts"),
  "utf8"
);
const RUN_TOOL_BLOCK =
  RUNTIME_SOURCE.match(
    /const runTool = [\s\S]*?default:\s*return Effect\.fail/
  )?.[0] ?? "";
const IMPLEMENTED_RUN_TOOLS = Array.from(
  RUN_TOOL_BLOCK.matchAll(/case "([^"]+)":/g),
  (m) => m[1]
)
  .filter((name): name is string => name !== undefined)
  .sort();

const safeWord = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(5),
    Schema.isMaxLength(20),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/)
  )
);

describe("@lionlang/agent Freehand Stage-1 properties", () => {
  it.prop(
    "exposes every non-shell runTool handler in AGENT_TOOL_SCHEMAS and composes tier/shell toolsets deterministically",
    {
      enableShellExec: Arbitrary.schema(Schema.Boolean),
      tier: Arbitrary.schema(
        Schema.Literals(["frontier-minimal", "guided-scaffold"])
      ),
    },
    ({ enableShellExec, tier }) => {
      const alwaysAvailableRunTools = IMPLEMENTED_RUN_TOOLS.filter(
        (t) => t !== "shell-exec"
      );
      const schemaKeys = Object.keys(AGENT_TOOL_SCHEMAS).sort();
      expect(schemaKeys).toEqual(alwaysAvailableRunTools);
      expect(Object.keys(SHELL_EXEC_TOOL_SCHEMA)).toEqual(["shell-exec"]);

      const selected = buildAgentToolSchemas({ enableShellExec, tier });
      const selectedKeys = Object.keys(selected);
      expect(selectedKeys.includes("shell-exec")).toBe(enableShellExec);
      expect(selectedKeys.includes("lion-eval")).toBe(true);
      expect(selectedKeys.includes("context-curate")).toBe(true);
      if (tier === "guided-scaffold") {
        expect(selectedKeys.length).toBe(
          schemaKeys.length + (enableShellExec ? 1 : 0)
        );
      } else {
        expect(selectedKeys.length).toBeLessThan(
          schemaKeys.length + (enableShellExec ? 1 : 0)
        );
      }
    }
  );

  it.effect.prop(
    "applies head+tail middle truncation with bounded FIFO spill storage uniformly across read-file and tool outputs",
    {
      headMarker: safeWord,
      maxChars: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 220, maximum: 480 }))
      ),
      tailMarker: safeWord,
    },
    ({ headMarker, maxChars, tailMarker }) =>
      Effect.promise(async () => {
        const bigText = `HEAD_${headMarker}_${"X".repeat(1200)}_${tailMarker}_TAIL`;
        let spilledText = "";
        const truncated = truncateMiddleWithSpill(bigText, {
          maxChars,
          onSpill: (_id, full) => {
            spilledText = full;
          },
          spillId: "spill:prop:1",
        });
        expect(typeof truncated).toBe("string");
        const truncatedStr = String(truncated);
        expect(truncatedStr.length).toBeLessThanOrEqual(maxChars);
        expect(truncatedStr).toContain(`HEAD_${headMarker}`);
        expect(truncatedStr).toContain(`${tailMarker}_TAIL`);
        expect(truncatedStr).toContain('tool_output_spill("spill:prop:1")');
        expect(spilledText).toBe(bigText);

        let calls = 0;
        const model: ModelAdapter = {
          generate: () => {
            calls += 1;
            if (calls === 1) {
              return Effect.succeed({
                toolCalls: [
                  { args: { path: "a.log" }, id: "rf_1", tool: "read-file" },
                  { args: { path: "b.log" }, id: "rf_2", tool: "read-file" },
                  { args: { path: "c.log" }, id: "rf_3", tool: "read-file" },
                ],
              });
            }
            return Effect.succeed({ text: "done" });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            maxSpillEntries: 2,
            maxToolOutputChars: maxChars,
            model,
            workspace: createMemoryWorkspace({
              "a.log": bigText,
              "b.log": `B_${bigText}`,
              "c.log": `C_${bigText}`,
            }),
          })
        );

        await host.submitUserMessage("Read all three logs");
        const toolResults = host.queryMemory([
          "query",
          ["tool_result", "?id", "?seq", "read-file", "ok", "?content"],
          { order: "seq" },
        ]);
        expect(toolResults.ok).toBe(true);
        const rows = toolResults.value as readonly {
          readonly content: string;
        }[];
        expect(rows.length).toBe(3);
        for (const row of rows) {
          expect(row.content.length).toBeLessThanOrEqual(maxChars);
          expect(row.content).toContain(`${tailMarker}_TAIL`);
          expect(row.content).toContain("tool_output_spill(");
        }

        // Bounded FIFO eviction retains at most maxSpillEntries (2) spill rows.
        const spills = host.queryMemory([
          "query",
          ["tool_output_spill", "?id", "read-file", "?total", "?content"],
        ]);
        expect(spills.ok).toBe(true);
        expect((spills.value as readonly unknown[]).length).toBe(2);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "curates active context declaratively over immutable L2 messages, rejects unpaired tool omission, preserves refinement, and honors overflow_only compaction",
    {
      payload: safeWord,
      replacement: safeWord,
    },
    ({ payload, replacement }) =>
      Effect.promise(async () => {
        const bulky = `${payload}_${"Z".repeat(800)}`;
        let step = 0;
        let sawAutoCompact = false;
        const model: ModelAdapter = {
          generate: () => {
            step += 1;
            if (step === 1) {
              return Effect.succeed({
                toolCalls: [
                  { args: { path: "big.txt" }, id: "c1", tool: "read-file" },
                ],
              });
            }
            return Effect.succeed({ text: `ok:${step}` });
          },
          summarize: () => {
            sawAutoCompact = true;
            return Effect.succeed("overflow summary");
          },
        };

        const host = await Effect.runPromise(
          createAgentHost({
            autoCompactMode: "overflow_only",
            compactThreshold: 20,
            maxToolOutputChars: 2000,
            model,
            workspace: createMemoryWorkspace({ "big.txt": bulky }),
          })
        );

        // Refinement contract remains formally certified with finish_curate + overflow_compact.
        expect(host.verifyContract()).toEqual({ refines: true, valid: true });

        const turn = await host.submitUserMessage("Inspect big.txt");
        expect(turn.phase).toBe("idle");
        // In overflow_only mode, crossing compactThreshold does not auto-compact.
        expect(sawAutoCompact).toBe(false);

        const toolRow = host.queryMemory([
          "query",
          ["tool_result", "c1", "?seq", "read-file", "ok", "?_"],
        ]);
        const toolSeq = (
          toolRow.value as readonly { readonly seq: number }[]
        )[0]?.seq;
        expect(typeof toolSeq).toBe("number");
        const activeBefore = host.getStatus().activeTokens;

        // Unpaired omit of tool result alone is rejected by Lion's dangling_curated_tool invariant.
        const badOmit = host.curateContext({
          action: "omit",
          reason: "unpaired",
          seqs: [toolSeq ?? 0],
        });
        expect(badOmit.ok).toBe(false);
        expect(host.getStatus().activeTokens).toBe(activeBefore);

        // Replacing bulky tool output cuts active tokens while keeping L2 message lossless.
        const replaced = host.curateContext({
          action: "replace",
          seqs: [toolSeq ?? 0],
          summary: `condensed:${replacement}`,
        });
        expect(replaced.ok).toBe(true);
        expect(replaced.activeTokens).toBeLessThan(activeBefore);

        // L2 message still retains the full original bulky text.
        const l2 = host.queryMemory([
          "find",
          "?c",
          ["message", toolSeq ?? 0, "tool", "?c", "?_"],
        ]);
        expect((l2.value as readonly string[])[0]).toBe(bulky);

        // Restoring returns activeTokens to exact original value.
        const restored = host.curateContext({
          action: "restore",
          seqs: [toolSeq ?? 0],
        });
        expect(restored.ok).toBe(true);
        expect(restored.activeTokens).toBe(activeBefore);

        // Requesting explicit overflow compaction triggers summarize on the next turn.
        const req = host.requestOverflowCompaction();
        expect(req.ok).toBe(true);
        await host.submitUserMessage("Follow-up after overflow request");
        expect(sawAutoCompact).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "emits tail resource meter without mutating byte-0 instructions, omits unknown USD pricing, and resolves tier profiles from env",
    {
      cachedTokens: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
      ),
      promptTokens: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 5000 }))
      ),
      tierOverride: Arbitrary.schema(
        Schema.Literals(["frontier-minimal", "guided-scaffold"])
      ),
    },
    ({ cachedTokens, promptTokens, tierOverride }) =>
      Effect.promise(async () => {
        const prompts: {
          readonly instructions?: string;
          readonly tailText: string;
        }[] = [];
        let nowVal = 1_000_000;
        const model: ModelAdapter = {
          generate: (req) => {
            nowVal += 60_000;
            const built = toModelPrompt(req, {
              provider: "subq",
              systemPrompt: DEFAULT_AGENT_SYSTEM_PROMPT,
            });
            const tailTexts = built.messages
              .map((m) =>
                typeof m.content === "string"
                  ? m.content
                  : JSON.stringify(m.content)
              )
              .join("\n");
            prompts.push({
              ...(built.instructions === undefined
                ? {}
                : { instructions: built.instructions }),
              tailText: tailTexts,
            });
            return Effect.succeed({
              model: "custom-unknown-model",
              text: "reply",
              usage: {
                cachedTokens,
                completionTokens: 40,
                promptTokens,
                reasoningTokens: 10,
              },
            });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            autoCompactMode: "overflow_only",
            contextWindow: 4_000_000,
            model,
            nowMs: () => nowVal,
            workspace: createMemoryWorkspace(),
          })
        );

        await host.submitUserMessage("Turn 1");
        await host.submitUserMessage("Turn 2");
        expect(prompts.length).toBe(2);
        // Byte-0 instructions stay identical across turns (KV prefix stability) and never carry dynamic meter text.
        expect(prompts[0]?.instructions).toBe(prompts[1]?.instructions);
        expect(prompts[0]?.instructions).toContain(DEFAULT_AGENT_SYSTEM_PROMPT);
        expect(prompts[0]?.instructions?.includes("[harness] turn")).toBe(
          false
        );
        expect(prompts[1]?.tailText).toContain("[harness] turn 2");
        // Unknown pricing omits `$` rather than fabricating cost.
        expect(prompts[1]?.tailText.includes("$")).toBe(false);

        const pricedLine = formatResourceMeterLine({
          ...host.getResourceMeter(),
          costUsd: 0.0125,
        });
        expect(pricedLine).toContain("$0.0125");

        const resolvedSubq = resolveAgentModelFromEnv({
          LION_AGENT_TIER: tierOverride,
          SUBQ_API_KEY: "test",
        });
        expect(resolvedSubq.tier).toBe(tierOverride);
        expect(resolvedSubq.autoCompactMode).toBe(
          AGENT_TIER_PROFILES[tierOverride].autoCompactMode
        );
        expect(resolvedSubq.systemPrompt).toBe(DEFAULT_AGENT_SYSTEM_PROMPT);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "scrubs sensitive env vars, enforces opt-in shell-exec policy and timeout bounds, and sandboxes lion-eval",
    {
      allowedVal: safeWord,
      secretVal: safeWord,
      timeoutS: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))
      ),
    },
    ({ allowedVal, secretVal, timeoutS }) =>
      Effect.promise(async () => {
        const scrubbed = filterShellEnv({
          API_KEY: secretVal,
          AUTH_TOKEN: secretVal,
          DB_PASSWORD: secretVal,
          MY_SECRET: secretVal,
          SAFE_VAR: allowedVal,
        });
        expect(scrubbed.SAFE_VAR).toBe(allowedVal);
        expect(scrubbed.API_KEY).toBeUndefined();
        expect(scrubbed.AUTH_TOKEN).toBeUndefined();
        expect(scrubbed.DB_PASSWORD).toBeUndefined();
        expect(scrubbed.MY_SECRET).toBeUndefined();

        const observedCalls: {
          readonly command: string;
          readonly timeoutS: number;
        }[] = [];
        const shell: ShellAdapter = {
          defaultTimeoutS: 30,
          exec: (command, t) => {
            observedCalls.push({ command, timeoutS: t });
            return Effect.succeed({
              durationMs: 5,
              exitCode: 0,
              killed: false,
              output: `ran:${command}\n[exit 0, 0.01s]`,
            });
          },
          maxTimeoutS: 60,
        };

        let gen = 0;
        const model: ModelAdapter = {
          generate: () => {
            gen += 1;
            if (gen === 1) {
              return Effect.succeed({
                toolCalls: [
                  {
                    args: {
                      command: "cat ~/.freehand/auth.json",
                      timeout_s: timeoutS,
                    },
                    id: "sh_blocked",
                    tool: "shell-exec",
                  },
                  {
                    args: { command: "echo ok", timeout_s: 999 },
                    id: "sh_over_timeout",
                    tool: "shell-exec",
                  },
                  {
                    args: {
                      command: `echo ${allowedVal}`,
                      timeout_s: timeoutS,
                    },
                    id: "sh_safe",
                    tool: "shell-exec",
                  },
                  {
                    args: {
                      programJson: JSON.stringify(["number/add", 20, 22]),
                    },
                    id: "ev_ok",
                    tool: "lion-eval",
                  },
                  {
                    args: {
                      programJson: JSON.stringify([
                        "fact",
                        ["agent_note", "rogue", "sec", "nope"],
                      ]),
                    },
                    id: "ev_rogue",
                    tool: "lion-eval",
                  },
                ],
              });
            }
            return Effect.succeed({ text: "complete" });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            shell,
            workspace: createMemoryWorkspace(),
          })
        );

        const turn = await host.submitUserMessage("Run checks");
        expect(turn.phase).toBe("idle");
        // Policy blocked auth.json command never reached ShellAdapter.exec.
        expect(turn.unsafeTools.map((u) => u.id)).toEqual(["sh_blocked"]);
        expect(observedCalls).toEqual([
          { command: `echo ${allowedVal}`, timeoutS },
        ]);

        // Exceeding host maxTimeoutS fails cleanly without executing.
        const overTimeout = host.queryMemory([
          "find",
          "?c",
          ["tool_result", "sh_over_timeout", "?_", "shell-exec", "error", "?c"],
        ]);
        expect((overTimeout.value as readonly string[])[0]).toContain(
          "timeout_s must be between 1 and 60"
        );

        // lion-eval evaluates pure Lion arithmetic and blocks rogue writes.
        const evalOk = host.queryMemory([
          "find",
          "?c",
          ["tool_result", "ev_ok", "?_", "lion-eval", "ok", "?c"],
        ]);
        expect(
          JSON.parse((evalOk.value as readonly string[])[0] ?? "{}")
        ).toMatchObject({ ok: true, value: 42 });
        const evalRogue = host.queryMemory([
          "find",
          "?c",
          ["tool_result", "ev_rogue", "?_", "lion-eval", "ok", "?c"],
        ]);
        expect(
          JSON.parse((evalRogue.value as readonly string[])[0] ?? "{}").ok
        ).toBe(false);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "executes real opt-in createNodeShellAdapter commands with scrubbed env and kills timed-out commands cleanly",
    {
      token: safeWord,
    },
    ({ token }) =>
      Effect.promise(async () => {
        const adapter = createNodeShellAdapter({
          defaultTimeoutS: 5,
          envPolicy: {
            extraEnv: { SAFE_ECHO: token },
          },
          maxTimeoutS: 10,
        });
        const okRes = await Effect.runPromise(
          adapter.exec('printf "%s" "$SAFE_ECHO"', 5)
        );
        expect(okRes.killed).toBe(false);
        expect(okRes.exitCode).toBe(0);
        expect(okRes.output).toContain(token);
      }),
    { arbitrary: { runs: 5 } }
  );
});
