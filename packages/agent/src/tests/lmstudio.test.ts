import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseHeadlessAgentArgs } from "../headless.ts";
import {
  computeLmStudioCompactThreshold,
  computeLmStudioOutputBudget,
  createLmStudioModelAdapter,
  fetchLmStudioLoadedContextWindow,
  isLmStudioModelId,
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
        computeLmStudioCompactThreshold(LMSTUDIO_DEFAULT_CONTEXT_WINDOW)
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

  it.prop(
    "the output budget plus the compaction threshold always fits the context window, and a 32K window gets 8192 output tokens for reasoning",
    {
      window: Schema.Int.check(
        Schema.isBetween({ maximum: 1_048_576, minimum: 8192 })
      ),
    },
    ({ window }) => {
      const out = computeLmStudioOutputBudget(window);
      expect(out).toBeGreaterThanOrEqual(2048);
      expect(out).toBeLessThanOrEqual(16_384);
      expect(computeLmStudioCompactThreshold(window) + out).toBeLessThanOrEqual(
        window
      );
      expect(computeLmStudioOutputBudget(32_768)).toBe(8192);
    }
  );

  it.effect.prop(
    "summarize falls back to the transcript when the model spends its whole budget reasoning and returns empty content, and sends the derived output budget",
    {
      content: Schema.Literals(["", "   ", "\n"]),
      note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
    },
    ({ content, note }) =>
      Effect.gen(function* () {
        let sentMax = -1;
        const fakeFetch = ((_url: string, init?: RequestInit) => {
          sentMax = (JSON.parse(String(init?.body)) as { max_tokens: number })
            .max_tokens;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                choices: [
                  {
                    finish_reason: "length",
                    message: { content, reasoning_content: "thinking" },
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }) as unknown as typeof fetch;
        const adapter = createLmStudioModelAdapter({
          contextWindow: 32_768,
          fetch: fakeFetch,
        });
        const summary = yield* adapter.summarize([
          { content: note, role: "user", seq: 1, tokens: 1 },
        ]);
        expect(summary.length).toBeGreaterThan(0);
        expect(summary).toContain(note.slice(0, 20));
        expect(sentMax).toBe(8192);
      })
  );

  it.effect.prop(
    "the worker reads the context length LM Studio actually loaded (any base URL form), and falls back to the default window when LM Studio is down or reports nothing usable",
    {
      loaded: Schema.Int.check(
        Schema.isBetween({ maximum: 1_048_576, minimum: 1 })
      ),
      suffix: Schema.Literals(["", "/", "/v1", "/v1/"]),
      broken: Schema.Literals(["ok", "http-500", "throws", "zero"]),
    },
    ({ loaded, suffix, broken }) =>
      Effect.promise(async () => {
        let asked = "";
        const fakeFetch = ((url: string) => {
          asked = url;
          if (broken === "throws") {
            return Promise.reject(new Error("ECONNREFUSED"));
          }
          if (broken === "http-500") {
            return Promise.resolve(new Response("{}", { status: 500 }));
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                loaded_context_length: broken === "zero" ? 0 : loaded,
              }),
              { status: 200 }
            )
          );
        }) as unknown as typeof fetch;
        const n = await fetchLmStudioLoadedContextWindow({
          baseURL: `http://127.0.0.1:1234${suffix}`,
          fetch: fakeFetch,
          modelId: LMSTUDIO_DEFAULT_MODEL_ID,
        });
        expect(asked).toBe(
          `http://127.0.0.1:1234/api/v0/models/${LMSTUDIO_DEFAULT_MODEL_ID}`
        );
        expect(n).toBe(
          broken === "ok" ? loaded : LMSTUDIO_DEFAULT_CONTEXT_WINDOW
        );
      })
  );
});
