/**
 * Internal AST walker for Lion's static analyzer (`analyze.ts`).
 * Tracks lexical scopes across `let`, `fn`, `match`, `catch`, `handle`,
 * logic forms (`rel`/`fact`/`retract`/`rule`/`query`/`truth`/`why`/`assuming`),
 * typed holes, and effect-tier propagation.
 */
import type { JsonExpr } from "./eval-context.ts";
import { isPlainObject } from "./format.ts";
import { keyCmp } from "./value.ts";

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

export interface WalkCtx {
  readonly bindings: SemanticBinding[];
  readonly classifyEffectTier: (expr: JsonExpr) => EffectTier;
  readonly diagnostics: Diagnostic[];
  readonly holes: HoleDescriptor[];
  readonly knownGlobals: ReadonlySet<string>;
  readonly pathToPointer: (path: StructuralPath) => string;
  readonly specialForms: ReadonlySet<string>;
}

const LOGIC_HEADS = new Set(
  "rel fact retract rule query truth why assuming".split(" ")
);

const TIER_RANK: Record<EffectTier, number> = {
  pure: 0,
  logic: 1,
  proof: 2,
  effect: 3,
};

const combineTier = (a: EffectTier, b: EffectTier): EffectTier =>
  TIER_RANK[a] >= TIER_RANK[b] ? a : b;

const mkNode = (
  kind: SemanticKind,
  label: string,
  path: StructuralPath,
  pointer: string,
  effectTier: EffectTier = "pure",
  children: SemanticNode[] = [],
  head?: string
): SemanticNode => ({
  kind,
  ...(head === undefined ? {} : { head }),
  label,
  path,
  pointer,
  effectTier,
  children,
});

const sfNode = (
  head: string,
  path: StructuralPath,
  pointer: string,
  effectTier: EffectTier,
  children: SemanticNode[],
  label = head
): SemanticNode =>
  mkNode("special-form", label, path, pointer, effectTier, children, head);

const pushDiag = (
  ctx: WalkCtx,
  code: string,
  message: string,
  path: StructuralPath,
  pointer = ctx.pathToPointer(path)
): void => {
  ctx.diagnostics.push({ code, severity: "error", message, path, pointer });
};

const bindVar = (
  scope: Set<string>,
  ctx: WalkCtx,
  name: string,
  path: StructuralPath
): void => {
  scope.add(name);
  ctx.bindings.push({ name, path });
};

const addPatBinders = (
  pat: JsonExpr,
  patPath: StructuralPath,
  armScope: Set<string>,
  ctx: WalkCtx
): void => {
  if (typeof pat === "string" && pat !== "_") {
    bindVar(armScope, ctx, pat, patPath);
  } else if (Array.isArray(pat)) {
    const ph = pat[0];
    if (ph === "as" && pat.length === 3 && typeof pat[1] === "string") {
      if (pat[1] !== "_") {
        bindVar(armScope, ctx, pat[1], [...patPath, 1]);
      }
      if (pat[2] !== undefined) {
        addPatBinders(pat[2] as JsonExpr, [...patPath, 2], armScope, ctx);
      }
    } else if (ph === "obj" && pat.length === 2 && isPlainObject(pat[1])) {
      for (const k of Object.keys(pat[1]).sort(keyCmp)) {
        addPatBinders(pat[1][k] as JsonExpr, [...patPath, 1, k], armScope, ctx);
      }
    } else if (ph === "or") {
      if (pat.length < 2) {
        pushDiag(
          ctx,
          "invalid-or-pattern",
          'match: "or" pattern requires at least one alternative',
          patPath
        );
      } else {
        const firstScope = new Set<string>();
        addPatBinders(pat[1] as JsonExpr, [...patPath, 1], firstScope, ctx);
        const shared = new Set(firstScope);
        let mismatched = false;
        for (let j = 2; j < pat.length; j++) {
          const altScope = new Set<string>();
          addPatBinders(pat[j] as JsonExpr, [...patPath, j], altScope, ctx);
          if (
            altScope.size !== firstScope.size ||
            ![...firstScope].every((v) => altScope.has(v))
          ) {
            mismatched = true;
          }
          for (const v of shared) {
            if (!altScope.has(v)) {
              shared.delete(v);
            }
          }
        }
        if (mismatched) {
          pushDiag(
            ctx,
            "asymmetric-or-pattern",
            'match: "or" pattern alternatives must bind the exact same variables',
            patPath
          );
        }
        for (const v of shared) {
          armScope.add(v);
        }
      }
    } else if ((ph === "adt" && typeof pat[1] === "string") || ph === "list") {
      const start = ph === "adt" ? 2 : 1;
      for (let j = start; j < pat.length; j++) {
        addPatBinders(pat[j] as JsonExpr, [...patPath, j], armScope, ctx);
      }
    }
  }
};

