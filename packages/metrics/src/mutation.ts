// Generated from specs/metrics/mutation.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Mutation checks: break the code in one place, run the tests, and see whether they notice. A property that still passes on broken code proves nothing about that code. A mutation is made in a copy of the working tree, never in the working tree itself, so the code can be edited while its mutations run.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ArrayLiteralExpression, type CallExpression, createSourceFile, type Diagnostic, type Expression, flattenDiagnosticMessageText, forEachChild, isArrayLiteralExpression, isCallExpression, isIdentifier, isObjectLiteralExpression, isPropertyAssignment, isStringLiteralLike, type Node, type ObjectLiteralExpression, ScriptTarget, type SourceFile, SyntaxKind } from "typescript";

export interface Mutation {
  /** The file to break, from the repository root. */
  readonly file: string;
  /** Text that occurs exactly once in the file. */
  readonly find: string;
  /** What the break does, as a sentence about Lion's behavior. */
  readonly name: string;
  /** The package whose tests to run, such as `metrics`; `core` when left out. */
  readonly package?: string;
  /** The text to put in its place. */
  readonly replace: string;
  /** Test files to run instead of the default ones, from that package. */
  readonly tests?: readonly string[];
}

export interface StaleMutationAnchor {
  readonly file: string;
  readonly matches: number;
  readonly name: string;
}

export interface MutatedSourceParseError {
  readonly diagnostics: readonly string[];
  readonly file: string;
  readonly name: string;
}

interface ReanchorToken {
  readonly end: number;
  readonly start: number;
  readonly text: string;
}

export interface RecoverableMutationAnchor {
  readonly file: string;
  readonly name: string;
  readonly nextFind: string;
  readonly previousFind: string;
}

export interface ManualMutationAnchor {
  readonly file: string;
  readonly find: string;
  readonly name: string;
  readonly spec?: string;
}

export interface MutationReanchorPlan {
  readonly manual: readonly ManualMutationAnchor[];
  readonly recoverable: readonly RecoverableMutationAnchor[];
}

interface SourceEdit {
  readonly end: number;
  readonly replacement: string;
  readonly start: number;
}

export interface MutationCandidateSuggestion {
  readonly line: number;
  readonly score: number;
  readonly text: string;
}

export interface MutationVerdictSummary {
  readonly caught: number;
  readonly missed: number;
  readonly passed: boolean;
  readonly stale: number;
  readonly total: number;
}

export type Verdict = "caught" | "missed" | "stale";

export type Passes = (
  root: string,
  tests: readonly string[],
  where?: string
) => Promise<boolean>;

const QUOTED_KEY_RE = /^["'][A-Za-z_$][A-Za-z0-9_$]*["']$/;

const SIMPLE_SINGLE_STR_RE = /^'[^"\\\n]*'$/;

const GENERATED_SPEC_RE = /^\/\/ Generated from (specs\/[^\s]+\.lion\.json)/;

export const DEFAULT_TESTS = ["src/logic/tests/asking.test.ts", "src/logic/tests/waiting.test.ts", "src/logic/tests/connectives.test.ts"];

const LIMIT_MS = (10 * 60) * 1000;

const SUGGEST_IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]{2,}/g;

const TS_PARSEABLE_FILE_RE = /\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/;

export const mutated = (text: string, __p1: Pick<Mutation, "find" | "replace">): string | undefined => {
  const find = __p1.find;
  const replace = __p1.replace;
  const first = text.indexOf(find);
  if (((find === "") || (first === -1)) || (text.indexOf(find, (first + 1)) !== -1)) {
    {
      return undefined;
    }
  }
  return (text.slice(0, first) + replace) + text.slice((first + find.length));
};

const defaultReadRepoFile = (root: string) =>
  (file: string) => {
  const full = join(root, file);
  return existsSync(full) ? readFileSync(full, "utf8") : undefined;
};

