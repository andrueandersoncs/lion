/**
 * Universal geometric scene-graph IR and collision/clearance verifier for SVG and visual UI layouts (nodes, group regions, group headers, edge label pills, violation badges, and viewport bounds).
 */

import {
  boxesDisjoint,
  boxInsideViewport,
  GROUP_HEADER_HEIGHT,
} from "./graph-layout-kernel.ts";
import {
  barycenterOrderLayer,
  computeGroupRegions,
  type DiffGraphEdge,
  type DiffGraphNode,
  fitLayoutToViewport,
  type GroupRegionBox,
  type LayoutNodeBox,
} from "./graph-layout-ops.ts";

export interface GeometryBox {
  readonly h: number;
  readonly id: string;
  readonly kind:
    | "node"
    | "group-region"
    | "group-header"
    | "edge-label"
    | "badge";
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
  readonly kind:
    | "node-overlap"
    | "text-overlap"
    | "badge-node-overlap"
    | "group-header-clearance"
    | "group-region-overlap"
    | "viewport-clip";
  readonly message: string;
}

export interface GeometryVerificationResult {
  readonly ok: boolean;
  readonly violations: readonly GeometryViolation[];
}

export interface LayoutGraphOptions {
  readonly groupParents?: ReadonlyMap<string, string> | undefined;
  readonly layout?: string | undefined;
  readonly minHeight?: number | undefined;
  readonly minWidth?: number | undefined;
}

export interface UnifiedGraphLayoutResult {
  readonly groupRegions: readonly GroupRegionBox[];
  readonly height: number;
  readonly positions: ReadonlyMap<string, LayoutNodeBox>;
  readonly width: number;
}

