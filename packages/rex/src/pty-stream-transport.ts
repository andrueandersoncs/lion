// Generated from specs/rex/pty-stream-transport.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Spec-extracted RFC 6455 binary WebSocket framing and Rex /api/data (rex.data.terminal.v1) ticketed PTY data channel client with 17-byte HELLO, 25-byte RESUME, 32-byte WELCOME, 2-byte REJECT, sub-50ms coalescing, 64 KiB byte-exact cap, and OSC-52 stripping.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash, randomBytes } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import { isDataFrameWithinCeiling, REX_DATA_MAX_BYTES } from "./protocol-kernel.ts";
import { classifyDataRejectReason, computeDataResumeDelayMs, hasTerminalV1Subprotocol, isGhosttySnapshotPrefix, isPtyChunkWithin64KiB, isSub50MsFlushWindow, isValidDataTicketByteLen, isValidRejectFrame, isValidWelcomeFrameLen, REX_DATA_HELLO_BYTES, REX_DATA_HELLO_OPCODE, REX_DATA_REJECT_BYTES, REX_DATA_RESUME_BASE_DELAY_MS, REX_DATA_RESUME_BYTES, REX_DATA_RESUME_MAX_ATTEMPTS, REX_DATA_RESUME_MAX_DELAY_MS, REX_DATA_RESUME_OPCODE, REX_DATA_SUBPROTOCOL, REX_DATA_TICKET_BYTES, REX_DATA_WELCOME_BYTES, REX_PTY_CHUNK_MAX_BYTES, REX_PTY_FLUSH_INTERVAL_MS, shouldAttemptDataResume, shouldCoalescePtyFlush } from "./pty-stream-kernel.ts";
import { capVtChunk, stripRexNonceControlSequences, stripUnsafeOsc52 } from "./vt-kernel.ts";

export interface RexDataEndpoint {
  readonly host?: string;
  readonly port?: number;
  readonly socketPath?: string;
}

export interface RexDataHandshakeReply {
  readonly channelNonceHex?: string;
  readonly code?: number;
  readonly kind: "protocol_error" | "reject" | "welcome";
  readonly reason?: string;
  readonly reconnectToken?: Buffer;
}

export interface WsFrameHeader {
  readonly headerLen: number;
  readonly masked: boolean;
  readonly opcode: number;
  readonly payloadLen: number;
}

export interface WsDecodeStep {
  readonly consumed?: number;
  readonly kind: "error" | "frame" | "need_more";
  readonly opcode?: number;
  readonly payload?: Buffer;
  readonly reason?: string;
}

export interface WsFrameDecoder {
  readonly push: (chunk: Buffer) => void;
  readonly reset: () => void;
}

export interface RexDataStreamChunkMeta {
  readonly receivedBytes: number;
  readonly snapshotReset: boolean;
}

export interface RexDataStreamOptions {
  readonly endpoint: RexDataEndpoint;
  readonly flushIntervalMs?: number;
  readonly handshakeTimeoutMs?: number;
  readonly maxResumeAttempts?: number;
  readonly onChunk: (chunk: string, meta: RexDataStreamChunkMeta) => void;
  readonly onClose?: (reason: string) => void;
  readonly onGhosttySnapshot?: () => void;
  readonly onResume?: (info: RexDataStreamResumeInfo) => void;
  readonly resumeBaseDelayMs?: number;
  readonly resumeMaxDelayMs?: number;
  readonly subprotocol?: string;
  readonly ticket: string;
}

export interface RexDataStreamHandle {
  readonly channelNonceHex: string;
  readonly close: () => void;
  readonly getChannelNonceHex: () => string;
  readonly getReceivedBytes: () => number;
  readonly getReconnectToken: () => Buffer;
  readonly getResumeCount: () => number;
  readonly reconnectToken: Buffer;
}

