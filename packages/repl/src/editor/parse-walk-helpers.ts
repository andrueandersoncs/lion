/**
 * Structural AST node-building primitives and quoted-payload walker for `parse-walk.ts`.
 */

import {
  classifyEffectTier,
  type Diagnostic,
  type EffectTier,
  pathToPointer,
  type SpecialFormName,
  type StructuralPath,
} from "@lionlang/core";
import { findNodeAtLocation, type Node as JsonNode } from "jsonc-parser";
import { formatNodeIdFromPointer } from "./parse-kernel";
import type {
  EditorBinding,
  EditorNodeKind,
  IndexedSemanticNode,
  SourceRange,
  StringMeaning,
} from "./types";

const ZERO_RANGE: SourceRange = { from: 0, to: 0 };

export const nodeId = (path: StructuralPath): string =>
  formatNodeIdFromPointer(path.length === 0 ? "" : pathToPointer(path));

export const rangeForPath = (
  tree: JsonNode,
  path: StructuralPath
): SourceRange | null => {
  const node = findNodeAtLocation(tree, [...path]);
  return node ? { from: node.offset, to: node.offset + node.length } : null;
};

export const isPlainObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const meaningText = (m: StringMeaning | undefined): string =>
  m === undefined
    ? ""
    : "binding" in m
      ? `${m.kind} ${m.binding.kind}`
      : m.kind;

export const ownEffectTier = (expr: unknown, quoted: boolean): EffectTier => {
  if (quoted || !Array.isArray(expr) || typeof expr[0] !== "string") {
    return "pure";
  }
  const head = expr[0];
  const coreTier = classifyEffectTier([head]);
  if (coreTier !== "pure") {
    return coreTier;
  }
  if (head === "fits?" || head === "subschema?") {
    return "proof";
  }
  if (
    head.startsWith("console/") ||
    head === "typesafe/system-one" ||
    head === "typesafe/models"
  ) {
    return "effect";
  }
  return head.startsWith("bel/") ? "logic" : "pure";
};

export interface WalkState {
  readonly diagByPointer: ReadonlyMap<string, Diagnostic>;
  readonly extraSet: ReadonlySet<string>;
  readonly nodes: IndexedSemanticNode[];
  readonly tree: JsonNode;
}

export interface NodeDraft {
  readonly children: readonly string[];
  readonly diagnostic?: string;
  readonly effectTier: EffectTier;
  readonly kind: EditorNodeKind;
  readonly label: string;
  readonly meaning?: StringMeaning;
  readonly order: number;
  readonly parentId: string | null;
  readonly path: StructuralPath;
  readonly quoted: boolean;
  readonly role: string;
  readonly specialForm?: SpecialFormName;
  readonly value?: boolean | null | number | string;
  readonly warning?: string;
}

export type LeafOpts = Partial<
  Pick<
    NodeDraft,
    | "diagnostic"
    | "effectTier"
    | "meaning"
    | "quoted"
    | "specialForm"
    | "value"
    | "warning"
  >
>;

