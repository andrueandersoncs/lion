// Generated from specs/ui/graph-layout-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Clustered layered graph operations: union diff graph construction, identical external-node bundling, minimal dotted-suffix label shortening, barycenter crossing minimization, and hierarchical group bounding boxes.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ArchZoomLevel, archZoomRank, computeSwimlaneOriginX, isZoomDetailIncluded, normalizeArchZoomLevel, SWIMLANE_GAP, SWIMLANE_PADDING } from "./arch-zoom-kernel.ts";
import { computeNestedGroupHeaderPad, EXTERNAL_BUNDLE_THRESHOLD, shouldBundleExternalCount } from "./graph-layout-kernel.ts";

export interface DiffGraphNode {
  readonly bundledIds?: readonly string[] | undefined;
  readonly ch?: string | undefined;
  readonly fullLabel?: string | undefined;
  readonly group: string;
  readonly groups?: readonly string[] | undefined;
  readonly id: string;
  readonly kind?: string | undefined;
  readonly label: string;
  readonly metric: string;
  readonly owner?: string | undefined;
  readonly subtitle: string;
  readonly tone: string;
}

export interface DiffGraphEdge {
  readonly broken?: boolean | undefined;
  readonly ch?: string | undefined;
  readonly from: string;
  readonly label: string;
  readonly to: string;
  readonly tone: string;
  readonly via?: string | undefined;
}

