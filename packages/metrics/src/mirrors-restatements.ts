/**
 * IDF-surprisal repeated hand-list, named constant (structured-scalar), exact regex/equality-chain rule, and duplicate JSON parser restatement detector with Laplace smoothing, own-occurrence subtraction, TypeScript library prior, and derived/platform literal filtering.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  createSourceFile,
  type Expression,
  forEachChild,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isRegularExpressionLiteral,
  isStringLiteral,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  ScriptTarget,
  SyntaxKind,
} from "typescript";
import {
  isHandListCandidate,
  laplaceDenominator,
  laplaceEffectiveCount,
  MIRRORS_DIGITS_BITS,
  MIRRORS_MARK_BITS,
  MIRRORS_MIN_HAND_LIST_ITEMS,
  MIRRORS_RARITY_MIN_BITS,
  MIRRORS_SMOOTHING,
  type VerifiedAdviceClass,
} from "./mirrors-kernel.ts";

export interface SurprisalCorpusStats {
  readonly priorCounts: ReadonlyMap<string, number>;
  readonly priorTotal: number;
  readonly projectCounts: ReadonlyMap<string, number>;
  readonly projectTotal: number;
  readonly uniqueTokens: number;
}

export interface RestatementSite {
  readonly file: string;
  readonly name: string;
}

export interface HandListRestatement {
  readonly adviceClass: VerifiedAdviceClass;
  readonly bits: number;
  readonly canonicalHome: string;
  readonly crossPackage: boolean;
  readonly diverged: boolean;
  readonly family: string;
  readonly files: readonly string[];
  readonly members: readonly string[];
  readonly sites: readonly RestatementSite[];
}

export interface MirrorsRestatementReport {
  readonly allRestatements: readonly HandListRestatement[];
  readonly exactRules: readonly HandListRestatement[];
  readonly excludedDerivedFiles: number;
  readonly excludedTestFiles: number;
  readonly handLists: readonly HandListRestatement[];
  readonly jsonParsers: readonly HandListRestatement[];
  readonly scannedFiles: number;
  readonly structuredScalars: readonly HandListRestatement[];
  readonly totalTokens: number;
}

const TOKEN_RE = /\$?[A-Za-z_][\w$]*|\d+|\S/g;

const WORD_RE = /^\$?[A-Za-z_]/;

const DIGITS_START_RE = /^\d/;

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures?)\/|\.(?:test|spec|stories|e2e|e2e-spec)\.[^/.]+$|(?:-fixture\.[^/.]+)$/i;

const DERIVED_GEN_PATH_RE =
  /(?:^|\/)generated\.[^/.]+$|\.gen\.[^/.]+$|(?:^|\/)migrations\/\d+[^/]*\.[^/.]+$/i;

const EXAMPLE_DIR_RE = /(?:^|\/)(?:examples|example-[^/]+|playground|demo)\//i;

const URL_OR_SCHEME_RE = /^(?:https?|wss?|file|mailto|data|node|npm|bun):/i;

const MIME_TYPE_RE =
  /^(?:application|text|image|audio|video|font|multipart)\/[a-z0-9.+-]+(?:;.*)?$/i;

const LSP_METHOD_RE =
  /^(?:textDocument|workspace|window|notebookDocument|\$)\/[A-Za-z]+/;

const HTML_ENTITY_RE = /^&(?:#\d+|#x[0-9a-f]+|[a-z]+);$/i;

const TAILWIND_UTILITY_RE =
  /^(?:(?:sm|md|lg|xl|2xl|hover|focus|dark|disabled|group-hover):)?(?:flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|items-|justify-|gap-|space-|p[xytrbl]?-|m[xytrbl]?-|w-|h-|min-|max-|text-|font-|bg-|border|rounded|shadow|ring|opacity-|z-|overflow-|cursor-|transition|duration-)/;

const THIRD_PARTY_PLATFORM_STRINGS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "Accept",
  "Authorization",
  "Cache-Control",
  "Content-Length",
  "Content-Type",
  "Cookie",
  "Host",
  "Origin",
  "Referer",
  "Set-Cookie",
  "User-Agent",
  "WWW-Authenticate",
  "X-Forwarded-For",
  "Sec-Fetch-Site",
  "OK",
  "Bad Request",
  "Unauthorized",
  "Forbidden",
  "Not Found",
  "Method Not Allowed",
  "Internal Server Error",
  "utf8",
  "utf-8",
  "hex",
  "base64",
  "sha256",
  "status",
  "rev-parse",
  "diff",
  "log",
  "commit",
  "checkout",
  "branch",
  "merge",
  "rebase",
  "fetch",
  "push",
  "pull",
  "add",
  "worktree",
  "--porcelain",
  "--first-parent",
  "--no-color",
  "--abbrev-ref",
  "HEAD",
  "main",
  "master",
  "origin",
  "string",
  "number",
  "boolean",
  "object",
  "undefined",
  "function",
  "symbol",
  "bigint",
  "node_modules",
  "dist",
  ".git",
  ".turbo",
]);

const TS_LIBRARY_PRIOR_WORDS: readonly string[] = [
  "id",
  "type",
  "name",
  "value",
  "key",
  "keys",
  "values",
  "entries",
  "item",
  "items",
  "data",
  "result",
  "error",
  "message",
  "path",
  "file",
  "files",
  "line",
  "lines",
  "text",
  "code",
  "kind",
  "mode",
  "state",
  "status",
  "index",
  "count",
  "length",
  "size",
  "start",
  "end",
  "from",
  "to",
  "input",
  "output",
  "options",
  "config",
  "context",
  "source",
  "target",
  "node",
  "nodes",
  "string",
  "number",
  "boolean",
  "object",
  "unknown",
  "void",
  "null",
  "undefined",
  "true",
  "false",
  "readonly",
  "const",
  "let",
  "return",
  "export",
  "import",
  "default",
  "Array",
  "Map",
  "Set",
  "Record",
  "Promise",
  "Error",
  "Object",
  "String",
  "Number",
  "Boolean",
  "JSON",
  "Math",
  "Date",
  "RegExp",
  "Buffer",
  "Effect",
  "Schema",
  "ReadonlyArray",
  "ReadonlyMap",
  "ReadonlySet",
  "get",
  "set",
  "has",
  "add",
  "delete",
  "push",
  "map",
  "filter",
  "reduce",
  "sort",
  "join",
  "split",
  "trim",
  "slice",
  "includes",
  "startsWith",
  "endsWith",
  "replace",
  "match",
  "test",
  "parse",
  "stringify",
  "readFileSync",
  "writeFileSync",
  "existsSync",
  "readdirSync",
];

const SKIP_WALK_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ".turbo",
  ".cache",
  "coverage",
]);

/** Tokenizes a written value into whole identifiers/words, digit runs, and individual non-whitespace marks. */
export const tokensOf = (value: string): string[] => {
  const m = value.match(TOKEN_RE);
  return m === null ? [] : m;
};

