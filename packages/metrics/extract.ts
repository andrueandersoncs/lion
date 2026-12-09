// Verified Lion -> TypeScript Extractor:
//
//   bun run extract                   verify all specs/*.lion.json in Lion and write generated .ts
//   bun run extract --check           verify all specs/*.lion.json and fail if any generated .ts drifted
//   bun run extract --changed         verify and extract only specs affected by working-tree changes
//   bun run extract --changed --check check only specs affected by working-tree changes
//   bun run extract --no-cache        bypass .cache/extract-verify per-spec verification cache
//   bun run extract --spec <path>     verify and extract specific spec file(s) (repeatable)
//   bun run extract --stage0          emit extractor specs via Stage-0 only (zero generated imports)
//   bun run extract --bootstrap       prove Stage-1 === Stage-2 self-hosting compiler fixed point
//   bun run extract --forms [prefix]  print canonical Lion spec operators, statements, and schema keys
//   bun run extract --scaffold-kernel <pkg>/<name>  scaffold a verified-kernel spec + print DSL cheatsheet
//   bun run extract --scaffold-module <pkg>/<name>  scaffold a compiled-module spec + print DSL cheatsheet
//   bun run extract --schema [--out <file.json>]    emit Draft 2020-12 JSON Schema for specs/**/*.lion.json
//   bun run extract --lift <file.ts> [--out <spec>] lift strict TypeScript source into a LionModuleSpec JSON
//   bun run extract --lint [--changed | --spec <p>] fast pre-extract JSON/DSL lint (zero Lion core load)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { Effect } from "effect";
import {
  type ExtractedMutationWarnings,
  emitSpecJsonSchemaText as emitSpecJsonSchemaTextImpl,
  formatExtractedMutationWarnings as formatExtractedMutationWarningsImpl,
  liftTypeScriptFileToSpecJson as liftTypeScriptFileToSpecJsonImpl,
  loadSpecDslHintsSync as loadSpecDslHintsWithRecovery,
  type SpecDslHintsModule,
  verifyLiftedSpec as verifyLiftedSpecImpl,
} from "./src/extract-cli-helpers.ts";
import {
  formatSpecFormsReference as formatSpecFormsReferenceImpl,
  scaffoldCompiledModuleWithHints,
  scaffoldVerifiedKernelWithHints,
} from "./src/extract-scaffold.ts";
import type { ExtractionResult } from "./src/extract-ts.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
} from "./src/extract-ts-core.ts";
import { assertWorktreeGitHealthy, writeFileAtomic } from "./src/git-env.ts";
import type { Mutation } from "./src/mutation.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import {
  hydrateBarrelSpec,
  listSpecFilesRecursive,
  loadSpecEntries,
  syncSpecTargetManifest,
} from "./src/spec-manifest.ts";

export type {
  ExtractedMutationWarnings,
  LiftedSpecVerification,
} from "./src/extract-cli-helpers.ts";

export const emitSpecJsonSchemaText = emitSpecJsonSchemaTextImpl;
export const formatExtractedMutationWarnings =
  formatExtractedMutationWarningsImpl;
export const formatSpecFormsReference = formatSpecFormsReferenceImpl;
export const liftTypeScriptFileToSpecJson = liftTypeScriptFileToSpecJsonImpl;
export const verifyLiftedSpec = verifyLiftedSpecImpl;

const STAGE0_RECOVERED_ENV = "LION_EXTRACT_STAGE0_RECOVERED";
const VERIFIED_THEOREM_COMMENT_RE =
  /^ \* - \[(?:prove|invariant|calc)\] .*\n/gm;

const lazyRequire = createRequire(import.meta.url);

const normalizeTrailingNewline = (code: string): string =>
  code.endsWith("\n") ? code : `${code}\n`;

/**
 * Returns true when an on-disk generated target differs from its Stage-0
 * emission in executable code (ignoring verified theorem summary comment lines
 * stamped by Stage-1).
 */
export const hasExecutableSpecDrift = (
  existingSource: string,
  stage0Source: string
): boolean =>
  existingSource.replace(VERIFIED_THEOREM_COMMENT_RE, "") !==
  stage0Source.replace(VERIFIED_THEOREM_COMMENT_RE, "");

/**
 * Returns true when an error thrown while dynamically loading Stage-1 extractor
 * modules is an ESM missing-export or missing-module bootstrap error that
 * Stage-0 emission can heal automatically.
 */