export interface GroupRegionBox {
  readonly depth: number;
  readonly h: number;
  readonly id: string;
  readonly label: string;
  readonly parent: string;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface LayoutNodeBox {
  readonly h: number;
  readonly id: string;
  readonly rank: number;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface ArchZoomProjectionOptions {
  readonly domainOf?: Readonly<Record<string, string>> | undefined;
  readonly ownerOf?: Readonly<Record<string, string>> | undefined;
}

export interface ArchZoomProjectionResult {
  readonly collapsedCount: number;
  readonly edges: readonly DiffGraphEdge[];
  readonly level: ArchZoomLevel;
  readonly nodes: readonly DiffGraphNode[];
  readonly rolledUpEdges: number;
}

export interface SwimlaneRegionBox {
  readonly h: number;
  readonly id: string;
  readonly label: string;
  readonly laneIndex: number;
  readonly memberIds: readonly string[];
  readonly mode: "domain" | "owner" | "system";
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface SwimlaneLayoutOptions {
  readonly gap?: number | undefined;
  readonly laneWidth?: number | undefined;
  readonly mode?: "domain" | "owner" | "system" | undefined;
  readonly nodeHeight?: number | undefined;
  readonly nodeWidth?: number | undefined;
  readonly ownerOf?: Readonly<Record<string, string>> | undefined;
  readonly padding?: number | undefined;
  readonly rowGap?: number | undefined;
}

export interface SwimlaneLayoutResult {
  readonly height: number;
  readonly mode: "domain" | "owner" | "system";
  readonly positions: ReadonlyMap<string, LayoutNodeBox>;
  readonly swimlanes: readonly SwimlaneRegionBox[];
  readonly width: number;
}

/** Merges Before and After node/edge lists into a single union graph annotated with ch ('same'|'add'|'del'|'mod') so scrubbing Before->After has strictly zero layout movement. */
export const unionGraphForDiff = (baseNodes: readonly DiffGraphNode[], baseEdges: readonly DiffGraphEdge[], headNodes: readonly DiffGraphNode[], headEdges: readonly DiffGraphEdge[]): { readonly edges: readonly DiffGraphEdge[]; readonly nodes: readonly DiffGraphNode[] } => {
  const baseNodeMap = new Map<string, DiffGraphNode>();
  for (const n of baseNodes) {
    (baseNodeMap).set(n.id, n);
  }
  const headNodeMap = new Map<string, DiffGraphNode>();
  for (const n of headNodes) {
    (headNodeMap).set(n.id, n);
  }
  const nodeIds = new Set<string>();
  for (const n of baseNodes) {
    (nodeIds).add(n.id);
  }
  for (const n of headNodes) {
    (nodeIds).add(n.id);
  }
  const mergedNodes = [] as DiffGraphNode[];
  for (const id of nodeIds) {
    {
      const bn = (baseNodeMap).get(id);
      const hn = (headNodeMap).get(id);
      if (!(((bn) === undefined)) && !(((hn) === undefined))) {
        {
          const changed = (bn.label !== hn.label) || (bn.group !== hn.group) || (bn.subtitle !== hn.subtitle) || (bn.tone !== hn.tone);
          (mergedNodes).push({ "ch": (changed ? "mod" : "same"), "group": hn.group, "groups": hn.groups, "id": hn.id, "kind": hn.kind, "label": hn.label, "metric": hn.metric, "subtitle": hn.subtitle, "tone": (changed ? "accent" : hn.tone) });
        }
      } else if (!(((hn) === undefined))) {
        (mergedNodes).push({ "ch": "add", "group": hn.group, "groups": hn.groups, "id": hn.id, "kind": hn.kind, "label": hn.label, "metric": hn.metric, "subtitle": hn.subtitle, "tone": (hn.tone !== "" ? hn.tone : "ok") });
      } else if (!(((bn) === undefined))) {
        (mergedNodes).push({ "ch": "del", "group": bn.group, "groups": bn.groups, "id": bn.id, "kind": bn.kind, "label": bn.label, "metric": bn.metric, "subtitle": bn.subtitle, "tone": "error" });
      }
    }
  }
  const edgeKey = (e: DiffGraphEdge): string => `${e.from}->${e.to}|${e.label}`;
  const baseEdgeMap = new Map<string, DiffGraphEdge>();
  for (const e of baseEdges) {
    (baseEdgeMap).set(edgeKey(e), e);
  }
  const headEdgeMap = new Map<string, DiffGraphEdge>();
  for (const e of headEdges) {
    (headEdgeMap).set(edgeKey(e), e);
  }
  const edgeKeys = new Set<string>();
  for (const e of baseEdges) {
    (edgeKeys).add(edgeKey(e));
  }
  for (const e of headEdges) {
    (edgeKeys).add(edgeKey(e));
  }
  const mergedEdges = [] as DiffGraphEdge[];
  for (const k of edgeKeys) {
    {
      const be = (baseEdgeMap).get(k);
      const he = (headEdgeMap).get(k);
      if (!(((be) === undefined)) && !(((he) === undefined))) {
        (mergedEdges).push({ "broken": he.broken, "ch": "same", "from": he.from, "label": he.label, "to": he.to, "tone": he.tone, "via": he.via });
      } else if (!(((he) === undefined))) {
        (mergedEdges).push({ "broken": he.broken, "ch": "add", "from": he.from, "label": he.label, "to": he.to, "tone": (he.tone !== "" ? he.tone : "ok"), "via": he.via });
      } else if (!(((be) === undefined))) {
        (mergedEdges).push({ "broken": be.broken, "ch": "del", "from": be.from, "label": be.label, "to": be.to, "tone": "error", "via": be.via });
      }
    }
  }
  return { "edges": mergedEdges, "nodes": mergedNodes };
};

/** Shortens dot-qualified node labels to their minimal unique trailing suffix across the graph while preserving fullLabel. */
export const shortenDottedLabels = (nodes: readonly DiffGraphNode[]): readonly DiffGraphNode[] => {
  const dotted = nodes.filter(((n) => n.label.includes(".") && !(n.label.includes("..")) && !(n.label.endsWith("."))));
  if ((dotted).length === 0) {
    return nodes;
  }
  const allParts = new Map<string, readonly string[]>();
  for (const n of nodes) {
    (allParts).set(n.id, n.label.split("."));
  }
  const chosen = new Map<string, string>();
  for (const n of nodes) {
    {
      const lbl = n.label;
      if (!(lbl.includes(".")) || lbl.includes("..") || lbl.endsWith(".")) {
        (chosen).set(n.id, lbl);
      } else {
        {
          const parts = (allParts).get(n.id) ?? [lbl];
          let best = lbl;
          let take = 1;
          while (take <= (parts).length) {
            {
              const cand = (parts.slice(((parts).length - take))).join(".");
              let collision = false;
              for (const other of nodes) {
                if (other.id !== n.id) {
                  {
                    const oParts = (allParts).get(other.id) ?? [other.label];
                    const oCand = (oParts.slice(Math.max(0, ((oParts).length - take)))).join(".");
                    if ((oCand === cand) || (other.label === cand)) {
                      collision = true;
                    }
                  }
                }
              }
              if (!(collision)) {
                {
                  best = cand;
                  break;
                }
              }
              take += 1;
            }
          }
          (chosen).set(n.id, best);
        }
      }
    }
  }
  return nodes.map(((n) => ({ "bundledIds": n.bundledIds, "ch": n.ch, "fullLabel": (n.fullLabel ?? n.label), "group": n.group, "groups": n.groups, "id": n.id, "kind": n.kind, "label": ((chosen).get(n.id) ?? n.label), "metric": n.metric, "owner": n.owner, "subtitle": n.subtitle, "tone": n.tone })));
};

/** Collapses >= threshold identically connected ungrouped unchanged external nodes into a single 'N outside systems' bundle node. */
export const bundleIdenticalExternals = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], threshold: number = EXTERNAL_BUNDLE_THRESHOLD): { readonly edges: readonly DiffGraphEdge[]; readonly nodes: readonly DiffGraphNode[] } => {
  const buckets = new Map<string, DiffGraphNode[]>();
  for (const n of nodes) {
    {
      const isExt = n.kind === "external";
      const ungrouped = n.group === "";
      const unchanged = ((n.ch) === undefined) || (n.ch === "") || (n.ch === "same");
      if (isExt && ungrouped && unchanged) {
        {
          const inc = ((edges.filter(((e) => e.to === n.id))).map(((e) => `${e.from}:${e.label}:${e.ch ?? "same"}`))).sort();
          const outg = ((edges.filter(((e) => e.from === n.id))).map(((e) => `${e.to}:${e.label}:${e.ch ?? "same"}`))).sort();
          const sig = `${inc.join(",")}||${outg.join(",")}`;
          const list = (buckets).get(sig) ?? ([] as DiffGraphNode[]);
          (list).push(n);
          (buckets).set(sig, list);
        }
      }
    }
  }
  const remap = new Map<string, string>();
  const bundleNodes = [] as DiffGraphNode[];
  let bundleIdx = 0;
  for (const entry of Object.entries(Object.fromEntries(Array.from(buckets.entries())))) {
    {
      const groupList = entry[1];
      if (shouldBundleExternalCount((groupList).length, threshold)) {
        {
          bundleIdx += 1;
          const bid = `__ext_bundle_${bundleIdx}`;
          const ids = groupList.map(((x) => x.id));
          for (const x of groupList) {
            (remap).set(x.id, bid);
          }
          (bundleNodes).push({ "bundledIds": ids, "ch": "same", "fullLabel": (groupList.map(((x) => x.label))).join(", "), "group": "", "id": bid, "kind": "external", "label": `${(groupList).length} outside systems`, "metric": "", "owner": (groupList[0]?.owner ?? "external-vendors"), "subtitle": ((groupList.slice(0, 2)).map(((x) => x.label))).join(", "), "tone": "" });
        }
      }
    }
  }
  if ((bundleNodes).length === 0) {
    return { edges, nodes };
  }
  const keptNodes = [...(nodes.filter(((n) => !((remap).has(n.id))))), ...(bundleNodes)];
  const seenEdge = new Set<string>();
  const outEdges = [] as DiffGraphEdge[];
  for (const e of edges) {
    {
      const nf = (remap).get(e.from) ?? e.from;
      const nt = (remap).get(e.to) ?? e.to;
      const ek = `${nf}->${nt}|${e.label}|${e.ch ?? "same"}`;
      if (!((seenEdge).has(ek))) {
        {
          (seenEdge).add(ek);
          (outEdges).push({ "broken": e.broken, "ch": e.ch, "from": nf, "label": e.label, "to": nt, "tone": e.tone, "via": e.via });
        }
      }
    }
  }
  return { "edges": outEdges, "nodes": keptNodes };
};

/** Orders nodes within a layered rank using neighbor barycenter coordinates and group clustering to minimize edge crossings. */
export const barycenterOrderLayer = (bucket: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], prevOrder: ReadonlyMap<string, number>): readonly DiffGraphNode[] => {
  const scores = new Map<string, number>();
  for (const n of bucket) {
    {
      let sum = 0;
      let cnt = 0;
      for (const e of edges) {
        {
          if (e.to === n.id) {
            {
              const idx = (prevOrder).get(e.from);
              if (!(((idx) === undefined))) {
                {
                  sum += idx;
                  cnt += 1;
                }
              }
            }
          }
          if (e.from === n.id) {
            {
              const idx = (prevOrder).get(e.to);
              if (!(((idx) === undefined))) {
                {
                  sum += idx;
                  cnt += 1;
                }
              }
            }
          }
        }
      }
      (scores).set(n.id, (cnt > 0 ? (sum / cnt) : 1_000_000));
    }
  }
  const copy = bucket.slice();
  copy.sort(((a, b) => {
  const ga = a.group;
  const gb = b.group;
  if ((ga !== gb) && (ga !== "") && (gb !== "")) {
    return ga.localeCompare(gb);
  }
  const sa = (scores).get(a.id) ?? 1_000_000;
  const sb = (scores).get(b.id) ?? 1_000_000;
  if (sa !== sb) {
    return sa - sb;
  }
  return a.id.localeCompare(b.id);
}));
  return copy;
};

