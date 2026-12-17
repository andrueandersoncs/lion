/**
 * Lexical-scope structural AST walker projecting canonical 5-in-1 Lion JSON
 * S-expressions into IndexedSemanticNode lists for the Fold Map graph.
 */

import {
  pathToPointer,
  SPECIAL_FORM_NAMES,
  type SpecialFormName,
  type StructuralPath,
} from "@lionlang/core";
import {
  isPlainObj,
  ownEffectTier,
  pushLeaf,
  type WalkState,
  withBox,
} from "./parse-walk-helpers";
import { walkSpecialChildren } from "./parse-walk-special";
import type { EditorBinding } from "./types";

export {
  isPlainObj,
  nodeId,
  rangeForPath,
  type WalkState,
} from "./parse-walk-helpers";

const SPECIAL_FORM_SET = new Set<string>(SPECIAL_FORM_NAMES);

export const walkNode = (
  expr: unknown,
  path: StructuralPath,
  parentId: string | null,
  role: string,
  order: number,
  scope: Map<string, EditorBinding>,
  state: WalkState
): string => {
  const diag = state.diagByPointer.get(pathToPointer(path));
  if (expr === null || typeof expr === "boolean" || typeof expr === "number") {
    return pushLeaf(
      state,
      path,
      parentId,
      role,
      order,
      "literal",
      String(expr),
      {
        value: expr,
      }
    );
  }
  if (typeof expr === "string") {
    if (expr.startsWith("?")) {
      return pushLeaf(state, path, parentId, role, order, "symbol", expr, {
        effectTier: "logic",
        meaning: { kind: "logic-variable" },
        value: expr,
      });
    }
    const bound = scope.get(expr);
    return pushLeaf(state, path, parentId, role, order, "symbol", expr, {
      ...(bound === undefined
        ? { diagnostic: diag?.message ?? `Unbound symbol "${expr}"` }
        : {}),
      meaning:
        bound === undefined
          ? { kind: "unbound" }
          : { binding: bound, kind: "name" },
      value: expr,
    });
  }
  if (isPlainObj(expr)) {
    const entries = Object.entries(expr);
    return withBox(
      state,
      path,
      (id) =>
        entries.map(([k, v], i) =>
          walkNode(v, [...path, k], id, k, i, scope, state)
        ),
      {
        effectTier: "pure",
        kind: "object",
        label: `{${entries.length}}`,
        order,
        parentId,
        quoted: false,
        role,
      }
    );
  }
  if (Array.isArray(expr)) {
    if (expr.length === 0) {
      return pushLeaf(state, path, parentId, role, order, "array", "[]");
    }
    const head = expr[0];
    if (
      typeof head === "string" &&
      SPECIAL_FORM_SET.has(head) &&
      !scope.has(head)
    ) {
      const form = head as SpecialFormName;
      if (form === "hole") {
        return pushLeaf(
          state,
          path,
          parentId,
          role,
          order,
          "hole",
          typeof expr[1] === "string" ? `?${expr[1]}` : "?_",
          {
            ...(diag ? { diagnostic: diag.message } : {}),
            specialForm: "hole",
            ...(typeof expr[1] === "string" ? { value: expr[1] } : {}),
          }
        );
      }
      const tier = ownEffectTier(expr, false);
      return withBox(
        state,
        path,
        (id) => [
          pushLeaf(state, [...path, 0], id, "operator", 0, "symbol", form, {
            effectTier: tier,
            meaning: { kind: "form" },
            value: form,
          }),
          ...walkSpecialChildren(form, expr, path, id, scope, state, walkNode),
        ],
        {
          ...(diag ? { diagnostic: diag.message } : {}),
          effectTier: tier,
          kind: "special-form",
          label: form,
          order,
          parentId,
          quoted: false,
          role,
          specialForm: form,
        }
      );
    }
    return withBox(
      state,
      path,
      (id) => [
        walkNode(head, [...path, 0], id, "callee", 0, scope, state),
        ...expr
          .slice(1)
          .map((a, i) =>
            walkNode(a, [...path, i + 1], id, "arg", i + 1, scope, state)
          ),
      ],
      {
        ...(diag ? { diagnostic: diag.message } : {}),
        effectTier: ownEffectTier(expr, false),
        kind: "call",
        label: typeof head === "string" ? head : "call",
        order,
        parentId,
        quoted: false,
        role,
      }
    );
  }
  return pushLeaf(state, path, parentId, role, order, "literal", String(expr));
};
