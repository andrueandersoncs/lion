import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  clampDogfoodBudgetCents,
  clampDogfoodMaxTurns,
  computeDogfoodReconcileMaxSteps,
  runLionAgentWorktreeTask,
} from "../dogfood-runner.ts";
import {
  buildFallbackCompactionSummary,
  formatCliModelPromptBody,
} from "../models.ts";
import {
  type AgentModelRequest,
  createMemoryWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const TOKEN_RE = /^[a-z0-9_-]{4,24}$/;
const TASK_ID_RE = /^[a-z0-9_-]{6,32}$/;
const TAG_RE = /^[a-z0-9]{6,14}$/;

const tokenSchema = Schema.String.check(
  Schema.isMinLength(4),
  Schema.isMaxLength(24),
  Schema.isPattern(TOKEN_RE)
);
const taskIdSchema = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(32),
  Schema.isPattern(TASK_ID_RE)
);
const tagSchema = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(14),
  Schema.isPattern(TAG_RE)
);
const rawTurnsSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 500, minimum: -50 })
);
const rawCentsSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 20_000, minimum: -500 })
);
const seqToolTurnsSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 14, minimum: 10 })
);

describe("@lionlang/agent CLI context preservation and dogfood step bounds", () => {
  it.prop(
    "clampDogfoodMaxTurns, clampDogfoodBudgetCents, and computeDogfoodReconcileMaxSteps satisfy bounds and idempotence",
    [rawTurnsSchema, rawCentsSchema],
    ([rawTurns, rawCents]) => {
      const clampedTurns = clampDogfoodMaxTurns(rawTurns);
      expect(clampedTurns).toBeGreaterThanOrEqual(1);
      expect(clampedTurns).toBeLessThanOrEqual(100);
      expect(clampDogfoodMaxTurns(clampedTurns)).toBe(clampedTurns);

      const clampedCents = clampDogfoodBudgetCents(rawCents);
      expect(clampedCents).toBeGreaterThanOrEqual(5);
      expect(clampedCents).toBeLessThanOrEqual(5000);
      expect(clampDogfoodBudgetCents(clampedCents)).toBe(clampedCents);

      const steps = computeDogfoodReconcileMaxSteps(rawTurns);
      expect(steps).toBeGreaterThanOrEqual(16);
      expect(steps).toBeLessThanOrEqual(400);
      expect(steps).toBeGreaterThanOrEqual(clampedTurns * 4);
    }
  );

  it.prop(
    "formatCliModelPromptBody preserves compactionSummary, toolCalls, tool identity, session memory, warnings, and resource meter even when messages is empty",
    [tokenSchema, tokenSchema, tokenSchema, tokenSchema],
    ([summaryToken, memoryToken, toolCallId, warningToken]) => {
      const compactedReq: AgentModelRequest = {
        compactionSummary: `ORIGINAL TASK: fix-${summaryToken}`,
        decisions: [
          {
            choice: `choice-${memoryToken}`,
            id: "d1",
            topic: "architecture",
          },
        ],
        l0Entries: [
          {
            content: `guardrail-${memoryToken}`,
            expiresAfterSeq: null,
            id: "l0-1",
            lastUsedSeq: 1,
            sourceSeqs: [1],
            topic: "guardrail",
            usageCount: 1,
          },
        ],
        messages: [],
        notes: [
          {
            content: `note-${memoryToken}`,
            id: "n1",
            topic: "context",
          },
        ],
        resourceMeter: {
          activeTokens: 1200,
          cacheHitPercent: 50,
          contextWindow: 1_000_000,
          costUsd: 0.12,
          elapsedSeconds: 30,
          totalCachedTokens: 600,
          totalCompletionTokens: 200,
          totalPromptTokens: 1200,
          totalReasoningTokens: 50,
          turn: 2,
        },
        tailWarnings: [`warn-${warningToken}`],
        turnSeq: 2,
      };
      const compactedBody = formatCliModelPromptBody(compactedReq);
      expect(compactedBody).toContain("COMPACTED CONVERSATION SUMMARY:");
      expect(compactedBody).toContain(`fix-${summaryToken}`);
      expect(compactedBody).toContain("SESSION MEMORY:");
      expect(compactedBody).toContain(`guardrail-${memoryToken}`);
      expect(compactedBody).toContain(`choice-${memoryToken}`);
      expect(compactedBody).toContain("HARNESS WARNINGS:");
      expect(compactedBody).toContain(`warn-${warningToken}`);
      expect(compactedBody).toContain("[harness] turn 2");

      const richTurnReq: AgentModelRequest = {
        decisions: [],
        messages: [
          {
            content: `Task ${summaryToken}`,
            role: "user",
            seq: 1,
            tokens: 10,
          },
          {
            content: "reading target file",
            role: "assistant",
            seq: 2,
            tokens: 12,
            toolCalls: [
              {
                args: { path: "specs/foo.lion.json" },
                id: toolCallId,
                tool: "read-file",
              },
            ],
          },
          {
            content: `contents-${memoryToken}`,
            role: "tool",
            seq: 3,
            tokens: 20,
            toolCallId,
            toolName: "read-file",
          },
        ],
        notes: [],
        turnSeq: 3,
      };
      const richBody = formatCliModelPromptBody(richTurnReq);
      expect(richBody).toContain("Tool calls requested:");
      expect(richBody).toContain("specs/foo.lion.json");
      expect(richBody).toContain(`[tool:read-file call=${toolCallId}]`);
      expect(richBody).toContain(`contents-${memoryToken}`);
    }
  );

  it.prop(
    "buildFallbackCompactionSummary retains the original user task and recent excerpts",
    [taskIdSchema, taskIdSchema],
    ([taskId, toolFinding]) => {
      const summary = buildFallbackCompactionSummary([
        { content: `Implement ${taskId} end to end`, role: "user" },
        { content: "inspecting workspace", role: "assistant" },
        { content: `observed ${toolFinding} in spec`, role: "tool" },
      ]);
      expect(summary).toContain("ORIGINAL TASK:");
      expect(summary).toContain(taskId);
      expect(summary).toContain(toolFinding);
      expect(summary).not.toBe("Compacted 3 prior messages.");
    }
  );

  it.effect.prop(
    "runLionAgentWorktreeTask avoids premature 4k compaction after heavy Turn 1 tool output and sustains >16 reconciliation steps",
    [tagSchema, seqToolTurnsSchema],
    ([tag, sequentialToolTurns]) =>
      Effect.promise(async () => {
        const heavyContent = `HEADER_${tag}\n${"line-payload-1234567890-abcdef\n".repeat(650)}`;
        const ws = createMemoryWorkspace({
          "heavy.txt": heavyContent,
          "small.txt": `small-${tag}`,
        });
        const observedTurns: {
          readonly compactionSummary: string | undefined;
          readonly msgCount: number;
          readonly sawUserTask: boolean;
        }[] = [];

        let callNum = 0;
        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              callNum += 1;
              observedTurns.push({
                compactionSummary: req.compactionSummary,
                msgCount: req.messages.length,
                sawUserTask: req.messages.some(
                  (m) => m.role === "user" && m.content.includes(`TASK_${tag}`)
                ),
              });
              if (callNum === 1) {
                return {
                  text: "read heavy file first",
                  toolCalls: [
                    {
                      args: { path: "heavy.txt" },
                      id: "c-heavy",
                      tool: "read-file",
                    },
                  ],
                  usage: { completionTokens: 20, promptTokens: 200 },
                };
              }
              if (callNum <= sequentialToolTurns) {
                return {
                  text: `step ${callNum}`,
                  toolCalls: [
                    {
                      args: { path: "small.txt" },
                      id: `c-${callNum}`,
                      tool: "read-file",
                    },
                  ],
                  usage: { completionTokens: 15, promptTokens: 150 },
                };
              }
              return {
                text: `COMPLETED_${tag}_${callNum}`,
                usage: { completionTokens: 20, promptTokens: 180 },
              };
            }),
          summarize: (msgs) =>
            Effect.succeed(buildFallbackCompactionSummary(msgs)),
        };

        const res = await runLionAgentWorktreeTask({
          cwd: process.cwd(),
          enableShellExec: false,
          maxTurns: sequentialToolTurns + 5,
          modelAdapter: model,
          prompt: `TASK_${tag}: inspect heavy.txt and small.txt across ${sequentialToolTurns} tool turns`,
          workspace: ws,
        });

        expect(res.ok).toBe(true);
        expect(res.finalText).toBe(
          `COMPLETED_${tag}_${sequentialToolTurns + 1}`
        );
        expect(res.toolCalls.length).toBe(sequentialToolTurns);
        // Turn 2 must NOT have been wiped by legacy 4,000-token threshold compaction.
        expect(observedTurns[1]?.compactionSummary).toBeUndefined();
        expect(observedTurns[1]?.sawUserTask).toBe(true);
        expect(observedTurns[1]?.msgCount).toBeGreaterThanOrEqual(3);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "runLionAgentWorktreeTask allows parallel tool waves exceeding raw maxTurns tool count via computeDogfoodReconcileMaxSteps",
    [tagSchema],
    ([tag]) =>
      Effect.promise(async () => {
        const ws = createMemoryWorkspace({
          "a.txt": `alpha-${tag}`,
          "b.txt": `beta-${tag}`,
        });
        let turn = 0;
        const model: ModelAdapter = {
          generate: () =>
            Effect.sync(() => {
              turn += 1;
              if (turn <= 3) {
                return {
                  text: `parallel wave ${turn}`,
                  toolCalls: [
                    {
                      args: { path: "a.txt" },
                      id: `a-${turn}`,
                      tool: "read-file",
                    },
                    {
                      args: { path: "b.txt" },
                      id: `b-${turn}`,
                      tool: "read-file",
                    },
                  ],
                  usage: { completionTokens: 12, promptTokens: 80 },
                };
              }
              return {
                text: `PAR_DONE_${tag}`,
                usage: { completionTokens: 10, promptTokens: 90 },
              };
            }),
          summarize: (msgs) =>
            Effect.succeed(buildFallbackCompactionSummary(msgs)),
        };

        const res = await runLionAgentWorktreeTask({
          cwd: process.cwd(),
          enableShellExec: false,
          maxTurns: 4,
          modelAdapter: model,
          prompt: `Run 3 parallel 2-tool waves (6 tool calls > maxTurns=4) for ${tag}`,
          workspace: ws,
        });

        expect(res.ok).toBe(true);
        expect(res.finalText).toBe(`PAR_DONE_${tag}`);
        expect(res.toolCalls.length).toBe(6);
      }),
    { arbitrary: { runs: 3 } }
  );
});
