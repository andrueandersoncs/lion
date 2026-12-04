// Generated from specs/rex/canvas-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure stylesheet, offline demo workspace fixtures, and status-class helpers for <lion-rex-canvas>.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] rexStatusDotClass maps canonical OSC 7501 states to deterministic CSS classes (proved: true, proof/valid?: true)
 */

export interface RexCanvasTileView {
  readonly block_id: string;
  readonly group_id: string;
  readonly h: number;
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

export const REX_CANVAS_STYLES: string = ":host{display:block;position:relative;width:100%;height:100%;min-height:440px;overflow:hidden;user-select:none;background-color:#111318;background-image:radial-gradient(rgba(148,163,184,0.22) 1px,transparent 1px);background-size:24px 24px;color:#e2e8f0;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;border-radius:8px;}\n.hud{position:absolute;top:10px;left:10px;right:10px;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:8px;pointer-events:none;}\n.hud-group{display:flex;align-items:center;gap:6px;pointer-events:auto;background:rgba(17,19,24,0.88);border:1px solid rgba(148,163,184,0.25);border-radius:8px;padding:4px 8px;backdrop-filter:blur(8px);font-size:12px;}\n.hud-btn{background:rgba(30,41,59,0.9);color:#e2e8f0;border:1px solid rgba(148,163,184,0.3);border-radius:6px;padding:3px 8px;font-size:12px;cursor:pointer;}\n.hud-btn:hover{background:rgba(51,65,85,0.95);}\n.pill{border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;}\n.pill-tier2{background:rgba(16,185,129,0.2);color:#34d399;border:1px solid rgba(52,211,153,0.4);}\n.pill-tier1{background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(147,197,253,0.4);}\n.viewport{position:absolute;inset:0;transform-origin:0 0;}\nsvg.edges{position:absolute;inset:0;width:4000px;height:4000px;pointer-events:none;overflow:visible;}\n.marquee{position:absolute;border:1.5px solid #60a5fa;background:rgba(59,130,246,0.16);border-radius:4px;pointer-events:none;z-index:30;display:none;}\n.tile{position:absolute;display:flex;flex-direction:column;border-radius:10px;background:rgba(15,23,42,0.94);border:1.5px solid rgba(148,163,184,0.28);box-shadow:0 12px 30px rgba(0,0,0,0.45);overflow:hidden;}\n.tile.selected{border-color:#60a5fa;box-shadow:0 0 0 2px rgba(96,165,250,0.35),0 12px 30px rgba(0,0,0,0.55);}\n.tile.tile-lion{background:rgba(23,20,44,0.95);border-color:rgba(167,139,250,0.5);}\n.tile-header{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;background:rgba(30,41,59,0.85);border-bottom:1px solid rgba(148,163,184,0.18);cursor:grab;font-size:12px;font-weight:600;}\n.tile-header:active{cursor:grabbing;}\n.tile-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}\n.status-dot{display:inline-block;flex-shrink:0;white-space:nowrap;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;text-transform:uppercase;}\n.status-working{background:rgba(59,130,246,0.25);color:#93c5fd;}\n.status-blocked{background:rgba(245,158,11,0.28);color:#fcd34d;}\n.status-error{background:rgba(239,68,68,0.28);color:#fca5a5;}\n.status-done{background:rgba(16,185,129,0.25);color:#6ee7b7;}\n.status-idle{background:rgba(148,163,184,0.2);color:#cbd5e1;}\n.tile-screen{flex:1;margin:0;padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.4;color:#cbd5e1;overflow:auto;white-space:pre-wrap;user-select:text;}\n.tile-footer{display:flex;align-items:center;gap:4px;padding:5px 8px;background:rgba(15,23,42,0.9);border-top:1px solid rgba(148,163,184,0.14);}\n.tile-input{flex:1;background:rgba(30,41,59,0.85);color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:5px;padding:3px 6px;font-family:ui-monospace,monospace;font-size:11px;}\n.tile-denied{padding:3px 8px;font-size:11px;color:#fca5a5;background:rgba(127,29,29,0.45);border-top:1px solid rgba(248,113,113,0.35);}";

export const REX_OFFLINE_DEMO_TILES: readonly RexCanvasTileView[] = [{ "block_id": "block:lion-agent-1", "group_id": "lion-agents", "h": 220, "id": "tile:block:lion-agent-1", "owner": "lion", "process": "bun", "screen": "$ bun run test --filter=@lionlang/rex\n✓ osc-kernel.test.ts (passed)\n✓ conductor.test.ts (passed)\nReady for interactive commands…", "session_id": "session:lion-demo", "status": "working", "statusKind": "none", "statusMsg": "Running property-based verification suite", "tile_kind": "rex-terminal", "title": "lion-agent-worker (bun)", "w": 340, "x": 40, "y": 60 }, { "block_id": "block:lion-subagent-2", "group_id": "lion-agents", "h": 220, "id": "tile:block:lion-subagent-2", "owner": "lion", "process": "lion", "screen": "[OSC 7501] state=blocked:kind=permission\nWaiting for human approval: Approve deploying verified migration spec?", "session_id": "session:lion-demo", "status": "blocked", "statusKind": "permission", "statusMsg": "Approve deploying verified migration spec?", "tile_kind": "rex-terminal", "title": "lion-subagent-verify (blocked)", "w": 340, "x": 430, "y": 60 }, { "block_id": "block:user-ops-ssh", "group_id": "ops", "h": 210, "id": "tile:block:user-ops-ssh", "owner": "user", "process": "ssh", "screen": "ops@prod-eu-1:~$ uptime\n 11:55:01 up 42 days, load average: 0.14, 0.18, 0.12", "session_id": "session:lion-demo", "status": "idle", "statusKind": "none", "statusMsg": "", "tile_kind": "rex-terminal", "title": "prod-ssh (protected user pane)", "w": 320, "x": 40, "y": 330 }, { "block_id": "", "group_id": "lion-proofs", "h": 180, "id": "tile:lion-proof:conductor", "session_id": "session:lion-demo", "tile_kind": "lion-node", "title": "Lion Conductor Invariants (proof/valid? = true)", "w": 340, "x": 430, "y": 330 }];

export const REX_OFFLINE_DEMO_EDGES: readonly RexCanvasEdgeView[] = [{ "from_tile": "tile:block:lion-subagent-2", "id": "edge:subagent-proof", "label": "OSC 7501 blocked/permission", "to_tile": "tile:lion-proof:conductor" }, { "from_tile": "tile:block:user-ops-ssh", "id": "edge:ssh-guard", "label": "unsafe_rex_write guarded", "to_tile": "tile:lion-proof:conductor" }];

const REX_STATUS_DOT_CLASS_TABLE: Readonly<Record<string, string>> = {
  "blocked": "status-blocked",
  "done": "status-done",
  "error": "status-error",
  "working": "status-working",
};

/** Maps an OSC 7501 tile status to its verified CSS modifier class. */
export const rexStatusDotClass = (status: string): string =>
  REX_STATUS_DOT_CLASS_TABLE[status] ?? "status-idle";