/** Computes disjoint hierarchical group-clustered (or layered barycenter for ungrouped) node positions and kernel-cleared nested group regions using shared graph-layout-ops. */
export const layoutViewerGraph = (
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[],
  groupParents: ReadonlyMap<string, string>
): {
  readonly height: number;
  readonly pos: ReadonlyMap<string, LayoutNodeBox>;
  readonly regions: readonly GroupRegionBox[];
  readonly width: number;
} => {
  const rank = new Map<string, number>();
  for (const n of nodes) {
    rank.set(n.id, 0);
  }
  const layoutEdges = edges.filter((e) => e.broken !== true);
  for (const _pass of nodes) {
    for (const e of layoutEdges) {
      const rf = rank.get(e.from);
      const rt = rank.get(e.to);
      if (!(rf === undefined || rt === undefined) && rf + 1 > rt) {
        rank.set(e.to, Math.min(nodes.length - 1, rf + 1));
      }
    }
  }
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    const sub = n.subtitle || n.kind || "";
    const w = Math.max(
      134,
      Math.min(
        230,
        Math.ceil(Math.max(n.label.length * 8.4, sub.length * 6.8) + 36)
      )
    );
    sizes.set(n.id, { h: sub ? 54 : 40, w });
  }
  const hasGroups = nodes.some((n) => (n.group ?? "").length > 0);
  if (hasGroups) {
    const activeGroups = new Set<string>();
    for (const n of nodes) {
      let g = n.group ?? "";
      let hops = 0;
      while (g.length > 0 && hops < 16) {
        activeGroups.add(g);
        g = groupParents.get(g) ?? "";
        hops += 1;
      }
    }
    const childGroupsOf = new Map<string, string[]>();
    for (const g of activeGroups) {
      const p = groupParents.get(g) ?? "";
      const arr = childGroupsOf.get(p) ?? ([] as string[]);
      arr.push(g);
      childGroupsOf.set(p, arr);
    }
    const packContainer = (
      cid: string
    ): {
      readonly h: number;
      readonly localPos: Map<string, LayoutNodeBox>;
      readonly w: number;
    } => {
      const items = [] as {
        readonly avgRank: number;
        readonly h: number;
        readonly id: string;
        readonly localPos: Map<string, LayoutNodeBox>;
        readonly members: ReadonlySet<string>;
        readonly w: number;
      }[];
      const cGroups = [...(childGroupsOf.get(cid) ?? [])].sort();
      for (const cg of cGroups) {
        const sub = packContainer(cg);
        if (sub.localPos.size === 0) {
          continue;
        }
        const pX = 26;
        const pTop = (childGroupsOf.get(cg) ?? []).length > 0 ? 62 : 40;
        const pBot = 26;
        const shifted = new Map<string, LayoutNodeBox>();
        const mems = new Set<string>();
        let rSum = 0;
        for (const ent of sub.localPos.entries()) {
          const nid = ent[0];
          const b = ent[1];
          mems.add(nid);
          rSum += rank.get(nid) ?? 0;
          shifted.set(nid, {
            h: b.h,
            id: nid,
            rank: b.rank,
            w: b.w,
            x: b.x + pX,
            y: b.y + pTop,
          });
        }
        items.push({
          avgRank: rSum / Math.max(1, mems.size),
          h: sub.h + pTop + pBot,
          id: cg,
          localPos: shifted,
          members: mems,
          w: sub.w + pX * 2,
        });
      }
      const directNodes = nodes.filter((n) => (n.group ?? "") === cid);
      for (const dn of directNodes) {
        const sz = sizes.get(dn.id) ?? { h: 54, w: 150 };
        const lp = new Map<string, LayoutNodeBox>();
        const nr = rank.get(dn.id) ?? 0;
        lp.set(dn.id, {
          h: sz.h,
          id: dn.id,
          rank: nr,
          w: sz.w,
          x: sz.w / 2,
          y: sz.h / 2,
        });
        items.push({
          avgRank: nr,
          h: sz.h,
          id: dn.id,
          localPos: lp,
          members: new Set<string>([dn.id]),
          w: sz.w,
        });
      }
      if (items.length === 0) {
        return { h: 0, localPos: new Map<string, LayoutNodeBox>(), w: 0 };
      }
      const itemRank = new Map<string, number>();
      for (const it of items) {
        itemRank.set(it.id, 0);
      }
      const edgeDir = new Set<string>();
      for (const e of layoutEdges) {
        let srcIt = undefined as string | undefined;
        let tgtIt = undefined as string | undefined;
        for (const it of items) {
          if (it.members.has(e.from)) {
            srcIt = it.id;
          }
          if (it.members.has(e.to)) {
            tgtIt = it.id;
          }
        }
        if (!(srcIt === undefined || tgtIt === undefined) && srcIt !== tgtIt) {
          edgeDir.add(`${srcIt}->${tgtIt}`);
        }
      }
      for (const _p of items) {
        for (const ed of edgeDir) {
          const ps = ed.split("->");
          const aId = ps[0] ?? "";
          const bId = ps[1] ?? "";
          if (edgeDir.has(`${bId}->${aId}`)) {
            continue;
          }
          const ra = itemRank.get(aId) ?? 0;
          const rb = itemRank.get(bId) ?? 0;
          if (ra + 1 > rb) {
            itemRank.set(bId, Math.min(items.length - 1, ra + 1));
          }
        }
      }
      const cols = new Map<number, typeof items>();
      for (const it of items) {
        const r = itemRank.get(it.id) ?? 0;
        const cArr = cols.get(r) ?? ([] as typeof items);
        cArr.push(it);
        cols.set(r, cArr);
      }
      const cRanks = Array.from(cols.keys()).sort((a, b) => a - b);
      const cGap = cid === "" ? 96 : 64;
      const rGap = cid === "" ? 46 : 34;
      const colMeta = [] as {
        readonly h: number;
        readonly items: typeof items;
        readonly w: number;
      }[];
      let totalW = 0;
      let maxColH = 0;
      for (const cr of cRanks) {
        const cItems = cols.get(cr) ?? [];
        cItems.sort((a, b) =>
          a.avgRank === b.avgRank
            ? a.id.localeCompare(b.id)
            : a.avgRank - b.avgRank
        );
        const cw = Math.max(...cItems.map((x) => x.w));
        const ch =
          cItems.reduce((s, x) => s + x.h, 0) +
          Math.max(0, cItems.length - 1) * rGap;
        colMeta.push({ h: ch, items: cItems, w: cw });
        totalW += cw;
        if (ch > maxColH) {
          maxColH = ch;
        }
      }
      totalW += Math.max(0, colMeta.length - 1) * cGap;
      const outPos = new Map<string, LayoutNodeBox>();
      let curX = 0;
      for (const cm of colMeta) {
        let curY = (maxColH - cm.h) / 2;
        for (const it of cm.items) {
          const offX = curX + (cm.w - it.w) / 2;
          for (const ent of it.localPos.entries()) {
            const nid = ent[0];
            const b = ent[1];
            outPos.set(nid, {
              h: b.h,
              id: nid,
              rank: b.rank,
              w: b.w,
              x: b.x + offX,
              y: b.y + curY,
            });
          }
          curY += it.h + rGap;
        }
        curX += cm.w + cGap;
      }
      return { h: maxColH, localPos: outPos, w: totalW };
    };
    const packed = packContainer("");
    const padX = 72;
    const padY = 72;
    const width = Math.max(760, packed.w + padX * 2);
    const height = Math.max(360, packed.h + padY * 2);
    const offX = (width - packed.w) / 2;
    const offY = (height - packed.h) / 2;
    const pos = new Map<string, LayoutNodeBox>();
    for (const ent of packed.localPos.entries()) {
      const nid = ent[0];
      const b = ent[1];
      pos.set(nid, {
        h: b.h,
        id: nid,
        rank: b.rank,
        w: b.w,
        x: b.x + offX,
        y: b.y + offY,
      });
    }
    const regions = computeGroupRegions(nodes, pos, groupParents);
    const fitted = fitLayoutToViewport(pos, regions, width, height);
    return {
      height: fitted.height,
      pos: fitted.positions,
      regions: fitted.groupRegions,
      width: fitted.width,
    };
  }
  const layers = new Map<number, DiffGraphNode[]>();
  for (const n of nodes) {
    const r = rank.get(n.id) ?? 0;
    const b = layers.get(r) ?? ([] as DiffGraphNode[]);
    b.push(n);
    layers.set(r, b);
  }
  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  let prevOrder = new Map<string, number>();
  for (const r of sortedRanks) {
    const ordered = barycenterOrderLayer(
      layers.get(r) ?? [],
      edges,
      prevOrder
    ) as DiffGraphNode[];
    layers.set(r, ordered);
    const nextOrder = new Map<string, number>();
    ordered.forEach((n, idx) => {
      nextOrder.set(n.id, idx);
    });
    prevOrder = nextOrder;
  }
  const colGap = 128;
  const rowGap = 58;
  const padX = 84;
  const padTop = 104;
  const padBot = 64;
  const colWidths = sortedRanks.map((r) =>
    Math.max(...(layers.get(r) ?? []).map((n) => sizes.get(n.id)?.w ?? 140))
  );
  const contentW =
    colWidths.reduce((a, b) => a + b, 0) +
    Math.max(0, sortedRanks.length - 1) * colGap;
  const maxH = Math.max(
    120,
    ...sortedRanks.map((r) => {
      const b = layers.get(r) ?? [];
      return (
        b.reduce((s, n) => s + (sizes.get(n.id)?.h ?? 54), 0) +
        Math.max(0, b.length - 1) * rowGap
      );
    })
  );
  const width = Math.max(760, contentW + padX * 2);
  const height = Math.max(340, maxH + padTop + padBot);
  const pos = new Map<string, LayoutNodeBox>();
  let cx = (width - contentW) / 2;
  const midY = padTop + (height - padTop - padBot) / 2;
  sortedRanks.forEach((r, ci) => {
    const b = layers.get(r) ?? [];
    const cw = colWidths[ci] ?? 140;
    const lh =
      b.reduce((s, n) => s + (sizes.get(n.id)?.h ?? 54), 0) +
      Math.max(0, b.length - 1) * rowGap;
    let cy = midY - lh / 2;
    for (const n of b) {
      const box = sizes.get(n.id) ?? { h: 54, w: 140 };
      pos.set(n.id, {
        h: box.h,
        id: n.id,
        rank: r,
        w: box.w,
        x: cx + cw / 2,
        y: cy + box.h / 2,
      });
      cy += box.h + rowGap;
    }
    cx += cw + colGap;
  });
  const regions = computeGroupRegions(nodes, pos, groupParents);
  const fitted = fitLayoutToViewport(pos, regions, width, height);
  return {
    height: fitted.height,
    pos: fitted.positions,
    regions: fitted.groupRegions,
    width: fitted.width,
  };
};