/** Extracts every identifier/word token from source text for IDF corpus background counting. */
export const wordsOf = (text: string): string[] => {
  return tokensOf(text).filter((t) => WORD_RE.test(t));
};

/** Constructs the TypeScript/JS library background word prior so common platform words carry low surprisal. */
export const buildTsLibraryPrior = (): ReadonlyMap<string, number> => {
  const prior = new Map<string, number>();
  for (const w of TS_LIBRARY_PRIOR_WORDS) {
    prior.set(w, 25);
  }
  return prior;
};

/** Aggregates project token counts with the TypeScript library prior for Laplace-smoothed IDF surprisal. */
export const buildSurprisalStats = (
  projectTexts: readonly string[],
  priorCounts: ReadonlyMap<string, number> = buildTsLibraryPrior()
): SurprisalCorpusStats => {
  const projectCounts = new Map<string, number>();
  let projectTotal = 0;
  for (const text of projectTexts) {
    for (const w of wordsOf(text)) {
      projectCounts.set(w, (projectCounts.get(w) ?? 0) + 1);
      projectTotal += 1;
    }
  }
  let priorTotal = 0;
  const vocab = new Set<string>();
  for (const k of projectCounts.keys()) {
    vocab.add(k);
  }
  for (const entry of priorCounts.entries()) {
    vocab.add(entry[0]);
    priorTotal += entry[1];
  }
  return {
    priorCounts,
    priorTotal,
    projectCounts,
    projectTotal,
    uniqueTokens: vocab.size,
  };
};

