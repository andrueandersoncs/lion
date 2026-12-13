import { Effect } from "effect";
import {
  type Environment,
  type HoleRuntimeCollector,
  UNASSIGNED,
} from "@/evaluation/environment";
import { type RunOptions, run } from "@/evaluation/evaluate";
import {
  canLowerSubexpression,
  classifyExplicitHoleKind,
  computeCompletionPct,
  type HoleExpectedType,
  type HoleKind,
  inferExpectedTypeForOperator,
  inferReturnTypeForOperator,
  normalizeExpectedType,
  shouldBlockProofWithHoles,
} from "@/evaluation/hole-kernel";
import {
  cloneLogicLoweringState,
  createLogicLoweringState,
  finalizeBlockedLinks,
  LOGIC_FORM_HEADS,
  type LogicLoweringHost,
  type LogicLoweringState,
  lowerBareLogicGoal,
  lowerLogicFormWithSemantics,
  lowerProofFormWithLogic,
  preScanLogicProgram,
} from "@/evaluation/incomplete-logic";
import { readJson, writeJson } from "@/evaluation/reading";
import { isPlainObject, show } from "@/logic/terms";

export interface TypedHoleClosure {
  readonly __lion_hole__: true;
  readonly dependsOn: readonly string[];
  readonly expectedSchema?: string;
  readonly expectedType: HoleExpectedType;
  readonly id: string;
  readonly kind: HoleKind;
  readonly label: string;
  readonly meta?: unknown;
  readonly pointer: string;
  readonly reason: string;
  readonly scopeBindings: Readonly<Record<string, string>>;
  readonly sourcePreview: string;
}

export interface HoleLoweringResult {
  readonly blockedRelations: readonly string[];
  readonly completeCount: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly loweredAst: unknown;
  readonly truncated: boolean;
}

export interface IncompleteEvalOptions {
  readonly database?: RunOptions["database"];
  readonly invalidPointers?: Readonly<Record<string, string>>;
  readonly limits?: RunOptions["limits"];
  readonly maxMembranes?: number;
  readonly onTopEnvironment?: (top: Environment) => void;
  readonly permissions?: RunOptions["permissions"];
}

export interface IncompleteEvalReport {
  readonly blockedRelations: readonly string[];
  readonly complete: boolean;
  readonly completeCount: number;
  readonly completionPct: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly liveBindings: Readonly<Record<string, string>>;
  readonly mode: "incomplete-core";
  readonly partialResult: unknown;
  readonly truncated: boolean;
}

interface LowerContext {
  completeCount: number;
  readonly holeBindings: Record<string, string>;
  readonly holes: TypedHoleClosure[];
  readonly invalidPointers: Readonly<Record<string, string>>;
  readonly logic: LogicLoweringState;
  readonly maxMembranes: number;
  truncated: boolean;
}

interface LowerStep {
  readonly expr: unknown;
  readonly holeId: string | null;
}

interface ExplicitHoleMeta {
  readonly expectedSchema?: string;
  readonly expectedType: HoleExpectedType;
  readonly kind: HoleKind;
  readonly label: string;
  readonly meta?: unknown;
  readonly reason: string;
}

type RunOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly error: unknown; readonly ok: false };

export const DEFAULT_MAX_MEMBRANES: number = 32;

export const isTypedHoleValue = (value: unknown): value is TypedHoleClosure =>
  isPlainObject(value) &&
  value.__lion_hole__ === true &&
  typeof value.id === "string";

export const hasActiveHoles = (
  report: Pick<IncompleteEvalReport, "holes">
): boolean => shouldBlockProofWithHoles(report.holes.length);

const escapePointerSegment = (seg: string): string =>
  seg.replaceAll("~", "~0").replaceAll("/", "~1");

const truncateText = (text: string, maxLen: number): string =>
  text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;

const safeSourcePreview = (value: unknown): string => {
  try {
    const raw = Effect.runSync(writeJson(value));
    return truncateText(typeof raw === "string" ? raw : "null", 72);
  } catch (_err) {
    return "<expr>";
  }
};

export const formatHolePreviewValue = (value: unknown): string => {
  if (isTypedHoleValue(value)) {
    return `?${value.label} : ${value.expectedType}`;
  }
  if (typeof value === "string") {
    return truncateText(JSON.stringify(value), 56);
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return String(value);
  }
  return safeSourcePreview(value);
};

