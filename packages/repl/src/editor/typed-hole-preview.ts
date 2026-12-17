/**
 * Live typed-hole partial evaluation and AST lowering backed by
 * `@lionlang/core` + `@lionlang/ui/hole-inspect`.
 */

import {
  defaultEnv,
  type Env,
  extractHoles,
  fillHoleAtPointer as fillAstHoleAtPointer,
  type IncompleteEvalReport,
  type IncompleteHoleClosure,
  isDataVal,
  type JsonExpr,
  KernelState,
  makeHostFn,
  ok,
  pathToPointer,
  type RuntimeVal,
  runIncomplete,
  type StructuralPath,
  V_NULL,
  valToJson,
  vHole,
} from "@lionlang/core";
import { buildTypedHoleInspectorUi } from "@lionlang/ui/hole-inspect";
import type { UiNode } from "@lionlang/ui/types";
import { parsePointerSegments, pointerExistsInAst } from "./typed-hole-actions";
import {
  canLowerSubexpression,
  computeCompletionPct,
  type HoleExpectedType,
  type HoleKind,
  inferExpectedTypeForOperator,
} from "./typed-hole-kernel";

export {
  applyCustomHoleFill,
  fillAllEmptyHoles,
  fillHoleAtPointer,
  type HoleActionContext,
  handleHolePanelAction,
  TYPED_HOLE_DEMO_PRESETS,
  type TypedHoleDemoPreset,
} from "./typed-hole-actions";

export const DEFAULT_MAX_MEMBRANES = 24;

export interface TypedHoleClosure extends IncompleteHoleClosure {
  readonly diagnostic?: string;
  readonly expectedType: HoleExpectedType;
  readonly kind: HoleKind;
}

export interface HoleLoweringResult {
  readonly completeCount: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly loweredAst: JsonExpr;
  readonly truncated: boolean;
}

export interface TypedHolePreviewReport extends IncompleteEvalReport {
  readonly completeCount: number;
  readonly completionPct: number;
  readonly holes: readonly TypedHoleClosure[];
  readonly liveBindings: Readonly<Record<string, string>>;
  readonly mode: "incomplete-core" | "opt-in-preview";
  readonly partialResult: unknown;
  readonly truncated: boolean;
}

export const isTypedHoleValue = (
  value: unknown
): value is { readonly $hole: string } =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { readonly $hole?: unknown }).$hole === "string";

const inferHoleExpectedType = (
  ast: JsonExpr,
  path: StructuralPath
): HoleExpectedType => {
  if (path.length === 0) {
    return "unknown";
  }
  let parent: unknown = ast;
  for (let i = 0; i < path.length - 1; i += 1) {
    const seg = path[i];
    if (Array.isArray(parent) && typeof seg === "number") {
      parent = parent[seg];
    } else if (
      parent !== null &&
      typeof parent === "object" &&
      typeof seg === "string"
    ) {
      parent = (parent as Record<string, unknown>)[seg];
    } else {
      return "unknown";
    }
  }
  if (Array.isArray(parent) && typeof parent[0] === "string") {
    return inferExpectedTypeForOperator(parent[0]);
  }
  return "unknown";
};

const MEMBRANE_ERR_HOOK = "__repl_membrane_err";
const RECORD_BINDING_HOOK = "__repl_record_binding";

const astReferencesAny = (
  expr: unknown,
  names: ReadonlySet<string>
): boolean => {
  if (names.size === 0) {
    return false;
  }
  if (typeof expr === "string") {
    return names.has(expr);
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote" || expr[0] === "rat") {
      return false;
    }
    return expr.some((item) => astReferencesAny(item, names));
  }
  if (expr !== null && typeof expr === "object") {
    return Object.values(expr).some((v) => astReferencesAny(v, names));
  }
  return false;
};

