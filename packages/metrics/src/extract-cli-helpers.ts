import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "./extract-ts-core.ts";
import type {
  MutatedSourceParseError,
  StaleMutationAnchor,
} from "./mutation.ts";
import { REPOSITORY } from "./sources.ts";

const PACKAGES_PREFIX_RE = /^packages\//;
const SRC_SEGMENT_RE = /\/src\//;
const TS_EXT_RE = /\.tsx?$/;

const lazyRequire = createRequire(import.meta.url);

export interface SpecDslHintsModule {
  readonly isValidKernelSpecSlug: (pkg: string, name: string) => boolean;
  readonly kernelSpecPathFor: (pkg: string, name: string) => string;
  readonly kernelTargetPathFor: (pkg: string, name: string) => string;
  readonly SPEC_DSL_CHEATSHEET: string;
  readonly specTheoremFailureHint: (errorText: string) => string;
}

export const loadSpecDslHintsSync = (
  isRecoverableBootstrapImportError: (err: unknown) => boolean,
  runStage0Emit: (repoRoot: string, specFiles?: readonly string[]) => unknown
): SpecDslHintsModule => {
  try {
    return lazyRequire("./spec-dsl-hints.ts") as SpecDslHintsModule;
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
    return lazyRequire("./spec-dsl-hints.ts") as SpecDslHintsModule;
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

export const scaffoldCompiledModuleWithHints = (
  repoRoot: string,
  rawSlug: string,
  hints: SpecDslHintsModule
): {
  readonly ok: boolean;
  readonly message: string;
  readonly specPath?: string;
} => {
  const { isValidKernelSpecSlug, SPEC_DSL_CHEATSHEET } = hints;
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

export const scaffoldVerifiedKernelWithHints = (
  repoRoot: string,
  rawSlug: string,
  hints: SpecDslHintsModule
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
  } = hints;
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

export const emitSpecJsonSchemaText = (): string => {
  const rulesMod = lazyRequire("./spec-grammar-rules.ts") as {
    readonly buildSpecJsonSchema: () => Readonly<Record<string, unknown>>;
  };
  return `${JSON.stringify(rulesMod.buildSpecJsonSchema(), null, 2)}\n`;
};

export interface LiftedSpecVerification {
  readonly emitted: string | undefined;
  readonly errors: readonly string[];
  readonly ok: boolean;
}

/**
 * Validates a lifted `LionModuleSpec` fail-closed against spec schema/AST rules,
 * Stage-0 TypeScript emission, and strict TypeScript parse/transpile checks.
 */
export const verifyLiftedSpec = (
  spec: LionModuleSpec,
  specPath: string,
  repoRoot: string = REPOSITORY
): LiftedSpecVerification => {
  const extractTsMod = lazyRequire("./extract-ts.ts") as {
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
  const liftMod = lazyRequire("./spec-lift.ts") as {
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