/** Computes one token's surprisal in bits under project + library prior with Laplace smoothing (0.5) and own-occurrence subtraction. */
export const tokenSurprisalBits = (
  token: string,
  stats: SurprisalCorpusStats,
  own = 0
): number => {
  if (!WORD_RE.test(token)) {
    return DIGITS_START_RE.test(token)
      ? MIRRORS_DIGITS_BITS
      : MIRRORS_MARK_BITS;
  }
  const projCount = stats.projectCounts.get(token) ?? 0;
  const priorCount = stats.priorCounts.get(token) ?? 0;
  const eff = laplaceEffectiveCount(projCount, own, priorCount);
  const denom = laplaceDenominator(
    stats.projectTotal,
    stats.priorTotal,
    stats.uniqueTokens
  );
  const num = eff + MIRRORS_SMOOTHING;
  return 0 - Math.log2(num / denom);
};

/** Computes the total IDF surprisal in bits of a single written value by summing its tokens with own-occurrence subtraction. */
export const surprisalOfValue = (
  value: string,
  stats: SurprisalCorpusStats,
  own = 0
): number => {
  let bits = 0;
  for (const t of tokensOf(value)) {
    bits += tokenSurprisalBits(t, stats, own);
  }
  return bits;
};

/** Computes the summed IDF surprisal bits shared across a repeated string hand-list. */
export const handListSurprisalBits = (
  values: readonly string[],
  stats: SurprisalCorpusStats,
  own = 0
): number => {
  let bits = 0;
  for (const v of values) {
    bits += surprisalOfValue(v, stats, own);
  }
  return bits;
};

/** Weighs a regular expression literal by its literal word surprisal plus 1.25 bits per non-word syntax character. */
export const regexSurprisalBits = (
  pattern: string,
  stats: SurprisalCorpusStats,
  own = 0
): number => {
  let bits = 0;
  let wordChars = 0;
  for (const w of wordsOf(pattern)) {
    if (w.length >= 2) {
      bits += tokenSurprisalBits(w, stats, own);
      wordChars += w.length;
    }
  }
  const otherChars = Math.max(0, pattern.length - wordChars);
  return bits + otherChars * 1.25;
};

/** Returns true iff a string literal belongs to a third-party protocol, platform vocabulary, Tailwind utility class, or package specifier that must never trigger restatement advice. */
export const isThirdPartyOrPlatformString = (raw: string): boolean => {
  const v = raw.trim();
  if (v.length < 2) {
    return true;
  }
  if (THIRD_PARTY_PLATFORM_STRINGS.has(v)) {
    return true;
  }
  if (URL_OR_SCHEME_RE.test(v)) {
    return true;
  }
  if (MIME_TYPE_RE.test(v)) {
    return true;
  }
  if (LSP_METHOD_RE.test(v)) {
    return true;
  }
  if (HTML_ENTITY_RE.test(v)) {
    return true;
  }
  if (v.startsWith("aria-")) {
    return true;
  }
  if (v.startsWith("@types/")) {
    return true;
  }
  {
    const parts = v.split(/\s+/);
    if (parts.length >= 2 && parts.every((p) => TAILWIND_UTILITY_RE.test(p))) {
      return true;
    }
  }
  return false;
};

/** Returns true iff a string contains 4 or more spaces (prose/help text excluded unless held in named constants across 2+ files). */
export const isProseString = (value: string): boolean => {
  const spaces = value.split(" ");
  return spaces.length - 1 >= 4;
};

/** Classifies whether a file path is excluded as test/fixture or derived (third-party generated, numbered migration, standalone example app). */
export const classifyMirrorsPathExclusion = (
  repoRoot: string,
  relPath: string,
  content = ""
): "ok" | "test" | "derived" => {
  const norm = relPath.replaceAll("\\", "/");
  if (TEST_PATH_RE.test(norm)) {
    return "test";
  }
  if (DERIVED_GEN_PATH_RE.test(norm)) {
    return "derived";
  }
  if (EXAMPLE_DIR_RE.test(norm)) {
    const dir = dirname(join(repoRoot, norm));
    if (existsSync(join(dir, "package.json"))) {
      return "derived";
    }
  }
  if (content.length > 0) {
    const head = content.slice(0, 240);
    const isLionSpecExtracted = head.includes("Generated from specs/");
    if (
      !isLionSpecExtracted &&
      (head.includes("@generated") ||
        head.toLowerCase().includes("auto-generated") ||
        head.toLowerCase().includes("do not edit"))
    ) {
      return "derived";
    }
  }
  return "ok";
};

