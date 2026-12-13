/**
 * Automated AST-guided diff-scoped mutant generator for `bun run packages/metrics/mutate.ts --changed`.
 * Parses `git diff -U0` changed line ranges and generates minimal, unique, syntax-checked
 * mutations on touched non-test TypeScript lines so agents can verify their new tests actually fail
 * when the changed logic is broken.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  createSourceFile,
  forEachChild,
  isBinaryExpression,
  isLiteralTypeNode,
  type Node,
  ScriptTarget,
  type SourceFile,
  SyntaxKind,
} from "typescript";
import { gitExec } from "./git-env.ts";
import { DEFAULT_TESTS, type Mutation, mutated } from "./mutation.ts";

const DIFF_FILE_RE = /^\+\+\+ b\/(.+)$/;
const DIFF_HUNK_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const PKG_SRC_RE = /^packages\/([^/]+)\/src\/(.+)\.ts$/;
const GENERATED_HEADER_RE = /^\/\/ Generated from specs\//;

const BINARY_OPERATOR_FLIPS: Readonly<
  Partial<Record<SyntaxKind, readonly [string, string]>>
> = {
  [SyntaxKind.AmpersandAmpersandToken]: ["&&", "||"],
  [SyntaxKind.BarBarToken]: ["||", "&&"],
  [SyntaxKind.EqualsEqualsEqualsToken]: ["===", "!=="],
  [SyntaxKind.ExclamationEqualsEqualsToken]: ["!==", "==="],
  [SyntaxKind.GreaterThanEqualsToken]: [">=", ">"],
  [SyntaxKind.GreaterThanToken]: [">", ">="],
  [SyntaxKind.LessThanEqualsToken]: ["<=", "<"],
  [SyntaxKind.LessThanToken]: ["<", "<="],
};

/** Parses `git diff -U0` output into 1-based changed line numbers per file path. */
export const parseUnifiedDiffChangedLines = (
  diffText: string
): ReadonlyMap<string, ReadonlySet<number>> => {
  const result = new Map<string, Set<number>>();
  let currentFile: string | undefined;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      currentFile = undefined;
      continue;
    }
    const fileMatch = DIFF_FILE_RE.exec(line);
    if (fileMatch !== null) {
      currentFile = fileMatch[1]?.replace(/\t$/, "");
      continue;
    }
    const hunkMatch = DIFF_HUNK_RE.exec(line);
    if (hunkMatch !== null && currentFile !== undefined) {
      const start = Number(hunkMatch[1]);
      const count = hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]);
      if (count > 0) {
        let lines = result.get(currentFile);
        if (lines === undefined) {
          lines = new Set<number>();
          result.set(currentFile, lines);
        }
        for (let ln = start; ln < start + count; ln += 1) {
          lines.add(ln);
        }
      }
    }
  }
  return result;
};

const isEligibleMutableSource = (relPath: string, source: string): boolean => {
  if (!PKG_SRC_RE.test(relPath)) {
    return false;
  }
  if (relPath.endsWith(".test.ts") || relPath.includes("/tests/")) {
    return false;
  }
  return !GENERATED_HEADER_RE.test(source);
};

const inferPackageFromRelPath = (relPath: string): string | undefined => {
  const match = PKG_SRC_RE.exec(relPath);
  return match?.[1];
};

const discoverCandidateTests = (
  repoRoot: string,
  relFile: string,
  changedTestFiles: readonly string[]
): readonly string[] => {
  const pkg = inferPackageFromRelPath(relFile);
  if (pkg === undefined) {
    return DEFAULT_TESTS;
  }
  const pkgPrefix = `packages/${pkg}/`;
  const stem = basename(relFile, ".ts");
  const candidates = new Set<string>();
  for (const tf of changedTestFiles) {
    if (tf.startsWith(pkgPrefix)) {
      candidates.add(tf.slice(pkgPrefix.length));
    }
  }
  const siblingTestsDir = join(repoRoot, dirname(relFile), "tests");
  if (existsSync(siblingTestsDir)) {
    for (const entry of readdirSync(siblingTestsDir)) {
      if (entry.endsWith(".test.ts") && entry.includes(stem)) {
        candidates.add(
          join(dirname(relFile), "tests", entry)
            .replaceAll("\\", "/")
            .slice(pkgPrefix.length)
        );
      }
    }
  }
  if (candidates.size === 0 && pkg === "core") {
    return DEFAULT_TESTS;
  }
  return candidates.size > 0 ? [...candidates].sort() : ["src"];
};

