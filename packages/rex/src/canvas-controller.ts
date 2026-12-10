/**
 * Reactive browser controller and VT badge/theme helpers bridging <lion-rex-canvas> with the local Rex HTTP/SSE bridge or offline journaled demo workspace.
 */

import {
  REX_OFFLINE_DEMO_EDGES,
  REX_OFFLINE_DEMO_HOSTS,
  REX_OFFLINE_DEMO_TILES,
  type RexCanvasEdgeView,
  type RexCanvasTileView,
} from "./canvas-kernel.ts";
import {
  canRegisterFederatedHost,
  isValidRexServerTarget,
  normalizeRexHostId,
  REX_LOCAL_HOST_ID,
  type RexFederatedHostView,
  splitFederatedId,
} from "./federation-kernel.ts";
import { isSafeRexWriteTarget } from "./protocol-kernel.ts";
import {
  REX_DATA_SUBPROTOCOL,
  REX_WS_AUTH_SUBPROTOCOL_PREFIX,
} from "./pty-stream-kernel.ts";

export interface RexCanvasAttentionEntry {
  readonly block_id: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

export interface RexCanvasControllerSnapshot {
  readonly activeHostId: string;
  readonly apiRevision: number | null;
  readonly attentionNeeded: readonly RexCanvasFederatedAttentionEntry[];
  readonly attentionQueue: readonly RexCanvasAttentionEntry[];
  readonly bridgeUrl: string | null;
  readonly connected: boolean;
  readonly edges: readonly RexCanvasEdgeView[];
  readonly hostFilter: string;
  readonly hostSwitchError: string | null;
  readonly hosts: readonly RexFederatedHostView[];
  readonly revision: number;
  readonly simulationNote: string | null;
  readonly tier: "tier1-documented" | "tier2-live";
  readonly tiles: readonly RexCanvasTileView[];
}

export interface RexCanvasController {
  readonly dispose: () => void;
  readonly focusBlock: (sessionId: string, blockId: string) => Promise<void>;
  readonly getState: () => RexCanvasControllerSnapshot;
  readonly persistLayout: (
    tiles: readonly RexCanvasTileView[]
  ) => Promise<void>;
  readonly removeHost: (hostId: string) => Promise<void>;
  readonly sendWrite: (
    sessionId: string,
    blockId: string,
    text: string,
    approved: boolean
  ) => Promise<{
    readonly allowed: boolean;
    readonly reasons?: readonly string[];
  }>;
  readonly setHostFilter: (hostFilter: string) => void;
  readonly simulateApproval: () => Promise<string>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly switchHost: (
    serverOrHostId: string,
    label?: string
  ) => Promise<{
    readonly activeHostId: string;
    readonly error?: string;
    readonly ok: boolean;
  }>;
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
  readonly activeHostId?: string;
  readonly apiRevision?: number | null;
  readonly attentionNeeded?: readonly RexCanvasFederatedAttentionEntry[];
  readonly attentionQueue?: readonly RexCanvasAttentionEntry[];
  readonly blocks?: readonly BridgeBlockShape[];
  readonly connected?: boolean;
  readonly edges?: readonly RexCanvasEdgeView[];
  readonly hosts?: readonly RexFederatedHostView[];
  readonly mirrors?: Readonly<Record<string, string>>;
  readonly revision?: number;
  readonly sessions?: readonly {
    readonly host?: string;
    readonly id: string;
  }[];
  readonly tier?: "tier1-documented" | "tier2-live";
  readonly tiles?: readonly RexCanvasTileView[];
}

export interface RexCanvasFederatedAttentionEntry {
  readonly block_id: string;
  readonly host_id: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

const HTTP_SCHEME_RE = /^http/i;

const TRAILING_SLASHES_RE = /\/+$/;

export const REX_XTERM_DARK_THEME: Readonly<Record<string, string>> = {
  background: "#0b1120",
  black: "#0f172a",
  blue: "#60a5fa",
  cursor: "#38bdf8",
  cyan: "#38bdf8",
  foreground: "#e2e8f0",
  green: "#34d399",
  magenta: "#c4b5fd",
  red: "#f87171",
  selectionBackground: "rgba(56, 189, 248, 0.28)",
  white: "#e2e8f0",
  yellow: "#fbbf24",
};

export const normalizeBridgeBaseUrl = (url: string): string =>
  url.replace(TRAILING_SLASHES_RE, "");

/** Converts a bridge HTTP(S) base URL into the canonical WS(S) /rex/block/:session/:block/pty endpoint with zero query-string token leakage. */
export const buildBridgePtyWsUrl = (
  bridgeUrl: string,
  sessionId: string,
  blockId: string
): string => {
  const base = normalizeBridgeBaseUrl(bridgeUrl);
  const wsBase = base.replace(HTTP_SCHEME_RE, "ws");
  return `${wsBase}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/pty`;
};

/** Builds RFC 6455 Sec-WebSocket-Protocol offers carrying rex.data.terminal.v1 and optional lion.auth.<token>. */
export const buildBridgePtyWsProtocols = (
  token: string | undefined
): readonly string[] =>
  typeof token === "string" && token.length > 0
    ? [REX_DATA_SUBPROTOCOL, `${REX_WS_AUTH_SUBPROTOCOL_PREFIX}${token}`]
    : [REX_DATA_SUBPROTOCOL];

/** Decodes a bridge-to-browser binary PTY WebSocket frame [frameType, ...utf8Payload]. */
export const decodeBridgePtyBinaryFrame = (
  bytes: Uint8Array
): { readonly frameType: number; readonly text: string } => {
  if (bytes.byteLength === 0) {
    return { frameType: 0, text: "" };
  }
  const frameType = bytes[0] ?? 0;
  const decoder = new TextDecoder("utf-8");
  const text = decoder.decode(bytes.subarray(1));
  return { frameType, text };
};

export const formatVtModeBadge = (
  mode: "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live" | undefined,
  connected: boolean,
  tier: "tier1-documented" | "tier2-live",
  transport:
    | "binary-pty-live"
    | "sse-vt-snapshot"
    | "demo-vt"
    | undefined = undefined
): string => {
  if (transport === "binary-pty-live" || mode === "tier2-vt-live") {
    return "PTY · Live";
  }
  if (transport === "sse-vt-snapshot" || mode === "tier1-vt-snapshot") {
    return "VT · Snap";
  }
  if (mode === "demo-vt" || !connected) {
    return "VT · Demo";
  }
  if (tier === "tier2-live") {
    return "PTY · Live";
  }
  return "VT · Snap";
};

export const createRexCanvasController = (options: {
  readonly bridgeUrl: string | null;
  readonly token: string | null;
}): RexCanvasController => {
  const listeners = new Set<() => void>();
  let eventSource = null as EventSource | null;
  let state = {
    activeHostId: REX_LOCAL_HOST_ID,
    apiRevision: null,
    attentionNeeded: [
      {
        block_id: "block:lion-subagent-2",
        host_id: "local",
        msg: "Approve deploying verified migration spec?",
        priority: 1,
        reason: "blocked_permission",
        session_id: "session:lion-demo",
      },
      {
        block_id: "prod-eu-1::block:deploy-gate",
        host_id: "prod-eu-1",
        msg: "prod-eu-1: confirm canary promotion?",
        priority: 2,
        reason: "blocked_auth_or_question",
        session_id: "prod-eu-1::session:gpu-deploy",
      },
    ],
    attentionQueue: [
      {
        block_id: "block:lion-subagent-2",
        msg: "Approve deploying verified migration spec?",
        priority: 1,
        reason: "blocked_permission",
        session_id: "session:lion-demo",
      },
      {
        block_id: "prod-eu-1::block:deploy-gate",
        msg: "prod-eu-1: confirm canary promotion?",
        priority: 2,
        reason: "blocked_auth_or_question",
        session_id: "prod-eu-1::session:gpu-deploy",
      },
    ],
    bridgeUrl: options.bridgeUrl,
    connected: false,
    edges: REX_OFFLINE_DEMO_EDGES,
    hostFilter: "all",
    hostSwitchError: null,
    hosts: REX_OFFLINE_DEMO_HOSTS,
    revision: 1,
    simulationNote: null,
    tier: "tier1-documented",
    tiles: REX_OFFLINE_DEMO_TILES,
  } as RexCanvasControllerSnapshot;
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
    const sessionHostById = new Map<string, string>();
    for (const s of payload.sessions ?? []) {
      if (s.host) {
        sessionHostById.set(s.id, s.host);
      }
    }
    const mirrors = payload.mirrors ?? {};
    const tiles = (payload.tiles ?? []).map((t) => {
      const blk = blocksById.get(t.block_id);
      const mirrorKey = `${t.session_id}/${t.block_id}`;
      const merged = { ...t } as unknown as Record<string, unknown>;
      const resolvedHost =
        t.host_id ??
        sessionHostById.get(t.session_id) ??
        splitFederatedId(t.session_id).hostId;
      merged.host_id = resolvedHost;
      if (blk) {
        merged.owner = blk.owner;
        merged.process = blk.process;
        merged.status = blk.status;
        merged.statusKind = blk.kind;
        merged.statusMsg = blk.msg;
      }
      const mVal = mirrors[mirrorKey];
      if (mVal !== undefined) {
        merged.screen = mVal;
      }
      return merged as unknown as RexCanvasTileView;
    });
    const rawAttn = payload.attentionQueue ?? [];
    const derivedAttnNeeded =
      payload.attentionNeeded ??
      rawAttn.map((item) => ({
        ...item,
        host_id:
          sessionHostById.get(item.session_id) ??
          splitFederatedId(item.session_id).hostId,
      }));
    state = {
      activeHostId: payload.activeHostId ?? state.activeHostId,
      apiRevision: payload.apiRevision ?? null,
      attentionNeeded: derivedAttnNeeded,
      attentionQueue: rawAttn,
      bridgeUrl: state.bridgeUrl,
      connected: payload.connected ?? true,
      edges: payload.edges ?? [],
      hostFilter: state.hostFilter,
      hostSwitchError: null,
      hosts: payload.hosts ?? state.hosts,
      revision: payload.revision ?? state.revision,
      simulationNote: state.simulationNote,
      tier: payload.tier ?? "tier1-documented",
      tiles,
    };
    return notify();
  };
  if (options.bridgeUrl) {
    const base = normalizeBridgeBaseUrl(options.bridgeUrl);
    fetch(`${base}/rex/state`, { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          applyBridgePayload(data);
        }
      })
      .catch(() => undefined);
    if (typeof EventSource !== "undefined") {
      const sseUrl = `${base}/rex/events${options.token ? `?token=${encodeURIComponent(options.token)}` : ""}`;
      eventSource = new EventSource(sseUrl);
      eventSource.addEventListener("state", (ev) => {
        try {
          applyBridgePayload(JSON.parse((ev as MessageEvent).data));
        } catch (err) {}
      });
    }
  }
  return {
    dispose: () => {
      if (eventSource) {
        eventSource.close();
      }
      eventSource = null;
      return listeners.clear();
    },
    focusBlock: async (sessionId, blockId) => {
      if (!options.bridgeUrl) {
        return;
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      await fetch(
        `${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/focus`,
        { headers: authHeaders(), method: "POST" }
      ).catch(() => undefined);
    },
    getState: () => state,
    persistLayout: async (tiles) => {
      state = { ...state, revision: state.revision + 1, tiles };
      notify();
      if (!options.bridgeUrl) {
        return;
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/layout`, {
        body: JSON.stringify({
          tiles: tiles.map((t) => ({
            block_id: t.block_id,
            group_id: t.group_id,
            h: t.h,
            id: t.id,
            session_id: t.session_id,
            tile_kind: t.tile_kind,
            title: t.title,
            w: t.w,
            x: t.x,
            y: t.y,
          })),
        }),
        headers: authHeaders(),
        method: "POST",
      }).catch(() => null);
      if (res && res.ok) {
        const body = (await res.json()) as { readonly revision?: number };
        if (typeof body.revision === "number") {
          state = { ...state, revision: body.revision };
          notify();
        }
      }
    },
    sendWrite: async (sessionId, blockId, text, approved) => {
      if (!options.bridgeUrl) {
        const target = state.tiles.find((t) => t.block_id === blockId);
        const owner = (target ? target.owner : undefined) ?? "user";
        const proc = (target ? target.process : undefined) ?? "zsh";
        const allowed = isSafeRexWriteTarget(owner, proc, approved);
        if (!allowed) {
          const reasons = [] as string[];
          if (owner !== "lion" && !approved) {
            reasons.push("non_lion_owned_pane");
          }
          if (proc === "ssh" || proc === "sudo" || proc === "su") {
            reasons.push("sensitive_process");
          }
          return { allowed: false, reasons };
        }
        const nextTiles = state.tiles.map((t) =>
          t.block_id === blockId
            ? {
                ...t,
                screen: `${t.screen ?? ""}\r\n[38;2;56;189;248m>[0m ${text.trim()}`,
              }
            : t
        );
        state = { ...state, revision: state.revision + 1, tiles: nextTiles };
        notify();
        return { allowed: true };
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      const res = await fetch(
        `${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/write`,
        {
          body: JSON.stringify({ approved, data: text }),
          headers: authHeaders(),
          method: "POST",
        }
      );
      const body = (await res.json()) as {
        readonly decision?: { readonly reasons?: readonly string[] };
        readonly ok?: boolean;
      };
      const out = { allowed: res.ok && body.ok === true } as Record<
        string,
        unknown
      >;
      if (body.decision && body.decision.reasons) {
        out.reasons = body.decision.reasons;
      }
      return out as unknown as {
        readonly allowed: boolean;
        readonly reasons?: readonly string[];
      };
    },
    simulateApproval: async () => {
      const target = state.attentionQueue[0];
      if (!options.bridgeUrl) {
        const note = target
          ? `assuming approved(${target.block_id}): queue ${state.attentionQueue.length} → ${Math.max(0, state.attentionQueue.length - 1)} (base DB r${state.revision} unchanged)`
          : "assuming: attention queue already clear";
        state = { ...state, simulationNote: note };
        notify();
        return note;
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/simulate-approval`, {
        body: JSON.stringify(target ? { block_id: target.block_id } : {}),
        headers: authHeaders(),
        method: "POST",
      });
      const body = (await res.json()) as {
        readonly afterCount: number;
        readonly beforeCount: number;
        readonly block_id: string;
        readonly revision: number;
      };
      const note = `assuming approved(${body.block_id || "none"}): queue ${body.beforeCount} → ${body.afterCount} (base DB r${body.revision} unchanged)`;
      state = { ...state, simulationNote: note };
      notify();
      return note;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sync: async () => {
      if (!options.bridgeUrl) {
        notify();
        return;
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      await fetch(`${base}/rex/sync`, {
        headers: authHeaders(),
        method: "POST",
      }).catch(() => undefined);
    },
    setHostFilter: (nextFilter: string) => {
      state = {
        ...state,
        hostFilter: nextFilter.length === 0 ? "all" : nextFilter,
      };
      return notify();
    },
    switchHost: async (serverOrHostId: string, label: string | undefined) => {
      const trimmed = serverOrHostId.trim();
      if (!isValidRexServerTarget(trimmed)) {
        const errMsg = `Invalid --server target: ${serverOrHostId}`;
        state = { ...state, hostSwitchError: errMsg };
        notify();
        return { activeHostId: state.activeHostId, error: errMsg, ok: false };
      }
      if (!options.bridgeUrl) {
        const normId = normalizeRexHostId(trimmed);
        const exists = state.hosts.some((h) => h.id === normId);
        if (!canRegisterFederatedHost(state.hosts.length, exists)) {
          const errMsg = "Maximum federated host limit (16) reached";
          state = { ...state, hostSwitchError: errMsg };
          notify();
          return { activeHostId: state.activeHostId, error: errMsg, ok: false };
        }
        const nextHosts: readonly RexFederatedHostView[] = exists
          ? state.hosts.map((h) => ({ ...h, active: h.id === normId }))
          : [
              ...state.hosts.map((h) => ({ ...h, active: false })),
              {
                active: true,
                apiRevision: null,
                attentionCount: 0,
                connected: false,
                id: normId,
                label: label ?? normId,
                serverArg:
                  normId === REX_LOCAL_HOST_ID ? REX_LOCAL_HOST_ID : trimmed,
                sessionsCount: 0,
                tier: "tier1-documented",
                tileCount: 0,
              },
            ];
        state = {
          ...state,
          activeHostId: normId,
          hostSwitchError: null,
          hosts: nextHosts,
          revision: state.revision + 1,
        };
        notify();
        return { activeHostId: normId, ok: true };
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/host`, {
        body: JSON.stringify({ server: trimmed, ...(label ? { label } : {}) }),
        headers: authHeaders(),
        method: "POST",
      }).catch(() => null);
      if (!res) {
        const errMsg = "Bridge unreachable during --server switch";
        state = { ...state, hostSwitchError: errMsg };
        notify();
        return { activeHostId: state.activeHostId, error: errMsg, ok: false };
      }
      const body = (await res.json()) as {
        readonly activeHostId?: string;
        readonly attentionNeeded?: readonly RexCanvasFederatedAttentionEntry[];
        readonly error?: string;
        readonly hosts?: readonly RexFederatedHostView[];
        readonly ok?: boolean;
        readonly revision?: number;
      };
      if (!res.ok || body.ok !== true) {
        const errMsg = body.error ?? "Failed to switch Rex host";
        state = { ...state, hostSwitchError: errMsg };
        notify();
        return { activeHostId: state.activeHostId, error: errMsg, ok: false };
      }
      const nextActive = body.activeHostId ?? state.activeHostId;
      state = {
        ...state,
        activeHostId: nextActive,
        attentionNeeded: body.attentionNeeded ?? state.attentionNeeded,
        hostSwitchError: null,
        hosts: body.hosts ?? state.hosts,
        revision: body.revision ?? state.revision,
      };
      notify();
      return { activeHostId: nextActive, ok: true };
    },
    removeHost: async (hostId: string) => {
      if (hostId === REX_LOCAL_HOST_ID) {
        return;
      }
      if (!options.bridgeUrl) {
        const nextHosts = state.hosts.filter((h) => h.id !== hostId);
        const nextActive =
          state.activeHostId === hostId
            ? REX_LOCAL_HOST_ID
            : state.activeHostId;
        const nextFilter =
          state.hostFilter === hostId ? "all" : state.hostFilter;
        state = {
          ...state,
          activeHostId: nextActive,
          hostFilter: nextFilter,
          hosts: nextHosts,
        };
        notify();
        return;
      }
      const base = normalizeBridgeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/hosts/remove`, {
        body: JSON.stringify({ host_id: hostId }),
        headers: authHeaders(),
        method: "POST",
      }).catch(() => null);
      if (res && res.ok) {
        const body = (await res.json()) as {
          readonly activeHostId?: string;
          readonly hosts?: readonly RexFederatedHostView[];
          readonly revision?: number;
        };
        const nextFilter =
          state.hostFilter === hostId ? "all" : state.hostFilter;
        state = {
          ...state,
          activeHostId: body.activeHostId ?? REX_LOCAL_HOST_ID,
          hostFilter: nextFilter,
          hosts: body.hosts ?? state.hosts,
          revision: body.revision ?? state.revision,
        };
        notify();
      }
    },
  };
};
