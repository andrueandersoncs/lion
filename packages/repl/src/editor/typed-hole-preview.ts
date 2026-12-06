// Generated from specs/repl/typed-hole-preview.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Hazel-inspired opt-in typed-hole AST-lowering, bounded runtime-error membrane isolation, live scope capture, and verified @lionlang/ui inspector for @lionlang/repl with zero @lionlang/core changes.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { isRecord, type UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";
import { canLowerSubexpression, classifyHoleTone, computeCompletionPct, defaultLiteralForType, type HoleExpectedType, type HoleKind, inferExpectedTypeForOperator, isHoleMarkerText, normalizeExpectedType } from "./typed-hole-kernel";
import { ui } from "./ui-helpers";

export interface TypedHoleClosure {
  readonly __lion_hole__: true;
  readonly dependsOn: readonly string[];
  readonly expectedType: HoleExpectedType;
  readonly id: string;
  readonly kind: HoleKind;
  readonly label: string;
  readonly pointer: string;
  readonly reason: string;
  readonly scopeBindings: Readonly<Record<string, string>>;
  readonly sourcePreview: string;
}

export interface HoleLoweringResult {
  readonly completeCount: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly loweredAst: unknown;
  readonly truncated: boolean;
}

export interface TypedHolePreviewReport {
  readonly completeCount: number;
  readonly completionPct: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly liveBindings: Readonly<Record<string, string>>;
  readonly mode: "opt-in-preview";
  readonly partialResult: unknown;
  readonly truncated: boolean;
}

export interface TypedHoleDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

interface LowerContext {
  completeCount: number;
  holeBindings: Record<string, string>;
  holes: TypedHoleClosure[];
  readonly invalidPointers: Readonly<Record<string, string>>;
  readonly maxMembranes: number;
  truncated: boolean;
}

interface LowerStep {
  readonly expr: unknown;
  readonly holeId: string | null;
}

interface ExplicitHoleMeta {
  readonly expectedType: HoleExpectedType;
  readonly label: string;
  readonly reason: string;
}

export const DEFAULT_MAX_MEMBRANES: number = 32;

export const TYPED_HOLE_DEMO_PRESETS: readonly TypedHoleDemoPreset[] = [{ "description": "Evaluates complete unit_price, qty, subtotal, and summary live around an explicit typed hole and its propagated total membrane", "id": "holes-partial-eval", "label": "Holes: Live Partial Eval", "source": `${JSON.stringify(["begin",["define","unit_price",48],["define","qty",4],["define","subtotal",["number/multiply","unit_price","qty"]],["define","discount",["hole","discount","number"]],["define","total",["number/subtract","subtotal","discount"]],{"discount":"discount","subtotal":"subtotal","summary":["string/concat","Live subtotal before discount: ",["number/toString","subtotal"]],"total":"total"}], null, 2)}\n` }, { "description": "Isolates an incomplete Datalog fact containing a typed hole so complete facts still answer live find queries and Moldable Metric Bars", "id": "holes-incomplete-datalog", "label": "Holes: Incomplete Datalog", "source": `${JSON.stringify(["begin",["relation","service_latency",["label","ms","status"]],["fact",["service_latency","auth-api",18,"ok"]],["fact",["service_latency","search-index",42,"ok"]],["fact",["service_latency","billing-worker",["hole","latency_ms","number"],"pending"]],["find",{"label":"?s","ms":"?m","status":"?st"},["service_latency","?s","?m","?st"]]], null, 2)}\n` }, { "description": "Isolates an in-progress malformed [\"define\"] and a runtime division-by-zero inside membranes while revenue, margin, and healthy stay live", "id": "holes-runtime-membrane", "label": "Holes: Runtime Error Membrane", "source": `${JSON.stringify(["begin",["define","revenue",1250],["define","cost",750],["define","margin",["number/subtract","revenue","cost"]],["define","broken_ratio",["number/divide","revenue",0]],["define"],{"broken_ratio":"broken_ratio","healthy":["number/greaterThan","margin",0],"margin":"margin","revenue":"revenue"}], null, 2)}\n` }];

