/**
 * Verified Lion -> TypeScript Extractor (`bun run extract`).
 *
 * Reads declarative Lion module specifications (`specs/*.lion.json`), loads any
 * cross-spec dependencies (`fromSpec`) into the Lion environment, verifies
 * every declared theorem inside Lion (`proof/prove`, `proof/invariant`,
 * `proof/calc`) and checks every returned certificate with Lion's trusted proof
 * kernel (`proof/valid?`), then compiles the verified functions into strict,
 * zero-I/O TypeScript deterministically in-process via Lion's self-hosted
 * compiler (`lion-compiler.ts`).
 *
 * Extraction fails whenever any theorem fails to prove or fails `proof/valid?`,
 * or when a `verified-kernel` spec lacks theorems or contains `runtimeOnly` code.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { Effect } from "effect";
import ts from "typescript";
import { classifyMergeFiles, type MergeFileSets } from "./affected.ts";
import { measureSource } from "./code.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type LionParamSpec,
  type LionTheoremSpec,
  type TheoremVerificationSummary,
} from "./extract-ts-core.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { emitModuleRaw as emitSelfHostedRaw } from "./lion-compiler.ts";

export interface ExtractionResult {
  readonly code?: string;
  readonly diagnostics?: readonly string[];
  readonly module: string;
  readonly ok: boolean;
  readonly specPath: string;
  readonly target: string;
  readonly theorems: readonly TheoremVerificationSummary[];
}

export interface BootstrapReport {
  readonly allSpecsMatchStage0: boolean;
  readonly mismatchedSpecs: readonly string[];
  readonly ok: boolean;
  readonly selfFixedPoint: boolean;
  readonly specCount: number;
  readonly stage1Bytes: number;
  readonly stage2Bytes: number;
  readonly theoremCount: number;
}

const CORE_COMPLEXITY_CEILING = 14;

const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = {
  "!": 'use ["not", x]',
  "!=": 'use ["not", ["=", a, b]]',
  "!==": 'use ["not", ["=", a, b]]',
  "&&": 'use ["and", ...]',
  "==": 'use ["=", a, b]',
  "===": 'use ["=", a, b]',
  "array/spread": 'use ["array/make", ["spread", ...]]',
  "||": 'use ["or", ...]',
};

const BARE_GLOBAL_HINTS: Readonly<Record<string, string>> = {
  Array: 'use ["ts/call", ["global", "Array"], ...]',
  BigInt: 'use ["ts/call", ["global", "BigInt"], ...]',
  Boolean: 'use ["ts/call", ["global", "Boolean"], ...]',
  Date: 'use ["new", "Date", ...] or ["ts/call", ["global", "Date"], ...]',
  Error: 'use ["new", "Error", ...] or ["ts/call", ["global", "Error"], ...]',
  JSON: 'use [".call", ["global", "JSON"], ...]',
  Map: 'use ["new", "Map", ...]',
  Math: 'use [".call", ["global", "Math"], ...]',
  Number: 'use ["ts/call", ["global", "Number"], ...]',
  Object: 'use ["ts/call", ["global", "Object"], ...]',
  Promise:
    'use ["new", "Promise", ...] or [".call", ["global", "Promise"], ...]',
  RangeError: 'use ["new", "RangeError", ...]',
  RegExp: 'use ["new", "RegExp", ...]',
  Set: 'use ["new", "Set", ...]',
  String: 'use ["ts/call", ["global", "String"], ...]',
  Symbol: 'use ["ts/call", ["global", "Symbol"], ...]',
  TextDecoder: 'use ["new", "TextDecoder", ...]',
  TextEncoder: 'use ["new", "TextEncoder", ...]',
  TypeError: 'use ["new", "TypeError", ...]',
  Uint8Array: 'use ["new", "Uint8Array", ...]',
  WeakMap: 'use ["new", "WeakMap", ...]',
  WeakSet: 'use ["new", "WeakSet", ...]',
};

type ArityRange = readonly [number, number];

const IDENT_TOKEN_REGEX = /[A-Za-z_$][A-Za-z0-9_$]*/g;
const GENERIC_CALL_HEAD_REGEX = /^([A-Za-z_$][A-Za-z0-9_$.]*)<(.+)>$/;
const IMPORT_ALIAS_SPLIT_REGEX = /\s+as\s+/;
const LEADING_DOTS_REGEX = /^\.\.\./;
const TRAILING_OPT_REGEX = /\?$/;

const extractBoundNames = (raw: unknown): readonly string[] => {
  if (typeof raw === "string") {
    const cleaned = raw
      .replace(LEADING_DOTS_REGEX, "")
      .replace(TRAILING_OPT_REGEX, "");
    return cleaned.match(IDENT_TOKEN_REGEX) ?? [];
  }
  if (Array.isArray(raw) && raw.length > 0) {
    if (raw[0] === "destr" && Array.isArray(raw[2])) {
      return raw[2].flatMap(extractBoundNames);
    }
    if (typeof raw[0] === "string") {
      return extractBoundNames(raw[0]);
    }
  }
  return [];
};

