import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import agentUiProgram from "../agent.json";
import {
  assertSafeBoardCommitAst,
  createInMemoryBoard,
  verifyBoardFormalModels,
} from "../board.ts";
import {
  ALLOWED_BOARD_KINDS,
  canCommitBoardRelation,
  canPostWithProofPolicy,
  clampBoardLimit,
  detectBoardProofEngine,
  isAllowedBoardKind,
  isBoardProofVerified,
  normalizeBoardChannel,
} from "../board-kernel.ts";
import { createSqliteSharedBoard } from "../board-sqlite.ts";
import { runLionAgentWorktreeTask } from "../dogfood-runner.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const intArb = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const kindArb = Arbitrary.schema(
  Schema.Literals([
    "note",
    "question",
    "answer",
    "handoff",
    "claim",
    "decision",
    "blocker",
    "proof",
    "alert",
    "resolution",
  ])
);

const waitUntil = async (
  predicate: () => boolean,
  timeoutMs = 5000
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe("@lionlang/agent shared Lion messaging board properties", () => {
  it.prop(
    "board-kernel enforces limit bounds, kind allowlists, host-only board/proof non-forgeability, and fail-closed proof gating",
    {
      hasProof: Arbitrary.schema(Schema.Boolean),
      holds: Arbitrary.schema(Schema.Boolean),
      kind: kindArb,
      n: intArb(-500, 1000),
      rawChannel: slugArb,
      requireValidProof: Arbitrary.schema(Schema.Boolean),
      valid: Arbitrary.schema(Schema.Boolean),
    },
    ({ hasProof, holds, kind, n, rawChannel, requireValidProof, valid }) => {
      const clamped = clampBoardLimit(n);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(200);
      expect(clampBoardLimit(clamped)).toBe(clamped);

      expect(isAllowedBoardKind(kind)).toBe(true);
      expect(ALLOWED_BOARD_KINDS.includes(kind)).toBe(true);
      expect(isAllowedBoardKind(`bogus-${rawChannel}`)).toBe(false);

      expect(canCommitBoardRelation("board/proof", false)).toBe(false);
      expect(canCommitBoardRelation("board/proof", true)).toBe(true);
      expect(canCommitBoardRelation("board/message", false)).toBe(true);

      expect(isBoardProofVerified(holds, valid)).toBe(holds && valid);
      expect(
        canPostWithProofPolicy(requireValidProof, hasProof, holds, valid)
      ).toBe(!requireValidProof || (hasProof && holds && valid));

      expect(normalizeBoardChannel(`  ${rawChannel.toUpperCase()} `)).toBe(
        rawChannel
      );
      expect(normalizeBoardChannel("   ")).toBe("general");
      expect(detectBoardProofEngine("proof/smt")).toBe("proof/smt");
      expect(detectBoardProofEngine("proof/prove")).toBe("proof/prove");
      expect(detectBoardProofEngine("why")).toBe("datalog/why");
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "Datalog rules derive inbox mentions, recursive thread roots, open items, supersessions, contradictions, why provenance, and assuming counterfactuals",
    {
      agentA: slugArb,
      agentB: slugArb,
      boundVal: intArb(5, 80),
      topic: slugArb,
    },
    ({ agentA, agentB, boundVal, topic }) =>
      Effect.promise(async () => {
        const sender = `agent-${agentA}`;
        const receiver = `agent-${agentB === agentA ? `${agentB}x` : agentB}`;
        const board = await createInMemoryBoard();

        await board.setPresence({
          agentId: sender,
          channel: "coordination",
          role: "lion-agent",
          status: "active",
        });
        await board.setPresence({
          agentId: receiver,
          channel: "coordination",
          role: "worker",
          status: "active",
        });

        const rootRes = await board.post({
          author: sender,
          body: `Blocker on ${topic}: bound <= ${boundVal}`,
          channel: "blockers",
          claimTopic: topic,
          kind: "blocker",
          mentions: [receiver],
          proofProgramJson: JSON.stringify([
            "proof/smt",
            {
              formula: [
                "quote",
                [
                  "and",
                  ["number/greaterThanOrEqualTo", "x", 0],
                  ["number/lessThanOrEqualTo", "x", boundVal],
                  ["number/greaterThan", "x", boundVal + 1],
                ],
              ],
              sorts: ["quote", { x: "int" }],
            },
          ]),
          requireValidProof: true,
        });
        expect(rootRes.ok).toBe(true);
        expect(rootRes.proof?.holds).toBe(true);
        expect(rootRes.proof?.valid).toBe(true);
        const rootId = rootRes.messageId ?? "";
        const claim1 = rootRes.claimId ?? "";

        const replyRes = await board.post({
          author: receiver,
          body: `Competing claim on ${topic}`,
          channel: "blockers",
          claimTopic: topic,
          contradictsId: claim1,
          kind: "claim",
          replyTo: rootId,
        });
        expect(replyRes.ok).toBe(true);
        const replyId = replyRes.messageId ?? "";
        const claim2 = replyRes.claimId ?? "";

        const snapBefore = await board.snapshot({ agentId: receiver });
        expect(snapBefore.inbox.some((i) => i.msgId === rootId)).toBe(true);
        expect(snapBefore.openItems.some((o) => o.msgId === rootId)).toBe(true);
        expect(
          snapBefore.contradictions.some(
            (c) => c.idA === claim2 && c.idB === claim1 && c.unresolved
          )
        ).toBe(true);
        const replyRow = snapBefore.messages.find((m) => m.id === replyId);
        expect(replyRow?.threadRoot).toBe(rootId);

        // Counterfactual assuming checks ack without mutating DB
        const assumingRes = await board.eval([
          "assuming",
          [
            "fact",
            [
              "board/ack",
              ["quote", rootId],
              ["quote", receiver],
              999,
              ["quote", "preview"],
            ],
          ],
          ["query", ["board/unread", ["quote", receiver], "?id"]],
        ]);
        expect(assumingRes.ok).toBe(true);
        expect(assumingRes.value).toEqual([]);

        // Why provenance explains verified claim derivation
        const whyRes = await board.eval([
          "why",
          [
            "board/verified_message",
            ["quote", rootId],
            ["quote", rootRes.proof?.id ?? ""],
            ["quote", "proof/smt"],
            ["quote", rootRes.proof?.summary ?? ""],
          ],
        ]);
        expect(whyRes.ok).toBe(true);
        expect(whyRes.value).toBeTruthy();

        // Superseding claim2 clears unresolved contradiction; ack + resolve clear inbox & openItems
        const supRes = await board.post({
          ackMessageId: rootId,
          author: sender,
          body: `Resolved ${topic} and superseded ${claim2}`,
          channel: "blockers",
          claimTopic: topic,
          kind: "decision",
          resolveMessageId: rootId,
          supersedesId: claim2,
        });
        expect(supRes.ok).toBe(true);
        await board.ack({ agentId: receiver, msgId: rootId, note: "done" });

        const snapAfter = await board.snapshot({ agentId: receiver });
        expect(snapAfter.inbox.some((i) => i.msgId === rootId)).toBe(false);
        expect(snapAfter.openItems.some((o) => o.msgId === rootId)).toBe(false);
        expect(snapAfter.contradictions.every((c) => !c.unresolved)).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "blocks forged board/proof commits, fails closed on SAT/invalid requireValidProof, and rejects authorship rewrites",
    {
      author: slugArb,
      val: intArb(1, 50),
    },
    ({ author, val }) =>
      Effect.promise(async () => {
        const board = await createInMemoryBoard();
        const forgedProg = [
          "fact",
          [
            "board/proof",
            ["quote", "forged-1"],
            ["quote", "m-1"],
            ["quote", "proof/prove"],
            true,
            true,
            ["quote", "fake"],
            ["quote", "{}"],
            1,
          ],
        ];
        expect(() => assertSafeBoardCommitAst(forgedProg)).toThrow();
        const forgeCommit = await board.commit(forgedProg);
        expect(forgeCommit.ok).toBe(false);

        // SAT SMT formula fails requireValidProof fail-closed
        const satReject = await board.post({
          author,
          body: "Should reject SAT formula",
          channel: "proofs",
          kind: "proof",
          proofProgramJson: JSON.stringify([
            "proof/smt",
            {
              formula: [
                "quote",
                [
                  "and",
                  ["number/greaterThan", "x", val],
                  ["number/lessThan", "x", val + 10],
                ],
              ],
              sorts: ["quote", { x: "int" }],
            },
          ]),
          requireValidProof: true,
        });
        expect(satReject.ok).toBe(false);

        const posted = await board.post({
          author,
          body: `Immutable message ${val}`,
          channel: "general",
          id: `msg-imm-${val}`,
          kind: "note",
        });
        expect(posted.ok).toBe(true);

        // Authorship mutation violates was-fenced invariant
        const spoof = await board.commit([
          "fact",
          [
            "board/message",
            ["quote", `msg-imm-${val}`],
            ["quote", "general"],
            ["quote", `evil-${author}`],
            ["quote", "note"],
            ["quote", "tampered"],
            ["quote", ""],
            ["quote", ""],
            ["quote", ""],
            1,
          ],
        ]);
        expect(spoof.ok).toBe(false);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "shares live SQLite WAL board across independent AgentHosts, parallel subagents, dogfood-runner, and agent.json /board TUI commands",
    {
      slug: slugArb,
      val: intArb(2, 40),
    },
    ({ slug, val }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-agent-board-${slug}-`));
        try {
          const storePath = join(dir, "shared.sqlite");
          const boardA = createSqliteSharedBoard({ storePath });
          const boardB = createSqliteSharedBoard({ storePath });

          // Host A calls board-post via model tool call; Host B reads via board-eval
          let turnA = 0;
          const modelA: ModelAdapter = {
            generate: () =>
              Effect.sync(() => {
                turnA += 1;
                if (turnA === 1) {
                  return {
                    content: "",
                    toolCalls: [
                      {
                        args: {
                          body: `Verified note ${slug}-${val}`,
                          channel: "proofs",
                          kind: "proof",
                          mentions: ["host-b"],
                          proofProgramJson: JSON.stringify([
                            "proof/prove",
                            [
                              "not",
                              [
                                "exists",
                                ["?k"],
                                [
                                  "and",
                                  ["schema/fits?", "?k", "value/integer?"],
                                  ["number/greaterThan", "?k", val],
                                  ["number/lessThan", "?k", val],
                                ],
                              ],
                            ],
                          ]),
                          requireValidProof: true,
                        },
                        id: `call-bp-${slug}`,
                        tool: "board-post",
                      },
                    ],
                  };
                }
                return { content: "Posted verified proof to shared board." };
              }),
            summarize: () => Effect.succeed("summary"),
          };

          const hostA = await Effect.runPromise(
            createAgentHost({
              agentId: "host-a",
              board: boardA,
              model: modelA,
              workspace: createMemoryWorkspace(),
            })
          );
          const turnResA = await hostA.submitUserMessage("Post proof");
          expect(turnResA.status).toBe("idle");

          // Forked CoW subagent inherits the exact shared board with distinct child agentId
          const forked = await hostA.forkSubagent("helper");
          expect(forked.host.agentId).toBe("host-a/helper");
          const subSnap = await forked.host.getBoardSnapshot({
            agentId: "host-b",
          });
          expect(subSnap.stats.verifiedProofs).toBe(1);
          expect(subSnap.inbox.length).toBe(1);

          // Separate AgentHost B connected to the same SQLite WAL sees Host A's post immediately
          const hostB = await Effect.runPromise(
            createAgentHost({
              agentId: "host-b",
              board: boardB,
              model: {
                generate: () => Effect.succeed({ text: "ok" }),
                summarize: () => Effect.succeed("sum"),
              },
              workspace: createMemoryWorkspace(),
            })
          );
          const evalB = await hostB.evalBoard([
            "query",
            ["board/verified_message", "?mid", "?pid", "?eng", "?sum"],
          ]);
          expect(evalB.ok).toBe(true);
          expect(Array.isArray(evalB.value)).toBe(true);
          expect((evalB.value as readonly unknown[]).length).toBe(1);

          // Dogfood runner connects automatically via boardStorePath
          let dogTurns = 0;
          const dogRes = await runLionAgentWorktreeTask({
            agentId: `worker-${slug}`,
            boardStorePath: storePath,
            cwd: dir,
            enableShellExec: false,
            modelAdapter: {
              generate: () =>
                Effect.sync(() => {
                  dogTurns += 1;
                  if (dogTurns === 1) {
                    return {
                      content: "",
                      toolCalls: [
                        {
                          args: {
                            programJson: JSON.stringify([
                              "query",
                              [
                                "board/verified_message",
                                "?m",
                                "?p",
                                "?e",
                                "?s",
                              ],
                            ]),
                          },
                          id: `call-be-${slug}`,
                          tool: "board-eval",
                        },
                      ],
                    };
                  }
                  return { content: "Read verified board proof from worker." };
                }),
              summarize: () => Effect.succeed("sum"),
            },
            prompt: "Inspect shared board",
            workspace: createMemoryWorkspace(),
          });
          expect(dogRes.ok).toBe(true);
          expect(dogRes.toolCalls).toContain("board-eval");

          // Verify agent.json TUI /board, /board post, /board eval, /board inbox commands
          const boxes: { content: string; title: string }[] = [];
          let enterHandler: ((msg: string) => void) | undefined;
          const FakeOpenTUI = {
            Box: (_opts: unknown, ...children: unknown[]) => ({
              children,
              opts: _opts,
            }),
            InputRenderable: class {
              clear() {
                return undefined;
              }
              on(_ev: string, fn: (msg: string) => void) {
                enterHandler = fn;
              }
            },
            InputRenderableEvents: { ENTER: "enter" },
            ScrollBoxRenderable: class {
              add(item: {
                readonly children?: readonly { readonly content?: string }[];
                readonly opts?: { readonly title?: string };
              }) {
                const title = String(item?.opts?.title ?? "");
                const firstChild = item?.children?.[0];
                const content = String(firstChild?.content ?? "");
                boxes.push({ content, title });
              }
            },
            Text: (opts: { readonly content: string }) => opts,
          };
          Effect.runSync(
            run(agentUiProgram, {
              ...stdlib,
              LionHost: hostB,
              OpenTUI: FakeOpenTUI,
              renderer: {},
            })
          );
          expect(enterHandler).toBeDefined();
          enterHandler?.(`/board post general Hello from TUI ${slug}`);
          await waitUntil(() =>
            boxes.some((b) => b.title === "Shared Board · Posted")
          );
          enterHandler?.("/board inbox");
          await waitUntil(() =>
            boxes.some((b) => b.title === "Shared Board · Inbox")
          );
          enterHandler?.(
            '/board eval ["query", ["board/verified_message", "?m", "?p", "?e", "?s"]]'
          );
          await waitUntil(() =>
            boxes.some((b) => b.title === "Shared Board · Eval")
          );
          enterHandler?.("/board");
          await waitUntil(() =>
            boxes.some((b) => b.title === "Shared Board · Live Snapshot")
          );
          expect(boxes.some((b) => b.title === "Shared Board · Posted")).toBe(
            true
          );
          expect(boxes.some((b) => b.title === "Shared Board · Eval")).toBe(
            true
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "verifyBoardFormalModels certifies all 15 formal proof, bounds, SMT, and TLA+ checks directly in Lion",
    { seed: intArb(1, 3) },
    () => {
      const checks = verifyBoardFormalModels();
      expect(checks.length).toBeGreaterThanOrEqual(15);
      for (const check of checks) {
        expect(check.holds).toBe(true);
        expect(check.valid).toBe(true);
      }
    },
    { arbitrary: { runs: 2 } }
  );
});
