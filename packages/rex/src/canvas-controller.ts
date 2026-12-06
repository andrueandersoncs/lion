// Generated from specs/rex/canvas-controller.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Reactive browser controller and VT badge/theme helpers bridging <lion-rex-canvas> with the local Rex HTTP/SSE bridge or offline journaled demo workspace.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { REX_OFFLINE_DEMO_EDGES, REX_OFFLINE_DEMO_TILES, type RexCanvasEdgeView, type RexCanvasTileView } from "./canvas-kernel.ts";
import { isSafeRexWriteTarget } from "./protocol-kernel.ts";
import { REX_DATA_SUBPROTOCOL, REX_WS_AUTH_SUBPROTOCOL_PREFIX } from "./pty-stream-kernel.ts";

export interface RexCanvasAttentionEntry {
  readonly block_id: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

export interface RexCanvasControllerSnapshot {
  readonly apiRevision: number | null;
  readonly attentionQueue: readonly RexCanvasAttentionEntry[];
  readonly bridgeUrl: string | null;
  readonly connected: boolean;
  readonly edges: readonly RexCanvasEdgeView[];
  readonly revision: number;
  readonly simulationNote: string | null;
  readonly tier: "tier1-documented" | "tier2-live";
  readonly tiles: readonly RexCanvasTileView[];
}

export interface RexCanvasController {
  readonly dispose: () => void;
  readonly focusBlock: (sessionId: string, blockId: string) => Promise<void>;
  readonly getState: () => RexCanvasControllerSnapshot;
  readonly persistLayout: (tiles: readonly RexCanvasTileView[]) => Promise<void>;
  readonly sendWrite: (sessionId: string, blockId: string, text: string, approved: boolean) => Promise<{ readonly allowed: boolean; readonly reasons?: readonly string[] }>;
  readonly simulateApproval: () => Promise<string>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly sync: () => Promise<void>;
}

interface BridgeBlockShape {
  readonly id: string;
  readonly kind: string;
  readonly msg: string;
  readonly owner: "lion" | "user";
  readonly process: string;
  readonly session_id: string;
  readonly status: string;
}

interface BridgePayloadShape {
  readonly apiRevision?: number | null;
  readonly attentionQueue?: readonly RexCanvasAttentionEntry[];
  readonly blocks?: readonly BridgeBlockShape[];
  readonly connected?: boolean;
  readonly edges?: readonly RexCanvasEdgeView[];
  readonly mirrors?: Readonly<Record<string, string>>;
  readonly revision?: number;
  readonly tier?: "tier1-documented" | "tier2-live";
  readonly tiles?: readonly RexCanvasTileView[];
}

const HTTP_SCHEME_RE = /^http/i;

const TRAILING_SLASHES_RE = /\/+$/;

export const REX_XTERM_DARK_THEME: Readonly<Record<string, string>> = { "background": "#0b1120", "black": "#0f172a", "blue": "#60a5fa", "cursor": "#38bdf8", "cyan": "#38bdf8", "foreground": "#e2e8f0", "green": "#34d399", "magenta": "#c4b5fd", "red": "#f87171", "selectionBackground": "rgba(56, 189, 248, 0.28)", "white": "#e2e8f0", "yellow": "#fbbf24" };

export const normalizeBridgeBaseUrl = (url: string): string =>
  url.replace(TRAILING_SLASHES_RE, "");

/** Converts a bridge HTTP(S) base URL into the canonical WS(S) /rex/block/:session/:block/pty endpoint with zero query-string token leakage. */
export const buildBridgePtyWsUrl = (bridgeUrl: string, sessionId: string, blockId: string): string => {
  const base = normalizeBridgeBaseUrl(bridgeUrl);
  const wsBase = base.replace(HTTP_SCHEME_RE, "ws");
  return `${wsBase}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/pty`;
};

/** Builds RFC 6455 Sec-WebSocket-Protocol offers carrying rex.data.terminal.v1 and optional lion.auth.<token>. */
export const buildBridgePtyWsProtocols = (token: string | undefined): readonly string[] =>
  ((typeof token) === "string") && (token.length > 0) ? [REX_DATA_SUBPROTOCOL, `${REX_WS_AUTH_SUBPROTOCOL_PREFIX}${token}`] : [REX_DATA_SUBPROTOCOL];

/** Decodes a bridge-to-browser binary PTY WebSocket frame [frameType, ...utf8Payload]. */
export const decodeBridgePtyBinaryFrame = (bytes: Uint8Array): { readonly frameType: number; readonly text: string } => {
  if (bytes.byteLength === 0) {
    return { "frameType": 0, "text": "" };
  }
  const frameType = bytes[0] ?? 0;
  const decoder = new TextDecoder("utf-8");
  const text = decoder.decode(bytes.subarray(1));
  return { frameType, text };
};

export const formatVtModeBadge = (mode: "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live" | undefined, connected: boolean, tier: "tier1-documented" | "tier2-live", transport: "binary-pty-live" | "sse-vt-snapshot" | "demo-vt" | undefined = undefined): string => {
  if ((transport === "binary-pty-live") || (mode === "tier2-vt-live")) {
    return "PTY · Live";
  }
  if ((transport === "sse-vt-snapshot") || (mode === "tier1-vt-snapshot")) {
    return "VT · Snap";
  }
  if ((mode === "demo-vt") || !(connected)) {
    return "VT · Demo";
  }
  if (tier === "tier2-live") {
    return "PTY · Live";
  }
  return "VT · Snap";
};

export const createRexCanvasController = (options: { readonly bridgeUrl: string | null; readonly token: string | null }): RexCanvasController => {
  const listeners = new Set<() => void>();
  let eventSource = null as EventSource | null;
  let state = { "apiRevision": null, "attentionQueue": [{ "block_id": "block:lion-subagent-2", "msg": "Approve deploying verified migration spec?", "priority": 1, "reason": "blocked_permission", "session_id": "session:lion-demo" }], "bridgeUrl": options.bridgeUrl, "connected": false, "edges": REX_OFFLINE_DEMO_EDGES, "revision": 1, "simulationNote": null, "tier": "tier1-documented", "tiles": REX_OFFLINE_DEMO_TILES } as RexCanvasControllerSnapshot;
  const notify = () => {
  for (const fn of listeners) {
    fn();
  }
};
  const authHeaders = () => {
  const h = { "content-type": "application/json" } as Record<string, string>;
  if (options.token) {
    h.authorization = `Bearer ${options.token}`;
  }
  return h;
};
  const applyBridgePayload = (raw: unknown) => {
  const payload = raw as BridgePayloadShape;
  const blocksById = new Map<string, BridgeBlockShape>();
  for (const b of payload.blocks ?? []) {
    blocksById.set(b.id, b);
  }
  const mirrors = payload.mirrors ?? {  };
  const tiles = ((payload.tiles ?? [])).map(((t) => {
  const blk = blocksById.get(t.block_id);
  const mirrorKey = `${t.session_id}/${t.block_id}`;
  const merged = (Object.assign({  }, t) as unknown) as Record<string, unknown>;
  if (blk) {
    {
      merged.owner = blk.owner;
      merged.process = blk.process;
      merged.status = blk.status;
      merged.statusKind = blk.kind;
      merged.statusMsg = blk.msg;
    }
  }
  const mVal = mirrors[mirrorKey];
  if (mVal !== undefined) {
    merged.screen = mVal;
  }
  return (merged as unknown) as RexCanvasTileView;
}));
  state = { "apiRevision": (payload.apiRevision ?? null), "attentionQueue": (payload.attentionQueue ?? []), "bridgeUrl": state.bridgeUrl, "connected": (payload.connected ?? true), "edges": (payload.edges ?? []), "revision": (payload.revision ?? state.revision), "simulationNote": state.simulationNote, "tier": (payload.tier ?? "tier1-documented"), tiles };
  return notify();
};
  if (options.bridgeUrl) {
    {
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      (((fetch(`${base}/rex/state`, { "headers": authHeaders() })).then(((res) => res.ok ? res.json() : null))).then(((data) => {
  if (data) {
    applyBridgePayload(data);
  }
}))).catch((() => undefined));
      if ((typeof EventSource) !== "undefined") {
        {
          const sseUrl = `${base}/rex/events${options.token ? `?token=${encodeURIComponent(options.token)}` : ""}`;
          eventSource = new EventSource(sseUrl);
          eventSource.addEventListener("state", ((ev) => {
  try {
    applyBridgePayload(JSON.parse(((ev as MessageEvent)).data));
  } catch (err) {
    {

    }
  }
}));
        }
      }
    }
  }
  return { "dispose": (() => {
  if (eventSource) {
    eventSource.close();
  }
  eventSource = null;
  return listeners.clear();
}), "focusBlock": (async (sessionId, blockId) => {
  if (!(options.bridgeUrl)) {
    return;
  }
  const base = normalizeBridgeBaseUrl(options.bridgeUrl);
  await (fetch(`${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/focus`, { "headers": authHeaders(), "method": "POST" })).catch((() => undefined));
}), "getState": (() => state), "persistLayout": (async (tiles) => {
  state = Object.assign({  }, state, { "revision": (state.revision + 1), tiles });
  notify();
  if (!(options.bridgeUrl)) {
    return;
  }
  const base = normalizeBridgeBaseUrl(options.bridgeUrl);
  const res = await (fetch(`${base}/rex/layout`, { "body": JSON.stringify({ "tiles": tiles.map(((t) => ({ "block_id": t.block_id, "group_id": t.group_id, "h": t.h, "id": t.id, "session_id": t.session_id, "tile_kind": t.tile_kind, "title": t.title, "w": t.w, "x": t.x, "y": t.y }))) }), "headers": authHeaders(), "method": "POST" })).catch((() => null));
  if (res && res.ok) {
    {
      const body = (await res.json()) as { readonly revision?: number };
      if ((typeof body.revision) === "number") {
        {
          state = Object.assign({  }, state, { "revision": body.revision });
          notify();
        }
      }
    }
  }
}), "sendWrite": (async (sessionId, blockId, text, approved) => {
  if (!(options.bridgeUrl)) {
    {
      const target = state.tiles.find(((t) => t.block_id === blockId));
      const owner = (target ? target.owner : undefined) ?? "user";
      const proc = (target ? target.process : undefined) ?? "zsh";
      const allowed = isSafeRexWriteTarget(owner, proc, approved);
      if (!(allowed)) {
        {
          const reasons = [] as string[];
          if ((owner !== "lion") && !(approved)) {
            reasons.push("non_lion_owned_pane");
          }
          if ((proc === "ssh") || (proc === "sudo") || (proc === "su")) {
            reasons.push("sensitive_process");
          }
          return { "allowed": false, reasons };
        }
      }
      const nextTiles = state.tiles.map(((t) => t.block_id === blockId ? Object.assign({  }, t, { "screen": `${t.screen ?? ""}\r\n[38;2;56;189;248m>[0m ${text.trim()}` }) : t));
      state = Object.assign({  }, state, { "revision": (state.revision + 1), "tiles": nextTiles });
      notify();
      return { "allowed": true };
    }
  }
  const base = normalizeBridgeBaseUrl(options.bridgeUrl);
  const res = await fetch(`${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/write`, { "body": JSON.stringify({ approved, "data": text }), "headers": authHeaders(), "method": "POST" });
  const body = (await res.json()) as { readonly decision?: { readonly reasons?: readonly string[] }; readonly ok?: boolean };
  const out = { "allowed": (res.ok && (body.ok === true)) } as Record<string, unknown>;
  if (body.decision && body.decision.reasons) {
    out.reasons = body.decision.reasons;
  }
  return (out as unknown) as { readonly allowed: boolean; readonly reasons?: readonly string[] };
}), "simulateApproval": (async () => {
  const target = state.attentionQueue[0];
  if (!(options.bridgeUrl)) {
    {
      const note = target ? `assuming approved(${target.block_id}): queue ${state.attentionQueue.length} → ${Math.max(0, (state.attentionQueue.length - 1))} (base DB r${state.revision} unchanged)` : "assuming: attention queue already clear";
      state = Object.assign({  }, state, { "simulationNote": note });
      notify();
      return note;
    }
  }
  const base = normalizeBridgeBaseUrl(options.bridgeUrl);
  const res = await fetch(`${base}/rex/simulate-approval`, { "body": JSON.stringify((target ? { "block_id": target.block_id } : {  })), "headers": authHeaders(), "method": "POST" });
  const body = (await res.json()) as { readonly afterCount: number; readonly beforeCount: number; readonly block_id: string; readonly revision: number };
  const note = `assuming approved(${body.block_id || "none"}): queue ${body.beforeCount} → ${body.afterCount} (base DB r${body.revision} unchanged)`;
  state = Object.assign({  }, state, { "simulationNote": note });
  notify();
  return note;
}), "subscribe": ((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
}), "sync": (async () => {
  if (!(options.bridgeUrl)) {
    {
      notify();
      return;
    }
  }
  const base = normalizeBridgeBaseUrl(options.bridgeUrl);
  await (fetch(`${base}/rex/sync`, { "headers": authHeaders(), "method": "POST" })).catch((() => undefined));
}) };
};
