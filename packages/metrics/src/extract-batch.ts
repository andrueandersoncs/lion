/**
 * Multi-spec discovery, 3-way merge spec selection, content-addressed per-spec verification cache with Salsa-style early-cutoff backdating (.cache/extract-verify), atomic batch extraction, and 3-stage bootstrap fixed-point orchestration for `bun run extract`. Kept separate from `extract-ts.ts` (and outside `COMPILER_FILES`) so edits to batch/merge orchestration do not force re-verifying all 150+ specs.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Effect } from "effect";
import {
  bootstrapPassed,
  canSkipVerificationViaEarlyCutoff,
  classifyExtractVerifyCacheLookup,
  needsBootstrapCompilerRefresh,
  resolveBackdatedChangedRevision,
  shouldBypassExtractVerifyCache,
} from "./extract-bootstrap-kernel.ts";
import {
  type ExtractionResult,
  emitModuleTs,
  normalizeTrailingNewline,
  verifyAndExtractSpec,
} from "./extract-ts.ts";
import { definitionsForSpec, specTierOf } from "./extract-ts-barrel.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type TheoremVerificationSummary,
} from "./extract-ts-core.ts";
import { gitEnvForCwd, gitExec, writeFileAtomic } from "./git-env.ts";
import type { Lion } from "./lion.ts";
import { classifyMergeFiles, type MergeFileSets } from "./merge-file-sets.ts";
import { CORE, REPOSITORY } from "./sources.ts";
import {
  hydrateBarrelSpec,
  listSpecFilesRecursive,
  loadSpecEntries,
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

export interface BootstrapRefreshResult {
  readonly diagnostics?: readonly string[];
  readonly ok: boolean;
  readonly refreshed: boolean;
  readonly target: string;
}

export interface ExtractBatchOptions {
  readonly cacheDir?: string;
  readonly compilerRoot?: string;
  readonly isBootstrap?: boolean;
  readonly noCache?: boolean;
}

export interface ExtractVerifyCacheStats {
  readonly backdated: number;
  readonly bypassed: boolean;
  readonly cacheDir: string;
  readonly exactHits: number;
  readonly misses: number;
  readonly total: number;
}

export interface ExtractCompilerDigests {
  readonly compilerHash: string;
  readonly emitterHash: string;
  readonly verifierHash: string;
}

export interface ExtractVerifyCacheEntry {
  readonly astHash: string;
  readonly changedRevision: number;
  readonly code: string;
  readonly compilerHash: string;
  readonly depsHash: string;
  readonly emittedHash: string;
  readonly emitterHash: string;
  readonly inputKey: string;
  readonly module: string;
  readonly specPath: string;
  readonly target: string;
  readonly theorems: readonly TheoremVerificationSummary[];
  readonly verifiedRevision: number;
  readonly verifierHash: string;
  readonly version: number;
}

export const COMPILER_FILES: ReadonlySet<string> = new Set([
  "specs/lion-compiler.lion.json",
  "specs/metrics/spec-unused-symbols-kernel.lion.json",
  "specs/metrics/spec-unresolved-constant-kernel.lion.json",
  "packages/metrics/src/code.ts",
  "packages/metrics/src/extract-falsifiability.ts",
  "packages/metrics/src/extract-ts-barrel.ts",
  "packages/metrics/src/extract-grounding.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts-stmts.ts",
  "packages/metrics/src/extract-ts.ts",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/lion.ts",
  "packages/metrics/src/spec-expr-refs.ts",
  "packages/metrics/src/spec-grammar-helpers.ts",
  "packages/metrics/src/spec-grammar-rules.ts",
  "packages/metrics/src/spec-unused-symbols-kernel.ts",
  "packages/metrics/src/spec-unused-symbols.ts",
  "packages/metrics/src/spec-unresolved-constant-kernel.ts",
  "packages/metrics/src/spec-unresolved-constants.ts",
]);

export const EXTRACT_VERIFY_CACHE_VERSION = 1;

export const EXTRACT_VERIFY_CACHE_REL_DIR = ".cache/extract-verify";

export const EXTRACT_NO_CACHE_ENV = "LION_EXTRACT_NO_CACHE";

const EMITTER_ONLY_COMPILER_FILES: ReadonlySet<string> = new Set([
  "specs/lion-compiler.lion.json",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts-stmts.ts",
]);

const SKIPPED_CORE_HASH_DIRS: ReadonlySet<string> = new Set([
  "tests",
  "node_modules",
  "dist",
  ".cache",
  ".git",
]);

export const listSpecFiles = (repoRoot: string): readonly string[] =>
  listSpecFilesRecursive(repoRoot);

const gitLines = (repoRoot: string, args: readonly string[]): string[] => {
  const name = args[0];
  const paths = name === "diff" || name === "ls-files";
  const command = paths ? [name, "-z", ...args.slice(1)] : args;
  const result = gitExec(repoRoot, command, {
    env: gitEnvForCwd(repoRoot),
    trim: !paths,
  });
  if (!result.ok) {
    if (args[0] === "rev-parse" && result.status === 1 && !result.stderr) {
      return [];
    }
    throw new Error(
      `Cannot inventory changed specs: git ${args.join(" ")}: ${result.stderr}`
    );
  }
  return result.stdout.split(paths ? "\0" : "\n").filter(Boolean);
};

const gitChangedFiles = (repoRoot: string): Set<string> =>
  new Set([
    ...gitLines(repoRoot, ["diff", "--name-only", "HEAD"]),
    ...gitLines(repoRoot, ["diff", "--cached", "--name-only"]),
    ...gitLines(repoRoot, ["ls-files", "--others", "--exclude-standard"]),
  ]);

const detectLiveMergeSets = (repoRoot: string): MergeFileSets | undefined => {
  const mergeHead = gitLines(repoRoot, [
    "rev-parse",
    "--verify",
    "-q",
    "MERGE_HEAD",
  ])[0];
  if (mergeHead === undefined || mergeHead.length === 0) {
    return undefined;
  }
  const mergeBase = gitLines(repoRoot, ["merge-base", "HEAD", mergeHead])[0];
  if (mergeBase === undefined || mergeBase.length === 0) {
    return undefined;
  }
  return classifyMergeFiles({
    headToWt: gitLines(repoRoot, ["diff", "--name-only", "HEAD"]),
    mergeBaseToHead: gitLines(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      "HEAD",
    ]),
    mergeBaseToMergeHead: gitLines(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      mergeHead,
    ]),
    mergeHeadToWt: gitLines(repoRoot, ["diff", "--name-only", mergeHead]),
    untracked: gitLines(repoRoot, [
      "ls-files",
      "--others",
      "--exclude-standard",
    ]),
  });
};

const indexSpecGraph = (repoRoot: string, allSpecs: readonly string[]) => {
  const targetToSpec = new Map<string, string>();
  const moduleToSpec = new Map<string, string>();
  const dependents = new Map<string, string[]>();
  const loaded = loadSpecEntries(repoRoot, allSpecs);
  for (const __item0 of loaded) {
    const relPath = __item0.relPath;
    const spec = __item0.spec;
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
  for (const __item1 of loaded) {
    const relPath = __item1.relPath;
    const spec = __item1.spec;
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
  const queue = [] as string[];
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

export const listChangedSpecFiles = (repoRoot: string): readonly string[] => {
  const allSpecs = listSpecFiles(repoRoot);
  const __d2 = indexSpecGraph(repoRoot, allSpecs);
  const dependents = __d2.dependents;
  const targetToSpec = __d2.targetToSpec;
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
    writeFileAtomic(targetAbs, code, "utf8");
    return;
  }
  drift.push(target);
};

const sha256Hex = (text: string, domain = ""): string => {
  const hash = createHash("sha256");
  if (domain.length > 0) {
    hash.update(domain, "utf8");
    hash.update("\u0000", "utf8");
  }
  hash.update(text, "utf8");
  return hash.digest("hex");
};

const walkCoreFilesSorted = (rootDir: string, curDir: string): string[] => {
  if (!existsSync(curDir)) {
    return [] as string[];
  }
  const out = [] as string[];
  const entries = readdirSync(curDir, { withFileTypes: true }).sort((a, b) => {
    if (a.name < b.name) {
      return -1;
    }
    if (a.name > b.name) {
      return 1;
    }
    return 0;
  });
  for (const entry of entries) {
    const name = entry.name;
    if (SKIPPED_CORE_HASH_DIRS.has(name)) {
      continue;
    }
    const full = join(curDir, name);
    if (entry.isDirectory()) {
      out.push(...walkCoreFilesSorted(rootDir, full));
    } else if (entry.isFile()) {
      const isTs = name.endsWith(".ts") || name.endsWith(".tsx");
      const isTest = name.endsWith(".test.ts") || name.endsWith(".test.tsx");
      if (isTs && !isTest) {
        out.push(relative(rootDir, full).replaceAll("\\", "/"));
      }
    }
  }
  return out;
};

const computeRuntimeBinaryFingerprint = (compilerRoot: string): string => {
  const hash = createHash("sha256");
  const execPath = process.execPath;
  let execStat = "missing";
  try {
    const st = statSync(execPath);
    execStat = `${st.size}:${st.mtimeMs}`;
  } catch (_err) {
    execStat = "unreadable";
  }
  const bunInfo = (
    globalThis as {
      readonly Bun?: { readonly revision?: string; readonly version?: string };
    }
  ).Bun;
  const bunVer = bunInfo === undefined ? "" : (bunInfo.version ?? "");
  const bunRev = bunInfo === undefined ? "" : (bunInfo.revision ?? "");
  hash.update(
    `EXEC=${execPath}\u0000${execStat}\nNODE=${process.version}\nBUN=${bunVer}@${bunRev}\nPLAT=${process.platform}/${process.arch}\n`,
    "utf8"
  );
  const cliEntryAbs = join(compilerRoot, "packages/metrics/extract.ts");
  if (existsSync(cliEntryAbs)) {
    hash.update("CLI=packages/metrics/extract.ts\u0000", "utf8");
    hash.update(readFileSync(cliEntryAbs));
  } else {
    hash.update("CLI=missing\n", "utf8");
  }
  return hash.digest("hex");
};

/** Computes split content-addressed SHA-256 digests for verifier/prover/grammar/CLI inputs vs emitter-only compiler files so emitter-only changes can trigger Salsa early-cutoff backdating while any prover/verifier/core/CLI change forces full re-verification. */
export const computeExtractCompilerDigests = (
  repoRoot: string,
  compilerRootOverride?: string
): ExtractCompilerDigests => {
  const compilerRoot =
    compilerRootOverride === undefined
      ? existsSync(join(repoRoot, "packages/metrics/src/extract-ts.ts"))
        ? repoRoot
        : REPOSITORY
      : compilerRootOverride;
  const verifierHashObj = createHash("sha256");
  verifierHashObj.update(
    `v${EXTRACT_VERIFY_CACHE_VERSION}\nRT=${computeRuntimeBinaryFingerprint(compilerRoot)}\n`,
    "utf8"
  );
  const emitterHashObj = createHash("sha256");
  emitterHashObj.update(`v${EXTRACT_VERIFY_CACHE_VERSION}\n`, "utf8");
  const sortedCompilerFiles = [...COMPILER_FILES].sort();
  for (const rel of sortedCompilerFiles) {
    const abs = join(compilerRoot, rel);
    const targetHash = EMITTER_ONLY_COMPILER_FILES.has(rel)
      ? emitterHashObj
      : verifierHashObj;
    targetHash.update(`FILE=${rel}\u0000`, "utf8");
    if (existsSync(abs)) {
      targetHash.update(readFileSync(abs));
    } else {
      targetHash.update("missing", "utf8");
    }
    targetHash.update("\n", "utf8");
  }
  const coreDir = join(compilerRoot, CORE);
  const coreFiles = walkCoreFilesSorted(compilerRoot, coreDir);
  if (coreFiles.length === 0) {
    verifierHashObj.update("CORE=missing\n", "utf8");
  } else {
    for (const rel of coreFiles) {
      verifierHashObj.update(`CORE=${rel}\u0000`, "utf8");
      verifierHashObj.update(readFileSync(join(compilerRoot, rel)));
      verifierHashObj.update("\n", "utf8");
    }
  }
  const verifierHash = verifierHashObj.digest("hex");
  const emitterHash = emitterHashObj.digest("hex");
  const compilerHash = sha256Hex(
    `v${EXTRACT_VERIFY_CACHE_VERSION}\n${verifierHash}\n${emitterHash}`
  );
  return { compilerHash, emitterHash, verifierHash };
};

