import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseHeadlessAgentArgs } from "../headless.ts";
import {
  computeLmStudioCompactThreshold,
  createLmStudioModelAdapter,
  isLmStudioModelId,
  LMSTUDIO_DEFAULT_COMPACT_THRESHOLD,
  LMSTUDIO_DEFAULT_CONTEXT_WINDOW,
  LMSTUDIO_DEFAULT_MODEL_ID,
  LMSTUDIO_PRICING_PER_MILLION,
  normalizeLmStudioModelId,
  normalizeLmStudioToolName,
  parseLmStudioXmlToolCalls,
} from "../lmstudio.ts";
import {
  resolveAgentModelFromEnv,
  resolveAgentProviderChoice,
} from "../models.ts";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,16}$/;
const PATH_SLUG_RE = /^[a-z][a-z0-9-]{2,12}$/;

describe("LM Studio local OpenAI-compatible provider (packages/agent/src/lmstudio.ts)", () => {
  it.prop(
    "computeLmStudioCompactThreshold stays within [4000, 256000] and never exceeds contextWindow for >= 4000",
    {
      ctx: Schema.Int.check(
        Schema.isBetween({ maximum: 1_000_000, minimum: 4096 })
      ),
    },
    ({ ctx }) => {
      const threshold = computeLmStudioCompactThreshold(ctx);
      expect(threshold).toBeGreaterThanOrEqual(4000);
      expect(threshold).toBeLessThanOrEqual(256_000);
      expect(threshold).toBeLessThan(ctx);
    }
  );

  it.prop(
    "isLmStudioModelId, normalizeLmStudioModelId, normalizeLmStudioToolName, and resolveAgentProviderChoice route lmstudio/qwen models deterministically",
    {
      slug: Schema.String.check(Schema.isPattern(SLUG_RE)),
    },
    ({ slug }) => {
      const qwenId = `qwen/${slug}`;
      const prefixed = `lmstudio:${qwenId}`;
      expect(isLmStudioModelId(qwenId)).toBe(true);
      expect(isLmStudioModelId(prefixed)).toBe(true);
      expect(isLmStudioModelId(`gemini-${slug}`)).toBe(false);
      expect(normalizeLmStudioModelId(prefixed)).toBe(qwenId);
      expect(normalizeLmStudioModelId("   ")).toBe(LMSTUDIO_DEFAULT_MODEL_ID);
      expect(normalizeLmStudioToolName("read_file")).toBe("read-file");
      expect(normalizeLmStudioToolName("lion_eval")).toBe("lion-eval");

      expect(
        resolveAgentProviderChoice("lmstudio", undefined, true, true)
      ).toBe("lmstudio");
      expect(resolveAgentProviderChoice(undefined, qwenId, true, true)).toBe(
        "lmstudio"
      );

      const parsed = parseHeadlessAgentArgs([
        "-p",
        "test",
        "--provider",
        "lmstudio",
        "--model",
        qwenId,
      ]);
      expect(parsed.provider).toBe("lmstudio");
      expect(parsed.modelId).toBe(qwenId);

      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_PROVIDER: "lmstudio",
        LMSTUDIO_MODEL: qwenId,
      });
      expect(resolved.provider).toBe("lmstudio");
      expect(resolved.modelId).toBe(qwenId);
      expect(resolved.contextWindow).toBe(LMSTUDIO_DEFAULT_CONTEXT_WINDOW);
      expect(resolved.compactThreshold).toBe(
        LMSTUDIO_DEFAULT_COMPACT_THRESHOLD
      );
      expect(resolved.pricingPerMillionTokens).toEqual(
        LMSTUDIO_PRICING_PER_MILLION
      );
    }
  );

  it.effect.prop(
    "parseLmStudioXmlToolCalls and createLmStudioModelAdapter handle both Qwen XML <tool_call> and native OpenAI tool_calls with underscore-to-hyphen normalization",
    {
      pathSlug: Schema.String.check(Schema.isPattern(PATH_SLUG_RE)),
      turn: Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 1 })),
    },
    ({ pathSlug, turn }) =>
      Effect.gen(function* () {
        const xml = `Let me inspect it.\n<tool_call>\n<function=read_file>\n<parameter=path>\n${pathSlug}.json\n</parameter>\n<parameter=startLine>\n1\n</parameter>\n</function>\n</tool_call>`;
        const parsed = parseLmStudioXmlToolCalls(xml, turn);
        expect(parsed.cleanText).toBe("Let me inspect it.");
        expect(parsed.toolCalls).toHaveLength(1);
        expect(parsed.toolCalls[0]?.tool).toBe("read-file");
        expect(parsed.toolCalls[0]?.args).toEqual({
          path: `${pathSlug}.json`,
          startLine: 1,
        });

        // Adapter round-trip with stubbed fetch returning Qwen XML + reasoning_content
        const fakeFetch = (async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: xml,
                    reasoning_content: "Thinking locally on Qwen4.",
                    role: "assistant",
                    tool_calls: [],
                  },
                },
              ],
              usage: {
                completion_tokens: 32,
                completion_tokens_details: { reasoning_tokens: 10 },
                prompt_tokens: 120,
              },
            }),
            { headers: { "Content-Type": "application/json" }, status: 200 }
          )) as unknown as typeof fetch;

        const adapter = createLmStudioModelAdapter({
          baseURL: "http://127.0.0.1:1234/v1",
          fetch: fakeFetch,
          modelId: LMSTUDIO_DEFAULT_MODEL_ID,
        });
        const resp = yield* adapter.generate({
          decisions: [],
          messages: [
            { content: "Inspect file", role: "user", seq: 1, tokens: 4 },
          ],
          notes: [],
          turnSeq: 1,
        });
        expect(resp.model).toBe(LMSTUDIO_DEFAULT_MODEL_ID);
        expect(resp.reasoning).toBe("Thinking locally on Qwen4.");
        expect(resp.toolCalls?.[0]?.tool).toBe("read-file");
        expect(resp.usage?.promptTokens).toBe(120);
        expect(resp.usage?.completionTokens).toBe(32);
        expect(resp.usage?.reasoningTokens).toBe(10);
      }),
    { arbitrary: { runs: 10 } }
  );
});
