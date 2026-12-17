/**
 * Special-form child walkers (`let`, `fn`, `match`, `handle`, `rel`, `rule`,
 * `query`, `assuming`, `catch`, `adt`, `perform`) for `parse-walk.ts`.
 */

import {
  pathToPointer,
  type SpecialFormName,
  type StructuralPath,
} from "@lionlang/core";
import {
  bindSym,
  type NodeWalker,
  pushLeaf,
  type WalkState,
  walkLogicGoal,
  walkQuoted,
  walkRelationName,
  withBox,
} from "./parse-walk-helpers";
import type { EditorBinding } from "./types";

const walkLetChildren = (
  expr: readonly unknown[],
  path: StructuralPath,
  id: string,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  walkExpr: NodeWalker
): string[] => {
  const nextScope = new Map(scope);
  const out: string[] = [];
  const binds = expr[1];
  if (Array.isArray(binds)) {
    const bPath = [...path, 1];
    out.push(
      withBox(
        state,
        bPath,
        (bId) =>
          binds.map((pair, i) => {
            const pPath = [...bPath, i];
            if (!(Array.isArray(pair) && typeof pair[0] === "string")) {
              return walkExpr(
                pair,
                pPath,
                bId,
                "binding-pair",
                i,
                nextScope,
                state
              );
            }
            const pairName = pair[0];
            const namePath = [...pPath, 0];
            const binding: EditorBinding = {
              id: `let:${pathToPointer(namePath)}`,
              kind: "let",
              name: pairName,
              path: namePath,
            };
            const pId = withBox(
              state,
              pPath,
              (boxId) => {
                const kids = [
                  pushLeaf(
                    state,
                    namePath,
                    boxId,
                    "binding",
                    0,
                    "symbol",
                    pairName,
                    {
                      meaning: { binding, kind: "binding" },
                      value: pairName,
                    }
                  ),
                ];
                if (pair.length > 1) {
                  kids.push(
                    walkExpr(
                      pair[1],
                      [...pPath, 1],
                      boxId,
                      "value",
                      1,
                      nextScope,
                      state
                    )
                  );
                }
                return kids;
              },
              {
                effectTier: "pure",
                kind: "array",
                label: pairName,
                order: i,
                parentId: bId,
                quoted: false,
                role: "binding-pair",
              }
            );
            nextScope.set(pairName, binding);
            return pId;
          }),
        {
          effectTier: "pure",
          kind: "array",
          label: `[${binds.length}]`,
          order: 1,
          parentId: id,
          quoted: false,
          role: "bindings",
        }
      )
    );
  } else if (expr.length > 1) {
    out.push(walkExpr(binds, [...path, 1], id, "bindings", 1, scope, state));
  }
  for (let i = 2; i < expr.length; i += 1) {
    out.push(walkExpr(expr[i], [...path, i], id, "body", i, nextScope, state));
  }
  return out;
};

const walkFnChildren = (
  expr: readonly unknown[],
  path: StructuralPath,
  id: string,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  walkExpr: NodeWalker
): string[] => {
  const nextScope = new Map(scope);
  const out: string[] = [];
  const params = expr[1];
  if (Array.isArray(params)) {
    const pPath = [...path, 1];
    out.push(
      withBox(
        state,
        pPath,
        (pId) =>
          params.map((p, i) =>
            typeof p === "string"
              ? bindSym(
                  state,
                  nextScope,
                  [...pPath, i],
                  pId,
                  "param",
                  i,
                  p,
                  "parameter"
                )
              : walkExpr(p, [...pPath, i], pId, "param", i, nextScope, state)
          ),
        {
          effectTier: "pure",
          kind: "array",
          label: `[${params.length}]`,
          order: 1,
          parentId: id,
          quoted: false,
          role: "parameters",
        }
      )
    );
  }
  for (let i = 2; i < expr.length; i += 1) {
    out.push(walkExpr(expr[i], [...path, i], id, "body", i, nextScope, state));
  }
  return out;
};