/** Returns true iff a runtime evaluation value is a typed-hole closure emitted by opt-in REPL hole lowering. */
export const isTypedHoleValue = (value: unknown): value is TypedHoleClosure =>
  isRecord(value) && (value.__lion_hole__ === true) && ((typeof value.id) === "string");

const escapePointerSegment = (seg: string): string =>
  (seg.replaceAll("~", "~0")).replaceAll("/", "~1");

const truncateText = (text: string, maxLen: number): string =>
  text.length > maxLen ? `${text.slice(0, (maxLen - 1))}…` : text;

const safeSourcePreview = (value: unknown): string => {
  try {
    {
      const raw = JSON.stringify(value);
      return truncateText(((typeof raw) === "string" ? raw : "null"), 72);
    }
  } catch (_err) {
    {
      return "<expr>";
    }
  }
};

const formatPreviewValue = (value: unknown): string => {
  if (isTypedHoleValue(value)) {
    return `?${value.label} : ${value.expectedType}`;
  }
  if ((typeof value) === "string") {
    return truncateText(JSON.stringify(value), 56);
  }
  if (((typeof value) === "number") || ((typeof value) === "boolean") || (value === null)) {
    return String(value);
  }
  return safeSourcePreview(value);
};

const formatRuntimeError = (err: unknown): string => {
  if (err instanceof Error) {
    return truncateText((err.message || err.name || "Runtime error"), 120);
  }
  return truncateText(String(err), 120);
};

const isExplicitHoleExpr = (expr: unknown): boolean => {
  if ((typeof expr) === "string") {
    return isHoleMarkerText(expr);
  }
  if (Array.isArray(expr) && (expr.length > 0)) {
    {
      const head = expr[0];
      return (head === "hole") || (head === "?") || (head === "??");
    }
  }
  if (isRecord(expr) && ((typeof expr.$hole) === "string")) {
    return true;
  }
  return false;
};

const extractExplicitHoleMeta = (expr: unknown, fallbackType: HoleExpectedType): ExplicitHoleMeta => {
  if ((typeof expr) === "string") {
    return { "expectedType": fallbackType, "label": "hole", "reason": "Empty hole marker awaiting an expression" };
  }
  if (Array.isArray(expr)) {
    {
      const rawName = expr[1];
      const rawType = expr[2];
      const label = ((typeof rawName) === "string") && ((rawName.trim()).length > 0) ? rawName.trim() : "hole";
      const expectedType = (typeof rawType) === "string" ? normalizeExpectedType(rawType) : fallbackType;
      return { expectedType, label, "reason": `Typed hole awaiting a ${expectedType} expression` };
    }
  }
  const rec = expr as Readonly<Record<string, unknown>>;
  const rawLabel = (String((rec.$hole || "hole"))).trim();
  const label = rawLabel.length > 0 ? rawLabel : "hole";
  const expectedType = (typeof rec.$type) === "string" ? normalizeExpectedType((rec.$type as string)) : fallbackType;
  return { expectedType, label, "reason": `Typed hole awaiting a ${expectedType} expression` };
};

const registerHole = (ctx: LowerContext, kind: HoleKind, label: string, pointer: string, expectedType: HoleExpectedType, reason: string, source: unknown, dependsOn: readonly string[]): TypedHoleClosure | null => {
  if (!(canLowerSubexpression(ctx.holes.length, ctx.maxMembranes))) {
    {
      ctx.truncated = true;
      return null;
    }
  }
  const id = `hole-${ctx.holes.length + 1}`;
  const closure = { "__lion_hole__": true, dependsOn, expectedType, id, kind, label, pointer, reason, "scopeBindings": {  }, "sourcePreview": safeSourcePreview(source) } as TypedHoleClosure;
  ctx.holes.push(closure);
  return closure;
};

const wrapHoleStep = (closure: TypedHoleClosure | null, fallbackExpr: unknown): LowerStep =>
  closure === null ? { "expr": fallbackExpr, "holeId": null } : { "expr": ["quote", closure], "holeId": closure.id };

