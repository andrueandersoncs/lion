/**
 * Modular policy extension enforcing anti-vacuity proof invariants:
 * - Zero disconnected standalone `*.lion.json` proof sidecars under `packages/` outside `packages/examples/` (must be verified-kernel specs under `specs/` or live `proof/trace` conformance).
 * - Zero silently-ignored proof option keys (`"bound"` in BMC objects, `"sorts"` in SMT objects) in JSON specs, examples, and docs-model files.
 * - Zero syntactic reflexive tautologies (`X = X`) in `specs/**\/*.lion.json` theorems.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hasSyntacticReflexiveTautology } from "../extract-ts-barrel.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import type { PolicyExtensionSpec } from "./types.ts";

const SKIP_DIRS = new Set([
  ".git",
  ".turbo",
  "dist",
  "node_modules",
  "coverage",
]);

const walkJsonFiles = (
  dir: string,
  match: (name: string) => boolean,
  out: string[]
): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        walkJsonFiles(join(dir, entry.name), match, out);
      }
    } else if (entry.isFile() && match(entry.name)) {
      out.push(join(dir, entry.name));
    }
  }
};

/** Inspects a JSON AST for silently-ignored `"bound"` (BMC) or `"sorts"` (SMT) proof option keys. */
export const findDeprecatedProofOptionKeys = (
  node: unknown,
  found: Set<string> = new Set()
): readonly string[] => {
  if (Array.isArray(node)) {
    for (const item of node) {
      findDeprecatedProofOptionKeys(item, found);
    }
  } else if (typeof node === "object" && node !== null) {
    const rec = node as Record<string, unknown>;
    if (
      "bound" in rec &&
      "property" in rec &&
      ("init" in rec || "next" in rec)
    ) {
      found.add("bound");
    }
    if ("sorts" in rec && "formula" in rec) {
      found.add("sorts");
    }
    for (const val of Object.values(rec)) {
      findDeprecatedProofOptionKeys(val, found);
    }
  }
  return [...found].sort();
};

const containsProofCall = (text: string): boolean =>
  text.includes('"proof/prove"') || text.includes('"proof/liveness"');

const containsTraceConformance = (text: string): boolean =>
  text.includes('"trace"') && text.includes('"proof/prove"');

/** Collects anti-vacuity proof facts across `packages/`, `specs/`, and `docs-model/`. */
export const collectNonVacuousProofAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];

  // 1. Standalone *.lion.json proof sidecars under packages/ (excluding packages/examples/)
  const pkgLionFiles: string[] = [];
  walkJsonFiles(
    join(repoRoot, "packages"),
    (name) => name.endsWith(".lion.json"),
    pkgLionFiles
  );
  for (const abs of pkgLionFiles.sort()) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    if (rel.startsWith("packages/examples/")) {
      continue;
    }
    const text = readFileSync(abs, "utf8");
    if (containsProofCall(text)) {
      atoms.push([
        "standalone_proof_file",
        ["quote", rel],
        containsTraceConformance(text),
      ]);
    }
  }

  // 2. Deprecated/ignored proof option keys ("bound" / "sorts") in specs, examples, docs-model, and package lion files
  const jsonTargets = [...listSpecFilesRecursive(repoRoot), ...pkgLionFiles];
  walkJsonFiles(
    join(repoRoot, "packages", "examples"),
    (name) => name.endsWith(".json"),
    jsonTargets
  );
  walkJsonFiles(
    join(repoRoot, "docs-model"),
    (name) => name.endsWith(".json"),
    jsonTargets
  );
  for (const abs of [...new Set(jsonTargets)].sort()) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(abs, "utf8"));
    } catch {
      continue;
    }
    for (const badKey of findDeprecatedProofOptionKeys(parsed)) {
      atoms.push([
        "deprecated_proof_option",
        ["quote", rel],
        ["quote", badKey],
      ]);
    }
  }

  // 3. Pre-evaluation syntactic reflexive tautologies in specs/**/*.lion.json
  for (const abs of listSpecFilesRecursive(repoRoot)) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    let parsed: {
      readonly theorems?: readonly {
        readonly goal?: unknown;
        readonly name?: string;
        readonly spec?: unknown;
      }[];
    };
    try {
      parsed = JSON.parse(readFileSync(abs, "utf8")) as typeof parsed;
    } catch {
      continue;
    }
    for (const thm of parsed.theorems ?? []) {
      const expr = thm.goal ?? thm.spec;
      if (hasSyntacticReflexiveTautology(expr)) {
        atoms.push([
          "spec_theorem_tautology",
          ["quote", rel],
          ["quote", thm.name ?? "unnamed"],
        ]);
      }
    }
  }

  return atoms;
};

export const nonVacuousProofsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectNonVacuousProofAtoms(repoRoot),
  name: "non-vacuous-proofs",
};