export const isRecoverableBootstrapImportError = (err: unknown): boolean => {
  if (err === null || err === undefined) {
    return false;
  }
  let msg: string;
  if (err instanceof Error) {
    msg = `${err.name}: ${err.message}`;
  } else if (typeof err === "object" && "message" in err) {
    msg = String((err as { readonly message: unknown }).message);
  } else {
    msg = String(err);
  }
  const code =
    typeof err === "object" && "code" in err
      ? String((err as { readonly code: unknown }).code)
      : "";
  if (code === "ERR_MODULE_NOT_FOUND") {
    return true;
  }
  return (
    msg.includes("Export named") ||
    msg.includes("does not provide an export") ||
    msg.includes("Cannot find module") ||
    msg.includes("ResolveMessage")
  );
};

/**
 * Returns true iff a spec target lives under `@lionlang/core` or
 * `@lionlang/metrics` and can therefore be imported while Stage-1 extraction
 * boots (mirrors `specs/metrics/extract-bootstrap-kernel.lion.json`).
 */
export const isBootstrapTargetPath = (targetPath: string): boolean =>
  targetPath.startsWith("packages/core/") ||
  targetPath.startsWith("packages/metrics/");

/**
 * Returns true iff Stage-0 recovery may emit files on an ESM import error
 * (never under read-only `--check` and at most once per process chain; mirrors
 * `specs/metrics/extract-bootstrap-kernel.lion.json`).
 */
export const canAttemptStage0Recovery = (
  checkOnly: boolean,
  alreadyRecovered: boolean
): boolean => !(checkOnly || alreadyRecovered);

/**
 * Lists every spec file whose generated TypeScript target may be imported by
 * Stage-1 extraction (`@lionlang/core` and `@lionlang/metrics` targets,
 * including `specs/lion-compiler.lion.json`).
 */
export const listExtractorBootstrapSpecs = (
  repoRoot: string
): readonly string[] =>
  listSpecFilesRecursive(repoRoot).filter((absPath) => {
    const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
    if (
      rel === "specs/lion-compiler.lion.json" ||
      rel.startsWith("specs/metrics/")
    ) {
      return true;
    }
    try {
      const parsed = JSON.parse(readFileSync(absPath, "utf8")) as {
        readonly target?: unknown;
      };
      return (
        typeof parsed.target === "string" &&
        isBootstrapTargetPath(parsed.target)
      );
    } catch {
      return false;
    }
  });

/**
 * Emits selected (or all extractor-bootstrap) specs directly through the
 * handwritten Stage-0 compiler (`extract-ts-core.ts`) without loading Stage-1,
 * `@lionlang/core`, or any spec-generated module.
 */
export const runStage0Emit = (
  repoRoot: string,
  specFiles?: readonly string[]
): {
  readonly emitted: readonly string[];
  readonly specCount: number;
} => {
  const allDiscovered = listSpecFilesRecursive(repoRoot);
  const allLoaded = loadSpecEntries(repoRoot, allDiscovered);
  const targets = specFiles ?? listExtractorBootstrapSpecs(repoRoot);
  const emitted: string[] = [];

  for (const absPath of targets) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    const rawSpec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    const spec = hydrateBarrelSpec(rawSpec, relPath, allLoaded);
    const code = normalizeTrailingNewline(emitStage0Raw(spec, relPath, []));
    const targetAbs = join(repoRoot, spec.target);
    const existing = existsSync(targetAbs)
      ? readFileSync(targetAbs, "utf8")
      : "";
    if (existing !== code) {
      writeFileAtomic(targetAbs, code, "utf8");
      emitted.push(spec.target);
    }
  }

  return { emitted, specCount: targets.length };
};

/**
 * Pre-syncs any extractor-bootstrap spec (`specs/lion-compiler.lion.json` and
 * `specs/metrics/**\/*.lion.json`) whose on-disk target is missing or has
 * executable-code drift relative to Stage-0 output, BEFORE Stage-1 modules are
 * dynamically imported. Leaves clean verified targets untouched and skips specs
 * with temporary syntax errors so Stage-1's full validator reports them.
 */
