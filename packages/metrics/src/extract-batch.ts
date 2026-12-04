/**
 * Multi-spec discovery, 3-way merge spec selection, atomic batch extraction,
 * and 3-stage bootstrap fixed-point orchestration for `bun run extract`.
 *
 * Kept separate from `extract-ts.ts` (and outside `COMPILER_FILES`) so edits
 * to batch/merge orchestration do not force re-verifying all 150+ specs.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { Effect } from "effect";
import {
  bootstrapPassed,
  needsBootstrapCompilerRefresh,
} from "./extract-bootstrap-kernel.ts";
import {
  type ExtractionResult,
  normalizeTrailingNewline,
  verifyAndExtractSpec,
} from "./extract-ts.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
} from "./extract-ts-core.ts";
import { gitEnvForCwd } from "./git-env.ts";
import type { Lion } from "./lion.ts";
import { classifyMergeFiles, type MergeFileSets } from "./merge-file-sets.ts";
import {
  hydrateBarrelSpec,
  listSpecFilesRecursive,
  syncSpecTargetManifest,
} from "./spec-manifest.ts";

export interface BootstrapReport {
  readonly allSpecsMatchStage0: boolean;
  readonly mismatchedSpecs: readonly string[];
  readonly ok: boolean;
  readonly selfFixedPoint: boolean;
  readonly specCount: number;
  readonly stage1Bytes: number;
  readonly stage2Bytes: number;
  readonly theoremCount: number;
}

/**
 * Compiler, validator, and single-spec verifier modules (the full transitive
 * runtime closure of `extract-ts.ts` under `packages/metrics/src/` plus their
 * source `.lion.json` specs) whose edits require verifying every spec.
 */
export const COMPILER_FILES: ReadonlySet<string> = new Set([
  "specs/lion-compiler.lion.json",
  "specs/metrics/spec-grammar-rules.lion.json",
  "packages/metrics/src/code.ts",
  "packages/metrics/src/extract-ts-barrel.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts.ts",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/lion.ts",
  "packages/metrics/src/spec-grammar-rules.ts",
]);

/** Recursively discovers all `specs/**\/*.lion.json` files in sorted order. */
export const listSpecFiles = (repoRoot: string): readonly string[] =>
  listSpecFilesRecursive(repoRoot);

const gitLinesSafe = (repoRoot: string, args: readonly string[]): string[] => {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      env: gitEnvForCwd(repoRoot),
    })
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  } catch {
    return [];
  }
};

const gitChangedFiles = (repoRoot: string): Set<string> =>
  new Set([
    ...gitLinesSafe(repoRoot, ["diff", "--name-only", "HEAD"]),
    ...gitLinesSafe(repoRoot, ["diff", "--cached", "--name-only"]),
    ...gitLinesSafe(repoRoot, ["ls-files", "--others", "--exclude-standard"]),
  ]);

const detectLiveMergeSets = (repoRoot: string): MergeFileSets | undefined => {
  const mergeHead = gitLinesSafe(repoRoot, [
    "rev-parse",
    "--verify",
    "-q",
    "MERGE_HEAD",
  ])[0];
  if (mergeHead === undefined || mergeHead.length === 0) {
    return undefined;
  }
  const mergeBase = gitLinesSafe(repoRoot, [
    "merge-base",
    "HEAD",
    mergeHead,
  ])[0];
  if (mergeBase === undefined || mergeBase.length === 0) {
    return undefined;
  }
  return classifyMergeFiles({
    headToWt: gitLinesSafe(repoRoot, ["diff", "--name-only", "HEAD"]),
    mergeBaseToHead: gitLinesSafe(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      "HEAD",
    ]),
    mergeBaseToMergeHead: gitLinesSafe(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      mergeHead,
    ]),
    mergeHeadToWt: gitLinesSafe(repoRoot, ["diff", "--name-only", mergeHead]),
    untracked: gitLinesSafe(repoRoot, [
      "ls-files",
      "--others",
      "--exclude-standard",
    ]),
  });
};

