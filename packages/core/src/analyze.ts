/**
 * Static AST analysis, semantic tree projection, linter, hole extraction/fill,
 * effect-tier classification, and Draft 2020-12 JSON Schema for Lion's canonical
 * 5-in-1 JSON S-expression grammar.
 */
import { type JsonExpr, PRIM_NAMES } from "./eval-context.ts";
import { isPlainObject } from "./format.ts";
import { keyCmp } from "./value.ts";

export const SPECIAL_FORM_NAMES = [
  "quote",
  "rat",
  "adt",
  "hole",
  "begin",
  "let",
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

export type StructuralPath = readonly (string | number)[];

export type EffectTier = "pure" | "logic" | "proof" | "effect";

export type SemanticKind =
  | "literal"
  | "symbol"
  | "special-form"
  | "call"
  | "object"
  | "hole";

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  readonly path: StructuralPath;
  readonly pointer: string;
  readonly severity: "error" | "warning";
}

export interface SemanticBinding {
  readonly name: string;
  readonly path: StructuralPath;
}

export interface SemanticNode {
  readonly children: readonly SemanticNode[];
  readonly effectTier: EffectTier;
  readonly head?: string;
  readonly kind: SemanticKind;
  readonly label: string;
  readonly path: StructuralPath;
  readonly pointer: string;
}

export interface HoleDescriptor {
  readonly label: string;
  readonly path: StructuralPath;
  readonly pointer: string;
  readonly scope: readonly string[];
}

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
    head === "raise" ||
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

const TIER_RANK: Record<EffectTier, number> = {
  pure: 0,
  logic: 1,
  proof: 2,
  effect: 3,
};

const combineTier = (a: EffectTier, b: EffectTier): EffectTier =>
  TIER_RANK[a] >= TIER_RANK[b] ? a : b;

interface WalkCtx {
  readonly bindings: SemanticBinding[];
  readonly diagnostics: Diagnostic[];
  readonly holes: HoleDescriptor[];
  readonly knownGlobals: ReadonlySet<string>;
}