/** Computes the SHA-256 content digest of a hydrated LionModuleSpec AST (formatting-insensitive, preserving exact declaration order). */
export const computeSpecAstHash = (
  relPath: string,
  spec: LionModuleSpec
): string =>
  sha256Hex(
    `v${EXTRACT_VERIFY_CACHE_VERSION}\u0000${relPath}\u0000${JSON.stringify(spec)}`
  );

const computeDepSignatureHash = (
  relPath: string,
  repoRoot: string,
  specByRelPath: ReadonlyMap<string, LionModuleSpec>,
  memo: Map<string, string>,
  visiting: Set<string>
): string => {
  const cached = memo.get(relPath);
  if (cached !== undefined) {
    return cached;
  }
  if (visiting.has(relPath)) {
    return `cycle:${relPath}`;
  }
  let depSpec = specByRelPath.get(relPath);
  if (depSpec === undefined) {
    const depAbs = join(repoRoot, relPath);
    if (existsSync(depAbs)) {
      try {
        depSpec = JSON.parse(readFileSync(depAbs, "utf8")) as LionModuleSpec;
      } catch (_err) {
        depSpec = undefined;
      }
    }
  }
  if (depSpec === undefined) {
    memo.set(relPath, "missing");
    return "missing";
  }
  visiting.add(relPath);
  const depImports =
    depSpec.imports ??
    ([] as readonly {
      readonly fromSpec?: string;
      readonly lionAliases?: Readonly<Record<string, string>>;
    }[]);
  const subFromSpecs = new Set<string>();
  const importSemantics = [] as {
    readonly fromSpec: string | null;
    readonly lionAliases: Readonly<Record<string, string>> | null;
  }[];
  for (const imp of depImports) {
    if (imp.fromSpec !== undefined) {
      subFromSpecs.add(imp.fromSpec);
    }
    if (imp.fromSpec !== undefined || imp.lionAliases !== undefined) {
      importSemantics.push({
        fromSpec: imp.fromSpec ?? null,
        lionAliases: imp.lionAliases ?? null,
      });
    }
  }
  const transitiveHashes = [] as string[];
  for (const subRel of [...subFromSpecs].sort()) {
    transitiveHashes.push(
      `${subRel}\u0000${computeDepSignatureHash(subRel, repoRoot, specByRelPath, memo, visiting)}`
    );
  }
  visiting.delete(relPath);
  const depFns =
    depSpec.functions ??
    ([] as readonly {
      readonly name: string;
      readonly params: readonly unknown[];
    }[]);
  const fnArities = depFns.map((fn) => ({ name: fn.name, params: fn.params }));
  const payload = {
    definitions: definitionsForSpec(depSpec),
    fnArities,
    importSemantics,
    transitiveHashes,
  };
  const digest = sha256Hex(JSON.stringify(payload));
  memo.set(relPath, digest);
  return digest;
};