const withBindings = (
  shadowed: ReadonlySet<string>,
  names: readonly string[]
): ReadonlySet<string> => {
  if (names.length === 0) {
    return shadowed;
  }
  const next = new Set(shadowed);
  for (const name of names) {
    next.add(name);
  }
  return next;
};

const paramArity = (params: readonly LionParamSpec[]): ArityRange => {
  let min = 0;
  let max = 0;
  for (let i = 0; i < params.length; i += 1) {
    const param = params[i];
    if (param === undefined) {
      continue;
    }
    const name = param[0];
    if (name.startsWith("...")) {
      max = Number.POSITIVE_INFINITY;
      continue;
    }
    if (Number.isFinite(max)) {
      max += 1;
    }
    if (!name.endsWith("?") && param.length < 3) {
      min = i + 1;
    }
  }
  return [min, max];
};

const formatArityRange = ([min, max]: ArityRange): string => {
  if (!Number.isFinite(max)) {
    return `${min}+`;
  }
  return min === max ? `${min}` : `${min}..${max}`;
};

const collectFunctionArities = (
  spec: LionModuleSpec,
  repoRoot?: string
): ReadonlyMap<string, ArityRange> => {
  const arities = new Map<string, ArityRange>();
  for (const fn of spec.functions) {
    arities.set(fn.name, paramArity(fn.params));
  }
  if (repoRoot === undefined) {
    return arities;
  }
  for (const imp of spec.imports ?? []) {
    if (imp.fromSpec === undefined) {
      continue;
    }
    const depAbs = join(repoRoot, imp.fromSpec);
    if (!existsSync(depAbs)) {
      continue;
    }
    const depSpec = JSON.parse(readFileSync(depAbs, "utf8")) as LionModuleSpec;
    const depFns = new Map(depSpec.functions.map((fn) => [fn.name, fn]));
    for (const rawName of imp.names ?? []) {
      const parts = rawName.split(IMPORT_ALIAS_SPLIT_REGEX);
      const sourceName = (parts[0] ?? "").trim();
      const localName = (parts[1] ?? sourceName).trim();
      const depFn = depFns.get(sourceName);
      if (depFn !== undefined && !arities.has(localName)) {
        arities.set(localName, paramArity(depFn.params));
      }
    }
  }
  return arities;
};

const collectDeclaredNames = (spec: LionModuleSpec): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const fn of spec.functions) {
    names.add(fn.name);
  }
  for (const c of spec.constants ?? []) {
    names.add(c.name);
  }
  for (const cls of spec.classes ?? []) {
    names.add(cls.name);
  }
  for (const imp of spec.imports ?? []) {
    for (const rawName of imp.names ?? []) {
      const parts = rawName.split(IMPORT_ALIAS_SPLIT_REGEX);
      const localName = (parts[1] ?? parts[0] ?? "").trim();
      if (localName.length > 0) {
        names.add(localName);
      }
    }
  }
  return names;
};

interface WalkContext {
  readonly arities: ReadonlyMap<string, ArityRange>;
  readonly declaredNames: ReadonlySet<string>;
  readonly errors: string[];
  readonly where: string;
}

const checkCallArity = (
  callee: string,
  args: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (shadowed.has(callee)) {
    return;
  }
  const range = ctx.arities.get(callee);
  if (range === undefined) {
    return;
  }
  const [min, max] = range;
  const hasSpread = args.some(
    (arg) => Array.isArray(arg) && (arg[0] === "spread" || arg[0] === "...")
  );
  const fixedCount = hasSpread
    ? args.filter(
        (arg) =>
          !(Array.isArray(arg) && (arg[0] === "spread" || arg[0] === "..."))
      ).length
    : args.length;
  const bad = hasSpread
    ? fixedCount > max
    : args.length < min || args.length > max;
  if (bad) {
    ctx.errors.push(
      `${ctx.where}: call to "${callee}" passes ${args.length} argument(s), but "${callee}" accepts ${formatArityRange(range)}`
    );
  }
};

const SKIP_SPEC_HEADS = new Set([
  "global",
  "null",
  "quote",
  "raw",
  "regex",
  "ts/bigint",
  "undefined",
]);

const bindingsFromDecl = (item: unknown): readonly string[] => {
  if (!Array.isArray(item) || item.length < 2) {
    return [];
  }
  if (item[0] === "define" || item[0] === "let") {
    return extractBoundNames(item[1]);
  }
  if (
    (item[0] === "define-destr" || item[0] === "let-destr") &&
    Array.isArray(item[2])
  ) {
    return item[2].flatMap(extractBoundNames);
  }
  return [];
};

const FUNCTION_BOUNDARY_HEADS = new Set([
  "effect/gen",
  "effect/gen-self",
  "lambda",
  "ts/async-lambda",
  "ts/fn",
  "ts/gen",
]);

const CONTROL_FLOW_HEADS = new Set(["break", "continue", "return"]);

const findDirectControlFlow = (expr: unknown): string | undefined => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return undefined;
  }
  const head = expr[0];
  if (typeof head === "string") {
    if (CONTROL_FLOW_HEADS.has(head)) {
      return head;
    }
    if (SKIP_SPEC_HEADS.has(head) || FUNCTION_BOUNDARY_HEADS.has(head)) {
      return undefined;
    }
  }
  for (let i = 1; i < expr.length; i += 1) {
    const nested = findDirectControlFlow(expr[i]);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
};

