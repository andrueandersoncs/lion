import { randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import {
  createRexClient,
  defaultRexSocketPath,
  type RexClient,
  removeRexLuaConfig,
  setupRexLuaConfig,
  verifyRexLiveContracts,
} from "./client.ts";
import {
  type RexCanvasEdgeFact,
  type RexCanvasTileFact,
  RexWorkspaceConductor,
} from "./conductor.ts";
import {
  parseServerFlagList,
  REX_LOCAL_HOST_ID,
  type RexFederatedHostView,
  splitFederatedId,
} from "./federation-kernel.ts";
import {
  createRexFederationRegistry,
  type RexHostSwitchResult,
} from "./federation-registry.ts";
import {
  applyLoopbackHttpTimeouts,
  isLoopbackHost,
  listenHttpServer,
  readBodyBounded,
  timingSafeTokenEqual,
} from "./host-http.ts";
import {
  classifyLoopbackHttpAdmission,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isSameLoopbackOrigin,
  loopbackAdmissionStatusCode,
} from "./loopback-http-kernel.ts";
import { renderLionRexLuaPlugin } from "./lua-kernel.ts";
import {
  chooseRexAttachmentTier,
  isDataFrameWithinCeiling,
  REX_CONTROL_MAX_BYTES,
  REX_DATA_MAX_BYTES,
  REX_MIRROR_PER_PANE_BYTES,
  REX_MIRROR_TOTAL_BYTES,
  REX_SUPPORTED_MAX_API_REV,
  REX_SUPPORTED_MIN_API_REV,
} from "./protocol-kernel.ts";
import {
  classifyPtyTransportState,
  extractWsAuthTokenFromSubprotocol,
  hasTerminalV1Subprotocol,
  REX_BRIDGE_PTY_FRAME_DELTA,
  REX_BRIDGE_PTY_FRAME_MODE,
  REX_BRIDGE_PTY_FRAME_SNAPSHOT,
  REX_DATA_SUBPROTOCOL,
  REX_PTY_CHUNK_MAX_BYTES,
  REX_PTY_FLUSH_INTERVAL_MS,
  REX_PTY_TARGET_LATENCY_MS,
} from "./pty-stream-kernel.ts";
import {
  computeWsAcceptKey,
  createRexControlSessionManager,
  createWsFrameDecoder,
  encodeBridgePtyFrame,
  encodeWsFrame,
  openRexDataStream,
  type RexControlSessionManager,
  type RexDataEndpoint,
  type RexDataStreamHandle,
  sanitizePtyDeltaChunk,
} from "./pty-stream-transport.ts";
import {
  capVtChunk,
  chooseVtStreamMode,
  REX_VT_BUFFER_MAX_BYTES,
  stripUnsafeOsc52,
} from "./vt-kernel.ts";

export interface RexBridgeOptions {
  readonly activeServer?: string;
  readonly authToken?: string;
  readonly client?: RexClient;
  readonly clientFactory?: (server?: string) => RexClient;
  readonly conductor?: RexWorkspaceConductor;
  readonly controlEndpoint?: RexDataEndpoint;
  readonly corsOrigins?: readonly string[];
  readonly dataEndpoint?: RexDataEndpoint;
  readonly host?: string;
  readonly port?: number;
  readonly seedDemoIfNoServer?: boolean;
  readonly servers?: readonly string[];
  readonly streamEvents?: boolean;
}

export interface RexBridgeHandle {
  readonly activeHostId: () => string;
  readonly authToken: string;
  readonly close: () => Promise<void>;
  readonly conductor: RexWorkspaceConductor;
  readonly host: string;
  readonly port: number;
  readonly removeHost: (hostId: string) => Promise<RexHostSwitchResult>;
  readonly switchHost: (
    serverArg: string,
    label?: string
  ) => Promise<RexHostSwitchResult>;
  readonly syncFromRex: () => Promise<{
    readonly activeHostId: string;
    readonly apiRevision: number | null;
    readonly connected: boolean;
    readonly hosts: readonly RexFederatedHostView[];
    readonly tier: "tier1-documented" | "tier2-live";
  }>;
  readonly url: string;
}

export interface RexCliActionOptions {
  readonly action: string;
  readonly bridgeUrl: string;
  readonly configPath?: string;
  readonly host: string;
  readonly port: number;
  readonly server?: string;
  readonly skipReload: boolean;
}

const BLOCK_ACTION_RE =
  /^\/rex\/block\/([^/]+)\/([^/]+)\/(format|write|focus|stream)$/;

const BLOCK_PTY_WS_RE = /^\/rex\/block\/([^/]+)\/([^/]+)\/pty$/;

const sendJson = (
  res: ServerResponse,
  status: number,
  body: unknown,
  corsOrigin?: string
): void => {
  const payload = JSON.stringify(body);
  const hdrs = {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "cross-origin-resource-policy": "same-origin",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    ...(corsOrigin === undefined
      ? {}
      : {
          "access-control-allow-headers": "authorization, content-type",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-origin": corsOrigin,
          vary: "Origin",
        }),
  };
  res.writeHead(status, hdrs);
  res.end(payload);
};

const extractToken = (req: IncomingMessage): string => {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return auth.slice("Bearer ".length).trim();
  }
  return "";
};

