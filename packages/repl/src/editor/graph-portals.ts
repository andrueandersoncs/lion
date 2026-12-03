// Generated from specs/repl/editor-graph-portals.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure partial-hypergraph drop/grab portal projection and heterogeneous swimlane layout for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { classifyEffectTier } from "@lionlang/core/logic/calm-kernel";
import type { IndexedSemanticNode } from "./types";

export interface PortalBadge {
  readonly bindingId: string;
  readonly crossLane: boolean;
  readonly direction: "drop" | "grab";
  readonly name: string;
  readonly targetNodeIds: readonly string[];
  readonly uid: string;
}

export interface PortalLink {
  readonly bindingId: string;
  readonly crossLane: boolean;
  readonly dropNodeId: string;
  readonly grabNodeId: string;
  readonly name: string;
  readonly uid: string;
}

export interface GraphPortalProjection {
  readonly links: readonly PortalLink[];
  readonly portalsByNodeId: ReadonlyMap<string, readonly PortalBadge[]>;
  readonly swimlaneByNodeId: ReadonlyMap<string, GraphSwimlane>;
  readonly swimlaneCounts: Readonly<Record<GraphSwimlane, number>>;
}

interface DropOwner {
  readonly name: string;
  readonly ownerId: string;
}

export type GraphSwimlane = "pure" | "logic" | "proof" | "effect";

export type GraphPortalMode = "portals" | "glued";

export const SWIMLANE_META: Readonly<Record<GraphSwimlane, { readonly description: string; readonly label: string }>> = { "effect": { "description": "Markov/Linear state drops & host effects (fact, retract, set!, ask)", "label": "Effects" }, "logic": { "description": "Datalog relations, rules, queries & graph algorithms", "label": "Logic" }, "proof": { "description": "Proof obligations, invariants & schemas", "label": "Proofs" }, "pure": { "description": "Cartesian pure functions, bindings & data", "label": "Pure" } };

export const SWIMLANE_ORDER: readonly GraphSwimlane[] = ["pure", "logic", "proof", "effect"];

const LOGIC_FORMS = new Set(["exists", "find", "not", "query", "relation", "rule", "why"]);

const PROOF_FORMS = new Set(["invariant", "schema"]);

const extractHeadName = (node: IndexedSemanticNode, byId: ReadonlyMap<string, IndexedSemanticNode>): string | undefined => {
  if (node.specialForm) {
    return node.specialForm;
  }
  const firstChildId = node.children[0];
  if (!(firstChildId)) {
    return undefined;
  }
  const first = byId.get(firstChildId);
  if (first && ((first.role === "operator") || (first.role === "callee"))) {
    return (typeof first.value) === "string" ? first.value : first.label;
  }
  return undefined;
};

export const classifyNodeSwimlane = (node: IndexedSemanticNode, byId: ReadonlyMap<string, IndexedSemanticNode>): GraphSwimlane => {
  const head = extractHeadName(node, byId);
  if (head) {
    {
      if (PROOF_FORMS.has(head) || head.startsWith("proof/") || head.startsWith("schema/")) {
        return "proof";
      }
      if ((head === "assuming") || (classifyEffectTier(head) !== "cartesian")) {
        return "effect";
      }
      if (LOGIC_FORMS.has(head) || head.startsWith("graph/") || head.startsWith("db/")) {
        return "logic";
      }
    }
  }
  if (((typeof node.value) === "string") && node.value.startsWith("?")) {
    return "logic";
  }
  return "pure";
};

const resolveVisibleOwner = (nodeId: string, visibleIds: ReadonlySet<string>, byId: ReadonlyMap<string, IndexedSemanticNode>): string | undefined => {
  let cursor = nodeId as string | null;
  while (cursor !== null) {
    {
      if (visibleIds.has(cursor)) {
        return cursor;
      }
      const entry = byId.get(cursor);
      cursor = entry ? (entry.parentId ?? null) : null;
    }
  }
  return undefined;
};

const collectDropOwners = (allNodes: readonly IndexedSemanticNode[], visibleIds: ReadonlySet<string>, byId: ReadonlyMap<string, IndexedSemanticNode>): Map<string, DropOwner> => {
  const owners = new Map<string, DropOwner>();
  for (const node of allNodes) {
    {
      const meaning = node.meaning;
      if (!(meaning) || (meaning.kind !== "binding")) {
        continue;
      }
      const binding = meaning.binding;
      const owner = resolveVisibleOwner(node.id, visibleIds, byId);
      if ((owner !== undefined) && !(owners.has(binding.id))) {
        owners.set(binding.id, { "name": binding.name, "ownerId": owner });
      }
    }
  }
  return owners;
};

const collectBindingGrabs = (allNodes: readonly IndexedSemanticNode[], visibleIds: ReadonlySet<string>, byId: ReadonlyMap<string, IndexedSemanticNode>, dropOwnerByBinding: ReadonlyMap<string, DropOwner>): Map<string, Set<string>> => {
  const grabsByBinding = new Map<string, Set<string>>();
  for (const node of allNodes) {
    {
      const meaning = node.meaning;
      if (!(meaning) || (meaning.kind !== "name")) {
        continue;
      }
      const bindingId = meaning.binding.id;
      const drop = dropOwnerByBinding.get(bindingId);
      if (!(drop)) {
        continue;
      }
      const grabOwner = resolveVisibleOwner(node.id, visibleIds, byId);
      if ((grabOwner === undefined) || (grabOwner === drop.ownerId)) {
        continue;
      }
      const set = grabsByBinding.get(bindingId) ?? new Set<string>();
      set.add(grabOwner);
      grabsByBinding.set(bindingId, set);
    }
  }
  return grabsByBinding;
};

