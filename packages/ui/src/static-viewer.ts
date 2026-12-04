// Generated from specs/ui/static-viewer.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Typed, zero-duplication browser entrypoint for docs/view.html and --static-graph offline artifacts. Directly imports verified graph-layout-kernel, graph-layout-ops, and share-contract-kernel (compiled to dist/static-viewer.js).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { clampDiffProgress, diffEdgeStrokeDashoffset, diffNodeOpacity } from "./graph-layout-kernel.ts";
import { barycenterOrderLayer, bundleIdenticalExternals, computeGroupRegions, type DiffGraphEdge, type DiffGraphNode, fitLayoutToViewport, type GroupRegionBox, type LayoutNodeBox, shortenDottedLabels } from "./graph-layout-ops.ts";
import { isShareableFormatVersion, isValidShareWord, SHARE_LINK_FORMAT } from "./share-contract-kernel.ts";

export interface ViewerPagePayload {
  readonly base?: string | undefined;
  readonly edges?: readonly Record<string, unknown>[] | undefined;
  readonly groups?: readonly Record<string, unknown>[] | undefined;
  readonly head?: string | undefined;
  readonly nodes?: readonly Record<string, unknown>[] | undefined;
  readonly title?: string | undefined;
}

export interface ViewerEnvelope {
  readonly format: number;
  readonly lion: string;
  readonly page: ViewerPagePayload;
}

const SVG_NS: string = "http://www.w3.org/2000/svg";

const HASH_PREFIX_RE: RegExp = /^#/;

export const DEMO_PAGE: ViewerPagePayload = { "base": "origin/main", "edges": [{ "ch": "same", "from": "web", "kind": "call", "label": "call", "to": "orders" }, { "ch": "same", "from": "orders", "kind": "write", "label": "write", "to": "orders-db" }, { "ch": "del", "from": "orders", "kind": "call", "label": "sync call", "to": "legacy-sync" }, { "ch": "add", "from": "orders", "kind": "publish", "label": "publish", "to": "outbox" }, { "ch": "add", "from": "outbox", "kind": "consume", "label": "consume", "to": "billing" }, { "broken": true, "ch": "add", "from": "billing", "kind": "read", "label": "direct read", "to": "orders-db" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "stripe" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "sendgrid" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "datadog" }], "groups": [{ "id": "edge", "parent": "" }, { "id": "core-platform", "parent": "" }, { "id": "orders-domain", "parent": "core-platform" }, { "id": "billing-domain", "parent": "core-platform" }], "head": "feat/async-billing-outbox", "nodes": [{ "ch": "same", "group": "edge", "id": "web", "kind": "ui", "label": "com.acme.edge.WebGateway", "subtitle": "edge" }, { "ch": "mod", "group": "orders-domain", "id": "orders", "kind": "service", "label": "com.acme.orders.OrdersService", "subtitle": "service · modified" }, { "ch": "same", "group": "orders-domain", "id": "orders-db", "kind": "store", "label": "com.acme.orders.OrdersDB", "subtitle": "postgres" }, { "ch": "del", "group": "billing-domain", "id": "legacy-sync", "kind": "service", "label": "com.acme.billing.LegacySyncClient", "subtitle": "removed" }, { "ch": "add", "group": "orders-domain", "id": "outbox", "kind": "queue", "label": "com.acme.orders.OrderEventsQueue", "subtitle": "kafka · added" }, { "ch": "add", "group": "billing-domain", "id": "billing", "kind": "service", "label": "com.acme.billing.BillingWorker", "subtitle": "service · added" }, { "ch": "same", "group": "", "id": "stripe", "kind": "external", "label": "Stripe API" }, { "ch": "same", "group": "", "id": "sendgrid", "kind": "external", "label": "SendGrid API" }, { "ch": "same", "group": "", "id": "datadog", "kind": "external", "label": "Datadog Metrics" }], "title": "Orders Platform — Architecture Diff (PR #418)" };