const checkNestedBeginInStmtPosition = (
  items: readonly unknown[],
  ctx: WalkContext
): void => {
  for (const item of items) {
    if (Array.isArray(item) && item[0] === "begin") {
      const flow = findDirectControlFlow(item);
      if (flow !== undefined) {
        ctx.errors.push(
          `${ctx.where}: nested ["begin", ...] in statement position compiles as an IIFE and captures/breaks "${flow}" (use ["block", ...] or pass statements directly)`
        );
      }
    }
  }
};

const walkSequential = (
  items: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  checkNestedBeginInStmtPosition(items, ctx);
  let current = shadowed;
  for (const item of items) {
    walkSpecExpr(item, current, ctx);
    current = withBindings(current, bindingsFromDecl(item));
  }
};

const walkObjectSpread = (
  entries: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) {
      continue;
    }
    const tag = entry[0];
    if (tag === "...") {
      walkSpecExpr(entry[1], shadowed, ctx);
    } else if (tag === "computed") {
      walkSpecExpr(entry[1], shadowed, ctx);
      walkSpecExpr(entry[2], shadowed, ctx);
    } else if (tag === "when" || tag === "unless") {
      walkSpecExpr(entry[1], shadowed, ctx);
      walkSpecExpr(entry[3], shadowed, ctx);
    } else {
      walkSpecExpr(entry[2], shadowed, ctx);
    }
  }
};

const walkBranches = (
  branches: readonly unknown[],
  skipLabel: string,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  for (const branch of branches) {
    if (Array.isArray(branch) && branch.length >= 2) {
      if (branch[0] !== skipLabel) {
        walkSpecExpr(branch[0], shadowed, ctx);
      }
      walkSpecExpr(branch[1], shadowed, ctx);
    }
  }
};

const walkSlice = (
  items: readonly unknown[],
  start: number,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  for (let i = start; i < items.length; i += 1) {
    walkSpecExpr(items[i], shadowed, ctx);
  }
};

type SpecialWalker = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
) => void;

const walkLambdaForm: SpecialWalker = (expr, shadowed, ctx) => {
  const rawParams = Array.isArray(expr[1]) ? expr[1] : [];
  const paramNames = rawParams.flatMap(extractBoundNames);
  walkSpecExpr(expr[2], withBindings(shadowed, paramNames), ctx);
};

const SPECIAL_WALKERS: Readonly<Record<string, SpecialWalker>> = {
  begin: (expr, shadowed, ctx) => walkSequential(expr.slice(1), shadowed, ctx),
  block: (expr, shadowed, ctx) => walkSequential(expr.slice(1), shadowed, ctx),
  cond: (expr, shadowed, ctx) =>
    walkBranches(expr.slice(1), "else", shadowed, ctx),
  define: (expr, shadowed, ctx) => walkSlice(expr, 2, shadowed, ctx),
  "define-destr": (expr, shadowed, ctx) => walkSlice(expr, 3, shadowed, ctx),
  "effect/gen": (expr, shadowed, ctx) =>
    walkSequential(expr.slice(1), shadowed, ctx),
  "effect/gen-self": (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx);
    walkSequential(expr.slice(2), shadowed, ctx);
  },
  for: (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx);
    const loopShadowed = withBindings(shadowed, bindingsFromDecl(expr[1]));
    walkSpecExpr(expr[2], loopShadowed, ctx);
    walkSpecExpr(expr[3], loopShadowed, ctx);
    walkSequential(expr.slice(4), loopShadowed, ctx);
  },
  "for-of": (expr, shadowed, ctx) => {
    walkSpecExpr(expr[2], shadowed, ctx);
    const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
    walkSequential(expr.slice(3), loopShadowed, ctx);
  },
  "for-range": (expr, shadowed, ctx) => {
    walkSpecExpr(expr[2], shadowed, ctx);
    walkSpecExpr(expr[3], shadowed, ctx);
    const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
    walkSequential(expr.slice(4), loopShadowed, ctx);
  },
  while: (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx);
    walkSequential(expr.slice(2), shadowed, ctx);
  },
  lambda: walkLambdaForm,
  let: (expr, shadowed, ctx) => walkSlice(expr, 2, shadowed, ctx),
  "let-destr": (expr, shadowed, ctx) => walkSlice(expr, 3, shadowed, ctx),
  "object/spread": (expr, shadowed, ctx) =>
    walkObjectSpread(expr.slice(1), shadowed, ctx),
  switch: (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx);
    walkBranches(expr.slice(2), "default", shadowed, ctx);
  },
  try: (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx);
    const catchShadowed = withBindings(shadowed, extractBoundNames(expr[2]));
    walkSpecExpr(expr[3], catchShadowed, ctx);
  },
  "ts/async-lambda": walkLambdaForm,
  "ts/fn": walkLambdaForm,
  "ts/gen": walkLambdaForm,
};