export const preSyncDriftedBootstrapSpecs = (
  repoRoot: string,
  extraSpecs?: readonly string[]
): {
  readonly emittedTargets: readonly string[];
  readonly syncedSpecPaths: readonly string[];
} => {
  const allDiscovered = listSpecFilesRecursive(repoRoot);
  const allLoaded: {
    readonly absPath: string;
    readonly relPath: string;
    readonly spec: LionModuleSpec;
  }[] = [];
  for (const absPath of allDiscovered) {
    try {
      allLoaded.push({
        absPath,
        relPath: relative(repoRoot, absPath).replaceAll("\\", "/"),
        spec: JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec,
      });
    } catch {
      // Invalid JSON in an unrelated spec is reported by Stage-1.
    }
  }
  const bootstrapSet = new Set(listExtractorBootstrapSpecs(repoRoot));
  for (const extra of extraSpecs ?? []) {
    if (existsSync(extra)) {
      bootstrapSet.add(extra);
    }
  }
  const emittedTargets: string[] = [];
  const syncedSpecPaths: string[] = [];

  for (const absPath of [...bootstrapSet].sort()) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    try {
      const rawSpec = JSON.parse(
        readFileSync(absPath, "utf8")
      ) as LionModuleSpec;
      const spec = hydrateBarrelSpec(rawSpec, relPath, allLoaded);
      const code = normalizeTrailingNewline(emitStage0Raw(spec, relPath, []));
      const targetAbs = join(repoRoot, spec.target);
      const existing = existsSync(targetAbs)
        ? readFileSync(targetAbs, "utf8")
        : "";
      if (!existsSync(targetAbs) || hasExecutableSpecDrift(existing, code)) {
        writeFileAtomic(targetAbs, code, "utf8");
        emittedTargets.push(spec.target);
        syncedSpecPaths.push(absPath);
      }
    } catch {
      // Leave malformed or mid-edit specs for Stage-1's full diagnostic output.
    }
  }

  return { emittedTargets, syncedSpecPaths };
};

export const resolveSpecArgs = (argv: readonly string[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--spec" && argv[i + 1] !== undefined) {
      const raw = argv[i + 1] as string;
      const candidate = existsSync(raw)
        ? resolve(raw)
        : resolve(REPOSITORY, raw);
      out.push(candidate);
      i += 1;
    }
  }
  return out;
};

const loadSpecDslHintsSync = (): SpecDslHintsModule =>
  loadSpecDslHintsWithRecovery(
    isRecoverableBootstrapImportError,
    runStage0Emit
  );

export const scaffoldCompiledModule = (repoRoot: string, rawSlug: string) =>
  scaffoldCompiledModuleWithHints(repoRoot, rawSlug, loadSpecDslHintsSync());

export const scaffoldVerifiedKernel = (repoRoot: string, rawSlug: string) =>
  scaffoldVerifiedKernelWithHints(repoRoot, rawSlug, loadSpecDslHintsSync());

export const selectSpecs = (
  argv: readonly string[],
  changedOnly: boolean,
  listChanged?: (repoRoot: string) => readonly string[]
): readonly string[] | undefined => {
  const explicit = resolveSpecArgs(argv);
  if (explicit.length > 0) {
    return explicit;
  }
  if (!changedOnly) {
    return undefined;
  }
  if (listChanged !== undefined) {
    return listChanged(REPOSITORY);
  }
  const batchMod = lazyRequire("./src/extract-batch.ts") as {
    readonly listChangedSpecFiles: (repoRoot: string) => readonly string[];
  };
  return batchMod.listChangedSpecFiles(REPOSITORY);
};

interface Stage1Modules {
  readonly batch: typeof import("./src/extract-batch.ts");
  readonly dslHints: SpecDslHintsModule;
  readonly lionMod: typeof import("./src/lion.ts");
  readonly mutationMod: typeof import("./src/mutation.ts");
  readonly mutationsMod: typeof import("./src/mutations.ts");
}

const loadStage1Modules = async (): Promise<Stage1Modules> => {
  const [batch, dslHints, lionMod, mutationMod, mutationsMod] =
    await Promise.all([
      import("./src/extract-batch.ts"),
      import("./src/spec-dsl-hints.ts"),
      import("./src/lion.ts"),
      import("./src/mutation.ts"),
      import("./src/mutations.ts"),
    ]);
  return { batch, dslHints, lionMod, mutationMod, mutationsMod };
};

