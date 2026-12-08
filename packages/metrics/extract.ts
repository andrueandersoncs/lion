// Verified Lion -> TypeScript Extractor:
//
//   bun run extract                   verify all specs/*.lion.json in Lion and write generated .ts
//   bun run extract --check           verify all specs/*.lion.json and fail if any generated .ts drifted
//   bun run extract --changed         verify and extract only specs affected by working-tree changes
//   bun run extract --changed --check check only specs affected by working-tree changes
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
import type { ExtractionResult } from "./src/extract-ts.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "./src/extract-ts-core.ts";
import { assertWorktreeGitHealthy, writeFileAtomic } from "./src/git-env.ts";
import type {
  MutatedSourceParseError,
  Mutation,
  StaleMutationAnchor,
} from "./src/mutation.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import {
  hydrateBarrelSpec,
  listSpecFilesRecursive,
  loadSpecEntries,
  syncSpecTargetManifest,
} from "./src/spec-manifest.ts";

const STAGE0_RECOVERED_ENV = "LION_EXTRACT_STAGE0_RECOVERED";
const VERIFIED_THEOREM_COMMENT_RE =
  /^ \* - \[(?:prove|invariant|calc)\] .*\n/gm;
const PACKAGES_PREFIX_RE = /^packages\//;
const SRC_SEGMENT_RE = /\/src\//;
const TS_EXT_RE = /\.tsx?$/;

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

interface SpecDslHintsModule {
  readonly isValidKernelSpecSlug: (pkg: string, name: string) => boolean;
  readonly kernelSpecPathFor: (pkg: string, name: string) => string;
  readonly kernelTargetPathFor: (pkg: string, name: string) => string;
  readonly SPEC_DSL_CHEATSHEET: string;
  readonly specTheoremFailureHint: (errorText: string) => string;
}

const loadSpecDslHintsSync = (): SpecDslHintsModule => {
  try {
    return lazyRequire("./src/spec-dsl-hints.ts") as SpecDslHintsModule;
  } catch (err) {
    if (!isRecoverableBootstrapImportError(err)) {
      throw err;
    }
    const hintsSpec = join(
      REPOSITORY,
      "specs/metrics/spec-dsl-hints.lion.json"
    );
    if (existsSync(hintsSpec)) {
      runStage0Emit(REPOSITORY, [hintsSpec]);
    }
    return lazyRequire("./src/spec-dsl-hints.ts") as SpecDslHintsModule;
  }
};

