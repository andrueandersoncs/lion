/**
 * Fast (<5ms) freshness guard for built workspace `dist/` directories
 * (`@lionlang/core` and `@lionlang/cli`).
 *
 * Prevents `bun run history write|check|plan|at-risk` from silently evaluating
 * probes against stale compiled `dist/` after merging or editing `src/` files
 * without running `bun run build`.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export interface DistTarget {
  readonly distDir: string;
  readonly name: string;
  readonly srcDir: string;
}

export interface DistSample {
  readonly distMtimeMs: number | undefined;
  readonly name: string;
  readonly newestSrcFile?: string | undefined;
  readonly srcMtimeMs: number | undefined;
}

export interface DistFreshnessResult {
  readonly message?: string | undefined;
  readonly ok: boolean;
  readonly stale: readonly string[];
}

export const DEFAULT_DIST_TARGETS: readonly DistTarget[] = [
  {
    distDir: "packages/core/dist",
    name: "@lionlang/core",
    srcDir: "packages/core/src",
  },
  {
    distDir: "packages/cli/dist",
    name: "@lionlang/cli",
    srcDir: "packages/cli/src",
  },
];

const isNonTestSourceFile = (name: string): boolean =>
  (name.endsWith(".ts") || name.endsWith(".tsx")) &&
  !name.endsWith(".test.ts") &&
  !name.endsWith(".test.tsx") &&
  !name.endsWith(".d.ts");

const isBuiltOutputFile = (name: string): boolean =>
  name.endsWith(".mjs") || name.endsWith(".js");

const newestMtimeIn = (
  dir: string,
  repoRoot: string,
  predicate: (fileName: string) => boolean,
  skipTests: boolean
): { readonly file?: string; readonly mtimeMs: number | undefined } => {
  if (!existsSync(dir)) {
    return { mtimeMs: undefined };
  }
  let bestMs: number | undefined;
  let bestFile: string | undefined;
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (
          entry.name === "node_modules" ||
          (skipTests && entry.name === "tests")
        ) {
          continue;
        }
        visit(join(current, entry.name));
        continue;
      }
      if (!(entry.isFile() && predicate(entry.name))) {
        continue;
      }
      const full = join(current, entry.name);
      const mtimeMs = statSync(full).mtimeMs;
      if (bestMs === undefined || mtimeMs > bestMs) {
        bestMs = mtimeMs;
        bestFile = relative(repoRoot, full).replaceAll("\\", "/");
      }
    }
  };
  visit(dir);
  return bestFile === undefined
    ? { mtimeMs: bestMs }
    : { file: bestFile, mtimeMs: bestMs };
};

/**
 * Pure freshness check over collected `(srcMtimeMs, distMtimeMs)` samples.
 * Targets whose `srcDir` does not exist (`srcMtimeMs === undefined`) are ignored.
 */
export const evaluateDistFreshness = (
  samples: readonly DistSample[]
): DistFreshnessResult => {
  const stale: string[] = [];
  for (const sample of samples) {
    if (sample.srcMtimeMs === undefined) {
      continue;
    }
    if (sample.distMtimeMs === undefined) {
      stale.push(`${sample.name} (dist/ missing)`);
    } else if (sample.srcMtimeMs > sample.distMtimeMs) {
      const detail = sample.newestSrcFile ?? "src/";
      stale.push(`${sample.name} (${detail} is newer than dist/)`);
    }
  }
  if (stale.length === 0) {
    return { ok: true, stale: [] };
  }
  return {
    message: [
      `Built dist/ is stale for ${stale.join(", ")}.`,
      "Run: bun run build (or set LION_ALLOW_STALE_DIST=1 to bypass).",
    ].join("\n"),
    ok: false,
    stale,
  };
};

/** Checks that built `dist/` outputs are at least as fresh as non-test `src/` files. */
export const checkBuiltDistFreshness = (
  repoRoot: string,
  targets: readonly DistTarget[] = DEFAULT_DIST_TARGETS
): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    return { ok: true, stale: [] };
  }
  const samples: DistSample[] = targets.map((target) => {
    const src = newestMtimeIn(
      join(repoRoot, target.srcDir),
      repoRoot,
      isNonTestSourceFile,
      true
    );
    const dist = newestMtimeIn(
      join(repoRoot, target.distDir),
      repoRoot,
      isBuiltOutputFile,
      false
    );
    return {
      distMtimeMs: dist.mtimeMs,
      name: target.name,
      newestSrcFile: src.file,
      srcMtimeMs: src.mtimeMs,
    };
  });
  return evaluateDistFreshness(samples);
};
