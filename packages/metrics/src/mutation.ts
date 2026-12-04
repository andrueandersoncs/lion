/**
 * Mutation checks: break the code in one place, run the tests, and see
 * whether they notice. A property that still passes on broken code proves
 * nothing about that code.
 *
 * A mutation is made in a copy of the working tree, never in the working
 * tree itself, so the code can be edited while its mutations run.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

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

/**
 * How a mutation went.
 *
 * - `caught`: the tests failed, as they should.
 * - `missed`: the tests passed on broken code.
 * - `stale`: the text to replace is not in the file exactly once, so the
 *   mutation needs updating.
 */
export type Verdict = "caught" | "missed" | "stale";

/**
 * The text with the mutation applied, or undefined when `find` does not
 * occur in it exactly once.
 */
export const mutated = (
  text: string,
  { find, replace }: Pick<Mutation, "find" | "replace">
): string | undefined => {
  const first = text.indexOf(find);
  if (find === "" || first === -1 || text.indexOf(find, first + 1) !== -1) {
    return undefined;
  }
  return text.slice(0, first) + replace + text.slice(first + find.length);
};

/** A stale mutation whose `find` anchor does not match its target file exactly once. */
export interface StaleMutationAnchor {
  readonly file: string;
  readonly matches: number;
  readonly name: string;
}

const defaultReadRepoFile =
  (root: string) =>
  (file: string): string | undefined => {
    const full = join(root, file);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };

/**
 * Checks `mutations` against file contents on disk (optionally restricted to
 * `targetFiles`) and returns every mutation whose `find` snippet does not
 * occur in its target file exactly once.
 */
export const findStaleMutations = (
  mutations: readonly Mutation[],
  root: string,
  targetFiles?: ReadonlySet<string>,
  readText: (file: string) => string | undefined = defaultReadRepoFile(root)
): StaleMutationAnchor[] => {
  const cache = new Map<string, string | undefined>();
  const stale: StaleMutationAnchor[] = [];
  for (const mutation of mutations) {
    if (targetFiles !== undefined && !targetFiles.has(mutation.file)) {
      continue;
    }
    let text = cache.get(mutation.file);
    if (!cache.has(mutation.file)) {
      text = readText(mutation.file);
      cache.set(mutation.file, text);
    }
    if (text === undefined || mutation.find === "") {
      stale.push({ file: mutation.file, matches: 0, name: mutation.name });
      continue;
    }
    const matches = text.split(mutation.find).length - 1;
    if (matches !== 1) {
      stale.push({ file: mutation.file, matches, name: mutation.name });
    }
  }
  return stale;
};

interface ReanchorToken {
  readonly end: number;
  readonly start: number;
  readonly text: string;
}

