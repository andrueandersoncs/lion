/**
 * Static AST analysis, semantic tree projection, linter, hole extraction/fill,
 * effect-tier classification, and Draft 2020-12 JSON Schema for Lion's canonical
 * 5-in-1 JSON S-expression grammar.
 */
import {
  type Diagnostic,
  type EffectTier,
  type HoleDescriptor,
  type SemanticBinding,
  type SemanticNode,
  type StructuralPath,
  type WalkCtx,
  walkExpr,
} from "./analyze-walk.ts";
import { type JsonExpr, PRIM_NAMES } from "./eval-context.ts";
import { isPlainObject } from "./format.ts";

export type {
  Diagnostic,
  EffectTier,
  HoleDescriptor,
  SemanticBinding,
  SemanticKind,
  SemanticNode,
  StructuralPath,
} from "./analyze-walk.ts";

export const SPECIAL_FORM_NAMES = [
  "quote",
  "rat",
  "adt",
  "hole",
  "begin",
  "let",
  "letrec",
  "fn",
  "if",
  "and",
  "or",
  "match",
  "perform",
  "handle",
  "raise",
  "catch",
  "delay",
  "force",
  "eval",
  "rel",
  "fact",
  "retract",
  "rule",
  "query",
  "truth",
  "why",
  "assuming",
  "prove",
  "verify",
  "check-system",
  "disambiguate",
] as const;

export type SpecialFormName = (typeof SPECIAL_FORM_NAMES)[number];

const SPECIAL_FORM_SET = new Set<string>(SPECIAL_FORM_NAMES);
const DEFAULT_PRIMS = new Set<string>([
  ...PRIM_NAMES,
  "bel/T",
  "bel/F",
  "bel/U",
  "bel/C",
]);

export interface AnalysisReport {
  readonly bindings: readonly SemanticBinding[];
  readonly diagnostics: readonly Diagnostic[];
  readonly holes: readonly HoleDescriptor[];
  readonly root: SemanticNode;
}

export const pathToPointer = (path: StructuralPath): string =>
  path.length === 0
    ? ""
    : `/${path
        .map((seg) => String(seg).replace(/~/g, "~0").replace(/\//g, "~1"))
        .join("/")}`;

export const classifyEffectTier = (expr: JsonExpr): EffectTier => {
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return "pure";
  }
  const head = expr[0];
  if (
    head === "prove" ||
    head === "verify" ||
    head === "check-system" ||
    head === "disambiguate"
  ) {
    return "proof";
  }
  if (
    head === "fact" ||
    head === "retract" ||
    head === "perform" ||
    head === "handle" ||
    head === "raise" ||
    head === "catch" ||
    head === "delay" ||
    head === "force" ||
    head === "eval" ||
    head === "store/commit" ||
    head === "bitemp/append" ||
    head === "bitemp/excise"
  ) {
    return "effect";
  }
  if (
    head === "rel" ||
    head === "rule" ||
    head === "query" ||
    head === "truth" ||
    head === "why" ||
    head === "assuming"
  ) {
    return "logic";
  }
  return "pure";
};

/** Statically analyzes a Lion JSON S-expression against the canonical 5-in-1 grammar. */
export const analyze = (
  expr: JsonExpr,
  opts?: { readonly extraGlobals?: readonly string[] }
): AnalysisReport => {
  const knownGlobals = new Set<string>(DEFAULT_PRIMS);
  for (const g of opts?.extraGlobals ?? []) {
    knownGlobals.add(g);
  }
  const ctx: WalkCtx = {
    bindings: [],
    classifyEffectTier,
    diagnostics: [],
    holes: [],
    knownGlobals,
    pathToPointer,
    specialForms: SPECIAL_FORM_SET,
  };
  const root = walkExpr(expr, [], new Set<string>(), ctx);
  return {
    root,
    bindings: ctx.bindings,
    diagnostics: ctx.diagnostics,
    holes: ctx.holes,
  };
};

export const flattenAnalysis = (
  node: SemanticNode
): readonly SemanticNode[] => {
  const out: SemanticNode[] = [node];
  for (const c of node.children) {
    out.push(...flattenAnalysis(c));
  }
  return out;
};

export const lint = (
  expr: JsonExpr,
  opts?: { readonly extraGlobals?: readonly string[] }
): readonly Diagnostic[] => analyze(expr, opts).diagnostics;

export const extractHoles = (expr: JsonExpr): readonly HoleDescriptor[] =>
  analyze(expr).holes;

/** Replaces the sub-expression at an RFC 6901 JSON pointer cleanly (immutable). */
export const fillHoleAtPointer = (
  expr: JsonExpr,
  pointer: string,
  replacement: JsonExpr
): JsonExpr => {
  if (pointer === "" || pointer === "/") {
    return replacement;
  }
  const parts = pointer
    .replace(/^\//, "")
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  const setAt = (node: JsonExpr, idx: number): JsonExpr => {
    if (idx >= parts.length) {
      return replacement;
    }
    const seg = parts[idx] as string;
    if (Array.isArray(node)) {
      const n = Number(seg);
      if (Number.isInteger(n) && n >= 0 && n < node.length) {
        return node.map((item, i) => (i === n ? setAt(item, idx + 1) : item));
      }
      return node;
    }
    if (isPlainObject(node) && seg in node) {
      return {
        ...node,
        [seg]: setAt(node[seg] as JsonExpr, idx + 1),
      };
    }
    return node;
  };
  return setAt(expr, 0);
};
