// Generated from specs/rex/bridge.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/rex/src/bridge.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { createRexClient, defaultRexSocketPath, removeRexLuaConfig, type RexClient, setupRexLuaConfig, verifyRexLiveContracts, verifyRexSocketOwnership } from "./client.ts";
import { type RexCanvasEdgeFact, type RexCanvasTileFact, RexWorkspaceConductor } from "./conductor.ts";
import { streamRexEvents } from "./events.ts";
import { classifyLoopbackHttpAdmission, isAllowedCorsOrigin, isCrossSiteFetchMetadata, isExactLoopbackHostHeader, isSameLoopbackOrigin, LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS, loopbackAdmissionStatusCode } from "./loopback-http-kernel.ts";
import { renderLionRexLuaPlugin } from "./lua-kernel.ts";
import { chooseRexAttachmentTier, isControlFrameWithinCeiling, isDataFrameWithinCeiling, REX_CONTROL_MAX_BYTES, REX_DATA_MAX_BYTES, REX_MIRROR_PER_PANE_BYTES, REX_MIRROR_TOTAL_BYTES, REX_SUPPORTED_MAX_API_REV, REX_SUPPORTED_MIN_API_REV } from "./protocol-kernel.ts";
import { capVtChunk, chooseVtStreamMode, REX_VT_BUFFER_MAX_BYTES, stripUnsafeOsc52 } from "./vt-kernel.ts";
import { classifyPtyTransportState, extractWsAuthTokenFromSubprotocol, hasTerminalV1Subprotocol, REX_BRIDGE_PTY_FRAME_DELTA, REX_BRIDGE_PTY_FRAME_MODE, REX_BRIDGE_PTY_FRAME_SNAPSHOT, REX_DATA_SUBPROTOCOL, REX_PTY_CHUNK_MAX_BYTES, REX_PTY_FLUSH_INTERVAL_MS, REX_PTY_TARGET_LATENCY_MS } from "./pty-stream-kernel.ts";
import { computeWsAcceptKey, createWsFrameDecoder, encodeBridgePtyFrame, encodeWsFrame, openRexDataStream, type RexDataEndpoint, type RexDataStreamHandle, sanitizePtyDeltaChunk } from "./pty-stream-transport.ts";

export interface RexBridgeOptions {
  readonly authToken?: string;
  readonly client?: RexClient;
  readonly conductor?: RexWorkspaceConductor;
  readonly corsOrigins?: readonly string[];
  readonly dataEndpoint?: RexDataEndpoint;
  readonly host?: string;
  readonly port?: number;
  readonly seedDemoIfNoServer?: boolean;
  readonly streamEvents?: boolean;
}