const walkCallForm = (
  head: string,
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const genericMatch = GENERIC_CALL_HEAD_REGEX.exec(head);
  if (Object.hasOwn(INVALID_OPERATOR_HINTS, head)) {
    ctx.errors.push(
      `${ctx.where}: invalid Lion spec operator "${head}" (${INVALID_OPERATOR_HINTS[head]})`
    );
  } else if ((head === "." || head === "?.") && expr.length !== 3) {
    ctx.errors.push(
      `${ctx.where}: "${head}" takes exactly 2 arguments (object, property), got ${expr.length - 1}`
    );
  } else if (head === "-" && expr.length === 2) {
    ctx.errors.push(
      `${ctx.where}: bare unary "-" is rejected in Lion specs (use ["number/subtract", 0, x] or a negative number literal)`
    );
  } else if (genericMatch !== null) {
    const [, fnName, typeArgs] = genericMatch;
    ctx.errors.push(
      `${ctx.where}: generic call head "${head}" is rejected by the self-hosted compiler (use ["ts/call-t", "${fnName}", "${typeArgs}", ...])`
    );
  } else if (
    Object.hasOwn(BARE_GLOBAL_HINTS, head) &&
    !shadowed.has(head) &&
    !ctx.declaredNames.has(head)
  ) {
    ctx.errors.push(
      `${ctx.where}: bare JS global "${head}" cannot be called directly in a Lion spec (${BARE_GLOBAL_HINTS[head]})`
    );
  }
  if (head === "ts/call" && typeof expr[1] === "string") {
    checkCallArity(expr[1], expr.slice(2), shadowed, ctx);
  } else if (head === "ts/call-t" && typeof expr[1] === "string") {
    checkCallArity(expr[1], expr.slice(3), shadowed, ctx);
  } else {
    checkCallArity(head, expr.slice(1), shadowed, ctx);
  }
};

const walkSpecExpr = (
  expr: unknown,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (!Array.isArray(expr)) {
    if (expr !== null && typeof expr === "object") {
      for (const value of Object.values(expr)) {
        walkSpecExpr(value, shadowed, ctx);
      }
    }
    return;
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (typeof head === "number" || typeof head === "boolean" || head === null) {
    ctx.errors.push(
      `${ctx.where}: raw array literal starting with ${JSON.stringify(head)} compiles as a function call in a Lion spec (use ["array/make", ...] or ["quote", ...])`
    );
    return;
  }
  if (typeof head === "string") {
    if (SKIP_SPEC_HEADS.has(head)) {
      return;
    }
    const special = SPECIAL_WALKERS[head];
    if (special !== undefined) {
      special(expr, shadowed, ctx);
      return;
    }
    walkCallForm(head, expr, shadowed, ctx);
  }
  walkSlice(expr, 1, shadowed, ctx);
};

/** Validates spec expressions for disallowed operator heads, bare JS global heads, and call-arity mismatches before compiling TypeScript. */
export const validateSpecExpressions = (
  spec: LionModuleSpec,
  repoRoot?: string
): readonly string[] => {
  const errors: string[] = [];
  const arities = collectFunctionArities(spec, repoRoot);
  const declaredNames = collectDeclaredNames(spec);
  for (const fn of spec.functions) {
    const paramNames = fn.params.flatMap(extractBoundNames);
    walkSpecExpr(fn.body, new Set(paramNames), {
      arities,
      declaredNames,
      errors,
      where: `function ${fn.name}`,
    });
  }
  for (const c of spec.constants ?? []) {
    walkSpecExpr(c.value, new Set(), {
      arities,
      declaredNames,
      errors,
      where: `constant ${c.name}`,
    });
  }
  for (const cls of spec.classes ?? []) {
    for (const field of cls.fields ?? []) {
      if (field.init !== undefined) {
        walkSpecExpr(field.init, new Set(), {
          arities,
          declaredNames,
          errors,
          where: `field ${cls.name}.${field.name}`,
        });
      }
    }
    for (const m of cls.methods ?? []) {
      const paramNames = m.params.flatMap(extractBoundNames);
      walkSpecExpr(m.body, new Set(paramNames), {
        arities,
        declaredNames,
        errors,
        where: `method ${cls.name}.${m.name}`,
      });
    }
  }
  return errors;
};

const isPropertyOrMemberName = (node: ts.Identifier): boolean => {
  const parent = node.parent;
  if (parent === undefined) {
    return false;
  }
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isMethodSignature(parent) && parent.name === node) ||
    (ts.isGetAccessorDeclaration(parent) && parent.name === node) ||
    (ts.isSetAccessorDeclaration(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node)
  );
};

const findStrictModeAsyncYieldErrors = (
  sf: ts.SourceFile,
  target: string
): readonly string[] => {
  const errors: string[] = [];
  const visit = (node: ts.Node, inGenerator: boolean, inAsync: boolean) => {
    if (ts.isFunctionLike(node)) {
      const nextGen =
        "asteriskToken" in node && node.asteriskToken !== undefined;
      const nextAsync =
        ts
          .getModifiers(node as ts.HasModifiers)
          ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      ts.forEachChild(node, (child) => visit(child, nextGen, nextAsync));
      return;
    }
    if (
      !inGenerator &&
      (ts.isYieldExpression(node) ||
        (ts.isIdentifier(node) &&
          node.text === "yield" &&
          !isPropertyOrMemberName(node)))
    ) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      errors.push(
        `${target}:${line}: strict-mode error: "yield" cannot be used outside a generator function`
      );
    } else if (!inAsync && ts.isAwaitExpression(node)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      errors.push(
        `${target}:${line}: strict-mode error: "await" cannot be used outside an async function`
      );
    }
    ts.forEachChild(node, (child) => visit(child, inGenerator, inAsync));
  };
  visit(sf, false, false);
  return errors;
};