export interface RexDataStreamResumeInfo {
  readonly attempt: number;
  readonly channelNonceHex: string;
  readonly receivedBytes: number;
  readonly reconnectToken: Buffer;
  readonly resumeCount: number;
}

const WS_RFC6455_GUID: string = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const HTTP_HEADER_END_BUF = Buffer.from("\r\n\r\n", "ascii");

/** Computes the RFC 6455 Sec-WebSocket-Accept header value from a client Sec-WebSocket-Key. */
export const computeWsAcceptKey = (secWebSocketKey: string): string =>
  ((createHash("sha1")).update(`${secWebSocketKey}${WS_RFC6455_GUID}`)).digest("base64");

/** Decodes a base64url ticket from Rex data.connect and enforces exact 16-byte length. */
export const decodeRexDataTicket = (ticketBase64Url: string): Buffer | null => {
  const trimmed = ticketBase64Url.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const bytes = Buffer.from(trimmed, "base64url");
  if (!(isValidDataTicketByteLen(bytes.byteLength))) {
    return null;
  }
  return bytes;
};

/** Builds the exact 17-byte Rex /api/data HELLO binary frame: [0x01, ...16-byte ticket]. */
export const buildRexDataHelloFrame = (ticketBytes: Buffer): Buffer => {
  if (!(isValidDataTicketByteLen(ticketBytes.byteLength))) {
    throw new Error("Rex data.connect ticket must decode to exactly 16 bytes");
  }
  const out = Buffer.alloc(REX_DATA_HELLO_BYTES);
  out[0] = REX_DATA_HELLO_OPCODE;
  ticketBytes.copy(out, 1, 0, REX_DATA_TICKET_BYTES);
  return out;
};

/** Builds the exact 25-byte Rex /api/data RESUME binary frame: [0x02, ...16-byte token, ...u64 LE offset]. */
export const buildRexDataResumeFrame = (reconnectToken: Buffer, receivedBytes: number): Buffer => {
  if (!(isValidDataTicketByteLen(reconnectToken.byteLength))) {
    throw new Error("Rex reconnect token must be exactly 16 bytes");
  }
  const out = Buffer.alloc(REX_DATA_RESUME_BYTES);
  out[0] = REX_DATA_RESUME_OPCODE;
  reconnectToken.copy(out, 1, 0, REX_DATA_TICKET_BYTES);
  const safeOffset = BigInt.asUintN(64, BigInt(Math.max(0, Math.floor(receivedBytes))));
  out.writeBigUInt64LE(safeOffset, 17);
  return out;
};

/** Parses a Rex /api/data server WELCOME (32+ bytes) or REJECT (2 bytes [0x00, 0x01..0x07]) reply frame. */
export const parseRexDataHandshakeReply = (frame: Buffer): RexDataHandshakeReply => {
  const len = frame.byteLength;
  if ((len === REX_DATA_REJECT_BYTES) && isValidRejectFrame(len, frame.readUInt8(0), frame.readUInt8(1))) {
    const code = frame.readUInt8(1);
    return { code, "kind": "reject", "reason": classifyDataRejectReason(code) };
  }
  if (isValidWelcomeFrameLen(len)) {
    const reconnectToken = Buffer.from(frame.subarray(0, REX_DATA_TICKET_BYTES));
    const channelNonceHex = (frame.subarray(REX_DATA_TICKET_BYTES, REX_DATA_WELCOME_BYTES)).toString("hex");
    return { channelNonceHex, "kind": "welcome", reconnectToken };
  }
  return { "kind": "protocol_error", "reason": `unexpected_handshake_frame_len_${len}` };
};