const loadAllSpecs = (
  repoRoot: string,
  allSpecs: readonly string[]
): readonly {
  readonly absPath: string;
  readonly relPath: string;
  readonly spec: LionModuleSpec;
}[] =>
  allSpecs.map((absPath) => ({
    absPath,
    relPath: relative(repoRoot, absPath).replaceAll("\\", "/"),
    spec: JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec,
  }));

const indexSpecGraph = (repoRoot: string, allSpecs: readonly string[]) => {
  const targetToSpec = new Map<string, string>();
  const moduleToSpec = new Map<string, string>();
  const dependents = new Map<string, string[]>();
  const loaded = loadAllSpecs(repoRoot, allSpecs);
  for (const { relPath, spec } of loaded) {
    targetToSpec.set(spec.target, relPath);
    moduleToSpec.set(spec.module, relPath);
  }
  const addEdge = (from: string, to: string) => {
    const list = dependents.get(from) ?? [];
    if (!list.includes(to)) {
      list.push(to);
      dependents.set(from, list);
    }
  };
  for (const { relPath, spec } of loaded) {
    for (const imp of spec.imports ?? []) {
      if (imp.fromSpec !== undefined) {
        addEdge(imp.fromSpec, relPath);
      }
    }
    for (const reg of spec.registerIn ?? []) {
      const barrelRel = moduleToSpec.get(reg.barrel) ?? reg.barrel;
      addEdge(relPath, barrelRel);
    }
  }
  return { dependents, targetToSpec };
};

const specsTouchedByFiles = (
  files: readonly string[],
  targetToSpec: ReadonlyMap<string, string>
): string[] => {
  const specs = new Set<string>();
  for (const file of files) {
    if (file.startsWith("specs/") && file.endsWith(".lion.json")) {
      specs.add(file);
    }
    const specForTarget = targetToSpec.get(file);
    if (specForTarget !== undefined) {
      specs.add(specForTarget);
    }
  }
  return [...specs];
};

const expandSpecDependents = (
  seedSpecs: readonly string[],
  dependents: ReadonlyMap<string, readonly string[]>
): Set<string> => {
  const selected = new Set<string>();
  const queue: string[] = [];
  const add = (relSpec: string) => {
    if (!selected.has(relSpec)) {
      selected.add(relSpec);
      queue.push(relSpec);
    }
  };
  for (const spec of seedSpecs) {
    add(spec);
  }
  while (queue.length > 0) {
    const current = queue.shift();
    for (const dep of current === undefined
      ? []
      : (dependents.get(current) ?? [])) {
      add(dep);
    }
  }
  return selected;
};

/**
 * Sound 3-way spec selection for a live 2-parent merge commit:
 * - If `conflict` touches a compiler file, verifies every spec.
 * - Otherwise seeds with `conflict` specs/targets, plus `other` specs if `head`
 *   touched a compiler file, `head` specs if `other` touched a compiler file,
 *   and both sides' specs when both `head` and `other` touched specs — then
 *   closes under transitive `fromSpec` dependents.
 * Specs/compiler edits present on only one already-verified parent (with zero
 * conflicts and zero spec/compiler changes on the opposite parent) return `[]`.
 */
export const selectMergeSpecFiles = (input: {
  readonly allRelSpecs: readonly string[];
  readonly compilerFiles?: ReadonlySet<string>;
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly sets: MergeFileSets;
  readonly targetToSpec: ReadonlyMap<string, string>;
}): string[] => {
  const compiler = input.compilerFiles ?? COMPILER_FILES;
  if (input.sets.conflict.some((f) => compiler.has(f))) {
    return [...input.allRelSpecs];
  }
  const headSpecs = specsTouchedByFiles(input.sets.head, input.targetToSpec);
  const otherSpecs = specsTouchedByFiles(input.sets.other, input.targetToSpec);
  const headCompiler = input.sets.head.some((f) => compiler.has(f));
  const otherCompiler = input.sets.other.some((f) => compiler.has(f));

  const seeds = new Set<string>(
    specsTouchedByFiles(input.sets.conflict, input.targetToSpec)
  );
  if (headCompiler) {
    for (const spec of otherSpecs) {
      seeds.add(spec);
    }
  }
  if (otherCompiler) {
    for (const spec of headSpecs) {
      seeds.add(spec);
    }
  }
  if (headSpecs.length > 0 && otherSpecs.length > 0) {
    for (const spec of headSpecs) {
      seeds.add(spec);
    }
    for (const spec of otherSpecs) {
      seeds.add(spec);
    }
  }
  if (seeds.size === 0) {
    return [];
  }
  const selected = expandSpecDependents([...seeds], input.dependents);
  return input.allRelSpecs.filter((rel) => selected.has(rel));
};

