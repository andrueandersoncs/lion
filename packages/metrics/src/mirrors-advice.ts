/**
 * Precomputed version-2 write-time advice snapshot (.lion/advice.json) builder, atomic writer, verifier, and CLI runner storing linear direct importsOf edges tagged with HEAD, scoped git migration arrows, and the four verified restatement classes for sub-10ms PreToolUse lookup.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { gitEnvForCwd } from "./git-env.ts";
import {
  isSupportedAdviceVersion,
  MIRRORS_ADVICE_VERSION,
  MIRRORS_DEFAULT_COMMIT_HORIZON,
  shouldEmitAdviceForFamily,
  type VerifiedAdviceClass,
} from "./mirrors-kernel.ts";
import {
  type MigrationArrow,
  migrationArrowLabel,
  mineGitMigrationArrows,
} from "./mirrors-migrations.ts";
import {
  analyzeMirrorsRestatements,
  type HandListRestatement,
} from "./mirrors-restatements.ts";
import { listNonTestPackageTs } from "./quality-inventory.ts";
import { REPOSITORY } from "./sources.ts";

export interface AdviceRestatementEntry {
  readonly adviceClass: VerifiedAdviceClass;
  readonly bits: number;
  readonly canonicalHome: string;
  readonly family: string;
  readonly files: readonly string[];
  readonly members: readonly string[];
  readonly message: string;
}

export interface AdviceFastItem {
  readonly adviceClass: VerifiedAdviceClass;
  readonly family: string;
  readonly files?: readonly string[] | undefined;
  readonly message: string;
  readonly retiredImport?: string | undefined;
  readonly scope?: string | undefined;
}

export interface AdviceSnapshotStats {
  readonly arrowCount: number;
  readonly directImportEdgeCount: number;
  readonly directImportNodeCount: number;
  readonly exactRuleCount: number;
  readonly excludedDerivedFiles: number;
  readonly excludedTestFiles: number;
  readonly handListCount: number;
  readonly jsonParserCount: number;
  readonly scannedFiles: number;
  readonly structuredScalarCount: number;
}

export interface AdviceSnapshotV2 {
  readonly arrows: readonly MigrationArrow[];
  readonly generatedAt: string;
  readonly head: string;
  readonly importsOf: Readonly<Record<string, readonly string[]>>;
  readonly items: readonly AdviceFastItem[];
  readonly restatements: readonly AdviceRestatementEntry[];
  readonly stats: AdviceSnapshotStats;
  readonly version: number;
}

export interface AdviceSnapshotVerification {
  readonly ok: boolean;
  readonly reason?: string | undefined;
  readonly snapshot?: AdviceSnapshotV2 | undefined;
}

export interface MirrorsCliOptions {
  readonly check: boolean;
  readonly json: boolean;
  readonly maxCommits: number;
  readonly top: number;
  readonly write: boolean;
}

export const ADVICE_RELATIVE_PATH: string = ".lion/advice.json";

const DIRECT_IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?[^\n]*?\bfrom\s+["']([^"']+)["']/g;

/** Reads the current git HEAD commit SHA for tagging snapshot staleness, using sanitized git environment variables. */
export const readGitHeadSha = (repoRoot: string): string => {
  const res = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: gitEnvForCwd(repoRoot),
  });
  if (res.status === 0 && typeof res.stdout === "string") {
    return res.stdout.trim();
  }
  return "unknown";
};