const formatRuntimeError = (err: unknown): string => {
  if (err instanceof Error) {
    return truncateText(err.message || err.name || "Runtime error", 120);
  }
  return truncateText(String(err), 120);
};

export const describeExtractedHole = (
  node: unknown,
  pointer: string
): {
  readonly kind: "hole" | "pending" | "conflict";
  readonly meta: unknown;
  readonly name: string;
  readonly pointer: string;
  readonly schema: unknown;
} | null => {
  if (!isExplicitHoleExpr(node)) {
    return null;
  }
  const meta = extractExplicitHoleMeta(node, "unknown");
  const kind: "hole" | "pending" | "conflict" =
    meta.kind === "pending"
      ? "pending"
      : meta.kind === "conflict"
        ? "conflict"
        : "hole";
  const schema = node[2] ?? null;
  const rawMeta = node[3] ?? null;
  return { kind, meta: rawMeta, name: meta.label, pointer, schema };
};

export const isExplicitHoleExpr = (expr: unknown): expr is readonly unknown[] =>
  Array.isArray(expr) && expr.length > 0 && expr[0] === "func/hole";

const holeReason = (tag: string, detail: string): string =>
  [tag, detail].join(": ");

const extractExplicitHoleMeta = (
  expr: readonly unknown[],
  fallbackType: HoleExpectedType
): ExplicitHoleMeta => {
  const rawName = expr[1];
  const rawType = expr[2];
  const rawMeta = expr.length > 3 ? expr[3] : undefined;
  const label =
    typeof rawName === "string" && rawName.trim().length > 0
      ? rawName.trim()
      : "hole";
  const schemaText =
    typeof rawType === "string"
      ? rawType
      : rawType !== undefined && rawType !== null
        ? safeSourcePreview(rawType)
        : undefined;
  const expectedType =
    typeof rawType === "string" ? normalizeExpectedType(rawType) : fallbackType;
  return {
    ...(schemaText === undefined ? {} : { expectedSchema: schemaText }),
    expectedType,
    kind: classifyExplicitHoleKind(label),
    label,
    ...(rawMeta === undefined ? {} : { meta: rawMeta }),
    reason: holeReason("empty", expectedType),
  };
};

const registerHole = (
  ctx: LowerContext,
  kind: HoleKind,
  label: string,
  pointer: string,
  expectedType: HoleExpectedType,
  reason: string,
  source: unknown,
  dependsOn: readonly string[],
  expectedSchema?: string,
  meta?: unknown
): TypedHoleClosure | null => {
  if (!canLowerSubexpression(ctx.holes.length, ctx.maxMembranes)) {
    ctx.truncated = true;
    return null;
  }
  const id = `hole-${ctx.holes.length + 1}`;
  const closure: TypedHoleClosure = {
    __lion_hole__: true,
    dependsOn,
    ...(expectedSchema === undefined ? {} : { expectedSchema }),
    expectedType,
    id,
    kind,
    label,
    ...(meta === undefined ? {} : { meta }),
    pointer,
    reason,
    scopeBindings: {},
    sourcePreview: safeSourcePreview(source),
  };
  ctx.holes.push(closure);
  return closure;
};

const wrapHoleStep = (
  closure: TypedHoleClosure | null,
  fallbackExpr: unknown
): LowerStep =>
  closure === null
    ? { expr: fallbackExpr, holeId: null }
    : { expr: ["quote", closure], holeId: closure.id };

const makeLogicHost = (ctx: LowerContext): LogicLoweringHost => ({
  extractExplicitHoleMeta,
  getHoleBinding: (name) => ctx.holeBindings[name],
  getInvalidPointer: (pointer) => ctx.invalidPointers[pointer],
  incrementCompleteCount: () => {
    ctx.completeCount += 1;
  },
  isExplicitHoleExpr,
  registerHole: (
    kind,
    label,
    pointer,
    expectedType,
    reason,
    source,
    dependsOn,
    expectedSchema,
    meta
  ) =>
    registerHole(
      ctx,
      kind,
      label,
      pointer,
      expectedType,
      reason,
      source,
      dependsOn,
      expectedSchema,
      meta
    ),
  wrapHoleStep: (closure, fallbackExpr) =>
    wrapHoleStep(closure as TypedHoleClosure | null, fallbackExpr),
});

