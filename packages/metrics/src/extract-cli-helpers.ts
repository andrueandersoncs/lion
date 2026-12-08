import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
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
