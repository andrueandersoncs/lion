import { createFireworks } from "@ai-sdk/fireworks";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
// biome-ignore lint/performance/noNamespaceImport: Intentionally importing everything to passthrough to Lion
import * as OpenTUI from "@opentui/core";
import { generateText, type ModelMessage, tool } from "ai";
import { Effect } from "effect";
import { z } from "zod";
import agent from "./agent.json";
import {
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentToolCall,
  createAgentHost,
  createNodeWorkspace,
  type ModelAdapter,
} from "./runtime.ts";

const fireworks = createFireworks({
  apiKey: process.env.FIREWORKS_API_KEY,
});

const model = fireworks("accounts/fireworks/routers/kimi-k2p5-turbo");

const TOOL_SCHEMAS = {
  "edit-file": tool({
    description: "Edit a file by replacing exactly one matching string.",
    inputSchema: z.object({
      "new-string": z.string().describe("Replacement text."),
      "old-string": z.string().describe("Exact text to replace once."),
      path: z.string().describe("File path to edit."),
    }),
  }),
  "lion-check": tool({
    description:
      "Statically analyze, lint, and generate RFC 6902 auto-fix patches for a Lion JSON program without running it.",
    inputSchema: z.object({
      applyFixes: z.boolean().optional(),
      programJson: z.string().describe("Lion JSON program as a string."),
    }),
  }),
  "memory-commit": tool({
    description:
      "Commit structured Lion facts or rules to the agent's journaled LogicDatabase (agent_note, agent_decision, supersedes).",
    inputSchema: z.object({
      programJson: z.string().describe("Lion JSON mutation program."),
    }),
  }),
  "memory-preview": tool({
    description:
      "Preview counterfactual changes against the agent's journaled Lion memory using assuming without mutating state.",
    inputSchema: z.object({
      changesJson: z.string().describe("JSON array of Lion change forms."),
      goalJson: z.string().describe("Lion find/query goal expression."),
    }),
  }),
  "read-directory": tool({
    description: "List files in a directory.",
    inputSchema: z.object({
      path: z.string().describe("Directory path to read."),
    }),
  }),
  "read-file": tool({
    description: "Read a UTF-8 file from the workspace.",
    inputSchema: z.object({
      path: z.string().describe("File path to read."),
    }),
  }),
};

const toModelMessages = (request: AgentModelRequest): ModelMessage[] => {
  const out: ModelMessage[] = [];
  if (request.compactionSummary !== undefined) {
    out.push({
      content: `Compacted conversation summary:\n${request.compactionSummary}`,
      role: "system",
    });
  }
  if (request.decisions.length > 0 || request.notes.length > 0) {
    out.push({
      content: JSON.stringify({
        active_decisions: request.decisions,
        notes: request.notes,
      }),
      role: "system",
    });
  }
  for (const msg of request.messages) {
    out.push({
      content: msg.content,
      role: msg.role === "assistant" ? "assistant" : "user",
    });
  }
  return out;
};

const fireworksModelAdapter: ModelAdapter = {
  generate: (request) =>
    Effect.tryPromise({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: async (): Promise<AgentModelResponse> => {
        const res = await generateText({
          messages: toModelMessages(request),
          model,
          tools: TOOL_SCHEMAS,
        });
        const toolCalls: AgentToolCall[] = (res.toolCalls ?? []).map(
          (call) => ({
            args: (call.input ?? {}) as Record<string, unknown>,
            id: call.toolCallId,
            tool: call.toolName,
          })
        );
        return {
          ...(res.text ? { text: res.text } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
        };
      },
    }),
  summarize: (messages) =>
    Effect.tryPromise({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: async () => {
        const transcript = messages
          .map((m) => `[${m.role}] ${m.content}`)
          .join("\n");
        const res = await generateText({
          model,
          prompt: `Summarize the key facts, decisions, and open work from this agent conversation concisely:\n\n${transcript}`,
        });
        return res.text;
      },
    }),
};

const renderer = await OpenTUI.createCliRenderer({ exitOnCtrlC: true });
const LionHost = await Effect.runPromise(
  createAgentHost({
    model: fireworksModelAdapter,
    workspace: createNodeWorkspace(),
  })
);

const node = Effect.runSync(
  run(agent, {
    ...stdlib,
    LionHost,
    OpenTUI,
    renderer,
  })
);

renderer.root.add(node);