export const buildNode = (
  state: WalkState,
  draft: NodeDraft
): IndexedSemanticNode => {
  const pointer = pathToPointer(draft.path);
  const id = nodeId(draft.path);
  const range = rangeForPath(state.tree, draft.path) ?? ZERO_RANGE;
  const valStr = typeof draft.value === "string" ? draft.value : "";
  const searchText = [
    draft.label,
    pointer || "/",
    draft.role,
    valStr,
    meaningText(draft.meaning),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return { ...draft, id, pointer, range, searchText };
};

export const pushLeaf = (
  state: WalkState,
  path: StructuralPath,
  parentId: string | null,
  role: string,
  order: number,
  kind: EditorNodeKind,
  label: string,
  opts: LeafOpts = {}
): string => {
  const built = buildNode(state, {
    children: [],
    effectTier: opts.effectTier ?? "pure",
    kind,
    label,
    order,
    parentId,
    path,
    quoted: opts.quoted ?? false,
    role,
    ...(opts.diagnostic === undefined ? {} : { diagnostic: opts.diagnostic }),
    ...(opts.meaning === undefined ? {} : { meaning: opts.meaning }),
    ...(opts.specialForm === undefined
      ? {}
      : { specialForm: opts.specialForm }),
    ...(opts.value === undefined ? {} : { value: opts.value }),
    ...(opts.warning === undefined ? {} : { warning: opts.warning }),
  });
  state.nodes.push(built);
  return built.id;
};

export const withBox = (
  state: WalkState,
  path: StructuralPath,
  buildChildren: (id: string) => readonly string[],
  meta: Omit<NodeDraft, "children" | "path">
): string => {
  const id = nodeId(path);
  const slot = state.nodes.length;
  state.nodes.push(null as unknown as IndexedSemanticNode);
  const children = buildChildren(id);
  state.nodes[slot] = buildNode(state, { ...meta, children, path });
  return id;
};

export const bindSym = (
  state: WalkState,
  scope: Map<string, EditorBinding>,
  path: StructuralPath,
  parentId: string,
  role: string,
  order: number,
  name: string,
  kind: EditorBinding["kind"],
  tier: EffectTier = "pure"
): string => {
  const binding: EditorBinding = {
    id: `${kind}:${pathToPointer(path)}`,
    kind,
    name,
    path,
  };
  scope.set(name, binding);
  return pushLeaf(state, path, parentId, role, order, "symbol", name, {
    effectTier: tier,
    meaning: { binding, kind: "binding" },
    value: name,
  });
};

export const walkQuoted = (
  val: unknown,
  path: StructuralPath,
  parentId: string | null,
  role: string,
  order: number,
  state: WalkState
): string => {
  if (val === null || typeof val === "boolean" || typeof val === "number") {
    return pushLeaf(
      state,
      path,
      parentId,
      role,
      order,
      "literal",
      String(val),
      {
        quoted: true,
        value: val,
      }
    );
  }
  if (typeof val === "string") {
    return pushLeaf(state, path, parentId, role, order, "literal", val, {
      meaning: { kind: "data" },
      quoted: true,
      value: val,
    });
  }
  if (Array.isArray(val)) {
    return withBox(
      state,
      path,
      (id) =>
        val.map((item, i) =>
          walkQuoted(item, [...path, i], id, "item", i, state)
        ),
      {
        effectTier: "pure",
        kind: "array",
        label: `[${val.length}]`,
        order,
        parentId,
        quoted: true,
        role,
      }
    );
  }
  if (isPlainObj(val)) {
    const entries = Object.entries(val);
    return withBox(
      state,
      path,
      (id) =>
        entries.map(([k, v], i) =>
          walkQuoted(v, [...path, k], id, k, i, state)
        ),
      {
        effectTier: "pure",
        kind: "object",
        label: `{${entries.length}}`,
        order,
        parentId,
        quoted: true,
        role,
      }
    );
  }
  return pushLeaf(state, path, parentId, role, order, "literal", String(val), {
    quoted: true,
  });
};

export type NodeWalker = (
  expr: unknown,
  path: StructuralPath,
  parentId: string | null,
  role: string,
  order: number,
  scope: Map<string, EditorBinding>,
  state: WalkState
) => string;

const LOGIC_CLAUSE_OPS = new Set(["not", "=", "when", "bind", "exists"]);

export const walkRelationName = (
  relName: unknown,
  path: StructuralPath,
  parentId: string,
  role: string,
  order: number,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  declaring: boolean,
  walkExpr: NodeWalker
): string => {
  if (typeof relName !== "string") {
    return walkExpr(relName, path, parentId, role, order, scope, state);
  }
  if (declaring) {
    return bindSym(
      state,
      scope,
      path,
      parentId,
      role,
      order,
      relName,
      "relation",
      "logic"
    );
  }
  const bound = scope.get(relName);
  const warning =
    bound === undefined && !state.extraSet.has(relName)
      ? `Relation "${relName}" is not declared in this document.`
      : undefined;
  return pushLeaf(state, path, parentId, role, order, "symbol", relName, {
    effectTier: "logic",
    meaning:
      bound === undefined ? { kind: "data" } : { binding: bound, kind: "name" },
    value: relName,
    ...(warning === undefined ? {} : { warning }),
  });
};

export const walkLogicGoal = (
  goal: unknown,
  path: StructuralPath,
  parentId: string,
  role: string,
  order: number,
  scope: Map<string, EditorBinding>,
  state: WalkState,
  walkExpr: NodeWalker
): string => {
  if (!Array.isArray(goal) || goal.length === 0) {
    return walkExpr(goal, path, parentId, role, order, scope, state);
  }
  const head = goal[0];
  if (typeof head === "string" && LOGIC_CLAUSE_OPS.has(head)) {
    return withBox(
      state,
      path,
      (id) => {
        const kids = [
          pushLeaf(state, [...path, 0], id, "operator", 0, "symbol", head, {
            effectTier: "logic",
            meaning: { kind: "form" },
            value: head,
          }),
        ];
        for (let i = 1; i < goal.length; i += 1) {
          const arg = goal[i];
          if ((head === "not" && i === 1) || (head === "exists" && i === 2)) {
            kids.push(
              walkLogicGoal(
                arg,
                [...path, i],
                id,
                "goal",
                i,
                scope,
                state,
                walkExpr
              )
            );
          } else if (head === "exists" && i === 1 && Array.isArray(arg)) {
            kids.push(walkQuoted(arg, [...path, i], id, "variables", i, state));
          } else {
            kids.push(walkExpr(arg, [...path, i], id, "arg", i, scope, state));
          }
        }
        return kids;
      },
      {
        effectTier: "logic",
        kind: "call",
        label: head,
        order,
        parentId,
        quoted: false,
        role,
      }
    );
  }
  return withBox(
    state,
    path,
    (id) => [
      walkRelationName(
        head,
        [...path, 0],
        id,
        "relation",
        0,
        scope,
        state,
        false,
        walkExpr
      ),
      ...goal
        .slice(1)
        .map((a, i) =>
          walkExpr(a, [...path, i + 1], id, "arg", i + 1, scope, state)
        ),
    ],
    {
      effectTier: "logic",
      kind: "call",
      label: typeof head === "string" ? head : "goal",
      order,
      parentId,
      quoted: false,
      role,
    }
  );
};