const lowerRecordExpr = (
  record: Readonly<Record<string, unknown>>,
  pointer: string,
  ctx: LowerContext
): LowerStep => {
  const out: Record<string, unknown> = {} as Record<string, unknown>;
  let cleanFields = 0;
  for (const __item1 of Object.entries(record)) {
    const key = __item1[0];
    const val = __item1[1];
    const step = lowerNode(
      val,
      `${pointer}/${escapePointerSegment(key)}`,
      "unknown",
      ctx
    );
    out[key] = step.expr;
    if (step.holeId === null) {
      cleanFields += 1;
    }
  }
  if (cleanFields > 0 || Object.keys(record).length === 0) {
    ctx.completeCount += 1;
  }
  return { expr: out, holeId: null };
};

const lowerBeginExpr = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  const out: unknown[] = ["begin"];
  let lastHoleId: string | null = null;
  for (let i = 1; i < items.length; i += 1) {
    const isLast = i === items.length - 1;
    const step = lowerNode(
      items[i],
      `${pointer}/${i}`,
      isLast ? expectedType : "unknown",
      ctx
    );
    out.push(step.expr);
    if (isLast) {
      lastHoleId = step.holeId;
    }
  }
  return { expr: out, holeId: lastHoleId };
};

const lowerDefineExpr = (
  items: readonly unknown[],
  pointer: string,
  ctx: LowerContext
): LowerStep => {
  if (items.length !== 3 || typeof items[1] !== "string") {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "define",
      pointer,
      "unknown",
      holeReason("malformed", "define"),
      items,
      []
    );
    return wrapHoleStep(h, items);
  }
  const varName = items[1];
  const rhs = lowerNode(items[2], `${pointer}/2`, "unknown", ctx);
  if (rhs.holeId === null) {
    ctx.completeCount += 1;
  } else {
    ctx.holeBindings[varName] = rhs.holeId;
  }
  return { expr: ["define", varName, rhs.expr], holeId: null };
};

const lowerCondExpr = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  const out: unknown[] = ["cond"];
  const blockedIds: string[] = [] as string[];
  for (let i = 1; i < items.length; i += 1) {
    const clause = items[i];
    if (!Array.isArray(clause) || clause.length !== 2) {
      const h = registerHole(
        ctx,
        "non_empty_error",
        "cond-clause",
        `${pointer}/${i}`,
        expectedType,
        holeReason("malformed", "cond"),
        clause,
        []
      );
      if (h !== null) {
        blockedIds.push(h.id);
      }
      continue;
    }
    const test = clause[0];
    const body = clause[1];
    if (test === "else") {
      const bodyStep = lowerNode(body, `${pointer}/${i}/1`, expectedType, ctx);
      out.push(["else", bodyStep.expr]);
      continue;
    }
    const testStep = lowerNode(test, `${pointer}/${i}/0`, "boolean", ctx);
    const bodyStep = lowerNode(body, `${pointer}/${i}/1`, expectedType, ctx);
    if (testStep.holeId === null) {
      out.push([testStep.expr, bodyStep.expr]);
    } else {
      blockedIds.push(testStep.holeId);
    }
  }
  if (blockedIds.length > 0) {
    const prop = registerHole(
      ctx,
      "propagated",
      "cond",
      pointer,
      expectedType,
      holeReason("propagated", "cond"),
      items,
      blockedIds
    );
    return wrapHoleStep(prop, items);
  }
  ctx.completeCount += 1;
  return { expr: out, holeId: null };
};

const lowerMatchExpr = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  if (items.length < 3) {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "match",
      pointer,
      expectedType,
      holeReason("malformed", "match"),
      items,
      []
    );
    return wrapHoleStep(h, items);
  }
  const subj = lowerNode(items[1], `${pointer}/1`, "unknown", ctx);
  if (subj.holeId !== null) {
    const prop = registerHole(
      ctx,
      "propagated",
      "match",
      pointer,
      expectedType,
      holeReason("propagated", "match"),
      items,
      [subj.holeId]
    );
    return wrapHoleStep(prop, items);
  }
  const out: unknown[] = ["match", subj.expr];
  for (let i = 2; i < items.length; i += 1) {
    const clause = items[i];
    if (Array.isArray(clause) && clause.length === 2) {
      const bodyStep = lowerNode(
        clause[1],
        `${pointer}/${i}/1`,
        expectedType,
        ctx
      );
      out.push([clause[0], bodyStep.expr]);
    } else {
      out.push(clause);
    }
  }
  ctx.completeCount += 1;
  return { expr: out, holeId: null };
};