export const walkExpr = (
  expr: JsonExpr,
  path: StructuralPath,
  scope: ReadonlySet<string>,
  ctx: WalkCtx
): SemanticNode => {
  const pointer = ctx.pathToPointer(path);
  if (expr === null || typeof expr === "boolean" || typeof expr === "number") {
    return mkNode("literal", String(expr), path, pointer);
  }
  if (typeof expr === "string") {
    if (
      !(expr.startsWith("?") || scope.has(expr) || ctx.knownGlobals.has(expr))
    ) {
      pushDiag(
        ctx,
        "unbound-symbol",
        `Unbound symbol "${expr}"`,
        path,
        pointer
      );
    }
    return mkNode("symbol", expr, path, pointer);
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
    return mkNode("object", "object", path, pointer, tier, children);
  }
  if (expr.length === 0) {
    return mkNode("literal", "[]", path, pointer);
  }

  const head = expr[0];
  if (
    typeof head === "string" &&
    ctx.specialForms.has(head) &&
    !scope.has(head)
  ) {
    const baseTier = ctx.classifyEffectTier(expr);
    if (head === "quote" || head === "rat") {
      if (head === "quote" && expr.length !== 2) {
        pushDiag(ctx, "arity", "quote expects 1 argument", path, pointer);
      }
      return sfNode(head, path, pointer, "pure", []);
    }
    if (head === "hole") {
      const label = typeof expr[1] === "string" ? expr[1] : "_";
      if (typeof expr[1] !== "string") {
        pushDiag(
          ctx,
          "invalid-hole",
          "hole expects a label string",
          path,
          pointer
        );
      }
      ctx.holes.push({ label, path, pointer, scope: [...scope].sort(keyCmp) });
      return mkNode("hole", `?${label}`, path, pointer, "pure", [], "hole");
    }

    const children: SemanticNode[] = [];
    let tier: EffectTier = baseTier;
    const visit = (
      sub: JsonExpr,
      subPath: StructuralPath,
      subScope: ReadonlySet<string>
    ): void => {
      const child = walkExpr(sub, subPath, subScope, ctx);
      children.push(child);
      tier = combineTier(tier, child.effectTier);
    };

    if (head === "let") {
      const nextScope = new Set(scope);
      const binds = expr[1];
      if (Array.isArray(binds)) {
        for (let i = 0; i < binds.length; i++) {
          const pair = binds[i];
          if (Array.isArray(pair) && typeof pair[0] === "string") {
            const isFnLit =
              !nextScope.has("fn") &&
              Array.isArray(pair[1]) &&
              pair[1][0] === "fn";
            visit(
              pair[1] as JsonExpr,
              [...path, 1, i, 1],
              isFnLit ? new Set([...nextScope, pair[0]]) : nextScope
            );
            bindVar(nextScope, ctx, pair[0], [...path, 1, i, 0]);
          } else {
            pushDiag(
              ctx,
              "invalid-let-binding",
              "let binding must be [name, expr]",
              [...path, 1, i]
            );
          }
        }
      } else {
        pushDiag(
          ctx,
          "invalid-let",
          "let expects binding array",
          path,
          pointer
        );
      }
      for (let i = 2; i < expr.length; i++) {
        visit(expr[i] as JsonExpr, [...path, i], nextScope);
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (head === "letrec") {
      const nextScope = new Set(scope);
      const binds = expr[1];
      if (Array.isArray(binds)) {
        for (let i = 0; i < binds.length; i++) {
          const pair = binds[i];
          if (Array.isArray(pair) && typeof pair[0] === "string") {
            bindVar(nextScope, ctx, pair[0], [...path, 1, i, 0]);
          } else {
            pushDiag(
              ctx,
              "invalid-letrec-binding",
              "letrec binding must be [name, fnExpr]",
              [...path, 1, i]
            );
          }
        }
        for (let i = 0; i < binds.length; i++) {
          const pair = binds[i];
          if (
            Array.isArray(pair) &&
            pair.length === 2 &&
            typeof pair[0] === "string"
          ) {
            const rhs = pair[1];
            if (
              !Array.isArray(rhs) ||
              rhs.length !== 3 ||
              rhs[0] !== "fn" ||
              !Array.isArray(rhs[1])
            ) {
              pushDiag(
                ctx,
                "invalid-letrec-rhs",
                `letrec binding "${pair[0]}" must be a ["fn", [params...], body] literal`,
                [...path, 1, i, 1]
              );
              visit(rhs as JsonExpr, [...path, 1, i, 1], nextScope);
            } else if (nextScope.has("fn") && !scope.has("fn")) {
              const fnPath = [...path, 1, i, 1];
              const fnScope = new Set(nextScope);
              for (let pi = 0; pi < rhs[1].length; pi++) {
                if (typeof rhs[1][pi] === "string") {
                  bindVar(fnScope, ctx, rhs[1][pi] as string, [
                    ...fnPath,
                    1,
                    pi,
                  ]);
                }
              }
              const bodyNode = walkExpr(
                rhs[2] as JsonExpr,
                [...fnPath, 2],
                fnScope,
                ctx
              );
              children.push(
                sfNode(
                  "fn",
                  fnPath,
                  ctx.pathToPointer(fnPath),
                  bodyNode.effectTier,
                  [bodyNode]
                )
              );
              tier = combineTier(tier, bodyNode.effectTier);
            } else {
              visit(rhs as JsonExpr, [...path, 1, i, 1], nextScope);
            }
          }
        }
      } else {
        pushDiag(
          ctx,
          "invalid-letrec",
          "letrec expects binding array",
          path,
          pointer
        );
      }
      if (expr.length !== 3) {
        pushDiag(
          ctx,
          "invalid-letrec-arity",
          'letrec expects ["letrec", bindings, body]',
          path,
          pointer
        );
      }
      if (expr[2] !== undefined) {
        visit(expr[2] as JsonExpr, [...path, 2], nextScope);
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (head === "fn") {
      const nextScope = new Set(scope);
      const params = expr[1];
      if (Array.isArray(params)) {
        for (let i = 0; i < params.length; i++) {
          if (typeof params[i] === "string") {
            bindVar(nextScope, ctx, params[i] as string, [...path, 1, i]);
          }
        }
      } else {
        pushDiag(
          ctx,
          "invalid-fn",
          "fn expects parameter name array",
          path,
          pointer
        );
      }
      if (expr[2] !== undefined) {
        visit(expr[2] as JsonExpr, [...path, 2], nextScope);
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (head === "match") {
      if (expr[1] !== undefined) {
        visit(expr[1] as JsonExpr, [...path, 1], scope);
      }
      for (let i = 2; i < expr.length; i++) {
        const arm = expr[i];
        if (Array.isArray(arm) && (arm.length === 2 || arm.length === 3)) {
          const armScope = new Set(scope);
          addPatBinders(arm[0] as JsonExpr, [...path, i, 0], armScope, ctx);
          if (arm.length === 3) {
            const guard = arm[1];
            if (
              Array.isArray(guard) &&
              guard[0] === "when" &&
              guard.length === 2
            ) {
              visit(guard[1] as JsonExpr, [...path, i, 1, 1], armScope);
            } else {
              pushDiag(
                ctx,
                "invalid-match-guard",
                'match guard must be ["when", predicate]',
                [...path, i, 1]
              );
            }
            visit(arm[2] as JsonExpr, [...path, i, 2], armScope);
          } else {
            visit(arm[1] as JsonExpr, [...path, i, 1], armScope);
          }
        }
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (head === "catch") {
      if (expr[1] !== undefined) {
        visit(expr[1] as JsonExpr, [...path, 1], scope);
      }
      const hScope = new Set(scope);
      if (typeof expr[2] === "string") {
        bindVar(hScope, ctx, expr[2], [...path, 2]);
      }
      if (expr[3] !== undefined) {
        visit(expr[3] as JsonExpr, [...path, 3], hScope);
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (head === "handle") {
      if (expr[1] !== undefined) {
        visit(expr[1] as JsonExpr, [...path, 1], scope);
      }
      if (Array.isArray(expr[2])) {
        for (let i = 0; i < expr[2].length; i++) {
          const cl = expr[2][i];
          if (Array.isArray(cl) && cl.length >= 4) {
            const cScope = new Set(scope);
            for (const bi of [1, 2]) {
              if (typeof cl[bi] === "string") {
                bindVar(cScope, ctx, cl[bi] as string, [...path, 2, i, bi]);
              }
            }
            visit(cl[3] as JsonExpr, [...path, 2, i, 3], cScope);
          }
        }
      }
      const retClause = expr[3];
      if (Array.isArray(retClause) && retClause.length === 2) {
        const rScope = new Set(scope);
        if (typeof retClause[0] === "string") {
          bindVar(rScope, ctx, retClause[0], [...path, 3, 0]);
        }
        visit(retClause[1] as JsonExpr, [...path, 3, 1], rScope);
      }
      return sfNode(head, path, pointer, tier, children);
    }

    if (LOGIC_HEADS.has(head)) {
      const walkAtomArgs = (
        atom: JsonExpr,
        aPath: StructuralPath,
        skipVars: boolean
      ): void => {
        if (!Array.isArray(atom) || typeof atom[0] !== "string") {
          return;
        }
        for (let j = 1; j < atom.length; j++) {
          const arg = atom[j] as JsonExpr;
          if (skipVars && typeof arg === "string" && arg.startsWith("?")) {
            continue;
          }
          visit(arg, [...aPath, j], scope);
        }
      };
      const walkGoal = (g: JsonExpr, gPath: StructuralPath): void => {
        if (!Array.isArray(g) || typeof g[0] !== "string") {
          return;
        }
        if (g[0] === "not" && g.length === 2) {
          walkGoal(g[1] as JsonExpr, [...gPath, 1]);
        } else if (g[0] === "exists" && g.length === 3) {
          walkGoal(g[2] as JsonExpr, [...gPath, 2]);
        } else if (g[0] === "when" && g.length === 2) {
          visit(g[1] as JsonExpr, [...gPath, 1], scope);
        } else if (g[0] === "bind" && g.length === 3) {
          visit(g[2] as JsonExpr, [...gPath, 2], scope);
        } else {
          walkAtomArgs(g, gPath, true);
        }
      };
      if (head === "fact" || head === "retract" || head === "rel") {
        for (let i = 2; i < expr.length; i++) {
          visit(expr[i] as JsonExpr, [...path, i], scope);
        }
      } else if (head === "assuming") {
        if (Array.isArray(expr[1])) {
          for (let i = 0; i < expr[1].length; i++) {
            walkAtomArgs(expr[1][i] as JsonExpr, [...path, 1, i], false);
          }
        }
        if (expr[2] !== undefined) {
          visit(expr[2] as JsonExpr, [...path, 2], scope);
        }
      } else if (head === "truth" || head === "why") {
        if (expr[1] !== undefined) {
          walkAtomArgs(expr[1] as JsonExpr, [...path, 1], false);
        }
      } else {
        for (let i = head === "rule" ? 2 : 1; i < expr.length; i++) {
          walkGoal(expr[i] as JsonExpr, [...path, i]);
        }
      }
      const label = typeof expr[1] === "string" ? `${head} ${expr[1]}` : head;
      return sfNode(head, path, pointer, tier, children, label);
    }

    const startIdx = head === "adt" || head === "perform" ? 2 : 1;
    for (let i = startIdx; i < expr.length; i++) {
      visit(expr[i] as JsonExpr, [...path, i], scope);
    }
    return sfNode(head, path, pointer, tier, children);
  }

  const children: SemanticNode[] = [];
  let tier: EffectTier = ctx.classifyEffectTier(expr);
  for (let i = 0; i < expr.length; i++) {
    const child = walkExpr(expr[i] as JsonExpr, [...path, i], scope, ctx);
    children.push(child);
    tier = combineTier(tier, child.effectTier);
  }
  return mkNode(
    "call",
    typeof head === "string" ? head : "call",
    path,
    pointer,
    tier,
    children,
    typeof head === "string" ? head : undefined
  );
};