const collectNestedHoles = (node: unknown, pointer: string, ctx: LowerContext, foundIds: string[]): void => {
  if (isExplicitHoleExpr(node)) {
    {
      const meta = extractExplicitHoleMeta(node, "unknown");
      const h = registerHole(ctx, "empty", meta.label, pointer, meta.expectedType, meta.reason, node, []);
      if (h !== null) {
        foundIds.push(h.id);
      }
      return;
    }
  }
  if (ctx.invalidPointers[pointer] !== undefined) {
    {
      const h = registerHole(ctx, "non_empty_error", "invalid", pointer, "unknown", (ctx.invalidPointers[pointer] || "Invalid Lion expression"), node, []);
      if (h !== null) {
        foundIds.push(h.id);
      }
      return;
    }
  }
  if (Array.isArray(node)) {
    {
      for (let i = 0; i < node.length; i += 1) {
        collectNestedHoles(node[i], `${pointer}/${i}`, ctx, foundIds);
      }
      return;
    }
  }
  if (isRecord(node)) {
    for (const entry of Object.entries(node)) {
      collectNestedHoles(entry[1], `${pointer}/${escapePointerSegment(entry[0])}`, ctx, foundIds);
    }
  }
};

const lowerRecordExpr = (record: Readonly<Record<string, unknown>>, pointer: string, ctx: LowerContext): LowerStep => {
  const out = {  } as Record<string, unknown>;
  let cleanFields = 0;
  for (const entry of Object.entries(record)) {
    {
      const key = entry[0];
      const val = entry[1];
      const step = lowerNode(val, `${pointer}/${escapePointerSegment(key)}`, "unknown", ctx);
      out[key] = step.expr;
      if (step.holeId === null) {
        cleanFields += 1;
      }
    }
  }
  if ((cleanFields > 0) || ((Object.keys(record)).length === 0)) {
    ctx.completeCount = ctx.completeCount + 1;
  }
  return { "expr": out, "holeId": null };
};

const lowerBeginExpr = (items: readonly unknown[], pointer: string, expectedType: HoleExpectedType, ctx: LowerContext): LowerStep => {
  const out = ["begin"] as unknown[];
  let lastHoleId = null as string | null;
  for (let i = 1; i < items.length; i += 1) {
    {
      const isLast = i === (items.length - 1);
      const step = lowerNode(items[i], `${pointer}/${i}`, (isLast ? expectedType : "unknown"), ctx);
      out.push(step.expr);
      if (isLast) {
        lastHoleId = step.holeId;
      }
    }
  }
  return { "expr": out, "holeId": lastHoleId };
};

const lowerDefineExpr = (items: readonly unknown[], pointer: string, ctx: LowerContext): LowerStep => {
  if ((items.length !== 3) || ((typeof items[1]) !== "string")) {
    {
      const h = registerHole(ctx, "non_empty_error", "define", pointer, "unknown", "Malformed define form isolated in hole membrane", items, []);
      return wrapHoleStep(h, items);
    }
  }
  const varName = items[1] as string;
  const rhs = lowerNode(items[2], `${pointer}/2`, "unknown", ctx);
  if (rhs.holeId !== null) {
    ctx.holeBindings[varName] = rhs.holeId;
  } else {
    ctx.completeCount = ctx.completeCount + 1;
  }
  return { "expr": ["define", varName, rhs.expr], "holeId": null };
};

const lowerCondExpr = (items: readonly unknown[], pointer: string, expectedType: HoleExpectedType, ctx: LowerContext): LowerStep => {
  const out = ["cond"] as unknown[];
  for (let i = 1; i < items.length; i += 1) {
    {
      const clause = items[i];
      if (Array.isArray(clause) && (clause.length === 2)) {
        {
          const testExpr = clause[0];
          const bodyStep = lowerNode(clause[1], `${pointer}/${i}/1`, expectedType, ctx);
          if (testExpr === "else") {
            out.push(["else", bodyStep.expr]);
          } else {
            {
              const testStep = lowerNode(testExpr, `${pointer}/${i}/0`, "boolean", ctx);
              out.push([(!(testStep.holeId !== null) && testStep.expr), bodyStep.expr]);
            }
          }
        }
      }
    }
  }
  ctx.completeCount = ctx.completeCount + 1;
  return { "expr": out, "holeId": null };
};