/** Extracts a complete labeled GeometryScene (node rects, group regions, group header text boxes, edge pills, violation badges, and viewport) from any laid-out graph. */
export const extractGraphGeometryScene = (
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[],
  layout: {
    readonly groupRegions?: readonly GroupRegionBox[] | undefined;
    readonly height: number;
    readonly positions: ReadonlyMap<string, LayoutNodeBox>;
    readonly width: number;
  }
): GeometryScene => {
  const nodeBoxes = [] as GeometryBox[];
  for (const n of nodes) {
    const p = layout.positions.get(n.id);
    if (p === undefined) {
      continue;
    }
    nodeBoxes.push({
      h: p.h,
      id: n.id,
      kind: "node",
      label: n.label,
      w: p.w,
      x: p.x - p.w / 2,
      y: p.y - p.h / 2,
    });
  }
  const groupRegions = [] as GeometryBox[];
  const groupHeaders = [] as GeometryBox[];
  for (const r of layout.groupRegions ?? []) {
    groupRegions.push({
      h: r.h,
      id: r.id,
      kind: "group-region",
      label: r.label,
      parent: r.parent,
      w: r.w,
      x: r.x,
      y: r.y,
    });
    groupHeaders.push({
      h: 16,
      id: `header:${r.id}`,
      kind: "group-header",
      label: r.label,
      parent: r.parent,
      w: Math.ceil(r.label.length * 6.8 + 8),
      x: r.x + 10,
      y: r.y + 4,
    });
  }
  const edgeLabels = [] as GeometryBox[];
  const badges = [] as GeometryBox[];
  for (const e of edges) {
    const p1 = layout.positions.get(e.from);
    const p2 = layout.positions.get(e.to);
    if (p1 === undefined || p2 === undefined) {
      continue;
    }
    const isSkip = p2.rank <= p1.rank || Math.abs(p2.rank - p1.rank) > 1;
    const lx = (p1.x + p2.x) / 2;
    const ly = isSkip
      ? Math.min(p1.y - p1.h / 2, p2.y - p2.h / 2) - 34
      : (p1.y + p2.y) / 2 - 15;
    const eid = `${e.from}->${e.to}`;
    if (e.label.length > 0) {
      const pw = Math.ceil(e.label.length * 6.5 + 14);
      edgeLabels.push({
        h: 18,
        id: `edge:${eid}`,
        kind: "edge-label",
        label: e.label,
        w: pw,
        x: lx - pw / 2,
        y: ly - 9,
      });
    }
    if (e.broken === true) {
      badges.push({
        h: 16,
        id: `badge:${eid}`,
        kind: "badge",
        label: "! rule",
        w: 48,
        x: lx - 24,
        y: ly + 12,
      });
    }
  }
  return {
    badges,
    edgeLabels,
    groupHeaders,
    groupRegions,
    nodes: nodeBoxes,
    viewportHeight: layout.height,
    viewportWidth: layout.width,
  };
};