/** Recursively validates all kind/presence/ch enum words in an untrusted payload against the single-source share-contract-kernel allowlist. */
export const validPayloadWords = (x: unknown): boolean => {
  if (Array.isArray(x)) {
    return x.every(((item) => validPayloadWords(item)));
  }
  if ((typeof (x) === "object" && (x) !== null && !Array.isArray(x)) && !(((x) === null))) {
    for (const entry of Object.entries((x as Record<string, unknown>))) {
      {
        const k = entry[0];
        const v = entry[1];
        if (((k === "kind") || (k === "presence") || (k === "ch")) && (typeof (v) === "string") && !(isValidShareWord(k, v))) {
          return false;
        }
        if (!(validPayloadWords(v))) {
          return false;
        }
      }
    }
  }
  return true;
};

/** Decodes and allowlist-validates a zero-server #deflate-raw base64url fragment using browser-native DecompressionStream. */
export const decodeFragmentBrowser = async (hash: string): Promise<ViewerEnvelope | null> => {
  const clean = hash.replace(HASH_PREFIX_RE, "");
  const rawPart = (clean.split("~"))[0] ?? "";
  if (rawPart === "") {
    return null;
  }
  const b64 = (rawPart.replaceAll("-", "+")).replaceAll("_", "/");
  const rem = b64.length % 4;
  const pad = rem === 0 ? "" : ("=").repeat((4 - rem));
  const bin = atob(`${b64}${pad}`);
  const bytes = new Uint8Array(bin.length);
  let i = 0;
  while (i < bin.length) {
    {
      bytes[i] = bin.charCodeAt(i);
      i += 1;
    }
  }
  const ds = new DecompressionStream("deflate-raw");
  const stream = ((new Blob([bytes])).stream()).pipeThrough(ds);
  const text = await (new Response(stream)).text();
  const env = JSON.parse(text) as ViewerEnvelope;
  if (!(env) || !(isShareableFormatVersion(env.format)) || !((typeof (env.lion) === "string")) || !(validPayloadWords(env.page))) {
    throw new Error("Fragment payload rejected by format/allowlist validator");
  }
  return env;
};