/** Ensures a UTF-8 string is strictly within the 64 KiB (65,536 byte) streaming ceiling, preserving the trailing viewport cleanly. */
const capUtf8BytesTo64KiB = (text: string): string => {
  const byteLen = Buffer.byteLength(text, "utf8");
  if (isPtyChunkWithin64KiB(byteLen)) {
    return text;
  }
  const rawBuf = Buffer.from(text, "utf8");
  let start = rawBuf.byteLength - REX_PTY_CHUNK_MAX_BYTES;
  while ((start < rawBuf.byteLength) && ((rawBuf.readUInt8(start) & 192) === 128)) {
    start += 1;
  }
  return (rawBuf.subarray(start)).toString("utf8");
};

/** Strips Rex nonce control sequences and OSC-52 clipboard injections, then enforces the strict 64 KiB byte ceiling. */
export const sanitizePtyDeltaChunk = (raw: string, channelNonceHex = ""): string => {
  const withoutNonce = stripRexNonceControlSequences(raw, channelNonceHex);
  const withoutOsc52 = stripUnsafeOsc52(withoutNonce);
  const charCapped = capVtChunk(withoutOsc52, REX_PTY_CHUNK_MAX_BYTES);
  return capUtf8BytesTo64KiB(charCapped);
};

/** Encodes a bridge-to-browser binary PTY WebSocket payload [frameType, ...utf8Bytes] capped strictly to 64 KiB. */
export const encodeBridgePtyFrame = (frameType: number, payloadUtf8: string): Buffer => {
  const boundedText = capUtf8BytesTo64KiB(payloadUtf8);
  const bodyBuf = Buffer.from(boundedText, "utf8");
  const out = Buffer.allocUnsafe((1 + bodyBuf.byteLength));
  out[0] = frameType & 255;
  bodyBuf.copy(out, 1);
  return out;
};

/** Encodes an RFC 6455 WebSocket frame (FIN=1, optional 4-byte client mask) enforcing the 1 MiB data frame ceiling. */
export const encodeWsFrame = (opcode: number, payload: Buffer, mask: boolean): Buffer => {
  const len = payload.byteLength;
  if (!(isDataFrameWithinCeiling(len))) {
    throw new Error("WebSocket frame exceeds 1 MiB data ceiling");
  }
  const extLenBytes = len < 126 ? 0 : (len < 65_536 ? 2 : 8);
  const maskBytes = mask ? 4 : 0;
  const headerLen = (2 + extLenBytes) + maskBytes;
  const out = Buffer.allocUnsafe((headerLen + len));
  out[0] = 128 | (opcode & 15);
  const maskFlag = mask ? 128 : 0;
  if (extLenBytes === 0) {
    {
      out[1] = maskFlag | len;
    }
  } else if (extLenBytes === 2) {
    {
      out[1] = maskFlag | 126;
      out.writeUInt16BE(len, 2);
    }
  } else {
    {
      out[1] = maskFlag | 127;
      out.writeBigUInt64BE(BigInt(len), 2);
    }
  }
  if (mask) {
    {
      const maskKey = randomBytes(4);
      const maskOffset = 2 + extLenBytes;
      maskKey.copy(out, maskOffset);
      for (let i = 0; i < len; i += 1) {
        out[(headerLen + i)] = payload.readUInt8(i) ^ maskKey.readUInt8((i & 3));
      }
      return out;
    }
  }
  payload.copy(out, headerLen);
  return out;
};

/** Parses the variable-length RFC 6455 WebSocket header if enough bytes are buffered. */
const parseWsFrameHeader = (buf: Buffer): WsFrameHeader | null => {
  const avail = buf.byteLength;
  if (avail < 2) {
    return null;
  }
  const opcode = buf.readUInt8(0) & 15;
  const b1 = buf.readUInt8(1);
  const masked = (b1 & 128) !== 0;
  const lenCode = b1 & 127;
  let payloadLen = lenCode;
  let offset = 2;
  if (lenCode === 126) {
    {
      if (avail < 4) {
        return null;
      }
      payloadLen = buf.readUInt16BE(2);
      offset = 4;
    }
  }
  if (lenCode === 127) {
    {
      if (avail < 10) {
        return null;
      }
      payloadLen = Number(buf.readBigUInt64BE(2));
      offset = 10;
    }
  }
  const headerLen = offset + (masked ? 4 : 0);
  if (avail < headerLen) {
    return null;
  }
  return { headerLen, masked, opcode, payloadLen };
};