/** Universally verifies any GeometryScene against node overlaps, text/header/badge collisions, parent-group header clearance, and viewport containment. */
export const verifyGeometryScene = (
  scene: GeometryScene
): GeometryVerificationResult => {
  const violations = [] as GeometryViolation[];
  const nodes = scene.nodes;
  let i = 0;
  while (i < nodes.length) {
    const a = nodes[i];
    let j = i + 1;
    while (j < nodes.length) {
      const b = nodes[j];
      if (
        !(
          a === undefined ||
          b === undefined ||
          boxesDisjoint(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h)
        )
      ) {
        violations.push({
          a: a.id,
          b: b.id,
          kind: "node-overlap",
          message: `Node \`${a.id}\` overlaps node \`${b.id}\``,
        });
      }
      j += 1;
    }
    i += 1;
  }
  const textBoxes = [...scene.groupHeaders, ...scene.badges];
  let ti = 0;
  while (ti < textBoxes.length) {
    const a = textBoxes[ti];
    let tj = ti + 1;
    while (tj < textBoxes.length) {
      const b = textBoxes[tj];
      if (
        !(
          a === undefined ||
          b === undefined ||
          boxesDisjoint(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h)
        )
      ) {
        violations.push({
          a: a.id,
          b: b.id,
          kind: "text-overlap",
          message: `Label/badge \`${a.id}\` overlaps \`${b.id}\``,
        });
      }
      tj += 1;
    }
    ti += 1;
  }
  for (const badge of scene.badges) {
    for (const n of nodes) {
      if (
        !boxesDisjoint(badge.x, badge.y, badge.w, badge.h, n.x, n.y, n.w, n.h)
      ) {
        violations.push({
          a: badge.id,
          b: n.id,
          kind: "badge-node-overlap",
          message: `Badge \`${badge.id}\` clips node \`${n.id}\``,
        });
      }
    }
  }
  const regMap = new Map<string, GeometryBox>();
  for (const r of scene.groupRegions) {
    regMap.set(r.id, r);
  }
  const isAncestorRegion = (maybeAnc: string, startId: string): boolean => {
    let cur = startId;
    let steps = 0;
    while (steps < 16) {
      const box = regMap.get(cur);
      if (box === undefined) {
        return false;
      }
      const p = box.parent;
      if (p === undefined || p === "") {
        return false;
      }
      if (p === maybeAnc) {
        return true;
      }
      cur = p;
      steps += 1;
    }
    return false;
  };
  for (const hdr of scene.groupHeaders) {
    for (const n of nodes) {
      if (!boxesDisjoint(hdr.x, hdr.y, hdr.w, hdr.h, n.x, n.y, n.w, n.h)) {
        violations.push({
          a: hdr.id,
          b: n.id,
          kind: "text-overlap",
          message: `Group header \`${hdr.id}\` overlaps node \`${n.id}\``,
        });
      }
    }
  }
  const regs = scene.groupRegions;
  let ri = 0;
  while (ri < regs.length) {
    const ra = regs[ri];
    let rj = ri + 1;
    while (rj < regs.length) {
      const rb = regs[rj];
      if (
        !(
          ra === undefined ||
          rb === undefined ||
          isAncestorRegion(ra.id, rb.id) ||
          isAncestorRegion(rb.id, ra.id) ||
          boxesDisjoint(ra.x, ra.y, ra.w, ra.h, rb.x, rb.y, rb.w, rb.h)
        )
      ) {
        violations.push({
          a: ra.id,
          b: rb.id,
          kind: "group-region-overlap",
          message: `Peer group \`${ra.id}\` overlaps group \`${rb.id}\``,
        });
      }
      rj += 1;
    }
    ri += 1;
  }
  for (const child of scene.groupRegions) {
    const pid = child.parent;
    if (!(pid === undefined) && pid !== "") {
      const parent = regMap.get(pid);
      if (!(parent === undefined) && parent.y + GROUP_HEADER_HEIGHT > child.y) {
        violations.push({
          a: parent.id,
          b: child.id,
          kind: "group-header-clearance",
          message: `Parent group \`${parent.id}\` header band collides with child group \`${child.id}\``,
        });
      }
    }
  }
  const vw = scene.viewportWidth;
  const vh = scene.viewportHeight;
  const bounded = [...nodes, ...scene.groupRegions, ...scene.badges];
  for (const box of bounded) {
    if (!boxInsideViewport(box.x, box.y, box.w, box.h, vw, vh)) {
      violations.push({
        a: box.id,
        kind: "viewport-clip",
        message: `Element \`${box.id}\` extends outside viewport ${vw}x${vh}`,
      });
    }
  }
  return { ok: violations.length === 0, violations };
};