/** Computes nested padded groupRegion bounding boxes from laid-out node boxes, gracefully omitting boxes for non-hierarchical overlapping groups. */
export const computeGroupRegions = (nodes: readonly DiffGraphNode[], positions: ReadonlyMap<string, LayoutNodeBox>, groupParents: ReadonlyMap<string, string> = new Map<string, string>()): readonly GroupRegionBox[] => {
  const isAncestor = (anc: string, desc: string): boolean => {
  let cur = desc;
  let steps = 0;
  while ((cur !== "") && (steps < 32)) {
    {
      const p = (groupParents).get(cur) ?? "";
      if (p === anc) {
        return true;
      }
      cur = p;
      steps += 1;
    }
  }
  return false;
};
  const overlapping = new Set<string>();
  for (const n of nodes) {
    if (!(((n.groups) === undefined)) && ((n.groups).length > 1)) {
      {
        const gs = n.groups;
        for (const g1 of gs) {
          for (const g2 of gs) {
            if ((g1 !== g2) && !(isAncestor(g1, g2)) && !(isAncestor(g2, g1))) {
              {
                (overlapping).add(g1);
                (overlapping).add(g2);
              }
            }
          }
        }
      }
    }
  }
  const members = new Map<string, LayoutNodeBox[]>();
  const addToGroupChain = (gid: string, box: LayoutNodeBox): void => {
  let cur = gid;
  let steps = 0;
  while ((cur !== "") && (steps < 32)) {
    {
      if (!((overlapping).has(cur))) {
        {
          const arr = (members).get(cur) ?? ([] as LayoutNodeBox[]);
          (arr).push(box);
          (members).set(cur, arr);
        }
      }
      cur = (groupParents).get(cur) ?? "";
      steps += 1;
    }
  }
};
  for (const n of nodes) {
    {
      const box = (positions).get(n.id);
      if ((box) === undefined) {
        continue;
      }
      if (n.group !== "") {
        addToGroupChain(n.group, box);
      }
    }
  }
  const depthOf = (gid: string): number => {
  let d = 0;
  let cur = gid;
  while (d < 32) {
    {
      const p = (groupParents).get(cur) ?? "";
      if (p === "") {
        return d;
      }
      cur = p;
      d += 1;
    }
  }
  return d;
};
  const maxSubtreeDepthMap = new Map<string, number>();
  for (const gid of Array.from(members.keys())) {
    {
      const leafD = depthOf(gid);
      let cur = gid;
      let steps = 0;
      while ((cur !== "") && (steps < 32)) {
        {
          const prevMax = (maxSubtreeDepthMap).get(cur) ?? 0;
          if (leafD > prevMax) {
            (maxSubtreeDepthMap).set(cur, leafD);
          }
          cur = (groupParents).get(cur) ?? "";
          steps += 1;
        }
      }
    }
  }
  const regions = [] as GroupRegionBox[];
  for (const entry of Array.from(members.entries())) {
    {
      const gid = entry[0];
      const boxes = entry[1];
      if ((boxes).length === 0) {
        continue;
      }
      const depth = depthOf(gid);
      const maxSubD = (maxSubtreeDepthMap).get(gid) ?? depth;
      const pad = 16 + (Math.max(0, (maxSubD - depth)) * 16);
      const headPad = computeNestedGroupHeaderPad(depth, maxSubD);
      let minX = 1_000_000_000;
      let minY = 1_000_000_000;
      let maxX = -1_000_000_000;
      let maxY = -1_000_000_000;
      for (const b of boxes) {
        {
          const bx1 = b.x - (b.w / 2);
          const by1 = b.y - (b.h / 2);
          const bx2 = b.x + (b.w / 2);
          const by2 = b.y + (b.h / 2);
          if (bx1 < minX) {
            minX = bx1;
          }
          if (by1 < minY) {
            minY = by1;
          }
          if (bx2 > maxX) {
            maxX = bx2;
          }
          if (by2 > maxY) {
            maxY = by2;
          }
        }
      }
      (regions).push({ depth, "h": ((maxY - minY) + (pad + headPad)), "id": gid, "label": gid, "parent": ((groupParents).get(gid) ?? ""), "w": ((maxX - minX) + (pad * 2)), "x": (minX - pad), "y": (minY - headPad) });
    }
  }
  regions.sort(((a, b) => a.depth !== b.depth ? (a.depth - b.depth) : a.id.localeCompare(b.id)));
  return regions;
};

