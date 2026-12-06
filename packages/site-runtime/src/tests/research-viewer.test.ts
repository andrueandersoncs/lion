import { describe, expect, it } from "@effect/vitest";
import { createUiSession } from "@lionlang/ui/session";
import type { UiNode } from "@lionlang/ui/types";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyResearchTopic,
  cleanInlineMarkdown,
  parseMarkdownReport,
  parseReadmeRunsTable,
  RESEARCH_TOPICS,
  type ResearchTopic,
} from "../research-markdown.ts";
import {
  buildResearchPageHtml,
  buildResearchViewerProgram,
  type ResearchCandidateEntry,
  type ResearchCorpus,
  type ResearchRunEntry,
  type RunStatusBucket,
} from "../research-viewer.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const safeWord = Arbitrary.map(
  Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))),
  (w) => w
);

const slugArb = Arbitrary.map(
  Arbitrary.all([safeWord, safeWord]),
  ([a, b]) => `${a}-${b}`
);

const sentenceArb = Arbitrary.map(
  Arbitrary.array(safeWord, { maxLength: 6, minLength: 2 }),
  (words) => words.join(" ")
);

const topicArb = Arbitrary.map(
  int(0, RESEARCH_TOPICS.length - 1),
  (idx) => RESEARCH_TOPICS[idx] as ResearchTopic
);

const STATUS_BUCKETS: readonly RunStatusBucket[] = [
  "roadmap",
  "built",
  "analysis",
];

const statusArb = Arbitrary.map(
  int(0, STATUS_BUCKETS.length - 1),
  (idx) => STATUS_BUCKETS[idx] as RunStatusBucket
);

const VERDICTS = [
  "Lion does this already",
  "worth adopting",
  "worth adopting in part",
  "defer (high complexity)",
] as const;

const verdictArb = Arbitrary.map(
  int(0, VERDICTS.length - 1),
  (idx) => VERDICTS[idx] as string
);

const isUiNodeValue = (value: unknown): value is UiNode =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as Record<string, unknown>).$ui === "string";

const findNodes = (
  node: UiNode,
  predicate: (n: UiNode) => boolean,
  out: UiNode[] = []
): UiNode[] => {
  if (predicate(node)) {
    out.push(node);
  }
  for (const child of node.children) {
    if (isUiNodeValue(child)) {
      findNodes(child, predicate, out);
    }
  }
  return out;
};

const toneForVerdict = (
  verdict: string,
  toBuild: boolean
): "accent" | "ok" | "warn" => {
  if (verdict === "Lion does this already") {
    return "ok";
  }
  return toBuild ? "accent" : "warn";
};

const badgeForCounts = (
  toBuildCount: number,
  builtCount: number
): {
  readonly badgeLabel: string;
  readonly badgeTone: "accent" | "muted" | "ok";
} => {
  if (toBuildCount > 0) {
    return { badgeLabel: `${toBuildCount} to build`, badgeTone: "accent" };
  }
  if (builtCount > 0) {
    return { badgeLabel: `${builtCount} built`, badgeTone: "ok" };
  }
  return { badgeLabel: "analysis", badgeTone: "muted" };
};