const measureNodeBox = (
  n: DiffGraphNode
): { readonly h: number; readonly w: number } => {
  const subText = n.subtitle || n.group || n.metric;
  const titleW = n.label.length * 8.4;
  const subW = subText.length * 6.8;
  const w = Math.max(
    128,
    Math.min(232, Math.ceil(Math.max(titleW, subW) + 36))
  );
  const boxH = subText ? 54 : 38;
  return { h: boxH, w };
};

const computeNodeRanks = (
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[]
): Map<string, number> => {
  const rank = new Map<string, number>();
  for (const n of nodes) {
    rank.set(n.id, 0);
  }
  for (const _pass of nodes) {
    for (const e of edges) {
      const rFrom = rank.get(e.from);
      const rTo = rank.get(e.to);
      if (rFrom !== undefined && rTo !== undefined && rFrom + 1 > rTo) {
        rank.set(e.to, Math.min(nodes.length - 1, rFrom + 1));
      }
    }
  }
  return rank;
};

const hasSkipOrBackEdge = (
  edges: readonly DiffGraphEdge[],
  ranks: ReadonlyMap<string, number>
): boolean =>
  edges.some((e) => {
    const r1 = ranks.get(e.from);
    const r2 = ranks.get(e.to);
    return (
      r1 !== undefined &&
      r2 !== undefined &&
      (r2 <= r1 || Math.abs(r2 - r1) > 1)
    );
  });