const lowerAssumingForm = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  if (items.length < 3) {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "assuming",
      pointer,
      expectedType,
      holeReason("malformed", "assuming"),
      items,
      []
    );
    return wrapHoleStep(h, items);
  }
  const scopedLogic = cloneLogicLoweringState(ctx.logic);
  preScanLogicProgram(
    ["begin", ...items.slice(1)],
    scopedLogic,
    isExplicitHoleExpr,
    new Set(Object.keys(ctx.holeBindings))
  );
  const scopedCtx: LowerContext = {
    completeCount: ctx.completeCount,
    holeBindings: { ...ctx.holeBindings },
    holes: ctx.holes,
    invalidPointers: ctx.invalidPointers,
    logic: scopedLogic,
    maxMembranes: ctx.maxMembranes,
    truncated: ctx.truncated,
  };
  const changes: unknown[] = [];
  const lastIdx = items.length - 1;
  for (let i = 1; i < lastIdx; i += 1) {
    const step = lowerNode(items[i], `${pointer}/${i}`, "unknown", scopedCtx);
    if (step.holeId === null) {
      changes.push(step.expr);
    }
  }
  const lastItem = items[lastIdx];
  const lastHead = Array.isArray(lastItem) ? lastItem[0] : null;
  const isStructuredGoal =
    typeof lastHead === "string" &&
    (LOGIC_FORM_HEADS.has(lastHead) || lastHead.startsWith("proof/"));
  const lastStep = isStructuredGoal
    ? lowerNode(lastItem, `${pointer}/${lastIdx}`, expectedType, scopedCtx)
    : lowerBareLogicGoal(
        lastItem,
        `${pointer}/${lastIdx}`,
        scopedLogic,
        makeLogicHost(scopedCtx)
      );
  ctx.completeCount = scopedCtx.completeCount;
  ctx.truncated = scopedCtx.truncated;
  finalizeBlockedLinks(scopedLogic);
  if (lastStep.holeId !== null) {
    return lastStep;
  }
  if (changes.length === 0) {
    return isStructuredGoal
      ? lastStep
      : {
          expr: [
            "number/greaterThan",
            ["array/length", ["query", lastStep.expr]],
            0,
          ],
          holeId: null,
        };
  }
  return { expr: ["assuming", ...changes, lastStep.expr], holeId: null };
};

const lowerProofForm = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  ctx: LowerContext
): LowerStep =>
  lowerProofFormWithLogic(head, items, pointer, ctx.logic, makeLogicHost(ctx));

const lowerLogicForm = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  ctx: LowerContext
): LowerStep => {
  if (head === "assuming") {
    return lowerAssumingForm(items, pointer, "unknown", ctx);
  }
  return lowerLogicFormWithSemantics(
    head,
    items,
    pointer,
    ctx.logic,
    makeLogicHost(ctx)
  );
};

const lowerArrayMakeExpr = (
  items: readonly unknown[],
  pointer: string,
  ctx: LowerContext
): LowerStep => {
  const out: unknown[] = ["array/make"];
  for (let i = 1; i < items.length; i += 1) {
    const step = lowerNode(items[i], `${pointer}/${i}`, "unknown", ctx);
    out.push(step.expr);
  }
  ctx.completeCount += 1;
  return { expr: out, holeId: null };
};

const lowerLambdaExpr = (
  items: readonly unknown[],
  pointer: string,
  ctx: LowerContext
): LowerStep => {
  if (items.length < 3 || !Array.isArray(items[1])) {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "lambda",
      pointer,
      "unknown",
      holeReason("malformed", "lambda"),
      items,
      []
    );
    return wrapHoleStep(h, items);
  }
  const out: unknown[] = ["lambda", items[1]];
  for (let i = 2; i < items.length; i += 1) {
    out.push(items[i]);
  }
  ctx.completeCount += 1;
  return { expr: out, holeId: null };
};

const lowerCallExpr = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  const head = items[0];
  const opName = typeof head === "string" ? head : "call";
  const argExpected = inferExpectedTypeForOperator(opName);
  const retExpected =
    expectedType === "unknown"
      ? inferReturnTypeForOperator(opName)
      : expectedType;
  const out: unknown[] = [head];
  const depIds: string[] = [] as string[];
  for (let i = 1; i < items.length; i += 1) {
    const step = lowerNode(items[i], `${pointer}/${i}`, argExpected, ctx);
    out.push(step.expr);
    if (step.holeId !== null) {
      depIds.push(step.holeId);
    }
  }
  if (depIds.length > 0) {
    const prop = registerHole(
      ctx,
      "propagated",
      opName,
      pointer,
      retExpected,
      holeReason("propagated", opName),
      items,
      depIds
    );
    return wrapHoleStep(prop, items);
  }
  ctx.completeCount += 1;
  return { expr: out, holeId: null };
};

