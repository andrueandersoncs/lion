import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildResearchRunShards,
  buildResearchViewerProgram,
  type ResearchCorpus,
} from "../../../site-runtime/src/research-viewer.ts";
import {
  selectInlineRunIds,
  shardFilenameForRun,
  shouldShardResearchCorpus,
} from "../../../site-runtime/src/research-viewer-shards-kernel.ts";
import {
  isoWeekKeyFromDateCompact,
  loadResearchLedger,
  readResearchLedgerSnapshot,
  recordResearchLedgerEntry,
} from "../research-ledger.ts";
import {
  appendLedgerEntryBounded,
  extractRecentPromotions,
  type LedgerEntry,
  summarizeSpendForDay,
  summarizeSpendForWeek,
} from "../research-ledger-kernel.ts";
import {
  parseRunnerArgs,
  planScheduledResearchCycle,
} from "../research-runner.ts";
import { harvestDiscoveryChannels } from "../research-scout.ts";
import { REPOSITORY } from "../sources.ts";

const centsArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 600 }))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 120 }))
);
const runCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 8 }))
);

const makeSampleCorpus = (count: number): ResearchCorpus => {
  const runs = Array.from({ length: count }, (_, idx) => ({
    badgeLabel: "Open",
    badgeTone: "accent" as const,
    baseline: "0.26.0",
    builtCount: 1,
    candidateCount: 2,
    date: `2026-12-0${(idx % 9) + 1}`,
    deferredCount: 0,
    hasPageJson: true,
    id: `run-${idx + 1}`,
    liveProbeCount: 1,
    liveVerifiedCandidates: 1,
    question: `Question ${idx + 1}`,
    readMinutes: 3,
    searchText: `run-${idx + 1} sample`,
    sectionCount: 1,
    sections: [
      {
        blocks: [
          { kind: "paragraph" as const, text: `Body of run ${idx + 1}` },
        ],
        title: "Verdict",
      },
    ],
    sortOrder: idx,
    sourcesNote: "Primary sources",
    statusBucket: "roadmap" as const,
    steps: `${idx + 1}-s-*`,
    summary: `Summary ${idx + 1}`,
    supplementary: [],
    title: `Run ${idx + 1}`,
    toBuildCount: 1,
    topic: "Verification & Logic" as const,
    wordCount: 400,
  }));
  return {
    candidates: [],
    claimCount: count * 10,
    contradictionCount: 0,
    liveProbeCount: count,
    runs,
    sourceCount: count * 3,
    stepCount: count * 2,
    totalBuiltCandidates: count,
    totalDeferredCandidates: 0,
    totalToBuildCandidates: count,
    totalUniqueCandidates: count * 2,
  };
};