const layoutLayeredGraph = (
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[],
  minWidth: number,
  minHeight: number,
  groupParents: ReadonlyMap<string, string> = new Map<string, string>()
): UnifiedGraphLayoutResult => {
  const ranks = computeNodeRanks(nodes, edges);
  const layers = new Map<number, DiffGraphNode[]>();
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    sizes.set(n.id, measureNodeBox(n));
    const r = ranks.get(n.id) ?? 0;
    const bucket = layers.get(r) ?? ([] as DiffGraphNode[]);
    bucket.push(n);
    layers.set(r, bucket);
  }
  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  let prevOrder = new Map<string, number>();
  for (const r of sortedRanks) {
    const rawBucket = layers.get(r) ?? ([] as DiffGraphNode[]);
    const ordered = barycenterOrderLayer(
      rawBucket,
      edges,
      prevOrder
    ) as DiffGraphNode[];
    layers.set(r, ordered);
    const nextOrder = new Map<string, number>();
    ordered.forEach((n, idx) => {
      nextOrder.set(n.id, idx);
    });
    prevOrder = nextOrder;
  }
  const hasGroups = nodes.some((n) => n.group !== "");
  if (
    sortedRanks.length === 1 &&
    edges.length === 0 &&
    !hasGroups &&
    nodes.length > 4
  ) {
    const gridBucket = layers.get(sortedRanks[0] ?? 0) ?? nodes;
    const gridCols = Math.min(
      4,
      Math.max(2, Math.ceil(Math.sqrt(gridBucket.length)))
    );
    const gridRows = Math.ceil(gridBucket.length / gridCols);
    const maxNodeW = Math.max(
      140,
      ...gridBucket.map((n) => sizes.get(n.id)?.w ?? 140)
    );
    const maxNodeH = Math.max(
      54,
      ...gridBucket.map((n) => sizes.get(n.id)?.h ?? 54)
    );
    const gGapX = 28;
    const gGapY = 24;
    const gPad = 32;
    const gridContentW = gridCols * maxNodeW + (gridCols - 1) * gGapX;
    const gridContentH = gridRows * maxNodeH + (gridRows - 1) * gGapY;
    const gWidth = Math.max(minWidth, gridContentW + gPad * 2);
    const gHeight = Math.max(minHeight, gridContentH + gPad * 2);
    const gStartX = (gWidth - gridContentW) / 2;
    const gStartY = (gHeight - gridContentH) / 2;
    const gridPositions = new Map<string, LayoutNodeBox>();
    gridBucket.forEach((n, idx) => {
      const box = sizes.get(n.id) ?? { h: 54, w: 140 };
      const col = idx % gridCols;
      const row = Math.floor(idx / gridCols);
      const cx = gStartX + (col * (maxNodeW + gGapX) + maxNodeW / 2);
      const cy = gStartY + (row * (maxNodeH + gGapY) + maxNodeH / 2);
      gridPositions.set(n.id, {
        h: box.h,
        id: n.id,
        rank: 0,
        w: box.w,
        x: cx,
        y: cy,
      });
    });
    return fitLayoutToViewport(gridPositions, [], gWidth, gHeight);
  }
  const colWidths = sortedRanks.map((r) =>
    Math.max(...(layers.get(r) ?? []).map((n) => sizes.get(n.id)?.w ?? 140))
  );
  const adjEdges = edges.filter((e) => {
    const r1 = ranks.get(e.from) ?? 0;
    const r2 = ranks.get(e.to) ?? 0;
    return r2 === r1 + 1;
  });
  const maxAdjLabel = Math.max(
    0,
    ...adjEdges.map((e) => e.label.length * 6.8 + 28)
  );
  const colGap = Math.max(
    hasGroups ? 104 : 76,
    Math.min(156, Math.ceil(maxAdjLabel))
  );
  const rowGap = hasGroups ? 48 : 36;
  const padX = hasGroups ? 68 : 36;
  const topArcPad =
    (hasSkipOrBackEdge(edges, ranks) ? 84 : 36) + (hasGroups ? 32 : 0);
  const padBottom = hasGroups ? 56 : 36;
  const contentW =
    colWidths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, sortedRanks.length - 1) * colGap;
  const maxLayerH = Math.max(
    54,
    ...sortedRanks.map((r) => {
      const bucket = layers.get(r) ?? [];
      const sumH = bucket.reduce(
        (acc, n) => acc + (sizes.get(n.id)?.h ?? 54),
        0
      );
      return sumH + Math.max(0, bucket.length - 1) * rowGap;
    })
  );
  const width = Math.max(minWidth, contentW + padX * 2);
  const height = Math.max(minHeight, maxLayerH + topArcPad + padBottom);
  const startX = (width - contentW) / 2;
  const centerY = topArcPad + (height - topArcPad - padBottom) / 2;
  const positions = new Map<string, LayoutNodeBox>();
  let cursorX = startX;
  sortedRanks.forEach((r, ci) => {
    const bucket = layers.get(r) ?? [];
    const colW = colWidths[ci] ?? 140;
    const layerH =
      bucket.reduce((acc, n) => acc + (sizes.get(n.id)?.h ?? 54), 0) +
      Math.max(0, bucket.length - 1) * rowGap;
    let cursorY = centerY - layerH / 2;
    for (const n of bucket) {
      const box = sizes.get(n.id) ?? { h: 54, w: 140 };
      positions.set(n.id, {
        h: box.h,
        id: n.id,
        rank: r,
        w: box.w,
        x: cursorX + colW / 2,
        y: cursorY + box.h / 2,
      });
      cursorY += box.h + rowGap;
    }
    cursorX += colW + colGap;
  });
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};