const reportSingleSpec = (
  res: ExtractionResult,
  specTheoremFailureHint: (errorText: string) => string
): void => {
  const status = res.ok ? "VERIFIED" : "FAILED";
  console.log(
    `[${status}] ${res.specPath} -> ${res.target} (${res.theorems.length} theorems)`
  );
  for (const t of res.theorems) {
    if (!(t.proved && t.proofValid)) {
      console.error(
        `  FAIL [${t.kind}] ${t.name}: proved=${t.proved}, proof/valid?=${t.proofValid}${t.error ? ` (${t.error})` : ""}`
      );
      if (t.error) {
        const hint = specTheoremFailureHint(t.error);
        if (hint.length > 0) {
          console.error(`    hint: ${hint}`);
        }
      }
    }
  }
  for (const diag of res.diagnostics ?? []) {
    console.error(`  ERROR ${diag}`);
  }
};

export const collectExtractedMutationWarnings = (
  mutationMod: Pick<
    Stage1Modules["mutationMod"],
    "findMutatedSourceParseErrors" | "findStaleMutations"
  >,
  mutations: readonly Mutation[],
  repoRoot: string,
  targets: ReadonlySet<string>,
  readText?: (file: string) => string | undefined
): ExtractedMutationWarnings => {
  if (targets.size === 0) {
    return { parseErrors: [], staleAnchors: [], warnings: [] };
  }
  const staleAnchors = mutationMod.findStaleMutations(
    mutations,
    repoRoot,
    targets,
    readText
  );
  const parseErrors = mutationMod.findMutatedSourceParseErrors(
    mutations,
    repoRoot,
    targets,
    readText
  );
  return {
    parseErrors,
    staleAnchors,
    warnings: formatExtractedMutationWarnings(staleAnchors, parseErrors),
  };
};

const reportExtractionResults = (
  stage1: Stage1Modules,
  results: readonly ExtractionResult[],
  drift: readonly string[],
  checkOnly: boolean,
  ok: boolean,
  cacheStats?: {
    readonly backdated: number;
    readonly bypassed: boolean;
    readonly exactHits: number;
    readonly misses: number;
    readonly total: number;
  }
): void => {
  let totalTheorems = 0;
  for (const res of results) {
    totalTheorems += res.theorems.length;
    reportSingleSpec(res, stage1.dslHints.specTheoremFailureHint);
  }
  for (const target of drift) {
    console.error(
      `  DRIFT: ${target} is out of sync with its Lion spec. Run \`bun run extract\`.`
    );
  }
  if (ok) {
    const cacheSuffix =
      cacheStats !== undefined &&
      !cacheStats.bypassed &&
      (cacheStats.exactHits > 0 || cacheStats.backdated > 0)
        ? ` [cache: ${cacheStats.exactHits} hit, ${cacheStats.backdated} backdated, ${cacheStats.misses} verified]`
        : "";
    console.log(
      `Lion verified extraction ${checkOnly ? "CHECK PASSED" : "SUCCEEDED"} (${results.length} specs, ${totalTheorems} kernel-checked theorems)${cacheSuffix}`
    );
  } else {
    process.exitCode = 1;
  }
  const targets = new Set(results.map((r) => r.target));
  const { warnings } = collectExtractedMutationWarnings(
    stage1.mutationMod,
    stage1.mutationsMod.MUTATIONS,
    REPOSITORY,
    targets
  );
  for (const warning of warnings) {
    console.warn(warning);
  }
};

const BOOTSTRAP_REEXEC_ENV = "LION_BOOTSTRAP_REEXEC";

const runBootstrap = (
  stage1: Stage1Modules,
  lion: Parameters<Stage1Modules["batch"]["verifyBootstrapFixedPoint"]>[0],
  checkOnly: boolean
) =>
  Effect.gen(function* () {
    const refresh = yield* stage1.batch.refreshStage1CompilerForBootstrap(
      lion,
      REPOSITORY,
      checkOnly
    );
    if (!refresh.ok) {
      console.error(
        "[BOOTSTRAP] Stage-0 verification of specs/lion-compiler.lion.json failed."
      );
      for (const diag of refresh.diagnostics ?? []) {
        console.error(`  ERROR ${diag}`);
      }
      process.exitCode = 1;
      return;
    }
    if (refresh.refreshed && process.env[BOOTSTRAP_REEXEC_ENV] !== "1") {
      console.log(
        `[BOOTSTRAP] Refreshed Stage-1 ${refresh.target} from verified Stage-0; re-running 3-stage fixed-point verification...`
      );
      const retry = spawnSync(
        process.execPath,
        ["run", import.meta.filename, "--bootstrap", "--check"],
        {
          cwd: process.cwd(),
          env: { ...process.env, [BOOTSTRAP_REEXEC_ENV]: "1" },
          stdio: "inherit",
        }
      );
      process.exitCode = retry.status ?? 1;
      return;
    }
    const report = yield* stage1.batch.verifyBootstrapFixedPoint(
      lion,
      REPOSITORY
    );
    console.log(
      `[BOOTSTRAP] Stage 1 (${report.stage1Bytes} bytes) === Stage 2 (${report.stage2Bytes} bytes): ${report.selfFixedPoint}`
    );
    console.log(
      `[BOOTSTRAP] Self-hosted Stage 1 matches Stage 0 across ${report.specCount} specs (${report.theoremCount} kernel-checked theorems): ${report.allSpecsMatchStage0}`
    );
    for (const bad of report.mismatchedSpecs) {
      console.error(`  MISMATCH: ${bad}`);
    }
    if (!report.ok) {
      process.exitCode = 1;
    }
  });

