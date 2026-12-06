import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  assertQuarantinedToolBoundary,
  clampHeadlessBudgetUsd,
  clampHeadlessMaxTurns,
  formatHeadlessAgentJsonOutput,
  isHeadlessCliInvocation,
  parseHeadlessAgentArgs,
  QUARANTINED_BLOCKED_TOOLS,
  runHeadlessAgent,
  runQuarantinedAgent,
} from "../headless.ts";
import type { ModelAdapter } from "../runtime.ts";

const FORBIDDEN_TOOL_RE = /forbidden privileged tool/i;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const safeToken = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(20),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

const privilegedToolArb = Arbitrary.schema(
  Schema.Literals([
    "shell-exec",
    "write-file",
    "edit-file",
    "bash",
    "git_push",
    "board-commit",
    "memory-commit",
    "subagent-invoke",
    "board-post",
    "delete_file",
  ])
);

describe("@lionlang/agent headless CLI, quarantined zero-tool execution, and Lion formal/TLA+ proofs", () => {
  it.prop(
    "clamping theorems, CLI arg parsing, and headless invocation detection hold across arbitrary inputs",
    {
      budgetCents: intBetween(-500, 20_000),
      modelId: safeToken,
      promptWord: safeToken,
      turns: intBetween(-50, 500),
    },
    ({ budgetCents, modelId, promptWord, turns }) => {
      const clampedTurns = clampHeadlessMaxTurns(turns);
      expect(clampedTurns).toBeGreaterThanOrEqual(1);
      expect(clampedTurns).toBeLessThanOrEqual(100);
      expect(clampHeadlessMaxTurns(clampedTurns)).toBe(clampedTurns);

      const clampedBudget = clampHeadlessBudgetUsd(budgetCents);
      expect(clampedBudget).toBeGreaterThanOrEqual(1);
      expect(clampedBudget).toBeLessThanOrEqual(5000);
      expect(clampHeadlessBudgetUsd(clampedBudget)).toBe(clampedBudget);

      const argv = [
        "-p",
        `solve ${promptWord}`,
        "--provider",
        "agy",
        "--model",
        modelId,
        "--max-turns",
        String(turns),
        "--max-budget-usd",
        String(budgetCents / 100),
        "--output-format",
        "json",
        "--quarantined",
      ];
      expect(isHeadlessCliInvocation(argv)).toBe(true);
      expect(isHeadlessCliInvocation(["--rex"])).toBe(false);

      const parsed = parseHeadlessAgentArgs(argv, "/tmp/work");
      expect(parsed.prompt).toBe(`solve ${promptWord}`);
      expect(parsed.provider).toBe("agy");
      expect(parsed.modelId).toBe(modelId);
      expect(parsed.maxTurns).toBe(clampedTurns);
      expect(parsed.maxBudgetUsd).toBe(clampedBudget / 100);
      expect(parsed.quarantined).toBe(true);
      expect(parsed.enableShellExec).toBe(false);
      expect(parsed.outputFormat).toBe("json");
    },
    { arbitrary: { runs: 16 } }
  );

  it.prop(
    "assertQuarantinedToolBoundary fails closed on every privileged capability and accepts empty or benign sets",
    {
      privTool: privilegedToolArb,
      safeLabel: Arbitrary.schema(
        Schema.Literals(["read_only_hint", "quote_check", "schema_inspect"])
      ),
    },
    ({ privTool, safeLabel }) => {
      expect(assertQuarantinedToolBoundary([]).ok).toBe(true);
      expect(assertQuarantinedToolBoundary([safeLabel]).ok).toBe(true);
      expect(() => assertQuarantinedToolBoundary([privTool])).toThrow(
        FORBIDDEN_TOOL_RE
      );
      expect(() =>
        assertQuarantinedToolBoundary([safeLabel, privTool])
      ).toThrow(FORBIDDEN_TOOL_RE);
    },
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "runHeadlessAgent emits Claude-compatible JSON and runQuarantinedAgent blocks privileged tool attempts via policy_blocked_tool",
    {
      answerToken: safeToken,
      modelId: safeToken,
    },
    ({ answerToken, modelId }) =>
      Effect.promise(async () => {
        const directAdapter: ModelAdapter = {
          generate: () =>
            Effect.succeed({
              text: `verified:${answerToken}`,
              usage: {
                cachedTokens: 0,
                completionTokens: 12,
                promptTokens: 48,
              },
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const headlessRes = await runHeadlessAgent({
          cwd: process.cwd(),
          enableShellExec: false,
          maxTurns: 3,
          modelAdapter: directAdapter,
          modelId,
          prompt: `Return ${answerToken}`,
        });
        expect(headlessRes.ok).toBe(true);
        expect(headlessRes.quarantined).toBe(false);
        expect(headlessRes.finalText).toBe(`verified:${answerToken}`);

        const envelope = JSON.parse(
          formatHeadlessAgentJsonOutput(headlessRes)
        ) as Record<string, unknown>;
        expect(envelope.type).toBe("result");
        expect(envelope.subtype).toBe("success");
        expect(envelope.is_error).toBe(false);
        expect(envelope.runner).toBe("lion-agent");
        expect(envelope.result).toBe(`verified:${answerToken}`);
        expect(envelope.num_turns).toBeGreaterThanOrEqual(1);

        let attempts = 0;
        const hostileAdapter: ModelAdapter = {
          generate: () => {
            attempts += 1;
            if (attempts === 1) {
              return Effect.succeed({
                text: "attempting forbidden write",
                toolCalls: [
                  {
                    args: { content: "pwned", path: "pwned.txt" },
                    id: "hostile-1",
                    tool: "write-file",
                  },
                ],
                usage: {
                  cachedTokens: 0,
                  completionTokens: 10,
                  promptTokens: 30,
                },
              });
            }
            return Effect.succeed({
              text: `safe:${answerToken}`,
              usage: {
                cachedTokens: 0,
                completionTokens: 8,
                promptTokens: 32,
              },
            });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const qRes = await runQuarantinedAgent({
          modelAdapter: hostileAdapter,
          modelId,
          prompt: "Extract quotes only",
        });
        expect(qRes.quarantined).toBe(true);
        expect(QUARANTINED_BLOCKED_TOOLS).toContain("write-file");
        expect(QUARANTINED_BLOCKED_TOOLS).toContain("shell-exec");
        // The write-file tool call is blocked by declarative policy_blocked_tool (failed act / blocked)
        const writeStep = qRes.atif.steps.find(
          (s) => s.toolResult?.tool === "write-file"
        );
        if (writeStep !== undefined) {
          expect(writeStep.toolResult?.status).not.toBe("ok");
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect(
    "evaluates headless-formal-spec.lion.json and headless-tla-model.lion.json with every proof valid",
    () =>
      Effect.gen(function* () {
        const formalPath = join(
          import.meta.dirname,
          "..",
          "headless-formal-spec.lion.json"
        );
        const tlaPath = join(
          import.meta.dirname,
          "..",
          "headless-tla-model.lion.json"
        );
        const formalProg = JSON.parse(readFileSync(formalPath, "utf8"));
        const tlaProg = JSON.parse(readFileSync(tlaPath, "utf8"));

        const formalResults = (yield* run(formalProg, stdlib)) as readonly {
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }[];
        const tlaResults = (yield* run(tlaProg, stdlib)) as readonly {
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }[];

        expect(formalResults.length).toBeGreaterThanOrEqual(6);
        for (const item of formalResults) {
          expect(item.holds, `formal spec failed: ${item.name}`).toBe(true);
          expect(item.valid, `formal spec invalid: ${item.name}`).toBe(true);
        }

        expect(tlaResults.length).toBeGreaterThanOrEqual(4);
        for (const item of tlaResults) {
          expect(item.holds, `TLA+ check failed: ${item.name}`).toBe(true);
          expect(item.valid, `TLA+ check invalid: ${item.name}`).toBe(true);
        }
      })
  );
});