const layoutDisconnectedGrid = (
  nodes: readonly DiffGraphNode[],
  minWidth: number,
  minHeight: number,
  groupParents: ReadonlyMap<string, string> = new Map<string, string>()
): UnifiedGraphLayoutResult => {
  const boxes = nodes.map((n) => ({ box: measureNodeBox(n), n }));
  const maxW = Math.max(140, ...boxes.map((b) => b.box.w));
  const maxH = Math.max(54, ...boxes.map((b) => b.box.h));
  const colGap = 24;
  const rowGap = 20;
  const padX = 32;
  const padY = 28;
  const targetW = Math.max(minWidth, 960);
  const fitCols = Math.floor((targetW - padX * 2 + colGap) / (maxW + colGap));
  const cols = Math.min(nodes.length, Math.max(2, Math.min(5, fitCols)));
  const rows = Math.ceil(nodes.length / cols);
  const contentW = cols * maxW + Math.max(0, cols - 1) * colGap;
  const contentH = rows * maxH + Math.max(0, rows - 1) * rowGap;
  const width = Math.max(minWidth, contentW + padX * 2);
  const height = Math.max(minHeight, contentH + padY * 2);
  const startX = (width - contentW) / 2;
  const startY = (height - contentH) / 2;
  const positions = new Map<string, LayoutNodeBox>();
  boxes.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const box = item.box;
    const n = item.n;
    positions.set(n.id, {
      h: box.h,
      id: n.id,
      rank: row,
      w: box.w,
      x: startX + (col * (maxW + colGap) + maxW / 2),
      y: startY + (row * (maxH + rowGap) + maxH / 2),
    });
  });
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};