const attemptStage0Recovery = (
  argv: readonly string[],
  checkOnly: boolean
): boolean => {
  if (
    !canAttemptStage0Recovery(
      checkOnly,
      process.env[STAGE0_RECOVERED_ENV] === "1"
    )
  ) {
    return false;
  }
  const specs = [
    ...new Set([
      ...listExtractorBootstrapSpecs(REPOSITORY),
      ...resolveSpecArgs(argv),
    ]),
  ];
  const { emitted, specCount } = runStage0Emit(REPOSITORY, specs);
  console.warn(
    `[STAGE-0 RECOVERY] Regenerated ${emitted.length} extractor/core bootstrap spec target(s) across ${specCount} spec(s) via Stage-0 after ESM import error; re-running full verified extraction...`
  );
  const retry = spawnSync(
    process.execPath,
    ["run", import.meta.filename, ...argv],
    {
      cwd: process.cwd(),
      env: { ...process.env, [STAGE0_RECOVERED_ENV]: "1" },
      stdio: "inherit",
    }
  );
  process.exitCode = retry.status ?? 1;
  return true;
};

interface LoadedStage1AndCore {
  readonly lion: Parameters<
    Stage1Modules["batch"]["verifyBootstrapFixedPoint"]
  >[0];
  readonly stage1: Stage1Modules;
}

const loadStage1AndCoreWithRecovery = (
  argv: readonly string[],
  checkOnly: boolean
): Effect.Effect<LoadedStage1AndCore | undefined, unknown> =>
  Effect.gen(function* () {
    const stage1 = yield* Effect.tryPromise({
      catch: (err) => err,
      try: () => loadStage1Modules(),
    });
    const lion = yield* stage1.lionMod.load(join(REPOSITORY, CORE));
    return { lion, stage1 };
  }).pipe(
    Effect.catch((err) => {
      if (
        isRecoverableBootstrapImportError(err) &&
        attemptStage0Recovery(argv, checkOnly)
      ) {
        return Effect.succeed(undefined);
      }
      return Effect.fail(err);
    })
  );

const readOptValue = (
  argv: readonly string[],
  flag: string
): string | undefined => {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] !== undefined ? argv[idx + 1] : undefined;
};

export interface PreExtractSpecIssue {
  readonly diagnostics: readonly string[];
  readonly specPath: string;
}

export interface PreExtractLintResult {
  readonly issues: readonly PreExtractSpecIssue[];
  readonly ok: boolean;
  readonly specCount: number;
}

const loadSpecPrecheckSync = (): {
  readonly precheckSpecJsonText: (
    rawText: string,
    specRelPath: string
  ) => readonly string[];
} =>
  lazyRequire("./src/spec-grammar-rules.ts") as {
    readonly precheckSpecJsonText: (
      rawText: string,
      specRelPath: string
    ) => readonly string[];
  };

/** Runs fast pre-extract JSON/DSL lint across `specFiles` without loading Lion core or running theorem proofs. */
export const runPreExtractLint = (
  repoRoot: string,
  specFiles: readonly string[]
): PreExtractLintResult => {
  const { precheckSpecJsonText } = loadSpecPrecheckSync();
  const issues: PreExtractSpecIssue[] = [];
  for (const absPath of specFiles) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    if (!existsSync(absPath)) {
      issues.push({
        diagnostics: [`${relPath}: spec file not found`],
        specPath: relPath,
      });
      continue;
    }
    const diagnostics = precheckSpecJsonText(
      readFileSync(absPath, "utf8"),
      relPath
    );
    if (diagnostics.length > 0) {
      issues.push({ diagnostics, specPath: relPath });
    }
  }
  return {
    issues,
    ok: issues.length === 0,
    specCount: specFiles.length,
  };
};

