// Generated from specs/ui/geometry-scene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Universal geometric scene-graph IR and collision/clearance verifier for SVG and visual UI layouts (nodes, group regions, group headers, edge label pills, violation badges, and viewport bounds).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { boxesDisjoint, boxInsideViewport, GROUP_HEADER_HEIGHT } from "./graph-layout-kernel.ts";
import type { DiffGraphEdge, DiffGraphNode, GroupRegionBox, LayoutNodeBox } from "./graph-layout-ops.ts";

export interface GeometryBox {
  readonly h: number;
  readonly id: string;
  readonly kind: "node" | "group-region" | "group-header" | "edge-label" | "badge";
  readonly label?: string | undefined;
  readonly parent?: string | undefined;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface GeometryScene {
  readonly badges: readonly GeometryBox[];
  readonly edgeLabels: readonly GeometryBox[];
  readonly groupHeaders: readonly GeometryBox[];
  readonly groupRegions: readonly GeometryBox[];
  readonly nodes: readonly GeometryBox[];
  readonly viewportHeight: number;
  readonly viewportWidth: number;
}

export interface GeometryViolation {
  readonly a: string;
  readonly b?: string | undefined;
  readonly kind: "node-overlap" | "text-overlap" | "badge-node-overlap" | "group-header-clearance" | "viewport-clip";
  readonly message: string;
}

export interface GeometryVerificationResult {
  readonly ok: boolean;
  readonly violations: readonly GeometryViolation[];
}

/** Extracts a complete labeled GeometryScene (node rects, group regions, group header text boxes, edge pills, violation badges, and viewport) from any laid-out graph. */
export const extractGraphGeometryScene = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], layout: { readonly groupRegions?: readonly GroupRegionBox[] | undefined; readonly height: number; readonly positions: ReadonlyMap<string, LayoutNodeBox>; readonly width: number }): GeometryScene => {
  const nodeBoxes = [] as GeometryBox[];
  for (const n of nodes) {
    {
      const p = (layout.positions).get(n.id);
      if ((p) === undefined) {
        continue;
      }
      (nodeBoxes).push({ "h": p.h, "id": n.id, "kind": "node", "label": n.label, "w": p.w, "x": (p.x - (p.w / 2)), "y": (p.y - (p.h / 2)) });
    }
  }
  const groupRegions = [] as GeometryBox[];
  const groupHeaders = [] as GeometryBox[];
  for (const r of layout.groupRegions ?? []) {
    {
      (groupRegions).push({ "h": r.h, "id": r.id, "kind": "group-region", "label": r.label, "parent": r.parent, "w": r.w, "x": r.x, "y": r.y });
      (groupHeaders).push({ "h": 16, "id": `header:${r.id}`, "kind": "group-header", "label": r.label, "parent": r.parent, "w": Math.ceil(((r.label.length * 6.8) + 8)), "x": (r.x + 10), "y": (r.y + 4) });
    }
  }
  const edgeLabels = [] as GeometryBox[];
  const badges = [] as GeometryBox[];
  for (const e of edges) {
    {
      const p1 = (layout.positions).get(e.from);
      const p2 = (layout.positions).get(e.to);
      if (((p1) === undefined) || ((p2) === undefined)) {
        continue;
      }
      const isSkip = (p2.rank <= p1.rank) || (Math.abs((p2.rank - p1.rank)) > 1);
      const lx = (p1.x + p2.x) / 2;
      const ly = isSkip ? (Math.min((p1.y - (p1.h / 2)), (p2.y - (p2.h / 2))) - 34) : (((p1.y + p2.y) / 2) - 15);
      const eid = `${e.from}->${e.to}`;
      if (e.label.length > 0) {
        {
          const pw = Math.ceil(((e.label.length * 6.5) + 14));
          (edgeLabels).push({ "h": 18, "id": `edge:${eid}`, "kind": "edge-label", "label": e.label, "w": pw, "x": (lx - (pw / 2)), "y": (ly - 9) });
        }
      }
      if (e.broken === true) {
        (badges).push({ "h": 16, "id": `badge:${eid}`, "kind": "badge", "label": "! rule", "w": 48, "x": (lx - 24), "y": (ly + 12) });
      }
    }
  }
  return { badges, edgeLabels, groupHeaders, groupRegions, "nodes": nodeBoxes, "viewportHeight": layout.height, "viewportWidth": layout.width };
};

/** Universally verifies any GeometryScene against node overlaps, text/header/badge collisions, parent-group header clearance, and viewport containment. */
export const verifyGeometryScene = (scene: GeometryScene): GeometryVerificationResult => {
  const violations = [] as GeometryViolation[];
  const nodes = scene.nodes;
  let i = 0;
  while (i < (nodes).length) {
    {
      const a = nodes[i];
      let j = i + 1;
      while (j < (nodes).length) {
        {
          const b = nodes[j];
          if (!(((a) === undefined)) && !(((b) === undefined)) && !(boxesDisjoint(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h))) {
            (violations).push({ "a": a.id, "b": b.id, "kind": "node-overlap", "message": `Node \`${a.id}\` overlaps node \`${b.id}\`` });
          }
          j += 1;
        }
      }
      i += 1;
    }
  }
  const textBoxes = [...(scene.groupHeaders), ...(scene.badges)];
  let ti = 0;
  while (ti < (textBoxes).length) {
    {
      const a = textBoxes[ti];
      let tj = ti + 1;
      while (tj < (textBoxes).length) {
        {
          const b = textBoxes[tj];
          if (!(((a) === undefined)) && !(((b) === undefined)) && !(boxesDisjoint(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h))) {
            (violations).push({ "a": a.id, "b": b.id, "kind": "text-overlap", "message": `Label/badge \`${a.id}\` overlaps \`${b.id}\`` });
          }
          tj += 1;
        }
      }
      ti += 1;
    }
  }
  for (const badge of scene.badges) {
    for (const n of nodes) {
      if (!(boxesDisjoint(badge.x, badge.y, badge.w, badge.h, n.x, n.y, n.w, n.h))) {
        (violations).push({ "a": badge.id, "b": n.id, "kind": "badge-node-overlap", "message": `Badge \`${badge.id}\` clips node \`${n.id}\`` });
      }
    }
  }
  const regMap = new Map<string, GeometryBox>();
  for (const r of scene.groupRegions) {
    (regMap).set(r.id, r);
  }
  for (const child of scene.groupRegions) {
    {
      const pid = child.parent;
      if (!(((pid) === undefined)) && (pid !== "")) {
        {
          const parent = (regMap).get(pid);
          if (!(((parent) === undefined)) && ((parent.y + GROUP_HEADER_HEIGHT) > child.y)) {
            (violations).push({ "a": parent.id, "b": child.id, "kind": "group-header-clearance", "message": `Parent group \`${parent.id}\` header band collides with child group \`${child.id}\`` });
          }
        }
      }
    }
  }
  const vw = scene.viewportWidth;
  const vh = scene.viewportHeight;
  const bounded = [...(nodes), ...(scene.groupRegions), ...(scene.badges)];
  for (const box of bounded) {
    if (!(boxInsideViewport(box.x, box.y, box.w, box.h, vw, vh))) {
      (violations).push({ "a": box.id, "kind": "viewport-clip", "message": `Element \`${box.id}\` extends outside viewport ${vw}x${vh}` });
    }
  }
  return { "ok": ((violations).length === 0), violations };
};