interface BunTranspilerCtor {
  new (options: {
    readonly loader: "ts";
  }): {
    readonly transformSync: (source: string) => string;
  };
}

/** Runs `Bun.Transpiler.transformSync` when executing under Bun to catch strict-mode transpile errors. */
const transpileCheckBun = (code: string, target: string): readonly string[] => {
  const bunRuntime = (
    globalThis as {
      readonly Bun?: { readonly Transpiler?: BunTranspilerCtor };
    }
  ).Bun;
  const Transpiler = bunRuntime?.Transpiler;
  if (typeof Transpiler !== "function") {
    return [];
  }
  try {
    const transpiler = new Transpiler({ loader: "ts" });
    transpiler.transformSync(code);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [`${target}: transpile error: ${message}`];
  }
};

/** Parses and transpiles emitted TypeScript, returning syntax/strict-mode diagnostics so broken code is never written. */
export const validateEmittedTypeScript = (
  code: string,
  target: string
): readonly string[] => {
  const sf = ts.createSourceFile(
    target,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  ) as ts.SourceFile & { readonly parseDiagnostics?: readonly ts.Diagnostic[] };
  const parseDiags = (sf.parseDiagnostics ?? []).map((d) => {
    const pos =
      d.start === undefined
        ? ""
        : `:${sf.getLineAndCharacterOfPosition(d.start).line + 1}`;
    const msg = ts.flattenDiagnosticMessageText(d.messageText, " ");
    return `${target}${pos}: syntax error: ${msg}`;
  });
  if (parseDiags.length > 0) {
    return parseDiags;
  }
  const strictDiags = findStrictModeAsyncYieldErrors(sf, target);
  if (strictDiags.length > 0) {
    return strictDiags;
  }
  return transpileCheckBun(code, target);
};

const checkCoreComplexityCeiling = (
  code: string,
  target: string
): readonly string[] => {
  if (!target.startsWith("packages/core/src/")) {
    return [];
  }
  const metrics = measureSource(target, code);
  if (metrics.worst.cyclomatic > CORE_COMPLEXITY_CEILING) {
    return [
      `${target}: function "${metrics.worst.name}" has cyclomatic complexity ${metrics.worst.cyclomatic} (ceiling ${CORE_COMPLEXITY_CEILING})`,
    ];
  }
  return [];
};

const normalizeTrailingNewline = (raw: string): string =>
  raw.endsWith("\n") ? raw : `${raw}\n`;

const firstDiffLine = (a: string, b: string): number => {
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const len = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < len; i += 1) {
    if (aLines[i] !== bLines[i]) {
      return i + 1;
    }
  }
  return 1;
};

const checkStage0Parity = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[],
  stage1Code: string
): readonly string[] => {
  if (specRelPath === "specs/lion-compiler.lion.json") {
    return [];
  }
  try {
    const stage0Code = normalizeTrailingNewline(
      emitStage0Raw(spec, specRelPath, theorems)
    );
    if (stage0Code !== stage1Code) {
      const line = firstDiffLine(stage1Code, stage0Code);
      return [
        `${spec.target}:${line}: Stage-0 parity mismatch (Stage-0/Stage-1 compiler output mismatch for ${specRelPath}; run \`bun run extract --bootstrap\` to inspect)`,
      ];
    }
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [`${spec.target}: Stage-0 parity error: ${message}`];
  }
};

/** Emits a complete TypeScript module deterministically in-process using Lion's self-hosted compiler. */
export const emitModuleTs = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[]
): string =>
  normalizeTrailingNewline(
    emitSelfHostedRaw(
      spec as unknown as Record<string, unknown>,
      specRelPath,
      theorems as unknown as readonly Record<string, unknown>[]
    )
  );

const definitionsForSpec = (spec: LionModuleSpec): readonly unknown[] => {
  const fnDefs = spec.functions
    .filter((fn) => fn.runtimeOnly !== true)
    .map((fn) => [
      "define",
      fn.name,
      [
        "lambda",
        fn.params.map(([p]) => (p.endsWith("?") ? p.slice(0, -1) : p)),
        fn.body,
      ],
    ]);
  const constDefs = (spec.constants ?? [])
    .filter((c) => c.runtimeOnly !== true)
    .map((c) => ["define", c.name, c.value]);
  return [...fnDefs, ...constDefs];
};

const collectSpecDefinitions = (
  spec: LionModuleSpec,
  repoRoot: string | undefined,
  seen: Set<string>
): readonly unknown[] => {
  const defs: unknown[] = [];
  for (const imp of spec.imports ?? []) {
    if (imp.lionAliases !== undefined) {
      for (const [localName, lionName] of Object.entries(imp.lionAliases)) {
        defs.push(["define", localName, lionName]);
      }
    }
    if (
      repoRoot !== undefined &&
      imp.fromSpec !== undefined &&
      !seen.has(imp.fromSpec)
    ) {
      seen.add(imp.fromSpec);
      const depAbs = join(repoRoot, imp.fromSpec);
      const depSpec = JSON.parse(
        readFileSync(depAbs, "utf8")
      ) as LionModuleSpec;
      defs.push(...collectSpecDefinitions(depSpec, repoRoot, seen));
    }
  }
  defs.push(...definitionsForSpec(spec));
  return defs;
};

