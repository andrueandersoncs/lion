/**
 * Scoped git-history directional import migration arrow miner (A ==> B) streaming bounded first-parent git history with sanitized git env, >=85% directionality threshold, cohort file/commit thresholds, and lowest-common-ancestor folder scoping.
 */

import { spawnSync } from "node:child_process";
import { posix } from "node:path";
import { gitEnvForCwd } from "./git-env.ts";
import {
  isAcceptedMigrationArrow,
  MIRRORS_DEFAULT_COMMIT_HORIZON,
  migrationDirectionalityBps,
} from "./mirrors-kernel.ts";

export interface MigrationArrow {
  readonly commits: number;
  readonly directionality: number;
  readonly externalWrap: boolean;
  readonly files: number;
  readonly forward: number;
  readonly from: string;
  readonly reverse: number;
  readonly sameSymbol: boolean;
  readonly scope: string;
  readonly to: string;
}

export const DEFAULT_MIGRATION_LINES: number = 1_500_000;

const MIGRATION_SKIP_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures?|migrations?|generated|dist|node_modules)\/|\.(?:test|spec|stories|e2e|e2e-spec)\.[^/.]+$|(?:-fixture\.[^/.]+)$/i;

const MIGRATION_PROD_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

const IMPORT_LINE_RE = /^import\s+(?:type\s+)?(.+?)\s+from\s+["']([^"']+)["']/;

/** Returns true iff a path is a production TS/JS file eligible for git migration arrow mining. */
export const isMigrationProdFile = (file: string): boolean => {
  const norm = file.replaceAll("\\", "/");
  if (!MIGRATION_PROD_EXT_RE.test(norm)) {
    return false;
  }
  if (norm.endsWith(".d.ts")) {
    return false;
  }
  if (MIGRATION_SKIP_PATH_RE.test(norm)) {
    return false;
  }
  return true;
};

/** Computes the lowest common ancestor POSIX folder of a cohort of migrated files so arrows never misfire outside their scope. */
export const computeLcaFolder = (files: readonly string[]): string => {
  if (files.length === 0) {
    return "";
  }
  const firstDir = posix.dirname((files[0] ?? "").replaceAll("\\", "/"));
  let prefix: string[] = firstDir === "." ? [] : firstDir.split("/");
  for (const f of files.slice(1)) {
    const dir = posix.dirname(f.replaceAll("\\", "/"));
    const segs = dir === "." ? [] : dir.split("/");
    let k = 0;
    while (k < prefix.length && k < segs.length && prefix[k] === segs[k]) {
      k += 1;
    }
    prefix = prefix.slice(0, k);
  }
  return prefix.join("/");
};

/** Canonicalizes a relative or bare module import specifier relative to the importing file path. */
export const normalizeMigrationImport = (
  file: string,
  specifier: string
): string => {
  const trimmed = specifier.trim();
  if (trimmed.startsWith("./") || trimmed.startsWith("../")) {
    const dir = posix.dirname(file.replaceAll("\\", "/"));
    const resolved = posix.normalize(posix.join(dir, trimmed));
    return resolved.replace(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i, "");
  }
  return trimmed;
};

const extractImportedSymbols = (clause: string): string[] => {
  const cleaned = clause.replace(/[{}*]/g, " ").replace(/\btype\b/g, " ");
  const parts = cleaned.split(/[,\s]+/);
  const out = [] as string[];
  for (const p of parts) {
    if (p.length > 0 && p !== "as") {
      out.push(p);
    }
  }
  return out;
};

const isExternalSpecifier = (canonical: string): boolean => {
  return !(
    canonical.startsWith("packages/") ||
    canonical.startsWith("src/") ||
    canonical.startsWith(".")
  );
};