/** Computes layered barycenter-ordered node positions and kernel-cleared nested group regions using shared graph-layout-ops. */
export const layoutViewerGraph = (nodes: readonly DiffGraphNode[], edges: readonly DiffGraphEdge[], groupParents: ReadonlyMap<string, string>): { readonly height: number; readonly pos: ReadonlyMap<string, LayoutNodeBox>; readonly regions: readonly GroupRegionBox[]; readonly width: number } => {
  const rank = new Map<string, number>();
  for (const n of nodes) {
    (rank).set(n.id, 0);
  }
  for (const _pass of nodes) {
    for (const e of edges) {
      {
        const rf = (rank).get(e.from);
        const rt = (rank).get(e.to);
        if (!(((rf) === undefined)) && !(((rt) === undefined)) && ((rf + 1) > rt)) {
          (rank).set(e.to, Math.min(((nodes).length - 1), (rf + 1)));
        }
      }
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
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    {
      const sub = n.subtitle || n.kind || "";
      const w = Math.max(134, Math.min(230, Math.ceil((Math.max((n.label.length * 8.4), (sub.length * 6.8)) + 36))));
      (sizes).set(n.id, { "h": (sub ? 54 : 40), w });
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

const mkEl = (tag: string, cls = "", text: string | undefined = undefined): HTMLElement => {
  const n = document.createElement(tag);
  if (cls !== "") {
    n.className = cls;
  }
  if (!(((text) === undefined))) {
    n.textContent = text;
  }
  return n;
};

const mkSvg = (tag: string, attrs: Readonly<Record<string, string | number | undefined>> = {  }, text: string | undefined = undefined): SVGElement => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const entry of Object.entries(attrs)) {
    if (!(((entry[1]) === undefined))) {
      n.setAttribute(entry[0], String(entry[1]));
    }
  }
  if (!(((text) === undefined))) {
    n.textContent = text;
  }
  return n as SVGElement;
};

/** Mounts the zero-movement interactive architecture diff viewer into root with strict textContent/createElementNS DOM creation (zero innerHTML). */
export const renderViewerPage = (root: HTMLElement, page: ViewerPagePayload, metaLabel: string): void => {
  root.textContent = "";
  const rawNodes = ((page.nodes ?? [])).map(((n) => ({ "ch": String(((n).ch ?? "same")), "group": String(((n).group ?? "")), "id": String(((n).id ?? "")), "kind": String(((n).kind ?? "service")), "label": String(((n).label ?? (n).id)), "metric": "", "subtitle": String(((n).subtitle ?? "")), "tone": "" })));
  const rawEdges = ((page.edges ?? [])).map(((e) => ({ "broken": ((e).broken === true), "ch": String(((e).ch ?? "same")), "from": String(((e).from ?? (e).src)), "label": String(((e).label ?? (e).kind)), "to": String(((e).to ?? (e).tgt)), "tone": "" })));
  const bundled = bundleIdenticalExternals(shortenDottedLabels(rawNodes), rawEdges);
  const nodes = bundled.nodes;
  const edges = bundled.edges;
  const parents = new Map<string, string>();
  for (const g of page.groups ?? []) {
    {
      const gid = String(((g).id ?? ""));
      const gp = String(((g).parent ?? ""));
      if ((gid !== "") && (gp !== "")) {
        (parents).set(gid, gp);
      }
    }
  }
  const laid = layoutViewerGraph(nodes, edges, parents);
  const header = mkEl("header", "lion-fv-header");
  const hLeft = mkEl("div");
  hLeft.appendChild(mkEl("h1", "lion-fv-title", (page.title ?? "Lion Architecture Diff Viewer")));
  hLeft.appendChild(mkEl("p", "lion-fv-sub", metaLabel));
  header.appendChild(hLeft);
  const addN = (nodes.filter(((n) => n.ch === "add"))).length + (edges.filter(((e) => e.ch === "add"))).length;
  const delN = (nodes.filter(((n) => n.ch === "del"))).length + (edges.filter(((e) => e.ch === "del"))).length;
  const modN = (nodes.filter(((n) => n.ch === "mod"))).length;
  const brokenN = (edges.filter(((e) => e.broken === true))).length;
  const pills = mkEl("div", "lion-fv-pills");
  pills.appendChild(mkEl("span", "lion-fv-pill is-add", `+${addN} added`));
  pills.appendChild(mkEl("span", "lion-fv-pill is-del", `-${delN} removed`));
  if (modN > 0) {
    pills.appendChild(mkEl("span", "lion-fv-pill is-mod", `~${modN} modified`));
  }
  if (brokenN > 0) {
    pills.appendChild(mkEl("span", "lion-fv-pill is-err", `${brokenN} rule violation`));
  }
  header.appendChild(pills);
  root.appendChild(header);
  const toolbar = mkEl("div", "lion-fv-toolbar");
  const btnBefore = mkEl("button", "lion-fv-btn", "Before (0%)") as HTMLButtonElement;
  btnBefore.type = "button";
  const btnPlay = mkEl("button", "lion-fv-btn is-primary", "Play Diff") as HTMLButtonElement;
  btnPlay.type = "button";
  const slider = mkEl("input", "lion-fv-range") as HTMLInputElement;
  slider.type = "range";
  slider.min = "0";
  slider.max = "1";
  slider.step = "0.01";
  slider.value = "1";
  slider.setAttribute("aria-label", "Before to After diff progress");
  const btnAfter = mkEl("button", "lion-fv-btn", "After (100%)") as HTMLButtonElement;
  btnAfter.type = "button";
  const pct = mkEl("span", "lion-fv-pct", "100%");
  toolbar.append(btnBefore, btnPlay, slider, btnAfter, pct);
  root.appendChild(toolbar);
  const stage = mkEl("div", "lion-fv-stage");
  const canvas = mkEl("div", "lion-fv-canvas");
  const panel = mkEl("aside", "lion-fv-panel");
  const updatePanel = (node: DiffGraphNode | null): void => {
  panel.textContent = "";
  panel.appendChild(mkEl("h3", "", (node ? "Selected Component" : "Zero-Movement Diff Inspector")));
  if ((node) === null) {
    {
      panel.appendChild(mkEl("p", "", "Scrub Before → After or click Play Diff. Every node keeps identical (x, y) coordinates while added edges draw in via stroke-dashoffset and removed elements fade out."));
      panel.appendChild(mkEl("p", "", "Click any component in the graph to inspect its full qualified name, group, diff status, and edges."));
      return;
    }
  }
  const addKv = (k: string, v: string): void => {
  const row = mkEl("div", "lion-fv-kv");
  row.append(mkEl("strong", "", k), mkEl("span", "", v));
  panel.appendChild(row);
};
  addKv("Label", node.label);
  addKv("Full Name", (node.fullLabel ?? node.label));
  addKv("Kind", (node.kind ?? "service"));
  addKv("Group", (node.group !== "" ? node.group : "(ungrouped)"));
  addKv("Diff Status", (node.ch ?? "same"));
  addKv("Incoming", String((edges.filter(((e) => e.to === node.id))).length));
  addKv("Outgoing", String((edges.filter(((e) => e.from === node.id))).length));
};
  updatePanel(null);
  const svgRoot = mkSvg("svg", { "aria-label": (page.title ?? "Architecture diff graph"), "role": "img", "viewBox": `0 0 ${laid.width} ${laid.height}` });
  const defs = mkSvg("defs");
  for (const pair of [["arr-same", "#71717a"], ["arr-add", "#10b981"], ["arr-del", "#f43f5e"], ["arr-broken", "#f43f5e"]]) {
    {
      const m = mkSvg("marker", { "id": pair[0], "markerHeight": 8, "markerWidth": 8, "orient": "auto-start-reverse", "refX": 6.5, "refY": 4 });
      m.appendChild(mkSvg("path", { "d": "M0,1 L7,4 L0,7 z", "fill": pair[1] }));
      defs.appendChild(m);
    }
  }
  svgRoot.appendChild(defs);
  for (const r of laid.regions) {
    {
      const g = mkSvg("g", { "class": "lion-fv-gregion", "data-group-id": r.id });
      g.appendChild(mkSvg("rect", { "class": (r.depth > 0 ? "lion-fv-gbox lion-fv-gbox-d1" : "lion-fv-gbox"), "height": r.h, "rx": 12, "width": r.w, "x": r.x, "y": r.y }));
      g.appendChild(mkSvg("text", { "class": "lion-fv-glabel", "x": (r.x + 12), "y": (r.y + 17) }, r.id));
      svgRoot.appendChild(g);
    }
  }
  const edgeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly len: number; readonly path: SVGElement }[];
  for (const e of edges) {
    {
      const p1 = (laid.pos).get(e.from);
      const p2 = (laid.pos).get(e.to);
      if (((p1) === undefined) || ((p2) === undefined)) {
        continue;
      }
      const isBack = (p2.rank <= p1.rank) || (Math.abs((p2.rank - p1.rank)) > 1);
      let d: string;
      let lx: number;
      let ly: number;
      let len: number;
      if (isBack) {
        {
          const sx = p1.x;
          const sy = p1.y - (p1.h / 2);
          const ex = p2.x;
          const ey = (p2.y - (p2.h / 2)) - 4;
          const cx = (sx + ex) / 2;
          const cy = Math.min(sy, ey) - 62;
          d = `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`;
          lx = cx;
          ly = ((sy + (2 * cy)) + ey) / 4;
          len = Math.ceil((Math.hypot((ex - sx), (ey - sy)) * 1.35));
        }
      } else {
        {
          const sx = (p1.x + (p1.w / 2)) + 1;
          const sy = p1.y;
          const ex = (p2.x - (p2.w / 2)) - 5;
          const ey = p2.y;
          d = `M ${sx} ${sy} L ${ex} ${ey}`;
          lx = (sx + ex) / 2;
          ly = ((sy + ey) / 2) - 14;
          len = Math.ceil(Math.max(1, Math.hypot((ex - sx), (ey - sy))));
        }
      }
      const ch = e.ch ?? "same";
      const g = mkSvg("g", { "data-diff-ch": ch });
      const marker = e.broken ? "arr-broken" : (ch === "add" ? "arr-add" : (ch === "del" ? "arr-del" : "arr-same"));
      const cls = `lion-fv-edge${e.broken ? " is-broken" : (ch === "add" ? " is-add" : (ch === "del" ? " is-del" : ""))}`;
      const path = mkSvg("path", { "class": cls, d, "marker-end": `url(#${marker})`, "stroke-dasharray": (ch === "add" ? len : undefined), "stroke-dashoffset": 0 });
      g.appendChild(path);
      if (e.label.length > 0) {
        {
          const pw = Math.ceil(((e.label.length * 6.5) + 14));
          g.appendChild(mkSvg("rect", { "class": "lion-fv-epill", "height": 18, "rx": 5, "width": pw, "x": (lx - (pw / 2)), "y": (ly - 9) }));
          g.appendChild(mkSvg("text", { "class": "lion-fv-elabel", "dominant-baseline": "central", "text-anchor": "middle", "x": lx, "y": ly }, e.label));
        }
      }
      if (e.broken === true) {
        {
          g.appendChild(mkSvg("rect", { "class": "lion-fv-vpill", "height": 16, "rx": 8, "width": 48, "x": (lx - 24), "y": (ly + 13) }));
          g.appendChild(mkSvg("text", { "class": "lion-fv-vtext", "dominant-baseline": "central", "text-anchor": "middle", "x": lx, "y": (ly + 21) }, "! rule"));
        }
      }
      svgRoot.appendChild(g);
      (edgeEls).push({ ch, g, len, path });
    }
  }
  const nodeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly id: string; readonly rect: SVGElement }[];
  let selectedId = "";
  for (const n of nodes) {
    {
      const p = (laid.pos).get(n.id);
      if ((p) === undefined) {
        continue;
      }
      const ch = n.ch ?? "same";
      const g = mkSvg("g", { "data-diff-ch": ch, "data-node-id": n.id, "transform": `translate(${p.x}, ${p.y})` });
      if (!(((n.fullLabel) === undefined)) && (n.fullLabel !== n.label)) {
        g.appendChild(mkSvg("title", {  }, n.fullLabel));
      }
      const rCls = `lion-fv-nrect${ch === "add" ? " is-add" : (ch === "del" ? " is-del" : (ch === "mod" ? " is-mod" : ""))}`;
      const rect = mkSvg("rect", { "class": rCls, "height": p.h, "rx": 10, "width": p.w, "x": ((0 - p.w) / 2), "y": ((0 - p.h) / 2) });
      g.appendChild(rect);
      const dotColor = ch === "add" ? "#10b981" : (ch === "del" ? "#f43f5e" : (ch === "mod" ? "#f59e0b" : "#94a3b8"));
      g.appendChild(mkSvg("circle", { "cx": (((0 - p.w) / 2) + 12), "cy": (((0 - p.h) / 2) + 12), "fill": dotColor, "r": 3.5 }));
      const sub = n.subtitle || n.kind || "";
      g.appendChild(mkSvg("text", { "class": "lion-fv-nlabel", "text-anchor": "middle", "y": (sub ? -4 : 4) }, n.label));
      if (sub !== "") {
        g.appendChild(mkSvg("text", { "class": "lion-fv-nsub", "text-anchor": "middle", "y": 14 }, sub));
      }
      g.addEventListener("click", (() => {
  selectedId = selectedId === n.id ? "" : n.id;
  for (const item of nodeEls) {
    item.rect.classList.toggle("is-selected", (item.id === selectedId));
  }
  updatePanel((selectedId !== "" ? n : null));
}));
      svgRoot.appendChild(g);
      (nodeEls).push({ ch, g, "id": n.id, rect });
    }
  }
  canvas.appendChild(svgRoot);
  stage.append(canvas, panel);
  root.appendChild(stage);
  let animTimer = null as ReturnType<typeof setInterval> | null;
  const stopAnim = (): void => {
  if (!(((animTimer) === null))) {
    {
      clearInterval(animTimer);
      animTimer = null;
      btnPlay.textContent = "Play Diff";
    }
  }
};
  const applyProgress = (val: number): void => {
  const t = clampDiffProgress(val);
  slider.value = String(t);
  pct.textContent = `${Math.round((t * 100))}%`;
  for (const item of nodeEls) {
    if ((item.ch === "add") || (item.ch === "del")) {
      item.g.style.setProperty("opacity", String(diffNodeOpacity(item.ch, t)));
    }
  }
  for (const item of edgeEls) {
    if (item.ch === "add") {
      {
        item.g.style.setProperty("opacity", (t > 0 ? "1" : "0"));
        item.path.setAttribute("stroke-dashoffset", String(diffEdgeStrokeDashoffset("add", item.len, t)));
      }
    } else if (item.ch === "del") {
      item.g.style.setProperty("opacity", String((1 - t)));
    }
  }
};
  slider.addEventListener("input", (() => applyProgress(Number(slider.value))));
  btnBefore.addEventListener("click", (() => {
  stopAnim();
  applyProgress(0);
}));
  btnAfter.addEventListener("click", (() => {
  stopAnim();
  applyProgress(1);
}));
  btnPlay.addEventListener("click", (() => {
  if (!(((animTimer) === null))) {
    {
      stopAnim();
      return;
    }
  }
  let cur = 0;
  applyProgress(0);
  btnPlay.textContent = "Pause";
  animTimer = setInterval((() => {
  cur = Math.min(1, (cur + 0.04));
  applyProgress(cur);
  if (cur >= 1) {
    stopAnim();
  }
}), 36);
}));
  applyProgress(1);
};

