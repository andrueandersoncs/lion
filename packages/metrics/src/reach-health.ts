/**
 * Pure leaf analyzers for reach-map health, isolation invariants, advisory unreached production-file mass, and gitignored read-trace context economy calibration.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  classifyReadTraceOutcome,
  computeReadTraceCoveragePercent,
  computeUnreachedFileCount,
  isCommandTestName,
  isDurationStraggler,
  isShareStraggler,
  isStrictlyAfterSnapshot,
  type ReadTraceOutcome,
} from "./reach-health-kernel.ts";

export interface ReachEntryLike {
  readonly package: string;
  readonly reaches: readonly string[];
  readonly repository: boolean;
  readonly seconds: number;
  readonly test: string;
}

export interface ReachMapLike {
  readonly tests: readonly ReachEntryLike[];
}

export interface TestStraggler {
  readonly package: string;
  readonly packageSeconds: number;
  readonly reasons: readonly ("duration" | "share")[];
  readonly seconds: number;
  readonly share: number;
  readonly test: string;
}

export interface StragglerBudget {
  readonly maxPackageShare?: number | undefined;
  readonly maxSeconds?: number | undefined;
  readonly minPackageSecondsForShare?: number | undefined;
}

export interface ReachIsolationViolation {
  readonly reached: string;
  readonly test: string;
}

export interface ProductionFileInput {
  readonly component?: string | undefined;
  readonly lines?: number | undefined;
  readonly path: string;
  readonly symbols?: number | undefined;
  readonly text?: string | undefined;
}

export interface MassTotals {
  readonly files: number;
  readonly lines: number;
  readonly symbols: number;
}

export interface ComponentMassSummary {
  readonly component: string;
  readonly totalMass: MassTotals;
  readonly unreachedMass: MassTotals;
  readonly unreachedPaths: readonly string[];
}

export interface UnreachedMassReport {
  readonly advisory: true;
  readonly components: readonly ComponentMassSummary[];
  readonly reachedFileCount: number;
  readonly testFileCount: number;
  readonly totalMass: MassTotals;
  readonly unknownReachChecks: readonly string[];
  readonly unreachedMass: MassTotals;
}

export interface ImportEdgeLike {
  readonly from: string;
  readonly to: string;
}

export interface PredictedContextEntry {
  readonly bytes: number;
  readonly path: string;
  readonly reasons: readonly string[];
  readonly tokens: number;
}

export interface ReadTraceClosurePrediction {
  readonly changed: readonly string[];
  readonly entries: readonly PredictedContextEntry[];
  readonly predicted: readonly string[];
  readonly totalTokens: number;
}

export interface ReadTraceReadEvent {
  readonly at: number;
  readonly kind: "read";
  readonly path: string;
  readonly sessionId: string;
}

export interface ReadTraceSnapshot {
  readonly at: number;
  readonly kind: "snapshot";
  readonly patch: readonly string[];
  readonly predicted: readonly string[];
  readonly read: readonly string[];
  readonly sessionId: string;
}

export interface ReadTraceDefectRecord {
  readonly at: number;
  readonly files: readonly string[];
  readonly id: string;
}

export interface ReadTraceRunRecord {
  readonly at: number;
  readonly files: readonly string[];
  readonly id: string;
  readonly passed: boolean;
}

export interface ReadTraceCalibrationEntry {
  readonly at: number;
  readonly coverage: number;
  readonly coveragePercent: number;
  readonly coveredAllRead: boolean;
  readonly matchingDefectIds: readonly string[];
  readonly matchingRunIds: readonly string[];
  readonly outcome: ReadTraceOutcome;
  readonly overlap: readonly string[];
  readonly patch: readonly string[];
  readonly precision: number;
  readonly predicted: readonly string[];
  readonly predictedUnread: readonly string[];
  readonly read: readonly string[];
  readonly readOutside: readonly string[];
  readonly sessionId: string;
}

export interface ReadTraceOutcomeSummary {
  readonly count: number;
  readonly fullCoverageCount: number;
  readonly meanCoverage: number;
}

export interface ReadTraceCalibrationReport {
  readonly byOutcome: Readonly<
    Record<ReadTraceOutcome, ReadTraceOutcomeSummary>
  >;
  readonly entries: readonly ReadTraceCalibrationEntry[];
  readonly totalSnapshots: number;
}

export const findTestStragglers = (
  map: ReachMapLike,
  budget?: StragglerBudget
): readonly TestStraggler[] => {
  const maxSeconds = budget?.maxSeconds ?? DEFAULT_STRAGGLER_MAX_SECONDS;
  const maxShare = budget?.maxPackageShare ?? DEFAULT_STRAGGLER_MAX_SHARE;
  const minPkgSeconds =
    budget?.minPackageSecondsForShare ?? DEFAULT_STRAGGLER_MIN_PKG_SECONDS;
  const pkgTotals = new Map<string, number>();
  for (const entry of map.tests) {
    if (isCommandTestName(entry.test)) {
      continue;
    }
    pkgTotals.set(
      entry.package,
      (pkgTotals.get(entry.package) ?? 0) + entry.seconds
    );
  }
  const out: TestStraggler[] = [];
  for (const entry of map.tests) {
    if (isCommandTestName(entry.test)) {
      continue;
    }
    const pkgTotal = pkgTotals.get(entry.package) ?? 0;
    const share = pkgTotal > 0 ? entry.seconds / pkgTotal : 0;
    const reasons: ("duration" | "share")[] = [];
    if (isDurationStraggler(entry.seconds, maxSeconds)) {
      reasons.push("duration");
    }
    if (isShareStraggler(pkgTotal, minPkgSeconds, entry.seconds, maxShare)) {
      reasons.push("share");
    }
    if (reasons.length > 0) {
      out.push({
        package: entry.package,
        packageSeconds: pkgTotal,
        reasons,
        seconds: entry.seconds,
        share,
        test: entry.test,
      });
    }
  }
  return out.sort(
    (a, b) => b.seconds - a.seconds || a.test.localeCompare(b.test)
  );
};

export const findUnmappedDiskTests = (
  map: ReachMapLike,
  diskTests: readonly string[]
): readonly string[] => {
  const mapped = new Set(map.tests.map((entry) => entry.test));
  return [...new Set(diskTests.filter((test) => !mapped.has(test)))].sort();
};

const isolationViolationsForEntry = (
  entry: ReachEntryLike
): readonly ReachIsolationViolation[] => {
  if (entry.repository || isCommandTestName(entry.test)) {
    return [];
  }
  const violations: ReachIsolationViolation[] = [];
  if (entry.package === "packages/core") {
    for (const file of entry.reaches) {
      if (
        CORE_FORBIDDEN_REACH_PREFIXES.some((prefix) => file.startsWith(prefix))
      ) {
        violations.push({ reached: file, test: entry.test });
      }
    }
  }
  if (entry.test.startsWith(GRID_TEST_PREFIX)) {
    for (const file of entry.reaches) {
      if (GRID_FORBIDDEN_REACH_FILES.has(file)) {
        violations.push({ reached: file, test: entry.test });
      }
    }
  }
  return violations;
};

export const findReachIsolationViolations = (
  map: ReachMapLike
): readonly ReachIsolationViolation[] =>
  map.tests
    .flatMap(isolationViolationsForEntry)
    .sort(
      (a, b) =>
        a.test.localeCompare(b.test) || a.reached.localeCompare(b.reached)
    );

const normalizeRepoRelPath = (rawPath: string): string => {
  let s = rawPath.trim().replaceAll("\\", "/");
  while (s.startsWith("./")) {
    s = s.slice(2);
  }
  return s;
};

/** Returns true iff a normalized repository path is a test detector file rather than production mass. */
export const isTestFilePath = (filePath: string): boolean => {
  const norm = normalizeRepoRelPath(filePath);
  return (
    norm.includes("/tests/") ||
    norm.includes("/__tests__/") ||
    norm.includes(".test.") ||
    norm.includes(".spec.")
  );
};

