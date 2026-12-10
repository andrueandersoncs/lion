/**
 * Typed, VDOM-backed browser entrypoint for docs/view.html and --static-graph offline artifacts. Uses shared layoutGraph, share-codec, graph-layout-kernel, graph-layout-ops, and verified Lion VDOM with zero core evaluator or Effect runtime dependencies.
 */

import {
  type ArchZoomLevel,
  normalizeArchZoomLevel,
} from "./arch-zoom-kernel.ts";
import { layoutGraph } from "./geometry-scene.ts";
import {
  clampDiffProgress,
  diffEdgeStrokeDashoffset,
  diffNodeOpacity,
} from "./graph-layout-kernel.ts";
import {
  bundleIdenticalExternals,
  computeOwnerSwimlaneLayout,
  type DiffGraphEdge,
  type DiffGraphNode,
  type LayoutNodeBox,
  projectArchGraphForZoom,
  shortenDottedLabels,
} from "./graph-layout-ops.ts";
import {
  decodeShareFragmentAsync,
  SHARE_LINK_FORMAT,
  validSharePayloadWords,
} from "./share-codec.ts";
import { type DomVChild, type DomVNode, h, patchDom, svgEl } from "./vdom.ts";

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

export const DEMO_PAGE: ViewerPagePayload = {
  base: "origin/main",
  edges: [
    { ch: "same", from: "web", kind: "call", label: "call", to: "orders" },
    {
      ch: "same",
      from: "orders",
      kind: "write",
      label: "write",
      to: "orders-db",
    },
    {
      ch: "del",
      from: "orders",
      kind: "call",
      label: "sync call",
      to: "legacy-sync",
    },
    {
      ch: "add",
      from: "orders",
      kind: "publish",
      label: "publish",
      to: "outbox",
    },
    {
      ch: "add",
      from: "outbox",
      kind: "consume",
      label: "consume",
      to: "billing",
    },
    {
      broken: true,
      ch: "add",
      from: "billing",
      kind: "read",
      label: "direct read",
      to: "orders-db",
    },
    { ch: "same", from: "orders", kind: "call", label: "call", to: "stripe" },
    { ch: "same", from: "orders", kind: "call", label: "call", to: "sendgrid" },
    { ch: "same", from: "orders", kind: "call", label: "call", to: "datadog" },
  ],
  groups: [
    { id: "edge", parent: "" },
    { id: "core-platform", parent: "" },
    { id: "orders-domain", parent: "core-platform" },
    { id: "billing-domain", parent: "core-platform" },
  ],
  head: "feat/async-billing-outbox",
  nodes: [
    {
      ch: "same",
      group: "edge",
      id: "web",
      kind: "ui",
      label: "com.acme.edge.WebGateway",
      owner: "team-edge",
      subtitle: "edge",
    },
    {
      ch: "mod",
      group: "orders-domain",
      id: "orders",
      kind: "service",
      label: "com.acme.orders.OrdersService",
      owner: "team-orders",
      subtitle: "service · modified",
    },
    {
      ch: "same",
      group: "orders-domain",
      id: "orders-db",
      kind: "store",
      label: "com.acme.orders.OrdersDB",
      owner: "team-orders",
      subtitle: "postgres",
    },
    {
      ch: "del",
      group: "billing-domain",
      id: "legacy-sync",
      kind: "service",
      label: "com.acme.billing.LegacySyncClient",
      owner: "team-billing",
      subtitle: "removed",
    },
    {
      ch: "add",
      group: "orders-domain",
      id: "outbox",
      kind: "queue",
      label: "com.acme.orders.OrderEventsQueue",
      owner: "team-orders",
      subtitle: "kafka · added",
    },
    {
      ch: "add",
      group: "billing-domain",
      id: "billing",
      kind: "service",
      label: "com.acme.billing.BillingWorker",
      owner: "team-billing",
      subtitle: "service · added",
    },
    {
      ch: "same",
      group: "",
      id: "stripe",
      kind: "external",
      label: "Stripe API",
      owner: "external-vendors",
    },
    {
      ch: "same",
      group: "",
      id: "sendgrid",
      kind: "external",
      label: "SendGrid API",
      owner: "external-vendors",
    },
    {
      ch: "same",
      group: "",
      id: "datadog",
      kind: "external",
      label: "Datadog Metrics",
      owner: "external-vendors",
    },
  ],
  title: "Orders Platform — Architecture Diff (PR #418)",
};