export interface RexBridgeHandle {
  readonly authToken: string;
  readonly close: () => Promise<void>;
  readonly conductor: RexWorkspaceConductor;
  readonly host: string;
  readonly port: number;
  readonly syncFromRex: () => Promise<{
    readonly apiRevision: number | null;
    readonly connected: boolean;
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

const BLOCK_ACTION_RE = /^\/rex\/block\/([^/]+)\/([^/]+)\/(format|write|focus|stream)$/;

const BLOCK_PTY_WS_RE = /^\/rex\/block\/([^/]+)\/([^/]+)\/pty$/;

export const listenHttpServer = (server: Server, port: number, host: string): Promise<void> =>
  new Promise<void>(((resolve, reject) => {
  server.once("error", reject);
  return server.listen(port, host, (() => resolve()));
}));

const isLocalBindHost = (host: string): boolean =>
  ((host === "127.0.0.1") || (host === "::1")) || (host === "localhost");

const readBodyBounded = async (req: IncomingMessage, maxBytes: number): Promise<string> =>
  new Promise(((resolve, reject) => {
  const chunks = [] as Buffer[];
  let total = 0;
  req.on("data", ((chunk: Buffer) => {
  total += chunk.byteLength;
  if ((total > maxBytes) || !(isControlFrameWithinCeiling(total))) {
    {
      reject(new Error(`Request body exceeded ${maxBytes} byte ceiling`));
      req.destroy();
      return;
    }
  }
  return chunks.push(chunk);
}));
  req.on("end", (() => resolve((Buffer.concat(chunks)).toString("utf8"))));
  return req.on("error", reject);
}));

const sendJson = (res: ServerResponse, status: number, body: unknown, corsOrigin?: string): void => {
  const payload = JSON.stringify(body);
  const hdrs = { "cache-control": "no-store", "content-type": "application/json; charset=utf-8", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-frame-options": "DENY", ...((corsOrigin !== undefined ? { "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-origin": corsOrigin, "vary": "Origin" } : {  })) };
  res.writeHead(status, hdrs);
  res.end(payload);
};

const tokensMatch = (expected: string, actual: string): boolean => {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return (a.byteLength === b.byteLength) && timingSafeEqual(a, b);
};

const extractToken = (req: IncomingMessage): string => {
  const auth = req.headers.authorization;
  if (((typeof auth) === "string") && auth.startsWith("Bearer ")) {
    {
      return (auth.slice(("Bearer ").length)).trim();
    }
  }
  return "";
};

const rejectWsUpgrade = (socket: Duplex, status: number, reason: string): void => {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

const resolveDataEndpointOk = (endpoint: RexDataEndpoint | undefined): boolean => {
  if ((endpoint !== undefined) && (endpoint.port !== undefined) && (endpoint.port > 0)) {
    return true;
  }
  if ((endpoint !== undefined) && (endpoint.socketPath !== undefined) && (endpoint.socketPath.length > 0)) {
    return verifyRexSocketOwnership(endpoint.socketPath);
  }
  return verifyRexSocketOwnership(defaultRexSocketPath());
};

const attachPtySocketSession = async (socket: Duplex, head: Buffer, wsKey: string, sessionId: string, blockId: string, mirrorKey: string, connected: boolean, tier: "tier1-documented" | "tier2-live", client: RexClient, conductor: RexWorkspaceConductor, mirrorCache: Map<string, string>, activePtySockets: Set<Duplex>, dataEndpoint: RexDataEndpoint | undefined): Promise<void> => {
  const acceptKey = computeWsAcceptKey(wsKey);
  socket.write(`${"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "}${acceptKey}${"\r\nSec-WebSocket-Protocol: "}${REX_DATA_SUBPROTOCOL}${"\r\n\r\n"}`);
  activePtySockets.add(socket);
  let closed = false;
  let upstream = null as RexDataStreamHandle | null;
  const sendPtyFrame = (frameType: number, payloadUtf8: string) => {
  if (closed || socket.destroyed) {
    return;
  }
  try {
    {
      socket.write(encodeWsFrame(2, encodeBridgePtyFrame(frameType, payloadUtf8), false));
    }
  } catch (_err) {
    {

    }
  }
};
  const pushSnapshotOnce = async () => {
  let screen = mirrorCache.get(mirrorKey) ?? "";
  if (connected) {
    {
      try {
        {
          const captured = await client.captureTerminalFormat(sessionId, blockId, "vt");
          screen = sanitizePtyDeltaChunk(captured);
        }
      } catch (_err) {
        {
          screen = sanitizePtyDeltaChunk(screen);
        }
      }
    }
  } else {
    {
      screen = sanitizePtyDeltaChunk(screen);
    }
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
    {
      const msg = JSON.parse(rawJson) as { readonly approved?: boolean; readonly data?: string; readonly type?: string };
      if (msg.type !== "input") {
        return;
      }
      const data = msg.data ?? "";
      const decision = await conductor.proposeWrite(`pty-ws-${Date.now()}`, blockId, data, (msg.approved === true));
      if (!(decision.allowed)) {
        {
          sendPtyFrame(REX_BRIDGE_PTY_FRAME_MODE, JSON.stringify({ decision, "error": "unsafe_rex_write", "type": "write_denied" }));
          return;
        }
      }
      if (connected) {
        {
          await client.writeTerminal(sessionId, blockId, data);
        }
      } else {
        {
          sendPtyFrame(REX_BRIDGE_PTY_FRAME_DELTA, sanitizePtyDeltaChunk(`\r\n[38;2;56;189;248m>[0m ${data.trim()}`));
        }
      }
    }
  } catch (_err) {
    {

    }
  }
};
  const decoder = createWsFrameDecoder(REX_DATA_MAX_BYTES, ((opcode: number, payload: Buffer) => {
  if (opcode === 9) {
    {
      socket.write(encodeWsFrame(10, payload, false));
      return;
    }
  }
  if (opcode === 8) {
    {
      cleanup();
      socket.end();
      return;
    }
  }
  if (opcode === 1) {
    (handleClientInput(payload.toString("utf8"))).catch((() => "undefined"));
  }
}), (() => {
  cleanup();
  return socket.destroy();
}));
  socket.on("data", ((chunk: Buffer) => decoder.push(chunk)));
  socket.on("close", cleanup);
  socket.on("error", cleanup);
  if (head.byteLength > 0) {
    decoder.push(head);
  }
  let ticketIssued = false;
  let wsHandshakeOk = false;
  let fallbackReason = "";
  if (connected && (tier === "tier2-live")) {
    {
      try {
        {
          const ticketRes = (await client.callApi("data.connect", { "block_id": blockId, "data_ref_id": "terminal", "session_id": sessionId, "subprotocol": REX_DATA_SUBPROTOCOL })) as { readonly ticket?: string };
          const ticket = (typeof ticketRes?.ticket) === "string" ? (ticketRes.ticket as string) : "";
          ticketIssued = ticket.length > 0;
          if (ticketIssued) {
            {
              const endpoint = dataEndpoint ?? { "socketPath": defaultRexSocketPath() };
              upstream = await openRexDataStream({ endpoint, "flushIntervalMs": REX_PTY_FLUSH_INTERVAL_MS, "onChunk": ((chunk: string) => sendPtyFrame(REX_BRIDGE_PTY_FRAME_DELTA, chunk)), "onClose": ((reason: string) => {
  if (!(closed)) {
    sendPtyFrame(REX_BRIDGE_PTY_FRAME_MODE, JSON.stringify({ "block_id": blockId, "mode": "tier1-vt-snapshot", reason, "session_id": sessionId, "tier": "tier1-documented", "transport": "sse-vt-snapshot", "type": "mode" }));
  }
}), "onGhosttySnapshot": (() => (pushSnapshotOnce()).catch((() => "undefined"))), "subprotocol": REX_DATA_SUBPROTOCOL, ticket });
              wsHandshakeOk = true;
            }
          }
        }
      } catch (err) {
        {
          wsHandshakeOk = false;
          fallbackReason = err instanceof Error ? err.message : String(err);
        }
      }
    }
  }
  const transport = classifyPtyTransportState(connected, tier, ticketIssued, wsHandshakeOk, wsHandshakeOk);
  const mode = chooseVtStreamMode(connected, tier, ticketIssued, wsHandshakeOk);
  sendPtyFrame(REX_BRIDGE_PTY_FRAME_MODE, JSON.stringify({ "block_id": blockId, "chunkCapBytes": REX_PTY_CHUNK_MAX_BYTES, "flushIntervalMs": REX_PTY_FLUSH_INTERVAL_MS, mode, "reason": fallbackReason, "session_id": sessionId, "targetLatencyMs": REX_PTY_TARGET_LATENCY_MS, ticketIssued, tier, transport, "type": "mode" }));
  if (transport !== "binary-pty-live") {
    await pushSnapshotOnce();
  }
};

export const startRexBridge = async (options: RexBridgeOptions = {  }): Promise<RexBridgeHandle> => {
  const host = options.host ?? "127.0.0.1";
  if (!(isLocalBindHost(host))) {
    {
      throw new Error(`Refusing to bind Rex bridge on non-loopback host "${host}". Use Tailscale Serve or an SSH tunnel in front of 127.0.0.1.`);
    }
  }
  const port = options.port ?? 0;
  const authToken = options.authToken ?? (randomBytes(24)).toString("base64url");
  const client = options.client ?? createRexClient({ "autostart": false });
  const conductor = options.conductor ?? (await RexWorkspaceConductor.create());
  const sseClients = new Set<ServerResponse>();
  const activePtySockets = new Set<Duplex>();
  const mirrorCache = new Map<string, string>();
  let mirrorTotalBytes = 0;
  let lastApiRev = null as number | null;
  let lastConnected = false;
  let lastTier = "tier1-documented" as "tier1-documented" | "tier2-live";
  const buildStatePayload = async () => {
  const state = await conductor.getCanvasState();
  return { ...(state), "apiRevision": lastApiRev, "connected": lastConnected, "mirrors": Object.fromEntries(mirrorCache), "tier": lastTier };
};
  const broadcastState = async () => {
  if (sseClients.size === 0) {
    {
      return;
    }
  }
  const payload = await buildStatePayload();
  const frame = `event: state\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    {
      res.write(frame);
    }
  }
};
  const cacheMirror = (key: string, text: string) => {
  let bounded = text;
  if (Buffer.byteLength(bounded, "utf8") > REX_MIRROR_PER_PANE_BYTES) {
    {
      bounded = bounded.slice((0 - REX_MIRROR_PER_PANE_BYTES));
    }
  }
  const nextBytes = Buffer.byteLength(bounded, "utf8");
  if (!(isDataFrameWithinCeiling(nextBytes))) {
    {
      bounded = bounded.slice((0 - REX_DATA_MAX_BYTES));
    }
  }
  const prev = mirrorCache.get(key);
  if (prev !== undefined) {
    {
      mirrorTotalBytes -= Buffer.byteLength(prev, "utf8");
    }
  }
  while ((mirrorCache.size > 0) && ((mirrorTotalBytes + Buffer.byteLength(bounded, "utf8")) > REX_MIRROR_TOTAL_BYTES)) {
    {
      const oldestKey = ((mirrorCache.keys()).next()).value;
      if (oldestKey === undefined) {
        {
          break;
        }
      }
      const oldestVal = mirrorCache.get(oldestKey) ?? "";
      mirrorCache.delete(oldestKey);
      mirrorTotalBytes -= Buffer.byteLength(oldestVal, "utf8");
    }
  }
  mirrorCache.set(key, bounded);
  mirrorTotalBytes += Buffer.byteLength(bounded, "utf8");
  return bounded;
};
  const seedDemoWorkspace = async () => {
  await conductor.upsertSession({ "host": "localhost", "id": "session:lion-demo", "label": "lion-workspace" });
  await conductor.upsertWindow({ "active": true, "id": "window:main", "label": "workspace", "session_id": "session:lion-demo" });
  await conductor.upsertBlock({ "id": "block:lion-agent-1", "kind": "none", "label": "lion-agent-worker", "msg": "Running property-based verification suite", "owner": "lion", "process": "bun", "pwd": "~/lion", "session_id": "session:lion-demo", "status": "working", "window_id": "window:main" });
  await conductor.upsertBlock({ "id": "block:lion-subagent-2", "kind": "permission", "label": "lion-subagent-verify", "msg": "Approve deploying verified migration spec?", "owner": "lion", "process": "lion", "pwd": "~/lion/specs", "session_id": "session:lion-demo", "status": "blocked", "window_id": "window:main" });
  await conductor.upsertBlock({ "id": "block:user-ops-ssh", "kind": "none", "label": "prod-ssh", "msg": "", "owner": "user", "process": "ssh", "pwd": "~", "session_id": "session:lion-demo", "status": "idle", "window_id": "window:main" });
  await conductor.upsertCanvasTile({ "block_id": "block:lion-agent-1", "group_id": "lion-agents", "h": 220, "id": "tile:block:lion-agent-1", "session_id": "session:lion-demo", "tile_kind": "rex-terminal", "title": "lion-agent-worker (bun)", "w": 340, "x": 40, "y": 60 });
  await conductor.upsertCanvasTile({ "block_id": "block:lion-subagent-2", "group_id": "lion-agents", "h": 220, "id": "tile:block:lion-subagent-2", "session_id": "session:lion-demo", "tile_kind": "rex-terminal", "title": "lion-subagent-verify (blocked)", "w": 340, "x": 430, "y": 60 });
  await conductor.upsertCanvasTile({ "block_id": "block:user-ops-ssh", "group_id": "ops", "h": 210, "id": "tile:block:user-ops-ssh", "session_id": "session:lion-demo", "tile_kind": "rex-terminal", "title": "prod-ssh (protected user pane)", "w": 320, "x": 40, "y": 330 });
  await conductor.upsertCanvasTile({ "block_id": "", "group_id": "lion-proofs", "h": 180, "id": "tile:lion-proof:conductor", "session_id": "session:lion-demo", "tile_kind": "lion-node", "title": "Lion Conductor Invariants (proof/valid? = true)", "w": 340, "x": 430, "y": 330 });
  await conductor.upsertCanvasEdge({ "from_tile": "tile:block:lion-subagent-2", "id": "edge:subagent-proof", "label": "OSC 7501 blocked/permission", "to_tile": "tile:lion-proof:conductor" });
  await conductor.upsertCanvasEdge({ "from_tile": "tile:block:user-ops-ssh", "id": "edge:ssh-guard", "label": "unsafe_rex_write guarded", "to_tile": "tile:lion-proof:conductor" });
  cacheMirror("session:lion-demo/block:lion-agent-1", "\u001b[38;2;56;189;248m$\u001b[0m bun run test --filter=@lionlang/rex\r\n\u001b[38;2;52;211;153m✓\u001b[0m osc-kernel.test.ts \u001b[2m(12 properties)\u001b[0m\r\n\u001b[38;2;52;211;153m✓\u001b[0m vt-kernel.test.ts \u001b[2m(4 theorems)\u001b[0m\r\n\u001b[38;2;147;197;253m●\u001b[0m Running live verification...");
  cacheMirror("session:lion-demo/block:lion-subagent-2", "\u001b[38;2;251;191;36m[OSC 7501]\u001b[0m \u001b[1mstate=blocked:kind=permission\u001b[0m\r\nWaiting for human approval: \u001b[38;2;196;181;253mApprove deploying verified migration spec?\u001b[0m");
  return cacheMirror("session:lion-demo/block:user-ops-ssh", "\u001b[38;2;248;113;113mops@prod-eu-1\u001b[0m:\u001b[38;2;96;165;250m~\u001b[0m$ uptime\r\n 11:55:01 up 42 days, load avg: \u001b[38;2;52;211;153m0.14\u001b[0m, 0.18, 0.12");
};
  const syncWindowBlocks = async (sid: string, sessionLabel: string, w: {
      readonly blocks?: readonly {
        readonly block_id?: string;
        readonly id?: string;
        readonly label?: string;
        readonly pwd?: string;
      }[];
      readonly label?: string;
      readonly layers?: readonly {
        readonly blocks?: readonly {
          readonly block_id?: string;
          readonly id?: string;
          readonly label?: string;
          readonly pwd?: string;
        }[];
      }[];
      readonly window_id?: string;
    }, activeWindowId: string | undefined, startIndex: number) => {
  const wid = w.window_id ?? `${sid}:w0`;
  await conductor.upsertWindow({ "active": (wid === activeWindowId), "id": wid, "label": (w.label ?? "tab"), "session_id": sid });
  const layerBlocks = ((w.layers ?? [])).flatMap(((l) => l.blocks ?? []));
  const allBlocks = layerBlocks.length > 0 ? layerBlocks : (w.blocks ?? []);
  let tileIndex = startIndex;
  for (const b of allBlocks) {
    {
      const bid = b.block_id ?? b.id;
      if (!(bid)) {
        {
          continue;
        }
      }
      const label = b.label ?? bid.slice(-8);
      await conductor.upsertBlock({ "id": bid, "kind": "none", label, "msg": "", "owner": (label.startsWith("lion-") ? "lion" : "user"), "process": "shell", "pwd": (b.pwd ?? ""), "session_id": sid, "status": "idle", "window_id": wid });
      const existingState = await conductor.getCanvasState();
      const tileId = `tile:${bid}`;
      if (!(existingState.tiles.some(((t: RexCanvasTileFact) => t.id === tileId)))) {
        {
          await conductor.upsertCanvasTile({ "block_id": bid, "group_id": sessionLabel, "h": 220, "id": tileId, "session_id": sid, "tile_kind": "rex-terminal", "title": `${sessionLabel} / ${label}`, "w": 340, "x": (40 + ((tileIndex % 3) * 380)), "y": (60 + (Math.floor((tileIndex / 3)) * 260)) });
        }
      }
      tileIndex += 1;
    }
  }
  return tileIndex;
};
  const syncSessionIntoConductor = async (s: {
      readonly id?: string;
      readonly label?: string;
      readonly session_id?: string;
    }, startIndex: number) => {
  const sid = s.session_id ?? s.id;
  if (!(sid)) {
    {
      return startIndex;
    }
  }
  await conductor.upsertSession({ "host": "localhost", "id": sid, "label": (s.label ?? sid) });
  let tileIndex = startIndex;
  try {
    {
      const inspected = (await client.inspectSession(sid)) as {
        readonly active_window_id?: string;
        readonly windows?: readonly {
          readonly blocks?: readonly {
            readonly block_id?: string;
            readonly id?: string;
            readonly label?: string;
            readonly pwd?: string;
          }[];
          readonly label?: string;
          readonly layers?: readonly {
            readonly blocks?: readonly {
              readonly block_id?: string;
              readonly id?: string;
              readonly label?: string;
              readonly pwd?: string;
            }[];
          }[];
          readonly window_id?: string;
        }[];
      };
      for (const w of inspected.windows ?? []) {
        {
          tileIndex = await syncWindowBlocks(sid, (s.label ?? sid), w, inspected.active_window_id, tileIndex);
        }
      }
    }
  } catch (_err) {
    {

    }
  }
  return tileIndex;
};
  const syncFromRex = async () => {
  const ver = await client.version();
  lastApiRev = ver.apiRevision;
  const sockOk = resolveDataEndpointOk(options.dataEndpoint);
  try {
    {
      const listed = (await client.listSessions()) as {
        readonly sessions?: readonly {
          readonly id?: string;
          readonly label?: string;
          readonly session_id?: string;
        }[];
      };
      const sessions = listed?.sessions ?? [];
      lastConnected = true;
      const tier = chooseRexAttachmentTier((ver.apiRevision ?? 0), sockOk, REX_SUPPORTED_MIN_API_REV, REX_SUPPORTED_MAX_API_REV);
      lastTier = tier === "tier2-live" ? "tier2-live" : "tier1-documented";
      let tileIndex = 0;
      for (const s of sessions) {
        {
          tileIndex = await syncSessionIntoConductor(s, tileIndex);
        }
      }
      if ((sessions.length === 0) && options.seedDemoIfNoServer) {
        {
          await seedDemoWorkspace();
        }
      }
    }
  } catch (_err) {
    {
      lastConnected = false;
      lastTier = "tier1-documented";
      if (options.seedDemoIfNoServer) {
        {
          await seedDemoWorkspace();
        }
      }
    }
  }
  await broadcastState();
  return { "apiRevision": lastApiRev, "connected": lastConnected, "tier": lastTier };
};
  await syncFromRex();
  let eventSub = null;
  if (options.streamEvents) {
    {
      eventSub = streamRexEvents({ "allSessions": true, "binary": client.binary }, ((ev) => {
  return ((conductor.ingestRexEvent(ev)).then((() => broadcastState()))).catch((() => undefined));
}));
    }
  }
  const handleBlockStream = async (req: IncomingMessage, res: ServerResponse, sessionId: string, blockId: string, mirrorKey: string) => {
  let effectiveTier = lastTier;
  let ticketIssued = false;
  if ((effectiveTier === "tier2-live") && lastConnected) {
    {
      try {
        {
          const ticketRes = (await client.callApi("data.connect", { "block_id": blockId, "data_ref_id": "terminal", "session_id": sessionId, "subprotocol": "rex.data.terminal.v1" })) as { readonly ticket?: string };
          ticketIssued = (typeof ticketRes?.ticket) === "string";
        }
      } catch (_err) {
        {
          effectiveTier = "tier1-documented";
        }
      }
    }
  }
  res.writeHead(200, { "cache-control": "no-cache", "connection": "keep-alive", "content-type": "text/event-stream; charset=utf-8", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-frame-options": "DENY" });
  const pushSnapshot = async () => {
  let screen = mirrorCache.get(mirrorKey) ?? "";
  let hasVtPayload = false;
  if (lastConnected) {
    {
      try {
        {
          const captured = await client.captureTerminalFormat(sessionId, blockId, "vt");
          screen = cacheMirror(mirrorKey, capVtChunk(stripUnsafeOsc52(captured), REX_VT_BUFFER_MAX_BYTES));
          hasVtPayload = true;
        }
      } catch (_err) {
        {
          try {
            {
              const fallback = await client.captureTerminalFormat(sessionId, blockId, "text");
              screen = cacheMirror(mirrorKey, capVtChunk(stripUnsafeOsc52(fallback), REX_VT_BUFFER_MAX_BYTES));
            }
          } catch (_err) {
            {
              effectiveTier = "tier1-documented";
            }
          }
        }
      }
    }
  } else {
    {
      screen = capVtChunk(stripUnsafeOsc52(screen), REX_VT_BUFFER_MAX_BYTES);
    }
  }
  const mode = chooseVtStreamMode(lastConnected, effectiveTier, ticketIssued, hasVtPayload);
  return res.write(`event: frame\ndata: ${JSON.stringify({ "block_id": blockId, "format": "vt", mode, screen, "session_id": sessionId, ticketIssued, "tier": effectiveTier })}\n\n`);
};
  await pushSnapshot();
  const timer = setInterval((() => {
  return (pushSnapshot()).catch((() => undefined));
}), 1000);
  return req.on("close", (() => clearInterval(timer)));
};
  const handleBlockFormat = async (req: IncomingMessage, res: ServerResponse, sessionId: string, blockId: string, mirrorKey: string) => {
  const reqUrl = new URL((req.url ?? "/"), `http://${host}`);
  const fmtParam = reqUrl.searchParams.get("format");
  const requestedFormat = fmtParam === "vt" ? "vt" : "text";
  let screen = mirrorCache.get(mirrorKey) ?? "";
  let hasVtPayload = false;
  if (lastConnected) {
    {
      try {
        {
          const captured = await client.captureTerminalFormat(sessionId, blockId, requestedFormat);
          screen = cacheMirror(mirrorKey, capVtChunk(stripUnsafeOsc52(captured), REX_VT_BUFFER_MAX_BYTES));
          hasVtPayload = requestedFormat === "vt";
        }
      } catch (_err) {
        {

        }
      }
    }
  } else {
    {
      screen = capVtChunk(stripUnsafeOsc52(screen), REX_VT_BUFFER_MAX_BYTES);
    }
  }
  return sendJson(res, 200, { "block_id": blockId, "format": requestedFormat, "mode": chooseVtStreamMode(lastConnected, lastTier, false, hasVtPayload), "ok": true, screen, "session_id": sessionId, "tier": lastTier });
};
  const handleBlockWrite = async (req: IncomingMessage, res: ServerResponse, sessionId: string, blockId: string, mirrorKey: string) => {
  const body = JSON.parse((await readBodyBounded(req, REX_DATA_MAX_BYTES))) as {
      readonly approved?: boolean;
      readonly data?: string;
    };
  const data = body.data ?? "";
  const decision = await conductor.proposeWrite(`bridge-${Date.now()}`, blockId, data, (body.approved === true));
  if (!(decision.allowed)) {
    {
      sendJson(res, 403, { decision, "error": "unsafe_rex_write", "ok": false });
      return;
    }
  }
  if (lastConnected) {
    {
      await client.writeTerminal(sessionId, blockId, data);
    }
  } else {
    {
      const prev = mirrorCache.get(mirrorKey) ?? "";
      cacheMirror(mirrorKey, `${prev}\n> ${data.trim()}`);
    }
  }
  await broadcastState();
  return sendJson(res, 200, { decision, "ok": true });
};
  const handleBlockAction = async (req: IncomingMessage, res: ServerResponse, match: RegExpMatchArray) => {
  const sessionId = decodeURIComponent((match[1] ?? ""));
  const blockId = decodeURIComponent((match[2] ?? ""));
  const action = match[3];
  const mirrorKey = `${sessionId}/${blockId}`;
  if ((action === "format") && (req.method === "GET")) {
    {
      await handleBlockFormat(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
  }
  if ((action === "stream") && (req.method === "GET")) {
    {
      await handleBlockStream(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
  }
  if ((action === "write") && (req.method === "POST")) {
    {
      await handleBlockWrite(req, res, sessionId, blockId, mirrorKey);
      return true;
    }
  }
  if ((action === "focus") && (req.method === "POST")) {
    {
      if (lastConnected) {
        {
          await client.focusBlock(sessionId, blockId);
        }
      }
      sendJson(res, 200, { "block_id": blockId, "focused": true, "ok": true });
      return true;
    }
  }
  return false;
};
  const handleSimulateApproval = async (req: IncomingMessage, res: ServerResponse) => {
  const body = JSON.parse((await readBodyBounded(req, REX_CONTROL_MAX_BYTES))) as { readonly block_id?: string };
  const beforeQueue = await conductor.getAttentionQueue();
  const targetBlockId = (body.block_id ?? beforeQueue[0]?.block_id) ?? "";
  const afterQueue = targetBlockId ? (await conductor.simulateApproval(targetBlockId)) : beforeQueue;
  return sendJson(res, 200, { "afterCount": afterQueue.length, afterQueue, "beforeCount": beforeQueue.length, "block_id": targetBlockId, "ok": true, "revision": conductor.journal.revision });
};
  const handleLayoutPost = async (req: IncomingMessage, res: ServerResponse) => {
  const body = JSON.parse((await readBodyBounded(req, REX_CONTROL_MAX_BYTES))) as {
      readonly edges?: readonly RexCanvasEdgeFact[];
      readonly tiles?: readonly RexCanvasTileFact[];
    };
  for (const tile of body.tiles ?? []) {
    {
      await conductor.upsertCanvasTile(tile);
    }
  }
  for (const edge of body.edges ?? []) {
    {
      await conductor.upsertCanvasEdge(edge);
    }
  }
  await broadcastState();
  const state = await conductor.getCanvasState();
  return sendJson(res, 200, { "ok": true, "revision": state.revision });
};
  const handleCallbackPost = async (req: IncomingMessage, res: ServerResponse) => {
  const body = JSON.parse((await readBodyBounded(req, REX_CONTROL_MAX_BYTES))) as {
      readonly block_id?: string;
      readonly payload?: unknown;
      readonly session_id?: string;
      readonly source?: string;
    };
  const blockId = (body.block_id ?? process.env.REX_BLOCK) ?? "";
  const seq = await conductor.recordCallback({ blockId, "payload": (body.payload ?? {  }), "sessionId": (body.session_id ?? ""), "source": (body.source ?? "lion-ui") });
  await broadcastState();
  return sendJson(res, 200, { "block_id": blockId, "ok": true, seq });
};
  const handleEventsSse = async (req: IncomingMessage, res: ServerResponse) => {
  res.writeHead(200, { "cache-control": "no-cache", "connection": "keep-alive", "content-type": "text/event-stream; charset=utf-8", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-frame-options": "DENY" });
  sseClients.add(res);
  res.write(`event: state\ndata: ${JSON.stringify((await buildStatePayload()))}\n\n`);
  return req.on("close", (() => {
  return sseClients.delete(res);
}));
};
  const dispatchAuthedRoute = async (req: IncomingMessage, res: ServerResponse, pathname: string) => {
  const routeKey = `${req.method ?? "GET"} ${pathname}`;
  if (routeKey === "GET /rex/state") {
    {
      sendJson(res, 200, (await buildStatePayload()));
      return;
    }
  }
  if (routeKey === "POST /rex/sync") {
    {
      sendJson(res, 200, { "ok": true, ...((await syncFromRex())) });
      return;
    }
  }
  if (routeKey === "POST /rex/simulate-approval") {
    {
      await handleSimulateApproval(req, res);
      return;
    }
  }
  if (routeKey === "GET /rex/events") {
    {
      await handleEventsSse(req, res);
      return;
    }
  }
  if (routeKey === "POST /rex/layout") {
    {
      await handleLayoutPost(req, res);
      return;
    }
  }
  if (routeKey === "POST /rex/callback") {
    {
      await handleCallbackPost(req, res);
      return;
    }
  }
  const blockMatch = pathname.match(BLOCK_ACTION_RE);
  if (blockMatch && (await handleBlockAction(req, res, blockMatch))) {
    {
      return;
    }
  }
  return sendJson(res, 404, { "error": "not_found", "ok": false });
};
  let boundPort: number = port;
  const allowedCors = options.corsOrigins ?? [];
  const server = createServer((async (req, res) => {
  const url = new URL((req.url ?? "/"), `http://${host}`);
  const pathname = url.pathname;
  const hostHdr = (typeof req.headers.host) === "string" ? req.headers.host : "";
  const originHdr = (typeof req.headers.origin) === "string" ? req.headers.origin : "";
  const secFetchSite = (typeof req.headers["sec-fetch-site"]) === "string" ? (req.headers["sec-fetch-site"] as string) : "";
  const hostOk = isExactLoopbackHostHeader(hostHdr, boundPort);
  const crossSite = isCrossSiteFetchMetadata(secFetchSite);
  const hasOrigin = (originHdr.trim()).length > 0;
  const originSame = hasOrigin && isSameLoopbackOrigin(originHdr, boundPort);
  const originAllowedCors = hasOrigin && isAllowedCorsOrigin(originHdr, allowedCors);
  const corsOrigin = originAllowedCors ? originHdr : undefined;
  const isPreflight = req.method === "OPTIONS";
  const isHealth = (pathname === "/rex/health") && (req.method === "GET");
  const requireAuth = !(isPreflight) && !(isHealth);
  const tokenOk = requireAuth ? tokensMatch(authToken, extractToken(req)) : true;
  const verdict = classifyLoopbackHttpAdmission(hostOk, crossSite, hasOrigin, originSame, originAllowedCors, requireAuth, tokenOk);
  if (verdict !== "admit") {
    {
      sendJson(res, loopbackAdmissionStatusCode(verdict), { "error": verdict, "ok": false }, corsOrigin);
      return;
    }
  }
  if (corsOrigin !== undefined) {
    {
      res.setHeader("access-control-allow-origin", corsOrigin);
      res.setHeader("access-control-allow-headers", "authorization, content-type");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("vary", "Origin");
    }
  }
  if (isPreflight) {
    {
      sendJson(res, 204, {  }, corsOrigin);
      return;
    }
  }
  if (isHealth) {
    {
      const state = await conductor.getCanvasState();
      sendJson(res, 200, { "apiRevision": lastApiRev, "blocksCount": state.blocks.length, "connected": lastConnected, "ok": true, "revision": state.revision, "sessionsCount": state.sessions.length, "tier": lastTier }, corsOrigin);
      return;
    }
  }
  try {
    {
      await dispatchAuthedRoute(req, res, pathname);
    }
  } catch (error) {
    {
      sendJson(res, 400, { "error": (error instanceof Error ? error.message : String(error)), "ok": false }, corsOrigin);
    }
  }
}));
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
  server.on("upgrade", ((req: IncomingMessage, socket: Duplex, head: Buffer) => {
  const url = new URL((req.url ?? "/"), `http://${host}`);
  const pathname = url.pathname;
  const hostHdr = (typeof req.headers.host) === "string" ? req.headers.host : "";
  const originHdr = (typeof req.headers.origin) === "string" ? req.headers.origin : "";
  const rawSecFetch = req.headers["sec-fetch-site"];
  const secFetchSite = (typeof rawSecFetch) === "string" ? rawSecFetch : "";
  const rawWsProto = req.headers["sec-websocket-protocol"];
  const wsProtoHdr = (typeof rawWsProto) === "string" ? rawWsProto : "";
  const rawWsKey = req.headers["sec-websocket-key"];
  const wsKey = (typeof rawWsKey) === "string" ? rawWsKey : "";
  const hostOk = isExactLoopbackHostHeader(hostHdr, boundPort);
  const crossSite = isCrossSiteFetchMetadata(secFetchSite);
  const hasOrigin = (originHdr.trim()).length > 0;
  const originSame = hasOrigin && isSameLoopbackOrigin(originHdr, boundPort);
  const originAllowedCors = hasOrigin && isAllowedCorsOrigin(originHdr, allowedCors);
  const bearerTok = extractToken(req);
  const subprotoTok = extractWsAuthTokenFromSubprotocol(wsProtoHdr);
  const presentedTok = bearerTok.length > 0 ? bearerTok : subprotoTok;
  const tokenOk = tokensMatch(authToken, presentedTok);
  const verdict = classifyLoopbackHttpAdmission(hostOk, crossSite, hasOrigin, originSame, originAllowedCors, true, tokenOk);
  if (verdict !== "admit") {
    {
      rejectWsUpgrade(socket, loopbackAdmissionStatusCode(verdict), verdict);
      return;
    }
  }
  const ptyMatch = pathname.match(BLOCK_PTY_WS_RE);
  if (ptyMatch === null) {
    {
      rejectWsUpgrade(socket, 404, "Not Found");
      return;
    }
  }
  if ((wsKey.length === 0) || !(hasTerminalV1Subprotocol(wsProtoHdr))) {
    {
      rejectWsUpgrade(socket, 400, "Bad Request");
      return;
    }
  }
  const sessionId = decodeURIComponent((ptyMatch[1] ?? ""));
  const blockId = decodeURIComponent((ptyMatch[2] ?? ""));
  const mirrorKey = `${sessionId}/${blockId}`;
  return (attachPtySocketSession(socket, head, wsKey, sessionId, blockId, mirrorKey, lastConnected, lastTier, client, conductor, mirrorCache, activePtySockets, options.dataEndpoint)).catch((() => socket.destroy()));
}));
  await listenHttpServer(server, port, host);
  const address = server.address() as AddressInfo;
  boundPort = address.port;
  return { authToken, "close": (async () => {
  eventSub?.stop();
  for (const res of sseClients) {
    {
      res.end();
    }
  }
  sseClients.clear();
  for (const sock of activePtySockets) {
    {
      sock.destroy();
    }
  }
  activePtySockets.clear();
  return await new Promise<void>(((resolve) => server.close((() => resolve()))));
}), conductor, host, "port": boundPort, syncFromRex, "url": `http://${host}:${boundPort}` };
};

const optStr = (v: unknown): string | undefined =>
  ((typeof v) === "string") && (v.length > 0) ? v : undefined;

const execRexStatusTool = async (serverArg: string | undefined, rexBlockEnv: string | undefined): Promise<unknown> => {
  const client = createRexClient({ "autostart": false, ...((serverArg ? { "server": serverArg } : {  })) });
  const ver = await client.version();
  let sessions = [] as unknown;
  let connected = false;
  try {
    {
      sessions = await client.listSessions();
      connected = true;
    }
  } catch (_err) {
    {
      connected = false;
    }
  }
  return { "apiRevision": ver.apiRevision, "binary": client.binary, connected, "env": { "REX_BLOCK": (rexBlockEnv ?? null), "REX_SERVER": (process.env.REX_SERVER ?? null) }, sessions, "tier": chooseRexAttachmentTier((ver.apiRevision ?? -1), false, REX_SUPPORTED_MIN_API_REV, REX_SUPPORTED_MAX_API_REV), "versionBanner": ver.banner };
};

const execRexAttentionTool = async (serverArg: string | undefined, rexBlockEnv: string | undefined): Promise<unknown> => {
  const conductor = await RexWorkspaceConductor.create();
  const client = createRexClient({ "autostart": false, ...((serverArg ? { "server": serverArg } : {  })) });
  let connected = false;
  try {
    {
      const raw = (await client.listSessions()) as unknown;
      const list = Array.isArray(raw) ? (raw as readonly Record<string, unknown>[]) : (((raw as {
            readonly sessions?: readonly Record<string, unknown>[];
          } | null))?.sessions ?? []);
      connected = true;
      for (const s of list) {
        {
          const id = String(((s.id ?? s.name) ?? "default"));
          await conductor.upsertSession({ "host": String(((s.host ?? serverArg) ?? "local")), id, "label": String(((s.label ?? s.name) ?? id)) });
        }
      }
    }
  } catch (_err) {
    {
      connected = false;
    }
  }
  return { "attentionQueue": (await conductor.getAttentionQueue()), connected, "rexBlock": (rexBlockEnv ?? null) };
};

const execRexProposeWriteTool = async (args: Readonly<Record<string, unknown>>, rexBlockEnv: string | undefined): Promise<unknown> => {
  const blockId = (optStr(args.blockId) ?? rexBlockEnv) ?? "";
  const sessionId = optStr(args.sessionId) ?? "default";
  const data = (typeof args.data) === "string" ? args.data : "";
  const owner = args.owner === "lion" ? "lion" : "user";
  const proc = optStr(args.process) ?? "zsh";
  const conductor = await RexWorkspaceConductor.create();
  await conductor.upsertSession({ "host": (process.env.REX_SERVER ?? "local"), "id": sessionId, "label": sessionId });
  const targetBlock = blockId || "unknown-block";
  await conductor.upsertBlock({ "id": targetBlock, "kind": "terminal", "label": targetBlock, "msg": "", owner, "process": proc, "pwd": process.cwd(), "session_id": sessionId, "status": "idle", "window_id": "default" });
  const decision = await conductor.proposeWrite(`mcp-write-${Date.now()}`, targetBlock, data, (args.userApproved === true));
  let sent = false;
  if (((args.execute === true) && decision.allowed) && (blockId.length > 0)) {
    {
      const client = createRexClient({ "autostart": false });
      await client.writeTerminal(sessionId, blockId, data);
      sent = true;
    }
  }
  return { ...(decision), "rexBlock": rexBlockEnv ?? null, sent };
};

export const executeRexMcpTool = (name: string, args: Readonly<Record<string, unknown>>, rexBlockEnv: string | undefined = process.env.REX_BLOCK): Promise<unknown> => {
  const serverArg = optStr(args.server);
  if (name === "lion_rex_status") {
    {
      return execRexStatusTool(serverArg, rexBlockEnv);
    }
  }
  if (name === "lion_rex_attention") {
    {
      return execRexAttentionTool(serverArg, rexBlockEnv);
    }
  }
  return execRexProposeWriteTool(args, rexBlockEnv);
};

export const runRexCliAction = async (opts: RexCliActionOptions): Promise<{ readonly keepAlive?: boolean; readonly output: string }> => {
  if (opts.action === "lua") {
    {
      return { "output": renderLionRexLuaPlugin("lion", opts.bridgeUrl) };
    }
  }
  if (opts.action === "setup") {
    {
      const res = await setupRexLuaConfig({ "bridgeUrl": opts.bridgeUrl, ...((opts.configPath ? { "configPath": opts.configPath } : {  })), "skipReload": opts.skipReload });
      return { "output": JSON.stringify(res, null, 2) };
    }
  }
  if (opts.action === "remove") {
    {
      const res = await removeRexLuaConfig({ ...((opts.configPath ? { "configPath": opts.configPath } : {  })) });
      return { "output": JSON.stringify(res, null, 2) };
    }
  }
  if (opts.action === "bridge") {
    {
      const bridge = await startRexBridge({ "host": opts.host, "port": opts.port, "seedDemoIfNoServer": true, "streamEvents": true });
      return { "keepAlive": true, "output": JSON.stringify({ "authToken": bridge.authToken, "url": bridge.url }, null, 2) };
    }
  }
  if (opts.action === "status") {
    {
      const status = await executeRexMcpTool("lion_rex_status", (opts.server ? { "server": opts.server } : {  }));
      return { "output": JSON.stringify({ ...((status as Record<string, unknown>)), "env": { ...((((status as { readonly env?: Record<string, unknown> })).env ?? {  })), "BROWSER": process.env.BROWSER ?? null, "OSC7577_TOKEN_SET": Boolean(process.env.OSC7577_TOKEN) } }, null, 2) };
    }
  }
  if (opts.action === "verify-contracts") {
    {
      const report = await verifyRexLiveContracts(createRexClient({ ...((opts.server ? { "server": opts.server } : {  })) }));
      return { "output": JSON.stringify(report, null, 2) };
    }
  }
  throw new Error(`Unknown lion rex action "${opts.action}". Expected: status, setup, remove, lua, bridge, or verify-contracts.`);
};
