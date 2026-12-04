/**
 * Modular policy extension banning eager `boolean/and` and `boolean/or`
 * alongside file/collection guards and repo readers (`repo/read`, `repo/json`,
 * `repo/exports`) in `history/research/probes/*.json`.
 *
 * Mirrors Lion's `strict-boolean-guard` lint in `packages/core/src/analysis/lint.ts`
 * so guarded probes always use short-circuiting `"and"`/`"or"` and never crash
 * eagerly when a guarded file is absent.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const STRICT_BOOLEAN_OPS = new Set(["boolean/and", "boolean/or"]);
const STRICT_READ_OPS = new Set([
  "repo/read",
  "repo/read-closure",
  "repo/json",
  "repo/exports",
]);
const STRICT_GUARD_OPS = new Set([
  "repo/files",
  "array/length",
  "array/empty?",
  "array/includes?",
]);

export interface StrictBooleanGuardFinding {
  readonly at: string;
  readonly op: "boolean/and" | "boolean/or";
}

interface SubtreeFlags {
  hasGuard: boolean;
  hasRead: boolean;
}

const scanExpr = (
  expr: unknown,
  pointer: string,
  findings: StrictBooleanGuardFinding[]
): SubtreeFlags => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return { hasGuard: false, hasRead: false };
  }
  const head = expr[0];
  if (head === "quote") {
    return { hasGuard: false, hasRead: false };
  }
  let hasGuard = typeof head === "string" && STRICT_GUARD_OPS.has(head);
  let hasRead = typeof head === "string" && STRICT_READ_OPS.has(head);
  const startIdx = typeof head === "string" ? 1 : 0;
  for (let i = startIdx; i < expr.length; i += 1) {
    const child = scanExpr(expr[i], `${pointer}/${i}`, findings);
    if (child.hasGuard) {
      hasGuard = true;
    }
    if (child.hasRead) {
      hasRead = true;
    }
  }
  if (
    typeof head === "string" &&
    STRICT_BOOLEAN_OPS.has(head) &&
    hasGuard &&
    hasRead
  ) {
    findings.push({
      at: pointer === "" ? "/" : pointer,
      op: head as "boolean/and" | "boolean/or",
    });
  }
  return { hasGuard, hasRead };
};

/**
 * Finds every eager `boolean/and` or `boolean/or` call inside a Lion AST that
 * wraps both a file/collection guard (`repo/files`, `array/length`,
 * `array/empty?`, `array/includes?`) and a repo reader (`repo/read`,
 * `repo/json`, `repo/exports`), skipping quoted literals.
 */
export const findStrictBooleanGuards = (
  program: unknown
): readonly StrictBooleanGuardFinding[] => {
  const findings: StrictBooleanGuardFinding[] = [];
  scanExpr(program, "", findings);
  return findings.sort((a, b) => a.at.localeCompare(b.at));
};

const probeNameOf = (entry: Record<string, unknown>, index: number): string => {
  if (typeof entry.case === "string" && entry.case.length > 0) {
    return entry.case;
  }
  if (typeof entry.feature === "string" && entry.feature.length > 0) {
    return entry.feature;
  }
  return `#${index}`;
};

export interface ProbeStrictBooleanGuardRecord {
  readonly detail: string;
  readonly probeRef: string;
}

/** Scans `history/research/probes/*.json` for strict-boolean-guard violations. */
export const collectProbeStrictBooleanGuards = (
  repoRoot: string
): readonly ProbeStrictBooleanGuardRecord[] => {
  const probesDir = join(repoRoot, "history/research/probes");
  if (!existsSync(probesDir)) {
    return [];
  }
  const files = readdirSync(probesDir)
    .filter((file) => file.endsWith(".json"))
    .sort();
  const records: ProbeStrictBooleanGuardRecord[] = [];
  for (const file of files) {
    const rel = `history/research/probes/${file}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(probesDir, file), "utf8"));
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) {
      continue;
    }
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i];
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      const findings = findStrictBooleanGuards(rec.program);
      if (findings.length === 0) {
        continue;
      }
      const ref = `${rel}#${probeNameOf(rec, i)}`;
      for (const hit of findings) {
        records.push({
          detail: `${hit.at}: ${hit.op}`,
          probeRef: ref,
        });
      }
    }
  }
  return records;
};

export const probeStrictBooleanGuardExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectProbeStrictBooleanGuards(repoRoot).map((rec) => [
      "probe_strict_boolean_guard",
      ["quote", rec.probeRef],
      ["quote", rec.detail],
    ]),
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "probe-strict-boolean-guard"
      ? `replace eager boolean/and or boolean/or with short-circuiting "and"/"or" in ${violation.subject} (${violation.detail}) so file/collection guards protect repo/read, repo/json, and repo/exports`
      : undefined,
  name: "probe-strict-boolean-guard",
};