/** Lowers an AST copy (without mutating `ast`) by replacing invalid pointers with holes and wrapping isolated statements in error membranes. */
export const lowerAstWithTypedHoles = (
  ast: JsonExpr,
  invalidPointers: Readonly<Record<string, string>> = {},
  maxMembranes = DEFAULT_MAX_MEMBRANES,
  rhsByPointer?: Map<string, JsonExpr>
): HoleLoweringResult => {
  const staticHoles: TypedHoleClosure[] = [];
  let truncated = false;
  let lowered: JsonExpr = ast;

  for (const [ptr, diag] of Object.entries(invalidPointers)) {
    if (!canLowerSubexpression(staticHoles.length, maxMembranes)) {
      truncated = true;
      break;
    }
    if (!pointerExistsInAst(lowered, ptr)) {
      continue;
    }
    const segs = parsePointerSegments(ptr) ?? [];
    lowered = fillAstHoleAtPointer(lowered, ptr, [
      "hole",
      `invalid_${staticHoles.length}`,
    ]);
    staticHoles.push({
      diagnostic: diag,
      expectedType: "unknown",
      kind: "non_empty_error",
      label: `invalid_${staticHoles.length}`,
      path: segs,
      pointer: ptr,
      scope: [],
    });
  }

  for (const h of extractHoles(ast)) {
    if (!canLowerSubexpression(staticHoles.length, maxMembranes)) {
      truncated = true;
      break;
    }
    staticHoles.push({
      expectedType: inferHoleExpectedType(ast, h.path),
      kind: "empty",
      label: h.label,
      path: h.path,
      pointer: h.pointer,
      scope: h.scope,
    });
  }

  let completeCount = 0;
  const wrapExpr = (node: JsonExpr, path: StructuralPath): JsonExpr => {
    if (!Array.isArray(node) || node.length === 0) {
      return node;
    }
    const head = node[0];
    if (head === "begin") {
      return [
        "begin",
        ...node.slice(1).map((stmt, idx) => {
          const sPath: StructuralPath = [...path, idx + 1];
          const wrappedStmt = wrapExpr(stmt, sPath);
          const ptr = pathToPointer(sPath);
          if (
            Array.isArray(stmt) &&
            (stmt[0] === "fact" || stmt[0] === "retract")
          ) {
            rhsByPointer?.set(ptr, stmt);
            return [
              "catch",
              wrappedStmt,
              "__hole_err",
              [
                MEMBRANE_ERR_HOOK,
                ["quote", ptr],
                ["quote", "incomplete_fact"],
                "__hole_err",
              ],
            ];
          }
          if (idx < node.length - 2) {
            completeCount += 1;
          }
          if (idx === node.length - 2 && staticHoles.length > 0) {
            rhsByPointer?.set(ptr, stmt);
            return [
              "catch",
              wrappedStmt,
              "__hole_err",
              [
                MEMBRANE_ERR_HOOK,
                ["quote", ptr],
                ["quote", "result"],
                "__hole_err",
              ],
            ];
          }
          return wrappedStmt;
        }),
      ];
    }
    if (head === "let" && Array.isArray(node[1])) {
      const binds = node[1] as readonly JsonExpr[];
      const nextBinds = binds.map((pair, idx) => {
        if (
          !(
            Array.isArray(pair) &&
            typeof pair[0] === "string" &&
            pair.length >= 2
          )
        ) {
          return pair;
        }
        const name = pair[0];
        const rhsPath: StructuralPath = [...path, 1, idx, 1];
        const rhsPtr = pathToPointer(rhsPath);
        rhsByPointer?.set(rhsPtr, pair[1] as JsonExpr);
        const wrappedRhs = wrapExpr(pair[1] as JsonExpr, rhsPath);
        completeCount += 1;
        return [
          name,
          [
            RECORD_BINDING_HOOK,
            ["quote", name],
            [
              "catch",
              wrappedRhs,
              "__hole_err",
              [
                MEMBRANE_ERR_HOOK,
                ["quote", rhsPtr],
                ["quote", name],
                "__hole_err",
              ],
            ],
          ],
        ];
      });
      const rest = node
        .slice(2)
        .map((b, idx) => wrapExpr(b, [...path, idx + 2]));
      return ["let", nextBinds, ...rest];
    }
    return node;
  };

  const wrappedAst = wrapExpr(lowered, []);
  return {
    completeCount: Math.max(completeCount, staticHoles.length === 0 ? 1 : 0),
    holes: staticHoles,
    loweredAst: wrappedAst,
    truncated,
  };
};

const formatLiveBinding = (val: RuntimeVal): string =>
  isDataVal(val) ? JSON.stringify(valToJson(val)) : `<${val.tag}>`;

export interface IncompletePreviewOptions {
  readonly state?: KernelState;
}