const resolvePrecheckSpecs = (
  repoRoot: string,
  argv: readonly string[],
  changedOnly: boolean
): readonly string[] => {
  const explicit = resolveSpecArgs(argv);
  if (explicit.length > 0) {
    return explicit;
  }
  if (!changedOnly) {
    return listSpecFilesRecursive(repoRoot);
  }
  try {
    return selectSpecs(argv, true) ?? listSpecFilesRecursive(repoRoot);
  } catch (err) {
    if (err instanceof SyntaxError) {
      return listSpecFilesRecursive(repoRoot);
    }
    throw err;
  }
};

const reportPreExtractLint = (
  res: PreExtractLintResult,
  verbosePass = false
): void => {
  for (const issue of res.issues) {
    console.error(`[PRECHECK FAILED] ${issue.specPath}`);
    for (const diag of issue.diagnostics) {
      console.error(`  ERROR ${diag}`);
    }
  }
  if (!res.ok) {
    console.error(
      `Lion pre-extract JSON/DSL lint FAILED (${res.issues.length} of ${res.specCount} spec(s) had issues; skipped full extraction).`
    );
  } else if (verbosePass) {
    console.log(
      `Lion pre-extract JSON/DSL lint PASSED (${res.specCount} spec(s) checked, 0 issues).`
    );
  }
};

const tryRunPreExtractLint = (
  repoRoot: string,
  argv: readonly string[],
  changedOnly: boolean
): PreExtractLintResult | undefined => {
  try {
    const targets = resolvePrecheckSpecs(repoRoot, argv, changedOnly);
    if (targets.length === 0) {
      return { issues: [], ok: true, specCount: 0 };
    }
    return runPreExtractLint(repoRoot, targets);
  } catch (err) {
    if (isRecoverableBootstrapImportError(err)) {
      return undefined;
    }
    throw err;
  }
};

const writeOutputOrStdout = (
  json: string,
  outPath: string | undefined,
  label: string
): void => {
  if (outPath === undefined) {
    process.stdout.write(json);
    return;
  }
  const absOut = resolve(REPOSITORY, outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, json, "utf8");
  console.log(`${label} ${outPath}`);
};

const handleLiftFlag = (argv: readonly string[], liftPath: string): void => {
  const { json, verification, warnings } = liftTypeScriptFileToSpecJson(
    REPOSITORY,
    liftPath,
    readOptValue(argv, "--module"),
    readOptValue(argv, "--target")
  );
  for (const w of warnings) {
    console.warn(`[LIFT WARN] ${w}`);
  }
  const force = argv.includes("--force");
  if (!verification.ok) {
    for (const err of verification.errors) {
      console.error(`[LIFT VERIFY ERROR] ${err}`);
    }
    if (!force) {
      console.error(
        `[LIFT] Refusing to emit invalid spec (${verification.errors.length} verification error(s)); pass --force to write raw output anyway.`
      );
      process.exitCode = 1;
      return;
    }
    console.warn(
      `[LIFT WARN] --force specified; writing unverified spec despite ${verification.errors.length} error(s).`
    );
  }
  writeOutputOrStdout(
    json,
    readOptValue(argv, "--out"),
    `[LIFT] ${verification.ok ? "Verified and wrote" : "Wrote (unverified)"} LionModuleSpec to`
  );
};

const handleScaffoldCliFlag = (argv: readonly string[]): boolean => {
  const flag = ["--scaffold-kernel", "--scaffold-module"].find((f) =>
    argv.includes(f)
  );
  if (flag === undefined) {
    return false;
  }
  const slug = argv[argv.indexOf(flag) + 1] ?? "";
  const out =
    flag === "--scaffold-kernel"
      ? scaffoldVerifiedKernel(REPOSITORY, slug)
      : scaffoldCompiledModule(REPOSITORY, slug);
  if (out.ok) {
    console.log(out.message);
  } else {
    console.error(out.message);
    process.exitCode = 1;
  }
  return true;
};

