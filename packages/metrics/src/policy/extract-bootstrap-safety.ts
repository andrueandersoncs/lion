// Generated from specs/metrics/policy-extract-bootstrap-safety.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring packages/metrics/extract.ts and its static runtime import closure never statically import spec-generated targets or Stage-1 extractor modules, guaranteeing Stage-0 bootstrap recovery always boots.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createSourceFile, isExportDeclaration, isImportDeclaration, isStringLiteral, ScriptKind, ScriptTarget } from "typescript";
import { buildSpecTargetManifest } from "../spec-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ExtractBootstrapHazard {
  readonly fromFile: string;
  readonly importedTarget: string;
  readonly kind: "core-package" | "spec-target" | "stage1-extractor";
}

export const EXTRACT_CLI_ENTRY: string = "packages/metrics/extract.ts";

const STAGE1_EXTRACTOR_MODULES: ReadonlySet<string> = new Set(["packages/metrics/src/extract-batch.ts", "packages/metrics/src/extract-ts.ts"]);

/** Extracts all static value-level import/export module specifiers from a TypeScript source file via ts.createSourceFile (ignoring import type / export type and dynamic import()). */
export const extractStaticRuntimeImports = (relPath: string, source: string): readonly string[] => {
  const sf = createSourceFile(relPath, source, ScriptTarget.Latest, false, ScriptKind.TS);
  const out = [] as string[];
  for (const stmt of sf.statements) {
    {
      if (isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier) && ((stmt.importClause ? stmt.importClause.isTypeOnly : false) !== true)) {
        out.push(stmt.moduleSpecifier.text);
      }
      if (isExportDeclaration(stmt) && (stmt.moduleSpecifier !== undefined) && isStringLiteral(stmt.moduleSpecifier) && !(stmt.isTypeOnly)) {
        out.push(stmt.moduleSpecifier.text);
      }
    }
  }
  return out;
};

const resolveRelativeTsPath = (repoRoot: string, fromRel: string, specifier: string): string | undefined => {
  if (!(specifier.startsWith("."))) {
    return undefined;
  }
  const stripped = specifier.endsWith(".js") ? specifier.slice(0, -3) : specifier;
  const base = resolve(dirname(join(repoRoot, fromRel)), stripped);
  const candidates = [base, `${base}.ts`, join(base, "index.ts")];
  for (const cand of candidates) {
    {
      if (existsSync(cand)) {
        return (relative(repoRoot, cand)).replaceAll("\\", "/");
      }
    }
  }
  const fallbackRel = (relative(repoRoot, base)).replaceAll("\\", "/");
  return fallbackRel.endsWith(".ts") ? fallbackRel : `${fallbackRel}.ts`;
};

/** Walks the static runtime import closure of packages/metrics/extract.ts and returns every disallowed static dependency on a spec-generated target or Stage-1 extractor module. */
export const auditExtractCliBootstrapClosure = (repoRoot: string, specTargets: ReadonlySet<string>): readonly ExtractBootstrapHazard[] => {
  const entryAbs = join(repoRoot, EXTRACT_CLI_ENTRY);
  if (!(existsSync(entryAbs))) {
    return [];
  }
  const visited = new Set([EXTRACT_CLI_ENTRY]);
  const queue = [EXTRACT_CLI_ENTRY] as string[];
  const seenHazards = new Set<string>();
  const hazards = [] as ExtractBootstrapHazard[];
  while (queue.length > 0) {
    {
      const cur = queue.shift();
      if (cur === undefined) {
        continue;
      }
      const abs = join(repoRoot, cur);
      if (!(existsSync(abs))) {
        continue;
      }
      const src = readFileSync(abs, "utf8");
      const specs = extractStaticRuntimeImports(cur, src);
      for (const specifier of specs) {
        {
          if ((specifier === "@lionlang/core") || specifier.startsWith("@lionlang/core/")) {
            {
              const key = `${cur}->${specifier}:core`;
              if (!(seenHazards.has(key))) {
                {
                  seenHazards.add(key);
                  hazards.push({ "fromFile": cur, "importedTarget": specifier, "kind": "core-package" });
                }
              }
              continue;
            }
          }
          const target = resolveRelativeTsPath(repoRoot, cur, specifier);
          if (target === undefined) {
            continue;
          }
          if (STAGE1_EXTRACTOR_MODULES.has(target)) {
            {
              const key = `${cur}->${target}:stage1`;
              if (!(seenHazards.has(key))) {
                {
                  seenHazards.add(key);
                  hazards.push({ "fromFile": cur, "importedTarget": target, "kind": "stage1-extractor" });
                }
              }
              continue;
            }
          }
          if (specTargets.has(target)) {
            {
              const key = `${cur}->${target}:spec`;
              if (!(seenHazards.has(key))) {
                {
                  seenHazards.add(key);
                  hazards.push({ "fromFile": cur, "importedTarget": target, "kind": "spec-target" });
                }
              }
              continue;
            }
          }
          if (!(visited.has(target))) {
            {
              visited.add(target);
              queue.push(target);
            }
          }
        }
      }
    }
  }
  return hazards.sort(((a, b) => a.fromFile.localeCompare(b.fromFile) || a.importedTarget.localeCompare(b.importedTarget)));
};

export const collectExtractBootstrapSafetyAtoms = (repoRoot: string): readonly unknown[] => {
  const manifest = buildSpecTargetManifest(repoRoot);
  const specTargets = new Set(manifest.targets);
  const hazards = auditExtractCliBootstrapClosure(repoRoot, specTargets);
  return hazards.map(((h) => ["extract_cli_bootstrap_dep", ["quote", h.fromFile], ["quote", h.importedTarget], ["quote", h.kind]]));
};

export const formatExtractBootstrapSafetyHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "extract-cli-bootstrap-hazard" ? `remove static runtime import from ${violation.subject} (${violation.detail}) and load Stage-1/spec-generated modules dynamically inside extract.ts so Stage-0 bootstrap recovery always boots` : undefined;

export const extractBootstrapSafetyExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectExtractBootstrapSafetyAtoms(repoRoot)), "formatHint": formatExtractBootstrapSafetyHint, "name": "extract-bootstrap-safety" };
