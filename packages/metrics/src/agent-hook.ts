/**
 * Deterministic pre-edit and post-edit guards for AI coding agents working in Lion:
 * - Pre-edit (`checkGeneratedFileEdit`): blocks direct edits to `docs-model/`-generated
 *   Markdown/HTML files, pointing directly to the canonical `docs-model/` source.
 * - Post-edit (`checkPostEditFeedback`): emits instant single-file cyclomatic complexity (> 14),
 *   shrink-only file-size budget (<= 600 LOC), and decision-anchor feedback without a full repo scan.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { findComplexFunctions } from "./code.ts";
import { loadDecisionLedger, PROJECT_DATABASE } from "./decision-schema.ts";

const GENERATED_DOCS_RE = /^<!-- Generated from Lion docs-model\//;

const GENERATED_DOC_EXACT = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "packages/core/README.md",
]);

const GENERATED_DOC_PREFIXES = ["docs/", "guidelines/"];

export interface PreEditDecision {
  readonly allowed: boolean;
  readonly reason?: string;
  readonly sourceHint?: string;
}

export interface PostEditNotice {
  readonly kind: "complexity" | "decision-reminder" | "file-size";
  readonly message: string;
}

const toRepoRel = (repoRoot: string, filePath: string): string => {
  const abs = isAbsolute(filePath)
    ? resolve(filePath)
    : resolve(repoRoot, filePath);
  return relative(resolve(repoRoot), abs).replaceAll("\\", "/");
};

/** Blocks direct edits to `docs-model/`-generated outputs, returning the canonical source hint. */
export const checkGeneratedFileEdit = (
  repoRoot: string,
  filePath: string
): PreEditDecision => {
  const rel = toRepoRel(repoRoot, filePath);
  if (rel.startsWith("..")) {
    return { allowed: true };
  }
  if (
    GENERATED_DOC_EXACT.has(rel) ||
    GENERATED_DOC_PREFIXES.some((prefix) => rel.startsWith(prefix))
  ) {
    return {
      allowed: false,
      reason: `Blocked edit to generated doc "${rel}". Edit docs-model/ and run \`bun run docs\`.`,
      sourceHint: "docs-model/",
    };
  }
  const abs = join(repoRoot, rel);
  if (!existsSync(abs)) {
    return { allowed: true };
  }
  const head = readFileSync(abs, "utf8").slice(0, 256);
  if (GENERATED_DOCS_RE.test(head)) {
    return {
      allowed: false,
      reason: `Blocked edit to generated doc "${rel}". Edit docs-model/ and run \`bun run docs\`.`,
      sourceHint: "docs-model/",
    };
  }
  return { allowed: true };
};

const readSizeLimitForFile = (repoRoot: string, rel: string): number => {
  const baselinePath = join(repoRoot, "policy", "file-size-baseline.json");
  if (!existsSync(baselinePath)) {
    return 600;
  }
  try {
    const parsed = JSON.parse(readFileSync(baselinePath, "utf8")) as {
      readonly ceiling?: number;
      readonly files?: Readonly<Record<string, number>>;
    };
    return parsed.files?.[rel] ?? parsed.ceiling ?? 600;
  } catch {
    return 600;
  }
};

/** Computes immediate single-file post-edit notices (complexity > 14, file size > budget, missing decision anchor). */
export const checkPostEditFeedback = (
  repoRoot: string,
  filePath: string
): readonly PostEditNotice[] => {
  const rel = toRepoRel(repoRoot, filePath);
  if (rel.startsWith("..")) {
    return [];
  }
  const abs = join(repoRoot, rel);
  if (!existsSync(abs)) {
    return [];
  }
  const notices: PostEditNotice[] = [];
  const text = readFileSync(abs, "utf8");

  if (
    rel.startsWith("packages/") &&
    rel.endsWith(".ts") &&
    !rel.includes("/tests/") &&
    !rel.endsWith(".test.ts")
  ) {
    if (rel.startsWith("packages/core/src/")) {
      const complex = findComplexFunctions(rel, text, 14);
      for (const fn of complex) {
        notices.push({
          kind: "complexity",
          message: `${rel}: ${fn.name}@L${fn.line} exceeds complexity ceiling (${fn.cyclomatic} > 14)`,
        });
      }
    }
    const lineCount = text.split(/\r?\n/).length;
    const limit = readSizeLimitForFile(repoRoot, rel);
    if (lineCount > limit) {
      notices.push({
        kind: "file-size",
        message: `${rel}: ${lineCount} lines exceeds file-size budget (${limit} lines)`,
      });
    }
    const isDecisionSurface =
      rel.startsWith("packages/core/src/") || rel.endsWith("/index.ts");
    if (isDecisionSurface) {
      const hasAnchor =
        existsSync(join(repoRoot, PROJECT_DATABASE)) &&
        loadDecisionLedger(repoRoot).some(
          (d) => d.status === "active" && d.anchors.some((a) => a.file === rel)
        );
      if (!hasAnchor) {
        notices.push({
          kind: "decision-reminder",
          message: `${rel}: public/core surface edited without an active anchor in factory/project.json; record non-trivial behavioral choices and run \`bun run decisions:audit\`.`,
        });
      }
    }
  }
  return notices;
};