/**
 * Lists `specs/*.lion.json` files affected by working-tree changes (including
 * staged, unstaged, untracked changes, generated targets edited directly, and
 * transitive `fromSpec` dependents). During a live 2-parent merge (`MERGE_HEAD`),
 * delegates to `selectMergeSpecFiles()` so already-verified `MERGE_HEAD`-only
 * specs and compiler edits are not redundantly re-verified.
 */
export const listChangedSpecFiles = (repoRoot: string): readonly string[] => {
  const allSpecs = listSpecFiles(repoRoot);
  const { dependents, targetToSpec } = indexSpecGraph(repoRoot, allSpecs);
  const mergeSets = detectLiveMergeSets(repoRoot);
  if (mergeSets !== undefined) {
    const allRelSpecs = allSpecs.map((abs) =>
      relative(repoRoot, abs).replaceAll("\\", "/")
    );
    const selected = new Set(
      selectMergeSpecFiles({
        allRelSpecs,
        dependents,
        sets: mergeSets,
        targetToSpec,
      })
    );
    return allSpecs.filter((abs) =>
      selected.has(relative(repoRoot, abs).replaceAll("\\", "/"))
    );
  }

  const changedFiles = gitChangedFiles(repoRoot);
  if ([...changedFiles].some((f) => COMPILER_FILES.has(f))) {
    return allSpecs;
  }
  const seeds = specsTouchedByFiles([...changedFiles], targetToSpec);
  const selected = expandSpecDependents(seeds, dependents);
  return allSpecs.filter((abs) =>
    selected.has(relative(repoRoot, abs).replaceAll("\\", "/"))
  );
};

const applyExtractedOutput = (
  repoRoot: string,
  target: string,
  code: string,
  checkOnly: boolean,
  drift: string[]
): void => {
  const targetAbs = join(repoRoot, target);
  const existing = existsSync(targetAbs) ? readFileSync(targetAbs, "utf8") : "";
  if (existing === code) {
    return;
  }
  if (!checkOnly) {
    mkdirSync(dirname(targetAbs), { recursive: true });
    const tmpAbs = `${targetAbs}.tmp.${process.pid}`;
    writeFileSync(tmpAbs, code, "utf8");
    renameSync(tmpAbs, targetAbs);
    return;
  }
  drift.push(target);
};

/** Loads, verifies, and either checks or atomically writes the selected (or all) `specs/**\/*.lion.json` targets. */
export const runAllExtractions = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean,
  specFiles?: readonly string[]
): Effect.Effect<{
  readonly drift: readonly string[];
  readonly ok: boolean;
  readonly results: readonly ExtractionResult[];
}> =>
  Effect.gen(function* () {
    const results: ExtractionResult[] = [];
    const drift: string[] = [];
    const pendingWrites: { readonly code: string; readonly target: string }[] =
      [];
    const allDiscovered = listSpecFiles(repoRoot);
    const allLoaded = loadAllSpecs(repoRoot, allDiscovered);
    const files = specFiles ?? allDiscovered;

    for (const absPath of files) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const rawSpec = JSON.parse(
        readFileSync(absPath, "utf8")
      ) as LionModuleSpec;
      const spec = hydrateBarrelSpec(rawSpec, relPath, allLoaded);
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      results.push(res);
      if (res.ok && res.code !== undefined) {
        if (checkOnly) {
          applyExtractedOutput(repoRoot, spec.target, res.code, true, drift);
        } else {
          pendingWrites.push({ code: res.code, target: spec.target });
        }
      }
    }

    const allOk = results.every((r) => r.ok);
    if (!checkOnly && allOk) {
      for (const write of pendingWrites) {
        applyExtractedOutput(repoRoot, write.target, write.code, false, drift);
      }
    }

    if (allOk && specFiles === undefined) {
      const manifestRes = syncSpecTargetManifest(repoRoot, checkOnly);
      drift.push(...manifestRes.drift);
    }

    return {
      drift,
      ok: allOk && drift.length === 0,
      results,
    };
  });