const handleEarlyCliFlags = (argv: readonly string[]): boolean => {
  if (argv.includes("--lint") || argv.includes("--precheck")) {
    const targets = resolvePrecheckSpecs(
      REPOSITORY,
      argv,
      argv.includes("--changed")
    );
    const res = runPreExtractLint(REPOSITORY, targets);
    reportPreExtractLint(res, true);
    if (!res.ok) {
      process.exitCode = 1;
    }
    return true;
  }
  if (argv.includes("--schema")) {
    writeOutputOrStdout(
      emitSpecJsonSchemaText(),
      readOptValue(argv, "--out"),
      "[SCHEMA] Wrote Draft 2020-12 spec JSON Schema to"
    );
    return true;
  }
  const liftPath = readOptValue(argv, "--lift");
  if (liftPath !== undefined) {
    handleLiftFlag(argv, liftPath);
    return true;
  }
  if (argv.includes("--stage0")) {
    const explicit = resolveSpecArgs(argv);
    const { emitted, specCount } = runStage0Emit(
      REPOSITORY,
      explicit.length > 0 ? explicit : undefined
    );
    syncSpecTargetManifest(REPOSITORY, false);
    console.log(
      `[STAGE-0] Emitted ${emitted.length} updated target(s) across ${specCount} spec(s) using Stage-0 seed only.`
    );
    return true;
  }
  const formsIdx = argv.indexOf("--forms");
  if (formsIdx >= 0) {
    const next = argv[formsIdx + 1];
    const prefix =
      next !== undefined && !next.startsWith("--") ? next : undefined;
    console.log(formatSpecFormsReference(prefix));
    return true;
  }
  return handleScaffoldCliFlag(argv);
};

const main = Effect.gen(function* () {
  assertWorktreeGitHealthy(REPOSITORY);
  const argv = process.argv.slice(2);
  if (handleEarlyCliFlags(argv)) {
    return;
  }

  const bootstrap = argv.includes("--bootstrap");
  const checkOnly = argv.includes("--check");
  const changedOnly = argv.includes("--changed");
  const noCache = argv.includes("--no-cache");
  const preSynced =
    checkOnly || bootstrap
      ? { emittedTargets: [], syncedSpecPaths: [] }
      : preSyncDriftedBootstrapSpecs(REPOSITORY, resolveSpecArgs(argv));
  if (preSynced.emittedTargets.length > 0) {
    console.log(
      `[STAGE-0 PRE-SYNC] Updated ${preSynced.emittedTargets.length} drifted extractor spec target(s) via Stage-0 before Stage-1 verification.`
    );
  }

  if (!bootstrap) {
    const precheck = tryRunPreExtractLint(REPOSITORY, argv, changedOnly);
    if (precheck !== undefined && !precheck.ok) {
      reportPreExtractLint(precheck);
      process.exitCode = 1;
      return;
    }
  }

  const loaded = yield* loadStage1AndCoreWithRecovery(argv, checkOnly);
  if (loaded === undefined) {
    return;
  }
  const { lion, stage1 } = loaded;

  if (bootstrap) {
    yield* runBootstrap(stage1, lion, checkOnly);
    return;
  }

  const rawSelectedSpecs = selectSpecs(
    argv,
    changedOnly,
    stage1.batch.listChangedSpecFiles
  );
  const selectedSpecs =
    rawSelectedSpecs === undefined
      ? undefined
      : [
          ...new Set([...rawSelectedSpecs, ...preSynced.syncedSpecPaths]),
        ].sort();
  if (selectedSpecs !== undefined && selectedSpecs.length === 0) {
    const manifestSync = syncSpecTargetManifest(REPOSITORY, checkOnly);
    if (!manifestSync.ok) {
      reportExtractionResults(stage1, [], manifestSync.drift, checkOnly, false);
      return;
    }
    console.log(
      "Lion verified extraction CHECK PASSED (0 changed specs to verify)"
    );
    return;
  }

  const { cacheStats, drift, ok, results } =
    yield* stage1.batch.runAllExtractions(
      lion,
      REPOSITORY,
      checkOnly,
      selectedSpecs,
      { noCache }
    );
  const combinedDrift = [...drift];
  if (selectedSpecs !== undefined && ok && changedOnly) {
    const manifestSync = syncSpecTargetManifest(REPOSITORY, checkOnly);
    combinedDrift.push(...manifestSync.drift);
  }
  reportExtractionResults(
    stage1,
    results,
    combinedDrift,
    checkOnly,
    ok && combinedDrift.length === 0,
    cacheStats
  );
});

if (import.meta.main) {
  await Effect.runPromise(main);
}