const syntheticCorpusArb = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.all([
      slugArb,
      topicArb,
      statusArb,
      sentenceArb,
      sentenceArb,
      int(0, 3),
      verdictArb,
    ]),
    { maxLength: 6, minLength: 2 }
  ),
  (rawEntries): ResearchCorpus => {
    const runs: ResearchRunEntry[] = [];
    const candidates: ResearchCandidateEntry[] = [];
    const seen = new Set<string>();

    rawEntries.forEach(
      ([baseSlug, topic, statusBucket, titleWords, bodyWords, candN, v], i) => {
        const id = seen.has(baseSlug) ? `${baseSlug}-${i}` : baseSlug;
        seen.add(id);
        const title = `Run ${titleWords}`;
        const date = `2026-12-${String((i % 28) + 1).padStart(2, "0")}`;
        const steps = `${String(i + 1).padStart(2, "0")}-step`;
        const runCands: ResearchCandidateEntry[] = [];
        for (let c = 0; c < candN; c += 1) {
          const cid = `${id}-cand-${c}`;
          const cTitle = `Candidate ${c} for ${titleWords}`;
          const toBuild =
            v === "worth adopting" || v === "worth adopting in part";
          const cand: ResearchCandidateEntry = {
            caveats: [],
            gates: [],
            id: cid,
            liveProbeIds: [],
            passedReason: "",
            precedents: [],
            rank: toBuild ? c + 1 : null,
            runId: id,
            searchText: `${cid} ${id} ${cTitle} ${v}`.toLowerCase(),
            stage: toBuild ? 1 : null,
            title: cTitle,
            toBuild,
            verdict: v,
            verdictTone: toneForVerdict(v, toBuild),
            verificationLabel: "Snapshot",
            verificationTone: "muted",
          };
          runCands.push(cand);
          candidates.push(cand);
        }

        const builtCount = runCands.filter(
          (c) => c.verdict === "Lion does this already"
        ).length;
        const toBuildCount = runCands.filter((c) => c.toBuild).length;
        const deferredCount = runCands.length - builtCount - toBuildCount;
        const sections = [
          {
            blocks: [{ kind: "paragraph" as const, text: bodyWords }],
            title: "Findings",
          },
        ];

        const { badgeLabel, badgeTone } = badgeForCounts(
          toBuildCount,
          builtCount
        );
        runs.push({
          badgeLabel,
          badgeTone,
          baseline: "core@0.25.0",
          builtCount,
          candidateCount: runCands.length,
          date,
          deferredCount,
          hasPageJson: i % 2 === 0,
          id,
          liveProbeCount: 0,
          liveVerifiedCandidates: 0,
          question: `What does ${titleWords} prove?`,
          readMinutes: 2,
          searchText: [
            id,
            title,
            date,
            topic,
            bodyWords,
            ...runCands.map((c) => `${c.id} ${c.title} ${c.verdict}`),
          ]
            .join(" ")
            .toLowerCase(),
          sectionCount: sections.length,
          sections,
          sortOrder: i,
          sourcesNote: "Primary probes",
          statusBucket,
          steps,
          summary: bodyWords,
          supplementary: [],
          title,
          toBuildCount,
          topic,
          wordCount: bodyWords.split(" ").length,
        });
      }
    );

    return {
      candidates,
      claimCount: runs.length * 10,
      contradictionCount: 0,
      liveProbeCount: 0,
      runs,
      sourceCount: runs.length * 3,
      stepCount: runs.length * 2,
      totalBuiltCandidates: candidates.filter(
        (c) => c.verdict === "Lion does this already"
      ).length,
      totalDeferredCandidates: candidates.filter((c) =>
        c.verdict.startsWith("defer")
      ).length,
      totalToBuildCandidates: candidates.filter((c) => c.toBuild).length,
      totalUniqueCandidates: candidates.length,
    };
  }
);

