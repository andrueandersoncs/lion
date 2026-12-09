import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  normalizeAgyTurnTimeoutMs,
  selectAgyFormatRepairMode,
} from "../agy-session-kernel.ts";
import {
  clampDogfoodMaxTurns,
  computeDogfoodMaxToolSteps,
  computeDogfoodReconcileMaxSteps,
  runLionAgentWorktreeTask,
  shouldWarnDogfoodToolStepBudget,
} from "../dogfood-runner.ts";
import { createAgyModelAdapter } from "../models.ts";
import {
  type AgentModelRequest,
  createMemoryWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const TOKEN_RE = /^[a-z0-9]{4,12}$/;

const smallTokenSchema = Schema.String.check(
  Schema.isMinLength(4),
  Schema.isMaxLength(12),
  Schema.isPattern(TOKEN_RE)
);
const rawMaxSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 400, minimum: -10 })
);
const rawTurnsSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 150, minimum: -5 })
);
const rawUsedSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 400, minimum: -5 })
);

describe("Dogfood @lionlang/agent resilience regressions (format-repair context + parallel tool-step budget)", () => {
  it.prop(
    "selectAgyFormatRepairMode never drops context when one-shot or when no live/resumable child exists",
    {
      hasConvId: Schema.Boolean,
      isAlive: Schema.Boolean,
      persistent: Schema.Boolean,
    },
    ({ hasConvId, isAlive, persistent }) => {
      const mode = selectAgyFormatRepairMode(persistent, isAlive, hasConvId);
      if (!persistent) {
        expect(mode).toBe("full");
      } else if (isAlive) {
        expect(mode).toBe("continue");
      } else if (hasConvId) {
        expect(mode).toBe("resume");
      } else {
        expect(mode).toBe("full");
      }
    }
  );

  it.effect.prop(
    "createAgyModelAdapter preserves full task context on format-correction retry in one-shot mode",
    {
      taskTag: smallTokenSchema,
    },
    ({ taskTag }) =>
      Effect.gen(function* () {
        const tmp = mkdtempSync(join(tmpdir(), "lion-agy-repair-"));
        try {
          const logPath = join(tmp, "prompts.jsonl");
          const fakeAgy = join(tmp, "fake-agy.mjs");
          writeFileSync(
            fakeAgy,
            `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const pIdx = args.indexOf("-p");
const prompt = pIdx >= 0 ? (args[pIdx + 1] ?? "") : "";
const countFile = ${JSON.stringify(join(tmp, "count.txt"))};
const n = existsSync(countFile) ? Number(readFileSync(countFile, "utf8")) + 1 : 1;
writeFileSync(countFile, String(n), "utf8");
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ n, prompt }) + "\\n", "utf8");
if (n === 1) {
  process.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "not-json-plain-text", usage: { input_tokens: 10, output_tokens: 5 } } }) + "\\n");
} else {
  const hasTask = prompt.includes(${JSON.stringify(`TASK_MARKER_${taskTag}`)});
  const answer = hasTask ? "recovered-with-task" : "No task was provided in the conversation.";
  process.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: JSON.stringify({ answer }), usage: { input_tokens: 12, output_tokens: 6 } } }) + "\\n");
}
`,
            "utf8"
          );
          chmodSync(fakeAgy, 0o755);

          const adapter = createAgyModelAdapter({
            agyBin: fakeAgy,
            persistent: false,
            timeoutMs: 15_000,
          });
          const res = yield* adapter.generate({
            decisions: [],
            messages: [
              {
                content: `Solve TASK_MARKER_${taskTag} end-to-end.`,
                role: "user",
                seq: 1,
                tokens: 8,
              },
            ],
            notes: [],
            turnSeq: 1,
          });

          expect(res.text).toBe("recovered-with-task");
          const logged = readFileSync(logPath, "utf8")
            .trim()
            .split("\n")
            .map(
              (line) =>
                JSON.parse(line) as {
                  readonly n: number;
                  readonly prompt: string;
                }
            );
          expect(logged.length).toBe(2);
          expect(logged[1]?.prompt).toContain("FORMAT CORRECTION:");
          expect(logged[1]?.prompt).toContain(`TASK_MARKER_${taskTag}`);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "computeDogfoodMaxToolSteps and shouldWarnDogfoodToolStepBudget satisfy bounds and 75% warning threshold",
    {
      rawMax: rawMaxSchema,
      rawTurns: rawTurnsSchema,
      rawUsed: rawUsedSchema,
    },
    ({ rawMax, rawTurns, rawUsed }) => {
      const clamped = clampDogfoodMaxTurns(rawTurns);
      const reconcileSteps = computeDogfoodReconcileMaxSteps(rawTurns);
      const toolSteps = computeDogfoodMaxToolSteps(rawTurns);

      expect(toolSteps).toBeGreaterThanOrEqual(64);
      expect(toolSteps).toBeLessThanOrEqual(800);
      expect(toolSteps).toBeGreaterThanOrEqual(clamped * 8);
      expect(toolSteps).toBeGreaterThanOrEqual(reconcileSteps * 2);

      const shouldWarn = shouldWarnDogfoodToolStepBudget(rawUsed, rawMax);
      expect(shouldWarn).toBe(
        rawMax > 0 && rawUsed > 0 && rawUsed * 4 >= rawMax * 3
      );
    }
  );

  it.effect.prop(
    "runLionAgentWorktreeTask handles 6-tool parallel waves past 4x maxTurns and injects a proactive 75% budget tail warning",
    {
      tag: smallTokenSchema,
    },
    ({ tag }) =>
      Effect.gen(function* () {
        const workspace = createMemoryWorkspace({
          "a.txt": `alpha-${tag}`,
          "b.txt": `beta-${tag}`,
          "c.txt": `gamma-${tag}`,
        });
        const observedWarnings: string[] = [];
        let callIdx = 0;

        // With maxTurns = 8: reconcileMaxSteps = 32, maxToolSteps = 64.
        // 8 parallel waves of 6 tool calls = 48 tool calls (> old 32 cap, reaches exact 75% of 64).
        const adapter: ModelAdapter = {
          generate: (req: AgentModelRequest) =>
            Effect.sync(() => {
              callIdx += 1;
              for (const w of req.tailWarnings ?? []) {
                observedWarnings.push(w);
              }
              if (callIdx <= 8) {
                return {
                  text: `wave ${callIdx}`,
                  toolCalls: [
                    {
                      args: { path: "a.txt" },
                      id: `w${callIdx}-1`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "b.txt" },
                      id: `w${callIdx}-2`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "c.txt" },
                      id: `w${callIdx}-3`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "a.txt" },
                      id: `w${callIdx}-4`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "b.txt" },
                      id: `w${callIdx}-5`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "c.txt" },
                      id: `w${callIdx}-6`,
                      tool: "read-file",
                    },
                  ],
                  usage: { completionTokens: 10, promptTokens: 20 },
                };
              }
              return {
                text: `done-${tag}`,
                usage: { completionTokens: 10, promptTokens: 20 },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const res = yield* Effect.promise(() =>
          runLionAgentWorktreeTask({
            cwd: process.cwd(),
            enableShellExec: false,
            maxTurns: 8,
            modelAdapter: adapter,
            prompt: `Read files in parallel waves for ${tag}`,
            workspace,
          })
        );

        expect(res.ok).toBe(true);
        expect(res.finalText).toBe(`done-${tag}`);
        expect(res.toolCalls.length).toBe(48);
        expect(
          observedWarnings.some(
            (w) =>
              w.includes("[harness warning] Tool step budget: 48/64") &&
              w.includes("16 remaining")
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "normalizeAgyTurnTimeoutMs maps all non-positive values to 0 (unlimited), floors positive explicit timeouts at 10000ms, and is idempotent",
    {
      rawMs: Schema.Int.check(
        Schema.isBetween({ maximum: 600_000, minimum: -50_000 })
      ),
    },
    ({ rawMs }) => {
      const normalized = normalizeAgyTurnTimeoutMs(rawMs);
      if (rawMs <= 0) {
        expect(normalized).toBe(0);
      } else {
        expect(normalized).toBe(Math.max(10_000, rawMs));
      }
      expect(normalizeAgyTurnTimeoutMs(normalized)).toBe(normalized);
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "createAgyModelAdapter runs with no turn timeout when timeoutMs is omitted or 0 in both persistent and one-shot modes",
    {
      explicitZero: Schema.Boolean,
      persistent: Schema.Boolean,
      tag: smallTokenSchema,
    },
    ({ explicitZero, persistent, tag }) =>
      Effect.gen(function* () {
        const tmp = mkdtempSync(join(tmpdir(), "lion-agy-notimeout-"));
        try {
          const fakeAgy = join(tmp, "fake-agy.mjs");
          writeFileSync(
            fakeAgy,
            `#!/usr/bin/env node
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
const emit = () => {
  process.stdout.write(JSON.stringify({ event: "result", result: { conversation_id: "conv-${tag}", status: "SUCCESS", response: JSON.stringify({ answer: "unlimited-${tag}" }), structured_output: { answer: "unlimited-${tag}" }, usage: { input_tokens: 10, output_tokens: 5 } } }) + "\\n");
};
if (args.includes("--input-format")) {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", () => emit());
} else {
  emit();
}
`,
            "utf8"
          );
          chmodSync(fakeAgy, 0o755);

          const adapter = createAgyModelAdapter({
            agyBin: fakeAgy,
            persistent,
            ...(explicitZero ? { timeoutMs: 0 } : {}),
          });
          try {
            const res = yield* adapter.generate({
              decisions: [],
              messages: [
                {
                  content: `Run unlimited task ${tag}`,
                  role: "user",
                  seq: 1,
                  tokens: 8,
                },
              ],
              notes: [],
              turnSeq: 1,
            });
            expect(res.text).toBe(`unlimited-${tag}`);
          } finally {
            adapter.close?.();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