/** Shifts laid-out node positions and nested group regions and expands viewport bounds when needed so every node and nested group box lies strictly inside [0, width] x [0, height] with >= margin clearance. */
export const fitLayoutToViewport = (positions: ReadonlyMap<string, LayoutNodeBox>, groupRegions: readonly GroupRegionBox[], minWidth: number, minHeight: number, margin = 16): { readonly groupRegions: readonly GroupRegionBox[]; readonly height: number; readonly positions: ReadonlyMap<string, LayoutNodeBox>; readonly width: number } => {
  let minX = margin;
  let minY = margin;
  let maxX = 0;
  let maxY = 0;
  for (const b of Array.from(positions.values())) {
    {
      const x1 = b.x - (b.w / 2);
      const y1 = b.y - (b.h / 2);
      const x2 = b.x + (b.w / 2);
      const y2 = b.y + (b.h / 2);
      if (x1 < minX) {
        minX = x1;
      }
      if (y1 < minY) {
        minY = y1;
      }
      if (x2 > maxX) {
        maxX = x2;
      }
      if (y2 > maxY) {
        maxY = y2;
      }
    }
  }
  for (const r of groupRegions) {
    {
      const rx2 = r.x + r.w;
      const ry2 = r.y + r.h;
      if (r.x < minX) {
        minX = r.x;
      }
      if (r.y < minY) {
        minY = r.y;
      }
      if (rx2 > maxX) {
        maxX = rx2;
      }
      if (ry2 > maxY) {
        maxY = ry2;
      }
    }
  }
  const dx = minX < margin ? (margin - minX) : 0;
  const dy = minY < margin ? (margin - minY) : 0;
  const width = Math.max(minWidth, Math.ceil(((maxX + dx) + margin)));
  const height = Math.max(minHeight, Math.ceil(((maxY + dy) + margin)));
  if ((dx === 0) && (dy === 0)) {
    return { groupRegions, height, positions, width };
  }
  const shiftedPos = new Map<string, LayoutNodeBox>();
  for (const entry of Array.from(positions.entries())) {
    {
      const b = entry[1];
      (shiftedPos).set(entry[0], { "h": b.h, "id": b.id, "rank": b.rank, "w": b.w, "x": (b.x + dx), "y": (b.y + dy) });
    }
  }
  const shiftedRegions = groupRegions.map(((r) => ({ "depth": r.depth, "h": r.h, "id": r.id, "label": r.label, "parent": r.parent, "w": r.w, "x": (r.x + dx), "y": (r.y + dy) })));
  return { "groupRegions": shiftedRegions, height, "positions": shiftedPos, width };
};