const buildUniqueLineMutation = (input: {
  readonly description: string;
  readonly lineNumber: number;
  readonly lineStart: number;
  readonly lineText: string;
  readonly pkg: string | undefined;
  readonly relFile: string;
  readonly replacement: string;
  readonly source: string;
  readonly tests: readonly string[];
  readonly tokenEnd: number;
  readonly tokenStart: number;
}): Mutation | undefined => {
  const relStart = input.tokenStart - input.lineStart;
  const relEnd = input.tokenEnd - input.lineStart;
  if (relStart < 0 || relEnd > input.lineText.length || relStart >= relEnd) {
    return undefined;
  }
  const find = input.lineText.trim();
  if (find.length === 0) {
    return undefined;
  }
  const trimmedOffset = input.lineText.indexOf(find);
  const localStart = relStart - trimmedOffset;
  const localEnd = relEnd - trimmedOffset;
  if (localStart < 0 || localEnd > find.length) {
    return undefined;
  }
  const replace =
    find.slice(0, localStart) + input.replacement + find.slice(localEnd);
  if (replace === find) {
    return undefined;
  }
  const candidate: Mutation = {
    file: input.relFile,
    find,
    name: `[diff L${input.lineNumber}] ${input.relFile}: ${input.description}`,
    ...(input.pkg === undefined || input.pkg === "core"
      ? {}
      : { package: input.pkg }),
    replace,
    tests: input.tests,
  };
  return mutated(input.source, candidate) === undefined ? undefined : candidate;
};

const collectAstMutants = (
  sf: SourceFile,
  source: string,
  relFile: string,
  changedLines: ReadonlySet<number>,
  tests: readonly string[],
  maxPerFile: number
): readonly Mutation[] => {
  const lineStarts = sf.getLineStarts();
  const lines = source.split(/\r?\n/);
  const pkg = inferPackageFromRelPath(relFile);
  const out: Mutation[] = [];
  const seenFinds = new Set<string>();

  const pushIfUnique = (m: Mutation | undefined) => {
    if (m === undefined || out.length >= maxPerFile) {
      return;
    }
    const key = `${m.find}\u0000${m.replace}`;
    if (!seenFinds.has(key)) {
      seenFinds.add(key);
      out.push(m);
    }
  };

  const visit = (node: Node): void => {
    if (out.length >= maxPerFile) {
      return;
    }
    // Literal types erase completely. A Vitest run cannot distinguish a
    // change to a discriminant in a signature from the original JavaScript.
    if (isLiteralTypeNode(node)) {
      return;
    }
    if (isBinaryExpression(node)) {
      const flip = BINARY_OPERATOR_FLIPS[node.operatorToken.kind];
      if (flip !== undefined) {
        const tokStart = node.operatorToken.getStart(sf);
        const tokEnd = node.operatorToken.getEnd();
        const lineIdx = sf.getLineAndCharacterOfPosition(tokStart).line;
        const lineNumber = lineIdx + 1;
        if (changedLines.has(lineNumber)) {
          pushIfUnique(
            buildUniqueLineMutation({
              description: `flip ${flip[0]} to ${flip[1]}`,
              lineNumber,
              lineStart: lineStarts[lineIdx] ?? 0,
              lineText: lines[lineIdx] ?? "",
              pkg,
              relFile,
              replacement: flip[1],
              source,
              tests,
              tokenEnd: tokEnd,
              tokenStart: tokStart,
            })
          );
        }
      }
    } else if (
      node.kind === SyntaxKind.TrueKeyword ||
      node.kind === SyntaxKind.FalseKeyword
    ) {
      const tokStart = node.getStart(sf);
      const tokEnd = node.getEnd();
      const lineIdx = sf.getLineAndCharacterOfPosition(tokStart).line;
      const lineNumber = lineIdx + 1;
      if (changedLines.has(lineNumber)) {
        const isTrue = node.kind === SyntaxKind.TrueKeyword;
        pushIfUnique(
          buildUniqueLineMutation({
            description: `flip ${isTrue ? "true" : "false"} to ${isTrue ? "false" : "true"}`,
            lineNumber,
            lineStart: lineStarts[lineIdx] ?? 0,
            lineText: lines[lineIdx] ?? "",
            pkg,
            relFile,
            replacement: isTrue ? "false" : "true",
            source,
            tests,
            tokenEnd: tokEnd,
            tokenStart: tokStart,
          })
        );
      }
    }
    forEachChild(node, visit);
  };

  visit(sf);
  return out;
};

