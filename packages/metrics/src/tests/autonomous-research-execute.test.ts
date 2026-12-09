import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import {
  buildAdversarialReviewPrompt,
  buildAutonomousResearchPrompt,
  executeAutonomousResearchLead,
  findUnrelatedModifiedResearchFiles,
  hydrateResearchLeadMetadata,
} from "../research-execute.ts";
import {
  cleanSourceTitle,
  deriveResearchSlug,
  deriveShortPrefixFromSlug,
  estimateResearchRunCostCents,
  evaluateResearchQualityGates,
  extractArxivIdFromUrl,
  extractGitHubRepoFromUrl,
  extractVerdictExcerpt,
  inferDomainFromText,
  inferLevelFromText,
  type ResearchQualityChecks,
  selectResearchRunDecision,
} from "../research-quality-kernel.ts";
import { loadResearchCharter, parseRunnerArgs } from "../research-runner.ts";
import {
  assertBranchIsolatedSafety,
  canAutoLandResearchBranch,
} from "../research-runner-kernel.ts";
import { REPOSITORY } from "../sources.ts";

const paperNumArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 10_000, maximum: 99_999 }))
);
const yearMonthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2001, maximum: 2612 }))
);
const versionArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))
);
const SLUG_PAIR_RE = /^[a-z]{4,8}-[a-z]{4,8}$/;
const SHORT_PREFIX_RE = /^[a-z]{3,4}$/;
const slugWordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,12}$/))
);

const allTrueChecks = (): ResearchQualityChecks => ({
  artifactsOk: true,
  corroboratedPublishersOk: true,
  formalProofPresent: true,
  hostProbePresent: true,
  liveCapProbesPresent: true,
  obligationsClosed: true,
  pageBuiltOk: true,
  policyOk: true,
  quotesOk: true,
  replayOk: true,
  reportSubstantive: true,
  zeroMisquoted: true,
  zeroUnexamined: true,
  zeroUnquoted: true,
});