const walkExpr = (
  expr: JsonExpr,
  path: StructuralPath,
  scope: ReadonlySet<string>,
  ctx: WalkCtx
): SemanticNode => {
  const pointer = pathToPointer(path);
  if (expr === null || typeof expr === "boolean" || typeof expr === "number") {
    return {
      kind: "literal",
      label: String(expr),
      path,
      pointer,
      effectTier: "pure",
      children: [],
    };
  }
  if (typeof expr === "string") {
    if (
      !(expr.startsWith("?") || scope.has(expr) || ctx.knownGlobals.has(expr))
    ) {
      ctx.diagnostics.push({
        code: "unbound-symbol",
        severity: "error",
        message: `Unbound symbol "${expr}"`,
        path,
        pointer,
      });
    }
    return {
      kind: "symbol",
      label: expr,
      path,
      pointer,
      effectTier: "pure",
      children: [],
    };
  }
  if (!Array.isArray(expr)) {
    const children: SemanticNode[] = [];
    let tier: EffectTier = "pure";
    if (isPlainObject(expr)) {
      for (const k of Object.keys(expr).sort(keyCmp)) {
        const child = walkExpr(expr[k] as JsonExpr, [...path, k], scope, ctx);
        children.push(child);
        tier = combineTier(tier, child.effectTier);
      }
    }
    return {
      kind: "object",
      label: "object",
      path,
      pointer,
      effectTier: tier,
      children,
    };
  }
  if (expr.length === 0) {
    return {
      kind: "literal",
      label: "[]",
      path,
      pointer,
      effectTier: "pure",
      children: [],
    };
  }

  const head = expr[0];
  if (
    typeof head === "string" &&
    SPECIAL_FORM_SET.has(head) &&
    !scope.has(head)
  ) {
    const baseTier = classifyEffectTier(expr);
    if (head === "quote" || head === "rat") {
      if (head === "quote" && expr.length !== 2) {
        ctx.diagnostics.push({
          code: "arity",
          severity: "error",
          message: "quote expects 1 argument",
          path,
          pointer,
        });
      }
      return {
        kind: "special-form",
        head,
        label: head,
        path,
        pointer,
        effectTier: "pure",
        children: [],
      };
    }
    if (head === "hole") {
      const label = typeof expr[1] === "string" ? expr[1] : "_";
      if (typeof expr[1] !== "string") {
        ctx.diagnostics.push({
          code: "invalid-hole",
          severity: "error",
          message: "hole expects a label string",
          path,
          pointer,
        });
      }
      ctx.holes.push({ label, path, pointer, scope: [...scope].sort(keyCmp) });
      return {
        kind: "hole",
        head: "hole",
        label: `?${label}`,
        path,
        pointer,
        effectTier: "pure",
        children: [],
      };
    }
    if (head === "let") {
      const nextScope = new Set(scope);
      const children: SemanticNode[] = [];
      let tier: EffectTier = baseTier;
      const binds = expr[1];
      if (Array.isArray(binds)) {
        for (let i = 0; i < binds.length; i++) {
          const pair = binds[i];
          if (Array.isArray(pair) && typeof pair[0] === "string") {
            const isFnLit =
              !nextScope.has("fn") &&
              Array.isArray(pair[1]) &&
              pair[1][0] === "fn";
            const valScope = isFnLit
              ? new Set([...nextScope, pair[0]])
              : nextScope;
            const valNode = walkExpr(
              pair[1] as JsonExpr,
              [...path, 1, i, 1],
              valScope,
              ctx
            );
            children.push(valNode);
            tier = combineTier(tier, valNode.effectTier);
            nextScope.add(pair[0]);
            ctx.bindings.push({ name: pair[0], path: [...path, 1, i, 0] });
          } else {
            ctx.diagnostics.push({
              code: "invalid-let-binding",
              severity: "error",
              message: "let binding must be [name, expr]",
              path: [...path, 1, i],
              pointer: pathToPointer([...path, 1, i]),
            });
          }
        }
      } else {
        ctx.diagnostics.push({
          code: "invalid-let",
          severity: "error",
          message: "let expects binding array",
          path,
          pointer,
        });
      }
      for (let i = 2; i < expr.length; i++) {
        const bodyNode = walkExpr(
          expr[i] as JsonExpr,
          [...path, i],
          nextScope,
          ctx
        );
        children.push(bodyNode);
        tier = combineTier(tier, bodyNode.effectTier);
      }
      return {
        kind: "special-form",
        head,
        label: head,
        path,
        pointer,
        effectTier: tier,
        children,
      };
    }
    if (head === "fn") {
      const nextScope = new Set(scope);
      const params = expr[1];
      if (Array.isArray(params)) {
        for (let i = 0; i < params.length; i++) {
          const p = params[i];
          if (typeof p === "string") {
            nextScope.add(p);
            ctx.bindings.push({ name: p, path: [...path, 1, i] });
          }
        }
      } else {
        ctx.diagnostics.push({
          code: "invalid-fn",
          severity: "error",
          message: "fn expects parameter name array",
          path,
          pointer,
        });
      }
      const children: SemanticNode[] = [];
      let tier: EffectTier = baseTier;
      if (expr[2] !== undefined) {
        const bodyNode = walkExpr(
          expr[2] as JsonExpr,
          [...path, 2],
          nextScope,
          ctx
        );
        children.push(bodyNode);
        tier = combineTier(tier, bodyNode.effectTier);
      }
      return {
        kind: "special-form",
        head,
        label: head,
        path,
        pointer,
        effectTier: tier,
        children,
      };
    }
    if (
      head === "rel" ||
      head === "fact" ||
      head === "retract" ||
      head === "rule" ||
      head === "query" ||
      head === "truth" ||
      head === "why" ||
      head === "assuming"
    ) {
      // Logic forms have relation names / logic variables in special positions.
      const children: SemanticNode[] = [];
      let tier: EffectTier = baseTier;
      const startIdx =
        head === "fact" || head === "retract" ? 2 : head === "rel" ? 2 : -1;
      if (startIdx >= 0) {
        for (let i = startIdx; i < expr.length; i++) {
          const child = walkExpr(expr[i] as JsonExpr, [...path, i], scope, ctx);
          children.push(child);
          tier = combineTier(tier, child.effectTier);
        }
      } else if (head === "assuming" && expr[2] !== undefined) {
        const bodyNode = walkExpr(
          expr[2] as JsonExpr,
          [...path, 2],
          scope,
          ctx
        );
        children.push(bodyNode);
        tier = combineTier(tier, bodyNode.effectTier);
      }
      return {
        kind: "special-form",
        head,
        label: typeof expr[1] === "string" ? `${head} ${expr[1]}` : head,
        path,
        pointer,
        effectTier: tier,
        children,
      };
    }

    const children: SemanticNode[] = [];
    let tier: EffectTier = baseTier;
    const startIdx = head === "adt" || head === "perform" ? 2 : 1;
    for (let i = startIdx; i < expr.length; i++) {
      const child = walkExpr(expr[i] as JsonExpr, [...path, i], scope, ctx);
      children.push(child);
      tier = combineTier(tier, child.effectTier);
    }
    return {
      kind: "special-form",
      head,
      label: head,
      path,
      pointer,
      effectTier: tier,
      children,
    };
  }

  // Regular call expression
  const children: SemanticNode[] = [];
  let tier: EffectTier = classifyEffectTier(expr);
  for (let i = 0; i < expr.length; i++) {
    const child = walkExpr(expr[i] as JsonExpr, [...path, i], scope, ctx);
    children.push(child);
    tier = combineTier(tier, child.effectTier);
  }
  return {
    kind: "call",
    ...(typeof head === "string" ? { head } : {}),
    label: typeof head === "string" ? head : "call",
    path,
    pointer,
    effectTier: tier,
    children,
  };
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
    diagnostics: [],
    holes: [],
    knownGlobals,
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
