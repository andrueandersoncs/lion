/**
 * Property-based tests for Wave 2 prose citation ingest & MCP delta invalidation:
 * - Lossless passage offset preservation & non-splitting chunk ownership with read-only overlap
 * - Conjunctive non-averaging DecisionFloors & repairable-axis gating
 * - Code-attached verbatim quote resolution, situateChunk, zero-text fetchText hash hydration,
 *   and atomic pending-to-current commit (zero partial commit on mid-ingest error)
 * - Multi-witness withdrawDocument, order-independent retractUndo chains, kernel why + proof/valid?,
 *   and MCP `lion_facts_since_written` delta + cooldown-bypassing refresh reporting
 */
import { describe, expect, it } from "@effect/vitest";
import { MemoryJournalStore, openJournal } from "@lionlang/core/logic/journal";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  attachCodeQuotes,
  chunkPassages,
  DEFAULT_DECISION_FLOORS,
  type DecisionScores,
  evaluateDecisionFloors,
  extractFacts,
  fetchText,
  retractUndo,
  segmentPassages,
  withdrawDocument,
} from "../ingest.ts";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const unitScore = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 0 }))
);

describe("Wave 2 prose citation ingest, multi-witness withdrawal, retract undo, and MCP facts_since_written", () => {
  it.prop(
    "segmentPassages preserves exact offsets and chunkPassages assigns every passage to ownedIndices of exactly one chunk with disjoint overlap",
    {
      chunkSize: intBetween(40, 220),
      overlapMode: Arbitrary.schema(Schema.Literals(["num", "pct"])),
      overlapVal: intBetween(0, 60),
      paragraphs: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 1 }))
        ),
        { maxLength: 8, minLength: 2 }
      ),
      sentencePassages: Arbitrary.schema(Schema.Boolean),
    },
    ({ chunkSize, overlapMode, overlapVal, paragraphs, sentencePassages }) => {
      const rawText = paragraphs
        .map(
          (n, idx) =>
            `Speaker${idx} [0${idx}:15]: Clause ${n} caps liability at $${n}000. Addendum ${n} confirms notice period.`
        )
        .join("\n\n");

      const passages = segmentPassages(rawText, 120, sentencePassages);
      expect(passages.length).toBeGreaterThanOrEqual(paragraphs.length);

      for (const [i, p] of passages.entries()) {
        expect(p.index).toBe(i + 1);
        expect(rawText.slice(p.startOffset, p.endOffset)).toBe(p.text);
      }

      const overlapArg = overlapMode === "pct" ? `${overlapVal}%` : overlapVal;
      const chunks = chunkPassages(passages, chunkSize, overlapArg);

      const seenOwned = new Set<number>();
      for (const ch of chunks) {
        const ownedSet = new Set(ch.ownedIndices);
        for (const ov of ch.overlapIndices) {
          expect(ownedSet.has(ov)).toBe(false);
        }
        for (const own of ch.ownedIndices) {
          expect(seenOwned.has(own)).toBe(false);
          seenOwned.add(own);
        }
      }
      expect(seenOwned.size).toBe(passages.length);

      // Overlap-only or out-of-range indices are strictly rejected by attachCodeQuotes.
      const hashMap = new Map(passages.map((p) => [p.index, `h_${p.index}`]));
      const chunkWithOverlap = chunks.find((c) => c.overlapIndices.length > 0);
      if (chunkWithOverlap !== undefined) {
        const overlapIdx = chunkWithOverlap.overlapIndices[0] ?? 1;
        expect(
          attachCodeQuotes(
            { claim: "overlap-only", passageIndices: [overlapIdx] },
            chunkWithOverlap,
            "doc-1",
            "file://doc-1.txt",
            hashMap,
            true
          )
        ).toBeUndefined();
      }
      const firstChunk = chunks[0];
      if (firstChunk !== undefined) {
        expect(
          attachCodeQuotes(
            { claim: "empty", passageIndices: [] },
            firstChunk,
            "doc-1",
            "file://doc-1.txt",
            hashMap,
            true
          )
        ).toBeUndefined();
        expect(
          attachCodeQuotes(
            { claim: "oob", passageIndices: [passages.length + 10] },
            firstChunk,
            "doc-1",
            "file://doc-1.txt",
            hashMap,
            true
          )
        ).toBeUndefined();
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "evaluateDecisionFloors is strictly conjunctive (non-averaging) and classifies repairable vs non-repairable failures",
    {
      atomic: unitScore,
      attribution: unitScore,
      distinct: unitScore,
      grounded: unitScore,
      repairGrounded: Arbitrary.schema(Schema.Boolean),
      selfContained: unitScore,
      useful: unitScore,
    },
    ({
      atomic,
      attribution,
      distinct,
      grounded,
      repairGrounded,
      selfContained,
      useful,
    }) => {
      const scores: DecisionScores = {
        atomic: atomic / 100,
        attribution: attribution / 100,
        distinct: distinct / 100,
        grounded: grounded / 100,
        selfContained: selfContained / 100,
        useful: useful / 100,
      };
      const floors = { ...DEFAULT_DECISION_FLOORS, repairGrounded };
      const res = evaluateDecisionFloors(scores, floors);

      const expectedPass =
        scores.grounded >= floors.grounded &&
        scores.attribution >= floors.attribution &&
        scores.selfContained >= floors.selfContained &&
        scores.atomic >= floors.atomic &&
        scores.useful >= floors.useful &&
        scores.distinct >= floors.distinct;

      expect(res.passed).toBe(expectedPass);
      expect(res.failedAxes.length === 0).toBe(expectedPass);

      if (
        res.failedAxes.includes("useful") ||
        res.failedAxes.includes("distinct")
      ) {
        expect(res.repairable).toBe(false);
      }
      if (!repairGrounded && res.failedAxes.includes("grounded")) {
        expect(res.repairable).toBe(false);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "extractFacts attaches verbatim quotes, runs situateChunk, repairs repairable candidates, enforces atomic commit, and hydrates zero-text quotes via fetchText",
    {
      capAmount: intBetween(10, 500),
      keepDocumentText: Arbitrary.schema(Schema.Boolean),
    },
    ({ capAmount, keepDocumentText }) =>
      Effect.gen(function* () {
        const text = [
          `Elena [02:10]: Orion agreed to cap liability at $${capAmount}M under the Vega supply agreement.`,
          "Samir [03:45]: Finance approved 30 analyst seats for the initial rollout.",
        ].join("\n\n");

        const journal = yield* openJournal(new MemoryJournalStore(), stdlib);
        let repairCalled = 0;

        const result = yield* extractFacts(
          {
            documentId: "doc-contract",
            sourceDatetime: "2026-10-14T10:00:00Z",
            text,
            uri: "s3://docs/contract.txt",
          },
          {
            chunkOverlap: 0,
            chunkSize: 100,
            evaluator: (cand) => {
              if (cand.claim.includes("It caps")) {
                return {
                  atomic: 0.9,
                  attribution: 0.9,
                  distinct: 0.9,
                  grounded: 0.95,
                  selfContained: 0.3,
                  useful: 0.9,
                };
              }
              if (cand.claim.includes("Trivial")) {
                return {
                  atomic: 1,
                  attribution: 1,
                  distinct: 1,
                  grounded: 1,
                  selfContained: 1,
                  useful: 0.2,
                };
              }
              return {
                atomic: 0.95,
                attribution: 0.95,
                distinct: 0.95,
                grounded: 0.95,
                selfContained: 0.95,
                useful: 0.95,
              };
            },
            extractor: (chunk, prompt) => {
              expect(prompt).toContain(
                "Cite passages by number. Do not copy quote text."
              );
              expect(prompt).toContain("Situation:");
              const firstIdx = chunk.ownedIndices[0] ?? 1;
              if (chunk.chunkIndex === 0) {
                return [
                  {
                    claim: `It caps liability at $${capAmount}M.`,
                    entity: "Orion",
                    passageIndices: [firstIdx],
                    slot: "liability_cap",
                    traits: ["LiabilityCap"],
                    value: capAmount,
                  },
                  {
                    claim: "Hallucinated citation",
                    passageIndices: [999],
                  },
                  {
                    claim: "Trivial filler remark",
                    passageIndices: [firstIdx],
                  },
                ];
              }
              return [
                {
                  claim:
                    "Finance approved 30 analyst seats for the initial rollout.",
                  entity: "Kestrel",
                  passageIndices: [firstIdx],
                  slot: "seats",
                  value: 30,
                },
              ];
            },
            journal,
            keepDocumentText,
            repairer: (cand) => {
              repairCalled += 1;
              return {
                ...cand,
                claim: `Orion agreed to cap liability at $${capAmount}M.`,
              };
            },
            situator: (_docText, ch) =>
              `Chunk ${ch.chunkIndex + 1} of the Vega supply agreement.`,
          }
        );

        expect(result.committed).toBe(true);
        expect(repairCalled).toBe(1);
        expect(result.facts.length).toBe(2);
        expect(result.rejected.length).toBe(2);
        expect(result.rejected.map((r) => r.reason).sort()).toEqual([
          "decision_floors",
          "invalid_passage_citation",
        ]);
        expect(result.chunks.every((c) => c.situation !== undefined)).toBe(
          true
        );
        expect(result.document.text).toBe(keepDocumentText ? text : null);

        const firstFact = result.facts[0];
        expect(firstFact).toBeDefined();
        if (firstFact !== undefined) {
          const q0 = firstFact.quotes[0];
          expect(q0).toBeDefined();
          if (q0 !== undefined) {
            expect(q0.speaker).toBe("Elena");
            expect(q0.saidAt).toBe("02:10");
            expect(q0.text).toBe(
              keepDocumentText ? text.slice(q0.startOffset, q0.endOffset) : null
            );
          }

          // Hash-verified hydration succeeds on exact source text and fails cleanly on tampered or missing text.
          const okHydrated = yield* fetchText(
            result.document,
            firstFact.quotes,
            () => text
          );
          expect(okHydrated.docHashValid).toBe(true);
          expect(okHydrated.quotes[0]?.hashMismatch).toBe(false);
          expect(okHydrated.quotes[0]?.text).toBe(
            text.slice(
              firstFact.quotes[0]?.startOffset ?? 0,
              firstFact.quotes[0]?.endOffset ?? 0
            )
          );

          const tamperedHydrated = yield* fetchText(
            result.document,
            firstFact.quotes,
            () => `${text} TAMPERED`
          );
          expect(tamperedHydrated.docHashValid).toBe(false);
          expect(tamperedHydrated.quotes[0]?.hashMismatch).toBe(true);
          expect(tamperedHydrated.quotes[0]?.text).toBeNull();
          expect(tamperedHydrated.quotes[0]?.startOffset).toBe(
            firstFact.quotes[0]?.startOffset
          );

          const missingHydrated = yield* fetchText(
            result.document,
            firstFact.quotes,
            () => null
          );
          expect(missingHydrated.docHashValid).toBe(false);
          expect(missingHydrated.quotes[0]?.text).toBeNull();
        }

        // Atomic ingest: an extractor error on chunk 2 commits ZERO facts from chunk 1.
        const atomicJournal = yield* openJournal(
          new MemoryJournalStore(),
          stdlib
        );
        const failExit = yield* Effect.exit(
          extractFacts(
            {
              documentId: "doc-atomic-fail",
              text,
              uri: "file://atomic-fail.txt",
            },
            {
              chunkOverlap: 0,
              chunkSize: 100,
              extractor: (ch) => {
                if (ch.chunkIndex > 0) {
                  return Effect.fail(new Error("mid-ingest boom"));
                }
                return [
                  {
                    claim: "Chunk 1 staged fact",
                    passageIndices: [ch.ownedIndices[0] ?? 1],
                  },
                ];
              },
              journal: atomicJournal,
            }
          )
        );
        expect(Exit.isFailure(failExit)).toBe(true);
        expect(atomicJournal.revision).toBe(0);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "multi-witness withdrawDocument preserves shared facts, retractUndo is order-independent across chains, and MCP lion_facts_since_written reports deltas & cooldown-bypassing invalidations",
    {
      v1: intBetween(1, 50),
      v2: intBetween(51, 100),
      v3: intBetween(101, 150),
    },
    ({ v1, v2, v3 }) =>
      Effect.gen(function* () {
        const seedChain = () =>
          Effect.gen(function* () {
            const j = yield* openJournal(new MemoryJournalStore(), stdlib);
            const r1 = yield* extractFacts(
              {
                documentId: "doc-a",
                text: `Call A: Orion budget is $${v1}M.`,
                uri: "file://doc-a.txt",
              },
              {
                extractor: (ch) => [
                  {
                    claim: `Orion budget is $${v1}M.`,
                    entity: "Orion",
                    passageIndices: [ch.ownedIndices[0] ?? 1],
                    slot: "budget",
                    value: v1,
                  },
                ],
                journal: j,
              }
            );
            const f1 = r1.facts[0]?.factId ?? "";

            // Second witness (doc-b) confirms the exact same f1.
            yield* extractFacts(
              {
                documentId: "doc-b",
                text: `Email B: Confirmed Orion budget is $${v1}M.`,
                uri: "file://doc-b.txt",
              },
              {
                extractor: (ch) => [
                  {
                    claim: `Orion budget is $${v1}M.`,
                    entity: "Orion",
                    passageIndices: [ch.ownedIndices[0] ?? 1],
                    slot: "budget",
                    value: v1,
                  },
                ],
                journal: j,
              }
            );

            // doc-c introduces f2 superseding f1.
            const r2 = yield* extractFacts(
              {
                documentId: "doc-c",
                text: `Amendment 1: Orion budget is $${v2}M.`,
                uri: "file://doc-c.txt",
              },
              {
                extractor: (ch) => [
                  {
                    claim: `Orion budget is $${v2}M.`,
                    entity: "Orion",
                    passageIndices: [ch.ownedIndices[0] ?? 1],
                    slot: "budget",
                    value: v2,
                  },
                ],
                journal: j,
              }
            );
            const f2 = r2.facts[0]?.factId ?? "";
            yield* j.commit([
              "fact",
              ["fact_supersedes", f2, f1, "supersedes"],
            ]);

            // doc-d introduces f3 superseding f2.
            const r3 = yield* extractFacts(
              {
                documentId: "doc-d",
                text: `Amendment 2: Orion budget is $${v3}M.`,
                uri: "file://doc-d.txt",
              },
              {
                extractor: (ch) => [
                  {
                    claim: `Orion budget is $${v3}M.`,
                    entity: "Orion",
                    passageIndices: [ch.ownedIndices[0] ?? 1],
                    slot: "budget",
                    value: v3,
                  },
                ],
                journal: j,
              }
            );
            const f3 = r3.facts[0]?.factId ?? "";
            yield* j.commit([
              "fact",
              ["fact_supersedes", f3, f2, "supersedes"],
            ]);
            return { f1, f2, f3, journal: j };
          });

        // 1. Multi-witness withdrawal: withdrawing doc-a transfers f1 ownership to doc-b; withdrawing doc-d marks f3 replaced and restores f2.
        const s1 = yield* seedChain();
        const w1 = yield* withdrawDocument(s1.journal, "doc-a");
        expect(w1.transferredOwners[s1.f1]).toBe("doc-b");
        expect(w1.replacedFacts).toEqual([]);

        const w2 = yield* withdrawDocument(s1.journal, "doc-d");
        expect(w2.replacedFacts).toContain(s1.f3);
        expect(w2.restoredFacts).toContain(s1.f2);

        const standingAfterWithdraw = (yield* s1.journal.read([
          "find",
          "?f",
          ["standing_fact", "?f", "?_c", "?_e", "?_s", "?_v"],
        ])) as readonly string[];
        expect(standingAfterWithdraw).toEqual([s1.f2]);

        // 2. Order-independence of retractUndo across chain f3 -> f2 -> f1!
        const chainA = yield* seedChain();
        const chainB = yield* seedChain();

        yield* retractUndo(chainA.journal, chainA.f3, "mistake");
        yield* retractUndo(chainA.journal, chainA.f2, "mistake");

        yield* retractUndo(chainB.journal, chainB.f2, "mistake");
        yield* retractUndo(chainB.journal, chainB.f3, "mistake");

        const standingA = (yield* chainA.journal.read([
          "find",
          ["array/make", "?f", "?v"],
          ["standing_fact", "?f", "?_c", "?_e", "?_s", "?v"],
        ])) as readonly (readonly unknown[])[];
        const standingB = (yield* chainB.journal.read([
          "find",
          ["array/make", "?f", "?v"],
          ["standing_fact", "?f", "?_c", "?_e", "?_s", "?v"],
        ])) as readonly (readonly unknown[])[];
        expect(standingA).toEqual([[chainA.f1, v1]]);
        expect(standingB).toEqual(standingA);

        // Kernel why + proof/valid? certifies why f1 stands after retractUndo!
        const proofValid = yield* chainA.journal.read([
          "begin",
          [
            "define",
            "w",
            [
              "why",
              [
                "standing_fact",
                chainA.f1,
                `Orion budget is $${v1}M.`,
                "Orion",
                "budget",
                v1,
              ],
            ],
          ],
          ["proof/valid?", "w"],
        ]);
        expect(proofValid).toBe(true);

        // 3. MCP lion_facts_since_written reports facts_since_written and cooldown-bypassing invalidation!
        const store = new MemoryJournalStore();
        const session = yield* LionRuntimeSession.create({ store });
        const mcpJournal = yield* openJournal(store, stdlib);
        const initial = yield* extractFacts(
          {
            documentId: "mcp-doc-1",
            text: `Note 1: Orion budget is $${v1}M.`,
            uri: "file://mcp-1.txt",
          },
          {
            extractor: (ch) => [
              {
                claim: `Orion budget is $${v1}M.`,
                entity: "Orion",
                passageIndices: [ch.ownedIndices[0] ?? 1],
                slot: "budget",
                value: v1,
              },
            ],
            journal: mcpJournal,
          }
        );
        const fMcp1 = initial.facts[0]?.factId ?? "";
        const writtenTx = mcpJournal.database.txLog.at(-1)?.tx ?? 0;

        // Reload session against updated store after adding f2 + retracting f1.
        yield* extractFacts(
          {
            documentId: "mcp-doc-2",
            text: `Note 2: Orion budget is $${v2}M.`,
            uri: "file://mcp-2.txt",
          },
          {
            extractor: (ch) => [
              {
                claim: `Orion budget is $${v2}M.`,
                entity: "Orion",
                passageIndices: [ch.ownedIndices[0] ?? 1],
                slot: "budget",
                value: v2,
              },
            ],
            journal: mcpJournal,
          }
        );
        yield* retractUndo(mcpJournal, fMcp1, "outdated");

        const freshSession = yield* LionRuntimeSession.create({ store });
        const mcpResp = yield* handleMcpRequest(freshSession, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              citedFactIds: [fMcp1],
              cooldownElapsedMs: 0,
              cooldownMs: 14_400_000,
              sinceRevision: writtenTx,
            },
            name: "lion_facts_since_written",
          },
        });
        const structured = (
          mcpResp?.result as {
            readonly structuredContent?: {
              readonly facts_since_written: readonly {
                readonly factId: string;
              }[];
              readonly invalidated_facts: readonly {
                readonly factId: string;
                readonly status: string;
              }[];
              readonly needs_refresh: boolean;
            };
          }
        )?.structuredContent;
        expect(structured).toBeDefined();
        expect(structured?.facts_since_written.length).toBeGreaterThanOrEqual(
          1
        );
        expect(structured?.invalidated_facts[0]?.factId).toBe(fMcp1);
        expect(structured?.invalidated_facts[0]?.status).toBe("retracted");
        // Invalidation bypasses cooldown even when cooldownElapsedMs === 0!
        expect(structured?.needs_refresh).toBe(true);

        // Manual articles never auto-refresh even with invalidated citations.
        const manualResp = yield* handleMcpRequest(freshSession, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              citedFactIds: [fMcp1],
              isManual: true,
              sinceRevision: writtenTx,
            },
            name: "lion_facts_since_written",
          },
        });
        const manualBody = (
          manualResp?.result as {
            readonly structuredContent?: { readonly needs_refresh: boolean };
          }
        )?.structuredContent;
        expect(manualBody?.needs_refresh).toBe(false);
        expect(session).toBeDefined();
      }),
    { arbitrary: { runs: 8 } }
  );
});