describe("research markdown parser properties", () => {
  it.prop(
    "preserves structured sections, bold-lead lists, pipe tables, code blocks, and quotes while stripping raw markdown noise",
    {
      codeLine: sentenceArb,
      colA: safeWord,
      colB: safeWord,
      itemBody: sentenceArb,
      itemLabel: safeWord,
      para: sentenceArb,
      quoteText: sentenceArb,
      secTitle: sentenceArb,
      title: sentenceArb,
    },
    ({
      codeLine,
      colA,
      colB,
      itemBody,
      itemLabel,
      para,
      quoteText,
      secTitle,
      title,
    }) => {
      const md = [
        `# ${title}`,
        "",
        `**Question:** *What about [${secTitle}](https://example.com)?*`,
        "",
        `## ${secTitle}`,
        "",
        `This explains **${para}** with \`code_id\`.`,
        "",
        `- **${itemLabel}:** ${itemBody}`,
        `- **${colA}:**`,
        `  1. ${para}`,
        "",
        `| ${colA} | ${colB} |`,
        "| --- | --- |",
        `| ${para} | ${itemBody} |`,
        "",
        "```json",
        codeLine,
        "```",
        "",
        `> ${quoteText}`,
      ].join("\n");

      const parsed = parseMarkdownReport(md);
      expect(parsed.title).toBe(title);
      expect(parsed.question).toBe(`What about ${secTitle}?`);
      expect(parsed.sections.length).toBe(1);

      const blocks = parsed.sections[0]?.blocks ?? [];
      const kinds = blocks.map((b) => b.kind);
      expect(kinds).toEqual(["paragraph", "list", "table", "code", "quote"]);

      const paraBlock = blocks[0];
      if (paraBlock?.kind === "paragraph") {
        expect(paraBlock.text).not.toContain("**");
        expect(paraBlock.text).not.toContain("`");
        expect(paraBlock.text).toContain(para);
      }

      const listBlock = blocks[1];
      if (listBlock?.kind === "list") {
        expect(listBlock.items[0]).toEqual({
          depth: 0,
          isBoldLead: true,
          marker: "•",
          subtitle: itemBody,
          title: itemLabel,
        });
        expect(listBlock.items[1]).toEqual({
          depth: 0,
          isBoldLead: true,
          marker: "•",
          subtitle: "",
          title: `${colA}:`,
        });
        expect(listBlock.items[2]).toEqual({
          depth: 1,
          isBoldLead: false,
          marker: "1.",
          subtitle: "",
          title: para,
        });
      }

      const tableBlock = blocks[2];
      if (tableBlock?.kind === "table") {
        expect(tableBlock.columns).toEqual([colA, colB]);
        expect(tableBlock.rows).toEqual([[para, itemBody]]);
      }

      expect(parsed.wordCount).toBe(parsed.plainText.split(" ").length);
    }
  );

  it.prop(
    "round-trips every run entry in research/README.md table format",
    {
      entries: Arbitrary.array(
        Arbitrary.all([slugArb, int(1, 28), safeWord, sentenceArb]),
        { maxLength: 8, minLength: 1 }
      ),
    },
    ({ entries }) => {
      const unique = new Map<
        string,
        { date: string; question: string; steps: string }
      >();
      const lines = ["| Run | Steps | Question |", "|---|---|---|"];
      for (const [slug, day, stepTag, question] of entries) {
        const date = `2026-12-${String(day).padStart(2, "0")}`;
        const steps = `01-${stepTag}-*`;
        unique.set(slug, { date, question, steps });
        lines.push(`| \`${slug}\` (${date}) | \`${steps}\` | ${question} |`);
      }

      const table = parseReadmeRunsTable(lines.join("\n"));
      expect(table.size).toBe(unique.size);
      for (const [id, expected] of unique) {
        const got = table.get(id);
        expect(got).toEqual({ ...expected, id });
      }
    }
  );

  it.prop(
    "cleanInlineMarkdown strips links and bold markers while classifyResearchTopic always returns a known topic",
    { label: safeWord, slug: slugArb, text: sentenceArb },
    ({ label, slug, text }) => {
      const cleaned = cleanInlineMarkdown(
        `**${label}** via [${text}](https://lionlang.dev/${slug})`
      );
      expect(cleaned).toBe(`${label} via ${text}`);
      expect(RESEARCH_TOPICS).toContain(classifyResearchTopic(slug, text));
    }
  );
});

