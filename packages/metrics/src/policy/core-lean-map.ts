/**
 * Modular policy collector enforcing 1:1 specification coverage between
 * every non-test `packages/core/src/*.ts` module and verified zero-sorry
 * Lean 4.21.0 theorems in `.lion/proofs/kernel-v2/` (`policy/core-lean-map.json`).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

/** Recursively collects non-test `.ts` relative POSIX paths in `packages/core/src/` (excluding `tests/`). */
export const walkCoreTsFiles = (repoRoot: string): readonly string[] => {
  const root = join(repoRoot, "packages", "core", "src");
  if (!existsSync(root)) {
    return [];
  }
  const out: string[] = [];
  const visit = (absDir: string, relPrefix: string): void => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const rel = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (entry.name !== "tests") {
          visit(join(absDir, entry.name), rel);
        }
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".d.ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        out.push(rel);
      }
    }
  };
  visit(root, "");
  return out.sort();
};

export type CoreLeanModuleEntry =
  | {
      readonly kind: "lean";
      readonly leanFiles: readonly string[];
      readonly theorems: readonly string[];
    }
  | {
      readonly kind: "plumbing";
      readonly reason: string;
    };

export interface CoreLeanMap {
  readonly description?: string;
  readonly maxPlumbingFiles: number;
  readonly modules: Readonly<Record<string, CoreLeanModuleEntry>>;
}

export interface CoreLeanViolation {
  readonly detail: string;
  readonly kind:
    | "core-lean-missing-proof"
    | "core-lean-plumbing-exceeded"
    | "core-lean-stale-entry"
    | "core-lean-unmapped";
  readonly subject: string;
}

const escapeRe = (s: string): string =>
  s.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Strips Lean 4 nested `/- ... -/` block comments and `-- ...` line comments without entering comments inside string/char literals. */