export const findStaleMutations = (mutations: readonly Mutation[], root: string, targetFiles?: ReadonlySet<string>, readText: (file: string) => string | undefined = defaultReadRepoFile(root)): StaleMutationAnchor[] => {
  const cache = new Map<string, string | undefined>();
  const stale = [] as StaleMutationAnchor[];
  for (const mutation of mutations) {
    {
      if ((targetFiles !== undefined) && !(targetFiles.has(mutation.file))) {
        {
          continue;
        }
      }
      let text = cache.get(mutation.file);
      if (!(cache.has(mutation.file))) {
        {
          text = readText(mutation.file);
          cache.set(mutation.file, text);
        }
      }
      if ((text === undefined) || (mutation.find === "")) {
        {
          stale.push({ "file": mutation.file, "matches": 0, "name": mutation.name });
          continue;
        }
      }
      const matches = (text.split(mutation.find)).length - 1;
      if (matches !== 1) {
        {
          stale.push({ "file": mutation.file, matches, "name": mutation.name });
        }
      }
    }
  }
  return stale;
};

export const collectMutatedParseDiagnostics = (source: string, fileName = "mutated.ts"): string[] => {
  const sf = createSourceFile(fileName, source, ScriptTarget.Latest, false);
  const diags = (((sf as unknown) as { readonly parseDiagnostics?: readonly Diagnostic[] })).parseDiagnostics ?? [];
  const out = [] as string[];
  for (const diag of diags) {
    {
      const pos = diag.start === undefined ? "" : `:${(sf.getLineAndCharacterOfPosition(diag.start)).line + 1}`;
      const msg = flattenDiagnosticMessageText(diag.messageText, " ");
      out.push(`${fileName}${pos}: ${msg}`);
    }
  }
  return out;
};

export const findMutatedSourceParseErrors = (mutations: readonly Mutation[], root: string, targetFiles?: ReadonlySet<string>, readText: (file: string) => string | undefined = defaultReadRepoFile(root)): MutatedSourceParseError[] => {
  const cache = new Map<string, string | undefined>();
  const errors = [] as MutatedSourceParseError[];
  for (const mutation of mutations) {
    {
      if ((targetFiles !== undefined) && !(targetFiles.has(mutation.file))) {
        {
          continue;
        }
      }
      if (!(TS_PARSEABLE_FILE_RE.test(mutation.file))) {
        {
          continue;
        }
      }
      let text = cache.get(mutation.file);
      if (!(cache.has(mutation.file))) {
        {
          text = readText(mutation.file);
          cache.set(mutation.file, text);
        }
      }
      if (text === undefined) {
        {
          continue;
        }
      }
      const broken = mutated(text, mutation);
      if (broken === undefined) {
        {
          continue;
        }
      }
      const diagnostics = collectMutatedParseDiagnostics(broken, mutation.file);
      if (diagnostics.length > 0) {
        {
          errors.push({ diagnostics, "file": mutation.file, "name": mutation.name });
        }
      }
    }
  }
  return errors;
};

const tokenizeAst = (src: string): ReanchorToken[] => {
  const sf = createSourceFile("tok.ts", src, ScriptTarget.Latest, true);
  const raw = [] as {
    readonly end: number;
    readonly kind: SyntaxKind;
    readonly start: number;
    readonly text: string;
  }[];
  const visit = (node: Node) => {
  const children = node.getChildren(sf);
  if (children.length === 0) {
    {
      const kind = node.kind;
      if (((kind !== SyntaxKind.EndOfFileToken) && (kind !== SyntaxKind.OpenParenToken)) && (kind !== SyntaxKind.CloseParenToken)) {
        {
          const start = node.getStart(sf);
          const end = node.getEnd();
          if (end > start) {
            {
              raw.push({ end, kind, start, "text": src.slice(start, end) });
            }
          }
        }
      }
      return;
    }
  }
  for (const child of children) {
    {
      visit(child);
    }
  }
  return;
};
  visit(sf);
  const out = [] as ReanchorToken[];
  for (let i = 0; i < raw.length; i += 1) {
    {
      const tok = raw[i] as (typeof raw)[number];
      const next = raw[(i + 1)];
      if ((tok.kind === SyntaxKind.CommaToken) && ((next?.kind === SyntaxKind.CloseBraceToken) || (next?.kind === SyntaxKind.CloseBracketToken))) {
        {
          continue;
        }
      }
      let normalized = tok.text;
      if (tok.kind === SyntaxKind.QuestionDotToken) {
        {
          normalized = ".";
        }
      } else if (((next?.kind === SyntaxKind.ColonToken) && (tok.kind === SyntaxKind.StringLiteral)) && QUOTED_KEY_RE.test(normalized)) {
        {
          normalized = normalized.slice(1, -1);
        }
      } else if ((tok.kind === SyntaxKind.StringLiteral) && SIMPLE_SINGLE_STR_RE.test(normalized)) {
        {
          normalized = `"${normalized.slice(1, -1)}"`;
        }
      }
      out.push({ "end": tok.end, "start": tok.start, "text": normalized });
    }
  }
  return out;
};

