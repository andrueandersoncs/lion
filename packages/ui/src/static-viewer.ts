// Generated from specs/ui/static-viewer.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Typed, zero-duplication browser entrypoint for docs/view.html and --static-graph offline artifacts. Directly imports verified graph-layout-kernel, graph-layout-ops, and share-contract-kernel (compiled to dist/static-viewer.js).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { clampDiffProgress, diffEdgeStrokeDashoffset, diffNodeOpacity } from "./graph-layout-kernel.ts";
import { layoutViewerGraph } from "./geometry-scene.ts";
import { type ArchZoomLevel, normalizeArchZoomLevel } from "./arch-zoom-kernel.ts";
import { bundleIdenticalExternals, computeOwnerSwimlaneLayout, type DiffGraphEdge, type DiffGraphNode, type LayoutNodeBox, projectArchGraphForZoom, shortenDottedLabels } from "./graph-layout-ops.ts";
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

export const DEMO_PAGE: ViewerPagePayload = { "base": "origin/main", "edges": [{ "ch": "same", "from": "web", "kind": "call", "label": "call", "to": "orders" }, { "ch": "same", "from": "orders", "kind": "write", "label": "write", "to": "orders-db" }, { "ch": "del", "from": "orders", "kind": "call", "label": "sync call", "to": "legacy-sync" }, { "ch": "add", "from": "orders", "kind": "publish", "label": "publish", "to": "outbox" }, { "ch": "add", "from": "outbox", "kind": "consume", "label": "consume", "to": "billing" }, { "broken": true, "ch": "add", "from": "billing", "kind": "read", "label": "direct read", "to": "orders-db" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "stripe" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "sendgrid" }, { "ch": "same", "from": "orders", "kind": "call", "label": "call", "to": "datadog" }], "groups": [{ "id": "edge", "parent": "" }, { "id": "core-platform", "parent": "" }, { "id": "orders-domain", "parent": "core-platform" }, { "id": "billing-domain", "parent": "core-platform" }], "head": "feat/async-billing-outbox", "nodes": [{ "ch": "same", "group": "edge", "id": "web", "kind": "ui", "label": "com.acme.edge.WebGateway", "owner": "team-edge", "subtitle": "edge" }, { "ch": "mod", "group": "orders-domain", "id": "orders", "kind": "service", "label": "com.acme.orders.OrdersService", "owner": "team-orders", "subtitle": "service · modified" }, { "ch": "same", "group": "orders-domain", "id": "orders-db", "kind": "store", "label": "com.acme.orders.OrdersDB", "owner": "team-orders", "subtitle": "postgres" }, { "ch": "del", "group": "billing-domain", "id": "legacy-sync", "kind": "service", "label": "com.acme.billing.LegacySyncClient", "owner": "team-billing", "subtitle": "removed" }, { "ch": "add", "group": "orders-domain", "id": "outbox", "kind": "queue", "label": "com.acme.orders.OrderEventsQueue", "owner": "team-orders", "subtitle": "kafka · added" }, { "ch": "add", "group": "billing-domain", "id": "billing", "kind": "service", "label": "com.acme.billing.BillingWorker", "owner": "team-billing", "subtitle": "service · added" }, { "ch": "same", "group": "", "id": "stripe", "kind": "external", "label": "Stripe API", "owner": "external-vendors" }, { "ch": "same", "group": "", "id": "sendgrid", "kind": "external", "label": "SendGrid API", "owner": "external-vendors" }, { "ch": "same", "group": "", "id": "datadog", "kind": "external", "label": "Datadog Metrics", "owner": "external-vendors" }], "title": "Orders Platform — Architecture Diff (PR #418)" };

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
  const rawNodes = ((page.nodes ?? [])).map(((n) => ({ "ch": String(((n).ch ?? "same")), "group": String(((n).group ?? "")), "id": String(((n).id ?? "")), "kind": String(((n).kind ?? "service")), "label": String((((n).label ?? (n).id) ?? "")), "metric": "", "owner": ((typeof (n).owner) === "string" ? ((n).owner as string) : undefined), "subtitle": String(((n).subtitle ?? "")), "tone": "" })));
  const rawEdges = ((page.edges ?? [])).map(((e) => ({ "broken": ((e).broken === true), "ch": String(((e).ch ?? "same")), "from": String((((e).from ?? (e).src) ?? "")), "label": String((((e).label ?? (e).kind) ?? "")), "to": String((((e).to ?? (e).tgt) ?? "")), "tone": "" })));
  const bundled = bundleIdenticalExternals(shortenDottedLabels(rawNodes), rawEdges);
  const baseNodes = bundled.nodes;
  const baseEdges = bundled.edges;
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
  const header = mkEl("header", "lion-fv-header");
  const hLeft = mkEl("div");
  hLeft.appendChild(mkEl("h1", "lion-fv-title", (page.title ?? "Lion Architecture Diff Viewer")));
  hLeft.appendChild(mkEl("p", "lion-fv-sub", metaLabel));
  header.appendChild(hLeft);
  const addN = (baseNodes.filter(((n) => n.ch === "add"))).length + (baseEdges.filter(((e) => e.ch === "add"))).length;
  const delN = (baseNodes.filter(((n) => n.ch === "del"))).length + (baseEdges.filter(((e) => e.ch === "del"))).length;
  const modN = (baseNodes.filter(((n) => n.ch === "mod"))).length;
  const brokenN = (baseEdges.filter(((e) => e.broken === true))).length;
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
  const zoomGroup = mkEl("div", "lion-fv-toolbar-group");
  zoomGroup.appendChild(mkEl("span", "lion-fv-label", "Zoom"));
  const zoomBtns = new Map<ArchZoomLevel, HTMLButtonElement>();
  for (const zPair of [["overview", "Overview"], ["services", "Services"], ["full", "Full"]]) {
    {
      const zKey = zPair[0] as ArchZoomLevel;
      const zLbl = zPair[1];
      const zb = mkEl("button", (zKey === "full" ? "lion-fv-btn is-active" : "lion-fv-btn"), zLbl) as HTMLButtonElement;
      zb.type = "button";
      zb.setAttribute("data-zoom-level", zKey);
      zb.setAttribute("aria-pressed", (zKey === "full" ? "true" : "false"));
      (zoomBtns).set(zKey, zb);
      zoomGroup.appendChild(zb);
    }
  }
  const laneGroup = mkEl("div", "lion-fv-toolbar-group");
  laneGroup.appendChild(mkEl("span", "lion-fv-label", "Swimlanes"));
  const laneSelect = mkEl("select", "lion-fv-select") as HTMLSelectElement;
  laneSelect.setAttribute("aria-label", "Swimlane grouping");
  laneSelect.setAttribute("data-swimlane-mode", "off");
  for (const lPair of [["off", "Off (Clustered)"], ["owner", "Owner"], ["domain", "Domain"], ["system", "System"]]) {
    {
      const opt = mkEl("option", "", lPair[1]) as HTMLOptionElement;
      opt.value = lPair[0] ?? "off";
      laneSelect.appendChild(opt);
    }
  }
  laneGroup.appendChild(laneSelect);
  toolbar.append(btnBefore, btnPlay, slider, btnAfter, pct, zoomGroup, laneGroup);
  root.appendChild(toolbar);
  const stage = mkEl("div", "lion-fv-stage");
  const canvas = mkEl("div", "lion-fv-canvas");
  const panel = mkEl("aside", "lion-fv-panel");
  let currentZoom = "full" as ArchZoomLevel;
  let currentLane = "off" as "off" | "owner" | "domain" | "system";
  let activeNodes = baseNodes as readonly DiffGraphNode[];
  let activeEdges = baseEdges as readonly DiffGraphEdge[];
  let edgeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly len: number; readonly path: SVGElement }[];
  let nodeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly id: string; readonly rect: SVGElement }[];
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
  const updatePanel = (node: DiffGraphNode | null): void => {
  panel.textContent = "";
  panel.appendChild(mkEl("h3", "", (node ? "Selected Component" : "Zero-Movement Diff Inspector")));
  if ((node) === null) {
    {
      panel.appendChild(mkEl("p", "", "Scrub Before → After, switch Zoom (Overview / Services / Full), or toggle Owner/Domain/System Swimlanes."));
      panel.appendChild(mkEl("p", "", `Active view: zoom=${currentZoom} · swimlanes=${currentLane} (${(activeNodes).length} nodes, ${(activeEdges).length} edges)`));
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
  if ((node.owner !== undefined) && (node.owner.length > 0)) {
    addKv("Owner", node.owner);
  }
  addKv("Diff Status", (node.ch ?? "same"));
  addKv("Incoming", String((activeEdges.filter(((e) => e.to === node.id))).length));
  addKv("Outgoing", String((activeEdges.filter(((e) => e.from === node.id))).length));
};
  const rebuildGraph = (): void => {
  const proj = projectArchGraphForZoom(baseNodes, baseEdges, currentZoom, {  });
  activeNodes = proj.nodes;
  activeEdges = proj.edges;
  const nodes = activeNodes;
  const edges = activeEdges;
  let laidWidth: number = 0;
  let laidHeight: number = 0;
  let laidPos = new Map<string, LayoutNodeBox>() as ReadonlyMap<string, LayoutNodeBox>;
  let laidRegions = [] as { readonly depth: number; readonly h: number; readonly id: string; readonly isLane?: boolean | undefined; readonly label: string; readonly w: number; readonly x: number; readonly y: number }[];
  if (currentLane === "off") {
    {
      const laid = layoutViewerGraph(nodes, edges, parents);
      laidWidth = laid.width;
      laidHeight = laid.height;
      laidPos = laid.pos;
      laidRegions = laid.regions.map(((r) => ({ "depth": r.depth, "h": r.h, "id": r.id, "isLane": false, "label": r.id, "w": r.w, "x": r.x, "y": r.y })));
    }
  } else {
    {
      const sl = computeOwnerSwimlaneLayout(nodes, edges, { "mode": currentLane });
      laidWidth = sl.width;
      laidHeight = sl.height;
      laidPos = sl.positions;
      laidRegions = sl.swimlanes.map(((r) => ({ "depth": 0, "h": r.h, "id": r.id, "isLane": true, "label": r.label, "w": r.w, "x": r.x, "y": r.y })));
    }
  }
  canvas.textContent = "";
  canvas.setAttribute("data-zoom-level", currentZoom);
  canvas.setAttribute("data-swimlane-mode", currentLane);
  laneSelect.setAttribute("data-swimlane-mode", currentLane);
  for (const zEntry of Array.from(zoomBtns.entries())) {
    {
      const zk = zEntry[0];
      const zb = zEntry[1];
      const isAct = zk === currentZoom;
      zb.classList.toggle("is-active", isAct);
      zb.setAttribute("aria-pressed", (isAct ? "true" : "false"));
    }
  }
  const svgRoot = mkSvg("svg", { "aria-label": (page.title ?? "Architecture diff graph"), "role": "img", "viewBox": `0 0 ${laidWidth} ${laidHeight}` });
  const defs = mkSvg("defs");
  for (const pair of [["arr-same", "#71717a"], ["arr-add", "#10b981"], ["arr-del", "#f43f5e"], ["arr-broken", "#f43f5e"]]) {
    {
      const m = mkSvg("marker", { "id": pair[0], "markerHeight": 8, "markerWidth": 8, "orient": "auto-start-reverse", "refX": 6.5, "refY": 4 });
      m.appendChild(mkSvg("path", { "d": "M0,1 L7,4 L0,7 z", "fill": pair[1] }));
      defs.appendChild(m);
    }
  }
  svgRoot.appendChild(defs);
  for (const r of laidRegions) {
    {
      const g = mkSvg("g", { "class": "lion-fv-gregion", "data-group-id": r.id });
      const rCls = r.isLane ? "lion-fv-swimlane" : (r.depth > 0 ? "lion-fv-gbox lion-fv-gbox-d1" : "lion-fv-gbox");
      g.appendChild(mkSvg("rect", { "class": rCls, "height": r.h, "rx": 12, "width": r.w, "x": r.x, "y": r.y }));
      g.appendChild(mkSvg("text", { "class": "lion-fv-glabel", "x": (r.x + 12), "y": (r.y + 17) }, r.label));
      svgRoot.appendChild(g);
    }
  }
  const nextEdgeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly len: number; readonly path: SVGElement }[];
  for (const e of edges) {
    {
      const p1 = (laidPos).get(e.from);
      const p2 = (laidPos).get(e.to);
      if (((p1) === undefined) || ((p2) === undefined)) {
        continue;
      }
      const isForward = p2.x > (p1.x + ((p1.w + p2.w) / 2));
      const isBackward = p1.x > (p2.x + ((p1.w + p2.w) / 2));
      let d: string;
      let lx: number;
      let ly: number;
      let len: number;
      if (isForward) {
        {
          const sx = (p1.x + (p1.w / 2)) + 1;
          const sy = p1.y;
          const ex = (p2.x - (p2.w / 2)) - 5;
          const ey = p2.y;
          const mx = (sx + ex) / 2;
          d = `M ${sx} ${sy} C ${mx} ${sy} ${mx} ${ey} ${ex} ${ey}`;
          lx = mx;
          ly = ((sy + ey) / 2) - 14;
          len = Math.ceil((Math.max(1, Math.hypot((ex - sx), (ey - sy))) * 1.15));
        }
      } else if (isBackward) {
        {
          const sx = p1.x;
          const sy = p1.y - (p1.h / 2);
          const ex = p2.x;
          const ey = (p2.y - (p2.h / 2)) - 4;
          const cx = (sx + ex) / 2;
          const cy = Math.min(sy, ey) - (currentLane === "off" ? 56 : 96);
          d = `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`;
          lx = cx;
          ly = ((sy + (2 * cy)) + ey) / 4;
          len = Math.ceil((Math.hypot((ex - sx), (ey - sy)) * 1.35));
        }
      } else {
        {
          const goesDown = p2.y > p1.y;
          const sx = p1.x;
          const sy = goesDown ? (p1.y + (p1.h / 2)) : (p1.y - (p1.h / 2));
          const ex = p2.x;
          const ey = goesDown ? ((p2.y - (p2.h / 2)) - 5) : ((p2.y + (p2.h / 2)) + 5);
          d = `M ${sx} ${sy} L ${ex} ${ey}`;
          lx = ((sx + ex) / 2) + 24;
          ly = (sy + ey) / 2;
          len = Math.ceil(Math.max(1, Math.hypot((ex - sx), (ey - sy))));
        }
      }
      const ch = e.ch ?? "same";
      const g = mkSvg("g", { "data-diff-ch": ch });
      const marker = e.broken ? "arr-broken" : (ch === "add" ? "arr-add" : (ch === "del" ? "arr-del" : "arr-same"));
      const cls = `lion-fv-edge${e.broken ? " is-broken" : (ch === "add" ? " is-add" : (ch === "del" ? " is-del" : ""))}`;
      const path = mkSvg("path", { "class": cls, d, "marker-end": `url(#${marker})`, "stroke-dasharray": (ch === "add" ? len : undefined), "stroke-dashoffset": 0 });
      g.appendChild(path);
      const showLabel = (e.label.length > 0) && (((edges).length <= 10) || (ch !== "same") || (e.broken === true) || (e.label !== "import"));
      if (showLabel) {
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
      (nextEdgeEls).push({ ch, g, len, path });
    }
  }
  const nextNodeEls = [] as { readonly ch: string; readonly g: SVGElement; readonly id: string; readonly rect: SVGElement }[];
  let selectedId = "";
  for (const n of nodes) {
    {
      const p = (laidPos).get(n.id);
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
  for (const item of nextNodeEls) {
    item.rect.classList.toggle("is-selected", (item.id === selectedId));
  }
  updatePanel((selectedId !== "" ? n : null));
}));
      svgRoot.appendChild(g);
      (nextNodeEls).push({ ch, g, "id": n.id, rect });
    }
  }
  edgeEls = nextEdgeEls;
  nodeEls = nextNodeEls;
  canvas.appendChild(svgRoot);
  updatePanel(null);
  applyProgress(Number(slider.value));
};
  for (const zEntry of Array.from(zoomBtns.entries())) {
    {
      const zk = zEntry[0];
      const zb = zEntry[1];
      zb.addEventListener("click", (() => {
  currentZoom = normalizeArchZoomLevel(zk);
  rebuildGraph();
}));
    }
  }
  laneSelect.addEventListener("change", (() => {
  const v = laneSelect.value;
  currentLane = v === "owner" ? "owner" : (v === "domain" ? "domain" : (v === "system" ? "system" : "off"));
  rebuildGraph();
}));
  stage.append(canvas, panel);
  root.appendChild(stage);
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
  rebuildGraph();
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