const extractStaticStringValue = (node: Expression): string | undefined => {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
};

const collectEqualityChainStrings = (
  node: Expression,
  out: string[]
): string | undefined => {
  if (!isBinaryExpression(node)) {
    return undefined;
  }
  const op = node.operatorToken.kind;
  if (op === SyntaxKind.BarBarToken) {
    const leftId = collectEqualityChainStrings(node.left, out);
    const rightId = collectEqualityChainStrings(node.right, out);
    if (leftId !== undefined && leftId === rightId) {
      return leftId;
    }
    return undefined;
  }
  if (op === SyntaxKind.EqualsEqualsEqualsToken) {
    const lv = extractStaticStringValue(node.left);
    const rv = extractStaticStringValue(node.right);
    if (isIdentifier(node.left) && rv !== undefined) {
      out.push(rv);
      return node.left.text;
    }
    if (isIdentifier(node.right) && lv !== undefined) {
      out.push(lv);
      return node.right.text;
    }
  }
  return undefined;
};

const hasJsonParseCall = (root: Node): boolean => {
  let found = false;
  const visit = (n: Node) => {
    if (!found) {
      if (
        isCallExpression(n) &&
        isPropertyAccessExpression(n.expression) &&
        isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "JSON" &&
        n.expression.name.text === "parse"
      ) {
        found = true;
      } else {
        forEachChild(n, visit);
      }
    }
  };
  visit(root);
  return found;
};

const packageNameOf = (relPath: string): string => {
  const parts = relPath.split("/");
  if (parts[0] === "packages" && parts.length > 1) {
    return parts[1] ?? "root";
  }
  return parts[0] ?? "root";
};

const walkTsSourceFiles = (repoRoot: string): string[] => {
  const pkgsDir = join(repoRoot, "packages");
  const scanRoot = existsSync(pkgsDir) ? pkgsDir : repoRoot;
  const out = [] as string[];
  const walk = (dir: string) => {
    if (!existsSync(dir)) {
      return;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_WALK_DIRS.has(entry.name)) {
          walk(join(dir, entry.name));
        }
      } else if (
        (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
        !entry.name.endsWith(".d.ts")
      ) {
        out.push(
          relative(repoRoot, join(dir, entry.name)).replaceAll("\\", "/")
        );
      }
    }
  };
  walk(scanRoot);
  out.sort();
  return out;
};