const inferComponentName = (filePath: string): string => {
  const norm = normalizeRepoRelPath(filePath);
  const parts = norm.split("/");
  if (parts[0] === "packages" && parts.length >= 2) {
    return `packages/${parts[1]}`;
  }
  if (parts.length >= 2) {
    return parts[0] ?? "(root)";
  }
  return "(root)";
};

/** Counts top-level TypeScript/JavaScript declarations in source text via a fast linear scan. */
export const countTopLevelSymbols = (sourceText: string): number => {
  if (sourceText.length === 0) {
    return 0;
  }
  const lines = sourceText.split(/\r?\n/);
  const declRe =
    /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(?:const|let|var|function|class|interface|type|enum)\b/;
  let count = 0;
  for (const line of lines) {
    if (declRe.test(line)) {
      count += 1;
    }
  }
  return count;
};

/** Computes advisory total and unreached production-file mass (files, lines, symbols) grouped by component sorted unreached-first, keeping tests as separate detectors and reporting unknown-reach checks separately rather than as zero-reach. */
export const computeUnreachedMass = (
  map: ReachMapLike,
  productionFiles: readonly ProductionFileInput[],
  testFiles: readonly string[] = []
): UnreachedMassReport => {
  const reachedSet = new Set<string>();
  const unknownReachSet = new Set<string>();
  for (const entry of map.tests) {
    if (entry.reaches.length === 0) {
      unknownReachSet.add(entry.test);
    } else {
      for (const r of entry.reaches) {
        reachedSet.add(normalizeRepoRelPath(r));
      }
    }
  }
  const testSet = new Set<string>();
  for (const tf of testFiles) {
    testSet.add(normalizeRepoRelPath(tf));
  }
  const seenProd = new Set<string>();
  const byComp = new Map<
    string,
    {
      totalFiles: number;
      totalLines: number;
      totalSymbols: number;
      unreachedFiles: number;
      unreachedLines: number;
      unreachedSymbols: number;
      unreachedPaths: string[];
    }
  >();
  let totalFiles = 0;
  let totalLines = 0;
  let totalSymbols = 0;
  let reachedProdFiles = 0;
  let unreachedLines = 0;
  let unreachedSymbols = 0;
  for (const item of productionFiles) {
    const normPath = normalizeRepoRelPath(item.path);
    if (normPath.length === 0) {
      continue;
    }
    if (isTestFilePath(normPath)) {
      testSet.add(normPath);
      continue;
    }
    if (seenProd.has(normPath)) {
      continue;
    }
    seenProd.add(normPath);
    const comp = item.component ?? inferComponentName(normPath);
    const rawText = item.text ?? "";
    const lineCount =
      item.lines ?? (rawText.length === 0 ? 0 : rawText.split(/\r?\n/).length);
    const symCount = item.symbols ?? countTopLevelSymbols(rawText);
    const isReached = reachedSet.has(normPath);
    let acc = byComp.get(comp);
    if (acc === undefined) {
      acc = {
        totalFiles: 0,
        totalLines: 0,
        totalSymbols: 0,
        unreachedFiles: 0,
        unreachedLines: 0,
        unreachedSymbols: 0,
        unreachedPaths: [] as string[],
      };
      byComp.set(comp, acc);
    }
    acc.totalFiles = acc.totalFiles + 1;
    acc.totalLines = acc.totalLines + lineCount;
    acc.totalSymbols = acc.totalSymbols + symCount;
    totalFiles += 1;
    totalLines += lineCount;
    totalSymbols += symCount;
    if (isReached) {
      reachedProdFiles += 1;
    } else {
      acc.unreachedFiles = acc.unreachedFiles + 1;
      acc.unreachedLines = acc.unreachedLines + lineCount;
      acc.unreachedSymbols = acc.unreachedSymbols + symCount;
      acc.unreachedPaths.push(normPath);
      unreachedLines += lineCount;
      unreachedSymbols += symCount;
    }
  }
  const components = [] as ComponentMassSummary[];
  for (const pair of byComp.entries()) {
    const compName = pair[0];
    const acc = pair[1];
    acc.unreachedPaths.sort();
    components.push({
      component: compName,
      totalMass: {
        files: acc.totalFiles,
        lines: acc.totalLines,
        symbols: acc.totalSymbols,
      },
      unreachedMass: {
        files: acc.unreachedFiles,
        lines: acc.unreachedLines,
        symbols: acc.unreachedSymbols,
      },
      unreachedPaths: acc.unreachedPaths,
    });
  }
  components.sort(
    (a, b) =>
      b.unreachedMass.files - a.unreachedMass.files ||
      b.unreachedMass.lines - a.unreachedMass.lines ||
      a.component.localeCompare(b.component)
  );
  const unreachedFileCount = computeUnreachedFileCount(
    totalFiles,
    reachedProdFiles
  );
  return {
    advisory: true as const,
    components,
    reachedFileCount: reachedProdFiles,
    testFileCount: testSet.size,
    totalMass: { files: totalFiles, lines: totalLines, symbols: totalSymbols },
    unknownReachChecks: [...unknownReachSet].sort(),
    unreachedMass: {
      files: unreachedFileCount,
      lines: unreachedLines,
      symbols: unreachedSymbols,
    },
  };
};