/** Deterministically projects an architecture graph to one of three progressive detail levels ("overview", "services", "full") while preserving unionGraphForDiff stability and rolling up counts and breaking flags onto collapsed domain/service edges. */
export const projectArchGraphForZoom = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], levelRaw: string = "full", options: ArchZoomProjectionOptions = {}): ArchZoomProjectionResult => {
  const level = normalizeArchZoomLevel(levelRaw);
  if (level === "full") {
    return { "collapsedCount": 0, edges, "level": "full", nodes, "rolledUpEdges": 0 };
  }
  if (level === "services") {
    {
      const isDetailNode = (n: DiffGraphNode) => {
  const k = n.kind ?? "";
  return !(isZoomDetailIncluded(((k === "message") || (k === "schema") || (k === "channel") || (k === "queue") || (k === "event") || (k === "topic") ? 2 : 1), "services"));
};
      const keptNodes = [] as DiffGraphNode[];
      const hiddenIds = new Set<string>();
      const nodeById = new Map<string, DiffGraphNode>();
      for (const n of nodes) {
        {
          (nodeById).set(n.id, n);
          if (isDetailNode(n)) {
            (hiddenIds).add(n.id);
          } else {
            (keptNodes).push(n);
          }
        }
      }
      const inMap = new Map<string, DiffGraphEdge[]>();
      const outMap = new Map<string, DiffGraphEdge[]>();
      const directEdges = [] as DiffGraphEdge[];
      for (const e of edges) {
        {
          const fh = hiddenIds.has(e.from);
          const th = hiddenIds.has(e.to);
          if (!(fh) && !(th)) {
            (directEdges).push(e);
          } else {
            {
              if (!(fh) && th) {
                {
                  const arr = (inMap).get(e.to) ?? [];
                  (arr).push(e);
                  (inMap).set(e.to, arr);
                }
              }
              if (fh && !(th)) {
                {
                  const arr = (outMap).get(e.from) ?? [];
                  (arr).push(e);
                  (outMap).set(e.from, arr);
                }
              }
            }
          }
        }
      }
      const agg = new Map<string, { broken: boolean; ch: string; count: number; from: string; labels: string[]; to: string; tone: string }>();
      let rolledUp: number = 0;
      for (const e of directEdges) {
        {
          const k = `${e.from}->${e.to}`;
          const prev = (agg).get(k);
          if (prev === undefined) {
            (agg).set(k, { "broken": (e.broken === true), "ch": (e.ch ?? "same"), "count": 1, "from": e.from, "labels": [e.label], "to": e.to, "tone": e.tone });
          } else {
            {
              prev.count = prev.count + 1;
              if (e.broken === true) {
                prev.broken = true;
              }
              (prev.labels).push(e.label);
            }
          }
        }
      }
      for (const hid of Array.from(hiddenIds)) {
        {
          const ins = (inMap).get(hid) ?? [];
          const outs = (outMap).get(hid) ?? [];
          const hNode = (nodeById).get(hid);
          const hLabel = hNode !== undefined ? hNode.label : hid;
          for (const ie of ins) {
            for (const oe of outs) {
              {
                rolledUp += 1;
                const k = `${ie.from}->${oe.to}`;
                const isBrk = (ie.broken === true) || (oe.broken === true);
                const chTag = (ie.ch === "del") || (oe.ch === "del") ? "del" : ((ie.ch === "add") || (oe.ch === "add") ? "add" : "same");
                const prev = (agg).get(k);
                if (prev === undefined) {
                  (agg).set(k, { "broken": isBrk, "ch": chTag, "count": 1, "from": ie.from, "labels": [hLabel], "to": oe.to, "tone": (isBrk ? "error" : "accent") });
                } else {
                  {
                    prev.count = prev.count + 1;
                    if (isBrk) {
                      {
                        prev.broken = true;
                        prev.tone = "error";
                      }
                    }
                    (prev.labels).push(hLabel);
                  }
                }
              }
            }
          }
        }
      }
      const outEdges = [] as DiffGraphEdge[];
      for (const k of (Array.from(agg.keys())).sort()) {
        {
          const rec = (agg).get(k);
          if (rec === undefined) {
            continue;
          }
          const baseLbl = rec.count === 1 ? (rec.labels[0] ?? "link") : `${rec.count} contracts`;
          const lbl = rec.broken ? `BREAKING · ${baseLbl}` : baseLbl;
          (outEdges).push({ "broken": rec.broken, "ch": rec.ch, "from": rec.from, "label": lbl, "to": rec.to, "tone": (rec.broken ? "error" : rec.tone) });
        }
      }
      return { "collapsedCount": hiddenIds.size, "edges": outEdges, "level": "services", "nodes": keptNodes, "rolledUpEdges": rolledUp };
    }
  }
  const domainOfMap = options.domainOf ?? {  };
  const domMembers = new Map<string, DiffGraphNode[]>();
  const nodeToDomain = new Map<string, string>();
  for (const n of nodes) {
    {
      const rawDom = domainOfMap[n.id] ?? n.group;
      const dom = ((typeof rawDom) === "string") && (rawDom.length > 0) ? rawDom : "default";
      (nodeToDomain).set(n.id, dom);
      const bucket = (domMembers).get(dom) ?? [];
      (bucket).push(n);
      (domMembers).set(dom, bucket);
    }
  }
  const overviewNodes = [] as DiffGraphNode[];
  for (const dom of (Array.from(domMembers.keys())).sort()) {
    {
      const members = (domMembers).get(dom) ?? [];
      let hasAdd = false;
      let hasDel = false;
      let hasMod = false;
      let hasSame = false;
      for (const m of members) {
        {
          if (m.ch === "add") {
            hasAdd = true;
          }
          if (m.ch === "del") {
            hasDel = true;
          }
          if (m.ch === "mod") {
            hasMod = true;
          }
          if ((m.ch === "same") || (m.ch === undefined)) {
            hasSame = true;
          }
        }
      }
      const aggCh = hasAdd && !(hasDel) && !(hasMod) && !(hasSame) ? "add" : (hasDel && !(hasAdd) && !(hasMod) && !(hasSame) ? "del" : (hasMod || hasAdd || hasDel ? "mod" : "same"));
      const memberIds = (members.map(((m) => m.id))).sort();
      (overviewNodes).push({ "bundledIds": memberIds, "ch": aggCh, "group": dom, "id": `domain:${dom}`, "kind": "domain", "label": dom, "metric": `${(members).length} entities`, "subtitle": "overview domain", "tone": (aggCh === "del" ? "error" : (aggCh === "add" ? "ok" : (aggCh === "mod" ? "accent" : "muted"))) });
    }
  }
  const domEdges = new Map<string, { broken: boolean; count: number; from: string; to: string }>();
  let rolled: number = 0;
  for (const e of edges) {
    {
      const fd = (nodeToDomain).get(e.from) ?? "default";
      const td = (nodeToDomain).get(e.to) ?? "default";
      const isBrk = e.broken === true;
      if ((fd === td) && !(isBrk)) {
        continue;
      }
      rolled += 1;
      const fid = `domain:${fd}`;
      const tid = `domain:${td}`;
      const ek = `${fid}->${tid}`;
      const prev = (domEdges).get(ek);
      if (prev === undefined) {
        (domEdges).set(ek, { "broken": isBrk, "count": 1, "from": fid, "to": tid });
      } else {
        {
          prev.count = prev.count + 1;
          if (isBrk) {
            prev.broken = true;
          }
        }
      }
    }
  }
  const overviewEdges = [] as DiffGraphEdge[];
  for (const ek of (Array.from(domEdges.keys())).sort()) {
    {
      const r = (domEdges).get(ek);
      if (r === undefined) {
        continue;
      }
      const unit = r.count === 1 ? " link" : " links";
      const lbl = r.broken ? `BREAKING · ${r.count}${unit}` : `${r.count}${unit}`;
      (overviewEdges).push({ "broken": r.broken, "ch": "same", "from": r.from, "label": lbl, "to": r.to, "tone": (r.broken ? "error" : "accent") });
    }
  }
  return { "collapsedCount": Math.max(0, ((nodes).length - (overviewNodes).length)), "edges": overviewEdges, "level": "overview", "nodes": overviewNodes, "rolledUpEdges": rolled };
};