describe("Lion UI research runs viewer properties", () => {
  it.effect.prop(
    "evaluates, passes formal UI/UX verification, and matches independent search & filter models",
    {
      corpus: syntheticCorpusArb,
      pickIdx: int(0, 10),
      topicPick: topicArb,
    },
    ({ corpus, pickIdx, topicPick }) =>
      Effect.gen(function* () {
        const program = buildResearchViewerProgram(corpus);
        const session = createUiSession();
        const initial = yield* session.load(program);
        expect(isUiNodeValue(initial)).toBe(true);
        const initialTree = initial as UiNode;

        const verifyRes = yield* verifyUiTree(initialTree, {
          id: "prop-research-viewer",
          title: "Lion Research Runs",
        });
        expect(verifyRes.hardPassed).toBe(true);
        expect(verifyRes.violations).toEqual([]);

        // Dispatch actual onChange/onSelect props from the rendered tree so
        // unquoted action expressions fail this property immediately.
        const searchInput = findNodes(
          initialTree,
          (n) => n.$ui === "input" && n.props.key === "rv-search-input"
        )[0];
        const topicSelect = findNodes(
          initialTree,
          (n) => n.$ui === "select" && n.props.key === "rv-topic-select"
        )[0];
        const tabsNode = findNodes(
          initialTree,
          (n) => n.$ui === "tabs" && n.props.key === "rv-reader-tabs"
        )[0];
        expect(searchInput?.props.onChange).toBeDefined();
        expect(topicSelect?.props.onChange).toBeDefined();
        expect(tabsNode?.props.onChange).toBeDefined();

        // Switch tabs via rendered tabs onChange action
        for (const tabId of ["candidates", "roadmap", "report"]) {
          const tabbed = yield* session.dispatch(
            tabsNode?.props.onChange,
            tabId
          );
          expect(isUiNodeValue(tabbed)).toBe(true);
        }

        // Independent model check for multi-term search via rendered search onChange
        const target = corpus.runs[
          pickIdx % corpus.runs.length
        ] as ResearchRunEntry;
        const queryTokens = target.title
          .toLowerCase()
          .split(" ")
          .filter((t) => t.length > 0)
          .slice(0, 2);
        const queryStr = queryTokens.join(" ");
        const expectedMatches = new Set(
          corpus.runs
            .filter((r) =>
              queryTokens.every((tok) => r.searchText.includes(tok))
            )
            .map((r) => r.id)
        );

        const afterSearch = (yield* session.dispatch(
          searchInput?.props.onChange,
          queryStr
        )) as UiNode;
        const listNodes = findNodes(
          afterSearch,
          (n) => n.$ui === "list" && n.props.key === "rv-runs-list"
        );
        const renderedIds = new Set(
          (
            (listNodes[0]?.props.items as
              | readonly { id: string }[]
              | undefined) ?? []
          ).map((it) => it.id)
        );
        expect(renderedIds).toEqual(expectedMatches);

        // Reset query and verify topic filter via rendered select onChange
        yield* session.dispatch(searchInput?.props.onChange, "");
        const afterTopic = (yield* session.dispatch(
          topicSelect?.props.onChange,
          topicPick
        )) as UiNode;
        const expectedByTopic = new Set(
          corpus.runs.filter((r) => r.topic === topicPick).map((r) => r.id)
        );
        const topicListNodes = findNodes(
          afterTopic,
          (n) => n.$ui === "list" && n.props.key === "rv-runs-list"
        );
        const renderedTopicIds = new Set(
          (
            (topicListNodes[0]?.props.items as
              | readonly { id: string }[]
              | undefined) ?? []
          ).map((it) => it.id)
        );
        expect(renderedTopicIds).toEqual(expectedByTopic);

        // Generated HTML embeds the program safely and carries the runtime script
        const html = buildResearchPageHtml({
          corpus,
          css: "",
          program,
          verification: {
            passed: verifyRes.hardPassed,
            skillLabel: "unified-craft",
            violationCount: verifyRes.violations.length,
          },
        });
        expect(html).toContain("lion-artifact-runtime.js");
        expect(html).toContain("./artifacts/capability-atlas.html");
        expect(html).toContain('data-lion-ui-verified="true"');
        expect(html).toContain(target.id);
      }),
    { arbitrary: { runs: 15 } }
  );
});
