import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  AGENT_TOOL_SCHEMAS,
  computeBackoffMs,
  createSubqModelAdapter,
  FIREWORKS_DEFAULT_COMPACT_THRESHOLD,
  resolveAgentModelFromEnv,
  SUBQ_DEFAULT_COMPACT_THRESHOLD,
  SUBQ_DEFAULT_MODEL_ID,
  SUBQ_MIN_RECOMMENDED_MAX_TOKENS,
} from "../models.ts";
import { createAgentHost, createMemoryWorkspace } from "../runtime.ts";

const word = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(4),
    Schema.isMaxLength(24),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/)
  )
);

const b64Chunk = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(8),
    Schema.isMaxLength(32),
    Schema.isPattern(/^[A-Za-z0-9+/]+$/)
  )
);

interface WireRequestBody {
  readonly max_tokens?: number;
  readonly messages: readonly {
    readonly content?: string | null;
    readonly reasoning_content?: string;
    readonly role: string;
    readonly tool_call_id?: string;
    readonly tool_calls?: readonly {
      readonly function: { readonly arguments: string; readonly name: string };
      readonly id: string;
      readonly type: string;
    }[];
  }[];
  readonly model: string;
  readonly reasoning_effort?: string;
  readonly temperature?: number;
  readonly tools?: readonly {
    readonly function: {
      readonly name: string;
      readonly parameters: {
        readonly additionalProperties?: boolean;
        readonly properties?: Readonly<Record<string, unknown>>;
        readonly required?: readonly string[];
      };
    };
    readonly type: string;
  }[];
}

const makeJsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });

const makeChatCompletion = (options: {
  readonly cachedTokens?: number;
  readonly completionTokens?: number;
  readonly content: string | null;
  readonly finishReason?: string;
  readonly promptTokens?: number;
  readonly reasoning?: string;
  readonly reasoningTokens?: number;
  readonly toolCalls?: readonly {
    readonly args: Record<string, unknown>;
    readonly id: string;
    readonly name: string;
  }[];
}) => ({
  choices: [
    {
      finish_reason:
        options.finishReason ?? (options.toolCalls ? "tool_calls" : "stop"),
      index: 0,
      message: {
        content: options.content,
        ...(options.reasoning === undefined
          ? {}
          : { reasoning: options.reasoning }),
        role: "assistant",
        ...(options.toolCalls === undefined
          ? {}
          : {
              tool_calls: options.toolCalls.map((tc) => ({
                function: {
                  arguments: JSON.stringify(tc.args),
                  name: tc.name,
                },
                id: tc.id,
                type: "function",
              })),
            }),
      },
    },
  ],
  created: 1_784_314_379,
  id: "chatcmpl-test",
  model: SUBQ_DEFAULT_MODEL_ID,
  object: "chat.completion",
  usage: {
    completion_tokens: options.completionTokens ?? 20,
    completion_tokens_details: {
      reasoning_tokens: options.reasoningTokens ?? 8,
    },
    prompt_tokens: options.promptTokens ?? 100,
    prompt_tokens_details: {
      cached_tokens: options.cachedTokens ?? 0,
    },
    total_tokens:
      (options.promptTokens ?? 100) + (options.completionTokens ?? 20),
  },
});

