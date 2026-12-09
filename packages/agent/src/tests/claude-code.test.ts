import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  buildClaudeCodeCliArgs,
  buildClaudeCodePersistentArgs,
  CLAUDE_CODE_DEFAULT_MODEL_ID,
  formatClaudeCodeStreamInputLine,
  isClaudeModelId,
  normalizeClaudeCodeNdjson,
  normalizeClaudeCodeStreamEvent,
  resolveAgentProviderChoice,
  resolveClaudeCodeModel,
} from "../claude-code.ts";
import {
  CLAUDE_CODE_PRICING_PER_MILLION,
  createAgyModelAdapter,
  parseAgyStreamJsonOutput,
  resolveAgentModelFromEnv,
} from "../models.ts";

const ALIASES = ["opus", "sonnet", "haiku"] as const;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const tokenSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(24),
  Schema.isPattern(/^[a-zA-Z0-9 _.-]{1,24}$/)
);
const countSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 2_000_000, minimum: 0 })
);

const pairAfter = (
  args: readonly string[],
  flag: string
): string | undefined => {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
};

describe("@lionlang/agent Claude Code CLI backend", () => {
  it.prop(
    "resolveAgentProviderChoice: explicit provider wins, claude* model ids select Claude Code, then SUBQ > Fireworks keys, else agy",
    {
      explicit: Schema.Literals([
        "",
        "agy",
        "claude",
        "fireworks",
        "subq",
        "subquadratic",
        "bogus",
      ]),
      fw: Schema.Boolean,
      model: Schema.Literals([
        "",
        "gemini-4-neon-high",
        "claude-opus-high",
        "Claude-Sonnet",
        "claude-opus-5-5",
      ]),
      subq: Schema.Boolean,
    },
    ({ explicit, fw, model, subq }) => {
      const choice = resolveAgentProviderChoice(
        explicit,
        model.length > 0 ? model : undefined,
        subq,
        fw
      );
      if (explicit === "subquadratic") {
        expect(choice).toBe("subq");
      } else if (["agy", "claude", "fireworks", "subq"].includes(explicit)) {
        expect(choice).toBe(explicit);
      } else if (model.toLowerCase().startsWith("claude")) {
        expect(choice).toBe("claude");
      } else if (subq) {
        expect(choice).toBe("subq");
      } else if (fw) {
        expect(choice).toBe("fireworks");
      } else {
        expect(choice).toBe("agy");
      }
      // Counterfactual: removing the claude model id never yields claude without an explicit request.
      if (explicit !== "claude") {
        expect(
          resolveAgentProviderChoice(explicit, "gemini-4-neon-high", subq, fw)
        ).not.toBe("claude");
      }
    }
  );

  it.prop(
    "resolveAgentModelFromEnv routes LION_AGENT_AGY_MODEL=claude-* to the Claude Code provider with Claude pricing",
    { alias: Schema.Literals(ALIASES), effort: Schema.Literals(EFFORTS) },
    ({ alias, effort }) => {
      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_AGY_MODEL: `claude-${alias}-${effort}`,
      });
      expect(resolved.provider).toBe("claude");
      expect(resolved.modelId).toBe(`claude-${alias}-${effort}`);
      expect(resolved.pricingPerMillionTokens).toEqual(
        CLAUDE_CODE_PRICING_PER_MILLION
      );
      expect(
        resolveAgentModelFromEnv({ LION_AGENT_PROVIDER: "claude" }).modelId
      ).toBe(CLAUDE_CODE_DEFAULT_MODEL_ID);
      expect(
        resolveAgentModelFromEnv({ LION_AGENT_AGY_MODEL: "gemini-4-neon-high" })
          .provider
      ).toBe("agy");
    }
  );

  it.prop(
    "resolveClaudeCodeModel strips the claude- prefix and effort suffix; the suffix effort beats the explicit effort; full ids pass through",
    {
      alias: Schema.Literals(ALIASES),
      explicit: Schema.Literals(["", ...EFFORTS]),
      suffix: Schema.Literals(["", ...EFFORTS]),
    },
    ({ alias, explicit, suffix }) => {
      const id =
        suffix.length > 0 ? `claude-${alias}-${suffix}` : `claude-${alias}`;
      const sel = resolveClaudeCodeModel(id, explicit);
      expect(sel.cliModel).toBe(alias);
      const fallbackEffort = explicit.length > 0 ? explicit : undefined;
      expect(sel.effort).toBe(suffix.length > 0 ? suffix : fallbackEffort);
      expect(isClaudeModelId(id)).toBe(true);
      expect(resolveClaudeCodeModel("claude-opus-5-5", explicit).cliModel).toBe(
        "claude-opus-5-5"
      );
    }
  );

  it.prop(
    "Claude Code args are always tool-free and settings-free; prompt is the final -p argument; --json-schema/--resume appear iff non-empty",
    {
      alias: Schema.Literals(ALIASES),
      prompt: tokenSchema,
      resume: Schema.Literals(["", "  ", "sess-1"]),
      schema: Schema.Literals(["", '{"type":"object"}']),
    },
    ({ alias, prompt, resume, schema }) => {
      const oneShot = buildClaudeCodeCliArgs(
        `claude-${alias}-high`,
        undefined,
        prompt,
        schema
      );
      const persistent = buildClaudeCodePersistentArgs(
        `claude-${alias}-high`,
        undefined,
        resume,
        schema
      );
      for (const args of [oneShot, persistent]) {
        expect(pairAfter(args, "--tools")).toBe("");
        expect(pairAfter(args, "--setting-sources")).toBe("");
        expect(pairAfter(args, "--model")).toBe(alias);
        expect(pairAfter(args, "--effort")).toBe("high");
        expect(pairAfter(args, "--output-format")).toBe("stream-json");
        expect(args).toContain("--strict-mcp-config");
        expect(args.includes("--json-schema")).toBe(schema.length > 0);
      }
      expect(oneShot.slice(-2)).toEqual(["-p", prompt]);
      expect(oneShot).toContain("--no-session-persistence");
      expect(pairAfter(persistent, "--input-format")).toBe("stream-json");
      expect(persistent.at(-1)).toBe("-p");
      expect(persistent.includes("--resume")).toBe(resume.trim().length > 0);
      expect(JSON.parse(formatClaudeCodeStreamInputLine(prompt))).toEqual({
        message: { content: prompt, role: "user" },
        type: "user",
      });
    }
  );

  it.prop(
    "normalizeClaudeCodeStreamEvent maps result usage (input = raw + cache read + cache creation) and session ids into the canonical agy envelope; NDJSON and JSON-array forms agree",
    {
      cacheCreate: countSchema,
      cacheRead: countSchema,
      input: countSchema,
      isError: Schema.Boolean,
      output: countSchema,
      text: tokenSchema,
    },
    ({ cacheCreate, cacheRead, input, isError, output, text }) => {
      const events = [
        { session_id: "s-1", subtype: "init", type: "system" },
        {
          message: {
            content: [
              { text, type: "text" },
              {
                id: "t",
                input: {},
                name: "StructuredOutput",
                type: "tool_use",
              },
            ],
          },
          session_id: "s-1",
          type: "assistant",
        },
        {
          duration_ms: 1500,
          is_error: isError,
          result: text,
          session_id: "s-1",
          structured_output: { answer: text },
          subtype: isError ? "error_during_execution" : "success",
          type: "result",
          usage: {
            cache_creation_input_tokens: cacheCreate,
            cache_read_input_tokens: cacheRead,
            input_tokens: input,
            output_tokens: output,
          },
        },
      ];
      const norm = normalizeClaudeCodeStreamEvent(
        events[2] as Record<string, unknown>
      );
      expect(norm.event).toBe("result");
      expect(norm.conversation_id).toBe("s-1");
      const res = norm.result as Record<string, unknown>;
      expect(res.status).toBe(isError ? "ERROR" : "SUCCESS");
      expect(res.error !== undefined).toBe(isError);
      expect((res.usage as Record<string, number>).input_tokens).toBe(
        input + cacheRead + cacheCreate
      );
      expect(
        normalizeClaudeCodeStreamEvent(events[1] as Record<string, unknown>)
      ).toEqual({
        conversation_id: "s-1",
        event: "step_update",
        step_update: { text_delta: text },
      });

      const ndjson = events.map((e) => JSON.stringify(e)).join("\n");
      const fromLines = parseAgyStreamJsonOutput(
        normalizeClaudeCodeNdjson(ndjson)
      );
      const fromArray = parseAgyStreamJsonOutput(
        normalizeClaudeCodeNdjson(JSON.stringify(events))
      );
      expect(fromLines).toEqual(fromArray);
      expect(fromLines.conversationId).toBe("s-1");
      expect(JSON.parse(fromLines.result)).toEqual({ answer: text });
      expect(fromLines.usage).toEqual({
        cachedTokens: cacheRead,
        completionTokens: output,
        promptTokens: input + cacheRead + cacheCreate,
        reasoningTokens: 0,
      });
    }
  );

  it.effect.prop(
    "Claude-backed adapter drives a persistent stream-json session and reports per-turn (not cumulative-delta) usage",
    {
      firstOut: Schema.Int.check(
        Schema.isBetween({ maximum: 500, minimum: 1 })
      ),
      secondOut: Schema.Int.check(
        Schema.isBetween({ maximum: 500, minimum: 1 })
      ),
    },
    ({ firstOut, secondOut }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "lion-fake-claude-"));
        const bin = join(dir, "claude");
        // Fake Claude Code: one result per stdin line, per-turn usage taken from a counter file sequence.
        writeFileSync(
          bin,
          `#!/bin/sh\nn=0\nwhile IFS= read -r line; do\n  n=$((n+1))\n  if [ "$n" = "1" ]; then out=${firstOut}; else out=${secondOut}; fi\n  printf '%s\\n' '{"type":"system","subtype":"init","session_id":"fake-sess"}'\n  printf '{"type":"result","subtype":"success","is_error":false,"session_id":"fake-sess","result":"{\\\\"answer\\\\":\\\\"ok\\\\"}","structured_output":{"answer":"ok-%s"},"usage":{"input_tokens":10,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"output_tokens":%s}}\\n' "$n" "$out"\ndone\n`
        );
        chmodSync(bin, 0o755);
        const adapter = createAgyModelAdapter({
          agyBin: bin,
          backend: "claude",
          enableShellExec: false,
          modelId: "claude-sonnet-low",
        });
        const req = (n: number) => ({
          decisions: [],
          messages: Array.from({ length: n }, (_, i) => ({
            content: `turn ${i}`,
            role: "user" as const,
            seq: i + 1,
          })),
          notes: [],
        });
        const first = yield* adapter.generate(req(1) as never);
        const second = yield* adapter.generate(req(2) as never);
        adapter.close?.();
        expect(JSON.stringify(first)).toContain("ok-1");
        expect(JSON.stringify(second)).toContain("ok-2");
        expect(first.usage?.completionTokens).toBe(firstOut);
        expect(second.usage?.completionTokens).toBe(secondOut);
      })
  );
});