/** Recursively validates all kind/presence/ch enum words in an untrusted payload via shared share-codec. */
export const validPayloadWords = (x: unknown): boolean =>
  validSharePayloadWords(x);

/** Decodes and allowlist-validates a zero-server #deflate-raw base64url fragment via shared share-codec. */
export const decodeFragmentBrowser = async (
  hash: string
): Promise<ViewerEnvelope | null> =>
  (await decodeShareFragmentAsync(hash)) as ViewerEnvelope | null;

const buildInspectorPanelVNode = (
  node: DiffGraphNode | null,
  nodes: readonly DiffGraphNode[],
  edges: readonly DiffGraphEdge[],
  currentZoom: ArchZoomLevel,
  currentLane: string
): DomVNode => {
  if (node === null) {
    return h(
      "aside",
      { className: "lion-fv-panel", key: "panel" },
      h("h3", {}, "Zero-Movement Diff Inspector"),
      h(
        "p",
        {},
        "Scrub Before → After, switch Zoom (Overview / Services / Full), or toggle Owner/Domain/System Swimlanes."
      ),
      h(
        "p",
        {},
        `Active view: zoom=${currentZoom} · swimlanes=${currentLane} (${nodes.length} nodes, ${edges.length} edges)`
      )
    );
  }
  const kvRow = (k: string, v: string) =>
    h(
      "div",
      { className: "lion-fv-kv", key: k },
      h("strong", {}, k),
      h("span", {}, v)
    );
  return h(
    "aside",
    { className: "lion-fv-panel", key: "panel" },
    h("h3", {}, "Selected Component"),
    kvRow("Label", node.label),
    kvRow("Full Name", node.fullLabel ?? node.label),
    kvRow("Kind", node.kind ?? "service"),
    kvRow("Group", node.group === "" ? "(ungrouped)" : node.group),
    node.owner !== undefined && node.owner.length > 0
      ? kvRow("Owner", node.owner)
      : null,
    kvRow("Diff Status", node.ch ?? "same"),
    kvRow("Incoming", String(edges.filter((e) => e.to === node.id).length)),
    kvRow("Outgoing", String(edges.filter((e) => e.from === node.id).length))
  );
};