/** Generates AST-guided, uniquely anchored mutations for changed lines of a single TypeScript file. */
export const generateDiffMutationsForSource = (
  relFile: string,
  source: string,
  changedLines: ReadonlySet<number>,
  tests: readonly string[] = DEFAULT_TESTS,
  maxPerFile = 6
): readonly Mutation[] => {
  if (!isEligibleMutableSource(relFile, source) || changedLines.size === 0) {
    return [];
  }
  const sf = createSourceFile(relFile, source, ScriptTarget.Latest, true);
  return collectAstMutants(
    sf,
    source,
    relFile,
    changedLines,
    tests,
    maxPerFile
  );
};

/** Collects diff-scoped mutations across all non-test TypeScript lines changed since `baseRef`. */
export const collectChangedDiffMutations = (
  repoRoot: string,
  options?: {
    readonly baseRef?: string;
    readonly explicitTests?: readonly string[];
    readonly inFilter?: string;
    readonly limit?: number;
  }
): readonly Mutation[] => {
  const baseRef = options?.baseRef ?? "main";
  const limit = options?.limit ?? 25;
  const diffRes = gitExec(repoRoot, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--no-relative",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-renames",
    "-U0",
    baseRef,
    "--",
  ]);
  if (!diffRes.ok) {
    throw new Error(`Mutation inventory failed: ${diffRes.stderr}`);
  }
  const diffText = diffRes.stdout;
  for (const header of diffText.match(/^diff --git .*$/gm) ?? []) {
    if (!/^diff --git a\/(.+) b\/\1$/.test(header)) {
      throw new Error(`Unsupported mutation header: ${header}`);
    }
  }
  const changedByFile = parseUnifiedDiffChangedLines(diffText);
  const changedTestFiles = [...changedByFile.keys()].filter((p) =>
    p.endsWith(".test.ts")
  );
  const inFilters =
    options?.inFilter === undefined
      ? undefined
      : options.inFilter
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
  const allMutations: Mutation[] = [];
  for (const [relFile, lines] of [...changedByFile.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    if (allMutations.length >= limit) {
      break;
    }
    if (
      inFilters !== undefined &&
      !inFilters.some((frag) => relFile.includes(frag))
    ) {
      continue;
    }
    const abs = join(repoRoot, relFile);
    if (!existsSync(abs)) {
      continue;
    }
    const source = readFileSync(abs, "utf8");
    const tests =
      options?.explicitTests ??
      discoverCandidateTests(repoRoot, relFile, changedTestFiles);
    const fileMutants = generateDiffMutationsForSource(
      relFile,
      source,
      lines,
      tests,
      Math.min(6, limit - allMutations.length)
    );
    allMutations.push(...fileMutants);
  }
  return allMutations;
};