/** Collects linear direct runtime import adjacency lists per non-test file (never quadratic transitive reaches) for .lion/advice.json. */
export const collectDirectImportsOf = (
  repoRoot: string,
  relPaths: readonly string[]
): {
  readonly edgeCount: number;
  readonly importsOf: Readonly<Record<string, readonly string[]>>;
} => {
  const knownSet = new Set(relPaths);
  const importsOf = {} as Record<string, readonly string[]>;
  let edgeCount = 0;
  for (const rp of relPaths) {
    const abs = join(repoRoot, rp);
    if (!existsSync(abs)) {
      continue;
    }
    const text = readFileSync(abs, "utf8");
    const dir = posix.dirname(rp);
    const targets = new Set<string>();
    const matches = text.matchAll(DIRECT_IMPORT_RE);
    for (const m of matches) {
      const spec = m[1] ?? "";
      if (!(spec.startsWith("./") || spec.startsWith("../"))) {
        continue;
      }
      const base = posix.normalize(posix.join(dir, spec));
      const cands = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`];
      for (const c of cands) {
        if (knownSet.has(c) && c !== rp) {
          targets.add(c);
          break;
        }
      }
    }
    if (targets.size > 0) {
      const sorted = [...targets].sort();
      importsOf[rp] = sorted;
      edgeCount += sorted.length;
    }
  }
  return { edgeCount, importsOf };
};

const formatRestatementMessage = (r: HandListRestatement): string => {
  const preview = r.members.slice(0, 3).join(", ");
  return `Mirrors [${r.adviceClass}] (${r.bits} bits): canonical home is ${r.canonicalHome} (shared: ${preview}); import or reuse instead of restating.`;
};

/** Runs off-loop IDF-surprisal restatement detection, scoped git migration arrow mining, and linear direct import adjacency collection to build a version-2 .lion/advice.json snapshot. */
export const buildAdviceSnapshot = (
  repoRoot: string = REPOSITORY,
  maxCommits: number = MIRRORS_DEFAULT_COMMIT_HORIZON,
  relPaths: readonly string[] | undefined = undefined
): AdviceSnapshotV2 => {
  const files =
    relPaths === undefined ? listNonTestPackageTs(repoRoot) : relPaths;
  const restatementReport = analyzeMirrorsRestatements(repoRoot, files);
  const arrows = mineGitMigrationArrows(repoRoot, maxCommits);
  const graph = collectDirectImportsOf(repoRoot, files);
  const head = readGitHeadSha(repoRoot);
  const restatements = [] as AdviceRestatementEntry[];
  const items = [] as AdviceFastItem[];
  for (const r of restatementReport.allRestatements) {
    if (
      !shouldEmitAdviceForFamily(
        MIRRORS_ADVICE_VERSION,
        r.adviceClass,
        false,
        false,
        false
      )
    ) {
      continue;
    }
    const msg = formatRestatementMessage(r);
    restatements.push({
      adviceClass: r.adviceClass,
      bits: r.bits,
      canonicalHome: r.canonicalHome,
      family: r.family,
      files: r.files,
      members: r.members,
      message: msg,
    });
    items.push({
      adviceClass: r.adviceClass,
      family: r.family,
      files: r.files,
      message: msg,
    });
  }
  for (const a of arrows) {
    const label = migrationArrowLabel(a);
    const family = `migration:${a.from}->${a.to}`;
    items.push({
      adviceClass: "migration-arrow",
      family,
      message: `Mirrors [migration-arrow]: ${label}; prefer importing ${a.to} instead of retired ${a.from}.`,
      retiredImport: a.from,
      scope: a.scope,
    });
  }
  return {
    arrows,
    generatedAt: new Date().toISOString(),
    head,
    importsOf: graph.importsOf,
    items,
    restatements,
    stats: {
      arrowCount: arrows.length,
      directImportEdgeCount: graph.edgeCount,
      directImportNodeCount: Object.keys(graph.importsOf).length,
      exactRuleCount: restatementReport.exactRules.length,
      excludedDerivedFiles: restatementReport.excludedDerivedFiles,
      excludedTestFiles: restatementReport.excludedTestFiles,
      handListCount: restatementReport.handLists.length,
      jsonParserCount: restatementReport.jsonParsers.length,
      scannedFiles: restatementReport.scannedFiles,
      structuredScalarCount: restatementReport.structuredScalars.length,
    },
    version: MIRRORS_ADVICE_VERSION,
  };
};

/** Atomically writes the precomputed version-2 advice snapshot to .lion/advice.json via a sibling temp file + rename. */
export const writeAdviceSnapshot = (
  repoRoot: string,
  snapshot: AdviceSnapshotV2
): string => {
  const outPath = join(repoRoot, ADVICE_RELATIVE_PATH);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(snapshot)}\n`, "utf8");
  renameSync(tmpPath, outPath);
  return outPath;
};

/** Verifies that .lion/advice.json exists, parses cleanly, declares version 2, stores direct importsOf edges (not quadratic reaches), tags HEAD, and admits only verified advice classes. */
export const verifyAdviceSnapshotFile = (
  repoRoot: string
): AdviceSnapshotVerification => {
  const outPath = join(repoRoot, ADVICE_RELATIVE_PATH);
  if (!existsSync(outPath)) {
    return {
      ok: false,
      reason:
        "Missing .lion/advice.json snapshot; run `bun run mirrors --write`.",
    };
  }
  try {
    const raw = JSON.parse(readFileSync(outPath, "utf8"));
    if (raw === null || typeof raw !== "object") {
      return { ok: false, reason: ".lion/advice.json is not a JSON object." };
    }
    const snap = raw as AdviceSnapshotV2 & { readonly reaches?: unknown };
    if (!isSupportedAdviceVersion(snap.version)) {
      return {
        ok: false,
        reason: `Unsupported advice snapshot version: ${String(snap.version)}`,
      };
    }
    if (snap.reaches !== undefined) {
      return {
        ok: false,
        reason:
          "Snapshot must store linear direct importsOf edges, never quadratic reaches.",
      };
    }
    if (typeof snap.head !== "string" || snap.head.length === 0) {
      return { ok: false, reason: "Snapshot missing HEAD tag." };
    }
    if (snap.importsOf === null || typeof snap.importsOf !== "object") {
      return {
        ok: false,
        reason: "Snapshot missing direct importsOf adjacency map.",
      };
    }
    if (!Array.isArray(snap.restatements)) {
      return { ok: false, reason: "Snapshot missing restatements array." };
    }
    if (!Array.isArray(snap.arrows)) {
      return { ok: false, reason: "Snapshot missing arrows array." };
    }
    for (const r of snap.restatements) {
      if (
        !shouldEmitAdviceForFamily(
          snap.version,
          r.adviceClass,
          false,
          false,
          false
        )
      ) {
        return {
          ok: false,
          reason: `Unverified advice class in snapshot: ${r.adviceClass}`,
        };
      }
    }
    return { ok: true, snapshot: snap };
  } catch (err) {
    return {
      ok: false,
      reason: `Failed to parse .lion/advice.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
};

/** Formats a human-readable summary of IDF-surprisal restatements, scoped git migration arrows, and snapshot statistics. */
export const formatMirrorsReport = (
  snapshot: AdviceSnapshotV2,
  top = 10
): string => {
  const st = snapshot.stats;
  const lines = [
    `Lion Mirrors Snapshot (version ${snapshot.version}, HEAD ${snapshot.head.slice(0, 12)})`,
    `  scanned production files: ${st.scannedFiles} (excluded tests: ${st.excludedTestFiles}, derived: ${st.excludedDerivedFiles})`,
    `  direct importsOf graph:   ${st.directImportNodeCount} files, ${st.directImportEdgeCount} direct edges (linear)`,
    `  verified restatements:    ${snapshot.restatements.length} (hand-list: ${st.handListCount}, exact-rule: ${st.exactRuleCount}, structured-scalar: ${st.structuredScalarCount}, json-parser: ${st.jsonParserCount})`,
    `  scoped migration arrows:  ${st.arrowCount}`,
  ];
  if (snapshot.restatements.length > 0) {
    lines.push("", `Top verified restatements (limit ${top}):`);
    for (const r of snapshot.restatements.slice(0, top)) {
      lines.push(
        `  - [${r.adviceClass}] ${r.bits} bits | home: ${r.canonicalHome} (${r.files.length} files): ${(r.members.slice(0, 3)).join(", ")}`
      );
    }
  }
  if (snapshot.arrows.length > 0) {
    lines.push("", `Top scoped git migration arrows (limit ${top}):`);
    for (const a of snapshot.arrows.slice(0, top)) {
      lines.push(`  - ${migrationArrowLabel(a)}`);
    }
  }
  return lines.join("\n");
};

/** Executes the off-loop mirrors reading CLI: builds, writes, or verifies .lion/advice.json. */
export const runMirrorsCli = (
  options: MirrorsCliOptions,
  repoRoot: string = REPOSITORY
): void => {
  if (options.check) {
    const v = verifyAdviceSnapshotFile(repoRoot);
    if (!v.ok) {
      console.error(v.reason ?? "Invalid .lion/advice.json");
      process.exitCode = 1;
      return;
    }
    if (options.json) {
      console.log(JSON.stringify(v.snapshot, null, 2));
    } else {
      console.log(
        formatMirrorsReport(v.snapshot as AdviceSnapshotV2, options.top)
      );
    }
    return;
  }
  const snapshot = buildAdviceSnapshot(repoRoot, options.maxCommits);
  if (options.write) {
    writeAdviceSnapshot(repoRoot, snapshot);
  }
  if (options.json) {
    console.log(JSON.stringify(snapshot, null, 2));
  } else {
    console.log(formatMirrorsReport(snapshot, options.top));
  }
};
