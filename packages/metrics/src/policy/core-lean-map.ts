/**
 * Modular policy collector enforcing 1:1 specification coverage between
 * every non-test `packages/core/src/*.ts` module and verified zero-sorry
 * Lean 4.21.0 theorems in `.lion/proofs/kernel-v2/` (`policy/core-lean-map.json`).
 */

import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import { LOCAL_GATES } from "../local-gates.ts";
import type { PolicyExtensionSpec } from "./types.ts";

/** Recursively collects non-test `.ts`/`.tsx` relative POSIX paths in `packages/core/src/` (excluding only top-level `tests/`), following symlinks with cycle guard. */
export const walkCoreTsFiles = (repoRoot: string): readonly string[] => {
  const root = join(repoRoot, "packages", "core", "src");
  if (!existsSync(root)) {
    return [];
  }
  const out: string[] = [];
  const visitedDirs = new Set<string>([realpathSync(root)]);
  const visit = (absDir: string, relPrefix: string): void => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      const rel = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
      let st: ReturnType<typeof statSync> | undefined;
      try {
        st = statSync(absPath);
      } catch {
        st = undefined;
      }
      if (st?.isDirectory()) {
        if (rel !== "tests") {
          const real = realpathSync(absPath);
          if (!visitedDirs.has(real)) {
            visitedDirs.add(real);
            visit(absPath, rel);
          }
        }
      } else if (
        (st?.isFile() || (st === undefined && entry.isSymbolicLink())) &&
        /\.tsx?$/u.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !/\.test\.tsx?$/u.test(entry.name)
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

const isLeanIdentPrev = (ch: string | undefined): boolean =>
  ch !== undefined && /[A-Za-z0-9_?']/u.test(ch);

/** Strips Lean 4 nested `/- ... -/` block comments and `-- ...` line comments uniformly at top-level and inside interpolated `s!"{...}"` expressions, respecting strings, raw strings (`r#"..."#`), char literals (excluding identifier primes like `x'`), and guillemet identifiers (`«...»`). */
export const stripLeanComments = (src: string): string => {
  let out = "";
  let i = 0;
  const consumeQuotedString = (): void => {
    out += '"';
    i += 1;
    while (i < src.length) {
      const ch = src[i];
      i += 1;
      if (ch === "\\" && i < src.length) {
        i += 1;
        continue;
      }
      if (ch === "\n") {
        out += "\n";
      } else if (ch === '"') {
        out += '"';
        break;
      }
    }
  };
  const consumeRawString = (): boolean => {
    if (src[i] !== "r" || isLeanIdentPrev(src[i - 1])) {
      return false;
    }
    let h = i + 1;
    while (h < src.length && src[h] === "#") {
      h += 1;
    }
    if (h <= i + 1 || src[h] !== '"') {
      return false;
    }
    const endToken = `"${"#".repeat(h - (i + 1))}`;
    const endIdx = src.indexOf(endToken, h + 1);
    const stop = endIdx === -1 ? src.length : endIdx + endToken.length;
    out += '""';
    for (let k = i; k < stop; k += 1) {
      if (src[k] === "\n") {
        out += "\n";
      }
    }
    i = stop;
    return true;
  };
  const consumeCharLiteral = (): boolean => {
    if (src[i] !== "'" || isLeanIdentPrev(src[i - 1])) {
      return false;
    }
    const next = src[i + 1];
    if (next === "\\") {
      let j = i + 2;
      if (j < src.length && (src[j] === "x" || src[j] === "u")) {
        j += 1;
        while (j < src.length && /[0-9a-fA-F]/u.test(src[j] as string)) {
          j += 1;
        }
      } else if (j < src.length) {
        j += 1;
      }
      if (j < src.length && src[j] === "'") {
        out += src.slice(i, j + 1);
        i = j + 1;
        return true;
      }
      return false;
    }
    if (
      next !== "'" &&
      next !== "\n" &&
      i + 2 < src.length &&
      src[i + 2] === "'"
    ) {
      out += src.slice(i, i + 3);
      i += 3;
      return true;
    }
    return false;
  };
  const consumeBlockComment = (): void => {
    let depth = 1;
    i += 2;
    while (i < src.length && depth > 0) {
      const cur = src[i];
      const next = src[i + 1];
      if (cur === "/" && next === "-") {
        depth += 1;
        i += 2;
      } else if (cur === "-" && next === "/") {
        depth -= 1;
        i += 2;
      } else {
        if (cur === "\n") {
          out += "\n";
        }
        i += 1;
      }
    }
  };
  const consumeInterpolatedString = (): void => {
    out += '"';
    i += 1;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\" && i + 1 < src.length) {
        if (src[i + 1] === "\n") {
          out += "\n";
        }
        i += 2;
        continue;
      }
      if (ch === "{") {
        out += " {";
        i += 1;
        scanCode(true);
        continue;
      }
      i += 1;
      if (ch === "\n") {
        out += "\n";
      } else if (ch === '"') {
        out += '"';
        break;
      }
    }
  };
  const scanCode = (stopOnBrace: boolean): void => {
    let braceDepth = 0;
    while (i < src.length) {
      const cur = src[i];
      const next = src[i + 1];
      if (consumeRawString()) {
        continue;
      }
      if (cur === "«") {
        const endIdx = src.indexOf("»", i + 1);
        const stop = endIdx === -1 ? src.length : endIdx + 1;
        out += src.slice(i, stop);
        i = stop;
        continue;
      }
      if (cur === '"') {
        if (src[i - 1] === "!") {
          consumeInterpolatedString();
        } else {
          consumeQuotedString();
        }
        continue;
      }
      if (consumeCharLiteral()) {
        continue;
      }
      if (cur === "-" && next === "-") {
        while (i < src.length && src[i] !== "\n") {
          i += 1;
        }
        continue;
      }
      if (cur === "/" && next === "-") {
        consumeBlockComment();
        continue;
      }
      if (stopOnBrace) {
        if (cur === "{") {
          braceDepth += 1;
        } else if (cur === "}") {
          if (braceDepth === 0) {
            out += "}";
            i += 1;
            return;
          }
          braceDepth -= 1;
        }
      }
      out += cur;
      i += 1;
    }
  };
  scanCode(false);
  return out;
};

/** String-aware JS line and block comment stripper so commented-out `.lean` names are not credited. */
const stripJsComments = (src: string): string => {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const cur = src[i];
    const next = src[i + 1];
    if (cur === '"' || cur === "'" || cur === "`") {
      const quote = cur;
      out += cur;
      i += 1;
      while (i < src.length) {
        const ch = src[i];
        out += ch;
        i += 1;
        if (ch === "\\" && i < src.length) {
          out += src[i];
          i += 1;
        } else if (ch === quote) {
          break;
        }
      }
    } else if (cur === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        i += 1;
      }
    } else if (cur === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") {
          out += "\n";
        }
        i += 1;
      }
      i += 2;
    } else {
      out += cur;
      i += 1;
    }
  }
  return out;
};