export interface BootstrapRefreshResult {
  readonly diagnostics?: readonly string[];
  readonly ok: boolean;
  readonly refreshed: boolean;
  readonly target: string;
}

/**
 * Verifies `specs/lion-compiler.lion.json` via Stage 0 and atomically refreshes
 * `packages/metrics/src/lion-compiler.ts` when stale and `checkOnly` is false.
 */
export const refreshStage1CompilerForBootstrap = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean
): Effect.Effect<BootstrapRefreshResult> =>
  Effect.gen(function* () {
    const relPath = "specs/lion-compiler.lion.json";
    const absPath = join(repoRoot, relPath);
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot, {
      useStage0: true,
    });
    if (!res.ok || res.code === undefined) {
      return {
        ...(res.diagnostics === undefined
          ? {}
          : { diagnostics: res.diagnostics }),
        ok: false,
        refreshed: false,
        target: spec.target,
      };
    }
    const targetAbs = join(repoRoot, spec.target);
    const existing = existsSync(targetAbs)
      ? readFileSync(targetAbs, "utf8")
      : "";
    if (needsBootstrapCompilerRefresh(existing === res.code, checkOnly)) {
      applyExtractedOutput(repoRoot, spec.target, res.code, false, []);
      return { ok: true, refreshed: true, target: spec.target };
    }
    return { ok: true, refreshed: false, target: spec.target };
  });

/**
 * Verifies the 3-stage self-hosting bootstrap fixed point:
 * - Stage 1 (lion-compiler.ts, compiled from specs/lion-compiler.lion.json)
 *   recompiles specs/lion-compiler.lion.json -> Stage 2; asserts Stage 1 === Stage 2 byte-for-byte.
 * - Stage 1 compiles every spec in specs/**\/*.lion.json identically to Stage 0 (extract-ts-core.ts).
 */
export const verifyBootstrapFixedPoint = (
  lion: Lion,
  repoRoot: string
): Effect.Effect<BootstrapReport> =>
  Effect.gen(function* () {
    const mismatchedSpecs: string[] = [];
    let theoremCount = 0;
    let selfFixedPoint = false;
    let stage1Bytes = 0;
    let stage2Bytes = 0;
    const files = listSpecFiles(repoRoot);
    const allLoaded = loadAllSpecs(repoRoot, files);

    for (const { relPath, spec: rawSpec } of allLoaded) {
      const spec = hydrateBarrelSpec(rawSpec, relPath, allLoaded);
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      if (!res.ok || res.code === undefined) {
        mismatchedSpecs.push(`${relPath} (verification failed)`);
        continue;
      }
      theoremCount += res.theorems.length;
      const stage0Code = normalizeTrailingNewline(
        emitStage0Raw(spec, relPath, res.theorems)
      );
      if (res.code !== stage0Code) {
        mismatchedSpecs.push(relPath);
      }
      if (relPath === "specs/lion-compiler.lion.json") {
        const stage1OnDisk = readFileSync(join(repoRoot, spec.target), "utf8");
        stage1Bytes = Buffer.byteLength(stage1OnDisk, "utf8");
        stage2Bytes = Buffer.byteLength(res.code, "utf8");
        selfFixedPoint = stage1OnDisk === res.code;
      }
    }

    const allSpecsMatchStage0 = mismatchedSpecs.length === 0;
    return {
      allSpecsMatchStage0,
      mismatchedSpecs,
      ok: bootstrapPassed(selfFixedPoint, allSpecsMatchStage0, files.length),
      selfFixedPoint,
      specCount: files.length,
      stage1Bytes,
      stage2Bytes,
      theoremCount,
    };
  });