/** Decodes one complete RFC 6455 frame from a byte buffer while enforcing maxFrameBytes. */
export const decodeNextWsFrame = (buf: Buffer, maxFrameBytes: number): WsDecodeStep => {
  const hdr = parseWsFrameHeader(buf);
  if (hdr === null) {
    return { "kind": "need_more" };
  }
  if ((hdr.payloadLen > maxFrameBytes) || !(isDataFrameWithinCeiling(hdr.payloadLen))) {
    return { "kind": "error", "reason": "ws_frame_exceeded_ceiling" };
  }
  const totalLen = hdr.headerLen + hdr.payloadLen;
  if (buf.byteLength < totalLen) {
    return { "kind": "need_more" };
  }
  const payload = Buffer.allocUnsafe(hdr.payloadLen);
  buf.copy(payload, 0, hdr.headerLen, totalLen);
  if (hdr.masked) {
    {
      const maskOffset = hdr.headerLen - 4;
      for (let i = 0; i < hdr.payloadLen; i += 1) {
        payload[i] = payload.readUInt8(i) ^ buf.readUInt8((maskOffset + (i & 3)));
      }
    }
  }
  return { "consumed": totalLen, "kind": "frame", "opcode": hdr.opcode, payload };
};

/** Creates an incremental RFC 6455 WebSocket frame decoder handling arbitrary TCP fragmentation under a bounded maxFrameBytes ceiling. */
export const createWsFrameDecoder = (maxFrameBytes: number, onFrame: (opcode: number, payload: Buffer) => void, onError: (reason: string) => void): WsFrameDecoder => {
  let acc = Buffer.alloc(0);
  return { "push": ((chunk: Buffer) => {
  acc = Buffer.concat([acc, chunk]);
  while (acc.byteLength > 0) {
    {
      const step = decodeNextWsFrame(acc, maxFrameBytes);
      if (step.kind === "need_more") {
        return;
      }
      if (step.kind === "error") {
        {
          acc = Buffer.alloc(0);
          onError((step.reason || "ws_protocol_error"));
          return;
        }
      }
      acc = Buffer.from(acc.subarray((step.consumed || 0)));
      onFrame((step.opcode || 0), (step.payload || Buffer.alloc(0)));
    }
  }
}), "reset": (() => {
  acc = Buffer.alloc(0);
}) };
};

/** Verifies HTTP 101 Switching Protocols, Sec-WebSocket-Accept, and rex.data.terminal.v1 subprotocol on Rex /api/data handshake. */
const validateUpgradeResponse = (rawHeaders: string, expectedAccept: string, subprotocol: string): string | null => {
  const lines = rawHeaders.split("\r\n");
  const statusLine = lines[0] || "";
  if (!(statusLine.includes(" 101 "))) {
    return `ws_upgrade_failed: ${statusLine}`;
  }
  let acceptHdr = "";
  let protoHdr = "";
  for (const line of lines.slice(1)) {
    {
      const colon = line.indexOf(":");
      if (colon > 0) {
        {
          const k = ((line.slice(0, colon)).trim()).toLowerCase();
          const v = (line.slice((colon + 1))).trim();
          if (k === "sec-websocket-accept") {
            acceptHdr = v;
          }
          if (k === "sec-websocket-protocol") {
            protoHdr = v;
          }
        }
      }
    }
  }
  if (acceptHdr !== expectedAccept) {
    return "ws_invalid_accept_key";
  }
  if ((subprotocol === REX_DATA_SUBPROTOCOL) && (protoHdr.length > 0) && !(hasTerminalV1Subprotocol(protoHdr))) {
    return "ws_subprotocol_mismatch";
  }
  return null;
};