const lowerLogicForm = (head: string, items: readonly unknown[], pointer: string, ctx: LowerContext): LowerStep => {
  const nested = [] as string[];
  for (let i = 1; i < items.length; i += 1) {
    collectNestedHoles(items[i], `${pointer}/${i}`, ctx, nested);
  }
  if (nested.length > 0) {
    {
      const h = registerHole(ctx, "propagated", head, pointer, "unknown", `Isolated incomplete ${head} form depending on ${nested.join(", ")}`, items, nested);
      return wrapHoleStep(h, items);
    }
  }
  ctx.completeCount = ctx.completeCount + 1;
  return { "expr": items, "holeId": null };
};

const lowerCallExpr = (items: readonly unknown[], pointer: string, expectedType: HoleExpectedType, ctx: LowerContext): LowerStep => {
  const head = items[0];
  const headStr = (typeof head) === "string" ? head : "";
  if (headStr === "quote") {
    {
      ctx.completeCount = ctx.completeCount + 1;
      return { "expr": items, "holeId": null };
    }
  }
  if (headStr === "begin") {
    return lowerBeginExpr(items, pointer, expectedType, ctx);
  }
  if (headStr === "define") {
    return lowerDefineExpr(items, pointer, ctx);
  }
  if (headStr === "cond") {
    return lowerCondExpr(items, pointer, expectedType, ctx);
  }
  if ((headStr === "fact") || (headStr === "rule") || (headStr === "relation") || (headStr === "find") || (headStr === "query")) {
    return lowerLogicForm(headStr, items, pointer, ctx);
  }
  if (headStr === "array/make") {
    {
      const elems = ["array/make"] as unknown[];
      for (let i = 1; i < items.length; i += 1) {
        {
          const el = lowerNode(items[i], `${pointer}/${i}`, "unknown", ctx);
          elems.push(el.expr);
        }
      }
      ctx.completeCount = ctx.completeCount + 1;
      return { "expr": elems, "holeId": null };
    }
  }
  if ((headStr === "lambda") && (items.length === 3)) {
    {
      const bodyStep = lowerNode(items[2], `${pointer}/2`, "unknown", ctx);
      ctx.completeCount = ctx.completeCount + 1;
      return { "expr": ["lambda", items[1], bodyStep.expr], "holeId": null };
    }
  }
  const argExpected = headStr.length > 0 ? inferExpectedTypeForOperator(headStr) : "unknown";
  const loweredArgs = [] as unknown[];
  const depIds = [] as string[];
  for (let i = 1; i < items.length; i += 1) {
    {
      const argStep = lowerNode(items[i], `${pointer}/${i}`, argExpected, ctx);
      loweredArgs.push(argStep.expr);
      if (argStep.holeId !== null) {
        depIds.push(argStep.holeId);
      }
    }
  }
  if (depIds.length > 0) {
    {
      const resType = argExpected !== "unknown" ? argExpected : expectedType;
      const propHole = registerHole(ctx, "propagated", (headStr.length > 0 ? headStr : "call"), pointer, resType, `Blocked by hole ${depIds.join(", ")}`, items, depIds);
      return wrapHoleStep(propHole, items);
    }
  }
  ctx.completeCount = ctx.completeCount + 1;
  return { "expr": [head, ...(loweredArgs)], "holeId": null };
};