const parenBalance = (text: string, start: number, end: number): { readonly balance: number; readonly minBalance: number } => {
  let balance = 0;
  let minBalance = 0;
  for (let idx = start; idx < end; idx += 1) {
    {
      const ch = text[idx];
      if (ch === "(") {
        {
          balance += 1;
        }
      } else if ((ch === ")")) {
        {
          balance -= 1;
          minBalance = Math.min(minBalance, balance);
        }
      }
    }
  }
  return { balance, minBalance };
};

const adjustBalancedParens = (text: string, start: number, end: number, originalFind: string): readonly [number, number] => {
  let left = start;
  let right = end;
  const trimmed = originalFind.trim();
  if (((trimmed.startsWith(")") && (left > 0)) && (text[(left - 1)] === ")"))) {
    {
      left -= 1;
    }
  } else if ((trimmed.startsWith("(") && (left > 0)) && (text[(left - 1)] === "(")) {
    {
      left -= 1;
    }
  }
  if ((trimmed.endsWith("(") && (right < text.length)) && (text[right] === "(")) {
    {
      right += 1;
    }
  } else if (((trimmed.endsWith(")") && (right < text.length)) && (text[right] === ")"))) {
    {
      right += 1;
    }
  }
  const orig = parenBalance(trimmed, 0, trimmed.length);
  if ((orig.balance === 0) && (orig.minBalance === 0)) {
    {
      for (let iter = 0; iter < 12; iter += 1) {
        {
          const cur = parenBalance(text, left, right);
          if (((cur.minBalance < 0) && (left > 0)) && (text[(left - 1)] === "(")) {
            {
              left -= 1;
              continue;
            }
          }
          if ((((cur.balance > 0) && (right < text.length)) && (text[right] === ")"))) {
            {
              right += 1;
              continue;
            }
          }
          break;
        }
      }
    }
  }
  return [left, right];
};

const hasSyntaxErrors = (source: string, fileName = "reanchor.ts"): boolean =>
  (collectMutatedParseDiagnostics(source, fileName)).length > 0;

const findUniqueTokenSpan = (sourceTokens: readonly ReanchorToken[], needleTokens: readonly ReanchorToken[]): readonly [number, number] | undefined => {
  if ((needleTokens.length === 0) || (needleTokens.length > sourceTokens.length)) {
    {
      return undefined;
    }
  }
  let found: readonly [number, number] | undefined;
  for (let i = 0; i <= (sourceTokens.length - needleTokens.length); i += 1) {
    {
      let matches = true;
      for (let j = 0; j < needleTokens.length; j += 1) {
        {
          if ((sourceTokens[(i + j)])?.text !== needleTokens[j]?.text) {
            {
              matches = false;
              break;
            }
          }
        }
      }
      if (!(matches)) {
        {
          continue;
        }
      }
      if (found !== undefined) {
        {
          return undefined;
        }
      }
      found = [((sourceTokens[i] as ReanchorToken)).start, ((sourceTokens[((i + needleTokens.length) - 1)] as ReanchorToken)).end];
    }
  }
  return found;
};

const reanchorWithTokens = (text: string, sourceTokens: readonly ReanchorToken[], mutation: Pick<Mutation, "find" | "replace">): string | undefined => {
  const span = findUniqueTokenSpan(sourceTokens, tokenizeAst(mutation.find));
  if (span === undefined) {
    {
      return undefined;
    }
  }
  const __d0 = adjustBalancedParens(text, span[0], span[1], mutation.find);
  const start = __d0[0];
  const end = __d0[1];
  const candidate = text.slice(start, end);
  const broken = mutated(text, { "find": candidate, "replace": mutation.replace });
  if (((broken === undefined) || (broken === text)) || hasSyntaxErrors(broken)) {
    {
      return undefined;
    }
  }
  return candidate;
};