const lowerSpecialHead = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep | null => {
  if (head === "quote") {
    ctx.completeCount += 1;
    return { expr: items, holeId: null };
  }
  if (head === "begin") {
    return lowerBeginExpr(items, pointer, expectedType, ctx);
  }
  if (head === "define") {
    return lowerDefineExpr(items, pointer, ctx);
  }
  if (head === "cond") {
    return lowerCondExpr(items, pointer, expectedType, ctx);
  }
  if (head === "match") {
    return lowerMatchExpr(items, pointer, expectedType, ctx);
  }
  if (head === "array/make") {
    return lowerArrayMakeExpr(items, pointer, ctx);
  }
  if (head === "lambda") {
    return lowerLambdaExpr(items, pointer, ctx);
  }
  return null;
};

const lowerArrayExpr = (
  items: readonly unknown[],
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  if (items.length === 0) {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "empty-call",
      pointer,
      expectedType,
      holeReason("malformed", "empty-call"),
      items,
      []
    );
    return wrapHoleStep(h, items);
  }
  const head = items[0];
  if (typeof head === "string") {
    const special = lowerSpecialHead(head, items, pointer, expectedType, ctx);
    if (special !== null) {
      return special;
    }
    if (head.startsWith("proof/")) {
      return lowerProofForm(head, items, pointer, ctx);
    }
    if (LOGIC_FORM_HEADS.has(head)) {
      return lowerLogicForm(head, items, pointer, ctx);
    }
  }
  return lowerCallExpr(items, pointer, expectedType, ctx);
};

const lowerNode = (
  node: unknown,
  pointer: string,
  expectedType: HoleExpectedType,
  ctx: LowerContext
): LowerStep => {
  if (isExplicitHoleExpr(node)) {
    const meta = extractExplicitHoleMeta(node, expectedType);
    const h = registerHole(
      ctx,
      meta.kind,
      meta.label,
      pointer,
      meta.expectedType,
      meta.reason,
      node,
      [],
      meta.expectedSchema,
      meta.meta
    );
    return wrapHoleStep(h, node);
  }
  if (ctx.invalidPointers[pointer] !== undefined) {
    const h = registerHole(
      ctx,
      "non_empty_error",
      "invalid",
      pointer,
      expectedType,
      ctx.invalidPointers[pointer] || holeReason("malformed", "invalid"),
      node,
      []
    );
    return wrapHoleStep(h, node);
  }
  if (typeof node === "string" && ctx.holeBindings[node] !== undefined) {
    return { expr: node, holeId: ctx.holeBindings[node] ?? null };
  }
  if (Array.isArray(node)) {
    return lowerArrayExpr(node, pointer, expectedType, ctx);
  }
  if (isPlainObject(node)) {
    return lowerRecordExpr(node, pointer, ctx);
  }
  return { expr: node, holeId: null };
};

export const lowerAstWithTypedHoles = (
  ast: unknown,
  invalidPointers: Readonly<Record<string, string>> = {},
  maxMembranes: number = DEFAULT_MAX_MEMBRANES
): HoleLoweringResult => {
  const logic = createLogicLoweringState();
  preScanLogicProgram(ast, logic, isExplicitHoleExpr);
  const ctx: LowerContext = {
    completeCount: 0,
    holeBindings: {},
    holes: [],
    invalidPointers,
    logic,
    maxMembranes,
    truncated: false,
  };
  const step = lowerNode(ast, "", "unknown", ctx);
  finalizeBlockedLinks(logic);
  return {
    blockedRelations: [...logic.blockedRelations].sort(),
    completeCount: ctx.completeCount,
    holes: ctx.holes,
    loweredAst: step.expr,
    truncated: ctx.truncated,
  };
};

const snapshotLexicalBindings = (
  env: Environment,
  builtinKeys: ReadonlySet<string>
): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {} as Record<string, string>;
  for (
    let scope = env as Environment | undefined;
    scope !== undefined;
    scope = scope.parent
  ) {
    for (const __item2 of scope.bindings.entries()) {
      const key = __item2[0];
      const val = __item2[1];
      if (
        key in out ||
        builtinKeys.has(key) ||
        val === UNASSIGNED ||
        typeof val === "function"
      ) {
        continue;
      }
      out[key] = formatHolePreviewValue(val);
    }
  }
  return out;
};