const rejectWsUpgrade = (
  socket: Duplex,
  status: number,
  reason: string
): void => {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

const attachPtySocketSession = async (
  socket: Duplex,
  head: Buffer,
  wsKey: string,
  sessionId: string,
  blockId: string,
  mirrorKey: string,
  connected: boolean,
  tier: "tier1-documented" | "tier2-live",
  client: RexClient,
  conductor: RexWorkspaceConductor,
  mirrorCache: Map<string, string>,
  activePtySockets: Set<Duplex>,
  dataEndpoint: RexDataEndpoint | undefined,
  controlManager: RexControlSessionManager | undefined,
  useControlWs: boolean
): Promise<void> => {
  const rawSessionId = splitFederatedId(sessionId).rawId;
  const rawBlockId = splitFederatedId(blockId).rawId;
  const acceptKey = computeWsAcceptKey(wsKey);
  socket.write(
    `${"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "}${acceptKey}${"\r\nSec-WebSocket-Protocol: "}${REX_DATA_SUBPROTOCOL}${"\r\n\r\n"}`
  );
  activePtySockets.add(socket);
  let closed = false;
  let upstream = null as RexDataStreamHandle | null;
  const sendPtyFrame = (frameType: number, payloadUtf8: string) => {
    if (closed || socket.destroyed) {
      return;
    }
    try {
      socket.write(
        encodeWsFrame(2, encodeBridgePtyFrame(frameType, payloadUtf8), false)
      );
    } catch (_err) {}
  };
  const pushSnapshotOnce = async () => {
    let screen = mirrorCache.get(mirrorKey) ?? "";
    if (connected) {
      try {
        const captured = await client.captureTerminalFormat(
          rawSessionId,
          rawBlockId,
          "vt"
        );
        screen = sanitizePtyDeltaChunk(captured);
      } catch (_err) {
        screen = sanitizePtyDeltaChunk(screen);
      }
    } else {
      screen = sanitizePtyDeltaChunk(screen);
    }
    if (screen.length > 0) {
      sendPtyFrame(REX_BRIDGE_PTY_FRAME_SNAPSHOT, screen);
    }
  };
  const cleanup = () => {
    if (closed) {
      return;
    }
    closed = true;
    upstream?.close();
    upstream = null;
    return activePtySockets.delete(socket);
  };
  const handleClientInput = async (rawJson: string) => {
    try {
      const msg = JSON.parse(rawJson) as {
        readonly approved?: boolean;
        readonly data?: string;
        readonly type?: string;
      };
      if (msg.type !== "input") {
        return;
      }
      const data = msg.data ?? "";
      const decision = await conductor.proposeWrite(
        `pty-ws-${Date.now()}`,
        blockId,
        data,
        msg.approved === true
      );
      if (!decision.allowed) {
        sendPtyFrame(
          REX_BRIDGE_PTY_FRAME_MODE,
          JSON.stringify({
            decision,
            error: "unsafe_rex_write",
            type: "write_denied",
          })
        );
        return;
      }
      if (connected) {
        await client.writeTerminal(rawSessionId, rawBlockId, data);
      } else {
        sendPtyFrame(
          REX_BRIDGE_PTY_FRAME_DELTA,
          sanitizePtyDeltaChunk(`\r\n[38;2;56;189;248m>[0m ${data.trim()}`)
        );
      }
    } catch (_err) {}
  };
  const decoder = createWsFrameDecoder(
    REX_DATA_MAX_BYTES,
    (opcode: number, payload: Buffer) => {
      if (opcode === 9) {
        socket.write(encodeWsFrame(10, payload, false));
        return;
      }
      if (opcode === 8) {
        cleanup();
        socket.end();
        return;
      }
      if (opcode === 1) {
        handleClientInput(payload.toString("utf8")).catch(() => "undefined");
      }
    },
    () => {
      cleanup();
      return socket.destroy();
    }
  );
  socket.on("data", (chunk: Buffer) => decoder.push(chunk));
  socket.on("close", cleanup);
  socket.on("error", cleanup);
  if (head.byteLength > 0) {
    decoder.push(head);
  }
  let ticketIssued = false;
  let controlAttached = false;
  let wsHandshakeOk = false;
  let fallbackReason = "";
  if (connected && tier === "tier2-live") {
    try {
      let ticket = "";
      if (useControlWs && controlManager !== undefined) {
        try {
          const ctrlRes = await controlManager.issueDataTicket(
            rawSessionId,
            rawBlockId,
            "terminal",
            REX_DATA_SUBPROTOCOL
          );
          if (
            typeof ctrlRes?.ticket === "string" &&
            (ctrlRes.ticket as string).length > 0
          ) {
            ticket = ctrlRes.ticket as string;
            controlAttached = true;
          }
        } catch (_ctrlErr) {}
      }
      if (ticket.length === 0) {
        const ticketRes = (await client.callApi("data.connect", {
          block_id: rawBlockId,
          data_ref_id: "terminal",
          session_id: rawSessionId,
          subprotocol: REX_DATA_SUBPROTOCOL,
        })) as { readonly ticket?: string };
        ticket =
          typeof ticketRes?.ticket === "string"
            ? (ticketRes.ticket as string)
            : "";
      }
      ticketIssued = ticket.length > 0;
      if (ticketIssued) {
        const endpoint = dataEndpoint ?? { socketPath: defaultRexSocketPath() };
        upstream = await openRexDataStream({
          endpoint,
          flushIntervalMs: REX_PTY_FLUSH_INTERVAL_MS,
          onChunk: (chunk: string) =>
            sendPtyFrame(REX_BRIDGE_PTY_FRAME_DELTA, chunk),
          onClose: (reason: string) => {
            if (!closed) {
              sendPtyFrame(
                REX_BRIDGE_PTY_FRAME_MODE,
                JSON.stringify({
                  block_id: blockId,
                  mode: "tier1-vt-snapshot",
                  reason,
                  session_id: sessionId,
                  tier: "tier1-documented",
                  transport: "sse-vt-snapshot",
                  type: "mode",
                })
              );
            }
          },
          onGhosttySnapshot: () => pushSnapshotOnce().catch(() => "undefined"),
          subprotocol: REX_DATA_SUBPROTOCOL,
          ticket,
        });
        wsHandshakeOk = true;
      }
    } catch (err) {
      wsHandshakeOk = false;
      fallbackReason = err instanceof Error ? err.message : String(err);
    }
  }
  const transport = classifyPtyTransportState(
    connected,
    tier,
    ticketIssued,
    wsHandshakeOk,
    wsHandshakeOk
  );
  const mode = chooseVtStreamMode(connected, tier, ticketIssued, wsHandshakeOk);
  sendPtyFrame(
    REX_BRIDGE_PTY_FRAME_MODE,
    JSON.stringify({
      block_id: blockId,
      chunkCapBytes: REX_PTY_CHUNK_MAX_BYTES,
      flushIntervalMs: REX_PTY_FLUSH_INTERVAL_MS,
      mode,
      reason: fallbackReason,
      session_id: sessionId,
      targetLatencyMs: REX_PTY_TARGET_LATENCY_MS,
      ticketIssued,
      tier,
      transport,
      type: "mode",
      controlAttached,
    })
  );
  if (transport !== "binary-pty-live") {
    await pushSnapshotOnce();
  }
};

export const startRexBridge = async (
  options: RexBridgeOptions = {}
): Promise<RexBridgeHandle> => {
  const host = options.host ?? "127.0.0.1";
  if (!isLoopbackHost(host)) {
    throw new Error(
      `Refusing to bind Rex bridge on non-loopback host "${host}". Use Tailscale Serve or an SSH tunnel in front of 127.0.0.1.`
    );
  }
  const port = options.port ?? 0;
  const authToken = options.authToken ?? randomBytes(24).toString("base64url");
  const conductor = options.conductor ?? (await RexWorkspaceConductor.create());
  const sseClients = new Set<ServerResponse>();
  const activePtySockets = new Set<Duplex>();
  const controlEndpoint = options.controlEndpoint ??
    options.dataEndpoint ?? { socketPath: defaultRexSocketPath() };
  const controlManager = createRexControlSessionManager({
    endpoint: controlEndpoint,
  });
  const mirrorCache = new Map<string, string>();
  let mirrorTotalBytes = 0;
  let lastApiRev = null as number | null;
  let lastConnected = false;
  let lastTier = "tier1-documented" as "tier1-documented" | "tier2-live";
  let triggerBroadcast = (() => undefined) as () => void;
  const cacheMirror = (key: string, text: string) => {
    let bounded = text;
    if (Buffer.byteLength(bounded, "utf8") > REX_MIRROR_PER_PANE_BYTES) {
      bounded = bounded.slice(0 - REX_MIRROR_PER_PANE_BYTES);
    }
    const nextBytes = Buffer.byteLength(bounded, "utf8");
    if (!isDataFrameWithinCeiling(nextBytes)) {
      bounded = bounded.slice(0 - REX_DATA_MAX_BYTES);
    }
    const prev = mirrorCache.get(key);
    if (prev !== undefined) {
      mirrorTotalBytes -= Buffer.byteLength(prev, "utf8");
    }
    while (
      mirrorCache.size > 0 &&
      mirrorTotalBytes + Buffer.byteLength(bounded, "utf8") >
        REX_MIRROR_TOTAL_BYTES
    ) {
      const oldestKey = mirrorCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      const oldestVal = mirrorCache.get(oldestKey) ?? "";
      mirrorCache.delete(oldestKey);
      mirrorTotalBytes -= Buffer.byteLength(oldestVal, "utf8");
    }
    mirrorCache.set(key, bounded);
    mirrorTotalBytes += Buffer.byteLength(bounded, "utf8");
    return bounded;
  };
  const federation = createRexFederationRegistry({
    cacheMirror,
    conductor,
    onEvent: () => triggerBroadcast(),
    ...(options.activeServer ? { activeServer: options.activeServer } : {}),
    ...(options.client ? { client: options.client } : {}),
    ...(options.clientFactory ? { clientFactory: options.clientFactory } : {}),
    ...(options.dataEndpoint ? { dataEndpoint: options.dataEndpoint } : {}),
    ...(options.seedDemoIfNoServer ? { seedDemoIfNoServer: true } : {}),
    ...(options.servers ? { servers: options.servers } : {}),
    ...(options.streamEvents ? { streamEvents: true } : {}),
  });
  const buildStatePayload = async () => {
    const state = await conductor.getCanvasState();
    return {
      ...state,
      activeHostId: federation.getActiveHostId(),
      apiRevision: lastApiRev,
      connected: lastConnected,
      hosts: federation.getHostViews(state),
      mirrors: Object.fromEntries(mirrorCache),
      tier: lastTier,
    };
  };
  const broadcastState = async () => {
    if (sseClients.size === 0) {
      return;
    }
    const payload = await buildStatePayload();
    const frame = `event: state\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      res.write(frame);
    }
  };
  triggerBroadcast = () => broadcastState().catch(() => undefined);
  const syncFromRex = async () => {
    const summary = await federation.syncAllHosts();
    lastApiRev = summary.apiRevision;
    lastConnected = summary.connected;
    lastTier = summary.tier;
    await broadcastState();
    return summary;
  };
  const switchHost = async (serverArg: string, label: string | undefined) => {
    const res = await federation.registerAndSwitchHost(serverArg, label);
    if (res.ok && res.host) {
      lastApiRev = res.host.apiRevision;
      lastConnected = res.host.connected;
      lastTier = res.host.tier;
    }
    await broadcastState();
    return res;
  };
  const removeHost = async (hostId: string) => {
    const res = await federation.removeHost(hostId);
    await broadcastState();
    return res;
  };
  await syncFromRex();
  const handleBlockStream = async (
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string,
    blockId: string,
    mirrorKey: string
  ) => {
    const target = federation.resolveBlockTarget(sessionId, blockId);
    let effectiveTier = target.tier;
    let ticketIssued = false;
    if (effectiveTier === "tier2-live" && target.connected) {
      try {
        const useControlForTarget =
          target.hostId === REX_LOCAL_HOST_ID ||
          options.controlEndpoint !== undefined ||
          options.dataEndpoint !== undefined;
        if (useControlForTarget) {
          try {
            const ctrlRes = await controlManager.issueDataTicket(
              target.rawSessionId,
              target.rawBlockId,
              "terminal",
              REX_DATA_SUBPROTOCOL
            );
            ticketIssued =
              typeof ctrlRes?.ticket === "string" &&
              (ctrlRes.ticket as string).length > 0;
          } catch (_ctrlErr) {}
        }
        if (!ticketIssued) {
          const ticketRes = (await target.client.callApi("data.connect", {
            block_id: target.rawBlockId,
            data_ref_id: "terminal",
            session_id: target.rawSessionId,
            subprotocol: "rex.data.terminal.v1",
          })) as { readonly ticket?: string };
          ticketIssued = typeof ticketRes?.ticket === "string";
        }
      } catch (_err) {
        effectiveTier = "tier1-documented";
      }
    }
    res.writeHead(200, {
      "cache-control": "no-cache",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    const pushSnapshot = async () => {
      let screen = mirrorCache.get(mirrorKey) ?? "";
      let hasVtPayload = false;
      if (target.connected) {
        try {
          const captured = await target.client.captureTerminalFormat(
            target.rawSessionId,
            target.rawBlockId,
            "vt"
          );
          screen = cacheMirror(
            mirrorKey,
            capVtChunk(stripUnsafeOsc52(captured), REX_VT_BUFFER_MAX_BYTES)
          );
          hasVtPayload = true;
        } catch (_err) {
          try {
            const fallback = await target.client.captureTerminalFormat(
              target.rawSessionId,
              target.rawBlockId,
              "text"
            );
            screen = cacheMirror(
              mirrorKey,
              capVtChunk(stripUnsafeOsc52(fallback), REX_VT_BUFFER_MAX_BYTES)
            );
          } catch (_err2) {
            effectiveTier = "tier1-documented";
          }
        }
      } else {
        screen = capVtChunk(stripUnsafeOsc52(screen), REX_VT_BUFFER_MAX_BYTES);
      }
      const mode = chooseVtStreamMode(
        target.connected,
        effectiveTier,
        ticketIssued,
        hasVtPayload
      );
      return res.write(
        `event: frame\ndata: ${JSON.stringify({ block_id: blockId, format: "vt", host_id: target.hostId, mode, screen, session_id: sessionId, ticketIssued, tier: effectiveTier })}\n\n`
      );
    };
    await pushSnapshot();
    const timer = setInterval(
      () => pushSnapshot().catch(() => undefined),
      1000
    );
    return req.on("close", () => clearInterval(timer));
  };
  const handleBlockFormat = async (
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string,
    blockId: string,
    mirrorKey: string
  ) => {
    const target = federation.resolveBlockTarget(sessionId, blockId);
    const reqUrl = new URL(req.url ?? "/", `http://${host}`);
    const fmtParam = reqUrl.searchParams.get("format");
    const requestedFormat = fmtParam === "vt" ? "vt" : "text";
    let screen = mirrorCache.get(mirrorKey) ?? "";
    let hasVtPayload = false;
    if (target.connected) {
      try {
        const captured = await target.client.captureTerminalFormat(
          target.rawSessionId,
          target.rawBlockId,
          requestedFormat
        );
        screen = cacheMirror(
          mirrorKey,
          capVtChunk(stripUnsafeOsc52(captured), REX_VT_BUFFER_MAX_BYTES)
        );
        hasVtPayload = requestedFormat === "vt";
      } catch (_err) {}
    } else {
      screen = capVtChunk(stripUnsafeOsc52(screen), REX_VT_BUFFER_MAX_BYTES);
    }
    return sendJson(res, 200, {
      block_id: blockId,
      format: requestedFormat,
      host_id: target.hostId,
      mode: chooseVtStreamMode(
        target.connected,
        target.tier,
        false,
        hasVtPayload
      ),
      ok: true,
      screen,
      session_id: sessionId,
      tier: target.tier,
    });
  };
  const handleBlockWrite = async (
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string,
    blockId: string,
    mirrorKey: string
  ) => {
    const target = federation.resolveBlockTarget(sessionId, blockId);
    const body = JSON.parse(await readBodyBounded(req, REX_DATA_MAX_BYTES)) as {
      readonly approved?: boolean;
      readonly data?: string;
    };
    const data = body.data ?? "";
    const decision = await conductor.proposeWrite(
      `bridge-${Date.now()}`,
      blockId,
      data,
      body.approved === true
    );
    if (!decision.allowed) {
      sendJson(res, 403, {
        decision,
        error: "unsafe_rex_write",
        host_id: target.hostId,
        ok: false,
      });
      return;
    }
    if (target.connected) {
      await target.client.writeTerminal(
        target.rawSessionId,
        target.rawBlockId,
        data
      );
    } else {
      const prev = mirrorCache.get(mirrorKey) ?? "";
      cacheMirror(mirrorKey, `${prev}\n> ${data.trim()}`);
    }
    await broadcastState();
    return sendJson(res, 200, { decision, host_id: target.hostId, ok: true });
  };
  const handleBlockAction = async (
    req: IncomingMessage,
    res: ServerResponse,
    match: RegExpMatchArray
  ) => {
    const sessionId = decodeURIComponent(match[1] ?? "");
    const blockId = decodeURIComponent(match[2] ?? "");
    const action = match[3];
    const mirrorKey = `${sessionId}/${blockId}`;
    if (action === "format" && req.method === "GET") {
      await handleBlockFormat(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
    if (action === "stream" && req.method === "GET") {
      await handleBlockStream(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
    if (action === "write" && req.method === "POST") {
      await handleBlockWrite(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
    if (action === "focus" && req.method === "POST") {
      const target = federation.resolveBlockTarget(sessionId, blockId);
      if (target.connected) {
        await target.client.focusBlock(target.rawSessionId, target.rawBlockId);
      }
      sendJson(res, 200, { block_id: blockId, focused: true, ok: true });
      return true;
    }
    return false;
  };
  const handleSimulateApproval = async (
    req: IncomingMessage,
    res: ServerResponse
  ) => {
    const body = JSON.parse(
      await readBodyBounded(req, REX_CONTROL_MAX_BYTES)
    ) as { readonly block_id?: string };
    const beforeQueue = await conductor.getAttentionQueue();
    const targetBlockId = body.block_id ?? beforeQueue[0]?.block_id ?? "";
    const afterQueue = targetBlockId
      ? await conductor.simulateApproval(targetBlockId)
      : beforeQueue;
    return sendJson(res, 200, {
      afterCount: afterQueue.length,
      afterQueue,
      beforeCount: beforeQueue.length,
      block_id: targetBlockId,
      ok: true,
      revision: conductor.journal.revision,
    });
  };
  const handleLayoutPost = async (
    req: IncomingMessage,
    res: ServerResponse
  ) => {
    const body = JSON.parse(
      await readBodyBounded(req, REX_CONTROL_MAX_BYTES)
    ) as {
      readonly edges?: readonly RexCanvasEdgeFact[];
      readonly tiles?: readonly RexCanvasTileFact[];
    };
    for (const tile of body.tiles ?? []) {
      await conductor.upsertCanvasTile(tile);
    }
    for (const edge of body.edges ?? []) {
      await conductor.upsertCanvasEdge(edge);
    }
    await broadcastState();
    const state = await conductor.getCanvasState();
    return sendJson(res, 200, { ok: true, revision: state.revision });
  };
  const handleCallbackPost = async (
    req: IncomingMessage,
    res: ServerResponse
  ) => {
    const body = JSON.parse(
      await readBodyBounded(req, REX_CONTROL_MAX_BYTES)
    ) as {
      readonly block_id?: string;
      readonly payload?: unknown;
      readonly session_id?: string;
      readonly source?: string;
    };
    const blockId = body.block_id ?? process.env.REX_BLOCK ?? "";
    const seq = await conductor.recordCallback({
      blockId,
      payload: body.payload ?? {},
      sessionId: body.session_id ?? "",
      source: body.source ?? "lion-ui",
    });
    await broadcastState();
    return sendJson(res, 200, { block_id: blockId, ok: true, seq });
  };
  const handleEventsSse = async (req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(200, {
      "cache-control": "no-cache",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    sseClients.add(res);
    res.write(
      `event: state\ndata: ${JSON.stringify(await buildStatePayload())}\n\n`
    );
    return req.on("close", () => {
      return sseClients.delete(res);
    });
  };
  const handleHostSwitchPost = async (
    req: IncomingMessage,
    res: ServerResponse
  ) => {
    const body = JSON.parse(
      await readBodyBounded(req, REX_CONTROL_MAX_BYTES)
    ) as {
      readonly host_id?: string;
      readonly label?: string;
      readonly server?: string;
    };
    const targetServer = body.server ?? body.host_id ?? "";
    const result = await switchHost(targetServer, body.label);
    const state = await conductor.getCanvasState();
    return sendJson(res, result.ok ? 200 : 400, {
      ...result,
      attentionNeeded: state.attentionNeeded,
      revision: state.revision,
    });
  };
  const handleHostRemovePost = async (
    req: IncomingMessage,
    res: ServerResponse
  ) => {
    const body = JSON.parse(
      await readBodyBounded(req, REX_CONTROL_MAX_BYTES)
    ) as { readonly host_id?: string };
    const result = await removeHost(body.host_id ?? "");
    const state = await conductor.getCanvasState();
    return sendJson(res, result.ok ? 200 : 400, {
      ...result,
      attentionNeeded: state.attentionNeeded,
      revision: state.revision,
    });
  };
  const dispatchAuthedRoute = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string
  ) => {
    const routeKey = `${req.method ?? "GET"} ${pathname}`;
    if (routeKey === "GET /rex/hosts") {
      const st = await conductor.getCanvasState();
      sendJson(res, 200, {
        activeHostId: federation.getActiveHostId(),
        attentionNeeded: st.attentionNeeded,
        hosts: federation.getHostViews(st),
        ok: true,
        revision: st.revision,
      });
      return;
    }
    if (
      routeKey === "POST /rex/host" ||
      routeKey === "POST /rex/hosts/select"
    ) {
      await handleHostSwitchPost(req, res);
      return;
    }
    if (routeKey === "POST /rex/hosts/remove") {
      await handleHostRemovePost(req, res);
      return;
    }
    if (routeKey === "GET /rex/state") {
      sendJson(res, 200, await buildStatePayload());
      return;
    }
    if (routeKey === "POST /rex/sync") {
      sendJson(res, 200, { ok: true, ...(await syncFromRex()) });
      return;
    }
    if (routeKey === "POST /rex/simulate-approval") {
      await handleSimulateApproval(req, res);
      return;
    }
    if (routeKey === "GET /rex/events") {
      await handleEventsSse(req, res);
      return;
    }
    if (routeKey === "POST /rex/layout") {
      await handleLayoutPost(req, res);
      return;
    }
    if (routeKey === "POST /rex/callback") {
      await handleCallbackPost(req, res);
      return;
    }
    const blockMatch = pathname.match(BLOCK_ACTION_RE);
    if (blockMatch && (await handleBlockAction(req, res, blockMatch))) {
      return;
    }
    return sendJson(res, 404, { error: "not_found", ok: false });
  };
  let boundPort: number = port;
  const allowedCors = options.corsOrigins ?? [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    const pathname = url.pathname;
    const hostHdr =
      typeof req.headers.host === "string" ? req.headers.host : "";
    const originHdr =
      typeof req.headers.origin === "string" ? req.headers.origin : "";
    const secFetchSite =
      typeof req.headers["sec-fetch-site"] === "string"
        ? (req.headers["sec-fetch-site"] as string)
        : "";
    const hostOk = isExactLoopbackHostHeader(hostHdr, boundPort);
    const crossSite = isCrossSiteFetchMetadata(secFetchSite);
    const hasOrigin = originHdr.trim().length > 0;
    const originSame = hasOrigin && isSameLoopbackOrigin(originHdr, boundPort);
    const originAllowedCors =
      hasOrigin && isAllowedCorsOrigin(originHdr, allowedCors);
    const corsOrigin = originAllowedCors ? originHdr : undefined;
    const isPreflight = req.method === "OPTIONS";
    const isHealth = pathname === "/rex/health" && req.method === "GET";
    const requireAuth = !(isPreflight || isHealth);
    const tokenOk = requireAuth
      ? timingSafeTokenEqual(authToken, extractToken(req))
      : true;
    const verdict = classifyLoopbackHttpAdmission(
      hostOk,
      crossSite,
      hasOrigin,
      originSame,
      originAllowedCors,
      requireAuth,
      tokenOk
    );
    if (verdict !== "admit") {
      sendJson(
        res,
        loopbackAdmissionStatusCode(verdict),
        { error: verdict, ok: false },
        corsOrigin
      );
      return;
    }
    if (corsOrigin !== undefined) {
      res.setHeader("access-control-allow-origin", corsOrigin);
      res.setHeader(
        "access-control-allow-headers",
        "authorization, content-type"
      );
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("vary", "Origin");
    }
    if (isPreflight) {
      sendJson(res, 204, {}, corsOrigin);
      return;
    }
    if (isHealth) {
      const state = await conductor.getCanvasState();
      sendJson(
        res,
        200,
        {
          apiRevision: lastApiRev,
          blocksCount: state.blocks.length,
          connected: lastConnected,
          ok: true,
          revision: state.revision,
          sessionsCount: state.sessions.length,
          tier: lastTier,
        },
        corsOrigin
      );
      return;
    }
    try {
      await dispatchAuthedRoute(req, res, pathname);
    } catch (error) {
      sendJson(
        res,
        400,
        {
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        },
        corsOrigin
      );
    }
  });
  applyLoopbackHttpTimeouts(server);
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    const pathname = url.pathname;
    const hostHdr =
      typeof req.headers.host === "string" ? req.headers.host : "";
    const originHdr =
      typeof req.headers.origin === "string" ? req.headers.origin : "";
    const rawSecFetch = req.headers["sec-fetch-site"];
    const secFetchSite = typeof rawSecFetch === "string" ? rawSecFetch : "";
    const rawWsProto = req.headers["sec-websocket-protocol"];
    const wsProtoHdr = typeof rawWsProto === "string" ? rawWsProto : "";
    const rawWsKey = req.headers["sec-websocket-key"];
    const wsKey = typeof rawWsKey === "string" ? rawWsKey : "";
    const hostOk = isExactLoopbackHostHeader(hostHdr, boundPort);
    const crossSite = isCrossSiteFetchMetadata(secFetchSite);
    const hasOrigin = originHdr.trim().length > 0;
    const originSame = hasOrigin && isSameLoopbackOrigin(originHdr, boundPort);
    const originAllowedCors =
      hasOrigin && isAllowedCorsOrigin(originHdr, allowedCors);
    const bearerTok = extractToken(req);
    const subprotoTok = extractWsAuthTokenFromSubprotocol(wsProtoHdr);
    const presentedTok = bearerTok.length > 0 ? bearerTok : subprotoTok;
    const tokenOk = timingSafeTokenEqual(authToken, presentedTok);
    const verdict = classifyLoopbackHttpAdmission(
      hostOk,
      crossSite,
      hasOrigin,
      originSame,
      originAllowedCors,
      true,
      tokenOk
    );
    if (verdict !== "admit") {
      rejectWsUpgrade(socket, loopbackAdmissionStatusCode(verdict), verdict);
      return;
    }
    const ptyMatch = pathname.match(BLOCK_PTY_WS_RE);
    if (ptyMatch === null) {
      rejectWsUpgrade(socket, 404, "Not Found");
      return;
    }
    if (wsKey.length === 0 || !hasTerminalV1Subprotocol(wsProtoHdr)) {
      rejectWsUpgrade(socket, 400, "Bad Request");
      return;
    }
    const sessionId = decodeURIComponent(ptyMatch[1] ?? "");
    const blockId = decodeURIComponent(ptyMatch[2] ?? "");
    const mirrorKey = `${sessionId}/${blockId}`;
    const target = federation.resolveBlockTarget(sessionId, blockId);
    return attachPtySocketSession(
      socket,
      head,
      wsKey,
      sessionId,
      blockId,
      mirrorKey,
      target.connected,
      target.tier,
      target.client,
      conductor,
      mirrorCache,
      activePtySockets,
      options.dataEndpoint,
      controlManager,
      target.hostId === REX_LOCAL_HOST_ID ||
        options.controlEndpoint !== undefined ||
        options.dataEndpoint !== undefined
    ).catch(() => socket.destroy());
  });
  await listenHttpServer(server, port, host);
  const address = server.address() as AddressInfo;
  boundPort = address.port;
  return {
    authToken,
    close: async () => {
      federation.dispose();
      controlManager.close();
      for (const res of sseClients) {
        res.end();
      }
      sseClients.clear();
      for (const sock of activePtySockets) {
        sock.destroy();
      }
      activePtySockets.clear();
      return await new Promise<void>((resolve) =>
        server.close(() => resolve())
      );
    },
    conductor,
    host,
    port: boundPort,
    syncFromRex,
    url: `http://${host}:${boundPort}`,
    activeHostId: federation.getActiveHostId,
    removeHost,
    switchHost,
  };
};

const optStr = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;

const execRexStatusTool = async (
  serverArg: string | undefined,
  rexBlockEnv: string | undefined
): Promise<unknown> => {
  const client = createRexClient({
    autostart: false,
    ...(serverArg ? { server: serverArg } : {}),
  });
  const ver = await client.version();
  let sessions = [] as unknown;
  let connected = false;
  try {
    sessions = await client.listSessions();
    connected = true;
  } catch (_err) {
    connected = false;
  }
  return {
    apiRevision: ver.apiRevision,
    binary: client.binary,
    connected,
    env: {
      REX_BLOCK: rexBlockEnv ?? null,
      REX_SERVER: process.env.REX_SERVER ?? null,
    },
    sessions,
    tier: chooseRexAttachmentTier(
      ver.apiRevision ?? -1,
      false,
      REX_SUPPORTED_MIN_API_REV,
      REX_SUPPORTED_MAX_API_REV
    ),
    versionBanner: ver.banner,
  };
};

const execRexAttentionTool = async (
  serverArg: string | undefined,
  rexBlockEnv: string | undefined
): Promise<unknown> => {
  const conductor = await RexWorkspaceConductor.create();
  const client = createRexClient({
    autostart: false,
    ...(serverArg ? { server: serverArg } : {}),
  });
  let connected = false;
  try {
    const raw = (await client.listSessions()) as unknown;
    const list = Array.isArray(raw)
      ? (raw as readonly Record<string, unknown>[])
      : ((
          raw as {
            readonly sessions?: readonly Record<string, unknown>[];
          } | null
        )?.sessions ?? []);
    connected = true;
    for (const s of list) {
      const id = String(s.id ?? s.name ?? "default");
      await conductor.upsertSession({
        host: String(s.host ?? serverArg ?? "local"),
        id,
        label: String(s.label ?? s.name ?? id),
      });
    }
  } catch (_err) {
    connected = false;
  }
  return {
    attentionQueue: await conductor.getAttentionQueue(),
    connected,
    rexBlock: rexBlockEnv ?? null,
  };
};

const execRexProposeWriteTool = async (
  args: Readonly<Record<string, unknown>>,
  rexBlockEnv: string | undefined
): Promise<unknown> => {
  const blockId = optStr(args.blockId) ?? rexBlockEnv ?? "";
  const sessionId = optStr(args.sessionId) ?? "default";
  const data = typeof args.data === "string" ? args.data : "";
  const owner = args.owner === "lion" ? "lion" : "user";
  const proc = optStr(args.process) ?? "zsh";
  const conductor = await RexWorkspaceConductor.create();
  await conductor.upsertSession({
    host: process.env.REX_SERVER ?? "local",
    id: sessionId,
    label: sessionId,
  });
  const targetBlock = blockId || "unknown-block";
  await conductor.upsertBlock({
    id: targetBlock,
    kind: "terminal",
    label: targetBlock,
    msg: "",
    owner,
    process: proc,
    pwd: process.cwd(),
    session_id: sessionId,
    status: "idle",
    window_id: "default",
  });
  const decision = await conductor.proposeWrite(
    `mcp-write-${Date.now()}`,
    targetBlock,
    data,
    args.userApproved === true
  );
  let sent = false;
  if (args.execute === true && decision.allowed && blockId.length > 0) {
    const client = createRexClient({ autostart: false });
    await client.writeTerminal(sessionId, blockId, data);
    sent = true;
  }
  return { ...decision, rexBlock: rexBlockEnv ?? null, sent };
};

export const executeRexMcpTool = (
  name: string,
  args: Readonly<Record<string, unknown>>,
  rexBlockEnv: string | undefined = process.env.REX_BLOCK
): Promise<unknown> => {
  const serverArg = optStr(args.server);
  if (name === "lion_rex_status") {
    return execRexStatusTool(serverArg, rexBlockEnv);
  }
  if (name === "lion_rex_attention") {
    return execRexAttentionTool(serverArg, rexBlockEnv);
  }
  return execRexProposeWriteTool(args, rexBlockEnv);
};

export const runRexCliAction = async (
  opts: RexCliActionOptions
): Promise<{ readonly keepAlive?: boolean; readonly output: string }> => {
  if (opts.action === "lua") {
    return { output: renderLionRexLuaPlugin("lion", opts.bridgeUrl) };
  }
  if (opts.action === "setup") {
    const res = await setupRexLuaConfig({
      bridgeUrl: opts.bridgeUrl,
      ...(opts.configPath ? { configPath: opts.configPath } : {}),
      skipReload: opts.skipReload,
    });
    return { output: JSON.stringify(res, null, 2) };
  }
  if (opts.action === "remove") {
    const res = await removeRexLuaConfig({
      ...(opts.configPath ? { configPath: opts.configPath } : {}),
    });
    return { output: JSON.stringify(res, null, 2) };
  }
  if (opts.action === "bridge") {
    const parsedServers = parseServerFlagList(opts.server);
    const activeServer = parsedServers.at(-1);
    const bridge = await startRexBridge({
      host: opts.host,
      port: opts.port,
      seedDemoIfNoServer: true,
      streamEvents: true,
      ...(activeServer !== undefined && parsedServers.length > 0
        ? {
            activeServer,
            servers: parsedServers,
          }
        : {}),
    });
    return {
      keepAlive: true,
      output: JSON.stringify(
        {
          activeHostId: bridge.activeHostId(),
          authToken: bridge.authToken,
          servers: parsedServers,
          url: bridge.url,
        },
        null,
        2
      ),
    };
  }
  if (opts.action === "status") {
    const status = await executeRexMcpTool(
      "lion_rex_status",
      opts.server ? { server: opts.server } : {}
    );
    return {
      output: JSON.stringify(
        {
          ...(status as Record<string, unknown>),
          env: {
            ...((status as { readonly env?: Record<string, unknown> }).env ??
              {}),
            BROWSER: process.env.BROWSER ?? null,
            OSC7577_TOKEN_SET: Boolean(process.env.OSC7577_TOKEN),
          },
        },
        null,
        2
      ),
    };
  }
  if (opts.action === "verify-contracts") {
    const report = await verifyRexLiveContracts(
      createRexClient({ ...(opts.server ? { server: opts.server } : {}) })
    );
    return { output: JSON.stringify(report, null, 2) };
  }
  throw new Error(
    `Unknown lion rex action "${opts.action}". Expected: status, setup, remove, lua, bridge, or verify-contracts.`
  );
};