const walkPattern = (
  pat: unknown,
  path: StructuralPath,
  parentId: string,
  order: number,
  scope: Map<string, EditorBinding>,
  state: WalkState
): string => {
  if (typeof pat === "string") {
    return pat === "_"
      ? pushLeaf(state, path, parentId, "pattern", order, "symbol", pat, {
          meaning: { kind: "data" },
          value: pat,
        })
      : bindSym(
          state,
          scope,
          path,
          parentId,
          "pattern",
          order,
          pat,
          "parameter"
        );
  }
  if (Array.isArray(pat) && pat.length > 0 && typeof pat[0] === "string") {
    return withBox(
      state,
      path,
      (id) => [
        walkQuoted(pat[0], [...path, 0], id, "tag", 0, state),
        ...pat
          .slice(1)
          .map((sub, i) =>
            walkPattern(sub, [...path, i + 1], id, i + 1, scope, state)
          ),
      ],
      {
        effectTier: "pure",
        kind: "array",
        label: pat[0],
        order,
        parentId,
        quoted: false,
        role: "pattern",
      }
    );
  }
  return walkQuoted(pat, path, parentId, "pattern", order, state);
};

const walkHandleChildren = (
  expr: readonly unknown[],
  path: StructuralPath,
  id: string,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  walkExpr: NodeWalker
): string[] => {
  const kids: string[] = [];
  if (expr.length > 1) {
    kids.push(walkExpr(expr[1], [...path, 1], id, "body", 1, scope, state));
  }
  for (let i = 2; i < expr.length; i += 1) {
    const cl = expr[i];
    const cPath = [...path, i];
    if (Array.isArray(cl) && cl.length >= 3) {
      const cScope = new Map(scope);
      kids.push(
        withBox(
          state,
          cPath,
          (cId) => {
            const pKids = [
              walkQuoted(cl[0], [...cPath, 0], cId, "effect", 0, state),
            ];
            if (Array.isArray(cl[1])) {
              pKids.push(
                withBox(
                  state,
                  [...cPath, 1],
                  (pId) =>
                    (cl[1] as readonly unknown[]).map((p, j) =>
                      typeof p === "string"
                        ? bindSym(
                            state,
                            cScope,
                            [...cPath, 1, j],
                            pId,
                            "param",
                            j,
                            p,
                            "parameter"
                          )
                        : walkExpr(
                            p,
                            [...cPath, 1, j],
                            pId,
                            "param",
                            j,
                            cScope,
                            state
                          )
                    ),
                  {
                    effectTier: "effect",
                    kind: "array",
                    label: `[${cl[1].length}]`,
                    order: 1,
                    parentId: cId,
                    quoted: false,
                    role: "parameters",
                  }
                )
              );
            }
            pKids.push(
              walkExpr(cl[2], [...cPath, 2], cId, "handler", 2, cScope, state)
            );
            return pKids;
          },
          {
            effectTier: "effect",
            kind: "array",
            label: typeof cl[0] === "string" ? cl[0] : "handler",
            order: i,
            parentId: id,
            quoted: false,
            role: "clause",
          }
        )
      );
    } else {
      kids.push(walkExpr(cl, cPath, id, "clause", i, scope, state));
    }
  }
  return kids;
};