const verifySingleTheorem = (
  lion: Lion,
  db: unknown,
  definitions: readonly unknown[],
  theorem: LionTheoremSpec
): Effect.Effect<TheoremVerificationSummary> =>
  Effect.gen(function* () {
    const kind = theorem.kind ?? "prove";
    let proveExpr: unknown;
    if (kind === "prove") {
      proveExpr = ["proof/prove", theorem.goal];
    } else if (kind === "invariant") {
      proveExpr = ["proof/invariant", theorem.spec];
    } else {
      proveExpr = ["proof/calc", theorem.spec];
    }

    const program = [
      "begin",
      ...definitions,
      ["define", "__thm_res", proveExpr],
      {
        proved: ["object/get", "__thm_res", "proved"],
        valid: [
          "cond",
          [
            ["value/equals?", ["object/get", "__thm_res", "proved"], true],
            ["proof/valid?", ["object/get", "__thm_res", "proof"]],
          ],
          ["else", false],
        ],
      },
    ];

    const outcome = yield* evaluate(lion, program, { database: db });
    if (!outcome.ok) {
      return {
        error: outcome.error,
        kind,
        name: theorem.name,
        proofValid: false,
        proved: false,
      };
    }
    const rec = outcome.value as {
      readonly proved?: unknown;
      readonly valid?: unknown;
    };
    return {
      kind,
      name: theorem.name,
      proofValid: rec.valid === true,
      proved: rec.proved === true,
    };
  });

const specTierOf = (
  spec: LionModuleSpec
): "verified-kernel" | "compiled-module" => {
  const tier = (spec as { readonly tier?: unknown }).tier;
  if (tier === "verified-kernel" || tier === "compiled-module") {
    return tier;
  }
  return spec.functions.some((fn) => fn.runtimeOnly === true)
    ? "compiled-module"
    : "verified-kernel";
};

/**
 * Verifies every theorem in `spec` using Lion's prover + trusted `proof/valid?`
 * kernel, and emits TypeScript code only when all declared theorems pass.
 */