/** Mounts the zero-movement interactive architecture diff viewer into root via verified Lion VDOM (patchDom, zero innerHTML, zero core or Effect runtime dependencies). */
export const renderViewerPage = (
  root: HTMLElement,
  page: ViewerPagePayload,
  metaLabel: string
): void => {
  const rawNodes = (page.nodes ?? []).map((n) => ({
    ch: String(n.ch ?? "same"),
    group: String(n.group ?? ""),
    id: String(n.id ?? ""),
    kind: String(n.kind ?? "service"),
    label: String(n.label ?? n.id),
    metric: "",
    owner: typeof n.owner === "string" ? (n.owner as string) : undefined,
    subtitle: String(n.subtitle ?? ""),
    tone: "",
  }));
  const rawEdges = (page.edges ?? []).map((e) => ({
    broken: e.broken === true,
    ch: String(e.ch ?? "same"),
    from: String(e.from ?? e.src),
    label: String(e.label ?? e.kind),
    to: String(e.to ?? e.tgt),
    tone: "",
  }));
  const bundled = bundleIdenticalExternals(
    shortenDottedLabels(rawNodes),
    rawEdges
  );
  const baseNodes = bundled.nodes;
  const baseEdges = bundled.edges;
  const parents = new Map<string, string>();
  for (const g of page.groups ?? []) {
    const gid = String(g.id ?? "");
    const gp = String(g.parent ?? "");
    if (gid !== "" && gp !== "") {
      parents.set(gid, gp);
    }
  }
  const addN =
    baseNodes.filter((n) => n.ch === "add").length +
    baseEdges.filter((e) => e.ch === "add").length;
  const delN =
    baseNodes.filter((n) => n.ch === "del").length +
    baseEdges.filter((e) => e.ch === "del").length;
  const modN = baseNodes.filter((n) => n.ch === "mod").length;
  const brokenN = baseEdges.filter((e) => e.broken === true).length;
  let selectedId = "";
  let progress = 1;
  let animTimer = null as ReturnType<typeof setInterval> | null;
  const stopAnim = () => {
    if (animTimer !== null) {
      clearInterval(animTimer);
      animTimer = null;
    }
  };
  let currentZoom = "full" as ArchZoomLevel;
  let currentLane = "off" as "off" | "owner" | "domain" | "system";
  let activeNodes = baseNodes as readonly DiffGraphNode[];
  let activeEdges = baseEdges as readonly DiffGraphEdge[];
  let laidWidth = 0;
  let laidHeight = 0;
  let laidPos = new Map<string, LayoutNodeBox>() as ReadonlyMap<
    string,
    LayoutNodeBox
  >;
  let laidRegions = [] as {
    readonly depth: number;
    readonly h: number;
    readonly id: string;
    readonly isLane?: boolean | undefined;
    readonly label: string;
    readonly w: number;
    readonly x: number;
    readonly y: number;
  }[];
  const recomputeLayout = (): void => {
    const proj = projectArchGraphForZoom(baseNodes, baseEdges, currentZoom, {});
    activeNodes = proj.nodes;
    activeEdges = proj.edges;
    if (currentLane === "off") {
      const laid = layoutGraph(activeNodes, activeEdges, {
        groupParents: parents,
        layout: "viewer",
      });
      laidWidth = laid.width;
      laidHeight = laid.height;
      laidPos = laid.positions;
      laidRegions = laid.groupRegions.map((r) => ({
        depth: r.depth,
        h: r.h,
        id: r.id,
        isLane: false,
        label: r.id,
        w: r.w,
        x: r.x,
        y: r.y,
      }));
    } else {
      const sl = computeOwnerSwimlaneLayout(activeNodes, activeEdges, {
        mode: currentLane,
      });
      laidWidth = sl.width;
      laidHeight = sl.height;
      laidPos = sl.positions;
      laidRegions = sl.swimlanes.map((r) => ({
        depth: 0,
        h: r.h,
        id: r.id,
        isLane: true,
        label: r.label,
        w: r.w,
        x: r.x,
        y: r.y,
      }));
    }
  };
  const rerender = () => {
    const t = clampDiffProgress(progress);
    const selectedNode = activeNodes.find((n) => n.id === selectedId) ?? null;
    const markerDefs = svgEl(
      "defs",
      {},
      [
        ["arr-same", "#71717a"],
        ["arr-add", "#10b981"],
        ["arr-del", "#f43f5e"],
        ["arr-broken", "#f43f5e"],
      ].map((pair) =>
        svgEl(
          "marker",
          {
            id: pair[0],
            markerHeight: 8,
            markerWidth: 8,
            orient: "auto-start-reverse",
            refX: 6.5,
            refY: 4,
          },
          svgEl("path", { d: "M0,1 L7,4 L0,7 z", fill: pair[1] })
        )
      )
    );
    const regionVNodes = laidRegions.map((r) =>
      svgEl(
        "g",
        { class: "lion-fv-gregion", "data-group-id": r.id },
        svgEl("rect", {
          class: r.isLane
            ? "lion-fv-swimlane"
            : r.depth > 0
              ? "lion-fv-gbox lion-fv-gbox-d1"
              : "lion-fv-gbox",
          height: r.h,
          rx: 12,
          width: r.w,
          x: r.x,
          y: r.y,
        }),
        svgEl(
          "text",
          { class: "lion-fv-glabel", x: r.x + 12, y: r.y + 17 },
          r.label
        )
      )
    );
    const edgeVNodes = [] as DomVChild[];
    for (const e of activeEdges) {
      const p1 = laidPos.get(e.from);
      const p2 = laidPos.get(e.to);
      if (p1 === undefined || p2 === undefined) {
        continue;
      }
      const isForward = p2.x > p1.x + (p1.w + p2.w) / 2;
      const isBackward = p1.x > p2.x + (p1.w + p2.w) / 2;
      let d = "";
      let lx = 0;
      let ly = 0;
      let len = 1;
      if (isForward) {
        const sx = p1.x + p1.w / 2 + 1;
        const sy = p1.y;
        const ex = p2.x - p2.w / 2 - 5;
        const ey = p2.y;
        const mx = (sx + ex) / 2;
        d = `M ${sx} ${sy} C ${mx} ${sy} ${mx} ${ey} ${ex} ${ey}`;
        lx = mx;
        ly = (sy + ey) / 2 - 14;
        len = Math.ceil(Math.max(1, Math.hypot(ex - sx, ey - sy)) * 1.15);
      } else if (isBackward) {
        const sx = p1.x;
        const sy = p1.y - p1.h / 2;
        const ex = p2.x;
        const ey = p2.y - p2.h / 2 - 4;
        const cx = (sx + ex) / 2;
        const cy = Math.min(sy, ey) - (currentLane === "off" ? 56 : 96);
        d = `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`;
        lx = cx;
        ly = (sy + 2 * cy + ey) / 4;
        len = Math.ceil(Math.hypot(ex - sx, ey - sy) * 1.35);
      } else {
        const goesDown = p2.y > p1.y;
        const sx = p1.x;
        const sy = goesDown ? p1.y + p1.h / 2 : p1.y - p1.h / 2;
        const ex = p2.x;
        const ey = goesDown ? p2.y - p2.h / 2 - 5 : p2.y + p2.h / 2 + 5;
        d = `M ${sx} ${sy} L ${ex} ${ey}`;
        lx = (sx + ex) / 2 + 24;
        ly = (sy + ey) / 2;
        len = Math.ceil(Math.max(1, Math.hypot(ex - sx, ey - sy)));
      }
      const ch = e.ch ?? "same";
      const marker = e.broken
        ? "arr-broken"
        : ch === "add"
          ? "arr-add"
          : ch === "del"
            ? "arr-del"
            : "arr-same";
      const cls = `lion-fv-edge${e.broken ? " is-broken" : ch === "add" ? " is-add" : ch === "del" ? " is-del" : ""}`;
      const edgeOpacity =
        ch === "add"
          ? t > 0
            ? "1"
            : "0"
          : ch === "del"
            ? String(1 - t)
            : undefined;
      const dashOffset =
        ch === "add" ? diffEdgeStrokeDashoffset("add", len, t) : 0;
      const showLabel =
        e.label.length > 0 &&
        (activeEdges.length <= 10 ||
          ch !== "same" ||
          e.broken === true ||
          e.label !== "import");
      const pw = Math.ceil(e.label.length * 6.5 + 14);
      edgeVNodes.push(
        h(
          "g",
          {
            attrs: { "data-diff-ch": ch },
            ns: "svg",
            style:
              edgeOpacity === undefined ? undefined : { opacity: edgeOpacity },
          },
          svgEl("path", {
            class: cls,
            d,
            "marker-end": `url(#${marker})`,
            "stroke-dasharray": ch === "add" ? len : undefined,
            "stroke-dashoffset": dashOffset,
          }),
          showLabel
            ? svgEl("rect", {
                class: "lion-fv-epill",
                height: 18,
                rx: 5,
                width: pw,
                x: lx - pw / 2,
                y: ly - 9,
              })
            : null,
          showLabel
            ? svgEl(
                "text",
                {
                  class: "lion-fv-elabel",
                  "dominant-baseline": "central",
                  "text-anchor": "middle",
                  x: lx,
                  y: ly,
                },
                e.label
              )
            : null,
          e.broken === true
            ? svgEl("rect", {
                class: "lion-fv-vpill",
                height: 16,
                rx: 8,
                width: 48,
                x: lx - 24,
                y: ly + 13,
              })
            : null,
          e.broken === true
            ? svgEl(
                "text",
                {
                  class: "lion-fv-vtext",
                  "dominant-baseline": "central",
                  "text-anchor": "middle",
                  x: lx,
                  y: ly + 21,
                },
                "! rule"
              )
            : null
        )
      );
    }
    const nodeVNodes = [] as DomVChild[];
    for (const n of activeNodes) {
      const p = laidPos.get(n.id);
      if (p === undefined) {
        continue;
      }
      const ch = n.ch ?? "same";
      const isSel = n.id === selectedId;
      const rCls = `lion-fv-nrect${ch === "add" ? " is-add" : ch === "del" ? " is-del" : ch === "mod" ? " is-mod" : ""}${isSel ? " is-selected" : ""}`;
      const dotColor =
        ch === "add"
          ? "#10b981"
          : ch === "del"
            ? "#f43f5e"
            : ch === "mod"
              ? "#f59e0b"
              : "#94a3b8";
      const sub = n.subtitle || n.kind || "";
      const nodeOpacity =
        ch === "add" || ch === "del"
          ? String(diffNodeOpacity(ch, t))
          : undefined;
      nodeVNodes.push(
        h(
          "g",
          {
            attrs: {
              "data-diff-ch": ch,
              "data-node-id": n.id,
              transform: `translate(${p.x}, ${p.y})`,
            },
            events: {
              click: () => {
                selectedId = selectedId === n.id ? "" : n.id;
                return rerender();
              },
            },
            key: n.id,
            ns: "svg",
            style:
              nodeOpacity === undefined ? undefined : { opacity: nodeOpacity },
          },
          !(n.fullLabel === undefined) && n.fullLabel !== n.label
            ? svgEl("title", {}, n.fullLabel)
            : null,
          svgEl("rect", {
            class: rCls,
            height: p.h,
            rx: 10,
            width: p.w,
            x: (0 - p.w) / 2,
            y: (0 - p.h) / 2,
          }),
          svgEl("circle", {
            cx: (0 - p.w) / 2 + 12,
            cy: (0 - p.h) / 2 + 12,
            fill: dotColor,
            r: 3.5,
          }),
          svgEl(
            "text",
            {
              class: "lion-fv-nlabel",
              "text-anchor": "middle",
              y: sub ? -4 : 4,
            },
            n.label
          ),
          sub === ""
            ? null
            : svgEl(
                "text",
                { class: "lion-fv-nsub", "text-anchor": "middle", y: 14 },
                sub
              )
        )
      );
    }
    const vtree = h(
      "div",
      { className: "lion-fv-root-inner", key: "viewer-root" },
      h(
        "header",
        { className: "lion-fv-header" },
        h(
          "div",
          {},
          h(
            "h1",
            { className: "lion-fv-title" },
            page.title ?? "Lion Architecture Diff Viewer"
          ),
          h("p", { className: "lion-fv-sub" }, metaLabel)
        ),
        h(
          "div",
          { className: "lion-fv-pills" },
          h("span", { className: "lion-fv-pill is-add" }, `+${addN} added`),
          h("span", { className: "lion-fv-pill is-del" }, `-${delN} removed`),
          modN > 0
            ? h(
                "span",
                { className: "lion-fv-pill is-mod" },
                `~${modN} modified`
              )
            : null,
          brokenN > 0
            ? h(
                "span",
                { className: "lion-fv-pill is-err" },
                `${brokenN} rule violation`
              )
            : null
        )
      ),
      h(
        "div",
        { className: "lion-fv-toolbar" },
        h(
          "button",
          {
            className: "lion-fv-btn",
            events: {
              click: () => {
                stopAnim();
                progress = 0;
                return rerender();
              },
            },
            type: "button",
          },
          "Before (0%)"
        ),
        h(
          "button",
          {
            className: "lion-fv-btn is-primary",
            events: {
              click: () => {
                if (animTimer !== null) {
                  stopAnim();
                  rerender();
                  return;
                }
                let cur = 0;
                progress = 0;
                animTimer = setInterval(() => {
                  cur = Math.min(1, cur + 0.04);
                  progress = cur;
                  if (cur >= 1) {
                    stopAnim();
                  }
                  return rerender();
                }, 36);
                return rerender();
              },
            },
            type: "button",
          },
          animTimer === null ? "Play Diff" : "Pause"
        ),
        h("input", {
          attrs: {
            "aria-label": "Before to After diff progress",
            max: "1",
            min: "0",
            step: "0.01",
          },
          className: "lion-fv-range",
          events: {
            input: (_ev, el) => {
              progress = Number((el as HTMLInputElement).value);
              return rerender();
            },
          },
          type: "range",
          value: String(t),
        }),
        h(
          "button",
          {
            className: "lion-fv-btn",
            events: {
              click: () => {
                stopAnim();
                progress = 1;
                return rerender();
              },
            },
            type: "button",
          },
          "After (100%)"
        ),
        h("span", { className: "lion-fv-pct" }, `${Math.round(t * 100)}%`),
        h(
          "div",
          { className: "lion-fv-toolbar-group", key: "zoom-group" },
          h("span", { className: "lion-fv-label" }, "Zoom"),
          [
            ["overview", "Overview"],
            ["services", "Services"],
            ["full", "Full"],
          ].map((zPair) => {
            const zKey = (zPair[0] ?? "full") as ArchZoomLevel;
            const zLbl = zPair[1] ?? zKey;
            const isAct = zKey === currentZoom;
            return h(
              "button",
              {
                attrs: {
                  "aria-pressed": isAct ? "true" : "false",
                  "data-zoom-level": zKey,
                },
                className: isAct ? "lion-fv-btn is-active" : "lion-fv-btn",
                events: {
                  click: () => {
                    currentZoom = normalizeArchZoomLevel(zKey);
                    selectedId = "";
                    recomputeLayout();
                    return rerender();
                  },
                },
                key: zKey,
                type: "button",
              },
              zLbl
            );
          })
        ),
        h(
          "div",
          { className: "lion-fv-toolbar-group", key: "lane-group" },
          h("span", { className: "lion-fv-label" }, "Swimlanes"),
          h(
            "select",
            {
              attrs: {
                "aria-label": "Swimlane grouping",
                "data-swimlane-mode": currentLane,
              },
              className: "lion-fv-select",
              events: {
                change: (_ev, el) => {
                  const v = (el as HTMLSelectElement).value;
                  currentLane =
                    v === "owner"
                      ? "owner"
                      : v === "domain"
                        ? "domain"
                        : v === "system"
                          ? "system"
                          : "off";
                  selectedId = "";
                  recomputeLayout();
                  return rerender();
                },
              },
              key: "lane-select",
              value: currentLane,
            },
            [
              ["off", "Off (Clustered)"],
              ["owner", "Owner"],
              ["domain", "Domain"],
              ["system", "System"],
            ].map((lPair) => {
              const lVal = lPair[0] ?? "off";
              const lLbl = lPair[1] ?? lVal;
              return h(
                "option",
                {
                  attrs: { selected: lVal === currentLane },
                  key: lVal,
                  value: lVal,
                },
                lLbl
              );
            })
          )
        )
      ),
      h(
        "div",
        { className: "lion-fv-stage" },
        h(
          "div",
          {
            attrs: {
              "data-swimlane-mode": currentLane,
              "data-zoom-level": currentZoom,
            },
            className: "lion-fv-canvas",
          },
          svgEl(
            "svg",
            {
              "aria-label": page.title ?? "Architecture diff graph",
              role: "img",
              viewBox: `0 0 ${laidWidth} ${laidHeight}`,
            },
            markerDefs,
            regionVNodes,
            edgeVNodes,
            nodeVNodes
          )
        ),
        buildInspectorPanelVNode(
          selectedNode,
          activeNodes,
          activeEdges,
          currentZoom,
          currentLane
        )
      )
    );
    return patchDom(root, vtree);
  };
  recomputeLayout();
  rerender();
};