export const reanchorMutation = (text: string, mutation: Pick<Mutation, "find" | "replace">): string | undefined => {
  if (mutated(text, mutation) !== undefined) {
    {
      return mutation.find;
    }
  }
  return reanchorWithTokens(text, tokenizeAst(text), mutation);
};

export const planMutationReanchors = (mutations: readonly Mutation[], root: string, readText: (file: string) => string | undefined = defaultReadRepoFile(root)): MutationReanchorPlan => {
  const cache = new Map<string, { readonly text: string; tokens?: readonly ReanchorToken[] } | undefined>();
  const recoverable = [] as RecoverableMutationAnchor[];
  const manual = [] as ManualMutationAnchor[];
  for (const mutation of mutations) {
    {
      let entry = cache.get(mutation.file);
      if (!(cache.has(mutation.file))) {
        {
          const text = readText(mutation.file);
          entry = text === undefined ? undefined : { text };
          cache.set(mutation.file, entry);
        }
      }
      if (entry === undefined) {
        {
          manual.push({ "file": mutation.file, "find": mutation.find, "name": mutation.name });
          continue;
        }
      }
      if (mutated(entry.text, mutation) !== undefined) {
        {
          continue;
        }
      }
      if (entry.tokens === undefined) {
        {
          entry.tokens = tokenizeAst(entry.text);
        }
      }
      const nextFind = reanchorWithTokens(entry.text, entry.tokens, mutation);
      if ((nextFind !== undefined) && (nextFind !== mutation.find)) {
        {
          recoverable.push({ "file": mutation.file, "name": mutation.name, nextFind, "previousFind": mutation.find });
        }
      } else {
        {
          const specMatch = GENERATED_SPEC_RE.exec(entry.text);
          manual.push({ "file": mutation.file, "find": mutation.find, "name": mutation.name, ...(((specMatch === null) || (specMatch[1] === undefined) ? {  } : { "spec": specMatch[1] })) });
        }
      }
    }
  }
  return { manual, recoverable };
};

const formatAnchorLiteral = (value: string, indent: string): string =>
  value.includes("${") ? `// biome-ignore lint/suspicious/noTemplateCurlyInString: source code literal\n${indent}${JSON.stringify(value)}` : JSON.stringify(value);

const reanchorEditFromObject = (node: ObjectLiteralExpression, sf: SourceFile, byName: ReadonlyMap<string, RecoverableMutationAnchor>): SourceEdit | undefined => {
  let nameVal: string | undefined;
  let findInit: Expression | undefined;
  for (const prop of node.properties) {
    {
      if (!((isPropertyAssignment(prop) && isIdentifier(prop.name)))) {
        {
          continue;
        }
      }
      if ((prop.name.text === "name") && isStringLiteralLike(prop.initializer)) {
        {
          nameVal = prop.initializer.text;
        }
      } else if (prop.name.text === "find") {
        {
          findInit = prop.initializer;
        }
      }
    }
  }
  const anchor = nameVal === undefined ? undefined : byName.get(nameVal);
  if ((anchor === undefined) || (findInit === undefined)) {
    {
      return undefined;
    }
  }
  return { "end": findInit.getEnd(), "replacement": formatAnchorLiteral(anchor.nextFind, "      "), "start": findInit.getStart(sf) };
};

const findMatchingElement = (elements: readonly Expression[], previousFind: string, fallbackIndex: number): Expression | undefined => {
  for (let i = 1; i < elements.length; i += 1) {
    {
      const el = elements[i];
      if (((el !== undefined) && isStringLiteralLike(el)) && (el.text === previousFind)) {
        {
          return el;
        }
      }
    }
  }
  return elements[fallbackIndex];
};

const reanchorEditFromCall = (node: CallExpression, sf: SourceFile, byName: ReadonlyMap<string, RecoverableMutationAnchor>): SourceEdit | undefined => {
  if (node.arguments.length < 3) {
    {
      return undefined;
    }
  }
  const arg0 = node.arguments[0];
  if ((arg0 === undefined) || !(isStringLiteralLike(arg0))) {
    {
      return undefined;
    }
  }
  const anchor = byName.get(arg0.text);
  if (anchor === undefined) {
    {
      return undefined;
    }
  }
  const target = findMatchingElement([...(node.arguments)], anchor.previousFind, 1);
  if (target === undefined) {
    {
      return undefined;
    }
  }
  return { "end": target.getEnd(), "replacement": formatAnchorLiteral(anchor.nextFind, "    "), "start": target.getStart(sf) };
};