const makeRuntimeHoleCollector = (
  holes: TypedHoleClosure[],
  maxMembranes: number,
  builtinKeys: ReadonlySet<string>,
  onTruncated: () => void
): HoleRuntimeCollector => ({
  latestEnvironment: undefined,
  recordRuntimeHole: (name, expected, meta, environment) => {
    if (!canLowerSubexpression(holes.length, maxMembranes)) {
      onTruncated();
      return {
        __lion_hole__: true,
        dependsOn: [],
        expectedType: "unknown",
        id: "hole-overflow",
        kind: "runtime_error",
        label: "overflow",
        pointer: "",
        reason: "Membrane limit reached",
        scopeBindings: {},
        sourcePreview: "<overflow>",
      } as TypedHoleClosure;
    }
    const label =
      typeof name === "string" && name.trim().length > 0
        ? name.trim()
        : show(name);
    const schemaText =
      typeof expected === "string"
        ? expected
        : expected !== undefined && expected !== null
          ? safeSourcePreview(expected)
          : undefined;
    const expectedType =
      typeof expected === "string"
        ? normalizeExpectedType(expected)
        : "unknown";
    const closure: TypedHoleClosure = {
      __lion_hole__: true,
      dependsOn: [],
      ...(schemaText === undefined ? {} : { expectedSchema: schemaText }),
      expectedType,
      id: `hole-${holes.length + 1}`,
      kind: classifyExplicitHoleKind(label),
      label,
      ...(meta === undefined ? {} : { meta }),
      pointer: "",
      reason: holeReason("runtime", label),
      scopeBindings: snapshotLexicalBindings(environment, builtinKeys),
      sourcePreview: safeSourcePreview(["func/hole", label]),
    };
    holes.push(closure);
    return closure;
  },
});

const runCaptured = (
  expr: unknown,
  env: Record<string, unknown>,
  options: IncompleteEvalOptions,
  collector: HoleRuntimeCollector,
  onTop: (top: Environment) => void
): Effect.Effect<RunOutcome> =>
  Effect.match(
    run(expr, env, {
      ...(options.database === undefined ? {} : { database: options.database }),
      holes: collector,
      ...(options.limits === undefined ? {} : { limits: options.limits }),
      onTopEnvironment: onTop,
      ...(options.permissions === undefined
        ? {}
        : { permissions: options.permissions }),
    }),
    {
      onFailure: (error): RunOutcome => ({ error, ok: false }),
      onSuccess: (value): RunOutcome => ({ ok: true, value }),
    }
  );

const evaluateRecordWithIsolation = (
  record: Readonly<Record<string, unknown>>,
  prefixStmts: readonly unknown[],
  basePointer: string,
  env: Record<string, unknown>,
  options: IncompleteEvalOptions,
  holes: TypedHoleClosure[],
  liveBindings: Readonly<Record<string, string>>,
  maxMembranes: number,
  collector: HoleRuntimeCollector
): Effect.Effect<{
  readonly completeAdded: number;
  readonly truncated: boolean;
  readonly value: Readonly<Record<string, unknown>>;
}> =>
  Effect.gen(function* () {
    const out: Record<string, unknown> = {} as Record<string, unknown>;
    let completeAdded = 0;
    let truncated = false;
    for (const __item4 of Object.entries(record)) {
      const key = __item4[0];
      const expr = __item4[1];
      const prog =
        prefixStmts.length > 0 ? ["begin", ...prefixStmts, expr] : expr;
      const attempt = yield* runCaptured(
        prog,
        env,
        options,
        collector,
        () => undefined
      );
      if (attempt.ok) {
        out[key] = attempt.value;
        if (!isTypedHoleValue(attempt.value)) {
          completeAdded += 1;
        }
      } else if (canLowerSubexpression(holes.length, maxMembranes)) {
        const rtHole: TypedHoleClosure = {
          __lion_hole__: true,
          dependsOn: [],
          expectedType: "unknown",
          id: `hole-${holes.length + 1}`,
          kind: "runtime_error",
          label: key,
          pointer: `${basePointer}/${escapePointerSegment(key)}`,
          reason: formatRuntimeError(attempt.error),
          scopeBindings: { ...liveBindings },
          sourcePreview: safeSourcePreview(expr),
        };
        holes.push(rtHole);
        out[key] = rtHole;
      } else {
        truncated = true;
      }
    }
    return { completeAdded, truncated, value: out };
  });

