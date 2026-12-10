/**
 * Lion Research Runs Viewer generator (docs/research.html) powered live by @lionlang/ui.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import type { PublicArtifactVerificationBadge } from "@lionlang/ui/artifact";
import { escapeHtmlAttr, escapeScriptJson } from "@lionlang/ui/html";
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
import {
  selectInlineRunIds,
  shardFilenameForRun,
} from "./research-viewer-shards-kernel.ts";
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

export interface ResearchViewerProgramOptions {
  readonly inlineRunDocIds?: readonly string[];
}

export interface ResearchRunShard {
  readonly bytes: number;
  readonly content: string;
  readonly filename: string;
  readonly id: string;
  readonly sha256: string;
}

export interface ResearchShardBundle {
  readonly manifestJson: string;
  readonly shards: readonly ResearchRunShard[];
}

export interface ResearchArtifactOutput {
  readonly content: string;
  readonly path: string;
}

export interface BuildResearchPageOptions {
  readonly corpus: ResearchCorpus;
  readonly css: string;
  readonly program: readonly unknown[];
  readonly shardBaseUrl?: string | undefined;
  readonly verification?: PublicArtifactVerificationBadge | undefined;
}

export interface DeclarativeResearchStepPartition {
  readonly batchable: boolean;
  readonly factAtoms: readonly unknown[];
  readonly invariants: readonly unknown[];
  readonly relations: readonly unknown[];
  readonly rules: readonly unknown[];
  readonly schemas: readonly unknown[];
}

export type RunStatusBucket = "analysis" | "built" | "roadmap";

const STEP_TS_RE = /^(\d{8}-\d{6})-(.+)$/;

const STEP_NUM_RE = /^(\d+)([a-z]*)-(.*)$/;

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

/** Deterministic natural numeric and timestamp-slug comparator for research/steps/*.json filenames. */
export const compareResearchStepFiles = (a: string, b: string): number => {
  const tsA = STEP_TS_RE.exec(a);
  const tsB = STEP_TS_RE.exec(b);
  const numA = tsA ? null : STEP_NUM_RE.exec(a);
  const numB = tsB ? null : STEP_NUM_RE.exec(b);
  const tierA = numA ? 0 : tsA ? 1 : 2;
  const tierB = numB ? 0 : tsB ? 1 : 2;
  if (tierA !== tierB) {
    return tierA - tierB;
  }
  if (tierA === 0 && numA && numB) {
    const nA = Number.parseInt(numA[1] || "0", 10);
    const nB = Number.parseInt(numB[1] || "0", 10);
    if (nA !== nB) {
      return nA - nB;
    }
    const sA = numA[2] || "";
    const sB = numB[2] || "";
    if (sA !== sB) {
      return sA < sB ? -1 : 1;
    }
  }
  if (tierA === 1 && tsA && tsB) {
    const kA = tsA[1] || "";
    const kB = tsB[1] || "";
    if (kA !== kB) {
      return kA < kB ? -1 : 1;
    }
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const replayResearchDatabase = async (
  repository: string
): Promise<{
  readonly liveReport: LiveCapabilityProbeReport;
  readonly snapshot: ResearchModelSnapshot;
  readonly stepCount: number;
}> => {
  const stepsDir = join(repository, "research/steps");
  const stepFiles = readdirSync(stepsDir)
    .filter((file) => file.endsWith(".json") && !file.endsWith(".src.json"))
    .sort(compareResearchStepFiles);
  const stepSources = stepFiles.map((file) => ({
    file,
    raw: readFileSync(join(stepsDir, file), "utf8"),
  }));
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
  const cacheDisabled = process.env.LION_NO_RESEARCH_SNAPSHOT_CACHE === "1";
  const cacheKey = computeResearchSnapshotCacheKey(stepSources, liveReport);
  const cachePath = resolveResearchSnapshotCachePath(repository);
  if (!cacheDisabled) {
    const cached = readResearchSnapshotCache(cachePath, cacheKey);
    if (cached !== undefined) {
      return { liveReport, snapshot: cached, stepCount: stepFiles.length };
    }
  }
  const programs = stepSources.map((s) => JSON.parse(s.raw) as unknown);
  const liveProgram = buildLiveProbesStepProgram(liveReport);
  const db = await replayResearchSteps(programs, liveProgram);
  const snapshot = await queryModelSnapshot(db);
  if (!cacheDisabled) {
    writeResearchSnapshotCache(cachePath, cacheKey, snapshot);
  }
  return { liveReport, snapshot, stepCount: stepFiles.length };
};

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

const buildCandidateIndex = (
  snapshot: ResearchModelSnapshot
): {
  readonly candidates: readonly ResearchCandidateEntry[];
  readonly candidatesByRun: ReadonlyMap<
    string,
    readonly ResearchCandidateEntry[]
  >;
  readonly toBuildSet: ReadonlySet<string>;
  readonly verdictById: ReadonlyMap<string, string>;
} => {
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
    readmeEntry?.question?.split(QUESTION_SPLIT_RE)?.[0] ||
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

export const loadResearchCorpus = async (
  repository: string
): Promise<ResearchCorpus> => {
  const __res = await replayResearchDatabase(repository);
  const liveReport = __res.liveReport;
  const snapshot = __res.snapshot;
  const stepCount = __res.stepCount;
  const __idx = buildCandidateIndex(snapshot);
  const candidates = __idx.candidates;
  const candidatesByRun = __idx.candidatesByRun;
  const toBuildSet = __idx.toBuildSet;
  const verdictById = __idx.verdictById;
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
    .sort(compareResearchStepFiles);
  const rawRuns = runSlugs.map((slug) =>
    loadRunEntry(
      runsDir,
      slug,
      readmeTable.get(slug),
      candidatesByRun.get(slug) ?? [],
      liveProbesByRun.get(slug) ?? 0
    )
  );
  const _sorted = rawRuns.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) {
      return dateCmp;
    }
    const stepCmp =
      extractFirstStepNumber(b.steps) - extractFirstStepNumber(a.steps);
    return stepCmp === 0 ? a.id.localeCompare(b.id) : stepCmp;
  });
  const runs: ResearchRunEntry[] = _sorted.map((entry, idx) => ({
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

/** Builds deterministic per-run JSON shards and a SHA-256 manifest so docs/research.html can switch to lazy run-detail loading cleanly above threshold. */
export const buildResearchRunShards = (
  corpus: ResearchCorpus
): ResearchShardBundle => {
  const shards = [] as ResearchRunShard[];
  const manifestEntries = [] as Record<string, unknown>[];
  for (const r of corpus.runs) {
    const filename = shardFilenameForRun(r.id);
    if (filename.length === 0) {
      continue;
    }
    const content = `${JSON.stringify({ baseline: r.baseline, id: r.id, sections: r.sections, sourcesNote: r.sourcesNote, supplementary: r.supplementary })}${"\n"}`;
    const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
    const bytes = Buffer.byteLength(content, "utf8");
    shards.push({ bytes, content, filename, id: r.id, sha256 });
    manifestEntries.push({ bytes, filename, id: r.id, sha256 });
  }
  const manifestJson = `${JSON.stringify({ entries: manifestEntries, runCount: shards.length, version: 1 }, null, 2)}${"\n"}`;
  return { manifestJson, shards };
};

export const buildResearchViewerProgram = (
  corpus: ResearchCorpus,
  options: ResearchViewerProgramOptions = {}
): readonly unknown[] => {
  const defaultRunId = corpus.runs[0]?.id ?? "";
  const inlineIds = options.inlineRunDocIds;
  const inlineSet = inlineIds ? new Set<string>(inlineIds) : null;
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
  const docRuns = inlineSet
    ? corpus.runs.filter((r: ResearchRunEntry) => inlineSet.has(r.id))
    : corpus.runs;
  const runDocFacts = docRuns.map((r) => [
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
      { fulltext: ["search_text"], key: ["id"] },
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
      { fulltext: ["search_text"], key: ["id", "run_id"] },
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
    [
      "define",
      "step_num",
      ["lambda", ["n"], ["string/padStart", ["number/toString", "n"], 2, "0"]],
      { persist: true },
    ],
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
            "run_bm25_hits",
            [
              "cond",
              [
                ["=", "q_clean", ""],
                ["quote", []],
              ],
              [
                "else",
                [
                  "db/search",
                  "run_meta",
                  "search_text",
                  "q_clean",
                  { limit: 200 },
                ],
              ],
            ],
          ],
          [
            "define",
            "run_search_hits",
            [
              "cond",
              [
                ["=", "q_clean", ""],
                ["quote", []],
              ],
              [
                ["number/greaterThan", ["array/length", "run_bm25_hits"], 0],
                "run_bm25_hits",
              ],
              [
                "else",
                [
                  "db/search",
                  "run_meta",
                  "search_text",
                  "q_clean",
                  { fuzziness: 1, limit: 200 },
                ],
              ],
            ],
          ],
          [
            "define",
            "run_hit_ids",
            [
              "array/map",
              "run_search_hits",
              ["lambda", ["h"], ["object/get", "h", ["quote", "id"]]],
            ],
          ],
          [
            "define",
            "exact_runs",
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
                    "or",
                    ["=", "q_clean", ""],
                    [
                      "matches_terms",
                      ["object/get", "r", ["quote", "searchText"]],
                      "terms",
                    ],
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "filtered_unsorted",
            [
              "cond",
              [
                [
                  "or",
                  ["=", "q_clean", ""],
                  ["number/greaterThan", ["array/length", "exact_runs"], 0],
                ],
                "exact_runs",
              ],
              [
                "else",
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
                        "array/includes?",
                        "run_hit_ids",
                        ["object/get", "r", ["quote", "id"]],
                      ],
                    ],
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
          [
            "define",
            "cand_bm25_hits",
            [
              "cond",
              [
                [
                  "or",
                  ["=", "q_clean", ""],
                  ["boolean/not", ["=", "effective_tab", ["quote", "roadmap"]]],
                ],
                ["quote", []],
              ],
              [
                "else",
                [
                  "db/search",
                  "candidate_row",
                  "search_text",
                  "q_clean",
                  { limit: 500 },
                ],
              ],
            ],
          ],
          [
            "define",
            "cand_search_hits",
            [
              "cond",
              [
                [
                  "or",
                  ["=", "q_clean", ""],
                  ["boolean/not", ["=", "effective_tab", ["quote", "roadmap"]]],
                ],
                ["quote", []],
              ],
              [
                ["number/greaterThan", ["array/length", "cand_bm25_hits"], 0],
                "cand_bm25_hits",
              ],
              [
                "else",
                [
                  "db/search",
                  "candidate_row",
                  "search_text",
                  "q_clean",
                  { fuzziness: 1, limit: 500 },
                ],
              ],
            ],
          ],
          [
            "define",
            "cand_hit_ids",
            [
              "array/map",
              "cand_search_hits",
              ["lambda", ["h"], ["object/get", "h", ["quote", "id"]]],
            ],
          ],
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
                        "or",
                        ["=", "q_clean", ""],
                        [
                          "array/includes?",
                          "cand_hit_ids",
                          ["object/get", "c", ["quote", "id"]],
                        ],
                        [
                          "matches_terms",
                          ["object/get", "c", ["quote", "searchText"]],
                          "terms",
                        ],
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
          [
            "ui/stack",
            { className: "rv-app", gap: "lg" },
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
            [
              "ui/split",
              { className: "rv-workspace", gap: "lg", ratio: "1:2" },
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
                        { title: "No matching research runs", tone: "warn" },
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
                            columns: 2,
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
                                { step: "03", title: "Research Timeline" },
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

export const buildResearchPageHtml = (
  options: BuildResearchPageOptions
): string => {
  const { corpus, css, program, verification } = options;
  const verifiedBadge = verification
    ? `<span class="rv-verified${verification.passed ? "" : " is-failed"}" data-lion-ui-verified="${verification.passed ? "true" : "false"}">${verification.passed ? `Verified UI/UX (${escapeHtmlAttr(verification.skillLabel ?? "unified-craft")})` : `UI/UX Issues: ${verification.violationCount}`}</span>`
    : "";
  return `<!doctype html>\n<html lang="en" data-lion-theme="dark">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Lion Research Runs — Searchable Archive &amp; Live Logic Model</title>\n  <meta name="description" content="Search and read all ${corpus.runs.length} Lion research runs (${corpus.totalUniqueCandidates} evaluated candidates, ${corpus.sourceCount} primary sources, ${corpus.claimCount} quoted claims) powered live in-browser by @lionlang/ui.">\n  <meta property="og:type" content="website">\n  <meta property="og:url" content="https://lionlang.dev/research.html">\n  <meta property="og:title" content="Lion Research Runs — Searchable Archive &amp; Live Logic Model">\n  <meta property="og:description" content="Search and read all ${corpus.runs.length} Lion research runs powered live in-browser by @lionlang/ui.">\n  <link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n  <style id="lion-ui-base-css">${css}</style>\n  <style>\n    * { box-sizing: border-box; }\n    body {\n      margin: 0;\n      min-height: 100vh;\n      background-color: var(--lion-ui-bg, #0b0c10);\n      background-image: radial-gradient(\n        ellipse 74% 38% at 62% -8%,\n        rgba(245, 158, 11, 0.13),\n        transparent 70%\n      );\n      color: var(--lion-ui-fg, #f8f7f4);\n      font-family: var(--lion-ui-font-sans, system-ui, sans-serif);\n      -webkit-font-smoothing: antialiased;\n      display: flex;\n      flex-direction: column;\n    }\n    [data-lion-theme="light"] body {\n      background-image: radial-gradient(\n        ellipse 74% 38% at 62% -8%,\n        rgba(194, 101, 12, 0.08),\n        transparent 70%\n      );\n    }\n    .rv-header {\n      position: sticky;\n      top: 0;\n      z-index: 30;\n      display: flex;\n      flex-wrap: wrap;\n      align-items: center;\n      justify-content: space-between;\n      gap: 0.75rem;\n      padding: 0.7rem 1.35rem;\n      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));\n      background: color-mix(in srgb, var(--lion-ui-bg, #0b0c10) 84%, transparent);\n      backdrop-filter: blur(14px);\n    }\n    .rv-brand {\n      display: flex;\n      flex-wrap: wrap;\n      align-items: center;\n      gap: 0.85rem;\n      font-weight: 600;\n      font-size: 0.92rem;\n      letter-spacing: -0.01em;\n    }\n    .rv-logo {\n      display: inline-flex;\n      align-items: center;\n      gap: 0.45rem;\n      color: var(--lion-ui-fg, #f8f7f4);\n      text-decoration: none;\n      font-weight: 700;\n    }\n    .rv-logo-mark {\n      font-family: var(--lion-ui-font-mono, monospace);\n      font-size: 0.8rem;\n      font-weight: 700;\n      color: var(--lion-ui-accent, #f59e0b);\n      padding: 0.12rem 0.38rem;\n      border: 1px solid rgba(245, 158, 11, 0.35);\n      border-radius: 6px;\n      background: rgba(245, 158, 11, 0.09);\n    }\n    .rv-brand-sep {\n      width: 1px;\n      height: 16px;\n      background: var(--lion-ui-border-strong, rgba(255,255,255,0.16));\n    }\n    .rv-brand-sub {\n      color: var(--lion-ui-muted, #9e9ca6);\n      font-weight: 500;\n      font-size: 0.84rem;\n    }\n    .rv-brand nav {\n      display: flex;\n      flex-wrap: wrap;\n      align-items: center;\n      gap: 0.75rem;\n      margin-left: 0.25rem;\n    }\n    .rv-brand nav a {\n      color: var(--lion-ui-muted, #9e9ca6);\n      text-decoration: none;\n      font-weight: 500;\n      font-size: 0.8rem;\n      transition: color 0.15s ease;\n    }\n    .rv-brand nav a:hover,\n    .rv-brand nav a[aria-current="page"] {\n      color: var(--lion-ui-fg, #f8f7f4);\n    }\n    .rv-brand nav a[aria-current="page"] {\n      color: var(--lion-ui-accent-bright, #fbbf24);\n    }\n    .rv-toolbar {\n      display: flex;\n      flex-wrap: wrap;\n      align-items: center;\n      gap: 0.45rem;\n    }\n    .rv-btn {\n      font: inherit;\n      font-size: 0.79rem;\n      font-weight: 500;\n      border-radius: 8px;\n      padding: 0.4rem 0.75rem;\n      border: 1px solid var(--lion-ui-border, rgba(255,255,255,0.1));\n      background: var(--lion-ui-surface-elevated, #14161f);\n      color: var(--lion-ui-fg, #f8f7f4);\n      cursor: pointer;\n      transition: border-color 0.15s ease, transform 0.15s ease;\n    }\n    .rv-btn:hover {\n      border-color: var(--lion-ui-border-strong, rgba(255,255,255,0.22));\n      transform: translateY(-0.5px);\n    }\n    .rv-status {\n      display: inline-flex;\n      align-items: center;\n      gap: 0.4rem;\n      font-family: var(--lion-ui-font-mono, monospace);\n      font-size: 0.73rem;\n      color: var(--lion-ui-ok, #34d399);\n      margin-right: 0.35rem;\n    }\n    .rv-status::before {\n      content: "";\n      width: 6px;\n      height: 6px;\n      border-radius: 999px;\n      background: currentColor;\n    }\n    .rv-status[data-error="true"] {\n      color: var(--lion-ui-error, #fda4af);\n    }\n    .rv-shell {\n      flex: 1;\n      width: 100%;\n      max-width: 1320px;\n      margin: 0 auto;\n      padding: 1.5rem 1.35rem 3.5rem;\n      display: flex;\n      flex-direction: column;\n      gap: 1.25rem;\n    }\n    /* Editorial reading ergonomics for Lion UI components inside the research viewer */\n    .rv-workspace {\n      align-items: start;\n    }\n    @media (min-width: 821px) {\n      .rv-sidebar-card {\n        position: sticky;\n        top: 4.4rem;\n        max-height: calc(100vh - 5.6rem);\n        overflow-y: auto;\n      }\n    }\n    .rv-runs-list .lion-ui-list-row {\n      padding: 0.75rem 0.85rem;\n      align-items: flex-start;\n      flex-direction: column;\n      gap: 0.45rem;\n    }\n    .rv-runs-list .lion-ui-list-sub {\n      display: -webkit-box;\n      -webkit-line-clamp: 2;\n      -webkit-box-orient: vertical;\n      overflow: hidden;\n      line-height: 1.45;\n    }\n    .rv-runs-list .lion-ui-list-side {\n      width: 100%;\n      justify-content: space-between;\n    }\n    .rv-report-card {\n      padding: 1.65rem 1.85rem;\n    }\n    @media (max-width: 640px) {\n      .rv-report-card {\n        padding: 1.15rem 1rem;\n      }\n      .rv-shell {\n        padding: 1rem 0.85rem 2.5rem;\n      }\n    }\n    .rv-prose {\n      max-width: 74ch;\n      font-size: 0.95rem;\n      line-height: 1.72;\n      color: var(--lion-ui-fg-subtle, #e4e2dc);\n    }\n    .rv-subheading {\n      margin-top: 0.45rem;\n      font-size: 0.98rem;\n      font-weight: 650;\n      color: var(--lion-ui-fg, #f8f7f4);\n    }\n    .rv-prose-list {\n      max-width: 74ch;\n      gap: 0.55rem;\n      padding-left: 0.1rem;\n    }\n    .rv-prose-li {\n      display: grid;\n      grid-template-columns: 1.25rem minmax(0, 1fr);\n      align-items: baseline;\n      column-gap: 0.45rem;\n      flex-wrap: nowrap;\n    }\n    .rv-prose-li.is-nested {\n      margin-left: 1.45rem;\n      grid-template-columns: 1.55rem minmax(0, 1fr);\n    }\n    .rv-prose-marker {\n      font-family: var(--lion-ui-font-mono, monospace);\n      font-size: 0.86rem;\n      line-height: 1.65;\n      color: var(--lion-ui-accent-bright, #fbbf24);\n      user-select: none;\n    }\n    .rv-prose-li.is-nested .rv-prose-marker {\n      color: var(--lion-ui-muted, #9e9ca6);\n    }\n    .rv-prose-li-content {\n      min-width: 0;\n      gap: 0.14rem;\n    }\n    .rv-prose-li-lead {\n      font-size: 0.94rem;\n      font-weight: 600;\n      line-height: 1.55;\n      color: var(--lion-ui-fg, #f8f7f4);\n    }\n    .rv-prose-li-body {\n      font-size: 0.94rem;\n      font-weight: 400;\n      line-height: 1.68;\n      color: var(--lion-ui-fg-subtle, #e4e2dc);\n    }\n    .rv-candidates-card .lion-ui-list-items {\n      gap: 0.3rem;\n    }\n    .rv-candidates-card .lion-ui-list-row {\n      background: transparent;\n      border: 0;\n      border-radius: 0;\n      padding: 0.2rem 0 0.2rem 0.95rem;\n      position: relative;\n    }\n    .rv-candidates-card .lion-ui-list-row::before {\n      content: "•";\n      position: absolute;\n      left: 0.1rem;\n      color: var(--lion-ui-muted, #9e9ca6);\n    }\n    .rv-candidates-card .lion-ui-list-heading {\n      font-weight: 400;\n      font-size: 0.88rem;\n      line-height: 1.55;\n      color: var(--lion-ui-fg-subtle, #e4e2dc);\n    }\n    .rv-report-section {\n      padding-top: 1.35rem;\n    }\n    .rv-report-section:first-child {\n      padding-top: 0;\n      border-top: 0;\n    }\n    .rv-run-title {\n      font-family: var(--lion-ui-font-display, Georgia, serif);\n      font-size: clamp(1.65rem, 2.5vw, 2.15rem);\n      font-weight: 400;\n      line-height: 1.15;\n    }\n    .rv-candidates-card .lion-ui-table th,\n    .rv-roadmap-card .lion-ui-table th {\n      overflow-wrap: normal;\n      word-break: keep-all;\n    }\n    .rv-candidates-card .lion-ui-table td:nth-child(2),\n    .rv-roadmap-card .lion-ui-table td:nth-child(3) {\n      min-width: 11.5rem;\n    }\n    .rv-candidates-card .lion-ui-table td:nth-child(3),\n    .rv-candidates-card .lion-ui-table td:nth-child(4),\n    .rv-roadmap-card .lion-ui-table td:nth-child(4) {\n      min-width: 5.5rem;\n      overflow-wrap: normal;\n    }\n    .lion-ui-table .lion-ui-badge {\n      border-radius: 6px;\n      line-height: 1.3;\n      padding: 0.22rem 0.55rem;\n      width: fit-content;\n      max-width: 100%;\n      white-space: normal;\n      overflow-wrap: anywhere;\n      word-break: break-word;\n    }\n    @media (max-width: 640px) {\n      .rv-candidates-card .lion-ui-table td,\n      .rv-roadmap-card .lion-ui-table td {\n        min-width: 0;\n        overflow-wrap: anywhere;\n      }\n    }\n    .rv-footer {\n      margin-top: 1.5rem;\n      padding-top: 1rem;\n      border-top: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));\n      display: flex;\n      flex-wrap: wrap;\n      align-items: center;\n      justify-content: space-between;\n      gap: 0.75rem;\n      font-size: 0.8rem;\n      color: var(--lion-ui-muted, #9e9ca6);\n    }\n    .rv-verified {\n      display: inline-flex;\n      align-items: center;\n      gap: 0.35rem;\n      padding: 0.2rem 0.55rem;\n      border-radius: 999px;\n      font-size: 0.75rem;\n      font-weight: 600;\n      border: 1px solid var(--lion-ui-ok-border, #10b981);\n      color: var(--lion-ui-ok, #34d399);\n    }\n    .rv-verified.is-failed {\n      border-color: var(--lion-ui-error-border, #f43f5e);\n      color: var(--lion-ui-error, #fda4af);\n    }\n  </style>\n</head>\n<body>\n  <!-- Generated from research/ by \`packages/site-runtime/build-artifacts.ts\`. Do not edit by hand. -->\n  <header class="rv-header">\n    <div class="rv-brand">\n      <a class="rv-logo" href="./index.html"><span class="rv-logo-mark">[ ]</span><span>Lion</span></a>\n      <span class="rv-brand-sep" aria-hidden="true"></span>\n      <span class="rv-brand-sub">Research Runs</span>\n      <nav aria-label="Site navigation">\n        <a href="./playground.html">Studio</a>\n        <a href="./docs.html">Docs</a>\n        <a href="./artifacts/capability-atlas.html">Capabilities</a>\n        <a href="./updates.html">Updates</a>\n        <a href="./llms.txt">llms.txt</a>\n        <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>\n      </nav>\n    </div>\n    <div class="rv-toolbar">\n      <span id="rv-status" class="rv-status">Loading Lion UI...</span>\n      <button id="rv-share" class="rv-btn" type="button">Share Run Link</button>\n      <button id="rv-theme" class="rv-btn" type="button">Editorial Paper</button>\n    </div>\n  </header>\n  <main class="rv-shell">\n    <div id="lion-research-root" data-lion-theme="dark">Loading Lion Research Runs...</div>\n    <footer class="rv-footer">\n      <span>100% live <strong>@lionlang/ui</strong> · compiled from <code>research/steps/</code> (${corpus.stepCount} steps), <code>research/probes/capabilities/</code> (${corpus.liveProbeCount} live HEAD probes) &amp; <code>research/runs/</code> (${corpus.runs.length} runs)</span>\n      ${verifiedBadge}\n    </footer>\n  </main>\n  <script id="lion-research-program" type="application/json">${escapeScriptJson(program)}</script>\n  <script type="module">\n    import { mountLionArtifact } from "./lion-artifact-runtime.js";\n\n    const root = document.getElementById("lion-research-root");\n    const scriptEl = document.getElementById("lion-research-program");\n    const statusEl = document.getElementById("rv-status");\n    const shareBtn = document.getElementById("rv-share");\n    const themeBtn = document.getElementById("rv-theme");\n\n    const setStatus = (text, isError = false) => {\n      statusEl.textContent = text;\n      statusEl.dataset.error = isError ? "true" : "false";\n    };\n\n    const program = JSON.parse(scriptEl.textContent);\n\n    // Apply URL hash deep links (#run=<slug>&q=<query>&tab=<tab>) before initial boot\n    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));\n    const hashRun = hashParams.get("run");\n    const hashQuery = hashParams.get("q");\n    const hashTab = hashParams.get("tab");\n    const factForm = program.find((item) => Array.isArray(item) && item[0] === "fact");\n    if (Array.isArray(factForm)) {\n      for (const entry of factForm) {\n        if (!Array.isArray(entry) || entry[0] !== "ui_state") continue;\n        if (entry[1] === "selected" && hashRun) entry[2] = hashRun;\n        if (entry[1] === "query" && hashQuery) entry[2] = hashQuery;\n        if (entry[1] === "tab" && hashTab) entry[2] = hashTab;\n      }\n    }\n\n    let currentTheme = "dark";\n    const t0 = performance.now();\n    let mounted = null;\n\n    const mountWithTheme = () => {\n      document.documentElement.dataset.lionTheme = currentTheme;\n      root.dataset.lionTheme = currentTheme;\n      mounted = mountLionArtifact(root, program, {\n        theme: currentTheme,\n        onError: (msg) => setStatus("Error: " + msg, true),\n        onProgramLoaded: () => {\n          const ms = Math.max(1, Math.round(performance.now() - t0));\n          setStatus("100% Lion UI · " + ms + " ms");\n        },\n      });\n    };\n\n    mountWithTheme();\n\n    // Keep URL hash synced with selected run when clicking runs in the sidebar\n    root.addEventListener("click", (ev) => {\n      const target = ev.target instanceof Element ? ev.target : null;\n      if (!target) return;\n      const runBtn = target.closest(".rv-runs-list .lion-ui-list-row");\n      if (runBtn) {\n        requestAnimationFrame(() => {\n          const slug = root.querySelector('[data-ui-key="active-run-slug"]')?.textContent?.trim();\n          if (slug) {\n            history.replaceState(null, "", "#run=" + encodeURIComponent(slug));\n          }\n          const reader = root.querySelector(".rv-reader-pane");\n          if (reader && window.innerWidth <= 820) {\n            reader.scrollIntoView({ behavior: "smooth", block: "start" });\n          } else if (window.scrollY > 420) {\n            const ws = root.querySelector(".rv-workspace");\n            ws?.scrollIntoView({ behavior: "smooth", block: "start" });\n          }\n        });\n      }\n    });\n\n    themeBtn.addEventListener("click", () => {\n      currentTheme = currentTheme === "dark" ? "light" : "dark";\n      document.documentElement.dataset.lionTheme = currentTheme;\n      root.dataset.lionTheme = currentTheme;\n      themeBtn.textContent = currentTheme === "dark" ? "Editorial Paper" : "Obsidian Dark";\n    });\n\n    shareBtn.addEventListener("click", async () => {\n      const slug = root.querySelector('[data-ui-key="active-run-slug"]')?.textContent?.trim() ?? "";\n      const input = root.querySelector('[data-ui-key="rv-search-input"] input');\n      const q = input && "value" in input ? String(input.value).trim() : "";\n      const params = new URLSearchParams();\n      if (slug) params.set("run", slug);\n      if (q) params.set("q", q);\n      const hash = params.toString() ? "#" + params.toString() : "";\n      history.replaceState(null, "", hash || location.pathname);\n      try {\n        await navigator.clipboard?.writeText(location.href);\n        setStatus("Copied link for " + (slug || "archive"));\n      } catch {\n        setStatus("Updated URL for " + (slug || "archive"));\n      }\n    });\n  </script>\n</body>\n</html>\n`;
};

/** Produces docs/research.html (and per-run JSON shards + manifest under docs/research-shards/ whenever sharded is true). */
export const buildResearchArtifactOutputs = (
  options: BuildResearchPageOptions,
  docsDir: string,
  sharded: boolean
): readonly ResearchArtifactOutput[] => {
  const corpus = options.corpus;
  const out = [] as ResearchArtifactOutput[];
  if (!sharded) {
    out.push({
      content: buildResearchPageHtml(options),
      path: join(docsDir, "research.html"),
    });
    return out;
  }
  const allIds = corpus.runs.map((r: ResearchRunEntry) => r.id);
  const firstId = corpus.runs[0]?.id ?? "";
  const inlineIds = selectInlineRunIds(allIds, firstId, true);
  const shardedProgram = buildResearchViewerProgram(corpus, {
    inlineRunDocIds: inlineIds,
  });
  const bundle = buildResearchRunShards(corpus);
  const shardsDir = join(docsDir, "research-shards");
  out.push({
    content: buildResearchPageHtml({
      corpus,
      css: options.css,
      program: shardedProgram,
      shardBaseUrl: "./research-shards/",
      verification: options.verification,
    }),
    path: join(docsDir, "research.html"),
  });
  out.push({
    content: bundle.manifestJson,
    path: join(shardsDir, "manifest.json"),
  });
  for (const shard of bundle.shards) {
    out.push({ content: shard.content, path: join(shardsDir, shard.filename) });
  }
  return out;
};

const containsWasHead = (node: unknown): boolean => {
  if (!Array.isArray(node)) {
    return false;
  }
  if (node[0] === "was") {
    return true;
  }
  for (const item of node) {
    if (containsWasHead(item)) {
      return true;
    }
  }
  return false;
};

/** Partitions declarative research step programs into schemas, relations, rules, merged facts, and invariants so replay avoids O(N^2) per-step invariant re-evaluation. */
export const partitionDeclarativeResearchSteps = (
  programs: readonly unknown[]
): DeclarativeResearchStepPartition => {
  const schemas: unknown[] = [];
  const relations: unknown[] = [];
  const rules: unknown[] = [];
  const invariants: unknown[] = [];
  const factAtoms: unknown[] = [];
  const nonBatchable: DeclarativeResearchStepPartition = {
    batchable: false,
    factAtoms: [],
    invariants: [],
    relations: [],
    rules: [],
    schemas: [],
  };
  for (const program of programs) {
    const forms =
      Array.isArray(program) && program[0] === "begin"
        ? program.slice(1)
        : [program];
    for (const form of forms) {
      if (typeof form === "string") {
        continue;
      }
      if (!Array.isArray(form)) {
        return nonBatchable;
      }
      const head = form[0];
      if (head === "schema") {
        schemas.push(form);
      } else if (head === "relation") {
        relations.push(form);
      } else if (head === "rule") {
        rules.push(form);
      } else if (head === "invariant") {
        if (containsWasHead(form)) {
          return nonBatchable;
        }
        invariants.push(form);
      } else if (head === "fact") {
        for (let i = 1; i < form.length; i += 1) {
          factAtoms.push(form[i]);
        }
      } else {
        return nonBatchable;
      }
    }
  }
  return { batchable: true, factAtoms, invariants, relations, rules, schemas };
};

/** Computes a deterministic SHA-256 cache key covering sorted research step sources and freshly evaluated live capability probe results. */
export const computeResearchSnapshotCacheKey = (
  stepSources: readonly { readonly file: string; readonly raw: string }[],
  liveReport: LiveCapabilityProbeReport
): string => {
  const hash = createHash("sha256");
  hash.update("lion-research-snapshot-v1\n");
  for (const step of stepSources) {
    hash.update(`step:${step.file}\n${step.raw}\n`);
  }
  for (const res of liveReport.results) {
    hash.update(
      `probe:${res.id}|${res.feature}|${String(res.has)}|${String(res.ok)}|${res.run}\n`
    );
  }
  return hash.digest("hex");
};

/** Resolves the shared content-addressed research snapshot cache path under the enclosing git common dir (shared across detached merge-queue worktrees) or .cache outside git. */
export const resolveResearchSnapshotCachePath = (
  repository: string
): string => {
  const dotGit = join(repository, ".git");
  try {
    if (existsSync(dotGit)) {
      let gitDir = dotGit;
      if (statSync(dotGit).isFile()) {
        const raw = readFileSync(dotGit, "utf8").trim();
        if (raw.startsWith("gitdir:")) {
          gitDir = resolve(repository, raw.slice(7).trim());
        }
      }
      let commonDir = gitDir;
      const commonFile = join(gitDir, "commondir");
      if (existsSync(commonFile)) {
        const relCommon = readFileSync(commonFile, "utf8").trim();
        if (relCommon.length > 0) {
          commonDir = resolve(gitDir, relCommon);
        }
      }
      return join(commonDir, "lion-research-snapshot-cache.json");
    }
  } catch (_err) {
    undefined;
  }
  return join(repository, ".cache/research-snapshot-cache.json");
};

const readResearchSnapshotCache = (
  cachePath: string,
  cacheKey: string
): ResearchModelSnapshot | undefined => {
  if (!existsSync(cachePath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as {
      readonly key?: unknown;
      readonly snapshot?: unknown;
      readonly version?: unknown;
    };
    if (
      parsed.version === 1 &&
      parsed.key === cacheKey &&
      typeof parsed.snapshot === "object" &&
      parsed.snapshot !== null
    ) {
      return parsed.snapshot as ResearchModelSnapshot;
    }
  } catch (_err) {
    undefined;
  }
  return undefined;
};

const writeResearchSnapshotCache = (
  cachePath: string,
  cacheKey: string,
  snapshot: ResearchModelSnapshot
): void => {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(
      tmpPath,
      JSON.stringify({ key: cacheKey, snapshot, version: 1 }),
      "utf8"
    );
    renameSync(tmpPath, cachePath);
  } catch (_err) {
    undefined;
  }
};

/** Replays ordered research step programs and live capability probe facts into a LogicDatabase, batching purely declarative steps for fast single-pass invariant verification with automatic sequential fallback. */
export const replayResearchSteps = async (
  programs: readonly unknown[],
  liveProgram: readonly unknown[]
): Promise<LogicDatabase> => {
  const db = new LogicDatabase();
  const partition = partitionDeclarativeResearchSteps(programs);
  const liveFacts =
    Array.isArray(liveProgram) &&
    liveProgram[0] === "begin" &&
    Array.isArray(liveProgram[1]) &&
    liveProgram[1][0] === "fact"
      ? liveProgram[1].slice(1)
      : [];
  if (partition.batchable) {
    const preamble = [
      ...partition.schemas,
      ...partition.relations,
      ...partition.rules,
    ];
    if (preamble.length > 0) {
      await Effect.runPromise(
        run(["begin", ...preamble] as never, stdlib, { database: db })
      );
    }
    const allFacts = [...partition.factAtoms, ...liveFacts];
    if (allFacts.length > 0) {
      await Effect.runPromise(
        run(["fact", ...allFacts] as never, stdlib, { database: db })
      );
    }
    if (partition.invariants.length > 0) {
      await Effect.runPromise(
        run(["begin", ...partition.invariants] as never, stdlib, {
          database: db,
        })
      );
    }
    return db;
  }
  for (const program of programs) {
    await Effect.runPromise(run(program as never, stdlib, { database: db }));
  }
  await Effect.runPromise(run(liveProgram as never, stdlib, { database: db }));
  return db;
};

const WHITESPACE_RE = /\s+/g;

const FIRST_NUMBER_RE = /\d+/;

const QUESTION_SPLIT_RE = /(?<=\?)\s+/;

const MD_EXT_RE = /\.md$/;