/** Scans production TypeScript files off-loop and detects all four verified restatement classes (hand-list, exact-rule, structured-scalar, json-parser) using 18-bit Laplace-smoothed IDF surprisal with own-occurrence subtraction. */
export const analyzeMirrorsRestatements = (
  repoRoot: string,
  relPaths: readonly string[] | undefined = undefined
): MirrorsRestatementReport => {
  const candidates =
    relPaths === undefined ? walkTsSourceFiles(repoRoot) : relPaths;
  let excludedTestFiles = 0;
  let excludedDerivedFiles = 0;
  const activeFiles = [] as {
    readonly content: string;
    readonly path: string;
  }[];
  for (const rp of candidates) {
    const abs = join(repoRoot, rp);
    if (!existsSync(abs)) {
      continue;
    }
    const content = readFileSync(abs, "utf8");
    const cls = classifyMirrorsPathExclusion(repoRoot, rp, content);
    if (cls === "test") {
      excludedTestFiles += 1;
      continue;
    }
    if (cls === "derived") {
      excludedDerivedFiles += 1;
      continue;
    }
    activeFiles.push({ content, path: rp });
  }
  const stats = buildSurprisalStats(activeFiles.map((f) => f.content));
  const handListGroups = new Map<
    string,
    { readonly members: readonly string[]; readonly sites: RestatementSite[] }
  >();
  const exactRuleGroups = new Map<
    string,
    {
      readonly members: readonly string[];
      readonly pattern: string;
      readonly sites: RestatementSite[];
    }
  >();
  const scalarGroups = new Map<
    string,
    { readonly value: string; readonly sites: RestatementSite[] }
  >();
  const parserGroups = new Map<
    string,
    { readonly members: readonly string[]; readonly sites: RestatementSite[] }
  >();
  for (const entry of activeFiles) {
    const sf = createSourceFile(
      entry.path,
      entry.content,
      ScriptTarget.Latest,
      true
    );
    const visit = (node: Node) => {
      if (!isTypeNode(node)) {
        if (isArrayLiteralExpression(node)) {
          const vals = [] as string[];
          let allStrings = true;
          for (const el of node.elements) {
            const sv = extractStaticStringValue(el);
            if (sv === undefined) {
              allStrings = false;
              break;
            }
            vals.push(sv);
          }
          if (allStrings && vals.length >= MIRRORS_MIN_HAND_LIST_ITEMS) {
            const rareVals = [
              ...new Set(
                vals.filter(
                  (v) => !(isThirdPartyOrPlatformString(v) || isProseString(v))
                )
              ),
            ].sort();
            if (rareVals.length >= MIRRORS_MIN_HAND_LIST_ITEMS) {
              const key = rareVals.join("\u0000");
              const ownerName =
                isVariableDeclaration(node.parent) &&
                isIdentifier(node.parent.name)
                  ? node.parent.name.text
                  : "(literal-list)";
              const grp = handListGroups.get(key) ?? {
                members: rareVals,
                sites: [] as RestatementSite[],
              };
              grp.sites.push({ file: entry.path, name: ownerName });
              handListGroups.set(key, grp);
            }
          }
        }
        if (
          isVariableDeclaration(node) &&
          isIdentifier(node.name) &&
          node.initializer !== undefined
        ) {
          const vname = node.name.text;
          const init = node.initializer as Expression;
          if (isRegularExpressionLiteral(init)) {
            const reText = init.getText(sf);
            const key = `re:${reText}`;
            const grp = exactRuleGroups.get(key) ?? {
              members: [reText],
              pattern: reText,
              sites: [] as RestatementSite[],
            };
            grp.sites.push({ file: entry.path, name: vname });
            exactRuleGroups.set(key, grp);
          }
          {
            const sv = extractStaticStringValue(init);
            if (sv !== undefined && !isThirdPartyOrPlatformString(sv)) {
              const grp = scalarGroups.get(sv) ?? {
                sites: [] as RestatementSite[],
                value: sv,
              };
              grp.sites.push({ file: entry.path, name: vname });
              scalarGroups.set(sv, grp);
            }
          }
        }
        if (isBinaryExpression(node)) {
          const isRootBarBar =
            node.operatorToken.kind === SyntaxKind.BarBarToken &&
            !(
              isBinaryExpression(node.parent) &&
              node.parent.operatorToken.kind === SyntaxKind.BarBarToken
            );
          if (isRootBarBar) {
            const chainVals = [] as string[];
            const varId = collectEqualityChainStrings(node, chainVals);
            if (varId !== undefined && chainVals.length >= 2) {
              const rareVals = [
                ...new Set(
                  chainVals.filter((v) => !isThirdPartyOrPlatformString(v))
                ),
              ].sort();
              if (rareVals.length >= 2) {
                const key = `eq:${rareVals.join("|")}`;
                const grp = exactRuleGroups.get(key) ?? {
                  members: rareVals,
                  pattern: "",
                  sites: [] as RestatementSite[],
                };
                grp.sites.push({ file: entry.path, name: varId });
                exactRuleGroups.set(key, grp);
              }
            }
          }
        }
        if (
          (isFunctionDeclaration(node) ||
            isArrowFunction(node) ||
            isFunctionExpression(node)) &&
          node.body !== undefined &&
          hasJsonParseCall(node.body as Node)
        ) {
          let fnName = "(anonymous)";
          if (isFunctionDeclaration(node) && node.name !== undefined) {
            fnName = node.name.text;
          } else if (
            isVariableDeclaration(node.parent) &&
            isIdentifier(node.parent.name)
          ) {
            fnName = node.parent.name.text;
          }
          if (fnName !== "(anonymous)") {
            const bodyText = (node.body as Node).getText(sf);
            const normBody = bodyText.replace(/\s+/g, " ");
            const key = `json:${normBody}`;
            const grp = parserGroups.get(key) ?? {
              members: [fnName],
              sites: [] as RestatementSite[],
            };
            grp.sites.push({ file: entry.path, name: fnName });
            parserGroups.set(key, grp);
          }
        }
        forEachChild(node, visit);
      }
    };
    visit(sf);
  }
  const handLists = [] as HandListRestatement[];
  for (const entry of handListGroups.entries()) {
    const grp = entry[1];
    const files = [...new Set(grp.sites.map((s) => s.file))].sort();
    if (files.length < 2) {
      continue;
    }
    const bits = handListSurprisalBits(grp.members, stats, grp.sites.length);
    if (!isHandListCandidate(grp.members.length, bits)) {
      continue;
    }
    const pkgs = new Set(files.map((f) => packageNameOf(f)));
    const canonicalHome = files[0] ?? "";
    const family = `hand-list:${(grp.members.slice(0, 3)).join(",")}`;
    handLists.push({
      adviceClass: "hand-list",
      bits: Math.round(bits * 100) / 100,
      canonicalHome,
      crossPackage: pkgs.size > 1,
      diverged: false,
      family,
      files,
      members: grp.members,
      sites: grp.sites,
    });
  }
  const exactRules = [] as HandListRestatement[];
  for (const entry of exactRuleGroups.entries()) {
    const key = entry[0];
    const grp = entry[1];
    const files = [...new Set(grp.sites.map((s) => s.file))].sort();
    if (files.length < 2) {
      continue;
    }
    const ownCount = grp.sites.length;
    const bits =
      grp.pattern.length > 0
        ? regexSurprisalBits(grp.pattern, stats, ownCount)
        : handListSurprisalBits(grp.members, stats, ownCount);
    if (bits < MIRRORS_RARITY_MIN_BITS) {
      continue;
    }
    const pkgs = new Set(files.map((f) => packageNameOf(f)));
    const canonicalHome = files[0] ?? "";
    exactRules.push({
      adviceClass: "exact-rule",
      bits: Math.round(bits * 100) / 100,
      canonicalHome,
      crossPackage: pkgs.size > 1,
      diverged: false,
      family: `exact-rule:${key.slice(0, 48)}`,
      files,
      members: grp.members,
      sites: grp.sites,
    });
  }
  const structuredScalars = [] as HandListRestatement[];
  for (const entry of scalarGroups.entries()) {
    const grp = entry[1];
    const files = [...new Set(grp.sites.map((s) => s.file))].sort();
    if (files.length < 2) {
      continue;
    }
    const bits = surprisalOfValue(grp.value, stats, grp.sites.length);
    if (bits < MIRRORS_RARITY_MIN_BITS) {
      continue;
    }
    const pkgs = new Set(files.map((f) => packageNameOf(f)));
    const canonicalHome = files[0] ?? "";
    structuredScalars.push({
      adviceClass: "structured-scalar",
      bits: Math.round(bits * 100) / 100,
      canonicalHome,
      crossPackage: pkgs.size > 1,
      diverged: false,
      family: `structured-scalar:${grp.value.slice(0, 40)}`,
      files,
      members: [grp.value],
      sites: grp.sites,
    });
  }
  const jsonParsers = [] as HandListRestatement[];
  for (const entry of parserGroups.entries()) {
    const grp = entry[1];
    const files = [...new Set(grp.sites.map((s) => s.file))].sort();
    if (files.length < 2) {
      continue;
    }
    const pkgs = new Set(files.map((f) => packageNameOf(f)));
    const canonicalHome = files[0] ?? "";
    const label = grp.members[0] ?? "jsonParser";
    jsonParsers.push({
      adviceClass: "json-parser",
      bits: MIRRORS_RARITY_MIN_BITS,
      canonicalHome,
      crossPackage: pkgs.size > 1,
      diverged: false,
      family: `json-parser:${label}`,
      files,
      members: grp.members,
      sites: grp.sites,
    });
  }
  const cmp = (a: HandListRestatement, b: HandListRestatement) => {
    if (a.diverged !== b.diverged) {
      return a.diverged ? -1 : 1;
    }
    if (a.crossPackage !== b.crossPackage) {
      return a.crossPackage ? -1 : 1;
    }
    if (a.bits !== b.bits) {
      return b.bits - a.bits;
    }
    return a.family.localeCompare(b.family);
  };
  handLists.sort(cmp);
  exactRules.sort(cmp);
  structuredScalars.sort(cmp);
  jsonParsers.sort(cmp);
  const allRestatements = [
    ...handLists,
    ...exactRules,
    ...structuredScalars,
    ...jsonParsers,
  ];
  allRestatements.sort(cmp);
  return {
    allRestatements,
    exactRules,
    excludedDerivedFiles,
    excludedTestFiles,
    handLists,
    jsonParsers,
    scannedFiles: activeFiles.length,
    structuredScalars,
    totalTokens: stats.projectTotal,
  };
};