const reanchorEditFromArray = (node: ArrayLiteralExpression, sf: SourceFile, byName: ReadonlyMap<string, RecoverableMutationAnchor>): SourceEdit | undefined => {
  if (node.elements.length < 3) {
    {
      return undefined;
    }
  }
  const first = node.elements[0];
  if ((first === undefined) || !(isStringLiteralLike(first))) {
    {
      return undefined;
    }
  }
  const anchor = byName.get(first.text);
  if (anchor === undefined) {
    {
      return undefined;
    }
  }
  const target = findMatchingElement([...(node.elements)], anchor.previousFind, -1);
  if (target === undefined) {
    {
      return undefined;
    }
  }
  return { "end": target.getEnd(), "replacement": formatAnchorLiteral(anchor.nextFind, "      "), "start": target.getStart(sf) };
};

export const applyReanchorsToSource = (source: string, recoverable: readonly RecoverableMutationAnchor[]): { readonly applied: number; readonly updated: string } => {
  if (recoverable.length === 0) {
    {
      return { "applied": 0, "updated": source };
    }
  }
  const byName = new Map(recoverable.map(((r) => [r.name, r])));
  const sf = createSourceFile("mutations.ts", source, ScriptTarget.Latest, true);
  const edits = [] as SourceEdit[];
  const visit = (node: Node) => {
  let edit: SourceEdit | undefined;
  if (isObjectLiteralExpression(node)) {
    {
      edit = reanchorEditFromObject(node, sf, byName);
    }
  } else if (isCallExpression(node)) {
    {
      edit = reanchorEditFromCall(node, sf, byName);
    }
  } else if (isArrayLiteralExpression(node)) {
    {
      edit = reanchorEditFromArray(node, sf, byName);
    }
  }
  if (edit !== undefined) {
    {
      edits.push(edit);
    }
  }
  forEachChild(node, visit);
  return;
};
  visit(sf);
  edits.sort(((a, b) => b.start - a.start));
  let updated = source;
  for (const edit of edits) {
    {
      updated = (updated.slice(0, edit.start) + edit.replacement) + updated.slice(edit.end);
    }
  }
  return { "applied": edits.length, updated };
};

export const applyReanchorsToMutationsSpec = (specText: string, recoverable: readonly RecoverableMutationAnchor[]): { readonly applied: number; readonly updated: string } => {
  if (recoverable.length === 0) {
    {
      return { "applied": 0, "updated": specText };
    }
  }
  const byName = new Map(recoverable.map(((r) => [r.name, r])));
  const parsed = JSON.parse(specText) as Record<string, unknown>;
  let applied = 0;
  const walk = (node: unknown) => {
  if (Array.isArray(node)) {
    {
      if (node[0] === "object/spread") {
        {
          let spreadName = undefined as string | undefined;
          let findProp = undefined as unknown[] | undefined;
          for (const entry of node.slice(1)) {
            if (Array.isArray(entry) && (entry[0] === "prop")) {
              {
                if ((entry[1] === "name") && Array.isArray(entry[2]) && (entry[2][0] === "quote") && ((typeof entry[2][1]) === "string")) {
                  spreadName = entry[2][1];
                }
                if (entry[1] === "find") {
                  findProp = entry;
                }
              }
            }
          }
          if ((spreadName !== undefined) && (findProp !== undefined) && byName.has(spreadName)) {
            {
              const anchor = byName.get(spreadName);
              if (anchor !== undefined) {
                {
                  findProp[2] = ["quote", anchor.nextFind];
                  applied += 1;
                }
              }
            }
          }
        }
      }
      for (const item of node) {
        {
          walk(item);
        }
      }
      return;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      const rec = node as Record<string, unknown>;
      const nameNode = rec.name;
      const nameVal = Array.isArray(nameNode) && (nameNode[0] === "quote") ? nameNode[1] : undefined;
      if (((typeof nameVal) === "string") && byName.has(nameVal)) {
        {
          const anchor = byName.get(nameVal);
          if ((anchor !== undefined) && ("find" in rec)) {
            {
              rec.find = ["quote", anchor.nextFind];
              applied += 1;
            }
          }
        }
      }
      for (const val of Object.values(rec)) {
        {
          walk(val);
        }
      }
    }
  }
};
  walk(parsed.constants);
  if (applied === 0) {
    {
      return { "applied": 0, "updated": specText };
    }
  }
  return { applied, "updated": `${JSON.stringify(parsed, null, 2)}\n` };
};