const lowerNode = (node: unknown, pointer: string, expectedType: HoleExpectedType, ctx: LowerContext): LowerStep => {
  if (isExplicitHoleExpr(node)) {
    {
      const meta = extractExplicitHoleMeta(node, expectedType);
      const h = registerHole(ctx, "empty", meta.label, pointer, meta.expectedType, meta.reason, node, []);
      return wrapHoleStep(h, node);
    }
  }
  if (ctx.invalidPointers[pointer] !== undefined) {
    {
      const h = registerHole(ctx, "non_empty_error", "invalid", pointer, expectedType, (ctx.invalidPointers[pointer] || "Invalid Lion expression"), node, []);
      return wrapHoleStep(h, node);
    }
  }
  if ((typeof node) === "string") {
    {
      const boundHole = ctx.holeBindings[node];
      if (boundHole !== undefined) {
        return { "expr": node, "holeId": boundHole };
      }
      ctx.completeCount = ctx.completeCount + 1;
      return { "expr": node, "holeId": null };
    }
  }
  if ((node === null) || ((typeof node) !== "object")) {
    {
      ctx.completeCount = ctx.completeCount + 1;
      return { "expr": node, "holeId": null };
    }
  }
  if (Array.isArray(node)) {
    {
      if (node.length === 0) {
        {
          const h = registerHole(ctx, "non_empty_error", "empty-call", pointer, expectedType, "Empty call expression isolated in hole membrane", node, []);
          return wrapHoleStep(h, node);
        }
      }
      return lowerCallExpr(node, pointer, expectedType, ctx);
    }
  }
  return lowerRecordExpr((node as Readonly<Record<string, unknown>>), pointer, ctx);
};

/** Pure AST-lowering pass replacing explicit holes, structurally invalid Lion nodes, and hole-consuming expressions with quoted typed-hole closures while leaving canonical source untouched. */
export const lowerAstWithTypedHoles = (ast: unknown, invalidPointers: Readonly<Record<string, string>> = {  }, maxMembranes = 32): HoleLoweringResult => {
  const ctx = { "completeCount": 0, "holeBindings": {  }, "holes": [], invalidPointers, maxMembranes, "truncated": false } as LowerContext;
  const step = lowerNode(ast, "", "unknown", ctx);
  return { "completeCount": ctx.completeCount, "holes": ctx.holes, "loweredAst": step.expr, "truncated": ctx.truncated };
};

const captureBeginScopeBindings = async (stmts: readonly unknown[], env: Record<string, unknown>): Promise<Readonly<Record<string, string>>> => {
  const definedNames = [] as string[];
  for (const stmt of stmts) {
    if (Array.isArray(stmt) && (stmt.length === 3) && (stmt[0] === "define") && ((typeof stmt[1]) === "string")) {
      definedNames.push((stmt[1] as string));
    }
  }
  if (definedNames.length === 0) {
    return {  };
  }
  const probeRecord = {  } as Record<string, unknown>;
  for (const name of definedNames) {
    probeRecord[name] = name;
  }
  try {
    {
      const rawScope = await Effect.runPromise(run(["begin", ...(stmts), probeRecord], env));
      const out = {  } as Record<string, string>;
      if (isRecord(rawScope)) {
        for (const entry of Object.entries(rawScope)) {
          out[entry[0]] = formatPreviewValue(entry[1]);
        }
      }
      return out;
    }
  } catch (_err) {
    {
      return {  };
    }
  }
};

const evaluateRecordWithIsolation = async (record: Readonly<Record<string, unknown>>, prefixStmts: readonly unknown[], basePointer: string, env: Record<string, unknown>, holes: TypedHoleClosure[], liveBindings: Readonly<Record<string, string>>, maxMembranes: number): Promise<{ readonly completeAdded: number; readonly truncated: boolean; readonly value: Readonly<Record<string, unknown>> }> => {
  const out = {  } as Record<string, unknown>;
  let completeAdded = 0;
  let truncated = false;
  for (const entry of Object.entries(record)) {
    {
      const key = entry[0];
      const expr = entry[1];
      const prog = prefixStmts.length > 0 ? ["begin", ...(prefixStmts), expr] : expr;
      try {
        {
          const val = await Effect.runPromise(run(prog, env));
          out[key] = val;
          if (!(isTypedHoleValue(val))) {
            completeAdded += 1;
          }
        }
      } catch (err) {
        {
          if (canLowerSubexpression(holes.length, maxMembranes)) {
            {
              const rtHole = { "__lion_hole__": true, "dependsOn": [], "expectedType": "unknown", "id": `hole-${holes.length + 1}`, "kind": "runtime_error", "label": key, "pointer": `${basePointer}/${escapePointerSegment(key)}`, "reason": formatRuntimeError(err), "scopeBindings": { ...(liveBindings) }, "sourcePreview": safeSourcePreview(expr) } as TypedHoleClosure;
              holes.push(rtHole);
              out[key] = rtHole;
            }
          } else {
            truncated = true;
          }
        }
      }
    }
  }
  return { completeAdded, truncated, "value": out };
};