describe("Autonomous Research Execution Engine & Verified Quality Kernel", () => {
  it.prop(
    "extractArxivIdFromUrl normalizes abs/pdf/html URLs, deriveResearchSlug always produces branch-safe slugs, and 12-gate scorecard fails closed on any failing gate",
    {
      failGate: Schema.Literals([
        "none",
        "quotesOk",
        "replayOk",
        "zeroUnquoted",
        "zeroMisquoted",
        "zeroUnexamined",
        "obligationsClosed",
        "reportSubstantive",
        "pageBuiltOk",
        "corroboratedPublishersOk",
        "hostProbePresent",
        "formalProofPresent",
        "liveCapProbesPresent",
        "policyOk",
        "artifactsOk",
      ]),
      num: paperNumArb,
      repairAttempted: Schema.Boolean,
      ver: versionArb,
      word: slugWordArb,
      ym: yearMonthArb,
    },
    ({ failGate, num, repairAttempted, ver, word, ym }) => {
      const id = `${ym}.${num}`;
      expect(extractArxivIdFromUrl(`https://arxiv.org/abs/${id}`)).toBe(id);
      expect(
        extractArxivIdFromUrl(`https://arxiv.org/abs/${id}v${ver}?ref=test`)
      ).toBe(id);
      expect(
        extractArxivIdFromUrl(`https://arxiv.org/pdf/${id}v${ver}.pdf`)
      ).toBe(id);
      expect(
        extractArxivIdFromUrl(`https://arxiv.org/html/${id}v${ver}#S2`)
      ).toBe(id);
      expect(extractArxivIdFromUrl(`https://example.org/${word}`)).toBe("");

      const slug = deriveResearchSlug(
        `${word}: Autonomous Discovery Benchmark`,
        `https://arxiv.org/abs/${id}`,
        `inbox-${num}`
      );
      expect(slug).toBe(word);
      expect(
        assertBranchIsolatedSafety(`research/auto/20261205-${slug}`, false)
      ).toBe(true);
      expect(deriveResearchSlug("main", "https://example.org/a", "main")).toBe(
        "research-lead"
      );

      const prefix = deriveShortPrefixFromSlug(slug);
      expect(prefix.length).toBeGreaterThanOrEqual(2);
      expect(prefix.length).toBeLessThanOrEqual(4);

      expect(
        inferDomainFromText(
          "DuoDiscover: Scaling Autonomous Discovery Beyond the Evaluation Bottleneck cs.CL",
          "pl_compilers"
        )
      ).toBe("ai_agents_neurosymbolic");
      expect(
        inferLevelFromText(
          "Moldable Inspector Interaction Pattern Survey",
          "system"
        )
      ).toBe("ux_pattern");

      const base = allTrueChecks();
      const checks: ResearchQualityChecks =
        failGate === "none" ? base : { ...base, [failGate]: false };
      const sc = evaluateResearchQualityGates(checks);
      expect(sc.totalCount).toBe(12);
      if (failGate === "none") {
        expect(sc.passedAll).toBe(true);
        expect(sc.passedCount).toBe(12);
        expect(sc.failingGates).toEqual([]);
        expect(sc.badgeTone).toBe("ok");
        expect(
          selectResearchRunDecision(
            sc.passedAll,
            sc.passedCount,
            repairAttempted ? sc.passedCount : 0,
            repairAttempted ? 2 : 0,
            2
          )
        ).toBe("commit_staged");
        expect(
          canAutoLandResearchBranch(
            true,
            sc.passedAll,
            `research/auto/20261205-${slug}`
          )
        ).toBe(true);
      } else {
        expect(sc.passedAll).toBe(false);
        expect(sc.passedCount).toBe(11);
        expect(sc.failingGates).toHaveLength(1);
        expect(
          selectResearchRunDecision(
            sc.passedAll,
            sc.passedCount,
            repairAttempted ? sc.passedCount : 0,
            repairAttempted ? 2 : 0,
            2
          )
        ).toBe(repairAttempted ? "rotate_retrying" : "run_repair");
        expect(
          canAutoLandResearchBranch(
            true,
            sc.passedAll,
            `research/auto/20261205-${slug}`
          )
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "hydrateResearchLeadMetadata parses arXiv Atom metadata, builds full research prompts, and executeAutonomousResearchLead dry-runs safely with research-runner execute CLI parsing",
    {
      num: paperNumArb,
      word: slugWordArb,
    },
    ({ num, word }) =>
      Effect.promise(async () => {
        const arxivId = `2610.${num}`;
        const url = `https://arxiv.org/abs/${arxivId}`;
        const mockFetch = ((
          input: string | URL | Request
        ): Promise<Response> => {
          const u = String(input);
          if (u.includes("export.arxiv.org/api/query")) {
            return Promise.resolve(
              new Response(
                `<?xml version="1.0"?><feed><entry><title>${word}System: Autonomous Discovery Agents</title><summary>We present an autonomous discovery agent with fast proxy yardsticks.</summary><published>2026-10-12T17:54:30Z</published><category term="cs.CL"/><author><name>Alice Researcher</name></author></entry></feed>`,
                { status: 200 }
              )
            );
          }
          return Promise.resolve(
            new Response("<html><title>Fallback</title></html>", {
              status: 200,
            })
          );
        }) as typeof fetch;

        const meta = await hydrateResearchLeadMetadata(
          url,
          "",
          "pl_compilers",
          "system",
          mockFetch
        );
        expect(meta.arxivId).toBe(arxivId);
        expect(meta.title).toBe(`${word}System: Autonomous Discovery Agents`);
        expect(meta.domain).toBe("ai_agents_neurosymbolic");
        expect(meta.htmlUrl).toBe(`https://arxiv.org/html/${arxivId}`);
        expect(meta.publishedCompact).toBe("20261012");
        expect(meta.slug).toBe(`${word}system`);

        const prompt = buildAutonomousResearchPrompt(
          meta,
          deriveShortPrefixFromSlug(meta.slug),
          "20261205",
          "Existing runs: nonstop-research",
          [
            `research/sources/${deriveShortPrefixFromSlug(meta.slug)}-paper-full.txt`,
          ],
          "Focus on Lion improvement loop",
          ""
        );
        expect(prompt).toContain(meta.title);
        expect(prompt).toContain("12 strict Lion quality gates");
        expect(prompt).toContain("Focus on Lion improvement loop");

        const parsedArgs = parseRunnerArgs([
          "execute",
          "--url",
          url,
          "--runner",
          "agy",
          "--model",
          "gemini-4-neon-high",
          "--dry-run",
          "--json",
        ]);
        expect(parsedArgs.command).toBe("execute");
        expect(parsedArgs.url).toBe(url);
        expect(parsedArgs.runner).toBe("agy");
        expect(parsedArgs.model).toBe("gemini-4-neon-high");
        expect(parsedArgs.dryRun).toBe(true);

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-res-exec-dry-"));
        try {
          const charter = loadResearchCharter(REPOSITORY);
          const dryRep = await executeAutonomousResearchLead({
            charter,
            dateCompact: "20261205",
            dryRun: true,
            fetchFn: mockFetch,
            leadId: `inbox-${num}`,
            ledgerPath: join(tmpDir, "ledger.json"),
            repoRoot: REPOSITORY,
            url,
          });
          expect(dryRep.dryRun).toBe(true);
          expect(dryRep.ok).toBe(true);
          expect(dryRep.branchName).toBe(
            `research/auto/20261205-${word}system`
          );
          expect(dryRep.domain).toBe("ai_agents_neurosymbolic");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "extractVerdictExcerpt always picks clean prose under ## Verdict and never leaks **Run:** headers or markdown syntax",
    { slug: slugWordArb, verdictCore: slugWordArb },
    ({ slug, verdictCore }) => {
      const md = [
        `# ${slug} Evaluation Report`,
        "",
        `**Run:** \`${slug}\` (steps 20261205-150000-${slug}-frame, 20261205-150001-${slug}-sources)`,
        `**Primary subject:** Author et al., *${slug}* (arXiv:2610.17184)`,
        "",
        "---",
        "",
        "## Verdict",
        "",
        `**Adopt** \`${verdictCore}\` co-discovery in \`@lionlang/metrics\` with zero core LOC and mandatory true-eval confirmation.`,
      ].join("\n");
      const excerpt = extractVerdictExcerpt(md);
      expect(excerpt).toContain(`Adopt ${verdictCore} co-discovery`);
      expect(excerpt.startsWith("Run:")).toBe(false);
      expect(excerpt).not.toContain("**");
      expect(excerpt).not.toContain("`");
      expect(excerpt.length).toBeLessThanOrEqual(320);
    }
  );

  it.prop(
    "estimateResearchRunCostCents prefers positive costUsd, computes bounded token estimates when agy reports 0, and falls back only when tokens are 0",
    {
      fallback: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 800 }))
      ),
      inTok: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ minimum: 10_000, maximum: 500_000 })
        )
      ),
      outTok: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5000, maximum: 150_000 }))
      ),
      repCents: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 900 }))
      ),
    },
    ({ fallback, inTok, outTok, repCents }) => {
      expect(
        estimateResearchRunCostCents(
          repCents / 100,
          inTok,
          outTok,
          0,
          inTok + outTok,
          fallback
        )
      ).toBe(repCents);
      const tokenEst = estimateResearchRunCostCents(
        0,
        inTok,
        outTok,
        0,
        inTok + outTok,
        fallback
      );
      expect(tokenEst).toBeGreaterThanOrEqual(1);
      expect(tokenEst).toBeLessThanOrEqual(fallback * 4);
      const totalOnlyEst = estimateResearchRunCostCents(
        0,
        0,
        0,
        0,
        inTok + outTok,
        fallback
      );
      expect(totalOnlyEst).toBeGreaterThanOrEqual(1);
      expect(totalOnlyEst).toBeLessThanOrEqual(fallback * 4);
      expect(estimateResearchRunCostCents(0, 0, 0, 0, 0, fallback)).toBe(
        fallback
      );
    }
  );

  it.prop(
    "Mission Control pure-Lion Report Inspector renders markdown pipe tables as ui/table and inline links as ui/link without raw markdown brackets",
    { colName: slugWordArb, paperSlug: slugWordArb },
    ({ colName, paperSlug }) => {
      const md = [
        `# ${paperSlug} Report`,
        "",
        `Primary paper: [${paperSlug} paper](https://arxiv.org/abs/2610.17184) evaluated cleanly.`,
        "",
        `| ${colName} | Score |`,
        "|---|---|",
        "| alpha | 12/12 |",
      ].join("\n");
      const snap = {
        branches: { researchBranches: [], workerBranches: [] },
        budget: {
          dailyCapCents: 1200,
          dateCompact: "20261205",
          spentTodayCents: 100,
          spentWeekCents: 100,
          weeklyCapCents: 10_000,
        },
        claimableCount: 0,
        frictionEvents: [],
        frontier: {
          coveredNiches: 1,
          domains: ["ai_agents_neurosymbolic"],
          levels: ["system"],
          rows: [
            {
              counts: { system: 1 },
              domain: "ai_agents_neurosymbolic",
              total: 1,
            },
          ],
          totalNiches: 1,
          uncoveredNiches: 0,
        },
        inboxItems: [],
        liveWorkers: [],
        mergeItems: [],
        processes: [],
        researchRuns: [
          {
            branchName: `research/auto/20261205-${paperSlug}`,
            candidatesCount: 4,
            changedFiles: [],
            closedObligationsCount: 3,
            commitSha: "abc1234",
            completedAt: "2026-12-05T12:00:00.000Z",
            costCents: 112,
            costUsd: 0,
            domain: "ai_agents_neurosymbolic",
            error: undefined,
            externalPublishersCount: 3,
            failingGates: [],
            id: `20261205-${paperSlug}`,
            leadId: "inbox-1",
            level: "system",
            liveCapProbesCount: 5,
            ok: true,
            passedCount: 12,
            repairAttempted: false,
            reportMarkdown: md,
            slug: paperSlug,
            title: `${paperSlug} Title`,
            tokens: 447_455,
            totalCount: 12,
            turns: 20,
            url: "https://arxiv.org/abs/2610.17184",
            verdictSummary: "Adopt safely.",
            wipSaved: false,
          },
        ],
        roadmap: [],
        roadmapLoaded: true,
        scopeLocks: [],
        scoutLeads: [],
        storePath: "/tmp/test.sqlite",
        tasks: [],
        telemetry: [],
        updatedAt: "2026-12-05T12:00:00.000Z",
        workerRuns: [],
      };
      const base = createDefaultOpsUiState();
      const tree = buildOpsDashboardUi(
        snap,
        {
          ...base,
          activeTab: "researchers",
          selectedResearchRunId: `20261205-${paperSlug}`,
        },
        []
      );
      const json = JSON.stringify(tree);
      expect(json).toContain(`"$ui":"table"`);
      expect(json).toContain(`"label":"${colName}"`);
      expect(json).toContain(`"$ui":"link"`);
      expect(json).toContain(`"href":"https://arxiv.org/abs/2610.17184"`);
      expect(json).not.toContain("](https://arxiv.org/abs/2610.17184)");
      expect(json).toContain("Open Source Paper");
    }
  );

  it.effect.prop(
    "GitHub repo normalization, title cleaning, hydration, and GitHub-aware deep research prompts avoid github-* slugs and arXiv naming leaks",
    {
      owner: slugWordArb,
      repo: slugWordArb,
    },
    ({ owner, repo }) =>
      Effect.promise(async () => {
        const url = `https://github.com/${owner}/${repo}/tree/main/skills?tab=readme#top`;
        expect(extractGitHubRepoFromUrl(url)).toBe(`${owner}/${repo}`);
        expect(
          extractGitHubRepoFromUrl(`https://github.com/${owner}/${repo}.git`)
        ).toBe(`${owner}/${repo}`);
        expect(extractGitHubRepoFromUrl("https://github.com/trending")).toBe(
          ""
        );

        const rawTitle = `GitHub - ${owner}/${repo}: Making UI things with agents. · GitHub`;
        const cleaned = cleanSourceTitle(rawTitle, `${owner}/${repo}`);
        expect(cleaned).toBe(`${owner}/${repo}: Making UI things with agents.`);
        expect(cleaned).not.toContain("GitHub -");
        expect(cleaned).not.toContain("· GitHub");

        const slug = deriveResearchSlug(
          rawTitle,
          `https://github.com/${owner}/${repo}`,
          "inbox-1"
        );
        expect(slug).toBe(`${owner}-${repo}`);
        expect(slug.startsWith("github-")).toBe(false);
        expect(
          assertBranchIsolatedSafety(`research/auto/20261205-${slug}`, false)
        ).toBe(true);

        const mockFetch = ((
          input: string | URL | Request
        ): Promise<Response> => {
          const u = String(input);
          if (u.includes(`api.github.com/repos/${owner}/${repo}`)) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  default_branch: "main",
                  description:
                    "Design system skills for component canvas and motion accessibility",
                  full_name: `${owner}/${repo}`,
                  owner: { login: owner },
                  pushed_at: "2026-12-01T10:00:00Z",
                  topics: ["ui", "design-system", "accessibility"],
                }),
                { status: 200 }
              )
            );
          }
          return Promise.resolve(new Response("", { status: 404 }));
        }) as typeof fetch;

        const meta = await hydrateResearchLeadMetadata(
          `https://github.com/${owner}/${repo}`,
          "",
          "pl_compilers",
          "system",
          mockFetch
        );
        expect(meta.githubRepo).toBe(`${owner}/${repo}`);
        expect(meta.defaultBranch).toBe("main");
        expect(meta.slug).toBe(`${owner}-${repo}`);
        expect(meta.title).toBe(
          `${owner}/${repo}: Design system skills for component canvas and motion accessibility`
        );
        expect(meta.domain).toBe("hci_ux_end_user");
        expect(
          inferDomainFromText(
            `${owner}/${repo}: Making things with agents.`,
            "pl_compilers"
          )
        ).toBe("ai_agents_neurosymbolic");

        const prefix = deriveShortPrefixFromSlug(meta.slug);
        const prompt = buildAutonomousResearchPrompt(
          meta,
          prefix,
          "20261205",
          "Existing runs: nonstop-research",
          [
            `research/sources/${prefix}-repo-readme.txt`,
            `research/sources/${prefix}-repo-tree.txt`,
          ],
          "",
          ""
        );
        expect(prompt).toContain("GITHUB REPOSITORY COMPLETENESS RULE");
        expect(prompt).toContain(`${prefix}-repo-tree.txt`);
        expect(prompt).toContain("packages/rex");
        expect(prompt).toContain("ultracite check");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "Mission Control renders >14KB reports untruncated with Open GitHub Repo and gates #merge enqueue behind 12/12 passing audits",
    {
      owner: slugWordArb,
      repo: slugWordArb,
      tailMarker: slugWordArb,
    },
    ({ owner, repo, tailMarker }) => {
      const slug = `${owner}-${repo}`;
      const longBody = [
        `# ${owner}/${repo} Report`,
        "",
        "## Findings",
        "",
        ...Array.from(
          { length: 120 },
          (_, i) => `- Finding #${i}: ${"detail ".repeat(18)}`
        ),
        "",
        `#### Final Tail Section ${tailMarker}`,
        "",
        `Tail marker preserved: ${tailMarker}`,
      ].join("\n");
      expect(longBody.length).toBeGreaterThan(15_000);
      expect(longBody.length).toBeLessThan(64_000);

      const passingBranch = `research/auto/20261205-${slug}`;
      const unauditedBranch = `research/auto/20261204-digest-${repo}`;
      const snap = {
        branches: {
          researchBranches: [passingBranch, unauditedBranch],
          workerBranches: [],
        },
        budget: {
          dailyCapCents: 1200,
          dateCompact: "20261205",
          spentTodayCents: 100,
          spentWeekCents: 100,
          weeklyCapCents: 10_000,
        },
        claimableCount: 0,
        frictionEvents: [],
        frontier: {
          coveredNiches: 1,
          domains: ["hci_ux_end_user"],
          levels: ["ux_pattern"],
          rows: [
            {
              counts: { ux_pattern: 1 },
              domain: "hci_ux_end_user",
              total: 1,
            },
          ],
          totalNiches: 1,
          uncoveredNiches: 0,
        },
        inboxItems: [],
        liveWorkers: [],
        mergeItems: [],
        processes: [],
        researchRuns: [
          {
            branchName: passingBranch,
            candidatesCount: 5,
            changedFiles: [],
            closedObligationsCount: 4,
            commitSha: "def5678",
            completedAt: "2026-12-05T12:00:00.000Z",
            costCents: 200,
            costUsd: 0,
            domain: "hci_ux_end_user",
            error: undefined,
            externalPublishersCount: 4,
            failingGates: [],
            id: `20261205-${slug}`,
            leadId: "inbox-2",
            level: "ux_pattern",
            liveCapProbesCount: 6,
            ok: true,
            passedCount: 12,
            repairAttempted: false,
            reportMarkdown: longBody,
            slug,
            title: `${owner}/${repo}: Design skills`,
            tokens: 200_000,
            totalCount: 12,
            turns: 18,
            url: `https://github.com/${owner}/${repo}`,
            verdictSummary: "Adopt selectively.",
            wipSaved: false,
          },
        ],
        roadmap: [],
        roadmapLoaded: true,
        scopeLocks: [],
        scoutLeads: [],
        storePath: "/tmp/test.sqlite",
        tasks: [],
        telemetry: [],
        updatedAt: "2026-12-05T12:00:00.000Z",
        workerRuns: [],
      };
      const base = createDefaultOpsUiState();
      const researchersTree = buildOpsDashboardUi(
        snap,
        {
          ...base,
          activeTab: "researchers",
          selectedResearchRunId: `20261205-${slug}`,
        },
        []
      );
      const rJson = JSON.stringify(researchersTree);
      expect(rJson).toContain(`Tail marker preserved: ${tailMarker}`);
      expect(rJson).toContain("Open GitHub Repo");
      expect(rJson).toContain("HCI / UX &amp; End-User".replace("&amp;", "&"));
      expect(rJson).not.toContain("ops-rr-truncated-note");

      const mergeTree = buildOpsDashboardUi(
        snap,
        { ...base, activeTab: "merge" },
        []
      );
      const mJson = JSON.stringify(mergeTree);
      expect(mJson).toContain(`"id":"rb-mq-${passingBranch}"`);
      expect(mJson).not.toContain(`"id":"rb-mq-${unauditedBranch}"`);
      expect(mJson).toContain(`"id":"rb-gate-${unauditedBranch}"`);
      expect(mJson).toContain("Audit required");
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "findUnrelatedModifiedResearchFiles flags prior-run mutations while allowing current-run paths, and --deep-review enables adversarial review",
    {
      otherSlug: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SLUG_PAIR_RE))
      ),
      prefix: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SHORT_PREFIX_RE))
      ),
      slug: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SLUG_PAIR_RE))
      ),
    },
    ({ otherSlug, prefix, slug }) => {
      if (otherSlug === slug || otherSlug.includes(prefix)) {
        return;
      }
      const paths = [
        `research/steps/20261205-1531581-${prefix}-frame.json`,
        `research/notes/20261205-1531582-${prefix}-sources.json`,
        `research/sources/${prefix}-readme.txt`,
        `research/runs/${slug}/report.md`,
        "research/steps/106-eg-frame.json",
        `research/runs/${otherSlug}/report.md`,
        "research/README.md",
      ];
      const flagged = findUnrelatedModifiedResearchFiles(paths, slug, prefix);
      expect(flagged).toContain("research/steps/106-eg-frame.json");
      expect(flagged).toContain(`research/runs/${otherSlug}/report.md`);
      expect(flagged).not.toContain(
        `research/steps/20261205-1531581-${prefix}-frame.json`
      );
      expect(flagged).not.toContain(`research/runs/${slug}/report.md`);
      expect(flagged).not.toContain("research/README.md");

      const parsed = parseRunnerArgs([
        "execute",
        "--url",
        `https://github.com/org/${slug}`,
        "--deep-review",
        "--dry-run",
      ]);
      expect(parsed.command).toBe("execute");
      expect(parsed.deepReview).toBe(true);

      const prompt = buildAdversarialReviewPrompt(
        {
          abstract: "",
          arxivId: "",
          authors: "",
          categories: "",
          domain: "ai_agents_neurosymbolic",
          htmlUrl: `https://github.com/org/${slug}`,
          level: "system",
          publishedCompact: "20261205",
          slug,
          title: slug,
          url: `https://github.com/org/${slug}`,
        },
        prefix
      );
      expect(prompt).toContain(`research/runs/${slug}/report.md`);
      expect(prompt).toContain("NEVER modify pre-existing files");
    },
    { arbitrary: { runs: 40 } }
  );
});