/** Checks whether stripped Lean source contains any unproved or compiler-trusting escape hatch. */
export const findLeanProofEscape = (
  strippedSrc: string
): string | undefined => {
  if (/\bsorry(?:Ax)?\b/u.test(strippedSrc)) {
    return "contains `sorry`/`sorryAx`";
  }
  if (/\badmit\b/u.test(strippedSrc)) {
    return "contains `admit`";
  }
  if (/\baxiom\b/u.test(strippedSrc)) {
    return "declares custom `axiom`";
  }
  if (/\bnative_decide\b/u.test(strippedSrc)) {
    return "uses `native_decide`";
  }
  if (/\b(?:ofReduceBool|trustCompiler)\b/u.test(strippedSrc)) {
    return "references compiler-trust axiom (`ofReduceBool`/`trustCompiler`)";
  }
  if (/\bunsafe\b/u.test(strippedSrc)) {
    return "declares `unsafe` code";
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

  if (
    !Number.isFinite(leanMap.maxPlumbingFiles) ||
    leanMap.maxPlumbingFiles < 0
  ) {
    violations.push({
      detail: `maxPlumbingFiles (${String(leanMap.maxPlumbingFiles)}) must be a non-negative finite number`,
      kind: "core-lean-plumbing-exceeded",
      subject: "policy/core-lean-map.json",
    });
  } else if (plumbingCount > leanMap.maxPlumbingFiles) {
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
  const gatedHarnesses = new Set(
    LOCAL_GATES.filter(
      (cmd) =>
        cmd.length === 1 &&
        cmd[0].startsWith(".lion/proofs/kernel-v2/") &&
        cmd[0].endsWith(".mjs")
    ).map((cmd) => cmd[0].slice(".lion/proofs/kernel-v2/".length))
  );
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
      } else if (gatedHarnesses.has(entry.name)) {
        const harness = stripJsComments(
          readFileSync(join(leanDir, entry.name), "utf8")
        );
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