const evaluateBeginWithIsolation = async (stmts: readonly unknown[], env: Record<string, unknown>, holes: TypedHoleClosure[], maxMembranes: number): Promise<{ readonly completeAdded: number; readonly liveBindings: Readonly<Record<string, string>>; readonly result: unknown; readonly truncated: boolean }> => {
  const goodStmts = [] as unknown[];
  const liveBindings = {  } as Record<string, string>;
  let lastResult = null as unknown;
  let completeAdded = 0;
  let truncated = false;
  for (let i = 0; i < stmts.length; i += 1) {
    {
      const stmt = stmts[i];
      const stmtPtr = `/${i + 1}`;
      try {
        {
          const val = await Effect.runPromise(run(["begin", ...(goodStmts), stmt], env));
          goodStmts.push(stmt);
          lastResult = val;
          if (Array.isArray(stmt) && (stmt.length === 3) && (stmt[0] === "define") && ((typeof stmt[1]) === "string")) {
            {
              const varName = stmt[1] as string;
              liveBindings[varName] = formatPreviewValue(val);
            }
          }
          if (!(isTypedHoleValue(val))) {
            completeAdded += 1;
          }
        }
      } catch (err) {
        {
          if ((i === (stmts.length - 1)) && isRecord(stmt) && !(Array.isArray(stmt))) {
            {
              const recRes = await evaluateRecordWithIsolation(stmt, goodStmts, stmtPtr, env, holes, liveBindings, maxMembranes);
              lastResult = recRes.value;
              completeAdded += recRes.completeAdded;
              if (recRes.truncated) {
                truncated = true;
              }
            }
          } else if (canLowerSubexpression(holes.length, maxMembranes)) {
            {
              const isDef = Array.isArray(stmt) && (stmt.length === 3) && (stmt[0] === "define") && ((typeof stmt[1]) === "string");
              const lbl = isDef ? (stmt[1] as string) : `stmt-${i + 1}`;
              const targetPtr = isDef ? `${stmtPtr}/2` : stmtPtr;
              const targetSrc = isDef ? stmt[2] : stmt;
              const inferredRtType = Array.isArray(targetSrc) && ((typeof targetSrc[0]) === "string") ? inferExpectedTypeForOperator((targetSrc[0] as string)) : "unknown";
              const rtHole = { "__lion_hole__": true, "dependsOn": [], "expectedType": inferredRtType, "id": `hole-${holes.length + 1}`, "kind": "runtime_error", "label": lbl, "pointer": targetPtr, "reason": formatRuntimeError(err), "scopeBindings": { ...(liveBindings) }, "sourcePreview": safeSourcePreview(targetSrc) } as TypedHoleClosure;
              holes.push(rtHole);
              if (isDef) {
                {
                  goodStmts.push(["define", lbl, ["quote", rtHole]]);
                  liveBindings[lbl] = formatPreviewValue(rtHole);
                }
              } else {
                {
                  goodStmts.push(["quote", rtHole]);
                  lastResult = rtHole;
                }
              }
            }
          } else {
            truncated = true;
          }
        }
      }
    }
  }
  return { completeAdded, liveBindings, "result": lastResult, truncated };
};