describe("Stage-3 nonstop research polish", () => {
  describe("atomic persistent spend & triage ledger", () => {
    it.prop(
      "partitions spend strictly by day/week, slices promotion windows, and deduplicates bounded ledger entries",
      {
        costA: centsArb,
        costB: centsArb,
        costPrevWeek: centsArb,
        maxCap: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
        ),
        promotedA: Schema.Boolean,
        promotedB: Schema.Boolean,
      },
      ({ costA, costB, costPrevWeek, maxCap, promotedA, promotedB }) => {
        const firstEntry: LedgerEntry = {
          branchName: "research/auto/20261204-a",
          channel: "arxiv",
          costCents: costA,
          dateCompact: "20261204",
          domain: "pl_compilers",
          id: "a",
          level: "system",
          outcome: "promote_to_deep_dive",
          promoted: promotedA,
          weekKey: "2026-W49",
        };
        const entries: LedgerEntry[] = [
          firstEntry,
          {
            branchName: "research/auto/20261203-b",
            channel: "ux-catalog",
            costCents: costB,
            dateCompact: "20261203",
            domain: "hci_ux_end_user",
            id: "b",
            level: "ux_pattern",
            outcome: "promote_explore_wildcard",
            promoted: promotedB,
            weekKey: "2026-W49",
          },
          {
            branchName: "research/auto/20261125-c",
            channel: "github",
            costCents: costPrevWeek,
            dateCompact: "20261125",
            domain: "databases_ivm",
            id: "c",
            level: "feature",
            outcome: "reject_off_topic",
            promoted: false,
            weekKey: "2026-W48",
          },
        ];

        expect(summarizeSpendForDay(entries, "20261204")).toBe(costA);
        expect(summarizeSpendForWeek(entries, "2026-W49")).toBe(costA + costB);
        expect(summarizeSpendForWeek(entries, "2026-W48")).toBe(costPrevWeek);
        expect(extractRecentPromotions(entries, 2)).toEqual([
          promotedB ? 1 : 0,
          0,
        ]);

        // Re-recording same (id, dateCompact) replaces rather than duplicating
        const updated = appendLedgerEntryBounded(
          entries,
          { ...firstEntry, costCents: costA + 50 },
          maxCap
        );
        expect(updated.length).toBeLessThanOrEqual(maxCap);
        expect(isoWeekKeyFromDateCompact("20261204")).toBe("2026-W49");
      },
      { arbitrary: { runs: 80 } }
    );

    it.effect.prop(
      "persists ledger atomically, stays uncapped in subscription mode on live charter, and enforces yield circuit-breaker pauses in planScheduledResearchCycle",
      {
        mode: Schema.Literals(["subscription_uncapped", "circuit_breaker"]),
      },
      ({ mode }) =>
        Effect.promise(async () => {
          const dir = mkdtempSync(join(tmpdir(), "lion-ledger-prop-"));
          try {
            const ledgerPath = join(dir, "ledger.json");
            const dateCompact = "20261204";
            const weekKey = isoWeekKeyFromDateCompact(dateCompact);

            if (mode === "subscription_uncapped") {
              recordResearchLedgerEntry(ledgerPath, {
                branchName: "research/auto/20261204-r1",
                channel: "arxiv",
                costCents: 50_000,
                dateCompact,
                domain: "pl_compilers",
                id: "r1",
                level: "system",
                outcome: "promote_to_deep_dive",
                promoted: true,
                weekKey,
              });
            } else {
              for (const idx of [1, 2, 3]) {
                recordResearchLedgerEntry(ledgerPath, {
                  branchName: "",
                  channel: "arxiv",
                  costCents: 10,
                  dateCompact: `2026120${idx}`,
                  domain: "pl_compilers",
                  id: `low-${idx}`,
                  level: "system",
                  outcome: "reject_off_topic",
                  promoted: false,
                  weekKey,
                });
              }
            }

            expect(loadResearchLedger(ledgerPath).length).toBeGreaterThan(0);
            const snap = readResearchLedgerSnapshot(ledgerPath, dateCompact, 3);
            expect(snap.weekKey).toBe(weekKey);

            const cycle = await planScheduledResearchCycle({
              cadence: "daily",
              checkGitStaleness: false,
              dateCompact,
              ledgerPath,
              repoRoot: REPOSITORY,
              requestedSlots: 5,
            });
            expect(cycle.ledgerPath).toBe(ledgerPath);
            if (mode === "subscription_uncapped") {
              expect(cycle.allowance).toBe("allow");
              expect(cycle.slotsCap).toBe(5);
            } else {
              expect(cycle.slotsCap).toBe(0);
              expect(cycle.plannedRuns).toHaveLength(0);
              expect(cycle.allowance).toBe("pause_yield_circuit_breaker");
            }

            const parsed = parseRunnerArgs([
              "record",
              "--id",
              "demo-lead",
              "--cost-cents",
              "400",
              "--promoted",
              "--ledger",
              ledgerPath,
            ]);
            expect(parsed.command).toBe("record");
            expect(parsed.id).toBe("demo-lead");
            expect(parsed.costCents).toBe(400);
            expect(parsed.promoted).toBe(true);
          } finally {
            rmSync(dir, { force: true, recursive: true });
          }
        }),
      { arbitrary: { runs: 12 } }
    );
  });

  describe("Semantic Scholar recommendations, OpenAlex snowballing & GitHub search fix", () => {
    it.effect.prop(
      "harvests s2 recommendations, OpenAlex forward/backward snowballing, subfield-filtered OpenAlex, and fixed GitHub queries",
      {
        paperNum: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 999 }))
        ),
      },
      ({ paperNum }) =>
        Effect.promise(async () => {
          const dir = mkdtempSync(join(tmpdir(), "lion-snowball-prop-"));
          try {
            const seenUrls: string[] = [];
            const mockFetch = ((
              input: string | URL | Request
            ): Promise<Response> => {
              const url = String(input);
              seenUrls.push(url);
              if (url.includes("api.github.com")) {
                return Promise.resolve(
                  new Response(
                    JSON.stringify({
                      items: [
                        {
                          description: "Datalog engine",
                          full_name: `org/datalog-${paperNum}`,
                          html_url: `https://github.com/org/datalog-${paperNum}`,
                          pushed_at: "2026-12-04T00:00:00Z",
                        },
                      ],
                    }),
                    { status: 200 }
                  )
                );
              }
              if (url.includes("api.semanticscholar.org/recommendations")) {
                return Promise.resolve(
                  new Response(
                    JSON.stringify({
                      recommendedPapers: [
                        {
                          abstract: "Automated epistemic exploration",
                          title: `S2 Recommended Paper ${paperNum}`,
                          url: `https://www.semanticscholar.org/paper/s2-${paperNum}`,
                          year: 2026,
                        },
                      ],
                    }),
                    { status: 200 }
                  )
                );
              }
              if (url.includes("10.48550/arXiv.1504.04909")) {
                return Promise.resolve(
                  new Response(
                    JSON.stringify({
                      cited_by_api_url: `https://api.openalex.org/works?filter=cites:W${paperNum}`,
                      referenced_works: [
                        `https://openalex.org/Wref${paperNum}`,
                      ],
                    }),
                    { status: 200 }
                  )
                );
              }
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        display_name: `OpenAlex Work ${paperNum}`,
                        doi: `https://doi.org/10.5555/oa-${paperNum}`,
                        publication_date: "2026-12-03",
                      },
                    ],
                  }),
                  { status: 200 }
                )
              );
            }) as typeof fetch;

            const report = await harvestDiscoveryChannels({
              cacheDir: join(dir, "cache"),
              channels: ["github", "openalex", "s2", "snowball"],
              fetchFn: mockFetch,
              limitPerChannel: 3,
              repoRoot: REPOSITORY,
              sleepFn: () => Promise.resolve(),
            });

            expect(Object.keys(report.channelErrors)).toEqual([]);
            const ghUrl = seenUrls.find((u) => u.includes("api.github.com"));
            expect(ghUrl).toBeDefined();
            expect(ghUrl).not.toContain("topic:datalog+OR+topic:");
            expect(
              seenUrls.some((u) =>
                u.includes("primary_topic.subfield.id:1702|1706|1709|1710|1712")
              )
            ).toBe(true);
            expect(
              seenUrls.some((u) =>
                u.includes("api.semanticscholar.org/recommendations/v1/papers/")
              )
            ).toBe(true);

            const channels = new Set(report.leads.map((l) => l.channel));
            expect(channels.has("github")).toBe(true);
            expect(channels.has("s2")).toBe(true);
            expect(channels.has("snowball")).toBe(true);
          } finally {
            rmSync(dir, { force: true, recursive: true });
          }
        }),
      { arbitrary: { runs: 15 } }
    );
  });

  describe("threshold-gated research viewer sharding", () => {
    it.prop(
      "decides sharding accurately, validates safe shard filenames, and bounds inlined run_doc count to <= 1 when sharded",
      {
        runCount: smallIntArb,
        threshold: smallIntArb,
      },
      ({ runCount, threshold }) => {
        const sharded = shouldShardResearchCorpus(runCount, threshold);
        expect(sharded).toBe(threshold <= 0 || runCount > threshold);

        expect(shardFilenameForRun("nonstop-research")).toBe(
          "nonstop-research.json"
        );
        expect(shardFilenameForRun("../secret")).toBe("");
        expect(shardFilenameForRun("dir/file")).toBe("");

        const ids = Array.from(
          { length: Math.min(runCount, 20) },
          (_, i) => `r-${i}`
        );
        const inlineWhenSharded = selectInlineRunIds(ids, ids[0] ?? "", true);
        const inlineWhenUnsharded = selectInlineRunIds(
          ids,
          ids[0] ?? "",
          false
        );
        expect(inlineWhenSharded.length).toBeLessThanOrEqual(1);
        expect(inlineWhenUnsharded).toEqual(ids);
      },
      { arbitrary: { runs: 80 } }
    );

    it.prop(
      "buildResearchRunShards emits SHA-256 manifest matching shards and inlineRunDocIds shrinks run_doc facts to 1 while preserving all run_meta",
      {
        count: runCountArb,
      },
      ({ count }) => {
        const corpus = makeSampleCorpus(count);
        const bundle = buildResearchRunShards(corpus);
        expect(bundle.shards).toHaveLength(count);
        const manifest = JSON.parse(bundle.manifestJson) as {
          readonly entries: readonly {
            readonly id: string;
            readonly sha256: string;
          }[];
          readonly runCount: number;
        };
        expect(manifest.runCount).toBe(count);
        expect(manifest.entries).toHaveLength(count);
        for (let i = 0; i < count; i++) {
          expect(bundle.shards[i]?.sha256).toHaveLength(64);
          expect(manifest.entries[i]?.sha256).toBe(bundle.shards[i]?.sha256);
        }

        const fullProg = buildResearchViewerProgram(corpus);
        const shardedProg = buildResearchViewerProgram(corpus, {
          inlineRunDocIds: ["run-1"],
        });
        const countFact = (prog: readonly unknown[], rel: string): number => {
          const factForm = prog.find(
            (x) => Array.isArray(x) && x[0] === "fact"
          ) as readonly unknown[] | undefined;
          if (!factForm) {
            return 0;
          }
          return factForm.filter((a) => Array.isArray(a) && a[0] === rel)
            .length;
        };
        expect(countFact(fullProg, "run_meta")).toBe(count);
        expect(countFact(fullProg, "run_doc")).toBe(count);
        expect(countFact(shardedProg, "run_meta")).toBe(count);
        expect(countFact(shardedProg, "run_doc")).toBe(1);
      },
      { arbitrary: { runs: 25 } }
    );
  });
});