export const verifyAndExtractSpec = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  repoRoot?: string
): Effect.Effect<ExtractionResult> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    const definitions = collectSpecDefinitions(
      spec,
      repoRoot,
      new Set([specRelPath])
    );

    const theorems: TheoremVerificationSummary[] = [];
    for (const theorem of spec.theorems) {
      theorems.push(yield* verifySingleTheorem(lion, db, definitions, theorem));
    }

    const tier = specTierOf(spec);
    const hasRuntimeOnly = spec.functions.some((fn) => fn.runtimeOnly === true);
    const theoremRequirementMet =
      tier === "compiled-module"
        ? theorems.every((t) => t.proved && t.proofValid)
        : !hasRuntimeOnly &&
          theorems.length > 0 &&
          theorems.every((t) => t.proved && t.proofValid);

    if (!theoremRequirementMet) {
      return {
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    const specErrors = validateSpecExpressions(spec, repoRoot);
    if (specErrors.length > 0) {
      return {
        diagnostics: specErrors,
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    let code: string;
    try {
      code = emitModuleTs(spec, specRelPath, theorems);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        diagnostics: [`${spec.target}: compiler error: ${message}`],
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }
    const syntaxErrors = validateEmittedTypeScript(code, spec.target);
    const complexityErrors =
      syntaxErrors.length === 0
        ? checkCoreComplexityCeiling(code, spec.target)
        : [];
    const parityErrors =
      syntaxErrors.length === 0
        ? checkStage0Parity(spec, specRelPath, theorems, code)
        : [];
    const diagnostics = [...parityErrors, ...syntaxErrors, ...complexityErrors];
    if (diagnostics.length > 0) {
      return {
        diagnostics,
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    return {
      code,
      module: spec.module,
      ok: true,
      specPath: specRelPath,
      target: spec.target,
      theorems,
    };
  });

/** Discovers all `specs/*.lion.json` files in sorted order. */
export const listSpecFiles = (repoRoot: string): readonly string[] => {
  const dir = join(repoRoot, "specs");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith(".lion.json"))
    .sort()
    .map((name) => join(dir, name));
};

const COMPILER_FILES = new Set([
  "specs/lion-compiler.lion.json",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts.ts",
]);

const gitLinesSafe = (repoRoot: string, args: readonly string[]): string[] => {
  try {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" })
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  } catch {
    return [];
  }
};

const gitChangedFiles = (repoRoot: string): Set<string> =>
  new Set([
    ...gitLinesSafe(repoRoot, ["diff", "--name-only", "HEAD"]),
    ...gitLinesSafe(repoRoot, ["diff", "--cached", "--name-only"]),
    ...gitLinesSafe(repoRoot, ["ls-files", "--others", "--exclude-standard"]),
  ]);

const detectLiveMergeSets = (repoRoot: string): MergeFileSets | undefined => {
  const mergeHead = gitLinesSafe(repoRoot, [
    "rev-parse",
    "--verify",
    "-q",
    "MERGE_HEAD",
  ])[0];
  if (mergeHead === undefined || mergeHead.length === 0) {
    return undefined;
  }
  const mergeBase = gitLinesSafe(repoRoot, [
    "merge-base",
    "HEAD",
    mergeHead,
  ])[0];
  if (mergeBase === undefined || mergeBase.length === 0) {
    return undefined;
  }
  return classifyMergeFiles({
    headToWt: gitLinesSafe(repoRoot, ["diff", "--name-only", "HEAD"]),
    mergeBaseToHead: gitLinesSafe(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      "HEAD",
    ]),
    mergeBaseToMergeHead: gitLinesSafe(repoRoot, [
      "diff",
      "--name-only",
      mergeBase,
      mergeHead,
    ]),
    mergeHeadToWt: gitLinesSafe(repoRoot, ["diff", "--name-only", mergeHead]),
    untracked: gitLinesSafe(repoRoot, [
      "ls-files",
      "--others",
      "--exclude-standard",
    ]),
  });
};

const indexSpecGraph = (repoRoot: string, allSpecs: readonly string[]) => {
  const targetToSpec = new Map<string, string>();
  const dependents = new Map<string, string[]>();
  for (const absPath of allSpecs) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    targetToSpec.set(spec.target, relPath);
    for (const imp of spec.imports ?? []) {
      if (imp.fromSpec !== undefined) {
        const list = dependents.get(imp.fromSpec) ?? [];
        list.push(relPath);
        dependents.set(imp.fromSpec, list);
      }
    }
  }
  return { dependents, targetToSpec };
};

const specsTouchedByFiles = (
  files: readonly string[],
  targetToSpec: ReadonlyMap<string, string>
): string[] => {
  const specs = new Set<string>();
  for (const file of files) {
    if (file.startsWith("specs/") && file.endsWith(".lion.json")) {
      specs.add(file);
    }
    const specForTarget = targetToSpec.get(file);
    if (specForTarget !== undefined) {
      specs.add(specForTarget);
    }
  }
  return [...specs];
};

const expandSpecDependents = (
  seedSpecs: readonly string[],
  dependents: ReadonlyMap<string, readonly string[]>
): Set<string> => {
  const selected = new Set<string>();
  const queue: string[] = [];
  const add = (relSpec: string) => {
    if (!selected.has(relSpec)) {
      selected.add(relSpec);
      queue.push(relSpec);
    }
  };
  for (const spec of seedSpecs) {
    add(spec);
  }
  while (queue.length > 0) {
    const current = queue.shift();
    for (const dep of current === undefined
      ? []
      : (dependents.get(current) ?? [])) {
      add(dep);
    }
  }
  return selected;
};

/**
 * Sound 3-way spec selection for a live 2-parent merge commit:
 * - If `conflict` touches a compiler file, verifies every spec.
 * - Otherwise seeds with `conflict` specs/targets, plus `other` specs if `head`
 *   touched a compiler file, `head` specs if `other` touched a compiler file,
 *   and both sides' specs when both `head` and `other` touched specs — then
 *   closes under transitive `fromSpec` dependents.
 * Specs/compiler edits present on only one already-verified parent (with zero
 * conflicts and zero spec/compiler changes on the opposite parent) return `[]`.
 */
export const selectMergeSpecFiles = (input: {
  readonly allRelSpecs: readonly string[];
  readonly compilerFiles?: ReadonlySet<string>;
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly sets: MergeFileSets;
  readonly targetToSpec: ReadonlyMap<string, string>;
}): string[] => {
  const compiler = input.compilerFiles ?? COMPILER_FILES;
  if (input.sets.conflict.some((f) => compiler.has(f))) {
    return [...input.allRelSpecs];
  }
  const headSpecs = specsTouchedByFiles(input.sets.head, input.targetToSpec);
  const otherSpecs = specsTouchedByFiles(input.sets.other, input.targetToSpec);
  const headCompiler = input.sets.head.some((f) => compiler.has(f));
  const otherCompiler = input.sets.other.some((f) => compiler.has(f));

  const seeds = new Set<string>(
    specsTouchedByFiles(input.sets.conflict, input.targetToSpec)
  );
  if (headCompiler) {
    for (const spec of otherSpecs) {
      seeds.add(spec);
    }
  }
  if (otherCompiler) {
    for (const spec of headSpecs) {
      seeds.add(spec);
    }
  }
  if (headSpecs.length > 0 && otherSpecs.length > 0) {
    for (const spec of headSpecs) {
      seeds.add(spec);
    }
    for (const spec of otherSpecs) {
      seeds.add(spec);
    }
  }
  if (seeds.size === 0) {
    return [];
  }
  const selected = expandSpecDependents([...seeds], input.dependents);
  return input.allRelSpecs.filter((rel) => selected.has(rel));
};

/**
 * Lists `specs/*.lion.json` files affected by working-tree changes (including
 * staged, unstaged, untracked changes, generated targets edited directly, and
 * transitive `fromSpec` dependents). During a live 2-parent merge (`MERGE_HEAD`),
 * delegates to `selectMergeSpecFiles()` so already-verified `MERGE_HEAD`-only
 * specs and compiler edits are not redundantly re-verified.
 */
export const listChangedSpecFiles = (repoRoot: string): readonly string[] => {
  const allSpecs = listSpecFiles(repoRoot);
  const { dependents, targetToSpec } = indexSpecGraph(repoRoot, allSpecs);
  const mergeSets = detectLiveMergeSets(repoRoot);
  if (mergeSets !== undefined) {
    const allRelSpecs = allSpecs.map((abs) =>
      relative(repoRoot, abs).replaceAll("\\", "/")
    );
    const selected = new Set(
      selectMergeSpecFiles({
        allRelSpecs,
        dependents,
        sets: mergeSets,
        targetToSpec,
      })
    );
    return allSpecs.filter((abs) =>
      selected.has(relative(repoRoot, abs).replaceAll("\\", "/"))
    );
  }

  const changedFiles = gitChangedFiles(repoRoot);
  if ([...changedFiles].some((f) => COMPILER_FILES.has(f))) {
    return allSpecs;
  }
  const seeds = specsTouchedByFiles([...changedFiles], targetToSpec);
  const selected = expandSpecDependents(seeds, dependents);
  return allSpecs.filter((abs) =>
    selected.has(relative(repoRoot, abs).replaceAll("\\", "/"))
  );
};

const applyExtractedOutput = (
  repoRoot: string,
  target: string,
  code: string,
  checkOnly: boolean,
  drift: string[]
): void => {
  const targetAbs = join(repoRoot, target);
  if (!checkOnly) {
    const tmpAbs = `${targetAbs}.tmp.${process.pid}`;
    writeFileSync(tmpAbs, code, "utf8");
    renameSync(tmpAbs, targetAbs);
    return;
  }
  const existing = existsSync(targetAbs) ? readFileSync(targetAbs, "utf8") : "";
  if (existing !== code) {
    drift.push(target);
  }
};

/** Loads, verifies, and either checks or writes the selected (or all) `specs/*.lion.json` targets. */
export const runAllExtractions = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean,
  specFiles?: readonly string[]
): Effect.Effect<{
  readonly drift: readonly string[];
  readonly ok: boolean;
  readonly results: readonly ExtractionResult[];
}> =>
  Effect.gen(function* () {
    const results: ExtractionResult[] = [];
    const drift: string[] = [];
    const pendingWrites: { readonly code: string; readonly target: string }[] =
      [];
    const files = specFiles ?? listSpecFiles(repoRoot);

    for (const absPath of files) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      results.push(res);
      if (res.ok && res.code !== undefined) {
        if (checkOnly) {
          applyExtractedOutput(repoRoot, spec.target, res.code, true, drift);
        } else {
          pendingWrites.push({ code: res.code, target: spec.target });
        }
      }
    }

    const allOk = results.every((r) => r.ok);
    if (!checkOnly && allOk) {
      for (const write of pendingWrites) {
        applyExtractedOutput(repoRoot, write.target, write.code, false, drift);
      }
    }

    return {
      drift,
      ok: allOk && drift.length === 0,
      results,
    };
  });