/** Opens a node:net Socket to a Rex Unix domain socket path or loopback TCP host:port. */
const openRawDataSocket = (endpoint: RexDataEndpoint): Socket => {
  if (endpoint.socketPath) {
    return createConnection({ "path": endpoint.socketPath });
  }
  return createConnection({ "host": (endpoint.host || "127.0.0.1"), "port": (endpoint.port || 0) });
};

/** Connects to Rex /api/data with subprotocol rex.data.terminal.v1, completes the 17-byte HELLO / 32-byte WELCOME binary handshake, streams sanitized <=64 KiB PTY deltas within a sub-50ms flush window, and automatically reconnects via the 25-byte RESUME frame ([0x02, token, u64 LE offset]) on transient socket drops. */
export const openRexDataStream = (options: RexDataStreamOptions): Promise<RexDataStreamHandle> =>
  new Promise<RexDataStreamHandle>(((resolve, reject) => {
  const ticketBytes = decodeRexDataTicket(options.ticket);
  if (ticketBytes === null) {
    {
      reject(new Error("Invalid data.connect ticket (expected 16-byte base64url)"));
      return;
    }
  }
  const subprotocol = options.subprotocol || REX_DATA_SUBPROTOCOL;
  const reqFlushMs = options.flushIntervalMs || REX_PTY_FLUSH_INTERVAL_MS;
  const flushMs = isSub50MsFlushWindow(reqFlushMs) ? reqFlushMs : REX_PTY_FLUSH_INTERVAL_MS;
  const handshakeTimeoutMs = (typeof options.handshakeTimeoutMs) === "number" ? Math.max(1, Math.floor(options.handshakeTimeoutMs)) : 5000;
  const maxResumeAttempts = (typeof options.maxResumeAttempts) === "number" ? Math.max(0, Math.floor(options.maxResumeAttempts)) : REX_DATA_RESUME_MAX_ATTEMPTS;
  const resumeBaseDelayMs = (typeof options.resumeBaseDelayMs) === "number" ? Math.max(0, Math.floor(options.resumeBaseDelayMs)) : REX_DATA_RESUME_BASE_DELAY_MS;
  const resumeMaxDelayMs = (typeof options.resumeMaxDelayMs) === "number" ? Math.max(0, Math.floor(options.resumeMaxDelayMs)) : REX_DATA_RESUME_MAX_DELAY_MS;
  let settled = false;
  let closed = false;
  let hasWelcomedOnce = false;
  let firstDataSeen = false;
  let receivedBytes = 0;
  let channelNonceHex = "";
  let reconnectToken = Buffer.alloc(REX_DATA_TICKET_BYTES) as Buffer;
  let pendingText = "";
  let pendingSinceMs = 0;
  let flushTimer = null as ReturnType<typeof setTimeout> | null;
  let resumeTimer = null as ReturnType<typeof setTimeout> | null;
  let handshakeTimer = null as ReturnType<typeof setTimeout> | null;
  let activeSock = null as Socket | null;
  let connGen = 0;
  let consecutiveResumeAttempts = 0;
  let resumeCount = 0;
  const clearHandshakeTimer = () => {
  if (handshakeTimer !== null) {
    {
      clearTimeout(handshakeTimer);
      handshakeTimer = null;
    }
  }
};
  const clearResumeTimer = () => {
  if (resumeTimer !== null) {
    {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }
};
  const flushPending = () => {
  if (flushTimer !== null) {
    {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  }
  if (pendingText.length === 0) {
    return;
  }
  const rawBatch = pendingText;
  pendingText = "";
  pendingSinceMs = 0;
  const sanitized = sanitizePtyDeltaChunk(rawBatch, channelNonceHex);
  if (sanitized.length > 0) {
    options.onChunk(sanitized, { receivedBytes, "snapshotReset": false });
  }
};
  const closeStream = (reason: string) => {
  if (closed) {
    return;
  }
  closed = true;
  connGen += 1;
  clearHandshakeTimer();
  clearResumeTimer();
  flushPending();
  const sockToClose = activeSock;
  activeSock = null;
  if (sockToClose !== null) {
    try {
      {
        if (sockToClose.writable) {
          sockToClose.end(encodeWsFrame(8, Buffer.alloc(0), true));
        } else {
          sockToClose.destroy();
        }
      }
    } catch (_err) {
      {
        sockToClose.destroy();
      }
    }
  }
  if (options.onClose) {
    options.onClose(reason);
  }
};
  const failTerminal = (reason: string) => {
  if (!(settled)) {
    {
      settled = true;
      reject(new Error(reason));
    }
  }
  return closeStream(reason);
};
  const enqueueLiveText = (chunkText: string) => {
  const now = Date.now();
  if (pendingText.length === 0) {
    pendingSinceMs = now;
  }
  pendingText = `${pendingText}${chunkText}`;
  const bufBytes = Buffer.byteLength(pendingText, "utf8");
  if (shouldCoalescePtyFlush(bufBytes, (now - pendingSinceMs), REX_PTY_CHUNK_MAX_BYTES, flushMs)) {
    {
      flushPending();
      return;
    }
  }
  if (flushTimer === null) {
    flushTimer = setTimeout((() => flushPending()), flushMs);
  }
};
  let openAttempt = ((_isResume: boolean) => {
  return;
}) as (isResume: boolean) => void;
  const handleTransientDrop = (gen: number, reason: string) => {
  if (closed || (gen !== connGen)) {
    return;
  }
  connGen += 1;
  clearHandshakeTimer();
  const droppedSock = activeSock;
  activeSock = null;
  if (droppedSock !== null) {
    try {
      {
        droppedSock.destroy();
      }
    } catch (_err) {
      {

      }
    }
  }
  flushPending();
  if (!(hasWelcomedOnce)) {
    {
      failTerminal(reason);
      return;
    }
  }
  if (!(shouldAttemptDataResume(hasWelcomedOnce, closed, false, consecutiveResumeAttempts, maxResumeAttempts, reconnectToken.byteLength))) {
    {
      closeStream(reason);
      return;
    }
  }
  consecutiveResumeAttempts += 1;
  const delayMs = computeDataResumeDelayMs(consecutiveResumeAttempts, resumeBaseDelayMs, resumeMaxDelayMs);
  clearResumeTimer();
  resumeTimer = setTimeout((() => {
  resumeTimer = null;
  if (!(closed)) {
    openAttempt(true);
  }
}), delayMs);
};
  openAttempt = (isResume: boolean) => {
  if (closed) {
    return;
  }
  connGen += 1;
  const myGen = connGen;
  const wsKey = (randomBytes(16)).toString("base64");
  const expectedAccept = computeWsAcceptKey(wsKey);
  const sock = openRawDataSocket(options.endpoint);
  activeSock = sock;
  let upgraded = false;
  let attemptWelcomed = false;
  let httpBuf = Buffer.alloc(0);
  clearHandshakeTimer();
  handshakeTimer = setTimeout((() => {
  if (!(closed) && (myGen === connGen) && !(attemptWelcomed)) {
    handleTransientDrop(myGen, "rex_data_handshake_timeout");
  }
}), handshakeTimeoutMs);
  const handleWsFrame = (opcode: number, payload: Buffer) => {
  if (closed || (myGen !== connGen)) {
    return;
  }
  if (opcode === 9) {
    {
      if (sock.writable) {
        sock.write(encodeWsFrame(10, payload, true));
      }
      return;
    }
  }
  if (opcode === 8) {
    {
      closeStream("remote_close");
      return;
    }
  }
  if (!(attemptWelcomed)) {
    {
      clearHandshakeTimer();
      const reply = parseRexDataHandshakeReply(payload);
      if (reply.kind !== "welcome") {
        {
          failTerminal((reply.reason || "rex_data_rejected"));
          return;
        }
      }
      attemptWelcomed = true;
      channelNonceHex = reply.channelNonceHex || channelNonceHex;
      reconnectToken = reply.reconnectToken || reconnectToken;
      if (!(hasWelcomedOnce)) {
        {
          hasWelcomedOnce = true;
          settled = true;
          resolve({ channelNonceHex, "close": (() => closeStream("client_close")), "getChannelNonceHex": (() => channelNonceHex), "getReceivedBytes": (() => receivedBytes), "getReconnectToken": (() => reconnectToken), "getResumeCount": (() => resumeCount), reconnectToken });
          return;
        }
      }
      const completedAttempt = consecutiveResumeAttempts;
      consecutiveResumeAttempts = 0;
      resumeCount += 1;
      if (options.onResume) {
        options.onResume({ "attempt": completedAttempt, channelNonceHex, receivedBytes, reconnectToken, resumeCount });
      }
      return;
    }
  }
  if ((opcode !== 2) && (opcode !== 1)) {
    return;
  }
  receivedBytes += payload.byteLength;
  const headAscii = (payload.subarray(0, 8)).toString("ascii");
  if (!(firstDataSeen) && isGhosttySnapshotPrefix(headAscii)) {
    {
      firstDataSeen = true;
      if (options.onGhosttySnapshot) {
        options.onGhosttySnapshot();
      }
      return;
    }
  }
  firstDataSeen = true;
  return enqueueLiveText(payload.toString("utf8"));
};
  const decoder = createWsFrameDecoder(REX_DATA_MAX_BYTES, handleWsFrame, ((reason: string) => {
  if (closed || (myGen !== connGen)) {
    return;
  }
  return failTerminal(reason);
}));
  sock.on("connect", (() => {
  if (closed || (myGen !== connGen)) {
    return;
  }
  const ep = options.endpoint;
  const hostHdr = ep.port ? `${ep.host || "127.0.0.1"}:${ep.port}` : "localhost";
  const reqText = `${"GET /api/data HTTP/1.1\r\nHost: "}${hostHdr}${"\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: "}${wsKey}${"\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: "}${subprotocol}${"\r\n\r\n"}`;
  return sock.write(reqText);
}));
  sock.on("data", ((chunk: Buffer) => {
  if (closed || (myGen !== connGen)) {
    return;
  }
  if (upgraded) {
    {
      decoder.push(chunk);
      return;
    }
  }
  httpBuf = Buffer.concat([httpBuf, chunk]);
  const sepIdx = httpBuf.indexOf(HTTP_HEADER_END_BUF);
  if (sepIdx < 0) {
    return;
  }
  const hdrStr = (httpBuf.subarray(0, sepIdx)).toString("utf8");
  const err = validateUpgradeResponse(hdrStr, expectedAccept, subprotocol);
  if (err !== null) {
    {
      if (isResume && (err !== "ws_subprotocol_mismatch")) {
        handleTransientDrop(myGen, err);
      } else {
        failTerminal(err);
      }
      return;
    }
  }
  upgraded = true;
  const remainder = httpBuf.subarray((sepIdx + 4));
  httpBuf = Buffer.alloc(0);
  const handshakePayload = isResume ? buildRexDataResumeFrame(reconnectToken, receivedBytes) : buildRexDataHelloFrame(ticketBytes);
  sock.write(encodeWsFrame(2, handshakePayload, true));
  if (remainder.byteLength > 0) {
    decoder.push(remainder);
  }
}));
  sock.on("error", ((err: Error) => handleTransientDrop(myGen, err.message)));
  return sock.on("close", (() => handleTransientDrop(myGen, (hasWelcomedOnce ? "socket_closed" : "rex_data_socket_closed"))));
};
  return openAttempt(false);
}));