/** Computes the SHA-256 digest of a spec's transitive fromSpec dependency semantic signatures (non-runtimeOnly definitions, function arities, and lionAliases), enabling Salsa early cutoff when dependency docs or unrelated runtimeOnly code change. */
export const computeSpecDepsHash = (
  spec: LionModuleSpec,
  repoRoot: string,
  specByRelPath: ReadonlyMap<string, LionModuleSpec>,
  memo: Map<string, string>
): string => {
  const fromSpecs = new Set<string>();
  for (const imp of spec.imports ?? []) {
    if (imp.fromSpec !== undefined) {
      fromSpecs.add(imp.fromSpec);
    }
  }
  const hash = createHash("sha256");
  hash.update(`v${EXTRACT_VERIFY_CACHE_VERSION}\n`, "utf8");
  for (const depRel of [...fromSpecs].sort()) {
    const depDigest = computeDepSignatureHash(
      depRel,
      repoRoot,
      specByRelPath,
      memo,
      new Set<string>()
    );
    hash.update(`${depRel}\u0000${depDigest}\n`, "utf8");
  }
  return hash.digest("hex");
};

/** Returns the deterministic flat JSON cache file path under .cache/extract-verify/ for a repo-relative spec path. */
export const extractVerifyCacheEntryPath = (
  cacheDir: string,
  relPath: string
): string => {
  const safeSlug = relPath
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .replaceAll(".", "_")
    .slice(0, 64);
  const suffix = sha256Hex(relPath).slice(0, 16);
  return join(cacheDir, `${safeSlug}-${suffix}.json`);
};