/** Opt-in REPL preview evaluator: runs pure typed-hole AST lowering plus bounded runtime-error membrane isolation against @lionlang/core without changing core semantics. */
export const evaluateWithTypedHolePreview = async (ast: unknown, env: Record<string, unknown>, invalidPointers: Readonly<Record<string, string>> = {  }, maxMembranes = 32): Promise<TypedHolePreviewReport> => {
  const lowered = lowerAstWithTypedHoles(ast, invalidPointers, maxMembranes);
  const holes = [...(lowered.holes)] as TypedHoleClosure[];
  let completeCount = lowered.completeCount;
  let truncated = lowered.truncated;
  let liveBindings = {  } as Readonly<Record<string, string>>;
  let partialResult = null as unknown;
  const expr = lowered.loweredAst;
  const isBegin = Array.isArray(expr) && (expr[0] === "begin");
  try {
    {
      partialResult = await Effect.runPromise(run(expr, env));
      if (isBegin) {
        liveBindings = await captureBeginScopeBindings(((expr as readonly unknown[])).slice(1), env);
      }
    }
  } catch (err) {
    {
      if (isBegin) {
        {
          const iso = await evaluateBeginWithIsolation(((expr as readonly unknown[])).slice(1), env, holes, maxMembranes);
          partialResult = iso.result;
          liveBindings = iso.liveBindings;
          completeCount += iso.completeAdded;
          if (iso.truncated) {
            truncated = true;
          }
        }
      } else if (isRecord(expr) && !(Array.isArray(expr))) {
        {
          const recIso = await evaluateRecordWithIsolation(expr, [], "", env, holes, {  }, maxMembranes);
          partialResult = recIso.value;
          completeCount += recIso.completeAdded;
          if (recIso.truncated) {
            truncated = true;
          }
        }
      } else if (canLowerSubexpression(holes.length, maxMembranes)) {
        {
          const rootHole = { "__lion_hole__": true, "dependsOn": [], "expectedType": "unknown", "id": `hole-${holes.length + 1}`, "kind": "runtime_error", "label": "root", "pointer": "", "reason": formatRuntimeError(err), "scopeBindings": {  }, "sourcePreview": safeSourcePreview(expr) } as TypedHoleClosure;
          holes.push(rootHole);
          partialResult = rootHole;
        }
      } else {
        truncated = true;
      }
    }
  }
  const enrichedHoles = holes.map(((h: TypedHoleClosure) => (Object.keys(h.scopeBindings)).length === 0 ? { ...(h), "scopeBindings": liveBindings } : h));
  return { completeCount, "completionPct": computeCompletionPct(completeCount, enrichedHoles.length), "holes": enrichedHoles, liveBindings, "mode": "opt-in-preview", partialResult, truncated };
};

/** Pure helper that replaces the JSON value at an RFC 6901 JSON Pointer inside canonical Lion source with replacementJson (returning formatted JSON or null if invalid). */
export const fillHoleAtPointer = (sourceText: string, pointer: string, replacementJson: string): string | null => {
  try {
    {
      const root = JSON.parse(sourceText);
      const replacement = JSON.parse(replacementJson);
      if ((pointer === "") || (pointer === "/")) {
        return `${JSON.stringify(replacement, null, 2)}\n`;
      }
      const segments = ((pointer.slice(1)).split("/")).map(((seg: string) => (seg.replaceAll("~1", "/")).replaceAll("~0", "~")));
      let cursor = root as unknown;
      for (let i = 0; i < segments.length - 1; i += 1) {
        {
          const seg = segments[i];
          if (Array.isArray(cursor)) {
            cursor = cursor[Number(seg)];
          } else if (isRecord(cursor)) {
            cursor = cursor[seg];
          } else {
            return null;
          }
        }
      }
      const lastSeg = segments[(segments.length - 1)];
      if (Array.isArray(cursor)) {
        {
          const idx = Number(lastSeg);
          if (!(Number.isInteger(idx)) || (idx < 0) || (idx >= cursor.length)) {
            return null;
          }
          cursor[idx] = replacement;
        }
      } else if (isRecord(cursor)) {
        ((cursor as Record<string, unknown>))[lastSeg] = replacement;
      } else {
        return null;
      }
      return `${JSON.stringify(root, null, 2)}\n`;
    }
  } catch (_err) {
    {
      return null;
    }
  }
};