const makeRuntimeBeginHole = (
  stmt: unknown,
  stmtPtr: string,
  index: number,
  msg: string,
  holes: TypedHoleClosure[],
  lastBindings: Readonly<Record<string, string>>
): {
  readonly hole: TypedHoleClosure;
  readonly isDef: boolean;
  readonly label: string;
} => {
  const isDef =
    Array.isArray(stmt) &&
    stmt.length === 3 &&
    stmt[0] === "define" &&
    typeof stmt[1] === "string";
  const label = isDef ? String(stmt[1]) : `stmt-${index + 1}`;
  const targetPtr = isDef ? `${stmtPtr}/2` : stmtPtr;
  const targetSrc = isDef ? stmt[2] : stmt;
  const inferredRtType =
    Array.isArray(targetSrc) && typeof targetSrc[0] === "string"
      ? inferReturnTypeForOperator(targetSrc[0])
      : "unknown";
  const hole: TypedHoleClosure = {
    __lion_hole__: true,
    dependsOn: [],
    expectedType: inferredRtType,
    id: `hole-${holes.length + 1}`,
    kind: "runtime_error",
    label,
    pointer: targetPtr,
    reason: msg,
    scopeBindings: lastBindings,
    sourcePreview: safeSourcePreview(targetSrc),
  };
  return { hole, isDef, label };
};

const evaluateBeginWithIsolation = (
  stmts: readonly unknown[],
  env: Record<string, unknown>,
  options: IncompleteEvalOptions,
  holes: TypedHoleClosure[],
  maxMembranes: number,
  builtinKeys: ReadonlySet<string>,
  collector: HoleRuntimeCollector
): Effect.Effect<{
  readonly bindings: Readonly<Record<string, string>>;
  readonly completeCount: number;
  readonly partialResult: unknown;
  readonly truncated: boolean;
}> =>
  Effect.gen(function* () {
    const goodStmts: unknown[] = [] as unknown[];
    let lastVal: unknown = null;
    let completeCount = 0;
    let truncated = false;
    let lastBindings: Readonly<Record<string, string>> = {} as Readonly<
      Record<string, string>
    >;
    for (let i = 0; i < stmts.length; i += 1) {
      const stmt = stmts[i];
      const stmtPtr = `/${i + 1}`;
      const probe =
        goodStmts.length === 0 ? stmt : ["begin", ...goodStmts, stmt];
      let capturedTop: Environment | undefined;
      const attempt = yield* runCaptured(
        probe,
        env,
        options,
        collector,
        (top) => {
          capturedTop = top;
        }
      );
      if (attempt.ok) {
        goodStmts.push(stmt);
        lastVal = attempt.value;
        completeCount += 1;
        if (capturedTop !== undefined) {
          lastBindings = snapshotLexicalBindings(capturedTop, builtinKeys);
        }
        continue;
      }
      if (
        i === stmts.length - 1 &&
        isPlainObject(stmt) &&
        !Array.isArray(stmt)
      ) {
        const recIso = yield* evaluateRecordWithIsolation(
          stmt,
          goodStmts,
          stmtPtr,
          env,
          options,
          holes,
          lastBindings,
          maxMembranes,
          collector
        );
        lastVal = recIso.value;
        completeCount += recIso.completeAdded;
        truncated ||= recIso.truncated;
        continue;
      }
      if (!canLowerSubexpression(holes.length, maxMembranes)) {
        truncated = true;
        lastVal = null;
        continue;
      }
      const built = makeRuntimeBeginHole(
        stmt,
        stmtPtr,
        i,
        formatRuntimeError(attempt.error),
        holes,
        lastBindings
      );
      holes.push(built.hole);
      if (built.isDef) {
        goodStmts.push(["define", built.label, ["quote", built.hole]]);
        lastBindings = {
          ...lastBindings,
          [built.label]: formatHolePreviewValue(built.hole),
        };
      } else {
        goodStmts.push(["quote", built.hole]);
        lastVal = built.hole;
      }
    }
    return {
      bindings: lastBindings,
      completeCount,
      partialResult: lastVal,
      truncated,
    };
  });