export const testsPass = (root: string, tests: readonly string[], where = "core"): Promise<boolean> =>
  new Promise(((resolve) => {
  const run = spawn("bunx", ["vitest", "run", ...(tests)], { "cwd": join(root, "packages", where), "detached": true, "stdio": "ignore" });
  const limit = setTimeout((() => {
  try {
    {
      process.kill((0 - (run.pid ?? 0)), "SIGKILL");
    }
  } catch (_err) {
    {

    }
  }
}), LIMIT_MS);
  run.on("error", (() => {
  clearTimeout(limit);
  return resolve(false);
}));
  return run.on("exit", ((status) => {
  clearTimeout(limit);
  return resolve((status === 0));
}));
}));

export const check = async (mutation: Mutation, root: string, passes: Passes = testsPass): Promise<Verdict> => {
  const path = join(root, mutation.file);
  const original = readFileSync(path, "utf8");
  const broken = mutated(original, mutation);
  if (broken === undefined) {
    {
      return "stale";
    }
  }
  writeFileSync(path, broken);
  try {
    {
      return await passes(root, (mutation.tests ?? DEFAULT_TESTS), mutation.package) ? "missed" : "caught";
    }
  } finally {
    {
      writeFileSync(path, original);
    }
  }
};

export const suggestMutationCandidates = (text: string, mutation: Pick<Mutation, "find">, limit = 3): MutationCandidateSuggestion[] => {
  const idents = [...(new Set((mutation.find.match(SUGGEST_IDENT_RE) ?? [])))];
  if ((idents.length === 0) || (limit <= 0)) {
    {
      return [];
    }
  }
  const lines = text.split("\n");
  const scored = [] as MutationCandidateSuggestion[];
  for (let i = 0; i < lines.length; i += 1) {
    {
      const trimmed = ((lines[i] ?? "")).trim();
      if (((trimmed.length === 0) || trimmed.startsWith("//")) || trimmed.startsWith("*")) {
        {
          continue;
        }
      }
      let matched = 0;
      for (const ident of idents) {
        {
          if (trimmed.includes(ident)) {
            {
              matched += 1;
            }
          }
        }
      }
      const score = matched / idents.length;
      if (score >= 0.4) {
        {
          scored.push({ "line": (i + 1), "score": (Math.round((score * 100)) / 100), "text": trimmed });
        }
      }
    }
  }
  return (scored.sort(((a, b) => (b.score - a.score) || (a.line - b.line)))).slice(0, limit);
};

export const summarizeMutationVerdicts = (verdicts: readonly Verdict[], ignoreStale = false): MutationVerdictSummary => {
  let caught = 0;
  let missed = 0;
  let stale = 0;
  for (const verdict of verdicts) {
    {
      if (verdict === "caught") {
        {
          caught += 1;
        }
      } else if (verdict === "missed") {
        {
          missed += 1;
        }
      } else {
        {
          stale += 1;
        }
      }
    }
  }
  return { caught, missed, "passed": ((missed === 0) && (ignoreStale || (stale === 0))), stale, "total": verdicts.length };
};

export const checkAll = async (mutations: readonly Mutation[], roots: readonly string[], done: (mutation: Mutation, verdict: Verdict) => void = () => undefined, passes: Passes = testsPass): Promise<Verdict[]> => {
  const verdicts = [] as Verdict[];
  let next = 0;
  const work = async (root: string) => {
  while (next < mutations.length) {
    {
      const at = next;
      next += 1;
      const mutation = mutations[at] as Mutation;
      const verdict = await check(mutation, root, passes);
      verdicts[at] = verdict;
      done(mutation, verdict);
    }
  }
};
  await Promise.all(roots.map(work));
  return verdicts;
};