const buildHoleCardUi = (hole: TypedHoleClosure, index: number): UiNode => {
  const tone = classifyHoleTone(hole.kind);
  const ptrLabel = hole.pointer.length > 0 ? hole.pointer : "/";
  const fillLit = defaultLiteralForType(hole.expectedType);
  const scopeEntries = Object.entries(hole.scopeBindings);
  const scopeKv = scopeEntries.length > 0 ? ui("kv", { "columns": 2, "id": `hole-scope-${index}`, "items": (scopeEntries.slice(0, 6)).map(((entry: readonly [string, string]) => ({ "label": entry[0], "mono": true, "value": entry[1] }))), "title": "Live scope at hole" }) : null;
  return ui("card", { "id": `hole-card-${index}`, "title": `?${hole.label} : ${hole.expectedType}`, tone }, ui("row", { "gap": "sm", "id": `hole-badges-${index}` }, ui("badge", { "id": `hole-kind-${index}`, tone }, hole.kind), ui("badge", { "id": `hole-ptr-${index}`, "tone": "muted" }, ptrLabel), (hole.dependsOn.length > 0 ? ui("badge", { "id": `hole-deps-${index}`, "tone": "warn" }, `via ${hole.dependsOn.join(", ")}`) : null)), ui("text", { "id": `hole-reason-${index}`, "tone": "muted" }, hole.reason), scopeKv, ui("row", { "gap": "sm", "id": `hole-actions-${index}` }, ui("button", { "action": { "pointer": hole.pointer, "type": "hole-jump" }, "id": `hole-jump-${index}`, "label": "Select node", "variant": "ghost" }), ui("button", { "action": { "pointer": hole.pointer, "source": fillLit, "type": "hole-fill" }, "id": `hole-fill-${index}`, "label": `Fill with ${fillLit}`, "variant": "secondary" })));
};

/** Renders a formally verified @lionlang/ui Typed Hole Membrane inspector showing opt-in preview status, completion metrics, live scope bindings, and per-hole closure cards. */
export const buildTypedHolePreviewUi = (report: TypedHolePreviewReport): UiNode => {
  const holeCount = report.holes.length;
  const cards = report.holes.map(((h: TypedHoleClosure, i: number) => buildHoleCardUi(h, i)));
  const bindingEntries = Object.entries(report.liveBindings);
  const bindingsNode = bindingEntries.length > 0 ? ui("kv", { "columns": 2, "id": "typed-hole-live-bindings", "items": bindingEntries.map(((entry: readonly [string, string]) => ({ "label": entry[0], "mono": true, "value": entry[1] }))), "title": "Live Evaluated Bindings" }) : null;
  return ui("stack", { "gap": "sm", "id": "typed-hole-preview-root" }, ui("row", { "gap": "sm", "id": "typed-hole-header" }, ui("badge", { "id": "typed-hole-mode-badge", "tone": (holeCount > 0 ? "warn" : "ok") }, "Hole Preview · Opt-in"), ui("badge", { "id": "typed-hole-core-badge", "tone": "muted" }, "0 core LOC")), ui("grid", { "columns": 3, "gap": "sm", "id": "typed-hole-kpis" }, ui("metric", { "id": "typed-hole-kpi-complete", "label": "Complete Parts", "tone": "ok", "value": String(report.completeCount) }), ui("metric", { "id": "typed-hole-kpi-holes", "label": "Active Holes", "tone": (holeCount > 0 ? "warn" : "ok"), "value": String(holeCount) }), ui("metric", { "id": "typed-hole-kpi-pct", "label": "Completion", "tone": "accent", "value": `${report.completionPct}%` })), (report.truncated ? ui("alert", { "id": "typed-hole-truncated", "title": "Membrane cap reached", "tone": "warn" }, "Reached the finite hole-membrane budget; fix earlier holes to inspect additional incomplete sub-expressions.") : null), bindingsNode, (holeCount > 0 ? ui("section", { "id": "typed-hole-closures-section", "title": `Isolated Hole Membranes (${holeCount})` }, ...(cards)) : ui("alert", { "id": "typed-hole-clean", "title": "Program is complete", "tone": "ok" }, "No typed holes or isolated errors found — preview matches exact @lionlang/core evaluation.")));
};