export const stripLeanComments = (src: string): string => {
  let out = "";
  let i = 0;
  let depth = 0;
  while (i < src.length) {
    const cur = src[i];
    const next = src[i + 1];
    if (depth === 0 && cur === '"') {
      out += cur;
      i += 1;
      while (i < src.length) {
        const ch = src[i];
        out += ch;
        i += 1;
        if (ch === "\\" && i < src.length) {
          out += src[i];
          i += 1;
          continue;
        }
        if (ch === '"') {
          break;
        }
      }
      continue;
    }
    if (depth === 0 && cur === "'") {
      if (next === "\\" && i + 3 < src.length && src[i + 3] === "'") {
        out += src.slice(i, i + 4);
        i += 4;
        continue;
      }
      if (next !== "'" && i + 2 < src.length && src[i + 2] === "'") {
        out += src.slice(i, i + 3);
        i += 3;
        continue;
      }
    }
    if (depth === 0 && cur === "-" && next === "-") {
      while (i < src.length && src[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (cur === "/" && next === "-") {
      depth += 1;
      i += 2;
      continue;
    }
    if (depth > 0 && cur === "-" && next === "/") {
      depth -= 1;
      i += 2;
      continue;
    }
    if (depth === 0) {
      out += cur;
    } else if (cur === "\n") {
      out += "\n";
    }
    i += 1;
  }
  return out;
};

/** Checks whether stripped Lean source contains an unproved escape hatch (`sorry`, `sorryAx`, `admit`, `axiom`, or `@[extern|implemented_by]`). */
export const findLeanProofEscape = (
  strippedSrc: string
): string | undefined => {
  if (/\bsorry(?:Ax)?\b/u.test(strippedSrc)) {
    return "contains `sorry`/`sorryAx`";
  }
  if (/\badmit\b/u.test(strippedSrc)) {
    return "contains `admit`";
  }
  if (
    /^\s*(?:(?:private|protected|local|scoped|noncomputable|unsafe)\s+)*axiom\s+/mu.test(
      strippedSrc
    )
  ) {
    return "declares custom `axiom`";
  }
  if (/@\[[^\]]*\b(?:extern|implemented_by)\b/u.test(strippedSrc)) {
    return "declares `@[extern]`/`@[implemented_by]` escape";
  }
  return undefined;
};

/** Loads `policy/core-lean-map.json` if present. */
export const loadCoreLeanMap = (repoRoot: string): CoreLeanMap | undefined => {
  const abs = join(repoRoot, "policy", "core-lean-map.json");
  if (!existsSync(abs)) {
    return undefined;
  }
  return JSON.parse(readFileSync(abs, "utf8")) as CoreLeanMap;
};

/** Pure audit verifying every core module has a valid, zero-sorry Lean theorem mapping or bounded plumbing justification. */
export const auditCoreLeanMap = (input: {
  readonly coreFiles: readonly string[];
  readonly leanFileText: ReadonlyMap<string, string>;
  readonly leanMap: CoreLeanMap;
  readonly replayedLeanFiles?: ReadonlySet<string>;
}): readonly CoreLeanViolation[] => {
  const violations: CoreLeanViolation[] = [];
  const { coreFiles, leanFileText, leanMap, replayedLeanFiles } = input;
  const actualSet = new Set(coreFiles);
  const strippedCache = new Map<string, string>();
  const getStripped = (file: string): string | undefined => {
    const hit = strippedCache.get(file);
    if (hit !== undefined) {
      return hit;
    }
    const raw = leanFileText.get(file);
    if (raw === undefined) {
      return undefined;
    }
    const stripped = stripLeanComments(raw);
    strippedCache.set(file, stripped);
    return stripped;
  };

  let plumbingCount = 0;
  for (const file of [...actualSet].sort()) {
    const entry = leanMap.modules[file];
    if (entry === undefined) {
      violations.push({
        detail: "missing entry in policy/core-lean-map.json",
        kind: "core-lean-unmapped",
        subject: `packages/core/src/${file}`,
      });
      continue;
    }
    if (entry.kind === "plumbing") {
      plumbingCount += 1;
      if (typeof entry.reason !== "string" || entry.reason.trim().length < 8) {
        violations.push({
          detail: "plumbing entry requires a concrete reason",
          kind: "core-lean-plumbing-exceeded",
          subject: `packages/core/src/${file}`,
        });
      }
      continue;
    }
    if (entry.leanFiles.length === 0 || entry.theorems.length === 0) {
      violations.push({
        detail: "lean mapping must cite at least one leanFile and theorem",
        kind: "core-lean-missing-proof",
        subject: `packages/core/src/${file}`,
      });
      continue;
    }
    const strippedFiles: string[] = [];
    for (const lf of entry.leanFiles) {
      const stripped = getStripped(lf);
      if (stripped === undefined) {
        violations.push({
          detail: `missing Lean proof file ".lion/proofs/kernel-v2/${lf}"`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
        continue;
      }
      const escapeIssue = findLeanProofEscape(stripped);
      if (escapeIssue !== undefined) {
        violations.push({
          detail: `Lean file "${lf}" ${escapeIssue}`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
      }
      if (replayedLeanFiles !== undefined && !replayedLeanFiles.has(lf)) {
        violations.push({
          detail: `Lean file "${lf}" is not compiled by any .lion/proofs/kernel-v2/*.mjs replay harness`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
      }
      strippedFiles.push(stripped);
    }
    for (const thm of entry.theorems) {
      const re = new RegExp(
        `^\\s*(?:private\\s+)?(?:theorem|lemma)\\s+${escapeRe(thm)}\\b`,
        "mu"
      );
      if (!strippedFiles.some((text) => re.test(text))) {
        violations.push({
          detail: `theorem "${thm}" not proved in [${entry.leanFiles.join(", ")}]`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
      }
    }
  }

  if (plumbingCount > leanMap.maxPlumbingFiles) {
    violations.push({
      detail: `${plumbingCount} > ${leanMap.maxPlumbingFiles} plumbing modules`,
      kind: "core-lean-plumbing-exceeded",
      subject: "policy/core-lean-map.json",
    });
  }

  for (const mapped of Object.keys(leanMap.modules).sort()) {
    if (!actualSet.has(mapped)) {
      violations.push({
        detail:
          "listed in policy/core-lean-map.json but missing from packages/core/src/",
        kind: "core-lean-stale-entry",
        subject: `packages/core/src/${mapped}`,
      });
    }
  }

  return violations;
};

/** Collects `core_lean_violation` Lion fact atoms for the live repository. */
export const collectCoreLeanMapAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const leanMap = loadCoreLeanMap(repoRoot);
  if (!leanMap) {
    return [
      [
        "core_lean_violation",
        ["quote", "core-lean-unmapped"],
        ["quote", "policy/core-lean-map.json"],
        ["quote", "missing policy/core-lean-map.json manifest"],
      ],
    ];
  }
  const coreFiles = walkCoreTsFiles(repoRoot);
  const leanDir = join(repoRoot, ".lion", "proofs", "kernel-v2");
  const leanFileText = new Map<string, string>();
  const replayedLeanFiles = new Set<string>();
  if (existsSync(leanDir)) {
    for (const entry of readdirSync(leanDir, { withFileTypes: true })) {
      if (!entry.isFile()) {
        continue;
      }
      if (entry.name.endsWith(".lean")) {
        leanFileText.set(
          entry.name,
          readFileSync(join(leanDir, entry.name), "utf8")
        );
      } else if (entry.name.endsWith(".mjs")) {
        const harness = readFileSync(join(leanDir, entry.name), "utf8");
        for (const match of harness.matchAll(/([A-Za-z0-9_.-]+\.lean)\b/gu)) {
          if (match[1] !== undefined) {
            replayedLeanFiles.add(match[1]);
          }
        }
      }
    }
  }
  return auditCoreLeanMap({
    coreFiles,
    leanFileText,
    leanMap,
    replayedLeanFiles,
  }).map((v) => [
    "core_lean_violation",
    ["quote", v.kind],
    ["quote", v.subject],
    ["quote", v.detail],
  ]);
};

export const coreLeanMapPolicyExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectCoreLeanMapAtoms(repoRoot),
  name: "core-lean-map",
};
