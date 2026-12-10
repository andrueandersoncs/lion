/**
 * Verified pure stylesheet, offline multi-host federated demo workspace fixtures, and status-class helpers for <lion-rex-canvas>.
 */

import {
  formatServerCliFlag,
  type RexFederatedHostView,
  type RexHostClusterBox,
} from "./federation-kernel.ts";

export interface RexCanvasTileView {
  readonly block_id: string;
  readonly group_id: string;
  readonly h: number;
  readonly host_id?: string;
  readonly id: string;
  readonly owner?: "lion" | "user";
  readonly process?: string;
  readonly screen?: string;
  readonly session_id: string;
  readonly status?: string;
  readonly statusKind?: string;
  readonly statusMsg?: string;
  readonly tile_kind: "lion-node" | "rex-terminal";
  readonly title: string;
  readonly vtMode?: "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live";
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface RexCanvasEdgeView {
  readonly from_tile: string;
  readonly id: string;
  readonly label: string;
  readonly to_tile: string;
}

export const REX_CANVAS_STYLES: string =
  ":host{display:block;position:relative;width:100%;height:100%;min-height:440px;overflow:hidden;user-select:none;background-color:#111318;background-image:radial-gradient(rgba(148,163,184,0.22) 1px,transparent 1px);background-size:24px 24px;color:#e2e8f0;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;border-radius:8px;}\n.hud{position:absolute;top:10px;left:10px;right:10px;z-index:20;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;pointer-events:none;}\n.hud-group{display:flex;align-items:center;flex-wrap:wrap;gap:6px;pointer-events:auto;background:rgba(17,19,24,0.9);border:1px solid rgba(148,163,184,0.25);border-radius:8px;padding:4px 8px;backdrop-filter:blur(8px);font-size:12px;}\n.hud-btn{background:rgba(30,41,59,0.9);color:#e2e8f0;border:1px solid rgba(148,163,184,0.3);border-radius:6px;padding:3px 8px;font-size:12px;cursor:pointer;}\n.hud-btn:hover{background:rgba(51,65,85,0.95);}\n.pill{border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;}\n.pill-tier2{background:rgba(16,185,129,0.2);color:#34d399;border:1px solid rgba(52,211,153,0.4);}\n.pill-tier1{background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(147,197,253,0.4);}\n.host-pill{display:inline-flex;align-items:center;gap:5px;background:rgba(30,41,59,0.85);color:#cbd5e1;border:1px solid rgba(148,163,184,0.3);border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;cursor:pointer;}\n.host-pill:hover{background:rgba(51,65,85,0.95);}\n.host-pill.active{background:rgba(56,189,248,0.22);color:#f8fafc;border-color:#38bdf8;}\n.host-dot{width:7px;height:7px;border-radius:999px;display:inline-block;}\n.host-dot-online{background:#34d399;box-shadow:0 0 6px rgba(52,211,153,0.65);}\n.host-dot-offline{background:#94a3b8;}\n.host-pill-attn{background:rgba(245,158,11,0.28);color:#fcd34d;border-radius:999px;padding:0 5px;font-size:10px;font-weight:700;}\n.server-input{width:170px;background:rgba(15,23,42,0.9);color:#f8fafc;border:1px solid rgba(148,163,184,0.32);border-radius:6px;padding:3px 7px;font-family:ui-monospace,monospace;font-size:11px;}\n.host-error{color:#fca5a5;font-size:11px;font-weight:600;}\n.viewport{position:absolute;inset:0;transform-origin:0 0;}\n.host-clusters{position:absolute;inset:0;pointer-events:none;}\n.host-cluster{position:absolute;border-radius:14px;border:1.5px dashed rgba(148,163,184,0.34);background:rgba(15,23,42,0.34);box-sizing:border-box;pointer-events:none;}\n.host-cluster.active{border-style:solid;background:rgba(15,23,42,0.48);box-shadow:0 0 0 1px rgba(56,189,248,0.28);}\n.host-cluster-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(148,163,184,0.16);pointer-events:auto;cursor:pointer;}\n.host-cluster-title{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:#f1f5f9;}\n.host-cluster-server{font-family:ui-monospace,monospace;font-size:11px;color:#94a3b8;font-weight:500;}\n.host-cluster-meta{display:flex;align-items:center;gap:6px;font-size:11px;color:#cbd5e1;}\n.host-cluster-attn{background:rgba(245,158,11,0.28);color:#fcd34d;border:1px solid rgba(251,191,36,0.4);border-radius:999px;padding:1px 7px;font-size:10px;font-weight:700;}\nsvg.edges{position:absolute;inset:0;width:4000px;height:4000px;pointer-events:none;overflow:visible;}\n.marquee{position:absolute;border:1.5px solid #60a5fa;background:rgba(59,130,246,0.16);border-radius:4px;pointer-events:none;z-index:30;display:none;}\n.tile{position:absolute;display:flex;flex-direction:column;border-radius:10px;background:rgba(15,23,42,0.94);border:1.5px solid rgba(148,163,184,0.28);box-shadow:0 12px 30px rgba(0,0,0,0.45);overflow:hidden;}\n.tile.selected{border-color:#60a5fa;box-shadow:0 0 0 2px rgba(96,165,250,0.35),0 12px 30px rgba(0,0,0,0.55);}\n.tile.tile-lion{background:rgba(23,20,44,0.95);border-color:rgba(167,139,250,0.5);}\n.tile-header{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;background:rgba(30,41,59,0.85);border-bottom:1px solid rgba(148,163,184,0.18);cursor:grab;font-size:12px;font-weight:600;}\n.tile-header:active{cursor:grabbing;}\n.tile-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}\n.tile-badges{display:flex;align-items:center;gap:4px;flex-shrink:0;}\n.tile-host-badge{display:inline-block;padding:1px 5px;border-radius:4px;font-size:9px;font-weight:700;background:rgba(51,65,85,0.8);color:#e2e8f0;border:1px solid rgba(148,163,184,0.35);}\n.status-dot{display:inline-block;flex-shrink:0;white-space:nowrap;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;text-transform:uppercase;}\n.status-working{background:rgba(59,130,246,0.25);color:#93c5fd;}\n.status-blocked{background:rgba(245,158,11,0.28);color:#fcd34d;}\n.status-error{background:rgba(239,68,68,0.28);color:#fca5a5;}\n.status-done{background:rgba(16,185,129,0.25);color:#6ee7b7;}\n.status-idle{background:rgba(148,163,184,0.2);color:#cbd5e1;}\n.vt-badge{display:inline-block;padding:1px 5px;border-radius:4px;font-size:9px;font-weight:700;letter-spacing:0.03em;text-transform:uppercase;background:rgba(14,165,233,0.2);color:#7dd3fc;border:1px solid rgba(56,189,248,0.3);}\n.tile-body{flex:1;position:relative;min-height:0;overflow:hidden;background:#0b1120;}\n.tile-vt-host{position:absolute;inset:0;padding:6px 8px;box-sizing:border-box;overflow:hidden;}\n.tile-screen{flex:1;margin:0;padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.4;color:#cbd5e1;overflow:auto;white-space:pre-wrap;user-select:text;}\n.tile-screen-fallback{position:absolute;inset:0;}\n.tile-screen-fallback[hidden]{display:none !important;}\n.xterm{cursor:text;position:relative;width:100%;height:100%;user-select:none;-webkit-user-select:none;}\n.xterm.focus,.xterm:focus{outline:none;}\n.xterm .xterm-helpers{position:absolute;top:0;z-index:5;}\n.xterm .xterm-helper-textarea{padding:0;border:0;margin:0;position:absolute;opacity:0;left:-9999em;top:0;width:0;height:0;z-index:-5;white-space:nowrap;overflow:hidden;resize:none;}\n.xterm .composition-view{background:#0b1120;color:#f8fafc;display:none;position:absolute;white-space:nowrap;z-index:1;}\n.xterm .composition-view.active{display:block;}\n.xterm .xterm-viewport{background-color:#0b1120;overflow-y:auto;cursor:default;position:absolute;inset:0;}\n.xterm .xterm-screen{position:relative;}\n.xterm .xterm-screen canvas{position:absolute;left:0;top:0;}\n.xterm-char-measure-element{display:inline-block;visibility:hidden;position:absolute;top:0;left:-9999em;line-height:normal;}\n.xterm .xterm-accessibility:not(.debug),.xterm .xterm-message{position:absolute;inset:0;z-index:10;color:transparent;pointer-events:none;}\n.xterm .live-region{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;}\n.tile-footer{display:flex;align-items:center;gap:4px;padding:5px 8px;background:rgba(15,23,42,0.9);border-top:1px solid rgba(148,163,184,0.14);}\n.tile-input{flex:1;background:rgba(30,41,59,0.85);color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:5px;padding:3px 6px;font-family:ui-monospace,monospace;font-size:11px;}\n.tile-denied{padding:3px 8px;font-size:11px;color:#fca5a5;background:rgba(127,29,29,0.45);border-top:1px solid rgba(248,113,113,0.35);}";

export const REX_OFFLINE_DEMO_HOSTS: readonly RexFederatedHostView[] = [
  {
    active: true,
    apiRevision: null,
    attentionCount: 1,
    connected: false,
    id: "local",
    label: "local",
    serverArg: "local",
    sessionsCount: 1,
    tier: "tier1-documented",
    tileCount: 4,
  },
  {
    active: false,
    apiRevision: null,
    attentionCount: 1,
    connected: false,
    id: "prod-eu-1",
    label: "prod-eu-1",
    serverArg: "ssh://prod-eu-1",
    sessionsCount: 1,
    tier: "tier1-documented",
    tileCount: 2,
  },
];

export const REX_OFFLINE_DEMO_TILES: readonly RexCanvasTileView[] = [
  {
    block_id: "block:lion-agent-1",
    group_id: "local",
    h: 220,
    host_id: "local",
    id: "tile:block:lion-agent-1",
    owner: "lion",
    process: "bun",
    screen:
      "\u001b[38;2;56;189;248m$\u001b[0m bun run test --filter=@lionlang/rex\r\n\u001b[38;2;52;211;153m✓\u001b[0m federation-kernel.test.ts \u001b[2m(6 theorems)\u001b[0m\r\n\u001b[38;2;52;211;153m✓\u001b[0m vt-kernel.test.ts \u001b[2m(4 theorems)\u001b[0m\r\n\u001b[38;2;147;197;253m●\u001b[0m Click inside tile to type live…",
    session_id: "session:lion-demo",
    status: "working",
    statusKind: "none",
    statusMsg: "Running property-based verification suite",
    tile_kind: "rex-terminal",
    title: "lion-agent-worker (bun)",
    w: 340,
    x: 48,
    y: 96,
  },
  {
    block_id: "block:lion-subagent-2",
    group_id: "local",
    h: 220,
    host_id: "local",
    id: "tile:block:lion-subagent-2",
    owner: "lion",
    process: "lion",
    screen:
      "\u001b[38;2;251;191;36m[OSC 7501]\u001b[0m \u001b[1mstate=blocked:kind=permission\u001b[0m\r\nWaiting for human approval:\r\n  \u001b[38;2;196;181;253mApprove deploying verified migration spec?\u001b[0m",
    session_id: "session:lion-demo",
    status: "blocked",
    statusKind: "permission",
    statusMsg: "Approve deploying verified migration spec?",
    tile_kind: "rex-terminal",
    title: "lion-subagent-verify (blocked)",
    w: 340,
    x: 424,
    y: 96,
  },
  {
    block_id: "block:user-ops-ssh",
    group_id: "local",
    h: 210,
    host_id: "local",
    id: "tile:block:user-ops-ssh",
    owner: "user",
    process: "ssh",
    screen:
      "\u001b[38;2;248;113;113mops@prod-eu-1\u001b[0m:\u001b[38;2;96;165;250m~\u001b[0m$ uptime\r\n 11:55:01 up 42 days, load avg: \u001b[38;2;52;211;153m0.14\u001b[0m, 0.18, 0.12\r\n\u001b[2m[protected by unsafe_rex_write]\u001b[0m",
    session_id: "session:lion-demo",
    status: "idle",
    statusKind: "none",
    statusMsg: "",
    tile_kind: "rex-terminal",
    title: "prod-ssh (protected user pane)",
    w: 340,
    x: 48,
    y: 352,
  },
  {
    block_id: "",
    group_id: "local",
    h: 180,
    host_id: "local",
    id: "tile:lion-proof:conductor",
    session_id: "session:lion-demo",
    tile_kind: "lion-node",
    title: "Lion Conductor Invariants (proof/valid? = true)",
    w: 340,
    x: 424,
    y: 352,
  },
  {
    block_id: "prod-eu-1::block:canary-runner",
    group_id: "prod-eu-1",
    h: 220,
    host_id: "prod-eu-1",
    id: "tile:prod-eu-1::block:canary-runner",
    owner: "lion",
    process: "bun",
    screen:
      "\u001b[38;2;52;211;153m[ssh://prod-eu-1]\u001b[0m canary rollout 99.98% ok\r\n\u001b[2mfederated via --server ssh://prod-eu-1\u001b[0m",
    session_id: "prod-eu-1::session:gpu-deploy",
    status: "working",
    statusKind: "none",
    statusMsg: "Streaming remote metrics",
    tile_kind: "rex-terminal",
    title: "canary-runner (remote bun)",
    w: 340,
    x: 892,
    y: 96,
  },
  {
    block_id: "prod-eu-1::block:deploy-gate",
    group_id: "prod-eu-1",
    h: 220,
    host_id: "prod-eu-1",
    id: "tile:prod-eu-1::block:deploy-gate",
    owner: "lion",
    process: "lion",
    screen:
      "\u001b[38;2;251;191;36m[OSC 7501 · prod-eu-1]\u001b[0m \u001b[1mstate=blocked:kind=auth\u001b[0m\r\nprod-eu-1: confirm canary promotion?",
    session_id: "prod-eu-1::session:gpu-deploy",
    status: "blocked",
    statusKind: "auth",
    statusMsg: "prod-eu-1: confirm canary promotion?",
    tile_kind: "rex-terminal",
    title: "deploy-gate (blocked:auth)",
    w: 340,
    x: 1268,
    y: 96,
  },
];

export const REX_OFFLINE_DEMO_EDGES: readonly RexCanvasEdgeView[] = [
  {
    from_tile: "tile:block:lion-subagent-2",
    id: "edge:subagent-proof",
    label: "OSC 7501 blocked/permission",
    to_tile: "tile:lion-proof:conductor",
  },
  {
    from_tile: "tile:block:user-ops-ssh",
    id: "edge:ssh-guard",
    label: "unsafe_rex_write guarded",
    to_tile: "tile:lion-proof:conductor",
  },
  {
    from_tile: "tile:prod-eu-1::block:deploy-gate",
    id: "edge:remote-attention",
    label: "federated attention_needed (prod-eu-1)",
    to_tile: "tile:lion-proof:conductor",
  },
];

const REX_STATUS_DOT_CLASS_TABLE: Readonly<Record<string, string>> = {
  blocked: "status-blocked",
  done: "status-done",
  error: "status-error",
  working: "status-working",
};

/** Maps an OSC 7501 tile status to its verified CSS modifier class. */
export const rexStatusDotClass = (status: string): string =>
  REX_STATUS_DOT_CLASS_TABLE[status] ?? "status-idle";

/** Escapes HTML special characters for safe canvas HUD, cluster, and SVG label rendering. */
export const escapeCanvasHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Renders the Shadow DOM shell markup for <lion-rex-canvas> including HUD, --server switcher, host clusters layer, SVG edges, and tiles host. */
export const renderRexCanvasShellHtml = (): string =>
  `<style>${REX_CANVAS_STYLES}</style><div class="hud"><div class="hud-group" data-hud-status></div><div class="hud-group" data-hud-hosts><span data-host-pills style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;"></span><input class="server-input" type="text" data-server-input placeholder="--server &lt;host&gt;" aria-label="Switch Rex server host" /><button class="hud-btn" type="button" data-server-switch-btn>Switch --server</button><span class="host-error" data-host-error hidden></span></div><div class="hud-group"><button class="hud-btn" type="button" data-zoom="out">-</button><span data-zoom-label>100%</span><button class="hud-btn" type="button" data-zoom="in">+</button><button class="hud-btn" type="button" data-zoom="reset">Fit</button></div></div><div class="viewport" data-viewport><div class="host-clusters" data-host-clusters></div><svg class="edges" data-edges></svg><div data-tiles></div></div><div class="marquee" data-marquee></div>`;

/** Renders the top-left status HUD HTML with tier pill, Rex API revision, active host, shared attention_needed count, and selection count. */
export const renderRexHudStatusHtml = (
  tier: "tier1-documented" | "tier2-live",
  connected: boolean,
  apiRevision: number | null,
  activeHostId: string,
  attentionCount: number,
  revision: number,
  selectedCount: number
): string => {
  const tierCls = tier === "tier2-live" ? "pill pill-tier2" : "pill pill-tier1";
  const tierLabel =
    tier === "tier2-live"
      ? "Tier 2 Live (/api/data)"
      : "Tier 1 Documented (help.all + format)";
  const connLabel = connected
    ? `Rex API rev ${apiRevision ?? "?"}`
    : "Demo / Offline Journaled Workspace";
  return `<span class="${tierCls}">${tierLabel}</span><span>${connLabel}</span><span>Host: ${escapeCanvasHtml(activeHostId)}</span><span>attention_needed: ${attentionCount}</span><span>Journal rev ${revision}</span><span>Selected: ${selectedCount}</span>`;
};

/** Renders the inner header HTML for a per-host visual cluster box inside <lion-rex-canvas>. */
export const renderRexHostClusterHeaderHtml = (
  box: RexHostClusterBox
): string => {
  const dotCls = box.connected
    ? "host-dot host-dot-online"
    : "host-dot host-dot-offline";
  const flagParts = formatServerCliFlag(box.serverArg);
  const srvLabel = flagParts.length > 0 ? flagParts.join(" ") : "local";
  const connText = box.connected ? "Live" : "Offline";
  const attnHtml =
    box.attentionCount > 0
      ? `<span class="host-cluster-attn">${box.attentionCount} attention_needed</span>`
      : "";
  return `<div class="host-cluster-title"><span class="${dotCls}"></span><span>${escapeCanvasHtml(box.label)}</span><span class="host-cluster-server">${escapeCanvasHtml(srvLabel)}</span></div><div class="host-cluster-meta"><span>${connText} · ${box.tileCount} panes</span>${attnHtml}</div>`;
};

/** Renders cubic Bezier SVG paths and labels connecting visible canvas tiles. */
export const renderRexEdgesSvgHtml = (
  edges: readonly RexCanvasEdgeView[],
  tiles: readonly RexCanvasTileView[]
): string => {
  const tileById = new Map<string, RexCanvasTileView>();
  for (const t of tiles) {
    tileById.set(t.id, t);
  }
  const parts = [] as string[];
  for (const edge of edges) {
    const a = tileById.get(edge.from_tile);
    const b = tileById.get(edge.to_tile);
    if (!(a && b)) {
      continue;
    }
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h / 2;
    const x2 = b.x + b.w / 2;
    const y2 = b.y + b.h / 2;
    const cx = (x1 + x2) / 2;
    const ly = (y1 + y2) / 2 - 6;
    parts.push(
      `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="rgba(167,139,250,0.55)" stroke-width="2" stroke-dasharray="5 4" />`,
      `<text x="${cx}" y="${ly}" fill="#c4b5fd" font-size="11" text-anchor="middle">${escapeCanvasHtml(edge.label)}</text>`
    );
  }
  return parts.join("");
};