/**
 * Verifies the 3-stage self-hosting bootstrap fixed point:
 * - Stage 1 (lion-compiler.ts, compiled from specs/lion-compiler.lion.json)
 *   recompiles specs/lion-compiler.lion.json -> Stage 2; asserts Stage 1 === Stage 2 byte-for-byte.
 * - Stage 1 compiles every spec in specs/*.lion.json identically to Stage 0 (extract-ts-core.ts).
 */
export const verifyBootstrapFixedPoint = (
  lion: Lion,
  repoRoot: string
): Effect.Effect<BootstrapReport> =>
  Effect.gen(function* () {
    const mismatchedSpecs: string[] = [];
    let theoremCount = 0;
    let selfFixedPoint = false;
    let stage1Bytes = 0;
    let stage2Bytes = 0;
    const files = listSpecFiles(repoRoot);

    for (const absPath of files) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      if (!res.ok || res.code === undefined) {
        mismatchedSpecs.push(`${relPath} (verification failed)`);
        continue;
      }
      theoremCount += res.theorems.length;
      const stage0Code = normalizeTrailingNewline(
        emitStage0Raw(spec, relPath, res.theorems)
      );
      if (res.code !== stage0Code) {
        mismatchedSpecs.push(relPath);
      }
      if (relPath === "specs/lion-compiler.lion.json") {
        const stage1OnDisk = readFileSync(join(repoRoot, spec.target), "utf8");
        stage1Bytes = Buffer.byteLength(stage1OnDisk, "utf8");
        stage2Bytes = Buffer.byteLength(res.code, "utf8");
        selfFixedPoint = stage1OnDisk === res.code;
      }
    }

    const allSpecsMatchStage0 = mismatchedSpecs.length === 0;
    return {
      allSpecsMatchStage0,
      mismatchedSpecs,
      ok: selfFixedPoint && allSpecsMatchStage0 && files.length > 0,
      selfFixedPoint,
      specCount: files.length,
      stage1Bytes,
      stage2Bytes,
      theoremCount,
    };
  });