/** Boots the zero-server Lion architecture viewer from embedded JSON payload, #deflate-raw URL hash, or built-in interactive demo. */
export const bootStaticViewer = async (): Promise<void> => {
  const root = document.getElementById("lion-viewer-root");
  if (root === null) {
    return;
  }
  try {
    const embedded = document.getElementById("lion-static-payload");
    const embText =
      embedded === null || embedded.textContent === null
        ? ""
        : embedded.textContent.trim();
    if (embText.length > 0) {
      const env = JSON.parse(embText) as ViewerEnvelope;
      if (
        !env ||
        env.format !== SHARE_LINK_FORMAT ||
        !validPayloadWords(env.page)
      ) {
        throw new Error("Embedded payload rejected by allowlist validator");
      }
      renderViewerPage(
        root,
        env.page,
        `Offline single-file Lion viewer · zero external requests · Lion v${env.lion ?? "0.25.0"}`
      );
      return;
    }
    const hash = window.location.hash;
    if (hash.length > 1) {
      const env = await decodeFragmentBrowser(hash);
      if (!(env === null)) {
        renderViewerPage(
          root,
          env.page,
          `Zero-server #deflate-raw fragment · decoded locally via DecompressionStream · Lion v${env.lion}`
        );
        return;
      }
    }
    renderViewerPage(
      root,
      DEMO_PAGE,
      "Interactive demo (no #fragment in URL) · 100% offline · zero-movement diff scrubber"
    );
  } catch (err) {
    patchDom(
      root,
      h(
        "div",
        { className: "lion-fv-err" },
        `Could not open Lion viewer payload: ${err instanceof Error ? err.message : String(err)}`
      )
    );
  }
};

const autoBootStaticViewer = (): boolean => {
  if (globalThis?.window === undefined) {
    return false;
  }
  window.addEventListener("hashchange", () => bootStaticViewer());
  bootStaticViewer();
  return true;
};

autoBootStaticViewer();