export const formatSpecFormsReference = (prefix?: string): string => {
  const filter = prefix?.trim() ?? "";
  const matches = (name: string): boolean =>
    filter.length === 0 || name.startsWith(filter);
  const stmts = [...STATEMENT_ONLY_FORMS].sort().filter(matches);
  const byNs = new Map<string, string[]>();
  for (const op of SUPPORTED_SPEC_OPERATORS) {
    if (!matches(op)) {
      continue;
    }
    const slash = op.indexOf("/");
    const ns = slash > 0 ? op.slice(0, slash) : "core";
    const list = byNs.get(ns) ?? [];
    list.push(op);
    byNs.set(ns, list);
  }
  const lines: string[] = [
    `Lion Spec Canonical Forms${filter.length > 0 ? ` (prefix: "${filter}")` : ""}:`,
    "",
    `Statement-only forms (${stmts.length}):`,
    `  ${stmts.length > 0 ? stmts.join(", ") : "(none matching prefix)"}`,
    "",
    "Special expression / data forms:",
    "  begin, cond, else, lambda, quote, regex, template, global, new, ., ?., .call, ?.call, index, as, typeof, instanceof, in-op, spread, ..., ??, ?, and, or, not, kv, prop, ts/call, ts/call-t, ts/fn, ts/gen, ts/async-lambda, ts/await, ts/opt-call, ts/opt-index, ts/opt-mcall, ts/satisfies, undefined, null",
    "",
    `Operators by namespace (${SUPPORTED_SPEC_OPERATORS.length} total):`,
  ];
  for (const [ns, ops] of [...byNs.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    lines.push(`  ${ns}/* (${ops.length}): ${ops.join(", ")}`);
  }
  if (byNs.size === 0) {
    lines.push("  (no operators matching prefix)");
  }
  lines.push(
    "",
    "Common authoring rules:",
    '  - Mutable local: ["let", name, init] (not define-mut); immutable local: ["define", name, init]',
    "  - Statement begin works uniformly inside if/try/while/for/for-of/for-range/switch/block (no IIFE)",
    '  - JS globals: ["ts/call", ["global", "String"], x] or [".call", ["global", "Object"], "keys", obj]',
    '  - Static JSON arrays/objects in constants: wrap in ["quote", ...] or build with ["array/make", ...]',
    '  - Array spread: ["array/make", ["spread", xs]] (not array/spread)'
  );
  return lines.join("\n");
};

export const scaffoldCompiledModule = (
  repoRoot: string,
  rawSlug: string
): {
  readonly ok: boolean;
  readonly message: string;
  readonly specPath?: string;
} => {
  const { isValidKernelSpecSlug, SPEC_DSL_CHEATSHEET } = loadSpecDslHintsSync();
  const slashIdx = rawSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx !== rawSlug.lastIndexOf("/")) {
    return {
      message: `Expected <pkg>/<name> for --scaffold-module (got "${rawSlug}").`,
      ok: false,
    };
  }
  const pkg = rawSlug.slice(0, slashIdx).trim();
  const name = rawSlug.slice(slashIdx + 1).trim();
  if (!isValidKernelSpecSlug(pkg, `${name}-kernel`)) {
    return {
      message: `Invalid --scaffold-module slug "${rawSlug}".`,
      ok: false,
    };
  }
  const specPath = `specs/${pkg}/${name}.lion.json`;
  const targetPath = `packages/${pkg}/src/${name}.ts`;
  const absSpec = join(repoRoot, specPath);
  if (existsSync(absSpec)) {
    return {
      message: `Spec already exists at ${specPath} (refusing to overwrite).`,
      ok: false,
      specPath,
    };
  }
  const starter = {
    constants: [],
    description: `Pure functional-core module for @lionlang/${pkg} (${name}).`,
    functions: [
      {
        body: ["begin", ["return", "value"]],
        doc: "Replace with pure functional-core helpers.",
        export: true,
        name: "identityValue",
        params: [["value", "string"]],
        returns: "string",
        runtimeOnly: true,
      },
    ],
    module: `${pkg}-${name}`,
    target: targetPath,
    theorems: [],
    tier: "compiled-module",
  };
  mkdirSync(dirname(absSpec), { recursive: true });
  writeFileSync(absSpec, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
  return {
    message: `Created ${specPath} -> ${targetPath}\nNext: bun run extract --spec ${specPath}\n\n${SPEC_DSL_CHEATSHEET}`,
    ok: true,
    specPath,
  };
};

export const scaffoldVerifiedKernel = (
  repoRoot: string,
  rawSlug: string
): {
  readonly ok: boolean;
  readonly message: string;
  readonly specPath?: string;
} => {
  const {
    isValidKernelSpecSlug,
    kernelSpecPathFor,
    kernelTargetPathFor,
    SPEC_DSL_CHEATSHEET,
  } = loadSpecDslHintsSync();
  const slashIdx = rawSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx !== rawSlug.lastIndexOf("/")) {
    return {
      message: `Expected <pkg>/<name> for --scaffold-kernel (got "${rawSlug}").`,
      ok: false,
    };
  }
  const pkg = rawSlug.slice(0, slashIdx).trim();
  const name = rawSlug.slice(slashIdx + 1).trim();
  if (!isValidKernelSpecSlug(pkg, name)) {
    return {
      message: `Invalid --scaffold-kernel slug "${rawSlug}".`,
      ok: false,
    };
  }
  const specPath = kernelSpecPathFor(pkg, name);
  const targetPath = kernelTargetPathFor(pkg, name);
  const absSpec = join(repoRoot, specPath);
  if (existsSync(absSpec)) {
    return {
      message: `Spec already exists at ${specPath} (refusing to overwrite).`,
      ok: false,
      specPath,
    };
  }
  const starter = {
    description: `Verified functional-core kernel for @lionlang/${pkg} (${name}).`,
    functions: [
      {
        body: ["number/greaterThanOrEqualTo", "value", "minValue"],
        doc: "Example predicate: returns true iff value >= minValue.",
        name: "meetsMinimum",
        params: [
          ["value", "number"],
          ["minValue", "number"],
        ],
        returns: "boolean",
      },
    ],
    module: `${pkg}-${name}`,
    target: targetPath,
    theorems: [
      {
        goal: [
          "not",
          [
            "exists",
            ["?v", "?m"],
            [
              "and",
              ["schema/fits?", "?v", "value/integer?"],
              ["schema/fits?", "?m", "value/integer?"],
              ["number/lessThan", "?v", "?m"],
              ["=", ["meetsMinimum", "?v", "?m"], true],
            ],
          ],
        ],
        name: "meetsMinimum rejects any value strictly below minValue",
      },
    ],
    tier: "verified-kernel",
  };
  mkdirSync(dirname(absSpec), { recursive: true });
  writeFileSync(absSpec, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
  return {
    message: `Created ${specPath} -> ${targetPath}\nNext: bun run extract --spec ${specPath}\n${SPEC_DSL_CHEATSHEET}`,
    ok: true,
    specPath,
  };
};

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

export interface ExtractedMutationWarnings {
  readonly parseErrors: readonly MutatedSourceParseError[];
  readonly staleAnchors: readonly StaleMutationAnchor[];
  readonly warnings: readonly string[];
}

export const formatExtractedMutationWarnings = (
  staleAnchors: readonly StaleMutationAnchor[],
  parseErrors: readonly MutatedSourceParseError[]
): string[] => {
  const lines: string[] = [];
  if (staleAnchors.length > 0) {
    const byFile = new Map<string, number>();
    for (const anchor of staleAnchors) {
      byFile.set(anchor.file, (byFile.get(anchor.file) ?? 0) + 1);
    }
    lines.push(
      `[WARN] ${staleAnchors.length} stale mutation anchor(s) across ${byFile.size} extracted file(s) in packages/metrics/src/mutations.ts:`
    );
    for (const [file, count] of [...byFile.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      lines.push(`  ${file}: ${count} stale`);
    }
  }
  if (parseErrors.length > 0) {
    const byFile = new Map<string, MutatedSourceParseError[]>();
    for (const err of parseErrors) {
      const list = byFile.get(err.file) ?? [];
      list.push(err);
      byFile.set(err.file, list);
    }
    lines.push(
      `[WARN] ${parseErrors.length} mutated source parse error(s) across ${byFile.size} extracted file(s) in packages/metrics/src/mutations.ts:`
    );
    for (const [file, errors] of [...byFile.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      lines.push(`  ${file}: ${errors.length} parse error(s)`);
      for (const err of [...errors].sort((a, b) =>
        a.name.localeCompare(b.name)
      )) {
        const firstDiag = err.diagnostics[0] ?? "TypeScript parse diagnostic";
        const extra =
          err.diagnostics.length > 1
            ? ` (+${err.diagnostics.length - 1} more)`
            : "";
        lines.push(`    - ${err.name}: ${firstDiag}${extra}`);
      }
    }
  }
  return lines;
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
  ok: boolean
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
    console.log(
      `Lion verified extraction ${checkOnly ? "CHECK PASSED" : "SUCCEEDED"} (${results.length} specs, ${totalTheorems} kernel-checked theorems)`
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

export const emitSpecJsonSchemaText = (): string => {
  const rulesMod = lazyRequire("./src/spec-grammar-rules.ts") as {
    readonly buildSpecJsonSchema: () => Readonly<Record<string, unknown>>;
  };
  return `${JSON.stringify(rulesMod.buildSpecJsonSchema(), null, 2)}\n`;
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

export interface LiftedSpecVerification {
  readonly emitted: string | undefined;
  readonly errors: readonly string[];
  readonly ok: boolean;
}

/**
 * Validates a lifted `LionModuleSpec` fail-closed against spec schema/AST rules,
 * Stage-0 TypeScript emission, and strict TypeScript parse/transpile checks.
 * Uses `lazyRequire` so `extract.ts` preserves zero static imports of spec targets.
 */
export const verifyLiftedSpec = (
  spec: LionModuleSpec,
  specPath: string,
  repoRoot: string = REPOSITORY
): LiftedSpecVerification => {
  const extractTsMod = lazyRequire("./src/extract-ts.ts") as {
    readonly validateEmittedTypeScript: (
      code: string,
      target: string
    ) => readonly string[];
    readonly validateSpecExpressions: (
      spec: LionModuleSpec,
      repoRoot?: string
    ) => readonly string[];
  };
  const specErrors = extractTsMod.validateSpecExpressions(spec, repoRoot);
  if (specErrors.length > 0) {
    return { emitted: undefined, errors: specErrors, ok: false };
  }
  let emitted: string;
  try {
    emitted = emitStage0Raw(spec, specPath, []);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      emitted: undefined,
      errors: [`${specPath}: Stage-0 emit failed: ${message}`],
      ok: false,
    };
  }
  const syntaxErrors = extractTsMod.validateEmittedTypeScript(
    emitted,
    spec.target
  );
  if (syntaxErrors.length > 0) {
    return { emitted, errors: syntaxErrors, ok: false };
  }
  return { emitted, errors: [], ok: true };
};

export const liftTypeScriptFileToSpecJson = (
  repoRoot: string,
  inputPath: string,
  moduleName?: string,
  targetPath?: string
): {
  readonly json: string;
  readonly spec: LionModuleSpec;
  readonly verification: LiftedSpecVerification;
  readonly warnings: readonly string[];
} => {
  const absIn = existsSync(inputPath)
    ? resolve(inputPath)
    : resolve(repoRoot, inputPath);
  const relIn = relative(repoRoot, absIn).replaceAll("\\", "/");
  const baseSlug = relIn
    .replace(PACKAGES_PREFIX_RE, "")
    .replace(SRC_SEGMENT_RE, "-")
    .replace(TS_EXT_RE, "")
    .replaceAll("/", "-");
  const liftMod = lazyRequire("./src/spec-lift.ts") as {
    readonly liftTypeScriptToSpec: (
      sourceText: string,
      options: {
        readonly description?: string | undefined;
        readonly moduleName: string;
        readonly targetPath: string;
      }
    ) => {
      readonly spec: LionModuleSpec;
      readonly warnings: readonly string[];
    };
  };
  const sourceText = readFileSync(absIn, "utf8");
  const result = liftMod.liftTypeScriptToSpec(sourceText, {
    moduleName: moduleName ?? baseSlug,
    targetPath: targetPath ?? relIn,
  });
  const verification = verifyLiftedSpec(
    result.spec,
    `specs/${moduleName ?? baseSlug}.lion.json`,
    repoRoot
  );
  return {
    json: `${JSON.stringify(result.spec, null, 2)}\n`,
    spec: result.spec,
    verification,
    warnings: result.warnings,
  };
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

  const { drift, ok, results } = yield* stage1.batch.runAllExtractions(
    lion,
    REPOSITORY,
    checkOnly,
    selectedSpecs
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
    ok && combinedDrift.length === 0
  );
});

if (import.meta.main) {
  await Effect.runPromise(main);
}
