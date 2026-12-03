/**
 * Lion Research Runs Viewer generator (`docs/research.html`).
 *
 * Replays `research/steps/*.json` directly in memory via `@lionlang/core` to
 * extract live, derived verdicts, stages, ranks, caveats, gates, and precedents
 * for every evaluated candidate, merges them with `research/README.md` and
 * every `research/runs/<slug>/report.md` (plus supplementary `.md` notes), and
 * emits a single live, interactive, formally verifiable `@lionlang/ui` JSON
 * program hosted on `lionlang.dev/research.html`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import type { PublicArtifactVerificationBadge } from "@lionlang/ui/artifact";
import { Effect } from "effect";
import {
  buildLiveProbesStepProgram,
  evaluateLiveCapabilityProbes,
  type LiveCapabilityProbeReport,
} from "./research-live-probes.ts";
import {
  classifyResearchTopic,
  cleanInlineMarkdown,
  parseMarkdownReport,
  parseReadmeRunsTable,
  RESEARCH_TOPICS,
  type ResearchSection,
  type ResearchTopic,
  stripEmoji,
} from "./research-markdown.ts";
import { GITHUB_REPO_URL } from "./site-catalog.ts";

export interface ResearchCandidateEntry {
  readonly caveats: readonly string[];
  readonly gates: readonly string[];
  readonly id: string;
  readonly liveProbeIds: readonly string[];
  readonly passedReason: string;
  readonly precedents: readonly string[];
  readonly rank: number | null;
  readonly runId: string;
  readonly searchText: string;
  readonly stage: number | null;
  readonly title: string;
  readonly toBuild: boolean;
  readonly verdict: string;
  readonly verdictTone: "accent" | "error" | "muted" | "ok" | "warn";
  readonly verificationLabel: string;
  readonly verificationTone: "accent" | "error" | "muted" | "ok";
}

export interface ResearchSupplementaryDoc {
  readonly fileName: string;
  readonly sections: readonly ResearchSection[];
  readonly title: string;
}

export type RunStatusBucket = "analysis" | "built" | "roadmap";

export interface ResearchRunEntry {
  readonly badgeLabel: string;
  readonly badgeTone: "accent" | "muted" | "ok" | "warn";
  readonly baseline: string;
  readonly builtCount: number;
  readonly candidateCount: number;
  readonly date: string;
  readonly deferredCount: number;
  readonly hasPageJson: boolean;
  readonly id: string;
  readonly liveProbeCount: number;
  readonly liveVerifiedCandidates: number;
  readonly question: string;
  readonly readMinutes: number;
  readonly searchText: string;
  readonly sectionCount: number;
  readonly sections: readonly ResearchSection[];
  readonly sortOrder: number;
  readonly sourcesNote: string;
  readonly statusBucket: RunStatusBucket;
  readonly steps: string;
  readonly summary: string;
  readonly supplementary: readonly ResearchSupplementaryDoc[];
  readonly title: string;
  readonly toBuildCount: number;
  readonly topic: ResearchTopic;
  readonly wordCount: number;
}

export interface ResearchCorpus {
  readonly candidates: readonly ResearchCandidateEntry[];
  readonly claimCount: number;
  readonly contradictionCount: number;
  readonly liveProbeCount: number;
  readonly runs: readonly ResearchRunEntry[];
  readonly sourceCount: number;
  readonly stepCount: number;
  readonly totalBuiltCandidates: number;
  readonly totalDeferredCandidates: number;
  readonly totalToBuildCandidates: number;
  readonly totalUniqueCandidates: number;
}

const VERDICT_TONE = (
  verdict: string
): "accent" | "error" | "muted" | "ok" | "warn" => {
  if (verdict === "Lion does this already") {
    return "ok";
  }
  if (verdict === "worth adopting" || verdict === "worth adopting in part") {
    return "accent";
  }
  if (
    verdict === "conflicts with what Lion guarantees" ||
    verdict === "defer (breaks composability)"
  ) {
    return "error";
  }
  if (verdict.startsWith("defer")) {
    return "warn";
  }
  return "muted";
};

const WHITESPACE_RE = /\s+/g;
const FIRST_NUMBER_RE = /\d+/;
const QUESTION_SPLIT_RE = /(?<=\?)\s+/;
const MD_EXT_RE = /\.md$/;

const shortSummary = (text: string, maxLen = 190): string => {
  const clean = text.replace(WHITESPACE_RE, " ").trim();
  if (clean.length <= maxLen) {
    return clean;
  }
  const cut = clean.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
};

const extractFirstStepNumber = (steps: string): number => {
  const match = steps.match(FIRST_NUMBER_RE);
  return match ? Number.parseInt(match[0], 10) : 0;
};

const humanizeSlug = (slug: string): string =>
  slug
    .split("-")
    .map((part) => (part ? `${part[0]?.toUpperCase()}${part.slice(1)}` : ""))
    .join(" ");

const replayResearchDatabase = async (
  repository: string
): Promise<{
  readonly db: LogicDatabase;
  readonly liveReport: LiveCapabilityProbeReport;
  readonly stepCount: number;
}> => {
  const stepsDir = join(repository, "research/steps");
  const stepFiles = readdirSync(stepsDir)
    .filter((file) => file.endsWith(".json") && !file.endsWith(".src.json"))
    .sort();
  const db = new LogicDatabase();
  for (const file of stepFiles) {
    const program = JSON.parse(
      readFileSync(join(stepsDir, file), "utf8")
    ) as unknown;
    await Effect.runPromise(run(program as never, stdlib, { database: db }));
  }
  const liveReport = await evaluateLiveCapabilityProbes(repository);
  if (liveReport.failedCount > 0) {
    const details = liveReport.results
      .filter((r) => !r.ok)
      .map((r) => `${r.file}::${r.id}: ${r.error ?? "failed"}`)
      .join("; ");
    throw new Error(
      `Live capability probes failed (${liveReport.failedCount}): ${details}`
    );
  }
  if (
    liveReport.duplicateFeatures.length > 0 ||
    liveReport.duplicateIds.length > 0
  ) {
    throw new Error(
      `Duplicate live capability probes found (features: ${liveReport.duplicateFeatures.join(", ") || "none"}; ids: ${liveReport.duplicateIds.join(", ") || "none"}).`
    );
  }
  const liveProgram = buildLiveProbesStepProgram(liveReport);
  await Effect.runPromise(run(liveProgram as never, stdlib, { database: db }));
  return { db, liveReport, stepCount: stepFiles.length };
};

interface ResearchModelSnapshot {
  readonly allCandidates: readonly {
    readonly id: string;
    readonly title: string;
  }[];
  readonly caveatRows: readonly {
    readonly c: string;
    readonly feature: string;
    readonly kind: string;
    readonly scope: string;
  }[];
  readonly claimCount: number;
  readonly contradictionRows: readonly { readonly f: string }[];
  readonly gateRows: readonly {
    readonly c: string;
    readonly feature: string;
    readonly how: string;
  }[];
  readonly liveCandidateRows: readonly {
    readonly c: string;
    readonly f: string;
    readonly pid: string;
  }[];
  readonly offersRows: readonly { readonly c: string; readonly f: string }[];
  readonly passedRows: readonly {
    readonly c: string;
    readonly detail: string;
    readonly reason: string;
  }[];
  readonly precedentRows: readonly {
    readonly c: string;
    readonly sys: string;
  }[];
  readonly rankRows: readonly { readonly c: string; readonly p: number }[];
  readonly sourceCount: number;
  readonly stageRows: readonly { readonly c: string; readonly s: number }[];
  readonly toBuildRows: readonly { readonly c: string }[];
  readonly verdictRows: readonly { readonly c: string; readonly v: string }[];
  readonly weighedRows: readonly { readonly c: string; readonly r: string }[];
}

const queryModelSnapshot = (
  db: LogicDatabase
): Promise<ResearchModelSnapshot> =>
  Effect.runPromise(
    run(
      {
        allCandidates: ["query", ["candidate", "?id", "?title"]],
        caveatRows: [
          "query",
          ["typed_caveat", "?c", "?feature", "?kind", "?scope", "?_"],
        ],
        claimCount: [
          "array/length",
          ["find", "?id", ["claim", "?id", "?_", "?_", "?_"]],
        ],
        contradictionRows: ["query", ["probe_contradiction", "?f"]],
        gateRows: ["query", ["needs_gate", "?c", "?feature", "?how"]],
        liveCandidateRows: [
          "query",
          [
            "and",
            ["offers", "?c", "?f"],
            ["live_lion_has", "?f", "?_", "?pid"],
          ],
        ],
        offersRows: ["query", ["offers", "?c", "?f"]],
        passedRows: ["query", ["passed_over", "?c", "?reason", "?detail"]],
        precedentRows: ["query", ["precedent", "?c", "?_", "?sys"]],
        rankRows: ["query", ["rank", "?c", "?p"]],
        sourceCount: [
          "array/length",
          ["find", "?s", ["source", "?s", "?_", "?_", "?_", "?_", "?_"]],
        ],
        stageRows: ["query", ["stage", "?c", "?s"]],
        toBuildRows: ["query", ["to_build", "?c"]],
        verdictRows: ["query", ["verdict", "?c", "?v"]],
        weighedRows: ["query", ["weighed_in", "?c", "?r"]],
      } as never,
      stdlib,
      { database: db }
    )
  ) as Promise<ResearchModelSnapshot>;

const groupSetByKey = <T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  valOf: (row: T) => string
): Map<string, Set<string>> => {
  const map = new Map<string, Set<string>>();
  for (const row of rows) {
    const k = keyOf(row);
    const bucket = map.get(k) ?? new Set<string>();
    bucket.add(valOf(row));
    map.set(k, bucket);
  }
  return map;
};

const minNumByKey = <T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  valOf: (row: T) => number
): Map<string, number> => {
  const map = new Map<string, number>();
  for (const row of rows) {
    const k = keyOf(row);
    const v = Number(valOf(row));
    const prev = map.get(k);
    if (prev === undefined || v < prev) {
      map.set(k, v);
    }
  }
  return map;
};

const isDeferredVerdict = (verdict: string): boolean =>
  verdict.startsWith("defer") ||
  verdict === "conflicts with what Lion guarantees" ||
  verdict === "has nothing in Lion to work on";

const verdictWeight = (c: ResearchCandidateEntry): number => {
  if (c.toBuild) {
    return 0;
  }
  if (c.verdict === "Lion does this already") {
    return 1;
  }
  if (c.verdict.startsWith("worth adopting")) {
    return 2;
  }
  return 3;
};

const classifyCandidateVerification = (
  offered: readonly string[],
  liveCoveredCount: number,
  contradictionSet: ReadonlySet<string>
): {
  readonly verificationLabel: string;
  readonly verificationTone: "accent" | "error" | "muted" | "ok";
} => {
  if (offered.some((f) => contradictionSet.has(f))) {
    return { verificationLabel: "Disputed", verificationTone: "error" };
  }
  if (offered.length > 0 && liveCoveredCount >= offered.length) {
    return { verificationLabel: "Live @ HEAD", verificationTone: "ok" };
  }
  if (liveCoveredCount > 0) {
    return { verificationLabel: "Partial live", verificationTone: "accent" };
  }
  return { verificationLabel: "Snapshot", verificationTone: "muted" };
};

const indexPassedById = (
  rows: ResearchModelSnapshot["passedRows"]
): Map<string, string> => {
  const passedById = new Map<string, string>();
  for (const row of rows) {
    if (!passedById.has(row.c)) {
      passedById.set(
        row.c,
        typeof row.detail === "string" && row.detail.length > 0
          ? `${row.reason}: ${row.detail}`
          : row.reason
      );
    }
  }
  return passedById;
};

const buildCandidateIndex = (snapshot: ResearchModelSnapshot) => {
  const titleById = new Map(
    snapshot.allCandidates.map((row) => [
      row.id,
      stripEmoji(cleanInlineMarkdown(row.title)),
    ])
  );
  const verdictById = new Map(
    snapshot.verdictRows.map((row) => [row.c, row.v])
  );
  const toBuildSet = new Set(snapshot.toBuildRows.map((row) => row.c));
  const stageById = minNumByKey(
    snapshot.stageRows,
    (r) => r.c,
    (r) => r.s
  );
  const rankById = minNumByKey(
    snapshot.rankRows,
    (r) => r.c,
    (r) => r.p
  );
  const passedById = indexPassedById(snapshot.passedRows);
  const caveatsById = groupSetByKey(
    snapshot.caveatRows,
    (r) => r.c,
    (r) => `${r.kind} (${r.scope}): ${r.feature}`
  );
  const gatesById = groupSetByKey(
    snapshot.gateRows,
    (r) => r.c,
    (r) => `${r.feature} — ${r.how}`
  );
  const precedentsById = groupSetByKey(
    snapshot.precedentRows,
    (r) => r.c,
    (r) => r.sys
  );
  const offersById = groupSetByKey(
    snapshot.offersRows,
    (r) => r.c,
    (r) => r.f
  );
  const liveProbesById = groupSetByKey(
    snapshot.liveCandidateRows,
    (r) => r.c,
    (r) => r.pid
  );
  const liveFeaturesById = groupSetByKey(
    snapshot.liveCandidateRows,
    (r) => r.c,
    (r) => r.f
  );
  const contradictionSet = new Set(snapshot.contradictionRows.map((r) => r.f));

  const candidates: ResearchCandidateEntry[] = [];
  const candidatesByRun = new Map<string, ResearchCandidateEntry[]>();

  for (const row of snapshot.weighedRows) {
    const verdict = verdictById.get(row.c) ?? "recorded";
    const title = titleById.get(row.c) ?? humanizeSlug(row.c);
    const caveats = [...(caveatsById.get(row.c) ?? [])].sort();
    const gates = [...(gatesById.get(row.c) ?? [])].sort();
    const precedents = [...(precedentsById.get(row.c) ?? [])].sort();
    const passedReason = passedById.get(row.c) ?? "";
    const offered = [...(offersById.get(row.c) ?? [])];
    const liveProbeIds = [...(liveProbesById.get(row.c) ?? [])].sort();
    const { verificationLabel, verificationTone } =
      classifyCandidateVerification(
        offered,
        (liveFeaturesById.get(row.c) ?? new Set()).size,
        contradictionSet
      );
    const entry: ResearchCandidateEntry = {
      caveats,
      gates,
      id: row.c,
      liveProbeIds,
      passedReason,
      precedents,
      rank: rankById.get(row.c) ?? null,
      runId: row.r,
      searchText: [
        row.c,
        row.r,
        title,
        verdict,
        verificationLabel,
        passedReason,
        ...liveProbeIds,
        ...caveats,
        ...gates,
        ...precedents,
      ]
        .join(" ")
        .toLowerCase(),
      stage: stageById.get(row.c) ?? null,
      title,
      toBuild: toBuildSet.has(row.c),
      verdict,
      verdictTone: VERDICT_TONE(verdict),
      verificationLabel,
      verificationTone,
    };
    candidates.push(entry);
    const list = candidatesByRun.get(row.r) ?? [];
    list.push(entry);
    candidatesByRun.set(row.r, list);
  }

  candidates.sort((a, b) => {
    const wa = verdictWeight(a) - verdictWeight(b);
    if (wa !== 0) {
      return wa;
    }
    const sa = (a.stage ?? 99) - (b.stage ?? 99);
    if (sa !== 0) {
      return sa;
    }
    const ra = (a.rank ?? 999) - (b.rank ?? 999);
    return ra === 0 ? a.id.localeCompare(b.id) : ra;
  });

  return { candidates, candidatesByRun, toBuildSet, verdictById };
};

const readPageJsonTitle = (pagePath: string): string => {
  if (!existsSync(pagePath)) {
    return "";
  }
  try {
    const pageJson = JSON.parse(readFileSync(pagePath, "utf8")) as {
      readonly title?: string;
    };
    return typeof pageJson.title === "string" && pageJson.title.trim()
      ? stripEmoji(cleanInlineMarkdown(pageJson.title))
      : "";
  } catch {
    return "";
  }
};

const readSupplementaryDocs = (dir: string): ResearchSupplementaryDoc[] => {
  const docs: ResearchSupplementaryDoc[] = [];
  for (const fileName of readdirSync(dir).sort()) {
    if (fileName.endsWith(".md") && fileName !== "report.md") {
      const extraParsed = parseMarkdownReport(
        readFileSync(join(dir, fileName), "utf8"),
        humanizeSlug(fileName.replace(MD_EXT_RE, ""))
      );
      docs.push({
        fileName,
        sections: extraParsed.sections,
        title: extraParsed.title,
      });
    }
  }
  return docs;
};

const classifyRunStatus = (
  builtCount: number,
  toBuildCount: number,
  candidateCount: number
): {
  readonly badgeLabel: string;
  readonly badgeTone: "accent" | "muted" | "ok" | "warn";
  readonly statusBucket: RunStatusBucket;
} => {
  if (toBuildCount > 0 && builtCount > 0) {
    return {
      badgeLabel: `${builtCount} built · ${toBuildCount} open`,
      badgeTone: "accent",
      statusBucket: "roadmap",
    };
  }
  if (toBuildCount > 0) {
    return {
      badgeLabel: `${toBuildCount} to build`,
      badgeTone: "accent",
      statusBucket: "roadmap",
    };
  }
  if (builtCount > 0) {
    return {
      badgeLabel: `${builtCount} built`,
      badgeTone: "ok",
      statusBucket: "built",
    };
  }
  return {
    badgeLabel: candidateCount > 0 ? `${candidateCount} weighed` : "analysis",
    badgeTone: "muted",
    statusBucket: "analysis",
  };
};

const loadRunEntry = (
  runsDir: string,
  slug: string,
  readmeEntry:
    | {
        readonly date: string;
        readonly question: string;
        readonly steps: string;
      }
    | undefined,
  runCandidates: readonly ResearchCandidateEntry[],
  directLiveProbeCount: number
): Omit<ResearchRunEntry, "sortOrder"> => {
  const dir = join(runsDir, slug);
  const reportPath = join(dir, "report.md");
  const pagePath = join(dir, "page.json");
  const hasPageJson = existsSync(pagePath);
  const reportMd = existsSync(reportPath)
    ? readFileSync(reportPath, "utf8")
    : `# ${humanizeSlug(slug)}\n`;
  const parsed = parseMarkdownReport(reportMd, humanizeSlug(slug));
  const title =
    parsed.title || readPageJsonTitle(pagePath) || humanizeSlug(slug);
  const date = readmeEntry?.date ?? "2026-11-17";
  const steps = readmeEntry?.steps ?? slug;
  const question =
    parsed.question ||
    readmeEntry?.question.split(QUESTION_SPLIT_RE)[0] ||
    title;
  const summary = shortSummary(
    readmeEntry?.question || parsed.question || parsed.plainText
  );
  const supplementary = readSupplementaryDocs(dir);
  const builtCount = runCandidates.filter(
    (c) => c.verdict === "Lion does this already"
  ).length;
  const toBuildCount = runCandidates.filter((c) => c.toBuild).length;
  const deferredCount = runCandidates.filter((c) =>
    isDeferredVerdict(c.verdict)
  ).length;
  const liveProbeIdsForRun = new Set<string>();
  for (const c of runCandidates) {
    for (const pid of c.liveProbeIds) {
      liveProbeIdsForRun.add(pid);
    }
  }
  const liveProbeCount = Math.max(
    liveProbeIdsForRun.size,
    directLiveProbeCount
  );
  const liveVerifiedCandidates = runCandidates.filter(
    (c) => c.verificationLabel === "Live @ HEAD"
  ).length;
  const { badgeLabel, badgeTone, statusBucket } = classifyRunStatus(
    builtCount,
    toBuildCount,
    runCandidates.length
  );
  const topic = classifyResearchTopic(slug, `${title} ${summary}`);
  const readMinutes = Math.max(1, Math.round(parsed.wordCount / 220));
  const searchText = [
    slug,
    title,
    date,
    steps,
    topic,
    question,
    summary,
    parsed.plainText,
    liveProbeCount > 0 ? "live head probed" : "snapshot",
    ...runCandidates.map(
      (c) => `${c.id} ${c.title} ${c.verdict} ${c.verificationLabel}`
    ),
    ...supplementary.map((doc) => doc.title),
  ]
    .join(" ")
    .toLowerCase();

  return {
    badgeLabel,
    badgeTone,
    baseline: parsed.baseline,
    builtCount,
    candidateCount: runCandidates.length,
    date,
    deferredCount,
    hasPageJson,
    id: slug,
    liveProbeCount,
    liveVerifiedCandidates,
    question,
    readMinutes,
    searchText,
    sectionCount: parsed.sections.length,
    sections: parsed.sections,
    sourcesNote: parsed.sourcesNote,
    statusBucket,
    steps,
    summary,
    supplementary,
    title,
    toBuildCount,
    topic,
    wordCount: parsed.wordCount,
  };
};

/**
 * Loads the complete Lion research corpus directly from `research/steps/`,
 * `research/probes/capabilities/`, `research/README.md`, and `research/runs/*`.
 */