describe("@lionlang/agent SubQ Savant Chat Completions integration", () => {
  it.effect.prop(
    "serializes paired assistant tool_calls, tool_call_id replies, synthetic policy denials, strict schemas, opaque rt1.* reasoning round-trips, and usage telemetry",
    {
      blockedPath: Arbitrary.schema(
        Schema.Literals(["../secret.txt", ".git/config", "/etc/passwd"])
      ),
      safeContent: word,
      tracePayload: b64Chunk,
    },
    ({ blockedPath, safeContent, tracePayload }) =>
      Effect.promise(async () => {
        const encryptedTrace = `rt1.0.${tracePayload}`;
        const captured: WireRequestBody[] = [];

        const mockFetch = ((_url: unknown, init?: RequestInit) => {
          const body = JSON.parse(
            String(init?.body ?? "{}")
          ) as WireRequestBody;
          captured.push(body);
          if (captured.length === 1) {
            return Promise.resolve(
              makeJsonResponse(
                makeChatCompletion({
                  cachedTokens: 0,
                  completionTokens: 25,
                  content: null,
                  promptTokens: 120,
                  reasoning: encryptedTrace,
                  reasoningTokens: 14,
                  toolCalls: [
                    {
                      args: { path: "notes/hello.txt" },
                      id: "call_safe_1",
                      name: "read-file",
                    },
                    {
                      args: { path: blockedPath },
                      id: "call_unsafe_2",
                      name: "read-file",
                    },
                  ],
                })
              )
            );
          }
          return Promise.resolve(
            makeJsonResponse(
              makeChatCompletion({
                cachedTokens: 110,
                completionTokens: 18,
                content: `final:${safeContent}`,
                promptTokens: 160,
                reasoning: `rt1.0.${tracePayload}AA`,
                reasoningTokens: 6,
              })
            )
          );
        }) as unknown as typeof fetch;

        const adapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: mockFetch,
        });
        const host = await Effect.runPromise(
          createAgentHost({
            compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
            model: adapter,
            workspace: createMemoryWorkspace({
              "notes/hello.txt": safeContent,
            }),
          })
        );

        const turn = await host.submitUserMessage("Read both files");
        expect(turn.phase).toBe("idle");
        expect(turn.assistantMessages.map((m) => m.content)).toEqual([
          `final:${safeContent}`,
        ]);
        // Ciphertext reasoning trace must never leak into visible UI messages.
        expect(
          turn.assistantMessages.some((m) => m.content.includes("rt1.0."))
        ).toBe(false);
        expect(turn.unsafeTools.map((u) => u.id)).toEqual(["call_unsafe_2"]);

        expect(captured.length).toBe(2);
        const req1 = captured[0];
        const req2 = captured[1];
        expect(req1?.model).toBe(SUBQ_DEFAULT_MODEL_ID);
        expect(req1?.temperature === undefined || req1?.temperature === 1).toBe(
          true
        );
        expect(req1?.reasoning_effort).toBe("high");

        // Every tool schema satisfies strict mode: additionalProperties=false & every property in required.
        expect(req1?.tools?.length).toBe(
          Object.keys(AGENT_TOOL_SCHEMAS).length
        );
        for (const t of req1?.tools ?? []) {
          const propKeys = Object.keys(t.function.parameters.properties ?? {});
          const reqKeys = new Set(t.function.parameters.required ?? []);
          expect(t.function.parameters.additionalProperties).toBe(false);
          for (const key of propKeys) {
            expect(reqKeys.has(key)).toBe(true);
          }
        }

        // Turn 2 sends paired assistant(tool_calls + reasoning_content) followed by both role="tool" replies.
        const assistantWithTools = req2?.messages.find(
          (m) => m.role === "assistant" && (m.tool_calls?.length ?? 0) === 2
        );
        expect(assistantWithTools).toBeDefined();
        expect(assistantWithTools?.reasoning_content).toBe(encryptedTrace);

        const toolMsgs = (req2?.messages ?? []).filter(
          (m) => m.role === "tool"
        );
        expect(toolMsgs.map((m) => m.tool_call_id)).toEqual([
          "call_safe_1",
          "call_unsafe_2",
        ]);
        expect(toolMsgs[0]?.content).toBe(safeContent);
        expect(toolMsgs[1]?.content).toContain("Blocked path policy");

        // Durable usage telemetry matches exact sum of both API calls.
        expect(host.getUsageSummary()).toEqual({
          cachedTokens: 110,
          calls: 2,
          completionTokens: 43,
          promptTokens: 280,
          reasoningTokens: 20,
        });
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "recovers automatically from finish_reason=length blank reasoning replies and clamps low maxOutputTokens to >= 16000",
    {
      lowCap: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 16, maximum: 8000 }))
      ),
      reply: word,
    },
    ({ lowCap, reply }) =>
      Effect.promise(async () => {
        const captured: WireRequestBody[] = [];
        const mockFetch = ((_url: unknown, init?: RequestInit) => {
          const body = JSON.parse(
            String(init?.body ?? "{}")
          ) as WireRequestBody;
          captured.push(body);
          if (captured.length === 1) {
            return Promise.resolve(
              makeJsonResponse(
                makeChatCompletion({
                  completionTokens: 32,
                  content: null,
                  finishReason: "length",
                  reasoning: "rt1.0.QUFBQUFBQUFB",
                  reasoningTokens: 32,
                })
              )
            );
          }
          return Promise.resolve(
            makeJsonResponse(
              makeChatCompletion({
                content: reply,
                finishReason: "stop",
              })
            )
          );
        }) as unknown as typeof fetch;

        const adapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: mockFetch,
          maxOutputTokens: lowCap,
        });
        const host = await Effect.runPromise(
          createAgentHost({
            model: adapter,
            workspace: createMemoryWorkspace(),
          })
        );

        const turn = await host.submitUserMessage("Explain thoroughly");
        expect(turn.phase).toBe("idle");
        expect(turn.assistantMessages.map((m) => m.content)).toEqual([reply]);
        expect(captured.length).toBe(2);
        // First request clamped maxOutputTokens to >= 16,000.
        expect(captured[0]?.max_tokens).toBe(SUBQ_MIN_RECOMMENDED_MAX_TOKENS);
        // Recovery request dropped to low reasoning effort with no max_tokens cap.
        expect(captured[1]?.reasoning_effort).toBe("low");
        expect(captured[1]?.max_tokens).toBeUndefined();

        // Direct blank reasoning-exhausted response on AgentHost fails loudly instead of silently committing act_done.
        const blankHost = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: () =>
                Effect.succeed({
                  finishReason: "length",
                  reasoning: "Exhausted budget",
                }),
              summarize: () => Effect.succeed("summary"),
            },
            workspace: createMemoryWorkspace(),
          })
        );
        const blankTurn = await blankHost.submitUserMessage("Blank check");
        expect(blankTurn.assistantMessages).toEqual([]);
        const failedRows = blankHost.queryMemory([
          "query",
          ["act_failed", "?id", "?error"],
        ]).value as readonly { readonly id: string }[];
        expect(failedRows.map((r) => r.id)).toEqual(["infer:1"]);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "retries transient 429/502/503/504/529 failures with bounded jittered backoff and fails fast on 400 unsupported_value",
    {
      failures: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
      ),
      reply: word,
      statusCode: Arbitrary.schema(Schema.Literals([429, 502, 503, 504, 529])),
    },
    ({ failures, reply, statusCode }) =>
      Effect.promise(async () => {
        let attempts = 0;
        const mockFetch = (() => {
          attempts += 1;
          if (attempts <= failures) {
            return Promise.resolve(
              makeJsonResponse(
                {
                  error: {
                    code:
                      statusCode === 429
                        ? "rate_limit_exceeded"
                        : "model_overloaded",
                    message: "Transient failure",
                    type: "rate_limit_error",
                  },
                },
                statusCode
              )
            );
          }
          return Promise.resolve(
            makeJsonResponse(makeChatCompletion({ content: reply }))
          );
        }) as unknown as typeof fetch;

        const adapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: mockFetch,
          maxRetries: 4,
        });
        const host = await Effect.runPromise(
          createAgentHost({
            model: adapter,
            workspace: createMemoryWorkspace(),
          })
        );
        const turn = await host.submitUserMessage("Retry test");
        expect(attempts).toBe(failures + 1);
        expect(turn.assistantMessages.map((m) => m.content)).toEqual([reply]);

        // Non-retryable 400 fails immediately on attempt 1.
        let badAttempts = 0;
        const badAdapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: (() => {
            badAttempts += 1;
            return Promise.resolve(
              makeJsonResponse(
                {
                  error: {
                    code: "unsupported_value",
                    message: "temperature must be 1",
                    type: "invalid_request_error",
                  },
                },
                400
              )
            );
          }) as unknown as typeof fetch,
          maxRetries: 4,
        });
        const badResult = await Effect.runPromiseExit(
          badAdapter.generate({
            decisions: [],
            messages: [{ content: "hi", role: "user", seq: 1, tokens: 1 }],
            notes: [],
            turnSeq: 1,
          })
        );
        expect(badResult._tag).toBe("Failure");
        expect(badAttempts).toBe(1);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "bounds in-flight requests across concurrent forked subagents via Effect Semaphore",
    {
      extraWorkers: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
      ),
      maxConcurrent: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
      ),
    },
    ({ extraWorkers, maxConcurrent }) =>
      Effect.promise(async () => {
        let inFlight = 0;
        let peakInFlight = 0;
        const mockFetch = (async () => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 10));
          inFlight -= 1;
          return makeJsonResponse(makeChatCompletion({ content: "ok" }));
        }) as unknown as typeof fetch;

        const adapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: mockFetch,
          maxConcurrentRequests: maxConcurrent,
        });
        const parent = await Effect.runPromise(
          createAgentHost({
            model: adapter,
            workspace: createMemoryWorkspace(),
          })
        );

        const totalWorkers = maxConcurrent + extraWorkers;
        const forks = await Promise.all(
          Array.from({ length: totalWorkers }, (_, idx) =>
            parent.forkSubagent(`worker-${idx}`)
          )
        );
        const results = await Promise.all(
          forks.map((f, idx) => f.host.submitUserMessage(`task-${idx}`))
        );

        expect(peakInFlight).toBeLessThanOrEqual(maxConcurrent);
        expect(
          results.every((r) => r.assistantMessages[0]?.content === "ok")
        ).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "keeps byte-0 system prompt prefix immutable across mid-epoch note additions while routing compaction summarize at reasoning_effort=low",
    {
      notes: Arbitrary.array(word, { maxLength: 3, minLength: 2 }),
    },
    ({ notes }) =>
      Effect.promise(async () => {
        const captured: WireRequestBody[] = [];
        const mockFetch = ((_url: unknown, init?: RequestInit) => {
          const body = JSON.parse(
            String(init?.body ?? "{}")
          ) as WireRequestBody;
          captured.push(body);
          return Promise.resolve(
            makeJsonResponse(makeChatCompletion({ content: "ack" }))
          );
        }) as unknown as typeof fetch;

        const adapter = createSubqModelAdapter({
          apiKey: "test-key",
          baseRetryDelayMs: 0,
          fetch: mockFetch,
          reasoningEffort: "high",
          systemPrompt: "You are Lion Agent.",
        });
        const host = await Effect.runPromise(
          createAgentHost({
            compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
            model: adapter,
            workspace: createMemoryWorkspace(),
          })
        );

        // Seed initial L0 note before turn 1 so epoch freezes a non-empty prefix.
        host.commitMemory([
          "fact",
          ["agent_note", "n0", "base", "initial-note"],
        ]);
        await host.submitUserMessage("Turn 0");

        for (const [idx, note] of notes.entries()) {
          host.commitMemory([
            "fact",
            ["agent_note", `n${idx + 1}`, "delta", note],
          ]);
          await host.submitUserMessage(`Turn ${idx + 1}`);
        }

        const firstPrefixes = captured.map((req) => req.messages[0]?.content);
        expect(new Set(firstPrefixes).size).toBe(1);
        // Every turn in the session keeps reasoning_effort fixed at high (no cache busting).
        expect(captured.every((req) => req.reasoning_effort === "high")).toBe(
          true
        );
        // Mid-epoch delta notes still reach the model near the tail.
        const lastReqText = JSON.stringify(captured.at(-1)?.messages ?? []);
        for (const note of notes) {
          expect(lastReqText).toContain(note);
        }

        // Compaction summarize runs independently with reasoning_effort="low".
        await Effect.runPromise(
          adapter.summarize([
            { content: "hello", role: "user", seq: 1, tokens: 2 },
          ])
        );
        expect(captured.at(-1)?.reasoning_effort).toBe("low");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "computes bounded jittered backoff and resolves provider profile deterministically from env",
    {
      attempt: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))
      ),
      baseDelay: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 1000 }))
      ),
      hasFireworks: Schema.Boolean,
      hasSubqKey: Schema.Boolean,
      jitter: Arbitrary.schema(
        Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
      ),
      providerOverride: Schema.Literals([
        "auto",
        "fireworks",
        "subq",
        "subquadratic",
      ]),
    },
    ({
      attempt,
      baseDelay,
      hasFireworks,
      hasSubqKey,
      jitter,
      providerOverride,
    }) => {
      const maxDelay = baseDelay * 16;
      const delay = computeBackoffMs(attempt, baseDelay, maxDelay, jitter);
      const rawExp = Math.min(maxDelay, baseDelay * 2 ** attempt);
      expect(delay).toBeGreaterThanOrEqual(Math.round(rawExp * 0.5) - 1);
      expect(delay).toBeLessThanOrEqual(rawExp);

      const env: Record<string, string | undefined> = {
        ...(hasFireworks ? { FIREWORKS_API_KEY: "fw-test" } : {}),
        ...(providerOverride === "auto"
          ? {}
          : { LION_AGENT_PROVIDER: providerOverride }),
        ...(hasSubqKey ? { SUBQ_API_KEY: "sq-test" } : {}),
      };
      const resolved = resolveAgentModelFromEnv(env);
      const expectSubq =
        providerOverride === "subq" ||
        providerOverride === "subquadratic" ||
        (providerOverride !== "fireworks" && hasSubqKey);
      const expectFireworks =
        providerOverride === "fireworks" || (!expectSubq && hasFireworks);
      let expectedProvider: "agy" | "fireworks" | "subq" = "agy";
      if (expectSubq) {
        expectedProvider = "subq";
      } else if (expectFireworks) {
        expectedProvider = "fireworks";
      }

      expect(resolved.provider).toBe(expectedProvider);
      expect(resolved.compactThreshold).toBe(
        expectFireworks
          ? FIREWORKS_DEFAULT_COMPACT_THRESHOLD
          : SUBQ_DEFAULT_COMPACT_THRESHOLD
      );
      if (expectSubq) {
        expect(resolved.modelId).toBe(SUBQ_DEFAULT_MODEL_ID);
      }
    }
  );
});
