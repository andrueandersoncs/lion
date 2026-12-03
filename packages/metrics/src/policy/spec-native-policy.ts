/**
 * Spec-native Lion Datalog policy collector (zero TypeScript AST parsing!).
 *
 * Projects structured facts directly from `specs/**\/*.lion.json` so duplicate
 * tooling exports, duplicate spec targets, dangling declarative `registerIn`
 * barrel entries, and forbidden core I/O imports are verified natively in Lion
 * Datalog without reparsing generated TypeScript via `ts.createSourceFile`.
 */
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const PKG_PREFIX_RE = /^packages\/([^/]+)\//;

const pkgOfTarget = (target: string): string =>
  PKG_PREFIX_RE.exec(target)?.[1] ?? "other";

const q = (value: string): readonly ["quote", string] => ["quote", value];

/** Projects spec-native Lion Datalog facts directly from a parsed `LionModuleSpec`. */
export const atomsForLionSpec = (
  relPath: string,
  spec: LionModuleSpec
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const pkg = pkgOfTarget(spec.target);
  atoms.push(["spec_target_owner", q(relPath), q(pkg), q(spec.target)]);

  for (const fn of spec.functions) {
    if (fn.export !== false) {
      atoms.push([
        "spec_export",
        q(relPath),
        q(pkg),
        q(fn.name),
        q("function"),
      ]);
    }
  }
  for (const c of spec.constants ?? []) {
    if (c.export !== false) {
      atoms.push(["spec_export", q(relPath), q(pkg), q(c.name), q("constant")]);
    }
  }
  for (const reg of spec.barrel?.registries ?? []) {
    atoms.push([
      "spec_barrel_registry",
      q(relPath),
      q(spec.module),
      q(reg.name),
    ]);
  }
  for (const reg of spec.registerIn ?? []) {
    if ((reg.registry ?? "").length > 0) {
      atoms.push([
        "spec_register_in",
        q(relPath),
        q(reg.barrel),
        q(reg.registry as string),
      ]);
    }
  }
  for (const imp of spec.imports ?? []) {
    if ((imp.names?.length ?? 0) > 0) {
      atoms.push(["spec_import_edge", q(relPath), q(pkg), q(imp.from)]);
    }
  }
  return atoms;
};

/** Collects spec-native policy facts across every `specs/**\/*.lion.json` file. */
export const collectSpecNativePolicyAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  for (const absPath of listSpecFilesRecursive(repoRoot)) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    atoms.push(...atomsForLionSpec(relPath, spec));
  }
  return atoms;
};

export const specNativePolicyExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectSpecNativePolicyAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "spec-duplicate-tooling-export") {
      return `consolidate duplicate exported function "${violation.subject}" (${violation.detail}) into one shared spec imported via fromSpec`;
    }
    if (violation.kind === "spec-duplicate-target") {
      return `resolve duplicate spec target "${violation.subject}" (${violation.detail})`;
    }
    if (violation.kind === "spec-dangling-register-in") {
      return `fix registerIn entry in "${violation.subject}" (${violation.detail}) to reference an existing barrel spec and registry`;
    }
    if (violation.kind === "spec-core-forbidden-io") {
      return `remove forbidden host I/O import "${violation.detail}" from @lionlang/core spec "${violation.subject}"`;
    }
    return undefined;
  },
  name: "spec-native-policy",
};