const computeExtractInputKey = (
  relPath: string,
  astHash: string,
  depsHash: string,
  compilerHash: string
): string =>
  sha256Hex(
    `${EXTRACT_VERIFY_CACHE_VERSION}\u0000${relPath}\u0000${astHash}\u0000${depsHash}\u0000${compilerHash}`
  );

const readValidExtractVerifyCacheEntry = (
  entryPath: string,
  relPath: string,
  spec: LionModuleSpec
): ExtractVerifyCacheEntry | undefined => {
  if (!existsSync(entryPath)) {
    return undefined;
  }
  try {
    const raw = JSON.parse(
      readFileSync(entryPath, "utf8")
    ) as Partial<ExtractVerifyCacheEntry> | null;
    if (raw === null || typeof raw !== "object") {
      return undefined;
    }
    if (
      raw.version !== EXTRACT_VERIFY_CACHE_VERSION ||
      raw.specPath !== relPath ||
      raw.target !== spec.target ||
      raw.module !== spec.module
    ) {
      return undefined;
    }
    if (
      typeof raw.astHash !== "string" ||
      typeof raw.depsHash !== "string" ||
      typeof raw.verifierHash !== "string" ||
      typeof raw.emitterHash !== "string" ||
      typeof raw.compilerHash !== "string" ||
      typeof raw.inputKey !== "string" ||
      typeof raw.emittedHash !== "string" ||
      typeof raw.code !== "string"
    ) {
      return undefined;
    }
    if (
      !Array.isArray(raw.theorems) ||
      typeof raw.verifiedRevision !== "number" ||
      typeof raw.changedRevision !== "number"
    ) {
      return undefined;
    }
    const entry = raw as ExtractVerifyCacheEntry;
    if (
      entry.changedRevision < 1 ||
      entry.verifiedRevision < entry.changedRevision
    ) {
      return undefined;
    }
    if (sha256Hex(entry.code) !== entry.emittedHash) {
      return undefined;
    }
    const expectedKey = computeExtractInputKey(
      entry.specPath,
      entry.astHash,
      entry.depsHash,
      entry.compilerHash
    );
    if (entry.inputKey !== expectedKey) {
      return undefined;
    }
    const allTheoremsValid = entry.theorems.every(
      (t) => t.proved === true && t.proofValid === true
    );
    if (!allTheoremsValid) {
      return undefined;
    }
    if (specTierOf(spec) !== "compiled-module" && entry.theorems.length === 0) {
      return undefined;
    }
    return entry;
  } catch (_err) {
    return undefined;
  }
};