export const loadResearchCorpus = async (
  repository: string
): Promise<ResearchCorpus> => {
  const { db, liveReport, stepCount } =
    await replayResearchDatabase(repository);
  const snapshot = await queryModelSnapshot(db);
  const { candidates, candidatesByRun, toBuildSet, verdictById } =
    buildCandidateIndex(snapshot);

  const liveProbesByRun = new Map<string, number>();
  for (const probe of liveReport.results) {
    if (probe.ok) {
      liveProbesByRun.set(probe.run, (liveProbesByRun.get(probe.run) ?? 0) + 1);
    }
  }

  const readmeTable = parseReadmeRunsTable(
    readFileSync(join(repository, "research/README.md"), "utf8")
  );
  const runsDir = join(repository, "research/runs");
  const runSlugs = readdirSync(runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const rawRuns = runSlugs.map((slug) =>
    loadRunEntry(
      runsDir,
      slug,
      readmeTable.get(slug),
      candidatesByRun.get(slug) ?? [],
      liveProbesByRun.get(slug) ?? 0
    )
  );

  rawRuns.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) {
      return dateCmp;
    }
    const stepCmp =
      extractFirstStepNumber(b.steps) - extractFirstStepNumber(a.steps);
    return stepCmp === 0 ? a.id.localeCompare(b.id) : stepCmp;
  });

  const runs: ResearchRunEntry[] = rawRuns.map((entry, idx) => ({
    ...entry,
    sortOrder: idx,
  }));

  const uniqueBuilt = [...verdictById.values()].filter(
    (v) => v === "Lion does this already"
  ).length;
  const uniqueDeferred = [...verdictById.values()].filter(
    isDeferredVerdict
  ).length;

  return {
    candidates,
    claimCount: snapshot.claimCount,
    contradictionCount: snapshot.contradictionRows.length,
    liveProbeCount: liveReport.validCount,
    runs,
    sourceCount: snapshot.sourceCount,
    stepCount,
    totalBuiltCandidates: uniqueBuilt,
    totalDeferredCandidates: uniqueDeferred,
    totalToBuildCandidates: toBuildSet.size,
    totalUniqueCandidates: snapshot.allCandidates.length,
  };
};

