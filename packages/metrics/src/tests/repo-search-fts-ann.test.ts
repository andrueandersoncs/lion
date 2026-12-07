/**
 * Property-based tests for native db/search BM25/fuzzy and persistent @lionlang/cli/vector-ann
 * dogfooding across Project DB MCP, work/preflight, research-scout cross-URL deduplication,
 * and standalone formal/TLA+ verification models.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  callRepoTool,
  openRepoBrain,
  queryFuzzyPreflight,
  queryWorkPreflight,
  searchProjectDbHybridAnn,
} from "../mcp-repo.ts";
import {
  buildScoutDedupIndex,
  checkAndIndexScoutLead,
  embedRepoSearchText,
  searchRepoHybridAnn,
} from "../repo-search-ann.ts";
import {
  clampHybridSearchLimit,
  clampPreflightFuzzyLimit,
  isCrossUrlSemanticDuplicate,
} from "../repo-search-ann-kernel.ts";
import { harvestDiscoveryChannels } from "../research-scout.ts";
import { REPOSITORY } from "../sources.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const parseToolJson = (
  res: { readonly result?: unknown } | undefined
): Record<string, unknown> => {
  const result = res?.result as
    | { readonly content?: readonly { readonly text?: string }[] }
    | undefined;
  return JSON.parse(result?.content?.[0]?.text ?? "{}") as Record<
    string,
    unknown
  >;
};

describe("Dogfooded Project DB fulltext BM25, fuzzy preflight, and persistent vector-ann", () => {
  it.prop(
    "repo-search-ann-kernel enforces conjunctive cross-URL dedup floors, monotonicity, and bounded limits",
    {
      bm25: intBetween(0, 2000),
      cos: intBetween(0, 1000),
      deltaBm25: intBetween(0, 500),
      deltaCos: intBetween(0, 200),
      limit: intBetween(-50, 500),
      minBm25: intBetween(100, 1000),
      minCos: intBetween(500, 950),
    },
    ({ bm25, cos, deltaBm25, deltaCos, limit, minBm25, minCos }) => {
      const dup = isCrossUrlSemanticDuplicate(cos, bm25, minCos, minBm25);
      if (cos < minCos || bm25 < minBm25) {
        expect(dup).toBe(false);
      } else {
        expect(dup).toBe(true);
      }
      if (dup) {
        expect(
          isCrossUrlSemanticDuplicate(
            cos + deltaCos,
            bm25 + deltaBm25,
            minCos,
            minBm25
          )
        ).toBe(true);
      }
      const hLim = clampHybridSearchLimit(limit);
      expect(hLim).toBeGreaterThanOrEqual(1);
      expect(hLim).toBeLessThanOrEqual(50);
      const pLim = clampPreflightFuzzyLimit(limit);
      expect(pLim).toBeGreaterThanOrEqual(1);
      expect(pLim).toBeLessThanOrEqual(5);
    }
  );

  it.effect(
    "Project DB declares targeted fulltext columns enabling lion_search(scope=content|all), fuzzy preflight, and hybrid vector-ann retrieval",
    () =>
      Effect.gen(function* () {
        const session = yield* openRepoBrain({
          fast: true,
          repoRoot: REPOSITORY,
        });

        const contentRes = yield* callRepoTool(session, "lion_search", {
          limit: 10,
          query: "wal arity evolution",
          scope: "content",
        });
        const contentJson = parseToolJson(contentRes);
        const contentHits = (contentJson.contentHits ?? []) as readonly {
          readonly relation: string;
          readonly score: number;
        }[];
        expect(contentHits.length).toBeGreaterThan(0);

        const fuzzyHits = yield* queryFuzzyPreflight(
          session,
          "frictin wal arity",
          3
        );
        expect(fuzzyHits.length).toBeGreaterThan(0);
        expect(
          fuzzyHits.every((f) =>
            ["fuzzy_friction", "fuzzy_decision", "fuzzy_caveat"].includes(
              f.kind
            )
          )
        ).toBe(true);

        const preflightWithTypoPath = yield* queryWorkPreflight(session, [
          "packages/metrics/src/nonexistent-wal-arity-check.ts",
        ]);
        expect(
          preflightWithTypoPath.some((f) => f.kind.startsWith("fuzzy_"))
        ).toBe(true);

        const hybrid = yield* searchProjectDbHybridAnn(
          session,
          "fulltext bm25 static docs bundle",
          { limit: 5 }
        );
        expect(hybrid.hits.length).toBeGreaterThan(0);
        expect(hybrid.stats.withinWaveBudget).toBe(true);
        expect(hybrid.stats.waves).toBeLessThanOrEqual(4);
      })
  );

  it.effect.prop(
    "persistent @lionlang/cli/vector-ann deduplicates cross-URL papers across channels and reloads checkpoints from disk",
    {
      paperTag: intBetween(100, 999),
    },
    ({ paperTag }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "lion-scout-ann-"));
        try {
          mkdirSync(join(dir, "research/steps"), { recursive: true });
          const title = `Incremental Datalog Proof Compression ${paperTag}`;
          const stepProgram = [
            "begin",
            [
              "fact",
              [
                "source",
                ["quote", `known-${paperTag}`],
                ["quote", `https://example.org/known-paper-${paperTag}`],
                ["quote", title],
                ["quote", "primary"],
                ["quote", "2026"],
              ],
            ],
          ];
          writeFileSync(
            join(dir, "research/steps/01-known.json"),
            JSON.stringify(stepProgram),
            "utf8"
          );

          const checkpointDir = join(dir, "cache/vector-ann");
          const idx1 = yield* buildScoutDedupIndex(
            [
              {
                id: `known-${paperTag}`,
                title,
                url: `https://example.org/known-paper-${paperTag}`,
              },
            ],
            { checkpointDir }
          );
          expect(
            existsSync(join(checkpointDir, "scout-dedup/manifest.json"))
          ).toBe(true);

          const dupDecision = yield* checkAndIndexScoutLead(idx1, {
            id: `mirror-${paperTag}`,
            summary: title,
            title,
            url: `https://mirror.example.net/rehosted-${paperTag}`,
          });
          expect(dupDecision.duplicate).toBe(true);

          const novelDecision = yield* checkAndIndexScoutLead(idx1, {
            id: `novel-${paperTag}`,
            summary: "Quantum superconducting qubit error decoding lattice",
            title: `Superconducting Qubit Lattice ${paperTag}`,
            url: `https://quantum.example.net/paper-${paperTag}`,
          });
          expect(novelDecision.duplicate).toBe(false);

          // Harvest with two channels returning the SAME novel paper under different URLs
          const samePaperTitle = `Verified Symbolic Solver Compaction ${paperTag}`;
          const arxivXml = `<feed><entry><id>http://arxiv.org/abs/2612.${paperTag}1v1</id><title>${samePaperTitle}</title><summary>${samePaperTitle}</summary><published>2026-12-06T00:00:00Z</published><category term="cs.LO"/></entry><entry><id>http://arxiv.org/abs/2612.${paperTag}2v1</id><title>${title}</title><summary>${title}</summary><published>2026-12-06T00:00:00Z</published><category term="cs.DB"/></entry></feed>`;
          const lobstersJson = JSON.stringify([
            {
              created_at: "2026-12-06",
              short_id: `lob${paperTag}`,
              tags: ["formalmethods"],
              title: samePaperTitle,
              url: `https://blog.example.com/mirror-${paperTag}`,
            },
          ]);
          const fakeFetch = ((input: string | URL | Request) => {
            const u = String(input);
            if (u.includes("export.arxiv.org")) {
              return Promise.resolve(new Response(arxivXml, { status: 200 }));
            }
            if (u.includes("lobste.rs")) {
              return Promise.resolve(
                new Response(lobstersJson, { status: 200 })
              );
            }
            return Promise.resolve(new Response("not found", { status: 404 }));
          }) as typeof fetch;

          const report = yield* Effect.promise(() =>
            harvestDiscoveryChannels({
              cacheDir: join(dir, "cache"),
              channels: ["arxiv", "lobsters"],
              fetchFn: fakeFetch,
              limitPerChannel: 5,
              repoRoot: dir,
              sleepFn: () => Promise.resolve(),
            })
          );
          // Known source cross-URL mirror AND lobsters intra-batch mirror are both caught!
          expect(report.leads).toHaveLength(1);
          expect(report.leads[0]?.title).toBe(samePaperTitle);
          expect(report.semanticDuplicates).toBeGreaterThanOrEqual(2);
          expect(report.skippedDuplicates).toBeGreaterThanOrEqual(2);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "embedRepoSearchText is unit-normalized and searchRepoHybridAnn ranks matching records within <= 4 waves",
    {
      seed: intBetween(10, 999),
    },
    ({ seed }) =>
      Effect.gen(function* () {
        const vec = embedRepoSearchText(`prolly merkle sync ${seed}`, 64);
        const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
        expect(Math.abs(norm - 1)).toBeLessThan(0.001);

        const res = yield* searchRepoHybridAnn(
          [
            {
              id: "r1",
              text: `prolly merkle range synchronization ${seed}`,
            },
            {
              id: "r2",
              text: "css grid layout overflow checker",
            },
          ],
          `prolly merkle sync ${seed}`,
          { limit: 2 }
        );
        expect(res.hits[0]?.id).toBe("r1");
        expect(res.stats.withinWaveBudget).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "standalone search-formal-spec.lion.json and search-tla-model.lion.json pass all kernel proof/valid? checks",
    () =>
      Effect.gen(function* () {
        const formalProg = JSON.parse(
          readFileSync(
            join(REPOSITORY, "packages/metrics/search-formal-spec.lion.json"),
            "utf8"
          )
        ) as never;
        const formalRes = (yield* run(formalProg, stdlib)) as Record<
          string,
          unknown
        >;
        for (const val of Object.values(formalRes)) {
          expect(val).toBe(true);
        }

        const tlaProg = JSON.parse(
          readFileSync(
            join(REPOSITORY, "packages/metrics/search-tla-model.lion.json"),
            "utf8"
          )
        ) as never;
        const tlaRes = (yield* run(tlaProg, stdlib)) as Record<string, unknown>;
        expect(tlaRes.all_valid).toBe(true);
        expect(tlaRes.invariant_proved).toBe(true);
        expect(tlaRes.bug_bmc_caught).toBe(true);
        expect(tlaRes.liveness_holds).toBe(true);
        expect(tlaRes.refines).toBe(true);
      })
  );
});