const sanitizeReadTraceSessionId = (raw: string): string => {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  const safe = cleaned.replace(/^\.+/, "");
  const nonEmpty = safe.length === 0 ? "default" : safe;
  return nonEmpty.slice(0, 64);
};

/** Returns the gitignored per-session read-trace JSONL path strictly confined under .lion/cache/traces/. */
export const readTraceCachePath = (
  repoRoot: string,
  sessionId: string
): string => {
  const tracesDir = join(resolve(repoRoot), ".lion", "cache", "traces");
  const fileName = `${sanitizeReadTraceSessionId(sessionId)}.jsonl`;
  const fullPath = resolve(tracesDir, fileName);
  const rel = relative(tracesDir, fullPath);
  if (rel.startsWith("..") || rel.includes("/")) {
    throw new Error(
      `Refusing readTrace path outside .lion/cache/traces/: ${sessionId}`
    );
  }
  return fullPath;
};

/** Appends a single file-read event to the gitignored session read trace under .lion/cache/traces/ if the target file is confined inside repoRoot. */
export const appendReadTraceRead = (
  repoRoot: string,
  sessionId: string,
  filePath: string,
  at: number = Date.now()
): ReadTraceReadEvent | undefined => {
  const rootAbs = resolve(repoRoot);
  const targetAbs = resolve(rootAbs, filePath);
  const relRaw = relative(rootAbs, targetAbs);
  if (relRaw.length === 0 || relRaw.startsWith("..")) {
    return undefined;
  }
  const normRel = normalizeRepoRelPath(relRaw);
  const tracePath = readTraceCachePath(rootAbs, sessionId);
  mkdirSync(dirname(tracePath), { recursive: true });
  const event = {
    at,
    kind: "read",
    path: normRel,
    sessionId,
  } as ReadTraceReadEvent;
  appendFileSync(tracePath, `${JSON.stringify(event)}\n`, "utf8");
  return event;
};