/**
 * Builds the pure Lion JSON interactive UI program for the Research Runs Viewer.
 *
 * Every filter, search query, sort order, run selection, tab view, candidate
 * table, verdict chart, and structured editorial report section is evaluated
 * live inside Lion's `LogicDatabase` and rendered with `@lionlang/ui`.
 */
export const buildResearchViewerProgram = (
  corpus: ResearchCorpus
): readonly unknown[] => {
  const defaultRunId = corpus.runs[0]?.id ?? "";

  const runMetaFacts = corpus.runs.map((r) => [
    "run_meta",
    r.id,
    r.title,
    r.date,
    r.steps,
    r.topic,
    r.statusBucket,
    r.question,
    r.summary,
    r.badgeLabel,
    r.badgeTone,
    r.candidateCount,
    r.builtCount,
    r.toBuildCount,
    r.deferredCount,
    r.sectionCount,
    r.readMinutes,
    r.hasPageJson,
    r.liveProbeCount,
    r.searchText,
    r.sortOrder,
  ]);

  const runDocFacts = corpus.runs.map((r) => [
    "run_doc",
    r.id,
    r.baseline,
    r.sourcesNote,
    ["quote", r.sections],
    ["quote", r.supplementary],
  ]);

  const candidateFacts = corpus.candidates.map((c) => [
    "candidate_row",
    c.id,
    c.runId,
    c.title,
    c.verdict,
    c.verdictTone,
    c.verificationLabel,
    c.verificationTone,
    ["quote", c.liveProbeIds],
    c.stage === null ? "—" : `Stage ${c.stage}`,
    c.rank === null ? "—" : `#${c.rank}`,
    c.toBuild,
    c.passedReason,
    ["quote", c.caveats],
    ["quote", c.gates],
    ["quote", c.precedents],
    c.searchText,
  ]);

  const topicOptions = [
    { label: "All Topics", value: "all" },
    ...RESEARCH_TOPICS.map((t) => ({ label: t, value: t })),
  ];

  const statusOptions = [
    { label: "All Runs", value: "all" },
    { label: "Open Roadmap", value: "roadmap" },
    { label: "Built in Lion", value: "built" },
    { label: "Analysis & Benchmarks", value: "analysis" },
  ];

  const sortOptions = [
    { label: "Newest First", value: "newest" },
    { label: "Oldest First", value: "oldest" },
    { label: "Most Candidates", value: "candidates" },
    { label: "Alphabetical", value: "alpha" },
  ];

  const verdictFilterOptions = [
    { label: "All Verdicts", value: "all" },
    { label: "Worth Adopting / Open", value: "adopt" },
    { label: "Already Built in Lion", value: "built" },
    { label: "Deferred / Rejected", value: "deferred" },
  ];

  return [
    "begin",
    [
      "relation",
      "run_meta",
      [
        "id",
        "title",
        "date",
        "steps",
        "topic",
        "status_bucket",
        "question",
        "summary",
        "badge_label",
        "badge_tone",
        "candidate_count",
        "built_count",
        "to_build_count",
        "deferred_count",
        "section_count",
        "read_minutes",
        "has_page_json",
        "live_probe_count",
        "search_text",
        "sort_order",
      ],
      { key: ["id"] },
    ],
    [
      "relation",
      "run_doc",
      ["id", "baseline", "sources_note", "sections", "supplementary"],
      { key: ["id"] },
    ],
    [
      "relation",
      "candidate_row",
      [
        "id",
        "run_id",
        "title",
        "verdict",
        "verdict_tone",
        "verification_label",
        "verification_tone",
        "live_probe_ids",
        "stage",
        "rank",
        "to_build",
        "passed_reason",
        "caveats",
        "gates",
        "precedents",
        "search_text",
      ],
      { key: ["id", "run_id"] },
    ],
    ["relation", "ui_state", ["k", "v"], { key: ["k"] }],
    [
      "fact",
      ...runMetaFacts,
      ...runDocFacts,
      ...candidateFacts,
      ["ui_state", "query", ""],
      ["ui_state", "topic", "all"],
      ["ui_state", "status", "all"],
      ["ui_state", "sort", "newest"],
      ["ui_state", "selected", defaultRunId],
      ["ui_state", "tab", "report"],
      ["ui_state", "verdict_filter", "all"],
    ],

    // Helper: multi-word AND substring search over lowercased haystack
    [
      "define",
      "matches_terms",
      [
        "lambda",
        ["haystack", "terms"],
        [
          "cond",
          [["=", ["array/length", "terms"], 0], true],
          [
            "else",
            [
              "array/every?",
              "terms",
              ["lambda", ["term"], ["string/includes", "haystack", "term"]],
            ],
          ],
        ],
      ],
      { persist: true },
    ],

    // Helper: pad section step numbers ("01", "02", ...)
    [
      "define",
      "step_num",
      ["lambda", ["n"], ["string/padStart", ["number/toString", "n"], 2, "0"]],
      { persist: true },
    ],

    // Helper: render one structured report block into native Lion UI
    [
      "define",
      "render_block",
      [
        "lambda",
        ["b"],
        [
          "begin",
          ["define", "k", ["object/get", "b", ["quote", "kind"]]],
          [
            "cond",
            [
              ["=", "k", ["quote", "paragraph"]],
              [
                "ui/text",
                { className: "rv-prose" },
                ["object/get", "b", ["quote", "text"]],
              ],
            ],
            [
              ["=", "k", ["quote", "subheading"]],
              [
                "ui/heading",
                { className: "rv-subheading", level: 3 },
                ["object/get", "b", ["quote", "text"]],
              ],
            ],
            [
              ["=", "k", ["quote", "list"]],
              [
                "ui/stack",
                { className: "rv-prose-list", gap: "sm" },
                [
                  "array/map",
                  ["object/get", "b", ["quote", "items"]],
                  [
                    "lambda",
                    ["it"],
                    [
                      "begin",
                      [
                        "define",
                        "ti",
                        ["object/get", "it", ["quote", "title"]],
                      ],
                      [
                        "define",
                        "sub",
                        ["object/get", "it", ["quote", "subtitle"]],
                      ],
                      [
                        "define",
                        "mk",
                        ["object/get", "it", ["quote", "marker"]],
                      ],
                      [
                        "define",
                        "dep",
                        ["object/get", "it", ["quote", "depth"]],
                      ],
                      [
                        "define",
                        "bold",
                        ["object/get", "it", ["quote", "isBoldLead"]],
                      ],
                      [
                        "ui/row",
                        {
                          className: [
                            "cond",
                            [
                              ["number/greaterThan", "dep", 0],
                              "rv-prose-li is-nested",
                            ],
                            ["else", "rv-prose-li"],
                          ],
                          gap: "sm",
                        },
                        ["ui/text", { className: "rv-prose-marker" }, "mk"],
                        [
                          "ui/stack",
                          { className: "rv-prose-li-content", gap: "sm" },
                          [
                            "cond",
                            [
                              ["boolean/not", ["=", "sub", ""]],
                              [
                                "ui/text",
                                { className: "rv-prose-li-lead" },
                                "ti",
                              ],
                            ],
                            [
                              "bold",
                              [
                                "ui/text",
                                { className: "rv-prose-li-lead" },
                                "ti",
                              ],
                            ],
                            [
                              "else",
                              [
                                "ui/text",
                                { className: "rv-prose-li-body" },
                                "ti",
                              ],
                            ],
                          ],
                          [
                            "cond",
                            [
                              ["boolean/not", ["=", "sub", ""]],
                              [
                                "ui/text",
                                { className: "rv-prose-li-body" },
                                "sub",
                              ],
                            ],
                            ["else", null],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ],
            [
              ["=", "k", ["quote", "table"]],
              [
                "ui/table",
                {
                  className: "rv-table",
                  columns: ["object/get", "b", ["quote", "columns"]],
                  rows: ["object/get", "b", ["quote", "rows"]],
                },
              ],
            ],
            [
              ["=", "k", ["quote", "code"]],
              [
                "ui/code",
                { className: "rv-code" },
                ["object/get", "b", ["quote", "text"]],
              ],
            ],
            [
              ["=", "k", ["quote", "quote"]],
              ["ui/source", { text: ["object/get", "b", ["quote", "text"]] }],
            ],
            ["else", null],
          ],
        ],
      ],
      { persist: true },
    ],

    // Helper: render a list of numbered report sections
    [
      "define",
      "render_sections",
      [
        "lambda",
        ["secs"],
        [
          "array/map",
          ["array/range", 0, ["array/length", "secs"]],
          [
            "lambda",
            ["idx"],
            [
              "begin",
              ["define", "sec", ["array/at", "secs", "idx"]],
              [
                "ui/section",
                {
                  className: "rv-report-section",
                  key: ["string/concat", "sec-", ["number/toString", "idx"]],
                  step: ["step_num", ["number/add", "idx", 1]],
                  title: ["object/get", "sec", ["quote", "title"]],
                },
                [
                  "array/map",
                  ["object/get", "sec", ["quote", "blocks"]],
                  "render_block",
                ],
              ],
            ],
          ],
        ],
      ],
      { persist: true },
    ],

    // Helper: filter candidate by verdict bucket
    [
      "define",
      "matches_verdict_filter",
      [
        "lambda",
        ["v", "tb", "vf"],
        [
          "cond",
          [["=", "vf", ["quote", "all"]], true],
          [
            ["=", "vf", ["quote", "adopt"]],
            [
              "or",
              "tb",
              ["=", "v", ["quote", "worth adopting"]],
              ["=", "v", ["quote", "worth adopting in part"]],
            ],
          ],
          [
            ["=", "vf", ["quote", "built"]],
            ["=", "v", ["quote", "Lion does this already"]],
          ],
          [
            ["=", "vf", ["quote", "deferred"]],
            [
              "or",
              ["string/startsWith", "v", ["quote", "defer"]],
              ["=", "v", ["quote", "conflicts with what Lion guarantees"]],
              ["=", "v", ["quote", "has nothing in Lion to work on"]],
            ],
          ],
          ["else", true],
        ],
      ],
      { persist: true },
    ],

    // Main reactive Lion UI view
    [
      "define",
      "view",
      [
        "lambda",
        [],
        [
          "begin",
          [
            "define",
            "q_raw",
            ["array/head", ["find", "?v", ["ui_state", "query", "?v"]]],
          ],
          [
            "define",
            "topic_filter",
            ["array/head", ["find", "?v", ["ui_state", "topic", "?v"]]],
          ],
          [
            "define",
            "status_filter",
            ["array/head", ["find", "?v", ["ui_state", "status", "?v"]]],
          ],
          [
            "define",
            "sort_mode",
            ["array/head", ["find", "?v", ["ui_state", "sort", "?v"]]],
          ],
          [
            "define",
            "selected_pref",
            ["array/head", ["find", "?v", ["ui_state", "selected", "?v"]]],
          ],
          [
            "define",
            "active_tab",
            ["array/head", ["find", "?v", ["ui_state", "tab", "?v"]]],
          ],
          [
            "define",
            "verdict_filter",
            [
              "array/head",
              ["find", "?v", ["ui_state", ["quote", "verdict_filter"], "?v"]],
            ],
          ],
          [
            "define",
            "q_clean",
            ["string/trim", ["string/toLowerCase", "q_raw"]],
          ],
          [
            "define",
            "terms",
            [
              "cond",
              [
                ["=", "q_clean", ""],
                ["quote", []],
              ],
              [
                "else",
                [
                  "array/filter",
                  ["string/split", "q_clean", " "],
                  [
                    "lambda",
                    ["t"],
                    ["number/greaterThan", ["string/length", "t"], 0],
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "all_runs",
            [
              "find",
              {
                badgeLabel: "?bl",
                badgeTone: "?bt",
                builtCount: "?bc",
                candidateCount: "?cc",
                date: "?d",
                deferredCount: "?dc",
                hasPageJson: "?hp",
                id: "?id",
                liveProbeCount: "?lp",
                question: "?qu",
                readMinutes: "?rm",
                searchText: "?st",
                sectionCount: "?sc",
                sortOrder: "?so",
                statusBucket: "?sb",
                steps: "?sp",
                summary: "?su",
                title: "?ti",
                toBuildCount: "?tb",
                topic: "?tp",
              },
              [
                "run_meta",
                "?id",
                "?ti",
                "?d",
                "?sp",
                "?tp",
                "?sb",
                "?qu",
                "?su",
                "?bl",
                "?bt",
                "?cc",
                "?bc",
                "?tb",
                "?dc",
                "?sc",
                "?rm",
                "?hp",
                "?lp",
                "?st",
                "?so",
              ],
            ],
          ],
          [
            "define",
            "filtered_unsorted",
            [
              "array/filter",
              "all_runs",
              [
                "lambda",
                ["r"],
                [
                  "and",
                  [
                    "or",
                    ["=", "topic_filter", ["quote", "all"]],
                    [
                      "=",
                      ["object/get", "r", ["quote", "topic"]],
                      "topic_filter",
                    ],
                  ],
                  [
                    "or",
                    ["=", "status_filter", ["quote", "all"]],
                    [
                      "=",
                      ["object/get", "r", ["quote", "statusBucket"]],
                      "status_filter",
                    ],
                  ],
                  [
                    "matches_terms",
                    ["object/get", "r", ["quote", "searchText"]],
                    "terms",
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "matching_runs",
            [
              "array/sort",
              "filtered_unsorted",
              [
                "lambda",
                ["a", "b"],
                [
                  "cond",
                  [
                    ["=", "sort_mode", ["quote", "oldest"]],
                    [
                      "number/greaterThan",
                      ["object/get", "a", ["quote", "sortOrder"]],
                      ["object/get", "b", ["quote", "sortOrder"]],
                    ],
                  ],
                  [
                    ["=", "sort_mode", ["quote", "candidates"]],
                    [
                      "number/greaterThan",
                      ["object/get", "a", ["quote", "candidateCount"]],
                      ["object/get", "b", ["quote", "candidateCount"]],
                    ],
                  ],
                  [
                    ["=", "sort_mode", ["quote", "alpha"]],
                    [
                      "string/lessThan",
                      ["object/get", "a", ["quote", "title"]],
                      ["object/get", "b", ["quote", "title"]],
                    ],
                  ],
                  [
                    "else",
                    [
                      "number/lessThan",
                      ["object/get", "a", ["quote", "sortOrder"]],
                      ["object/get", "b", ["quote", "sortOrder"]],
                    ],
                  ],
                ],
              ],
            ],
          ],
          ["define", "match_count", ["array/length", "matching_runs"]],
          [
            "define",
            "filters_active",
            [
              "or",
              ["boolean/not", ["=", "q_clean", ""]],
              ["boolean/not", ["=", "topic_filter", ["quote", "all"]]],
              ["boolean/not", ["=", "status_filter", ["quote", "all"]]],
            ],
          ],

          // Keep current selection if in matches; otherwise focus first match cleanly
          [
            "define",
            "selected_matches",
            [
              "array/filter",
              "matching_runs",
              [
                "lambda",
                ["r"],
                ["=", ["object/get", "r", ["quote", "id"]], "selected_pref"],
              ],
            ],
          ],
          [
            "define",
            "active_run",
            [
              "cond",
              [
                ["number/greaterThan", ["array/length", "selected_matches"], 0],
                ["array/head", "selected_matches"],
              ],
              [
                ["number/greaterThan", "match_count", 0],
                ["array/head", "matching_runs"],
              ],
              ["else", null],
            ],
          ],
          [
            "define",
            "active_id",
            [
              "cond",
              [["=", "active_run", null], ""],
              ["else", ["object/get", "active_run", ["quote", "id"]]],
            ],
          ],

          // Dynamic summary counters over matching runs
          [
            "define",
            "matching_cand_total",
            [
              "array/reduce",
              "matching_runs",
              0,
              [
                "lambda",
                ["acc", "r"],
                [
                  "number/add",
                  "acc",
                  ["object/get", "r", ["quote", "candidateCount"]],
                ],
              ],
            ],
          ],
          [
            "define",
            "matching_built_total",
            [
              "array/reduce",
              "matching_runs",
              0,
              [
                "lambda",
                ["acc", "r"],
                [
                  "number/add",
                  "acc",
                  ["object/get", "r", ["quote", "builtCount"]],
                ],
              ],
            ],
          ],
          [
            "define",
            "matching_open_total",
            [
              "array/reduce",
              "matching_runs",
              0,
              [
                "lambda",
                ["acc", "r"],
                [
                  "number/add",
                  "acc",
                  ["object/get", "r", ["quote", "toBuildCount"]],
                ],
              ],
            ],
          ],

          // Active run document + candidates
          [
            "define",
            "doc_rows",
            [
              "cond",
              [
                ["=", "active_id", ""],
                ["quote", []],
              ],
              [
                "else",
                [
                  "find",
                  {
                    baseline: "?bl",
                    sections: "?secs",
                    sourcesNote: "?sn",
                    supplementary: "?supp",
                  },
                  ["run_doc", "active_id", "?bl", "?sn", "?secs", "?supp"],
                ],
              ],
            ],
          ],
          [
            "define",
            "active_doc",
            [
              "cond",
              [
                ["number/greaterThan", ["array/length", "doc_rows"], 0],
                ["array/head", "doc_rows"],
              ],
              ["else", null],
            ],
          ],
          [
            "define",
            "run_candidates",
            [
              "cond",
              [
                ["=", "active_id", ""],
                ["quote", []],
              ],
              [
                "else",
                [
                  "find",
                  {
                    caveats: "?cav",
                    gates: "?gat",
                    id: "?cid",
                    liveProbeIds: "?lids",
                    passedReason: "?pr",
                    precedents: "?prec",
                    rank: "?rk",
                    runId: "active_id",
                    stage: "?st",
                    title: "?ti",
                    toBuild: "?tb",
                    verdict: "?v",
                    verdictTone: "?vt",
                    verificationLabel: "?vl",
                    verificationTone: "?vtn",
                  },
                  [
                    "candidate_row",
                    "?cid",
                    "active_id",
                    "?ti",
                    "?v",
                    "?vt",
                    "?vl",
                    "?vtn",
                    "?lids",
                    "?st",
                    "?rk",
                    "?tb",
                    "?pr",
                    "?cav",
                    "?gat",
                    "?prec",
                    "?_s",
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "filtered_run_candidates",
            [
              "array/filter",
              "run_candidates",
              [
                "lambda",
                ["c"],
                [
                  "matches_verdict_filter",
                  ["object/get", "c", ["quote", "verdict"]],
                  ["object/get", "c", ["quote", "toBuild"]],
                  "verdict_filter",
                ],
              ],
            ],
          ],
          [
            "define",
            "supp_docs",
            [
              "cond",
              [
                ["=", "active_doc", null],
                ["quote", []],
              ],
              [
                "else",
                ["object/get", "active_doc", ["quote", "supplementary"]],
              ],
            ],
          ],
          [
            "define",
            "effective_tab",
            [
              "cond",
              [
                [
                  "and",
                  ["=", "active_tab", ["quote", "supplementary"]],
                  ["=", ["array/length", "supp_docs"], 0],
                ],
                ["quote", "report"],
              ],
              ["else", "active_tab"],
            ],
          ],

          // Cross-run candidate search for the All Runs & Roadmap tab
          [
            "define",
            "all_candidates_matching",
            [
              "cond",
              [
                ["boolean/not", ["=", "effective_tab", ["quote", "roadmap"]]],
                ["quote", []],
              ],
              [
                "else",
                [
                  "array/filter",
                  [
                    "find",
                    {
                      id: "?cid",
                      rank: "?rk",
                      runId: "?rid",
                      searchText: "?stx",
                      stage: "?st",
                      title: "?ti",
                      toBuild: "?tb",
                      verdict: "?v",
                      verdictTone: "?vt",
                      verificationLabel: "?vl",
                      verificationTone: "?vtn",
                    },
                    [
                      "candidate_row",
                      "?cid",
                      "?rid",
                      "?ti",
                      "?v",
                      "?vt",
                      "?vl",
                      "?vtn",
                      "?_lids",
                      "?st",
                      "?rk",
                      "?tb",
                      "?_pr",
                      "?_cav",
                      "?_gat",
                      "?_prec",
                      "?stx",
                    ],
                  ],
                  [
                    "lambda",
                    ["c"],
                    [
                      "and",
                      [
                        "matches_terms",
                        ["object/get", "c", ["quote", "searchText"]],
                        "terms",
                      ],
                      [
                        "matches_verdict_filter",
                        ["object/get", "c", ["quote", "verdict"]],
                        ["object/get", "c", ["quote", "toBuild"]],
                        "verdict_filter",
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ],

          // Sidebar list items
          [
            "define",
            "run_list_items",
            [
              "array/map",
              "matching_runs",
              [
                "lambda",
                ["r"],
                {
                  badge: ["object/get", "r", ["quote", "badgeLabel"]],
                  id: ["object/get", "r", ["quote", "id"]],
                  meta: ["object/get", "r", ["quote", "date"]],
                  subtitle: [
                    "string/concat",
                    ["object/get", "r", ["quote", "topic"]],
                    " · ",
                    ["object/get", "r", ["quote", "summary"]],
                  ],
                  title: ["object/get", "r", ["quote", "title"]],
                  tone: ["object/get", "r", ["quote", "badgeTone"]],
                },
              ],
            ],
          ],

          // Root layout
          [
            "ui/stack",
            { className: "rv-app", gap: "lg" },

            // 1. Editorial Hero
            [
              "ui/hero",
              {
                badges: [
                  "quote",
                  [
                    {
                      label: `${corpus.runs.length} Research Runs`,
                      tone: "accent",
                    },
                    {
                      label: `${corpus.liveProbeCount} Live HEAD Probes`,
                      tone: "ok",
                    },
                    {
                      label: `${corpus.totalUniqueCandidates} Candidates`,
                      tone: "muted",
                    },
                    {
                      label: `${corpus.sourceCount} Primary Sources`,
                      tone: "muted",
                    },
                    {
                      label: `${corpus.claimCount} Quoted Claims`,
                      tone: "muted",
                    },
                  ],
                ],
                eyebrow: `LION RESEARCH MODEL · ${corpus.stepCount} STEPS · ${corpus.liveProbeCount} LIVE HEAD PROBES`,
                subtitle:
                  "Every technical investigation, external system comparison, and architectural decision weighed inside one cumulative Lion logic database, verified live against HEAD via executable Lion capability probes.",
                title: "Lion Research Runs",
              },
            ],

            // 2. Reactive Metrics Strip
            [
              "ui/grid",
              { columns: 4, gap: "md" },
              [
                "ui/metric",
                {
                  caption: [
                    "cond",
                    ["filters_active", "Filtered from full archive"],
                    ["else", "All cumulative investigations"],
                  ],
                  label: "Matching Runs",
                  tone: "accent",
                  value: [
                    "string/concat",
                    ["number/toString", "match_count"],
                    " / ",
                    String(corpus.runs.length),
                  ],
                },
              ],
              [
                "ui/metric",
                {
                  caption: "Evaluated across matching runs",
                  label: "Weighed Candidates",
                  value: ["number/toString", "matching_cand_total"],
                },
              ],
              [
                "ui/metric",
                {
                  caption: "Verified built via Lion probes",
                  label: "Built in Lion",
                  tone: "ok",
                  value: ["number/toString", "matching_built_total"],
                },
              ],
              [
                "ui/metric",
                {
                  caption: "Staged & ranked to_build items",
                  label: "Open Roadmap",
                  tone: "warn",
                  value: ["number/toString", "matching_open_total"],
                },
              ],
            ],

            // 3. Unified Search & Filter Controls
            [
              "ui/card",
              { className: "rv-controls-card" },
              [
                "ui/stack",
                { gap: "md" },
                [
                  "ui/input",
                  {
                    key: "rv-search-input",
                    label:
                      "Search runs, questions, candidates, or full report text",
                    onChange: [
                      "quote",
                      ["fact", ["ui_state", "query", "value"]],
                    ],
                    placeholder:
                      "Search keywords (e.g. datomic, prolly, smt, fairness, bm25, ui, tufazip)...",
                    value: "q_raw",
                  },
                ],
                [
                  "ui/grid",
                  { columns: 3, gap: "md" },
                  [
                    "ui/select",
                    {
                      key: "rv-topic-select",
                      label: "Topic",
                      onChange: [
                        "quote",
                        ["fact", ["ui_state", "topic", "value"]],
                      ],
                      options: ["quote", topicOptions],
                      value: "topic_filter",
                    },
                  ],
                  [
                    "ui/select",
                    {
                      key: "rv-status-select",
                      label: "Status",
                      onChange: [
                        "quote",
                        ["fact", ["ui_state", "status", "value"]],
                      ],
                      options: ["quote", statusOptions],
                      value: "status_filter",
                    },
                  ],
                  [
                    "ui/select",
                    {
                      key: "rv-sort-select",
                      label: "Sort Order",
                      onChange: [
                        "quote",
                        ["fact", ["ui_state", "sort", "value"]],
                      ],
                      options: ["quote", sortOptions],
                      value: "sort_mode",
                    },
                  ],
                ],
                [
                  "cond",
                  [
                    "filters_active",
                    [
                      "ui/row",
                      { align: "center", gap: "md" },
                      [
                        "ui/text",
                        { tone: "muted" },
                        [
                          "string/concat",
                          "Showing ",
                          ["number/toString", "match_count"],
                          " of ",
                          String(corpus.runs.length),
                          " research runs.",
                        ],
                      ],
                      [
                        "ui/button",
                        {
                          key: "rv-reset-btn",
                          label: "Clear filters",
                          onClick: [
                            "quote",
                            [
                              "begin",
                              ["fact", ["ui_state", "query", ""]],
                              ["fact", ["ui_state", "topic", "all"]],
                              ["fact", ["ui_state", "status", "all"]],
                              ["fact", ["ui_state", "verdict_filter", "all"]],
                            ],
                          ],
                          variant: "ghost",
                        },
                      ],
                    ],
                  ],
                  ["else", null],
                ],
              ],
            ],

            // 4. Main Two-Column Explorer (Left: Searchable Runs List | Right: Editorial Reader)
            [
              "ui/split",
              { className: "rv-workspace", gap: "lg", ratio: "1:2" },

              // Left Pane: Runs Index
              [
                "ui/card",
                { className: "rv-sidebar-card" },
                [
                  "cond",
                  [
                    ["=", "match_count", 0],
                    [
                      "ui/stack",
                      { gap: "md" },
                      [
                        "ui/alert",
                        {
                          title: "No matching research runs",
                          tone: "warn",
                        },
                        "Try broadening your search terms or clearing the topic and status filters.",
                      ],
                      [
                        "ui/button",
                        {
                          key: "rv-empty-reset",
                          label: "Show all runs",
                          onClick: [
                            "quote",
                            [
                              "begin",
                              ["fact", ["ui_state", "query", ""]],
                              ["fact", ["ui_state", "topic", "all"]],
                              ["fact", ["ui_state", "status", "all"]],
                            ],
                          ],
                        },
                      ],
                    ],
                  ],
                  [
                    "else",
                    [
                      "ui/list",
                      {
                        className: "rv-runs-list",
                        items: "run_list_items",
                        key: "rv-runs-list",
                        onSelect: [
                          "quote",
                          [
                            "begin",
                            ["fact", ["ui_state", "selected", "value"]],
                            ["fact", ["ui_state", "verdict_filter", "all"]],
                          ],
                        ],
                        selected: "active_id",
                        title: [
                          "string/concat",
                          "Research Runs (",
                          ["number/toString", "match_count"],
                          ")",
                        ],
                      },
                    ],
                  ],
                ],
              ],

              // Right Pane: Active Run Reader
              [
                "cond",
                [
                  ["=", "active_run", null],
                  [
                    "ui/card",
                    { className: "rv-reader-card" },
                    [
                      "ui/stack",
                      { gap: "md" },
                      [
                        "ui/heading",
                        { level: 2 },
                        "Select a research run to read",
                      ],
                      [
                        "ui/text",
                        { tone: "muted" },
                        "No research runs match your current query. Clear the search bar or choose another topic filter to browse all 26 investigations.",
                      ],
                    ],
                  ],
                ],
                [
                  "else",
                  [
                    "ui/stack",
                    { className: "rv-reader-pane", gap: "md" },

                    // Run Header Card
                    [
                      "ui/card",
                      { className: "rv-header-card" },
                      [
                        "ui/stack",
                        { gap: "md" },
                        [
                          "ui/row",
                          { align: "center", gap: "sm" },
                          [
                            "ui/badge",
                            { key: "active-run-slug", tone: "accent" },
                            "active_id",
                          ],
                          [
                            "ui/badge",
                            { tone: "muted" },
                            ["object/get", "active_run", ["quote", "date"]],
                          ],
                          [
                            "ui/badge",
                            { tone: "muted" },
                            ["object/get", "active_run", ["quote", "topic"]],
                          ],
                          [
                            "ui/badge",
                            {
                              tone: [
                                "object/get",
                                "active_run",
                                ["quote", "badgeTone"],
                              ],
                            },
                            [
                              "object/get",
                              "active_run",
                              ["quote", "badgeLabel"],
                            ],
                          ],
                          [
                            "cond",
                            [
                              [
                                "number/greaterThan",
                                [
                                  "object/get",
                                  "active_run",
                                  ["quote", "liveProbeCount"],
                                ],
                                0,
                              ],
                              [
                                "ui/badge",
                                { tone: "ok" },
                                [
                                  "string/concat",
                                  "Live @ HEAD (",
                                  [
                                    "number/toString",
                                    [
                                      "object/get",
                                      "active_run",
                                      ["quote", "liveProbeCount"],
                                    ],
                                  ],
                                  " probes)",
                                ],
                              ],
                            ],
                            ["else", null],
                          ],
                          [
                            "ui/badge",
                            { tone: "muted" },
                            [
                              "string/concat",
                              "~",
                              [
                                "number/toString",
                                [
                                  "object/get",
                                  "active_run",
                                  ["quote", "readMinutes"],
                                ],
                              ],
                              " min read",
                            ],
                          ],
                        ],
                        [
                          "ui/heading",
                          { className: "rv-run-title", level: 2 },
                          ["object/get", "active_run", ["quote", "title"]],
                        ],
                        [
                          "ui/alert",
                          { title: "Research Question", tone: "accent" },
                          ["object/get", "active_run", ["quote", "question"]],
                        ],
                        [
                          "ui/kv",
                          {
                            columns: 4,
                            items: [
                              "array/make",
                              {
                                label: "Steps",
                                mono: true,
                                value: [
                                  "object/get",
                                  "active_run",
                                  ["quote", "steps"],
                                ],
                              },
                              {
                                label: "Candidates",
                                mono: true,
                                value: [
                                  "number/toString",
                                  [
                                    "object/get",
                                    "active_run",
                                    ["quote", "candidateCount"],
                                  ],
                                ],
                              },
                              {
                                label: "Built in Lion",
                                mono: true,
                                tone: "ok",
                                value: [
                                  "number/toString",
                                  [
                                    "object/get",
                                    "active_run",
                                    ["quote", "builtCount"],
                                  ],
                                ],
                              },
                              {
                                label: "Open / Staged",
                                mono: true,
                                tone: "accent",
                                value: [
                                  "number/toString",
                                  [
                                    "object/get",
                                    "active_run",
                                    ["quote", "toBuildCount"],
                                  ],
                                ],
                              },
                            ],
                          },
                        ],
                        [
                          "ui/row",
                          { align: "center", gap: "md" },
                          [
                            "ui/link",
                            {
                              external: true,
                              href: [
                                "string/concat",
                                `${GITHUB_REPO_URL}/blob/main/research/runs/`,
                                "active_id",
                                "/report.md",
                              ],
                              label: "View report.md on GitHub",
                            },
                          ],
                          [
                            "cond",
                            [
                              [
                                "object/get",
                                "active_run",
                                ["quote", "hasPageJson"],
                              ],
                              [
                                "ui/link",
                                {
                                  external: true,
                                  href: [
                                    "string/concat",
                                    `${GITHUB_REPO_URL}/blob/main/research/runs/`,
                                    "active_id",
                                    "/page.json",
                                  ],
                                  label: "View page.json",
                                },
                              ],
                            ],
                            ["else", null],
                          ],
                          [
                            "ui/link",
                            {
                              external: true,
                              href: [
                                "string/concat",
                                `${GITHUB_REPO_URL}/tree/main/research/runs/`,
                                "active_id",
                              ],
                              label: "Browse run folder",
                            },
                          ],
                        ],
                      ],
                    ],

                    // Reading Tabs
                    [
                      "ui/tabs",
                      {
                        active: "effective_tab",
                        key: "rv-reader-tabs",
                        onChange: [
                          "quote",
                          ["fact", ["ui_state", "tab", "value"]],
                        ],
                        tabs: [
                          "cond",
                          [
                            [
                              "number/greaterThan",
                              ["array/length", "supp_docs"],
                              0,
                            ],
                            [
                              "array/make",
                              {
                                badge: [
                                  "number/toString",
                                  [
                                    "object/get",
                                    "active_run",
                                    ["quote", "sectionCount"],
                                  ],
                                ],
                                id: "report",
                                label: "Full Report",
                              },
                              {
                                badge: [
                                  "number/toString",
                                  ["array/length", "run_candidates"],
                                ],
                                id: "candidates",
                                label: "Candidates & Verdicts",
                              },
                              {
                                badge: [
                                  "number/toString",
                                  ["array/length", "supp_docs"],
                                ],
                                id: "supplementary",
                                label: "Extra Notes",
                              },
                              {
                                badge: ["number/toString", "match_count"],
                                id: "roadmap",
                                label: "All Runs & Roadmap",
                              },
                            ],
                          ],
                          [
                            "else",
                            [
                              "array/make",
                              {
                                badge: [
                                  "number/toString",
                                  [
                                    "object/get",
                                    "active_run",
                                    ["quote", "sectionCount"],
                                  ],
                                ],
                                id: "report",
                                label: "Full Report",
                              },
                              {
                                badge: [
                                  "number/toString",
                                  ["array/length", "run_candidates"],
                                ],
                                id: "candidates",
                                label: "Candidates & Verdicts",
                              },
                              {
                                badge: ["number/toString", "match_count"],
                                id: "roadmap",
                                label: "All Runs & Roadmap",
                              },
                            ],
                          ],
                        ],
                      },

                      // TAB 1: Full Structured Editorial Report
                      [
                        "cond",
                        [
                          ["=", "effective_tab", ["quote", "report"]],
                          [
                            "ui/card",
                            { className: "rv-report-card" },
                            [
                              "ui/stack",
                              { gap: "lg" },
                              [
                                "cond",
                                [
                                  [
                                    "and",
                                    ["boolean/not", ["=", "active_doc", null]],
                                    [
                                      "or",
                                      [
                                        "boolean/not",
                                        [
                                          "=",
                                          [
                                            "object/get",
                                            "active_doc",
                                            ["quote", "baseline"],
                                          ],
                                          "",
                                        ],
                                      ],
                                      [
                                        "boolean/not",
                                        [
                                          "=",
                                          [
                                            "object/get",
                                            "active_doc",
                                            ["quote", "sourcesNote"],
                                          ],
                                          "",
                                        ],
                                      ],
                                    ],
                                  ],
                                  [
                                    "ui/accordion",
                                    {
                                      key: "rv-context-accordion",
                                      open: false,
                                      title: "Baseline & Primary Sources",
                                    },
                                    [
                                      "ui/stack",
                                      { gap: "sm" },
                                      [
                                        "cond",
                                        [
                                          [
                                            "boolean/not",
                                            [
                                              "=",
                                              [
                                                "object/get",
                                                "active_doc",
                                                ["quote", "baseline"],
                                              ],
                                              "",
                                            ],
                                          ],
                                          [
                                            "ui/text",
                                            { tone: "muted" },
                                            [
                                              "string/concat",
                                              "Lion baseline: ",
                                              [
                                                "object/get",
                                                "active_doc",
                                                ["quote", "baseline"],
                                              ],
                                            ],
                                          ],
                                        ],
                                        ["else", null],
                                      ],
                                      [
                                        "cond",
                                        [
                                          [
                                            "boolean/not",
                                            [
                                              "=",
                                              [
                                                "object/get",
                                                "active_doc",
                                                ["quote", "sourcesNote"],
                                              ],
                                              "",
                                            ],
                                          ],
                                          [
                                            "ui/text",
                                            { tone: "muted" },
                                            [
                                              "string/concat",
                                              "Sources: ",
                                              [
                                                "object/get",
                                                "active_doc",
                                                ["quote", "sourcesNote"],
                                              ],
                                            ],
                                          ],
                                        ],
                                        ["else", null],
                                      ],
                                    ],
                                  ],
                                ],
                                ["else", null],
                              ],
                              [
                                "cond",
                                [
                                  ["boolean/not", ["=", "active_doc", null]],
                                  [
                                    "render_sections",
                                    [
                                      "object/get",
                                      "active_doc",
                                      ["quote", "sections"],
                                    ],
                                  ],
                                ],
                                ["else", null],
                              ],
                            ],
                          ],
                        ],

                        // TAB 2: Candidates & Live Derived Verdicts
                        [
                          ["=", "effective_tab", ["quote", "candidates"]],
                          [
                            "ui/card",
                            { className: "rv-candidates-card" },
                            [
                              "cond",
                              [
                                ["=", ["array/length", "run_candidates"], 0],
                                [
                                  "ui/alert",
                                  {
                                    title: "Synthesis / benchmark run",
                                    tone: "muted",
                                  },
                                  "This run measures benchmarks, consolidates cross-run priorities, or verifies an implementation rather than introducing new weighed_in candidates. Open the Full Report tab or All Runs & Roadmap to inspect its findings.",
                                ],
                              ],
                              [
                                "else",
                                [
                                  "ui/stack",
                                  { gap: "lg" },
                                  [
                                    "ui/section",
                                    {
                                      step: "01",
                                      subtitle: `Verdicts derived directly by Lion's shared research rules across ${corpus.stepCount} replayed steps + ${corpus.liveProbeCount} live HEAD capability probes.`,
                                      title: "Verdict Distribution",
                                    },
                                    [
                                      "ui/chart",
                                      {
                                        data: [
                                          "array/make",
                                          {
                                            label: "Already built in Lion",
                                            tone: "ok",
                                            value: [
                                              "object/get",
                                              "active_run",
                                              ["quote", "builtCount"],
                                            ],
                                          },
                                          {
                                            label: "Worth adopting / staged",
                                            tone: "accent",
                                            value: [
                                              "object/get",
                                              "active_run",
                                              ["quote", "toBuildCount"],
                                            ],
                                          },
                                          {
                                            label: "Deferred / rejected",
                                            tone: "muted",
                                            value: [
                                              "object/get",
                                              "active_run",
                                              ["quote", "deferredCount"],
                                            ],
                                          },
                                        ],
                                      },
                                    ],
                                  ],
                                  [
                                    "ui/section",
                                    {
                                      step: "02",
                                      title: "Evaluated Candidates",
                                    },
                                    [
                                      "ui/select",
                                      {
                                        key: "rv-verdict-filter",
                                        label: "Filter by verdict",
                                        onChange: [
                                          "quote",
                                          [
                                            "fact",
                                            [
                                              "ui_state",
                                              "verdict_filter",
                                              "value",
                                            ],
                                          ],
                                        ],
                                        options: [
                                          "quote",
                                          verdictFilterOptions,
                                        ],
                                        value: "verdict_filter",
                                      },
                                    ],
                                    [
                                      "ui/table",
                                      {
                                        columns: [
                                          "quote",
                                          [
                                            {
                                              key: "title",
                                              label: "Candidate",
                                            },
                                            {
                                              key: "verdict",
                                              label: "Verdict & Verification",
                                            },
                                            { key: "stage", label: "Stage" },
                                            { key: "rank", label: "Rank" },
                                          ],
                                        ],
                                        rows: [
                                          "array/map",
                                          "filtered_run_candidates",
                                          [
                                            "lambda",
                                            ["c"],
                                            {
                                              id: [
                                                "object/get",
                                                "c",
                                                ["quote", "id"],
                                              ],
                                              rank: [
                                                "object/get",
                                                "c",
                                                ["quote", "rank"],
                                              ],
                                              stage: [
                                                "object/get",
                                                "c",
                                                ["quote", "stage"],
                                              ],
                                              title: [
                                                "object/get",
                                                "c",
                                                ["quote", "title"],
                                              ],
                                              verdict: [
                                                "ui/stack",
                                                { gap: "sm" },
                                                [
                                                  "ui/badge",
                                                  {
                                                    tone: [
                                                      "object/get",
                                                      "c",
                                                      ["quote", "verdictTone"],
                                                    ],
                                                  },
                                                  [
                                                    "object/get",
                                                    "c",
                                                    ["quote", "verdict"],
                                                  ],
                                                ],
                                                [
                                                  "ui/badge",
                                                  {
                                                    tone: [
                                                      "object/get",
                                                      "c",
                                                      [
                                                        "quote",
                                                        "verificationTone",
                                                      ],
                                                    ],
                                                  },
                                                  [
                                                    "object/get",
                                                    "c",
                                                    [
                                                      "quote",
                                                      "verificationLabel",
                                                    ],
                                                  ],
                                                ],
                                              ],
                                            },
                                          ],
                                        ],
                                      },
                                    ],
                                  ],
                                  [
                                    "ui/section",
                                    {
                                      step: "03",
                                      subtitle:
                                        "Expand any candidate to inspect Lion-impact caveats, required gates, external precedents, or why it was passed over.",
                                      title: "Caveats, Gates & Precedents",
                                    },
                                    [
                                      "array/map",
                                      "filtered_run_candidates",
                                      [
                                        "lambda",
                                        ["c"],
                                        [
                                          "begin",
                                          [
                                            "define",
                                            "cavs",
                                            [
                                              "object/get",
                                              "c",
                                              ["quote", "caveats"],
                                            ],
                                          ],
                                          [
                                            "define",
                                            "gats",
                                            [
                                              "object/get",
                                              "c",
                                              ["quote", "gates"],
                                            ],
                                          ],
                                          [
                                            "define",
                                            "precs",
                                            [
                                              "object/get",
                                              "c",
                                              ["quote", "precedents"],
                                            ],
                                          ],
                                          [
                                            "define",
                                            "pr",
                                            [
                                              "object/get",
                                              "c",
                                              ["quote", "passedReason"],
                                            ],
                                          ],
                                          [
                                            "define",
                                            "lids",
                                            [
                                              "object/get",
                                              "c",
                                              ["quote", "liveProbeIds"],
                                            ],
                                          ],
                                          [
                                            "ui/accordion",
                                            {
                                              badge: [
                                                "object/get",
                                                "c",
                                                ["quote", "verdict"],
                                              ],
                                              key: [
                                                "string/concat",
                                                "cand-",
                                                [
                                                  "object/get",
                                                  "c",
                                                  ["quote", "id"],
                                                ],
                                              ],
                                              subtitle: [
                                                "object/get",
                                                "c",
                                                ["quote", "id"],
                                              ],
                                              title: [
                                                "object/get",
                                                "c",
                                                ["quote", "title"],
                                              ],
                                              tone: [
                                                "object/get",
                                                "c",
                                                ["quote", "verdictTone"],
                                              ],
                                            },
                                            [
                                              "cond",
                                              [
                                                [
                                                  "number/greaterThan",
                                                  ["array/length", "lids"],
                                                  0,
                                                ],
                                                [
                                                  "ui/text",
                                                  { tone: "ok" },
                                                  [
                                                    "string/concat",
                                                    "Verified live at HEAD by capability probe(s): ",
                                                    [
                                                      "string/join",
                                                      "lids",
                                                      ", ",
                                                    ],
                                                  ],
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                            [
                                              "cond",
                                              [
                                                [
                                                  "boolean/not",
                                                  ["=", "pr", ""],
                                                ],
                                                [
                                                  "ui/alert",
                                                  {
                                                    title: "Passed over",
                                                    tone: "warn",
                                                  },
                                                  "pr",
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                            [
                                              "cond",
                                              [
                                                [
                                                  "number/greaterThan",
                                                  ["array/length", "cavs"],
                                                  0,
                                                ],
                                                [
                                                  "ui/list",
                                                  {
                                                    items: [
                                                      "array/map",
                                                      "cavs",
                                                      [
                                                        "lambda",
                                                        ["txt"],
                                                        { title: "txt" },
                                                      ],
                                                    ],
                                                    title: "Typed Caveats",
                                                  },
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                            [
                                              "cond",
                                              [
                                                [
                                                  "number/greaterThan",
                                                  ["array/length", "gats"],
                                                  0,
                                                ],
                                                [
                                                  "ui/list",
                                                  {
                                                    items: [
                                                      "array/map",
                                                      "gats",
                                                      [
                                                        "lambda",
                                                        ["txt"],
                                                        { title: "txt" },
                                                      ],
                                                    ],
                                                    title: "Required Gates",
                                                  },
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                            [
                                              "cond",
                                              [
                                                [
                                                  "number/greaterThan",
                                                  ["array/length", "precs"],
                                                  0,
                                                ],
                                                [
                                                  "ui/text",
                                                  { tone: "muted" },
                                                  [
                                                    "string/concat",
                                                    "Precedents: ",
                                                    [
                                                      "string/join",
                                                      "precs",
                                                      ", ",
                                                    ],
                                                  ],
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                            [
                                              "cond",
                                              [
                                                [
                                                  "and",
                                                  ["=", "pr", ""],
                                                  [
                                                    "=",
                                                    ["array/length", "lids"],
                                                    0,
                                                  ],
                                                  [
                                                    "=",
                                                    ["array/length", "cavs"],
                                                    0,
                                                  ],
                                                  [
                                                    "=",
                                                    ["array/length", "gats"],
                                                    0,
                                                  ],
                                                  [
                                                    "=",
                                                    ["array/length", "precs"],
                                                    0,
                                                  ],
                                                ],
                                                [
                                                  "ui/text",
                                                  { tone: "muted" },
                                                  "No extra caveats or passed-over notes recorded for this candidate.",
                                                ],
                                              ],
                                              ["else", null],
                                            ],
                                          ],
                                        ],
                                      ],
                                    ],
                                  ],
                                ],
                              ],
                            ],
                          ],
                        ],

                        // TAB 3: Supplementary Docs (build-plan.md, plan.md, etc.)
                        [
                          ["=", "effective_tab", ["quote", "supplementary"]],
                          [
                            "ui/card",
                            { className: "rv-report-card" },
                            [
                              "ui/stack",
                              { gap: "lg" },
                              [
                                "array/map",
                                "supp_docs",
                                [
                                  "lambda",
                                  ["doc"],
                                  [
                                    "ui/stack",
                                    { gap: "md" },
                                    [
                                      "ui/alert",
                                      {
                                        title: [
                                          "object/get",
                                          "doc",
                                          ["quote", "fileName"],
                                        ],
                                        tone: "accent",
                                      },
                                      ["object/get", "doc", ["quote", "title"]],
                                    ],
                                    [
                                      "render_sections",
                                      [
                                        "object/get",
                                        "doc",
                                        ["quote", "sections"],
                                      ],
                                    ],
                                  ],
                                ],
                              ],
                            ],
                          ],
                        ],

                        // TAB 4: Cross-Run Roadmap & Timeline
                        [
                          "else",
                          [
                            "ui/card",
                            { className: "rv-roadmap-card" },
                            [
                              "ui/stack",
                              { gap: "lg" },
                              [
                                "ui/section",
                                {
                                  step: "01",
                                  subtitle: `Global outcome across ${corpus.totalUniqueCandidates} unique candidates evaluated in Lion's research model.`,
                                  title: "Corpus-Wide Outcomes",
                                },
                                [
                                  "ui/chart",
                                  {
                                    data: [
                                      "quote",
                                      [
                                        {
                                          label: "Already built in Lion",
                                          tone: "ok",
                                          value: corpus.totalBuiltCandidates,
                                        },
                                        {
                                          label: "Open roadmap (to_build)",
                                          tone: "accent",
                                          value: corpus.totalToBuildCandidates,
                                        },
                                        {
                                          label: "Deferred / rejected",
                                          tone: "muted",
                                          value: corpus.totalDeferredCandidates,
                                        },
                                      ],
                                    ],
                                  },
                                ],
                              ],
                              [
                                "ui/section",
                                {
                                  step: "02",
                                  subtitle:
                                    "Click any row below to jump directly to the research run that weighed it.",
                                  title: [
                                    "string/concat",
                                    "Cross-Run Candidate Explorer (",
                                    [
                                      "number/toString",
                                      [
                                        "array/length",
                                        "all_candidates_matching",
                                      ],
                                    ],
                                    ")",
                                  ],
                                },
                                [
                                  "ui/select",
                                  {
                                    key: "rv-global-verdict-filter",
                                    label: "Filter candidates by verdict",
                                    onChange: [
                                      "quote",
                                      [
                                        "fact",
                                        ["ui_state", "verdict_filter", "value"],
                                      ],
                                    ],
                                    options: ["quote", verdictFilterOptions],
                                    value: "verdict_filter",
                                  },
                                ],
                                [
                                  "ui/table",
                                  {
                                    columns: [
                                      "quote",
                                      [
                                        { key: "title", label: "Candidate" },
                                        { key: "runId", label: "Run" },
                                        {
                                          key: "verdict",
                                          label: "Verdict & Verification",
                                        },
                                        { key: "stage", label: "Stage" },
                                      ],
                                    ],
                                    onSelect: [
                                      "quote",
                                      [
                                        "begin",
                                        [
                                          "fact",
                                          ["ui_state", "selected", "value"],
                                        ],
                                        [
                                          "fact",
                                          ["ui_state", "tab", "candidates"],
                                        ],
                                      ],
                                    ],
                                    rowKey: "runId",
                                    rows: [
                                      "array/map",
                                      [
                                        "array/slice",
                                        "all_candidates_matching",
                                        0,
                                        60,
                                      ],
                                      [
                                        "lambda",
                                        ["c"],
                                        {
                                          runId: [
                                            "object/get",
                                            "c",
                                            ["quote", "runId"],
                                          ],
                                          stage: [
                                            "object/get",
                                            "c",
                                            ["quote", "stage"],
                                          ],
                                          title: [
                                            "object/get",
                                            "c",
                                            ["quote", "title"],
                                          ],
                                          verdict: [
                                            "ui/stack",
                                            { gap: "sm" },
                                            [
                                              "ui/badge",
                                              {
                                                tone: [
                                                  "object/get",
                                                  "c",
                                                  ["quote", "verdictTone"],
                                                ],
                                              },
                                              [
                                                "object/get",
                                                "c",
                                                ["quote", "verdict"],
                                              ],
                                            ],
                                            [
                                              "ui/badge",
                                              {
                                                tone: [
                                                  "object/get",
                                                  "c",
                                                  ["quote", "verificationTone"],
                                                ],
                                              },
                                              [
                                                "object/get",
                                                "c",
                                                ["quote", "verificationLabel"],
                                              ],
                                            ],
                                          ],
                                        },
                                      ],
                                    ],
                                  },
                                ],
                              ],
                              [
                                "ui/section",
                                {
                                  step: "03",
                                  title: "Research Timeline",
                                },
                                [
                                  "ui/timeline",
                                  {
                                    items: [
                                      "array/map",
                                      "matching_runs",
                                      [
                                        "lambda",
                                        ["r"],
                                        {
                                          detail: [
                                            "object/get",
                                            "r",
                                            ["quote", "summary"],
                                          ],
                                          time: [
                                            "string/concat",
                                            [
                                              "object/get",
                                              "r",
                                              ["quote", "date"],
                                            ],
                                            " · ",
                                            [
                                              "object/get",
                                              "r",
                                              ["quote", "topic"],
                                            ],
                                            " · ",
                                            [
                                              "object/get",
                                              "r",
                                              ["quote", "badgeLabel"],
                                            ],
                                          ],
                                          title: [
                                            "object/get",
                                            "r",
                                            ["quote", "title"],
                                          ],
                                          tone: [
                                            "object/get",
                                            "r",
                                            ["quote", "badgeTone"],
                                          ],
                                        },
                                      ],
                                    ],
                                  },
                                ],
                              ],
                            ],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
      { persist: true },
    ],
    ["view"],
  ];
};

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export interface BuildResearchPageOptions {
  readonly corpus: ResearchCorpus;
  readonly css: string;
  readonly program: readonly unknown[];
  readonly verification?: PublicArtifactVerificationBadge;
}

/**
 * Generates the standalone, live `@lionlang/ui` HTML page (`docs/research.html`)
 * hosted on `lionlang.dev`.
 */
export const buildResearchPageHtml = ({
  corpus,
  css,
  program,
  verification,
}: BuildResearchPageOptions): string => {
  const verifiedBadge = verification
    ? `<span class="rv-verified${verification.passed ? "" : " is-failed"}" data-lion-ui-verified="${verification.passed ? "true" : "false"}">${
        verification.passed
          ? `Verified UI/UX (${escapeHtml(verification.skillLabel ?? "unified-craft")})`
          : `UI/UX Issues: ${verification.violationCount}`
      }</span>`
    : "";

  return `<!doctype html>
<html lang="en" data-lion-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lion Research Runs — Searchable Archive &amp; Live Logic Model</title>
  <meta name="description" content="Search and read all ${corpus.runs.length} Lion research runs (${corpus.totalUniqueCandidates} evaluated candidates, ${corpus.sourceCount} primary sources, ${corpus.claimCount} quoted claims) powered live in-browser by @lionlang/ui.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://lionlang.dev/research.html">
  <meta property="og:title" content="Lion Research Runs — Searchable Archive &amp; Live Logic Model">
  <meta property="og:description" content="Search and read all ${corpus.runs.length} Lion research runs powered live in-browser by @lionlang/ui.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style id="lion-ui-base-css">${css}</style>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--lion-ui-bg, #0b0c10);
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(245, 158, 11, 0.13),
        transparent 70%
      );
      color: var(--lion-ui-fg, #f8f7f4);
      font-family: var(--lion-ui-font-sans, system-ui, sans-serif);
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
    }
    [data-lion-theme="light"] body {
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(194, 101, 12, 0.08),
        transparent 70%
      );
    }
    .rv-header {
      position: sticky;
      top: 0;
      z-index: 30;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.7rem 1.35rem;
      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: color-mix(in srgb, var(--lion-ui-bg, #0b0c10) 84%, transparent);
      backdrop-filter: blur(14px);
    }
    .rv-brand {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.85rem;
      font-weight: 600;
      font-size: 0.92rem;
      letter-spacing: -0.01em;
    }
    .rv-logo {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      color: var(--lion-ui-fg, #f8f7f4);
      text-decoration: none;
      font-weight: 700;
    }
    .rv-logo-mark {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--lion-ui-accent, #f59e0b);
      padding: 0.12rem 0.38rem;
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 6px;
      background: rgba(245, 158, 11, 0.09);
    }
    .rv-brand-sep {
      width: 1px;
      height: 16px;
      background: var(--lion-ui-border-strong, rgba(255,255,255,0.16));
    }
    .rv-brand-sub {
      color: var(--lion-ui-muted, #9e9ca6);
      font-weight: 500;
      font-size: 0.84rem;
    }
    .rv-brand nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin-left: 0.25rem;
    }
    .rv-brand nav a {
      color: var(--lion-ui-muted, #9e9ca6);
      text-decoration: none;
      font-weight: 500;
      font-size: 0.8rem;
      transition: color 0.15s ease;
    }
    .rv-brand nav a:hover,
    .rv-brand nav a[aria-current="page"] {
      color: var(--lion-ui-fg, #f8f7f4);
    }
    .rv-brand nav a[aria-current="page"] {
      color: var(--lion-ui-accent-bright, #fbbf24);
    }
    .rv-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.45rem;
    }
    .rv-btn {
      font: inherit;
      font-size: 0.79rem;
      font-weight: 500;
      border-radius: 8px;
      padding: 0.4rem 0.75rem;
      border: 1px solid var(--lion-ui-border, rgba(255,255,255,0.1));
      background: var(--lion-ui-surface-elevated, #14161f);
      color: var(--lion-ui-fg, #f8f7f4);
      cursor: pointer;
      transition: border-color 0.15s ease, transform 0.15s ease;
    }
    .rv-btn:hover {
      border-color: var(--lion-ui-border-strong, rgba(255,255,255,0.22));
      transform: translateY(-0.5px);
    }
    .rv-status {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.73rem;
      color: var(--lion-ui-ok, #34d399);
      margin-right: 0.35rem;
    }
    .rv-status::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .rv-status[data-error="true"] {
      color: var(--lion-ui-error, #fda4af);
    }
    .rv-shell {
      flex: 1;
      width: 100%;
      max-width: 1320px;
      margin: 0 auto;
      padding: 1.5rem 1.35rem 3.5rem;
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }
    /* Editorial reading ergonomics for Lion UI components inside the research viewer */
    .rv-workspace {
      align-items: start;
    }
    @media (min-width: 821px) {
      .rv-sidebar-card {
        position: sticky;
        top: 4.4rem;
        max-height: calc(100vh - 5.6rem);
        overflow-y: auto;
      }
    }
    .rv-runs-list .lion-ui-list-row {
      padding: 0.75rem 0.85rem;
      align-items: flex-start;
      flex-direction: column;
      gap: 0.45rem;
    }
    .rv-runs-list .lion-ui-list-sub {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      line-height: 1.45;
    }
    .rv-runs-list .lion-ui-list-side {
      width: 100%;
      justify-content: space-between;
    }
    .rv-report-card {
      padding: 1.65rem 1.85rem;
    }
    @media (max-width: 640px) {
      .rv-report-card {
        padding: 1.15rem 1rem;
      }
      .rv-shell {
        padding: 1rem 0.85rem 2.5rem;
      }
    }
    .rv-prose {
      max-width: 74ch;
      font-size: 0.95rem;
      line-height: 1.72;
      color: var(--lion-ui-fg-subtle, #e4e2dc);
    }
    .rv-subheading {
      margin-top: 0.45rem;
      font-size: 0.98rem;
      font-weight: 650;
      color: var(--lion-ui-fg, #f8f7f4);
    }
    .rv-prose-list {
      max-width: 74ch;
      gap: 0.55rem;
      padding-left: 0.1rem;
    }
    .rv-prose-li {
      display: grid;
      grid-template-columns: 1.25rem minmax(0, 1fr);
      align-items: baseline;
      column-gap: 0.45rem;
      flex-wrap: nowrap;
    }
    .rv-prose-li.is-nested {
      margin-left: 1.45rem;
      grid-template-columns: 1.55rem minmax(0, 1fr);
    }
    .rv-prose-marker {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.86rem;
      line-height: 1.65;
      color: var(--lion-ui-accent-bright, #fbbf24);
      user-select: none;
    }
    .rv-prose-li.is-nested .rv-prose-marker {
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .rv-prose-li-content {
      min-width: 0;
      gap: 0.14rem;
    }
    .rv-prose-li-lead {
      font-size: 0.94rem;
      font-weight: 600;
      line-height: 1.55;
      color: var(--lion-ui-fg, #f8f7f4);
    }
    .rv-prose-li-body {
      font-size: 0.94rem;
      font-weight: 400;
      line-height: 1.68;
      color: var(--lion-ui-fg-subtle, #e4e2dc);
    }
    .rv-candidates-card .lion-ui-list-items {
      gap: 0.3rem;
    }
    .rv-candidates-card .lion-ui-list-row {
      background: transparent;
      border: 0;
      border-radius: 0;
      padding: 0.2rem 0 0.2rem 0.95rem;
      position: relative;
    }
    .rv-candidates-card .lion-ui-list-row::before {
      content: "•";
      position: absolute;
      left: 0.1rem;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .rv-candidates-card .lion-ui-list-heading {
      font-weight: 400;
      font-size: 0.88rem;
      line-height: 1.55;
      color: var(--lion-ui-fg-subtle, #e4e2dc);
    }
    .rv-report-section {
      padding-top: 1.35rem;
    }
    .rv-report-section:first-child {
      padding-top: 0;
      border-top: 0;
    }
    .rv-run-title {
      font-family: var(--lion-ui-font-display, Georgia, serif);
      font-size: clamp(1.65rem, 2.5vw, 2.15rem);
      font-weight: 400;
      line-height: 1.15;
    }
    .rv-candidates-card .lion-ui-table th,
    .rv-roadmap-card .lion-ui-table th {
      overflow-wrap: normal;
      word-break: keep-all;
    }
    .rv-candidates-card .lion-ui-table td:nth-child(2),
    .rv-roadmap-card .lion-ui-table td:nth-child(3) {
      min-width: 11.5rem;
    }
    .rv-candidates-card .lion-ui-table td:nth-child(3),
    .rv-candidates-card .lion-ui-table td:nth-child(4),
    .rv-roadmap-card .lion-ui-table td:nth-child(4) {
      min-width: 5.5rem;
      overflow-wrap: normal;
    }
    .lion-ui-table .lion-ui-badge {
      border-radius: 6px;
      line-height: 1.3;
      padding: 0.22rem 0.55rem;
      width: fit-content;
    }
    .rv-footer {
      margin-top: 1.5rem;
      padding-top: 1rem;
      border-top: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      font-size: 0.8rem;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .rv-verified {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.2rem 0.55rem;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
      border: 1px solid var(--lion-ui-ok-border, #10b981);
      color: var(--lion-ui-ok, #34d399);
    }
    .rv-verified.is-failed {
      border-color: var(--lion-ui-error-border, #f43f5e);
      color: var(--lion-ui-error, #fda4af);
    }
  </style>
</head>
<body>
  <!-- Generated from research/ by \`packages/site-runtime/build-artifacts.ts\`. Do not edit by hand. -->
  <header class="rv-header">
    <div class="rv-brand">
      <a class="rv-logo" href="./index.html"><span class="rv-logo-mark">[ ]</span><span>Lion</span></a>
      <span class="rv-brand-sep" aria-hidden="true"></span>
      <span class="rv-brand-sub">Research Runs</span>
      <nav aria-label="Site navigation">
        <a href="./playground.html">Studio</a>
        <a href="./docs.html">Docs</a>
        <a href="./research.html" aria-current="page">Research</a>
        <a href="./llms.txt">llms.txt</a>
        <a href="./changelog.html">Changelog</a>
        <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>
      </nav>
    </div>
    <div class="rv-toolbar">
      <span id="rv-status" class="rv-status">Loading Lion UI...</span>
      <button id="rv-share" class="rv-btn" type="button">Share Run Link</button>
      <button id="rv-theme" class="rv-btn" type="button">Editorial Paper</button>
    </div>
  </header>
  <main class="rv-shell">
    <div id="lion-research-root" data-lion-theme="dark">Loading Lion Research Runs...</div>
    <footer class="rv-footer">
      <span>100% live <strong>@lionlang/ui</strong> · compiled from <code>research/steps/</code> (${corpus.stepCount} steps), <code>research/probes/capabilities/</code> (${corpus.liveProbeCount} live HEAD probes) &amp; <code>research/runs/</code> (${corpus.runs.length} runs)</span>
      ${verifiedBadge}
    </footer>
  </main>
  <script id="lion-research-program" type="application/json">${escapeScriptJson(program)}</script>
  <script type="module">
    import { mountLionArtifact } from "./lion-artifact-runtime.js";

    const root = document.getElementById("lion-research-root");
    const scriptEl = document.getElementById("lion-research-program");
    const statusEl = document.getElementById("rv-status");
    const shareBtn = document.getElementById("rv-share");
    const themeBtn = document.getElementById("rv-theme");

    const setStatus = (text, isError = false) => {
      statusEl.textContent = text;
      statusEl.dataset.error = isError ? "true" : "false";
    };

    const program = JSON.parse(scriptEl.textContent);

    // Apply URL hash deep links (#run=<slug>&q=<query>&tab=<tab>) before initial boot
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const hashRun = hashParams.get("run");
    const hashQuery = hashParams.get("q");
    const hashTab = hashParams.get("tab");
    const factForm = program.find((item) => Array.isArray(item) && item[0] === "fact");
    if (Array.isArray(factForm)) {
      for (const entry of factForm) {
        if (!Array.isArray(entry) || entry[0] !== "ui_state") continue;
        if (entry[1] === "selected" && hashRun) entry[2] = hashRun;
        if (entry[1] === "query" && hashQuery) entry[2] = hashQuery;
        if (entry[1] === "tab" && hashTab) entry[2] = hashTab;
      }
    }

    let currentTheme = "dark";
    const t0 = performance.now();
    let mounted = null;

    const mountWithTheme = () => {
      document.documentElement.dataset.lionTheme = currentTheme;
      root.dataset.lionTheme = currentTheme;
      mounted = mountLionArtifact(root, program, {
        theme: currentTheme,
        onError: (msg) => setStatus("Error: " + msg, true),
        onProgramLoaded: () => {
          const ms = Math.max(1, Math.round(performance.now() - t0));
          setStatus("100% Lion UI · " + ms + " ms");
        },
      });
    };

    mountWithTheme();

    // Keep URL hash synced with selected run when clicking runs in the sidebar
    root.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      const runBtn = target.closest(".rv-runs-list .lion-ui-list-row");
      if (runBtn) {
        requestAnimationFrame(() => {
          const slug = root.querySelector('[data-ui-key="active-run-slug"]')?.textContent?.trim();
          if (slug) {
            history.replaceState(null, "", "#run=" + encodeURIComponent(slug));
          }
          const reader = root.querySelector(".rv-reader-pane");
          if (reader && window.innerWidth <= 820) {
            reader.scrollIntoView({ behavior: "smooth", block: "start" });
          } else if (window.scrollY > 420) {
            const ws = root.querySelector(".rv-workspace");
            ws?.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
      }
    });

    themeBtn.addEventListener("click", () => {
      currentTheme = currentTheme === "dark" ? "light" : "dark";
      document.documentElement.dataset.lionTheme = currentTheme;
      root.dataset.lionTheme = currentTheme;
      themeBtn.textContent = currentTheme === "dark" ? "Editorial Paper" : "Obsidian Dark";
    });

    shareBtn.addEventListener("click", async () => {
      const slug = root.querySelector('[data-ui-key="active-run-slug"]')?.textContent?.trim() ?? "";
      const input = root.querySelector('[data-ui-key="rv-search-input"] input');
      const q = input && "value" in input ? String(input.value).trim() : "";
      const params = new URLSearchParams();
      if (slug) params.set("run", slug);
      if (q) params.set("q", q);
      const hash = params.toString() ? "#" + params.toString() : "";
      history.replaceState(null, "", hash || location.pathname);
      try {
        await navigator.clipboard?.writeText(location.href);
        setStatus("Copied link for " + (slug || "archive"));
      } catch {
        setStatus("Updated URL for " + (slug || "archive"));
      }
    });
  </script>
</body>
</html>
`;
};