const QUOTED_KEY_RE = /^["'][A-Za-z_$][A-Za-z0-9_$]*["']$/;
const SIMPLE_SINGLE_STR_RE = /^'[^"\\\n]*'$/;

/**
 * Tokenizes TypeScript source via `ts.createSourceFile` AST leaf traversal so
 * comments (including apostrophes in JSDoc), regex literals, and `${...}`
 * template expressions never desync token matching.
 */
const tokenizeAst = (src: string): ReanchorToken[] => {
  const sf = ts.createSourceFile("tok.ts", src, ts.ScriptTarget.Latest, true);
  const raw: {
    readonly end: number;
    readonly kind: ts.SyntaxKind;
    readonly start: number;
    readonly text: string;
  }[] = [];
  const visit = (node: ts.Node): void => {
    const children = node.getChildren(sf);
    if (children.length === 0) {
      const kind = node.kind;
      if (
        kind !== ts.SyntaxKind.EndOfFileToken &&
        kind !== ts.SyntaxKind.OpenParenToken &&
        kind !== ts.SyntaxKind.CloseParenToken
      ) {
        const start = node.getStart(sf);
        const end = node.getEnd();
        if (end > start) {
          raw.push({ end, kind, start, text: src.slice(start, end) });
        }
      }
      return;
    }
    for (const child of children) {
      visit(child);
    }
  };
  visit(sf);
  const out: ReanchorToken[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const tok = raw[i] as (typeof raw)[number];
    const next = raw[i + 1];
    if (
      tok.kind === ts.SyntaxKind.CommaToken &&
      (next?.kind === ts.SyntaxKind.CloseBraceToken ||
        next?.kind === ts.SyntaxKind.CloseBracketToken)
    ) {
      continue;
    }
    let normalized = tok.text;
    if (tok.kind === ts.SyntaxKind.QuestionDotToken) {
      normalized = ".";
    } else if (
      next?.kind === ts.SyntaxKind.ColonToken &&
      tok.kind === ts.SyntaxKind.StringLiteral &&
      QUOTED_KEY_RE.test(normalized)
    ) {
      normalized = normalized.slice(1, -1);
    } else if (
      tok.kind === ts.SyntaxKind.StringLiteral &&
      SIMPLE_SINGLE_STR_RE.test(normalized)
    ) {
      normalized = `"${normalized.slice(1, -1)}"`;
    }
    out.push({ end: tok.end, start: tok.start, text: normalized });
  }
  return out;
};

const parenBalance = (
  text: string,
  start: number,
  end: number
): { readonly balance: number; readonly minBalance: number } => {
  let balance = 0;
  let minBalance = 0;
  for (let idx = start; idx < end; idx += 1) {
    const ch = text[idx];
    if (ch === "(") {
      balance += 1;
    } else if (ch === ")") {
      balance -= 1;
      minBalance = Math.min(minBalance, balance);
    }
  }
  return { balance, minBalance };
};

const adjustBalancedParens = (
  text: string,
  start: number,
  end: number,
  originalFind: string
): readonly [number, number] => {
  let left = start;
  let right = end;
  const trimmed = originalFind.trim();
  if (trimmed.startsWith(")") && left > 0 && text[left - 1] === ")") {
    left -= 1;
  } else if (trimmed.startsWith("(") && left > 0 && text[left - 1] === "(") {
    left -= 1;
  }
  if (trimmed.endsWith("(") && right < text.length && text[right] === "(") {
    right += 1;
  } else if (
    trimmed.endsWith(")") &&
    right < text.length &&
    text[right] === ")"
  ) {
    right += 1;
  }
  const orig = parenBalance(trimmed, 0, trimmed.length);
  if (orig.balance === 0 && orig.minBalance === 0) {
    for (let iter = 0; iter < 12; iter += 1) {
      const cur = parenBalance(text, left, right);
      if (cur.minBalance < 0 && left > 0 && text[left - 1] === "(") {
        left -= 1;
        continue;
      }
      if (cur.balance > 0 && right < text.length && text[right] === ")") {
        right += 1;
        continue;
      }
      break;
    }
  }
  return [left, right];
};

const hasSyntaxErrors = (source: string): boolean => {
  const sf = ts.createSourceFile(
    "reanchor.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const diags =
    (sf as unknown as { readonly parseDiagnostics?: readonly unknown[] })
      .parseDiagnostics ?? [];
  return diags.length > 0;
};

const findUniqueTokenSpan = (
  sourceTokens: readonly ReanchorToken[],
  needleTokens: readonly ReanchorToken[]
): readonly [number, number] | undefined => {
  if (needleTokens.length === 0 || needleTokens.length > sourceTokens.length) {
    return undefined;
  }
  let found: readonly [number, number] | undefined;
  for (let i = 0; i <= sourceTokens.length - needleTokens.length; i += 1) {
    let matches = true;
    for (let j = 0; j < needleTokens.length; j += 1) {
      if (sourceTokens[i + j]?.text !== needleTokens[j]?.text) {
        matches = false;
        break;
      }
    }
    if (!matches) {
      continue;
    }
    if (found !== undefined) {
      return undefined;
    }
    found = [
      (sourceTokens[i] as ReanchorToken).start,
      (sourceTokens[i + needleTokens.length - 1] as ReanchorToken).end,
    ];
  }
  return found;
};

const reanchorWithTokens = (
  text: string,
  sourceTokens: readonly ReanchorToken[],
  mutation: Pick<Mutation, "find" | "replace">
): string | undefined => {
  const span = findUniqueTokenSpan(sourceTokens, tokenizeAst(mutation.find));
  if (span === undefined) {
    return undefined;
  }
  const [start, end] = adjustBalancedParens(
    text,
    span[0],
    span[1],
    mutation.find
  );
  const candidate = text.slice(start, end);
  const broken = mutated(text, { find: candidate, replace: mutation.replace });
  if (broken === undefined || broken === text || hasSyntaxErrors(broken)) {
    return undefined;
  }
  return candidate;
};

/**
 * Re-anchors a stale mutation whose `find` text drifted only in TypeScript
 * formatting (whitespace, extra parentheses, quoted object keys, or trailing
 * commas — such as after `bun run extract`). Returns the updated `find` anchor
 * when it matches uniquely and produces syntactically valid TypeScript under
 * `replace`, or `undefined` when manual re-anchoring is needed.
 */
export const reanchorMutation = (
  text: string,
  mutation: Pick<Mutation, "find" | "replace">
): string | undefined => {
  if (mutated(text, mutation) !== undefined) {
    return mutation.find;
  }
  return reanchorWithTokens(text, tokenizeAst(text), mutation);
};

const GENERATED_SPEC_RE = /^\/\/ Generated from (specs\/[^\s]+\.lion\.json)/;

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

/**
 * Classifies every stale mutation into either `recoverable` (formatting drift
 * recovered automatically by `reanchorMutation`) or `manual` (structurally
 * refactored code, annotated with its generating `specs/*.lion.json` path when
 * present).
 */
export const planMutationReanchors = (
  mutations: readonly Mutation[],
  root: string,
  readText: (file: string) => string | undefined = defaultReadRepoFile(root)
): MutationReanchorPlan => {
  const cache = new Map<
    string,
    { readonly text: string; tokens?: readonly ReanchorToken[] } | undefined
  >();
  const recoverable: RecoverableMutationAnchor[] = [];
  const manual: ManualMutationAnchor[] = [];
  for (const mutation of mutations) {
    let entry = cache.get(mutation.file);
    if (!cache.has(mutation.file)) {
      const text = readText(mutation.file);
      entry = text === undefined ? undefined : { text };
      cache.set(mutation.file, entry);
    }
    if (entry === undefined) {
      manual.push({
        file: mutation.file,
        find: mutation.find,
        name: mutation.name,
      });
      continue;
    }
    if (mutated(entry.text, mutation) !== undefined) {
      continue;
    }
    entry.tokens ??= tokenizeAst(entry.text);
    const nextFind = reanchorWithTokens(entry.text, entry.tokens, mutation);
    if (nextFind !== undefined && nextFind !== mutation.find) {
      recoverable.push({
        file: mutation.file,
        name: mutation.name,
        nextFind,
        previousFind: mutation.find,
      });
    } else {
      const specMatch = GENERATED_SPEC_RE.exec(entry.text);
      manual.push({
        file: mutation.file,
        find: mutation.find,
        name: mutation.name,
        ...(specMatch?.[1] === undefined ? {} : { spec: specMatch[1] }),
      });
    }
  }
  return { manual, recoverable };
};

interface SourceEdit {
  readonly end: number;
  readonly replacement: string;
  readonly start: number;
}

const formatAnchorLiteral = (value: string, indent: string): string =>
  value.includes("${")
    ? `// biome-ignore lint/suspicious/noTemplateCurlyInString: source code literal\n${indent}${JSON.stringify(value)}`
    : JSON.stringify(value);

const reanchorEditFromObject = (
  node: ts.ObjectLiteralExpression,
  sf: ts.SourceFile,
  byName: ReadonlyMap<string, RecoverableMutationAnchor>
): SourceEdit | undefined => {
  let nameVal: string | undefined;
  let findInit: ts.Expression | undefined;
  for (const prop of node.properties) {
    if (!(ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name))) {
      continue;
    }
    if (prop.name.text === "name" && ts.isStringLiteralLike(prop.initializer)) {
      nameVal = prop.initializer.text;
    } else if (prop.name.text === "find") {
      findInit = prop.initializer;
    }
  }
  const anchor = nameVal === undefined ? undefined : byName.get(nameVal);
  if (anchor === undefined || findInit === undefined) {
    return undefined;
  }
  return {
    end: findInit.getEnd(),
    replacement: formatAnchorLiteral(anchor.nextFind, "      "),
    start: findInit.getStart(sf),
  };
};

const findMatchingElement = (
  elements: readonly ts.Expression[],
  previousFind: string,
  fallbackIndex: number
): ts.Expression | undefined => {
  for (let i = 1; i < elements.length; i += 1) {
    const el = elements[i];
    if (
      el !== undefined &&
      ts.isStringLiteralLike(el) &&
      el.text === previousFind
    ) {
      return el;
    }
  }
  return elements[fallbackIndex];
};

const reanchorEditFromCall = (
  node: ts.CallExpression,
  sf: ts.SourceFile,
  byName: ReadonlyMap<string, RecoverableMutationAnchor>
): SourceEdit | undefined => {
  if (node.arguments.length < 3) {
    return undefined;
  }
  const arg0 = node.arguments[0];
  if (arg0 === undefined || !ts.isStringLiteralLike(arg0)) {
    return undefined;
  }
  const anchor = byName.get(arg0.text);
  if (anchor === undefined) {
    return undefined;
  }
  const target = findMatchingElement(
    [...node.arguments],
    anchor.previousFind,
    1
  );
  if (target === undefined) {
    return undefined;
  }
  return {
    end: target.getEnd(),
    replacement: formatAnchorLiteral(anchor.nextFind, "    "),
    start: target.getStart(sf),
  };
};

const reanchorEditFromArray = (
  node: ts.ArrayLiteralExpression,
  sf: ts.SourceFile,
  byName: ReadonlyMap<string, RecoverableMutationAnchor>
): SourceEdit | undefined => {
  if (node.elements.length < 3) {
    return undefined;
  }
  const first = node.elements[0];
  if (first === undefined || !ts.isStringLiteralLike(first)) {
    return undefined;
  }
  const anchor = byName.get(first.text);
  if (anchor === undefined) {
    return undefined;
  }
  const target = findMatchingElement(
    [...node.elements],
    anchor.previousFind,
    -1
  );
  if (target === undefined) {
    return undefined;
  }
  return {
    end: target.getEnd(),
    replacement: formatAnchorLiteral(anchor.nextFind, "      "),
    start: target.getStart(sf),
  };
};

/**
 * Rewrites `find` string literals in a `mutations.ts` source string for every
 * recoverable anchor (supporting `{ name, find, ... }` object literals,
 * helper call expressions `helper(name, ..., find, ...)`, and array-tuple
 * declarations `[name, file, find, replace]`).
 */
export const applyReanchorsToSource = (
  source: string,
  recoverable: readonly RecoverableMutationAnchor[]
): { readonly applied: number; readonly updated: string } => {
  if (recoverable.length === 0) {
    return { applied: 0, updated: source };
  }
  const byName = new Map(recoverable.map((r) => [r.name, r]));
  const sf = ts.createSourceFile(
    "mutations.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const edits: SourceEdit[] = [];

  const visit = (node: ts.Node) => {
    let edit: SourceEdit | undefined;
    if (ts.isObjectLiteralExpression(node)) {
      edit = reanchorEditFromObject(node, sf, byName);
    } else if (ts.isCallExpression(node)) {
      edit = reanchorEditFromCall(node, sf, byName);
    } else if (ts.isArrayLiteralExpression(node)) {
      edit = reanchorEditFromArray(node, sf, byName);
    }
    if (edit !== undefined) {
      edits.push(edit);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  edits.sort((a, b) => b.start - a.start);
  let updated = source;
  for (const edit of edits) {
    updated =
      updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end);
  }
  return { applied: edits.length, updated };
};

/** The property tests of the logic layer, which most mutations should fail. */
export const DEFAULT_TESTS = [
  "src/logic/tests/asking.test.ts",
  "src/logic/tests/waiting.test.ts",
  "src/logic/tests/connectives.test.ts",
];

/** Says whether some test files of a package all pass, in a tree at `root`. */
export type Passes = (
  root: string,
  tests: readonly string[],
  where?: string
) => Promise<boolean>;

/**
 * How long the tests of one mutation may run. A break can make evaluation
 * loop without ever giving the test's own time limit a turn, and a test
 * that never ends has not passed.
 */
const LIMIT_MS = 10 * 60 * 1000;

/**
 * Runs test files of a package, core by default, in the tree at `root`.
 * Tests still running after `LIMIT_MS` are stopped, with every process
 * they started, and do not pass.
 */
export const testsPass: Passes = (root, tests, where = "core") =>
  new Promise((resolve) => {
    const run = spawn("bunx", ["vitest", "run", ...tests], {
      cwd: join(root, "packages", where),
      detached: true,
      stdio: "ignore",
    });
    const limit = setTimeout(() => {
      try {
        process.kill(-(run.pid ?? 0), "SIGKILL");
      } catch {
        // The tests ended as the limit came.
      }
    }, LIMIT_MS);
    run.on("error", () => {
      clearTimeout(limit);
      resolve(false);
    });
    run.on("exit", (status) => {
      clearTimeout(limit);
      resolve(status === 0);
    });
  });

/**
 * Applies a mutation to the tree at `root`, runs the tests there, and puts
 * the file back, so the tree can take the next mutation.
 */
export const check = async (
  mutation: Mutation,
  root: string,
  passes: Passes = testsPass
): Promise<Verdict> => {
  const path = join(root, mutation.file);
  const original = readFileSync(path, "utf8");
  const broken = mutated(original, mutation);
  if (broken === undefined) {
    return "stale";
  }
  writeFileSync(path, broken);
  try {
    return (await passes(
      root,
      mutation.tests ?? DEFAULT_TESTS,
      mutation.package
    ))
      ? "missed"
      : "caught";
  } finally {
    writeFileSync(path, original);
  }
};

/**
 * Checks mutations in several trees at once: each tree takes the next
 * mutation nobody has taken, until none is left. `done` hears of each
 * verdict as it comes. The verdicts are in the order of the mutations.
 */
export interface MutationCandidateSuggestion {
  readonly line: number;
  readonly score: number;
  readonly text: string;
}

const SUGGEST_IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]{2,}/g;

/**
 * Surfaces up to `limit` candidate lines in `text` ranked by identifier overlap
 * with a structurally refactored `mutation.find` snippet, assisting manual
 * re-anchoring (`bun run mutate --reanchor --suggest`).
 */
export const suggestMutationCandidates = (
  text: string,
  mutation: Pick<Mutation, "find">,
  limit = 3
): MutationCandidateSuggestion[] => {
  const idents = [...new Set(mutation.find.match(SUGGEST_IDENT_RE) ?? [])];
  if (idents.length === 0 || limit <= 0) {
    return [];
  }
  const lines = text.split("\n");
  const scored: MutationCandidateSuggestion[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (
      trimmed.length === 0 ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("*")
    ) {
      continue;
    }
    let matched = 0;
    for (const ident of idents) {
      if (trimmed.includes(ident)) {
        matched += 1;
      }
    }
    const score = matched / idents.length;
    if (score >= 0.4) {
      scored.push({
        line: i + 1,
        score: Math.round(score * 100) / 100,
        text: trimmed,
      });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || a.line - b.line)
    .slice(0, limit);
};

export interface MutationVerdictSummary {
  readonly caught: number;
  readonly missed: number;
  readonly passed: boolean;
  readonly stale: number;
  readonly total: number;
}

/**
 * Summarizes mutation verdicts into exact counts and pass/fail status.
 * Strictly requires `missed === 0 && stale === 0` by default; when
 * `ignoreStale` is true, pre-existing stale anchors do not fail the run as
 * long as zero active mutations survive (`missed === 0`).
 */
export const summarizeMutationVerdicts = (
  verdicts: readonly Verdict[],
  ignoreStale = false
): MutationVerdictSummary => {
  let caught = 0;
  let missed = 0;
  let stale = 0;
  for (const verdict of verdicts) {
    if (verdict === "caught") {
      caught += 1;
    } else if (verdict === "missed") {
      missed += 1;
    } else {
      stale += 1;
    }
  }
  return {
    caught,
    missed,
    passed: missed === 0 && (ignoreStale || stale === 0),
    stale,
    total: verdicts.length,
  };
};

export const checkAll = async (
  mutations: readonly Mutation[],
  roots: readonly string[],
  done: (mutation: Mutation, verdict: Verdict) => void = () => undefined,
  passes: Passes = testsPass
): Promise<Verdict[]> => {
  const verdicts: Verdict[] = [];
  let next = 0;
  const work = async (root: string) => {
    while (next < mutations.length) {
      const at = next;
      next += 1;
      const mutation = mutations[at] as Mutation;
      const verdict = await check(mutation, root, passes);
      verdicts[at] = verdict;
      done(mutation, verdict);
    }
  };
  await Promise.all(roots.map(work));
  return verdicts;
};