/** Evaluates a canonical Lion program with opt-in typed-hole membranes and live sibling binding capture. */
export const evaluateWithTypedHolePreview = (
  ast: JsonExpr,
  env?: Env,
  invalidPointers: Readonly<Record<string, string>> = {},
  maxMembranes = DEFAULT_MAX_MEMBRANES,
  options: IncompletePreviewOptions = {}
): Promise<TypedHolePreviewReport> => {
  const activeState = options.state ?? new KernelState();
  const baseEnv = env ?? defaultEnv();
  const rhsByPointer = new Map<string, JsonExpr>();
  const lowering = lowerAstWithTypedHoles(
    ast,
    invalidPointers,
    maxMembranes,
    rhsByPointer
  );

  const liveBindings: Record<string, string> = {};
  const holeBindings = new Set<string>();
  const dynamicHoles: TypedHoleClosure[] = [];
  let truncated = lowering.truncated;

  const hookEnv = new Map(baseEnv);
  hookEnv.set(
    RECORD_BINDING_HOOK,
    makeHostFn(RECORD_BINDING_HOOK, (args) => {
      const name = args[0]?.tag === "str" ? args[0].value : "";
      const val = args[1] ?? V_NULL;
      if (name !== "") {
        if (val.tag === "hole") {
          holeBindings.add(name);
        } else {
          liveBindings[name] = formatLiveBinding(val);
        }
      }
      return ok(val);
    })
  );
  hookEnv.set(
    MEMBRANE_ERR_HOOK,
    makeHostFn(MEMBRANE_ERR_HOOK, (args) => {
      const pointer = args[0]?.tag === "str" ? args[0].value : "";
      const label = args[1]?.tag === "str" ? args[1].value : "error";
      const errMsg = args[2]?.tag === "str" ? args[2].value : "Runtime error";
      const rhsExpr = rhsByPointer.get(pointer);
      const isHolePropagation =
        errMsg.includes("hole") ||
        astReferencesAny(rhsExpr, holeBindings) ||
        lowering.holes.some(
          (h) => pointer !== "" && h.pointer.startsWith(pointer)
        );
      if (isHolePropagation) {
        holeBindings.add(label);
      } else if (
        canLowerSubexpression(
          lowering.holes.length + dynamicHoles.length,
          maxMembranes
        )
      ) {
        holeBindings.add(label);
        dynamicHoles.push({
          diagnostic: errMsg,
          expectedType: "unknown",
          kind: "runtime_error",
          label,
          path: parsePointerSegments(pointer) ?? [],
          pointer,
          scope: Object.keys(liveBindings),
        });
      } else {
        holeBindings.add(label);
        truncated = true;
      }
      return ok(vHole(label));
    })
  );

  const coreReport = runIncomplete(lowering.loweredAst, hookEnv, activeState);
  const allHoles = [...lowering.holes, ...dynamicHoles].slice(0, maxMembranes);
  const partialResult =
    coreReport.outcome.tag === "ok" && isDataVal(coreReport.outcome.value)
      ? valToJson(coreReport.outcome.value)
      : coreReport.outcome.tag === "ok"
        ? `<${coreReport.outcome.value.tag}>`
        : {
            $hole: "error",
            message:
              coreReport.outcome.tag === "err"
                ? coreReport.outcome.error
                : coreReport.outcome.tag,
          };

  const liveCompleteCount = Math.max(
    Object.keys(liveBindings).length,
    lowering.completeCount,
    coreReport.outcome.tag === "ok" ? 1 : 0
  );

  return Promise.resolve({
    complete: allHoles.length === 0 && coreReport.outcome.tag === "ok",
    completeCount: liveCompleteCount,
    completionPct: computeCompletionPct(liveCompleteCount, allHoles.length),
    holes: allHoles,
    liveBindings,
    mode:
      Object.keys(invalidPointers).length > 0 || dynamicHoles.length > 0
        ? "opt-in-preview"
        : "incomplete-core",
    outcome: coreReport.outcome,
    partialResult,
    truncated,
  });
};

export const buildTypedHolePreviewUi = (
  report: TypedHolePreviewReport,
  fillDrafts?: Readonly<Record<string, string>>
): UiNode =>
  buildTypedHoleInspectorUi(report, {
    ...(fillDrafts === undefined ? {} : { fillDrafts }),
    idPrefix: "typed-hole",
    modeLabel: "Core Typed Holes · Live",
    showFillActions: true,
  });