export const walkSpecialChildren = (
  head: SpecialFormName,
  expr: readonly unknown[],
  path: StructuralPath,
  id: string,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  walkExpr: NodeWalker
): string[] => {
  if (head === "quote" || head === "rat") {
    return expr
      .slice(1)
      .map((x, i) =>
        walkQuoted(x, [...path, i + 1], id, "quoted", i + 1, state)
      );
  }
  if (head === "let") {
    return walkLetChildren(expr, path, id, scope, state, walkExpr);
  }
  if (head === "fn") {
    return walkFnChildren(expr, path, id, scope, state, walkExpr);
  }
  if (head === "handle") {
    return walkHandleChildren(expr, path, id, scope, state, walkExpr);
  }
  if (head === "begin") {
    const seq = new Map(scope);
    return expr
      .slice(1)
      .map((x, i) =>
        walkExpr(x, [...path, i + 1], id, "sequence-item", i + 1, seq, state)
      );
  }
  if (head === "if") {
    const roles = ["condition", "then", "else"];
    return expr
      .slice(1)
      .map((x, i) =>
        walkExpr(
          x,
          [...path, i + 1],
          id,
          roles[i] ?? "arg",
          i + 1,
          scope,
          state
        )
      );
  }
  if (head === "match") {
    const kids: string[] = [];
    if (expr.length > 1) {
      kids.push(
        walkExpr(expr[1], [...path, 1], id, "scrutinee", 1, scope, state)
      );
    }
    for (let i = 2; i < expr.length; i += 1) {
      const cl = expr[i];
      const cPath = [...path, i];
      if (Array.isArray(cl) && cl.length >= 2) {
        const cScope = new Map(scope);
        kids.push(
          withBox(
            state,
            cPath,
            (cId) => [
              walkPattern(cl[0], [...cPath, 0], cId, 0, cScope, state),
              walkExpr(cl[1], [...cPath, 1], cId, "body", 1, cScope, state),
            ],
            {
              effectTier: "pure",
              kind: "array",
              label: "case",
              order: i,
              parentId: id,
              quoted: false,
              role: "clause",
            }
          )
        );
      } else {
        kids.push(walkExpr(cl, cPath, id, "clause", i, scope, state));
      }
    }
    return kids;
  }
  if (head === "rel" || head === "fact" || head === "retract") {
    const kids: string[] = [];
    if (expr.length > 1) {
      kids.push(
        walkRelationName(
          expr[1],
          [...path, 1],
          id,
          head === "rel" ? "binding" : "relation",
          1,
          scope,
          state,
          head === "rel",
          walkExpr
        )
      );
    }
    for (let i = 2; i < expr.length; i += 1) {
      kids.push(
        walkExpr(
          expr[i],
          [...path, i],
          id,
          head === "rel" ? "schema" : "arg",
          i,
          scope,
          state
        )
      );
    }
    return kids;
  }
  if (head === "rule") {
    const kids: string[] = [];
    if (expr.length > 1) {
      kids.push(walkQuoted(expr[1], [...path, 1], id, "rule-id", 1, state));
    }
    if (expr.length > 2) {
      kids.push(
        walkLogicGoal(
          expr[2],
          [...path, 2],
          id,
          "head",
          2,
          scope,
          state,
          walkExpr
        )
      );
    }
    for (let i = 3; i < expr.length; i += 1) {
      kids.push(
        walkLogicGoal(
          expr[i],
          [...path, i],
          id,
          "goal",
          i,
          scope,
          state,
          walkExpr
        )
      );
    }
    return kids;
  }
  if (head === "query" || head === "truth" || head === "why") {
    return expr
      .slice(1)
      .map((x, i) =>
        walkLogicGoal(
          x,
          [...path, i + 1],
          id,
          "goal",
          i + 1,
          scope,
          state,
          walkExpr
        )
      );
  }
  if (head === "assuming") {
    const kids: string[] = [];
    if (Array.isArray(expr[1])) {
      const aPath = [...path, 1];
      kids.push(
        withBox(
          state,
          aPath,
          (aId) =>
            (expr[1] as readonly unknown[]).map((x, i) =>
              walkLogicGoal(
                x,
                [...aPath, i],
                aId,
                "change",
                i,
                scope,
                state,
                walkExpr
              )
            ),
          {
            effectTier: "logic",
            kind: "array",
            label: `[${expr[1].length}]`,
            order: 1,
            parentId: id,
            quoted: false,
            role: "changes",
          }
        )
      );
    }
    if (expr.length > 2) {
      kids.push(walkExpr(expr[2], [...path, 2], id, "body", 2, scope, state));
    }
    return kids;
  }
  if (head === "catch") {
    const kids: string[] = [];
    if (expr.length > 1) {
      kids.push(walkExpr(expr[1], [...path, 1], id, "body", 1, scope, state));
    }
    const nextScope = new Map(scope);
    if (typeof expr[2] === "string") {
      kids.push(
        bindSym(
          state,
          nextScope,
          [...path, 2],
          id,
          "binding",
          2,
          expr[2],
          "parameter"
        )
      );
    }
    if (expr.length > 3) {
      kids.push(
        walkExpr(expr[3], [...path, 3], id, "handler", 3, nextScope, state)
      );
    }
    return kids;
  }
  if (head === "adt" || head === "perform") {
    const kids: string[] = [];
    if (expr.length > 1) {
      kids.push(walkQuoted(expr[1], [...path, 1], id, "tag", 1, state));
    }
    for (let i = 2; i < expr.length; i += 1) {
      kids.push(walkExpr(expr[i], [...path, i], id, "arg", i, scope, state));
    }
    return kids;
  }
  return expr
    .slice(1)
    .map((x, i) =>
      walkExpr(x, [...path, i + 1], id, "arg", i + 1, scope, state)
    );
};