export const runIncomplete = (
  ast: unknown,
  env: Record<string, unknown>,
  options: IncompleteEvalOptions = {}
): Effect.Effect<IncompleteEvalReport> =>
  Effect.gen(function* () {
    const maxMembranes = options.maxMembranes ?? DEFAULT_MAX_MEMBRANES;
    const lowered = lowerAstWithTypedHoles(
      ast,
      options.invalidPointers ?? {},
      maxMembranes
    );
    const holes: TypedHoleClosure[] = [...lowered.holes];
    let truncated = lowered.truncated;
    const builtinKeys = new Set<string>(Object.keys(env));
    const collector = makeRuntimeHoleCollector(
      holes,
      maxMembranes,
      builtinKeys,
      () => {
        truncated = true;
      }
    );
    let capturedTop: Environment | undefined;
    const direct = yield* runCaptured(
      lowered.loweredAst,
      env,
      options,
      collector,
      (top) => {
        capturedTop = top;
      }
    );
    let partialResult: unknown = null;
    let liveBindings: Readonly<Record<string, string>> = {};
    let completeCount = lowered.completeCount;
    if (direct.ok) {
      partialResult = direct.value;
      if (capturedTop !== undefined) {
        liveBindings = snapshotLexicalBindings(capturedTop, builtinKeys);
        options.onTopEnvironment?.(capturedTop);
      }
    } else if (
      Array.isArray(lowered.loweredAst) &&
      lowered.loweredAst[0] === "begin"
    ) {
      const iso = yield* evaluateBeginWithIsolation(
        lowered.loweredAst.slice(1),
        env,
        options,
        holes,
        maxMembranes,
        builtinKeys,
        collector
      );
      partialResult = iso.partialResult;
      liveBindings = iso.bindings;
      completeCount = Math.max(completeCount, iso.completeCount);
      truncated ||= iso.truncated;
    } else if (
      isPlainObject(lowered.loweredAst) &&
      !Array.isArray(lowered.loweredAst)
    ) {
      const recIso = yield* evaluateRecordWithIsolation(
        lowered.loweredAst,
        [],
        "",
        env,
        options,
        holes,
        {},
        maxMembranes,
        collector
      );
      partialResult = recIso.value;
      completeCount += recIso.completeAdded;
      truncated ||= recIso.truncated;
    } else {
      const msg = formatRuntimeError(direct.error);
      if (canLowerSubexpression(holes.length, maxMembranes)) {
        const rtHole: TypedHoleClosure = {
          __lion_hole__: true,
          dependsOn: [],
          expectedType: "unknown",
          id: `hole-${holes.length + 1}`,
          kind: "runtime_error",
          label: "runtime",
          pointer: "",
          reason: msg,
          scopeBindings: {},
          sourcePreview: safeSourcePreview(ast),
        };
        holes.push(rtHole);
        partialResult = rtHole;
      } else {
        truncated = true;
      }
    }
    const enrichedHoles = holes.map((h) =>
      Object.keys(h.scopeBindings).length > 0
        ? h
        : { ...h, scopeBindings: liveBindings }
    );
    return {
      blockedRelations: lowered.blockedRelations,
      complete: enrichedHoles.length === 0,
      completeCount,
      completionPct: computeCompletionPct(completeCount, enrichedHoles.length),
      holes: enrichedHoles,
      liveBindings,
      mode: "incomplete-core",
      partialResult,
      truncated,
    };
  });

const unescapePointerSegment = (seg: string): string =>
  seg.replaceAll("~1", "/").replaceAll("~0", "~");

const setValueAtPointer = (
  root: unknown,
  segments: readonly string[],
  replacement: unknown
): unknown => {
  if (segments.length === 0) {
    return replacement;
  }
  const head = unescapePointerSegment(segments[0] || "");
  const rest = segments.slice(1);
  if (Array.isArray(root)) {
    const idx = Number(head);
    if (!Number.isInteger(idx) || idx < 0 || idx >= root.length) {
      return root;
    }
    const copy = [...root];
    copy[idx] = setValueAtPointer(copy[idx], rest, replacement);
    return copy;
  }
  if (isPlainObject(root)) {
    const copy: Record<string, unknown> = { ...root };
    copy[head] = setValueAtPointer(copy[head], rest, replacement);
    return copy;
  }
  return root;
};

export const fillHoleAtPointer = (
  sourceText: string,
  pointer: string,
  literalJson: string
): string | null => {
  try {
    const parsedDoc = Effect.runSync(readJson(sourceText));
    const parsedFill = Effect.runSync(readJson(literalJson));
    const segments = pointer.length === 0 ? [] : pointer.slice(1).split("/");
    const updated = setValueAtPointer(parsedDoc, segments, parsedFill);
    return `${Effect.runSync(writeJson(updated, 2))}\n`;
  } catch (_err) {
    return null;
  }
};
