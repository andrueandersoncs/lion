import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type {
  MutatedSourceParseError,
  StaleMutationAnchor,
} from "./mutation.ts";
import { REPOSITORY } from "./sources.ts";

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
