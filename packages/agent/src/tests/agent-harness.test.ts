import { describe, expect, it } from "@effect/vitest";
import { MemoryJournalStore } from "@lionlang/core/logic/journal";
import {
  checkTrajectory,
  quoteData,
  replayTrajectory,
} from "@lionlang/core/logic/reconcile";
import { Arbitrary, Effect, Schema } from "effect";
import {
  AGENT_HARNESS_PROGRAM,
  createAgentHost,
  createMemoryWorkspace,
  estimateTokens,
  type ModelAdapter,
} from "../runtime.ts";

const word = Arbitrary.schema(
  Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(32))
);

describe("@lionlang/agent declarative reactive harness", () => {
  it.effect.prop(
    "drives declarative compaction before inference when active tokens cross threshold, and survives cold reopen",
    {
      threshold: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 6, maximum: 18 }))
      ),
      turns: Arbitrary.array(word, { maxLength: 5, minLength: 2 }),
    },
    ({ threshold, turns }) =>
      Effect.promise(async () => {
        const store = new MemoryJournalStore();
        const actOrder: string[] = [];
        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              actOrder.push(`infer:${req.turnSeq}`);
              return { text: `ack:${req.turnSeq}` };
            }),
          summarize: (messages) =>
            Effect.sync(() => {
              actOrder.push(`compact:${messages.length}`);
              return `compacted(${messages.length})`;
            }),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            compactThreshold: threshold,
            model,
            store,
            workspace: createMemoryWorkspace(),
          })
        );

        let sawCompaction = false;
        let expectedTokens = 0;

        for (const [idx, text] of turns.entries()) {
          const msgTokens = estimateTokens(text);
          const nextSeq =
            (
              host.queryMemory(["find", "?s", ["latest_msg_seq", "?s"]])
                .value as readonly number[]
            )[0] ?? 0;

          // Counterfactual preview predicts whether compaction or inference fires first.
          const preview = await host.previewNextActs([
            "fact",
            ["message", nextSeq + 1, "user", quoteData(text), msgTokens],
          ]);
          const willCompact = expectedTokens + msgTokens >= threshold;
          expect(preview.added.length).toBe(1);
          expect(preview.added[0]?.kind).toBe(
            willCompact ? "compact" : "infer"
          );

          const turn = await host.submitUserMessage(text, {
            idempotencyKey: `user-turn:${idx}`,
          });
          expect(turn.phase).toBe("idle");
          expect(turn.status).toBe("idle");

          const kinds = turn.executedActs.map((a) => a.kind);
          const replyTokens = estimateTokens(`ack:${nextSeq + 1}`);
          if (willCompact) {
            // Compaction before inference: runs strictly before infer.
            expect(kinds[0]).toBe("compact");
            expect(kinds[1]).toBe("infer");
            sawCompaction = true;
            expectedTokens = replyTokens >= threshold ? 0 : replyTokens;
          } else {
            expect(kinds[0]).toBe("infer");
            const afterReply = expectedTokens + msgTokens + replyTokens;
            if (afterReply >= threshold) {
              expect(kinds).toEqual(["infer", "compact"]);
              sawCompaction = true;
              expectedTokens = 0;
            } else {
              expect(kinds).toEqual(["infer"]);
              expectedTokens = afterReply;
            }
          }

          // Retrying the same turn with the same idempotencyKey executes zero additional acts.
          const retry = await host.submitUserMessage(text, {
            idempotencyKey: `user-turn:${idx}`,
          });
          expect(retry.executedActs).toEqual([]);
          expect(retry.phase).toBe("idle");
        }

        // Cold reopen over the same durable store restores exact status & context.
        const reopened = await Effect.runPromise(
          createAgentHost({
            compactThreshold: threshold,
            model,
            store,
            workspace: createMemoryWorkspace(),
          })
        );
        expect(reopened.getStatus()).toEqual(host.getStatus());
        expect(reopened.getContext()).toEqual(host.getContext());
        if (sawCompaction) {
          expect(reopened.getContext().compactionSummary).toBeDefined();
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "executes safe workspace tool calls and blocks policy-violating paths without ever touching the workspace",
    {
      blockedPrefix: Arbitrary.schema(
        Schema.Literals(["../secret.txt", ".git/config", "/etc/passwd"])
      ),
      safeContent: word,
    },
    ({ blockedPrefix, safeContent }) =>
      Effect.promise(async () => {
        const workspace = createMemoryWorkspace({
          "notes/hello.txt": safeContent,
        });
        const readCalls: string[] = [];
        const trackedWorkspace = {
          ...workspace,
          readFile: (path: string) =>
            Effect.suspend(() => {
              readCalls.push(path);
              return workspace.readFile(path);
            }),
        };

        let callCount = 0;
        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              callCount += 1;
              if (callCount === 1) {
                return {
                  toolCalls: [
                    {
                      args: { path: "notes/hello.txt" },
                      id: "call-safe",
                      tool: "read-file",
                    },
                    {
                      args: { path: blockedPrefix },
                      id: "call-unsafe",
                      tool: "read-file",
                    },
                  ],
                };
              }
              const toolMsg = req.messages.find((m) => m.role === "tool");
              return { text: `read:${toolMsg?.content ?? ""}` };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            workspace: trackedWorkspace,
          })
        );

        const turn = await host.submitUserMessage("Read my notes");
        expect(turn.phase).toBe("idle");
        // Safe tool executed and fed into follow-up inference.
        expect(readCalls).toEqual(["notes/hello.txt"]);
        expect(turn.assistantMessages[0]?.content).toBe(`read:${safeContent}`);
        // Unsafe tool was never executed and is surfaced as policy-blocked.
        expect(turn.unsafeTools.map((u) => u.id)).toEqual(["call-unsafe"]);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "isolates CoW subagent forks and merges decisions atomically, and formally certifies the external ready<->busy refinement contract",
    { choice: word, topic: word },
    ({ choice, topic }) =>
      Effect.promise(async () => {
        const host = await Effect.runPromise(
          createAgentHost({
            workspace: createMemoryWorkspace(),
          })
        );

        // Formal proof/refines contract holds with a kernel-valid certificate.
        const contract = host.verifyContract();
        expect(contract).toEqual({ refines: true, valid: true });

        // Fork a CoW subagent, record a decision, verify parent isolation until merge.
        const { branch, host: child } = await host.forkSubagent("researcher");
        const committed = child.commitMemory([
          "fact",
          ["agent_decision", "d1", quoteData(topic), quoteData(choice)],
        ]);
        expect(committed.ok).toBe(true);

        const beforeMerge = host.queryMemory([
          "query",
          ["active_decision", "?id", "?topic", "?choice"],
        ]);
        expect(beforeMerge.value).toEqual([]);

        const merged = await host.mergeSubagent(branch);
        expect(merged.changed).toBe(true);

        const afterMerge = host.queryMemory([
          "query",
          ["active_decision", "?id", "?topic", "?choice"],
        ]);
        expect(afterMerge.value).toEqual([{ choice, id: "d1", topic }]);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "passes trajectory safety verification and deterministic replay over generated multi-turn inputs",
    {
      messages: Arbitrary.array(word, { maxLength: 4, minLength: 1 }),
    },
    ({ messages }) =>
      Effect.gen(function* () {
        let nextSeq = messages.length;
        const spec = {
          handlers: {
            compact: (payload: unknown) =>
              Effect.succeed({
                coveredUpTo: (payload as { readonly up_to: number }).up_to,
                summary: "sum",
                tokens: 2,
              }),
            infer: (payload: unknown) =>
              Effect.succeed({
                reply: `ok:${String((payload as { readonly turn_seq: number }).turn_seq)}`,
              }),
            tool: () => Effect.succeed("tool-ok"),
          },
          init: [
            "begin",
            ...AGENT_HARNESS_PROGRAM.slice(1),
            ["fact", ["config", "compact_threshold", 10]],
          ],
          protocol: {
            onResult: (outcome: {
              readonly id: string;
              readonly kind: string;
              readonly result?: unknown;
            }) => {
              if (outcome.kind === "compact") {
                const res = outcome.result as {
                  readonly coveredUpTo: number;
                  readonly summary: string;
                  readonly tokens: number;
                };
                nextSeq += 1;
                return [
                  "begin",
                  [
                    "fact",
                    [
                      "compaction",
                      nextSeq,
                      res.coveredUpTo,
                      quoteData(res.summary),
                      res.tokens,
                    ],
                  ],
                  ["fact", ["act_done", outcome.id, quoteData(res)]],
                ];
              }
              nextSeq += 1;
              return [
                "begin",
                ["fact", ["message", nextSeq, "assistant", "ok", 1]],
                ["fact", ["act_done", outcome.id, quoteData(outcome.result)]],
              ];
            },
          },
          rules: {
            singlePhase: ({
              journal,
            }: {
              readonly journal: {
                readonly read: (
                  e: unknown
                ) => Effect.Effect<
                  unknown,
                  import("@lionlang/core/types/evaluation").EvaluationError
                >;
              };
            }) =>
              Effect.map(
                journal.read(["find", "?p", ["agent_phase", "?p"]]),
                (phases) => (phases as readonly string[]).length === 1
              ),
          },
        };

        const inputs = messages.map((text, idx) => ({
          label: `user:${idx + 1}`,
          program: [
            "fact",
            ["message", idx + 1, "user", quoteData(text), estimateTokens(text)],
          ],
        }));

        const report = yield* checkTrajectory(spec, inputs);
        expect(report.status).toBe("passed");

        const replayed = yield* replayTrajectory(
          { init: spec.init, rules: spec.rules },
          report.events
        );
        expect(replayed.status).toBe("passed");
        expect(replayed.events.length).toBe(report.events.length);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "runs deterministic codelet_fact derivations and invariant-gated opt-in reflex acts strictly before infer without mutating decisions",
    {
      highPrio: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 50, maximum: 100 }))
      ),
      lowPrio: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 49 }))
      ),
      payloadWord: word,
    },
    ({ highPrio, lowPrio, payloadWord }) =>
      Effect.promise(async () => {
        const reflexCalls: string[] = [];
        let seenCodelets: readonly {
          readonly codelet: string;
          readonly priority: number;
          readonly topic: string;
        }[] = [];
        let seenNotes: readonly {
          readonly content: string;
          readonly topic: string;
        }[] = [];

        const host = await Effect.runPromise(
          createAgentHost({
            codelet: {
              runReflex: (req) =>
                Effect.sync(() => {
                  reflexCalls.push(req.reflex);
                  return { content: `reflex:${req.reflex}:${req.prompt}` };
                }),
            },
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  seenCodelets = (req.codelets ?? []).map((c) => ({
                    codelet: c.codelet,
                    priority: c.priority,
                    topic: c.topic,
                  }));
                  seenNotes = req.notes.map((n) => ({
                    content: n.content,
                    topic: n.topic,
                  }));
                  return { text: `done:${req.turnSeq}` };
                }),
              summarize: () => Effect.succeed("summary"),
            },
            workspace: createMemoryWorkspace(),
          })
        );

        // Register two deterministic pure-Lion codelet rules + one active reflex + one disabled reflex.
        const setup = host.commitMemory([
          "begin",
          [
            "rule",
            [
              "codelet_fact",
              "?seq",
              "low-codelet",
              lowPrio,
              "hint-low",
              "low-info",
            ],
            ["message", "?seq", "user", "?txt", "?_"],
            ["string/includes", "?txt", quoteData(payloadWord)],
          ],
          [
            "rule",
            [
              "codelet_fact",
              "?seq",
              "high-codelet",
              highPrio,
              "hint-high",
              "high-info",
            ],
            ["message", "?seq", "user", "?txt", "?_"],
            ["string/includes", "?txt", quoteData(payloadWord)],
          ],
          [
            "fact",
            [
              "codelet_reflex",
              "jev-urgent",
              "system-one",
              quoteData(payloadWord),
              90,
            ],
            [
              "codelet_reflex",
              "disabled-reflex",
              "system-one",
              quoteData(payloadWord),
              99,
            ],
            [
              "codelet_reflex_disabled",
              "disabled-reflex",
              "failed-held-out-credit",
            ],
            [
              "codelet_reflex",
              "blocked-kind-reflex",
              "../unsafe",
              quoteData(payloadWord),
              99,
            ],
          ],
        ]);
        expect(setup.ok).toBe(true);

        const turn = await host.submitUserMessage(
          `please check ${payloadWord}`
        );
        expect(turn.phase).toBe("idle");
        // Reflex act fired strictly before infer; disabled and policy-blocked reflexes never fired.
        expect(turn.executedActs.map((a) => a.kind)).toEqual([
          "codelet",
          "infer",
        ]);
        expect(reflexCalls).toEqual(["jev-urgent"]);

        // Deterministic priority ordering (-priority, codelet, topic) passed to inference.
        expect(seenCodelets).toEqual([
          { codelet: "high-codelet", priority: highPrio, topic: "hint-high" },
          { codelet: "low-codelet", priority: lowPrio, topic: "hint-low" },
        ]);

        // Reflex output recorded strictly as an advisory agent_note, never an agent_decision.
        expect(
          seenNotes.some(
            (n) =>
              n.topic === "codelet:jev-urgent" &&
              n.content.includes(payloadWord)
          )
        ).toBe(true);
        const decisions = host.queryMemory([
          "find",
          "?id",
          ["active_decision", "?id", "?_", "?_"],
        ]);
        expect(decisions.value).toEqual([]);
      }),
    { arbitrary: { runs: 20 } }
  );
});