/** Opt-in declarative swimlane layout grouping architecture nodes by owning team, domain, or system into strictly non-overlapping vertical columns. */
export const computeOwnerSwimlaneLayout = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], options: SwimlaneLayoutOptions = {}): SwimlaneLayoutResult => {
  const mode = options.mode ?? "owner";
  const nodeW = options.nodeWidth ?? 180;
  const nodeH = options.nodeHeight ?? 64;
  const pad = options.padding ?? SWIMLANE_PADDING;
  const topPad = pad + 48;
  const gap = options.gap ?? SWIMLANE_GAP;
  const rowGap = options.rowGap ?? 36;
  const laneW = options.laneWidth ?? (nodeW + (pad * 2));
  const ownerOf = options.ownerOf ?? {  };
  const inDeg = new Map<string, number>();
  for (const e of edges) {
    (inDeg).set(e.to, (((inDeg).get(e.to) ?? 0) + 1));
  }
  const lanesMap = new Map<string, DiffGraphNode[]>();
  for (const n of nodes) {
    {
      const ownerVal = ownerOf[n.id];
      const rawLane = mode === "owner" ? ((ownerVal ?? n.owner) ?? n.group) : (mode === "system" ? ((n.groups !== undefined) && ((n.groups).length > 0) ? n.groups[0] : n.group) : n.group);
      const laneKey = ((typeof rawLane) === "string") && (rawLane.length > 0) ? rawLane : "unassigned";
      const arr = (lanesMap).get(laneKey) ?? [];
      (arr).push(n);
      (lanesMap).set(laneKey, arr);
    }
  }
  const sortedLanes = (Array.from(lanesMap.keys())).sort();
  const positions = new Map<string, LayoutNodeBox>();
  const swimlanes = [] as SwimlaneRegionBox[];
  let maxHeight: number = 220;
  let laneIdx: number = 0;
  for (const laneName of sortedLanes) {
    {
      const members = ((((lanesMap).get(laneName) ?? [])).slice()).sort(((a, b) => {
  const da = (inDeg).get(a.id) ?? 0;
  const db = (inDeg).get(b.id) ?? 0;
  if (da !== db) {
    return da - db;
  }
  return a.id.localeCompare(b.id);
}));
      const laneX = pad + computeSwimlaneOriginX(laneIdx, laneW, gap);
      const headerH = 44;
      const memberIds = [] as string[];
      let rowIdx: number = 0;
      for (const m of members) {
        {
          (memberIds).push(m.id);
          const cx = laneX + (laneW / 2);
          const cy = ((topPad + headerH) + (nodeH / 2)) + (rowIdx * (nodeH + rowGap));
          (positions).set(m.id, { "h": nodeH, "id": m.id, "rank": rowIdx, "w": nodeW, "x": cx, "y": cy });
          rowIdx += 1;
        }
      }
      const laneH = Math.max(120, ((headerH + ((members).length * (nodeH + rowGap))) + pad));
      if (((topPad + laneH) + pad) > maxHeight) {
        maxHeight = (topPad + laneH) + pad;
      }
      (swimlanes).push({ "h": laneH, "id": `swimlane:${mode}:${laneName}`, "label": laneName, "laneIndex": laneIdx, memberIds, mode, "w": laneW, "x": laneX, "y": topPad });
      laneIdx += 1;
    }
  }
  const totalW = (sortedLanes).length === 0 ? (laneW + (pad * 2)) : ((pad + computeSwimlaneOriginX((sortedLanes).length, laneW, gap)) + pad);
  return { "height": maxHeight, mode, positions, swimlanes, "width": totalW };
};