const writeExtractVerifyCacheEntry = (
  entryPath: string,
  entry: ExtractVerifyCacheEntry
): void => {
  try {
    writeFileAtomic(entryPath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch (_err) {
    return;
  }
};

const tryEarlyCutoffEmit = (
  spec: LionModuleSpec,
  relPath: string,
  cached: ExtractVerifyCacheEntry
): {
  readonly candidateCode?: string;
  readonly emittedSame: boolean;
  readonly stage0ParityOk: boolean;
} => {
  try {
    const candidateCode = emitModuleTs(spec, relPath, cached.theorems);
    const stage0Code = normalizeTrailingNewline(
      emitStage0Raw(spec, relPath, cached.theorems)
    );
    const emittedSame = sha256Hex(candidateCode) === cached.emittedHash;
    const stage0ParityOk = candidateCode === stage0Code;
    return { candidateCode, emittedSame, stage0ParityOk };
  } catch (_err) {
    return { emittedSame: false, stage0ParityOk: false };
  }
};

export const runAllExtractions = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean,
  specFiles?: readonly string[],
  options?: ExtractBatchOptions
): Effect.Effect<{
  readonly cacheStats: ExtractVerifyCacheStats;
  readonly drift: readonly string[];
  readonly ok: boolean;
  readonly results: readonly ExtractionResult[];
}> =>
  Effect.gen(function* () {
    const results = [] as ExtractionResult[];
    const drift = [] as string[];
    const pendingWrites = [] as {
      readonly code: string;
      readonly target: string;
    }[];
    const allDiscovered = listSpecFiles(repoRoot);
    const allLoaded = loadSpecEntries(repoRoot, allDiscovered);
    const files = specFiles ?? allDiscovered;
    const noCacheOpt = options !== undefined && options.noCache === true;
    const isBootstrapOpt =
      options !== undefined && options.isBootstrap === true;
    const envNoCache = process.env[EXTRACT_NO_CACHE_ENV] === "1";
    const bypassCache = shouldBypassExtractVerifyCache(
      noCacheOpt,
      isBootstrapOpt,
      envNoCache
    );
    const cacheDir =
      options !== undefined && options.cacheDir !== undefined
        ? options.cacheDir
        : join(repoRoot, EXTRACT_VERIFY_CACHE_REL_DIR);
    const compilerRootOpt =
      options === undefined ? undefined : options.compilerRoot;
    const specByRelPath = new Map<string, LionModuleSpec>();
    for (const loadedItem of allLoaded) {
      specByRelPath.set(loadedItem.relPath, loadedItem.spec);
    }
    const depMemo = new Map<string, string>();
    const compilerDigests = bypassCache
      ? undefined
      : computeExtractCompilerDigests(repoRoot, compilerRootOpt);
    let exactHits = 0;
    let backdated = 0;
    let misses = 0;
    for (const absPath of files) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const rawSpec = JSON.parse(
        readFileSync(absPath, "utf8")
      ) as LionModuleSpec;
      const spec = hydrateBarrelSpec(rawSpec, relPath, allLoaded);
      let res = undefined as ExtractionResult | undefined;
      let prevEntry = undefined as ExtractVerifyCacheEntry | undefined;
      let astHash = "";
      let depsHash = "";
      let inputKey = "";
      let entryPath = "";
      if (!bypassCache && compilerDigests !== undefined) {
        astHash = computeSpecAstHash(relPath, spec);
        depsHash = computeSpecDepsHash(spec, repoRoot, specByRelPath, depMemo);
        inputKey = computeExtractInputKey(
          relPath,
          astHash,
          depsHash,
          compilerDigests.compilerHash
        );
        entryPath = extractVerifyCacheEntryPath(cacheDir, relPath);
        prevEntry = readValidExtractVerifyCacheEntry(entryPath, relPath, spec);
        const entryValid = prevEntry !== undefined;
        const astSame =
          prevEntry !== undefined && prevEntry.astHash === astHash;
        const depsSame =
          prevEntry !== undefined && prevEntry.depsHash === depsHash;
        const verifierSame =
          prevEntry !== undefined &&
          prevEntry.verifierHash === compilerDigests.verifierHash;
        const compilerSame =
          prevEntry !== undefined &&
          prevEntry.compilerHash === compilerDigests.compilerHash;
        const isCompilerSelfSpec = relPath === "specs/lion-compiler.lion.json";
        const lookup = classifyExtractVerifyCacheLookup(
          bypassCache,
          entryValid,
          astSame,
          depsSame,
          verifierSame,
          compilerSame,
          isCompilerSelfSpec
        );
        if (
          lookup === "hit" &&
          prevEntry !== undefined &&
          canSkipVerificationViaEarlyCutoff(lookup, true, true)
        ) {
          res = {
            code: prevEntry.code,
            module: spec.module,
            ok: true,
            specPath: relPath,
            target: spec.target,
            theorems: prevEntry.theorems,
          };
          exactHits += 1;
        } else if (
          lookup === "early_cutoff_candidate" &&
          prevEntry !== undefined
        ) {
          const probe = tryEarlyCutoffEmit(spec, relPath, prevEntry);
          if (
            canSkipVerificationViaEarlyCutoff(
              lookup,
              probe.emittedSame,
              probe.stage0ParityOk
            ) &&
            probe.candidateCode !== undefined
          ) {
            const nextRev = prevEntry.verifiedRevision + 1;
            const changedRev = resolveBackdatedChangedRevision(
              prevEntry.changedRevision,
              nextRev,
              true,
              true
            );
            writeExtractVerifyCacheEntry(entryPath, {
              astHash,
              changedRevision: changedRev,
              code: probe.candidateCode,
              compilerHash: compilerDigests.compilerHash,
              depsHash,
              emittedHash: prevEntry.emittedHash,
              emitterHash: compilerDigests.emitterHash,
              inputKey,
              module: spec.module,
              specPath: relPath,
              target: spec.target,
              theorems: prevEntry.theorems,
              verifiedRevision: nextRev,
              verifierHash: compilerDigests.verifierHash,
              version: EXTRACT_VERIFY_CACHE_VERSION,
            });
            res = {
              code: probe.candidateCode,
              module: spec.module,
              ok: true,
              specPath: relPath,
              target: spec.target,
              theorems: prevEntry.theorems,
            };
            backdated += 1;
          }
        }
      }
      if (res === undefined) {
        res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
        misses += 1;
        if (
          !bypassCache &&
          compilerDigests !== undefined &&
          res.ok &&
          res.code !== undefined
        ) {
          const emittedHash = sha256Hex(res.code);
          const hasPrev = prevEntry !== undefined;
          const nextRev =
            prevEntry === undefined ? 1 : prevEntry.verifiedRevision + 1;
          const emittedSame =
            prevEntry !== undefined && prevEntry.emittedHash === emittedHash;
          const prevChangedRev =
            prevEntry === undefined ? 0 : prevEntry.changedRevision;
          const changedRev = resolveBackdatedChangedRevision(
            prevChangedRev,
            nextRev,
            hasPrev,
            emittedSame
          );
          writeExtractVerifyCacheEntry(entryPath, {
            astHash,
            changedRevision: changedRev,
            code: res.code,
            compilerHash: compilerDigests.compilerHash,
            depsHash,
            emittedHash,
            emitterHash: compilerDigests.emitterHash,
            inputKey,
            module: spec.module,
            specPath: relPath,
            target: spec.target,
            theorems: res.theorems,
            verifiedRevision: nextRev,
            verifierHash: compilerDigests.verifierHash,
            version: EXTRACT_VERIFY_CACHE_VERSION,
          });
        }
      }
      const finalRes = res;
      results.push(finalRes);
      if (finalRes.ok && finalRes.code !== undefined) {
        if (checkOnly) {
          applyExtractedOutput(
            repoRoot,
            spec.target,
            finalRes.code,
            true,
            drift
          );
        } else {
          pendingWrites.push({ code: finalRes.code, target: spec.target });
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
      cacheStats: {
        backdated,
        bypassed: bypassCache,
        cacheDir,
        exactHits,
        misses,
        total: files.length,
      },
      drift,
      ok: allOk && drift.length === 0,
      results,
    };
  });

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

export const verifyBootstrapFixedPoint = (
  lion: Lion,
  repoRoot: string
): Effect.Effect<BootstrapReport> =>
  Effect.gen(function* () {
    const mismatchedSpecs = [] as string[];
    let theoremCount = 0;
    let selfFixedPoint = false;
    let stage1Bytes = 0;
    let stage2Bytes = 0;
    const files = listSpecFiles(repoRoot);
    const allLoaded = loadSpecEntries(repoRoot, files);
    for (const __item4 of allLoaded) {
      const relPath = __item4.relPath;
      const rawSpec = __item4.spec;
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