/** Boots the zero-server Lion architecture viewer from embedded JSON payload, #deflate-raw URL hash, or built-in interactive demo. */
export const bootStaticViewer = async (): Promise<void> => {
  const root = document.getElementById("lion-viewer-root");
  if ((root) === null) {
    return;
  }
  try {
    {
      const embedded = document.getElementById("lion-static-payload");
      const embText = !(((embedded) === null)) && !(((embedded.textContent) === null)) ? embedded.textContent.trim() : "";
      if (embText.length > 0) {
        {
          const env = JSON.parse(embText) as ViewerEnvelope;
          if (!(env) || (env.format !== SHARE_LINK_FORMAT) || !(validPayloadWords(env.page))) {
            throw new Error("Embedded payload rejected by allowlist validator");
          }
          renderViewerPage(root, env.page, `Offline single-file Lion viewer · zero external requests · Lion v${env.lion ?? "0.25.0"}`);
          return;
        }
      }
      const hash = window.location.hash;
      if (hash.length > 1) {
        {
          const env = await decodeFragmentBrowser(hash);
          if (!(((env) === null))) {
            {
              renderViewerPage(root, env.page, `Zero-server #deflate-raw fragment · decoded locally via DecompressionStream · Lion v${env.lion}`);
              return;
            }
          }
        }
      }
      renderViewerPage(root, DEMO_PAGE, "Interactive demo (no #fragment in URL) · 100% offline · zero-movement diff scrubber");
    }
  } catch (err) {
    {
      root.textContent = "";
      root.appendChild(mkEl("div", "lion-fv-err", `Could not open Lion viewer payload: ${err instanceof Error ? err.message : String(err)}`));
    }
  }
};

const autoBootStaticViewer = (): boolean => {
  if ((globalThis?.window) === undefined) {
    return false;
  }
  window.addEventListener("hashchange", (() => bootStaticViewer()));
  bootStaticViewer();
  return true;
};

const STATIC_VIEWER_BOOTED = autoBootStaticViewer();