export const computePortalProjection = (visibleNodes: readonly IndexedSemanticNode[], allNodes: readonly IndexedSemanticNode[], byId: ReadonlyMap<string, IndexedSemanticNode>): GraphPortalProjection => {
  const visibleIds = new Set(visibleNodes.map(((n) => n.id)));
  const swimlaneByNodeId = new Map<string, GraphSwimlane>();
  const swimlaneCounts = { "effect": 0, "logic": 0, "proof": 0, "pure": 0 } as Record<GraphSwimlane, number>;
  for (const node of visibleNodes) {
    {
      const lane = classifyNodeSwimlane(node, byId);
      swimlaneByNodeId.set(node.id, lane);
      swimlaneCounts[lane] = swimlaneCounts[lane] + 1;
    }
  }
  const dropOwnerByBinding = collectDropOwners(allNodes, visibleIds, byId);
  const grabsByBinding = collectBindingGrabs(allNodes, visibleIds, byId, dropOwnerByBinding);
  const activeBindings = (Array.from(grabsByBinding.keys())).sort(((a, b) => {
  const dropA = dropOwnerByBinding.get(a);
  const dropB = dropOwnerByBinding.get(b);
  const nodeA = dropA ? byId.get(dropA.ownerId) : undefined;
  const nodeB = dropB ? byId.get(dropB.ownerId) : undefined;
  const orderA = nodeA ? nodeA.order : 0;
  const orderB = nodeB ? nodeB.order : 0;
  return orderA === orderB ? a.localeCompare(b) : (orderA - orderB);
}));
  const links = [] as PortalLink[];
  const mutablePortals = new Map<string, PortalBadge[]>();
  const pushBadge = (nodeId: string, badge: PortalBadge) => {
  const list = mutablePortals.get(nodeId) ?? [];
  list.push(badge);
  return mutablePortals.set(nodeId, list);
};
  for (let i = 0; i < activeBindings.length; i += 1) {
    {
      const bindingId = activeBindings[i];
      if (!(bindingId)) {
        continue;
      }
      const drop = dropOwnerByBinding.get(bindingId);
      const grabSet = grabsByBinding.get(bindingId);
      if (!(drop) || !(grabSet) || (grabSet.size === 0)) {
        continue;
      }
      const uid = `α${i + 1}`;
      const grabIds = (Array.from(grabSet)).sort(((a, b) => {
  const na = byId.get(a);
  const nb = byId.get(b);
  return (na ? na.order : 0) - (nb ? nb.order : 0);
}));
      const dropLane = swimlaneByNodeId.get(drop.ownerId) ?? "pure";
      let anyCrossLane = false;
      for (const grabId of grabIds) {
        {
          const crossLane = (swimlaneByNodeId.get(grabId) ?? "pure") !== dropLane;
          if (crossLane) {
            anyCrossLane = true;
          }
          links.push({ bindingId, crossLane, "dropNodeId": drop.ownerId, "grabNodeId": grabId, "name": drop.name, uid });
          pushBadge(grabId, { bindingId, crossLane, "direction": "grab", "name": drop.name, "targetNodeIds": [drop.ownerId], uid });
        }
      }
      pushBadge(drop.ownerId, { bindingId, "crossLane": anyCrossLane, "direction": "drop", "name": drop.name, "targetNodeIds": grabIds, uid });
    }
  }
  return { links, "portalsByNodeId": mutablePortals, swimlaneByNodeId, swimlaneCounts };
};

export const computeSwimlanePositions = (visibleNodes: readonly IndexedSemanticNode[], basePositions: Readonly<Record<string, { readonly x: number; readonly y: number }>>, swimlaneByNodeId: ReadonlyMap<string, GraphSwimlane>): Readonly<Record<string, { readonly x: number; readonly y: number }>> => {
  const byLane = new Map<GraphSwimlane, IndexedSemanticNode[]>();
  for (const lane of SWIMLANE_ORDER) {
    byLane.set(lane, []);
  }
  for (const node of visibleNodes) {
    {
      const lane = swimlaneByNodeId.get(node.id) ?? "pure";
      const bucket = byLane.get(lane);
      if (bucket) {
        bucket.push(node);
      }
    }
  }
  const out = {  } as Record<string, { readonly x: number; readonly y: number }>;
  const COL_STEP = 310;
  const SUB_ROW_STEP = 185;
  const BAND_GAP = 100;
  const MAX_COLS_PER_BAND = 8;
  let cursorY = 0;
  for (const lane of SWIMLANE_ORDER) {
    {
      const laneNodes = byLane.get(lane) ?? [];
      if (laneNodes.length === 0) {
        continue;
      }
      laneNodes.sort(((a, b) => {
  const pa = basePositions[a.id];
  const pb = basePositions[b.id];
  const xa = pa ? pa.x : (a.order * COL_STEP);
  const xb = pb ? pb.x : (b.order * COL_STEP);
  return xa === xb ? (a.order - b.order) : (xa - xb);
}));
      const subRows = Math.ceil((laneNodes.length / MAX_COLS_PER_BAND));
      for (let idx = 0; idx < laneNodes.length; idx += 1) {
        {
          const node = laneNodes[idx];
          if (!(node)) {
            continue;
          }
          const subRow = Math.floor((idx / MAX_COLS_PER_BAND));
          const col = idx % MAX_COLS_PER_BAND;
          out[node.id] = { "x": (col * COL_STEP), "y": (cursorY + (subRow * SUB_ROW_STEP)) };
        }
      }
      cursorY += ((subRows * SUB_ROW_STEP) + BAND_GAP);
    }
  }
  return out;
};
