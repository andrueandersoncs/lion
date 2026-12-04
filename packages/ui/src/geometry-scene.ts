// Generated from specs/ui/geometry-scene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Universal geometric scene-graph IR and collision/clearance verifier for SVG and visual UI layouts (nodes, group regions, group headers, edge label pills, violation badges, and viewport bounds).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { boxesDisjoint, boxInsideViewport, GROUP_HEADER_HEIGHT } from "./graph-layout-kernel.ts";
import { barycenterOrderLayer, computeGroupRegions, type DiffGraphEdge, type DiffGraphNode, fitLayoutToViewport, type GroupRegionBox, type LayoutNodeBox } from "./graph-layout-ops.ts";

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
  readonly kind: "node-overlap" | "text-overlap" | "badge-node-overlap" | "group-header-clearance" | "group-region-overlap" | "viewport-clip";
  readonly message: string;
}

export interface GeometryVerificationResult {
  readonly ok: boolean;
  readonly violations: readonly GeometryViolation[];
}

/** Computes disjoint hierarchical group-clustered (or layered barycenter for ungrouped) node positions and kernel-cleared nested group regions using shared graph-layout-ops. */
export const layoutViewerGraph = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], groupParents: ReadonlyMap<string, string>): { readonly height: number; readonly pos: ReadonlyMap<string, LayoutNodeBox>; readonly regions: readonly GroupRegionBox[]; readonly width: number } => {
  const rank = new Map<string, number>();
  for (const n of nodes) {
    (rank).set(n.id, 0);
  }
  const layoutEdges = edges.filter(((e) => e.broken !== true));
  for (const _pass of nodes) {
    for (const e of layoutEdges) {
      {
        const rf = (rank).get(e.from);
        const rt = (rank).get(e.to);
        if (!(((rf) === undefined)) && !(((rt) === undefined)) && ((rf + 1) > rt)) {
          (rank).set(e.to, Math.min(((nodes).length - 1), (rf + 1)));
        }
      }
    }
  }
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    {
      const sub = n.subtitle || n.kind || "";
      const w = Math.max(134, Math.min(230, Math.ceil((Math.max((n.label.length * 8.4), (sub.length * 6.8)) + 36))));
      (sizes).set(n.id, { "h": (sub ? 54 : 40), w });
    }
  }
  const hasGroups = nodes.some(((n) => ((n.group ?? "")).length > 0));
  if (hasGroups) {
    {
      const activeGroups = new Set<string>();
      for (const n of nodes) {
        {
          let g = n.group ?? "";
          let hops = 0;
          while ((g.length > 0) && (hops < 16)) {
            {
              (activeGroups).add(g);
              g = (groupParents).get(g) ?? "";
              hops += 1;
            }
          }
        }
      }
      const childGroupsOf = new Map<string, string[]>();
      for (const g of activeGroups) {
        {
          const p = (groupParents).get(g) ?? "";
          const arr = (childGroupsOf).get(p) ?? ([] as string[]);
          (arr).push(g);
          (childGroupsOf).set(p, arr);
        }
      }
      const packContainer = (cid: string): { readonly h: number; readonly localPos: Map<string, LayoutNodeBox>; readonly w: number } => {
  const items = [] as { readonly avgRank: number; readonly h: number; readonly id: string; readonly localPos: Map<string, LayoutNodeBox>; readonly members: ReadonlySet<string>; readonly w: number }[];
  const cGroups = ([...(((childGroupsOf).get(cid) ?? []))]).sort();
  for (const cg of cGroups) {
    {
      const sub = packContainer(cg);
      if (sub.localPos.size === 0) {
        continue;
      }
      const pX = 26;
      const pTop = (((childGroupsOf).get(cg) ?? [])).length > 0 ? 62 : 40;
      const pBot = 26;
      const shifted = new Map<string, LayoutNodeBox>();
      const mems = new Set<string>();
      let rSum = 0;
      for (const ent of sub.localPos.entries()) {
        {
          const nid = ent[0];
          const b = ent[1];
          (mems).add(nid);
          rSum += ((rank).get(nid) ?? 0);
          (shifted).set(nid, { "h": b.h, "id": nid, "rank": b.rank, "w": b.w, "x": (b.x + pX), "y": (b.y + pTop) });
        }
      }
      (items).push({ "avgRank": (rSum / Math.max(1, mems.size)), "h": ((sub.h + pTop) + pBot), "id": cg, "localPos": shifted, "members": mems, "w": (sub.w + (pX * 2)) });
    }
  }
  const directNodes = nodes.filter(((n) => (n.group ?? "") === cid));
  for (const dn of directNodes) {
    {
      const sz = (sizes).get(dn.id) ?? { "h": 54, "w": 150 };
      const lp = new Map<string, LayoutNodeBox>();
      const nr = (rank).get(dn.id) ?? 0;
      (lp).set(dn.id, { "h": sz.h, "id": dn.id, "rank": nr, "w": sz.w, "x": (sz.w / 2), "y": (sz.h / 2) });
      (items).push({ "avgRank": nr, "h": sz.h, "id": dn.id, "localPos": lp, "members": new Set<string>([dn.id]), "w": sz.w });
    }
  }
  if ((items).length === 0) {
    return { "h": 0, "localPos": new Map<string, LayoutNodeBox>(), "w": 0 };
  }
  const itemRank = new Map<string, number>();
  for (const it of items) {
    (itemRank).set(it.id, 0);
  }
  const edgeDir = new Set<string>();
  for (const e of layoutEdges) {
    {
      let srcIt = undefined as string | undefined;
      let tgtIt = undefined as string | undefined;
      for (const it of items) {
        {
          if ((it.members).has(e.from)) {
            srcIt = it.id;
          }
          if ((it.members).has(e.to)) {
            tgtIt = it.id;
          }
        }
      }
      if (!(((srcIt) === undefined)) && !(((tgtIt) === undefined)) && (srcIt !== tgtIt)) {
        (edgeDir).add(`${srcIt}->${tgtIt}`);
      }
    }
  }
  for (const _p of items) {
    for (const ed of edgeDir) {
      {
        const ps = ed.split("->");
        const aId = ps[0] ?? "";
        const bId = ps[1] ?? "";
        if ((edgeDir).has(`${bId}->${aId}`)) {
          continue;
        }
        const ra = (itemRank).get(aId) ?? 0;
        const rb = (itemRank).get(bId) ?? 0;
        if ((ra + 1) > rb) {
          (itemRank).set(bId, Math.min(((items).length - 1), (ra + 1)));
        }
      }
    }
  }
  const cols = new Map<number, typeof items>();
  for (const it of items) {
    {
      const r = (itemRank).get(it.id) ?? 0;
      const cArr = (cols).get(r) ?? ([] as typeof items);
      (cArr).push(it);
      (cols).set(r, cArr);
    }
  }
  const cRanks = (Array.from(cols.keys())).sort(((a, b) => a - b));
  const cGap = cid === "" ? 96 : 64;
  const rGap = cid === "" ? 46 : 34;
  const colMeta = [] as { readonly h: number; readonly items: typeof items; readonly w: number }[];
  let totalW = 0;
  let maxColH = 0;
  for (const cr of cRanks) {
    {
      const cItems = (cols).get(cr) ?? [];
      cItems.sort(((a, b) => a.avgRank !== b.avgRank ? (a.avgRank - b.avgRank) : a.id.localeCompare(b.id)));
      const cw = Math.max(...(cItems.map(((x) => x.w))));
      const ch = cItems.reduce(((s, x) => s + x.h), 0) + (Math.max(0, ((cItems).length - 1)) * rGap);
      (colMeta).push({ "h": ch, "items": cItems, "w": cw });
      totalW += cw;
      if (ch > maxColH) {
        maxColH = ch;
      }
    }
  }
  totalW += (Math.max(0, ((colMeta).length - 1)) * cGap);
  const outPos = new Map<string, LayoutNodeBox>();
  let curX = 0;
  for (const cm of colMeta) {
    {
      let curY = (maxColH - cm.h) / 2;
      for (const it of cm.items) {
        {
          const offX = curX + ((cm.w - it.w) / 2);
          for (const ent of it.localPos.entries()) {
            {
              const nid = ent[0];
              const b = ent[1];
              (outPos).set(nid, { "h": b.h, "id": nid, "rank": b.rank, "w": b.w, "x": (b.x + offX), "y": (b.y + curY) });
            }
          }
          curY += (it.h + rGap);
        }
      }
      curX += (cm.w + cGap);
    }
  }
  return { "h": maxColH, "localPos": outPos, "w": totalW };
};
      const packed = packContainer("");
      const padX = 72;
      const padY = 72;
      const width = Math.max(760, (packed.w + (padX * 2)));
      const height = Math.max(360, (packed.h + (padY * 2)));
      const offX = (width - packed.w) / 2;
      const offY = (height - packed.h) / 2;
      const pos = new Map<string, LayoutNodeBox>();
      for (const ent of packed.localPos.entries()) {
        {
          const nid = ent[0];
          const b = ent[1];
          (pos).set(nid, { "h": b.h, "id": nid, "rank": b.rank, "w": b.w, "x": (b.x + offX), "y": (b.y + offY) });
        }
      }
      const regions = computeGroupRegions(nodes, pos, groupParents);
      const fitted = fitLayoutToViewport(pos, regions, width, height);
      return { "height": fitted.height, "pos": fitted.positions, "regions": fitted.groupRegions, "width": fitted.width };
    }
  }
  const layers = new Map<number, DiffGraphNode[]>();
  for (const n of nodes) {
    {
      const r = (rank).get(n.id) ?? 0;
      const b = (layers).get(r) ?? ([] as DiffGraphNode[]);
      (b).push(n);
      (layers).set(r, b);
    }
  }
  const sortedRanks = (Array.from(layers.keys())).sort(((a, b) => a - b));
  let prevOrder = new Map<string, number>();
  for (const r of sortedRanks) {
    {
      const ordered = barycenterOrderLayer(((layers).get(r) ?? []), edges, prevOrder) as DiffGraphNode[];
      (layers).set(r, ordered);
      const nextOrder = new Map<string, number>();
      ordered.forEach(((n, idx) => (nextOrder).set(n.id, idx)));
      prevOrder = nextOrder;
    }
  }
  const colGap = 128;
  const rowGap = 58;
  const padX = 84;
  const padTop = 104;
  const padBot = 64;
  const colWidths = sortedRanks.map(((r) => Math.max(...((((layers).get(r) ?? [])).map(((n) => ((sizes).get(n.id))?.w ?? 140))))));
  const contentW = colWidths.reduce(((a, b) => a + b), 0) + (Math.max(0, ((sortedRanks).length - 1)) * colGap);
  const maxH = Math.max(120, ...(sortedRanks.map(((r) => {
  const b = (layers).get(r) ?? [];
  return b.reduce(((s, n) => s + (((sizes).get(n.id))?.h ?? 54)), 0) + (Math.max(0, ((b).length - 1)) * rowGap);
}))));
  const width = Math.max(760, (contentW + (padX * 2)));
  const height = Math.max(340, ((maxH + padTop) + padBot));
  const pos = new Map<string, LayoutNodeBox>();
  let cx = (width - contentW) / 2;
  const midY = padTop + (((height - padTop) - padBot) / 2);
  sortedRanks.forEach(((r, ci) => {
  const b = (layers).get(r) ?? [];
  const cw = colWidths[ci] ?? 140;
  const lh = b.reduce(((s, n) => s + (((sizes).get(n.id))?.h ?? 54)), 0) + (Math.max(0, ((b).length - 1)) * rowGap);
  let cy = midY - (lh / 2);
  for (const n of b) {
    {
      const box = (sizes).get(n.id) ?? { "h": 54, "w": 140 };
      (pos).set(n.id, { "h": box.h, "id": n.id, "rank": r, "w": box.w, "x": (cx + (cw / 2)), "y": (cy + (box.h / 2)) });
      cy += (box.h + rowGap);
    }
  }
  cx += (cw + colGap);
}));
  const regions = computeGroupRegions(nodes, pos, groupParents);
  const fitted = fitLayoutToViewport(pos, regions, width, height);
  return { "height": fitted.height, "pos": fitted.positions, "regions": fitted.groupRegions, "width": fitted.width };
};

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
  const isAncestorRegion = (maybeAnc: string, startId: string): boolean => {
  let cur = startId;
  let steps = 0;
  while (steps < 16) {
    {
      const box = (regMap).get(cur);
      if ((box) === undefined) {
        return false;
      }
      const p = box.parent;
      if (((p) === undefined) || (p === "")) {
        return false;
      }
      if (p === maybeAnc) {
        return true;
      }
      cur = p;
      steps += 1;
    }
  }
  return false;
};
  for (const hdr of scene.groupHeaders) {
    for (const n of nodes) {
      if (!(boxesDisjoint(hdr.x, hdr.y, hdr.w, hdr.h, n.x, n.y, n.w, n.h))) {
        (violations).push({ "a": hdr.id, "b": n.id, "kind": "text-overlap", "message": `Group header \`${hdr.id}\` overlaps node \`${n.id}\`` });
      }
    }
  }
  const regs = scene.groupRegions;
  let ri = 0;
  while (ri < (regs).length) {
    {
      const ra = regs[ri];
      let rj = ri + 1;
      while (rj < (regs).length) {
        {
          const rb = regs[rj];
          if (!(((ra) === undefined)) && !(((rb) === undefined)) && !(isAncestorRegion(ra.id, rb.id)) && !(isAncestorRegion(rb.id, ra.id)) && !(boxesDisjoint(ra.x, ra.y, ra.w, ra.h, rb.x, rb.y, rb.w, rb.h))) {
            (violations).push({ "a": ra.id, "b": rb.id, "kind": "group-region-overlap", "message": `Peer group \`${ra.id}\` overlaps group \`${rb.id}\`` });
          }
          rj += 1;
        }
      }
      ri += 1;
    }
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