/** Unified graph layout engine supporting viewer (hierarchical group-clustered), layered (barycenter), grid, and radial modes on shared graph-layout-ops. */
export const layoutGraph = (
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[],
  options: LayoutGraphOptions = {}
): UnifiedGraphLayoutResult => {
  const layout = options.layout ?? "layered";
  const minWidth = options.minWidth ?? 720;
  const minHeight = options.minHeight ?? 220;
  const groupParents = options.groupParents ?? new Map<string, string>();
  if (layout === "viewer") {
    const v = layoutViewerGraph(nodes, edges, groupParents);
    return {
      groupRegions: v.regions,
      height: v.height,
      positions: v.pos,
      width: v.width,
    };
  }
  if (nodes.length === 0) {
    return {
      groupRegions: [],
      height: minHeight,
      positions: new Map(),
      width: minWidth,
    };
  }
  if (
    layout === "grid" ||
    (layout === "layered" &&
      edges.length === 0 &&
      nodes.length > 4 &&
      !nodes.some((n) => n.group !== ""))
  ) {
    return layoutDisconnectedGrid(nodes, minWidth, minHeight, groupParents);
  }
  if (layout === "layered") {
    return layoutLayeredGraph(nodes, edges, minWidth, minHeight, groupParents);
  }
  const sizes = nodes.map((n) => ({ box: measureNodeBox(n), n }));
  const maxW = Math.max(...sizes.map((s) => s.box.w));
  const maxH = Math.max(...sizes.map((s) => s.box.h));
  const sinHalf = Math.max(0.01, Math.sin(Math.PI / Math.max(2, nodes.length)));
  const rx = Math.max(
    120,
    Math.ceil((maxW + 28) / (Math.SQRT2 * sinHalf)),
    minWidth / 2 - maxW / 2 - 40
  );
  const ry = Math.max(
    90,
    Math.ceil((maxH + 28) / (Math.SQRT2 * sinHalf)),
    minHeight / 2 - maxH / 2 - 40
  );
  const width = Math.max(minWidth, Math.ceil(rx * 2 + maxW + 80));
  const height = Math.max(minHeight, Math.ceil(ry * 2 + maxH + 80));
  const cx = width / 2;
  const cy = height / 2;
  const positions = new Map<string, LayoutNodeBox>();
  sizes.forEach((item, idx) => {
    const box = item.box;
    const n = item.n;
    const angle = (2 * Math.PI * idx) / nodes.length - Math.PI / 2;
    positions.set(n.id, {
      h: box.h,
      id: n.id,
      rank: idx,
      w: box.w,
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};