/** Appends a read-trace snapshot (patch, files read, predicted closure, timestamp) to gitignored .lion/cache/traces/<session>.jsonl. */
export const recordReadTraceSnapshot = (
  repoRoot: string,
  sessionId: string,
  patch: readonly string[],
  readFiles: readonly string[],
  predictedFiles: readonly string[],
  at: number = Date.now()
): ReadTraceSnapshot => {
  const tracePath = readTraceCachePath(repoRoot, sessionId);
  mkdirSync(dirname(tracePath), { recursive: true });
  const normList = (xs: readonly string[]) =>
    [...new Set(xs.map(normalizeRepoRelPath))].sort();
  const snapshot = {
    at,
    kind: "snapshot",
    patch: normList(patch),
    predicted: normList(predictedFiles),
    read: normList(readFiles),
    sessionId,
  } as ReadTraceSnapshot;
  appendFileSync(tracePath, `${JSON.stringify(snapshot)}\n`, "utf8");
  return snapshot;
};

/** Loads all read-trace snapshots from gitignored .lion/cache/traces/*.jsonl sorted deterministically by timestamp then sessionId. */
export const loadReadTraceSnapshots = (
  repoRoot: string
): readonly ReadTraceSnapshot[] => {
  const tracesDir = join(resolve(repoRoot), ".lion", "cache", "traces");
  if (!existsSync(tracesDir)) {
    return [];
  }
  const snapshots = [] as ReadTraceSnapshot[];
  const files = readdirSync(tracesDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  for (const file of files) {
    try {
      const lines = readFileSync(join(tracesDir, file), "utf8").split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.length === 0) {
          continue;
        }
        try {
          const parsed = JSON.parse(trimmed) as Partial<ReadTraceSnapshot>;
          if (
            parsed.kind === "snapshot" &&
            typeof parsed.at === "number" &&
            Array.isArray(parsed.patch) &&
            Array.isArray(parsed.read) &&
            Array.isArray(parsed.predicted)
          ) {
            snapshots.push(parsed as ReadTraceSnapshot);
          }
        } catch (parseErr) {}
      }
    } catch (readErr) {}
  }
  snapshots.sort(
    (a, b) => a.at - b.at || a.sessionId.localeCompare(b.sessionId)
  );
  return snapshots;
};