/** Parses a first-parent git unified=0 diff log into LCA-scoped directional import migration arrows (A ==> B) meeting >=85% directionality and cohort thresholds. */
export const parseMigrationDiffLog = (
  diffText: string,
  maxLines: number = DEFAULT_MIGRATION_LINES
): readonly MigrationArrow[] => {
  const pairStats = new Map<
    string,
    {
      readonly commits: Set<string>;
      readonly files: Set<string>;
      forward: number;
      sameSymbolHits: number;
    }
  >();
  let currentCommit = "";
  let currentFile = "";
  let removed: Map<string, Set<string>> = new Map<string, Set<string>>();
  let added: Map<string, Set<string>> = new Map<string, Set<string>>();
  const flushFile = () => {
    if (
      currentCommit.length > 0 &&
      currentFile.length > 0 &&
      removed.size > 0 &&
      added.size > 0
    ) {
      const pureRemoved = [] as (readonly [string, Set<string>])[];
      const pureAdded = [] as (readonly [string, Set<string>])[];
      for (const entry of removed.entries()) {
        if (!added.has(entry[0])) {
          pureRemoved.push(entry);
        }
      }
      for (const entry of added.entries()) {
        if (!removed.has(entry[0])) {
          pureAdded.push(entry);
        }
      }
      if (
        pureRemoved.length > 0 &&
        pureAdded.length > 0 &&
        pureRemoved.length <= 4 &&
        pureAdded.length <= 4
      ) {
        for (const rem of pureRemoved) {
          for (const add of pureAdded) {
            const fromSpec = rem[0];
            const toSpec = add[0];
            if (fromSpec === toSpec) {
              continue;
            }
            const key = `${fromSpec}\u0000${toSpec}`;
            const st = pairStats.get(key) ?? {
              commits: new Set<string>(),
              files: new Set<string>(),
              forward: 0,
              sameSymbolHits: 0,
            };
            st.forward = st.forward + 1;
            st.commits.add(currentCommit);
            st.files.add(currentFile);
            let sharedSym = false;
            for (const sym of rem[1]) {
              if (add[1].has(sym)) {
                sharedSym = true;
                break;
              }
            }
            if (sharedSym) {
              st.sameSymbolHits = st.sameSymbolHits + 1;
            }
            pairStats.set(key, st);
          }
        }
      }
    }
    removed = new Map<string, Set<string>>();
    added = new Map<string, Set<string>>();
  };
  const lines = diffText.split(/\r?\n/);
  const limit = Math.min(lines.length, maxLines);
  for (let i = 0; i < limit; i += 1) {
    const line = lines[i] ?? "";
    if (line.startsWith("COMMIT ")) {
      flushFile();
      currentCommit = line.slice(7).trim();
      currentFile = "";
      continue;
    }
    if (line.startsWith("+++ b/")) {
      flushFile();
      const cand = line.slice(6).trim();
      currentFile = isMigrationProdFile(cand) ? cand : "";
      continue;
    }
    if (currentFile.length === 0) {
      continue;
    }
    if (line.startsWith("-") && !line.startsWith("---")) {
      const m = line.slice(1).trim().match(IMPORT_LINE_RE);
      if (m !== null) {
        const canon = normalizeMigrationImport(currentFile, m[2] ?? "");
        const syms = removed.get(canon) ?? new Set<string>();
        for (const s of extractImportedSymbols(m[1] ?? "")) {
          syms.add(s);
        }
        removed.set(canon, syms);
      }
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      const m = line.slice(1).trim().match(IMPORT_LINE_RE);
      if (m !== null) {
        const canon = normalizeMigrationImport(currentFile, m[2] ?? "");
        const syms = added.get(canon) ?? new Set<string>();
        for (const s of extractImportedSymbols(m[1] ?? "")) {
          syms.add(s);
        }
        added.set(canon, syms);
      }
    }
  }
  flushFile();
  const arrows = [] as MigrationArrow[];
  for (const entry of pairStats.entries()) {
    const parts = entry[0].split("\u0000");
    const fromSpec = parts[0] ?? "";
    const toSpec = parts[1] ?? "";
    const st = entry[1];
    const revKey = `${toSpec}\u0000${fromSpec}`;
    const revSt = pairStats.get(revKey);
    const reverse = revSt === undefined ? 0 : revSt.forward;
    const sameSymbol = st.sameSymbolHits > 0;
    const externalWrap =
      isExternalSpecifier(fromSpec) && !isExternalSpecifier(toSpec);
    const distinctFiles = st.files.size;
    const distinctCommits = st.commits.size;
    if (
      !isAcceptedMigrationArrow(
        st.forward,
        reverse,
        distinctFiles,
        distinctCommits,
        sameSymbol,
        externalWrap
      )
    ) {
      continue;
    }
    const dirBps = migrationDirectionalityBps(st.forward, reverse);
    const scope = computeLcaFolder([...st.files].sort());
    arrows.push({
      commits: distinctCommits,
      directionality: dirBps / 10_000,
      externalWrap,
      files: distinctFiles,
      forward: st.forward,
      from: fromSpec,
      reverse,
      sameSymbol,
      scope,
      to: toSpec,
    });
  }
  arrows.sort((a, b) => {
    if (a.files !== b.files) {
      return b.files - a.files;
    }
    if (a.directionality !== b.directionality) {
      return b.directionality - a.directionality;
    }
    return a.from.localeCompare(b.from);
  });
  return arrows;
};

/** Formats a scoped directional import migration arrow as a concise human-readable label (A ==> B). */
export const migrationArrowLabel = (arrow: MigrationArrow): string => {
  const pct = Math.round(arrow.directionality * 100);
  const scopeLabel = arrow.scope.length > 0 ? arrow.scope : "(repo)";
  return `${arrow.from} ==> ${arrow.to} (scope: ${scopeLabel}, ${pct}% across ${arrow.files} files)`;
};

/** Streams bounded first-parent git history with sanitized git env and mines LCA-scoped directional import migration arrows (A ==> B). */
export const mineGitMigrationArrows = (
  repoRoot: string,
  maxCommits: number = MIRRORS_DEFAULT_COMMIT_HORIZON,
  maxLines: number = DEFAULT_MIGRATION_LINES
): readonly MigrationArrow[] => {
  const res = spawnSync(
    "git",
    [
      "log",
      "--first-parent",
      "-m",
      "-G",
      "^import ",
      "-n",
      String(maxCommits),
      "-p",
      "-U0",
      "--no-color",
      "--format=COMMIT %H",
      "--",
      "*.ts",
      "*.tsx",
      "*.js",
      "*.mjs",
    ],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: gitEnvForCwd(repoRoot),
      maxBuffer: 67_108_864,
    }
  );
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return [];
  }
  return parseMigrationDiffLog(res.stdout, maxLines);
};