/** Deterministically predicts the context closure (changed files + 1-hop outgoing + 1-hop incoming + matching specs) and token estimate (ceil(bytes/4)) for a change set. */
export const predictReadTraceClosure = (
  changedFiles: readonly string[],
  importEdges: readonly ImportEdgeLike[],
  specMap: Readonly<Record<string, string>> = {},
  fileBytes: Readonly<Record<string, number>> = {}
): ReadTraceClosurePrediction => {
  const changedSet = new Set<string>();
  const reasonsMap = new Map<string, Set<string>>();
  const addReason = (filePath: string, reason: string) => {
    const norm = normalizeRepoRelPath(filePath);
    if (norm.length === 0) {
      return;
    }
    let set = reasonsMap.get(norm);
    if (set === undefined) {
      set = new Set<string>();
      reasonsMap.set(norm, set);
    }
    set.add(reason);
  };
  for (const cf of changedFiles) {
    const norm = normalizeRepoRelPath(cf);
    if (norm.length === 0) {
      continue;
    }
    changedSet.add(norm);
    addReason(norm, "changed");
  }
  for (const edge of importEdges) {
    const fromNorm = normalizeRepoRelPath(edge.from);
    const toNorm = normalizeRepoRelPath(edge.to);
    if (changedSet.has(fromNorm)) {
      addReason(toNorm, `hop-out:${fromNorm}`);
    }
    if (changedSet.has(toNorm)) {
      addReason(fromNorm, `hop-in:${toNorm}`);
    }
  }
  const baseFiles = [...reasonsMap.keys()];
  for (const f of baseFiles) {
    const specPath = specMap[f];
    if (specPath !== undefined && specPath.length > 0) {
      addReason(specPath, `spec:${f}`);
    }
  }
  const sortedPaths = [...reasonsMap.keys()].sort();
  const entries = [] as PredictedContextEntry[];
  let totalTokens = 0;
  for (const p of sortedPaths) {
    const rs = [...(reasonsMap.get(p) ?? new Set<string>())].sort();
    const bytes = fileBytes[p] ?? 0;
    const tokens = bytes <= 0 ? 0 : Math.ceil(bytes / 4);
    totalTokens += tokens;
    entries.push({ bytes, path: p, reasons: rs, tokens });
  }
  return {
    changed: [...changedSet].sort(),
    entries,
    predicted: sortedPaths,
    totalTokens,
  };
};

/** Calibrates a single read-trace snapshot against its predicted closure and automatically labels the outcome (defect | clean | unknown) strictly from post-snapshot defects and runs. */
export const calibrateReadTrace = (
  snapshot: ReadTraceSnapshot,
  laterDefects: readonly ReadTraceDefectRecord[] = [],
  laterRuns: readonly ReadTraceRunRecord[] = []
): ReadTraceCalibrationEntry => {
  const patchSet = new Set(snapshot.patch.map(normalizeRepoRelPath));
  const predSet = new Set(snapshot.predicted.map(normalizeRepoRelPath));
  const readSet = new Set(snapshot.read.map(normalizeRepoRelPath));
  const predicted = [...predSet].sort();
  const read = [...readSet].sort();
  const overlap = read.filter((f) => predSet.has(f));
  const readOutside = read.filter((f) => !predSet.has(f));
  const predictedUnread = predicted.filter((f) => !readSet.has(f));
  const coverage = read.length === 0 ? 1 : overlap.length / read.length;
  const coveragePercent = computeReadTraceCoveragePercent(
    overlap.length,
    read.length
  );
  const precision =
    predicted.length === 0 ? 1 : overlap.length / predicted.length;
  const matchingDefectIds = [] as string[];
  for (const defect of laterDefects) {
    if (
      isStrictlyAfterSnapshot(defect.at, snapshot.at) &&
      defect.files.some((f) => patchSet.has(normalizeRepoRelPath(f)))
    ) {
      matchingDefectIds.push(defect.id);
    }
  }
  const matchingRunIds = [] as string[];
  let hasLaterFailingRun = false;
  let hasLaterPassingRun = false;
  for (const run of laterRuns) {
    if (
      isStrictlyAfterSnapshot(run.at, snapshot.at) &&
      run.files.some((f) => patchSet.has(normalizeRepoRelPath(f)))
    ) {
      matchingRunIds.push(run.id);
      if (run.passed) {
        hasLaterPassingRun = true;
      } else {
        hasLaterFailingRun = true;
      }
    }
  }
  const outcome = classifyReadTraceOutcome(
    matchingDefectIds.length > 0,
    hasLaterFailingRun,
    hasLaterPassingRun
  );
  matchingDefectIds.sort();
  matchingRunIds.sort();
  return {
    at: snapshot.at,
    coverage,
    coveragePercent,
    coveredAllRead: readOutside.length === 0,
    matchingDefectIds,
    matchingRunIds,
    outcome,
    overlap,
    patch: [...patchSet].sort(),
    precision,
    predicted,
    predictedUnread,
    read,
    readOutside,
    sessionId: snapshot.sessionId,
  };
};

/** Calibrates a batch of read-trace snapshots against later defects and runs and aggregates coverage statistics per automatic outcome (defect, clean, unknown). */
export const calibrateReadTraces = (
  snapshots: readonly ReadTraceSnapshot[],
  laterDefects: readonly ReadTraceDefectRecord[] = [],
  laterRuns: readonly ReadTraceRunRecord[] = []
): ReadTraceCalibrationReport => {
  const entries = snapshots.map((s) =>
    calibrateReadTrace(s, laterDefects, laterRuns)
  );
  const summarize = (wantOutcome: ReadTraceOutcome) => {
    const group = entries.filter((e) => e.outcome === wantOutcome);
    const count = group.length;
    const fullCoverageCount = group.filter((e) => e.coveredAllRead).length;
    let sumCov = 0;
    for (const e of group) {
      sumCov += e.coverage;
    }
    const meanCoverage = count === 0 ? 0 : sumCov / count;
    return { count, fullCoverageCount, meanCoverage };
  };
  return {
    byOutcome: {
      clean: summarize("clean"),
      defect: summarize("defect"),
      unknown: summarize("unknown"),
    },
    entries,
    totalSnapshots: entries.length,
  };
};

export const DEFAULT_STRAGGLER_MAX_SECONDS = 120;

export const DEFAULT_STRAGGLER_MAX_SHARE = 0.35;

export const DEFAULT_STRAGGLER_MIN_PKG_SECONDS = 30;

const CORE_FORBIDDEN_REACH_PREFIXES = [
  "packages/metrics/",
  "packages/cli/",
  "packages/history/",
  "policy/",
  "history/",
] as const;

const GRID_TEST_PREFIX = "packages/metrics/src/tests/grid";

const GRID_FORBIDDEN_REACH_FILES = new Set([
  "packages/metrics/src/affected-cli.ts",
  "packages/metrics/src/affected.ts",
  "packages/metrics/src/merge-driver.ts",
  "packages/metrics/src/merge-main.ts",
  "packages/metrics/src/mutation.ts",
  "packages/metrics/src/policy.ts",
  "packages/metrics/src/reach.ts",
  "packages/metrics/src/regen.ts",
]);
