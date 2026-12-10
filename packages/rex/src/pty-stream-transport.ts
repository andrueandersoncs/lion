/**
 * Spec-extracted RFC 6455 WebSocket framing, persistent Rex /api/control (rex.control.v1) session.bootstrap + session.attach RPC client, and Rex /api/data (rex.data.terminal.v1) ticketed PTY data channel client with 17-byte HELLO, 25-byte RESUME, 32-byte WELCOME, 2-byte REJECT, sub-50ms coalescing, 64 KiB byte-exact cap, and OSC-52 stripping.
 */

import { createHash, randomBytes } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import {
  isControlFrameWithinCeiling,
  isDataFrameWithinCeiling,
  REX_CONTROL_MAX_BYTES,
  REX_DATA_MAX_BYTES,
  REX_SUPPORTED_MAX_API_REV,
} from "./protocol-kernel.ts";
import {
  canIssueControlDataConnect,
  classifyDataRejectReason,
  computeDataResumeDelayMs,
  hasControlV1Subprotocol,
  hasTerminalV1Subprotocol,
  isGhosttySnapshotPrefix,
  isPtyChunkWithin64KiB,
  isSub50MsFlushWindow,
  isValidControlHelloBytes,
  isValidControlWelcome,
  isValidDataTicketByteLen,
  isValidRejectFrame,
  isValidWelcomeFrameLen,
  REX_CONTROL_SUBPROTOCOL,
  REX_DATA_HELLO_BYTES,
  REX_DATA_HELLO_OPCODE,
  REX_DATA_REJECT_BYTES,
  REX_DATA_RESUME_BASE_DELAY_MS,
  REX_DATA_RESUME_BYTES,
  REX_DATA_RESUME_MAX_ATTEMPTS,
  REX_DATA_RESUME_MAX_DELAY_MS,
  REX_DATA_RESUME_OPCODE,
  REX_DATA_SUBPROTOCOL,
  REX_DATA_TICKET_BYTES,
  REX_DATA_WELCOME_BYTES,
  REX_PTY_CHUNK_MAX_BYTES,
  REX_PTY_FLUSH_INTERVAL_MS,
  shouldAttemptDataResume,
  shouldCoalescePtyFlush,
} from "./pty-stream-kernel.ts";
import {
  capVtChunk,
  stripRexNonceControlSequences,
  stripUnsafeOsc52,
} from "./vt-kernel.ts";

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

export interface RexControlConnection {
  readonly attachSession: (sessionId: string) => Promise<unknown>;
  readonly call: (
    method: string,
    payload?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly close: () => void;
  readonly isAttached: (sessionId: string) => boolean;
  readonly isBootstrapped: () => boolean;
  readonly isOpen: () => boolean;
  readonly issueDataTicket: (
    sessionId: string,
    blockId: string,
    dataRefId?: string,
    subprotocol?: string
  ) => Promise<RexControlDataTicket>;
  readonly welcome: RexControlWelcome;
}

export interface RexControlConnectionOptions {
  readonly apiMinRevision?: number;
  readonly apiRevision?: number;
  readonly clientLabel?: string;
  readonly clientName?: string;
  readonly clientVersion?: string;
  readonly endpoint: RexDataEndpoint;
  readonly eventScope?: "all" | "session";
  readonly handshakeTimeoutMs?: number;
  readonly onClose?: (reason: string) => void;
  readonly onEvent?: (event: Readonly<Record<string, unknown>>) => void;
  readonly reconnectToken?: string;
  readonly requestTimeoutMs?: number;
}

export interface RexControlDataTicket {
  readonly expires_in_ms?: number;
  readonly ticket: string;
}

export interface RexControlSessionManager {
  readonly close: () => void;
  readonly getConnection: () => Promise<RexControlConnection>;
  readonly issueDataTicket: (
    sessionId: string,
    blockId: string,
    dataRefId?: string,
    subprotocol?: string
  ) => Promise<RexControlDataTicket>;
}

export interface RexControlWelcome {
  readonly apiRevision: number;
  readonly clientId: string;
  readonly maxMessageBytes: number;
  readonly protocol: string;
  readonly reconnectToken: string;
  readonly resumed: boolean;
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
  createHash("sha1")
    .update(`${secWebSocketKey}${WS_RFC6455_GUID}`)
    .digest("base64");

/** Decodes a base64url ticket from Rex data.connect and enforces exact 16-byte length. */
export const decodeRexDataTicket = (ticketBase64Url: string): Buffer | null => {
  const trimmed = ticketBase64Url.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const bytes = Buffer.from(trimmed, "base64url");
  if (!isValidDataTicketByteLen(bytes.byteLength)) {
    return null;
  }
  return bytes;
};

/** Builds the exact 17-byte Rex /api/data HELLO binary frame: [0x01, ...16-byte ticket]. */
export const buildRexDataHelloFrame = (ticketBytes: Buffer): Buffer => {
  if (!isValidDataTicketByteLen(ticketBytes.byteLength)) {
    throw new Error("Rex data.connect ticket must decode to exactly 16 bytes");
  }
  const out = Buffer.alloc(REX_DATA_HELLO_BYTES);
  out[0] = REX_DATA_HELLO_OPCODE;
  ticketBytes.copy(out, 1, 0, REX_DATA_TICKET_BYTES);
  return out;
};

/** Builds the exact 25-byte Rex /api/data RESUME binary frame: [0x02, ...16-byte token, ...u64 LE offset]. */
export const buildRexDataResumeFrame = (
  reconnectToken: Buffer,
  receivedBytes: number
): Buffer => {
  if (!isValidDataTicketByteLen(reconnectToken.byteLength)) {
    throw new Error("Rex reconnect token must be exactly 16 bytes");
  }
  const out = Buffer.alloc(REX_DATA_RESUME_BYTES);
  out[0] = REX_DATA_RESUME_OPCODE;
  reconnectToken.copy(out, 1, 0, REX_DATA_TICKET_BYTES);
  const safeOffset = BigInt.asUintN(
    64,
    BigInt(Math.max(0, Math.floor(receivedBytes)))
  );
  out.writeBigUInt64LE(safeOffset, 17);
  return out;
};

/** Parses a Rex /api/data server WELCOME (32+ bytes) or REJECT (2 bytes [0x00, 0x01..0x07]) reply frame. */
export const parseRexDataHandshakeReply = (
  frame: Buffer
): RexDataHandshakeReply => {
  const len = frame.byteLength;
  if (
    len === REX_DATA_REJECT_BYTES &&
    isValidRejectFrame(len, frame.readUInt8(0), frame.readUInt8(1))
  ) {
    const code = frame.readUInt8(1);
    return { code, kind: "reject", reason: classifyDataRejectReason(code) };
  }
  if (isValidWelcomeFrameLen(len)) {
    const reconnectToken = Buffer.from(
      frame.subarray(0, REX_DATA_TICKET_BYTES)
    );
    const channelNonceHex = frame
      .subarray(REX_DATA_TICKET_BYTES, REX_DATA_WELCOME_BYTES)
      .toString("hex");
    return { channelNonceHex, kind: "welcome", reconnectToken };
  }
  return {
    kind: "protocol_error",
    reason: `unexpected_handshake_frame_len_${len}`,
  };
};

/** Ensures a UTF-8 string is strictly within the 64 KiB (65,536 byte) streaming ceiling, preserving the trailing viewport cleanly. */
const capUtf8BytesTo64KiB = (text: string): string => {
  const byteLen = Buffer.byteLength(text, "utf8");
  if (isPtyChunkWithin64KiB(byteLen)) {
    return text;
  }
  const rawBuf = Buffer.from(text, "utf8");
  let start = rawBuf.byteLength - REX_PTY_CHUNK_MAX_BYTES;
  while (start < rawBuf.byteLength && (rawBuf.readUInt8(start) & 192) === 128) {
    start += 1;
  }
  return rawBuf.subarray(start).toString("utf8");
};

/** Strips Rex nonce control sequences and OSC-52 clipboard injections, then enforces the strict 64 KiB byte ceiling. */
export const sanitizePtyDeltaChunk = (
  raw: string,
  channelNonceHex = ""
): string => {
  const withoutNonce = stripRexNonceControlSequences(raw, channelNonceHex);
  const withoutOsc52 = stripUnsafeOsc52(withoutNonce);
  const charCapped = capVtChunk(withoutOsc52, REX_PTY_CHUNK_MAX_BYTES);
  return capUtf8BytesTo64KiB(charCapped);
};

/** Encodes a bridge-to-browser binary PTY WebSocket payload [frameType, ...utf8Bytes] capped strictly to 64 KiB. */
export const encodeBridgePtyFrame = (
  frameType: number,
  payloadUtf8: string
): Buffer => {
  const boundedText = capUtf8BytesTo64KiB(payloadUtf8);
  const bodyBuf = Buffer.from(boundedText, "utf8");
  const out = Buffer.allocUnsafe(1 + bodyBuf.byteLength);
  out[0] = frameType & 255;
  bodyBuf.copy(out, 1);
  return out;
};

/** Encodes an RFC 6455 WebSocket frame (FIN=1, optional 4-byte client mask) enforcing the 1 MiB data frame ceiling. */
export const encodeWsFrame = (
  opcode: number,
  payload: Buffer,
  mask: boolean
): Buffer => {
  const len = payload.byteLength;
  if (!isDataFrameWithinCeiling(len)) {
    throw new Error("WebSocket frame exceeds 1 MiB data ceiling");
  }
  const extLenBytes = len < 126 ? 0 : len < 65_536 ? 2 : 8;
  const maskBytes = mask ? 4 : 0;
  const headerLen = 2 + extLenBytes + maskBytes;
  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = 128 | (opcode & 15);
  const maskFlag = mask ? 128 : 0;
  if (extLenBytes === 0) {
    out[1] = maskFlag | len;
  } else if (extLenBytes === 2) {
    out[1] = maskFlag | 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = maskFlag | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }
  if (mask) {
    const maskKey = randomBytes(4);
    const maskOffset = 2 + extLenBytes;
    maskKey.copy(out, maskOffset);
    for (let i = 0; i < len; i += 1) {
      out[headerLen + i] = payload.readUInt8(i) ^ maskKey.readUInt8(i & 3);
    }
    return out;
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
    if (avail < 4) {
      return null;
    }
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  }
  if (lenCode === 127) {
    if (avail < 10) {
      return null;
    }
    payloadLen = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const headerLen = offset + (masked ? 4 : 0);
  if (avail < headerLen) {
    return null;
  }
  return { headerLen, masked, opcode, payloadLen };
};

/** Decodes one complete RFC 6455 frame from a byte buffer while enforcing maxFrameBytes. */
export const decodeNextWsFrame = (
  buf: Buffer,
  maxFrameBytes: number
): WsDecodeStep => {
  const hdr = parseWsFrameHeader(buf);
  if (hdr === null) {
    return { kind: "need_more" };
  }
  if (
    hdr.payloadLen > maxFrameBytes ||
    !isControlFrameWithinCeiling(hdr.payloadLen)
  ) {
    return { kind: "error", reason: "ws_frame_exceeded_ceiling" };
  }
  const totalLen = hdr.headerLen + hdr.payloadLen;
  if (buf.byteLength < totalLen) {
    return { kind: "need_more" };
  }
  const payload = Buffer.allocUnsafe(hdr.payloadLen);
  buf.copy(payload, 0, hdr.headerLen, totalLen);
  if (hdr.masked) {
    const maskOffset = hdr.headerLen - 4;
    for (let i = 0; i < hdr.payloadLen; i += 1) {
      payload[i] = payload.readUInt8(i) ^ buf.readUInt8(maskOffset + (i & 3));
    }
  }
  return { consumed: totalLen, kind: "frame", opcode: hdr.opcode, payload };
};

/** Creates an incremental RFC 6455 WebSocket frame decoder handling arbitrary TCP fragmentation under a bounded maxFrameBytes ceiling. */
export const createWsFrameDecoder = (
  maxFrameBytes: number,
  onFrame: (opcode: number, payload: Buffer) => void,
  onError: (reason: string) => void
): WsFrameDecoder => {
  let acc = Buffer.alloc(0);
  return {
    push: (chunk: Buffer) => {
      acc = Buffer.concat([acc, chunk]);
      while (acc.byteLength > 0) {
        const step = decodeNextWsFrame(acc, maxFrameBytes);
        if (step.kind === "need_more") {
          return;
        }
        if (step.kind === "error") {
          acc = Buffer.alloc(0);
          onError(step.reason || "ws_protocol_error");
          return;
        }
        acc = Buffer.from(acc.subarray(step.consumed || 0));
        onFrame(step.opcode || 0, step.payload || Buffer.alloc(0));
      }
    },
    reset: () => {
      acc = Buffer.alloc(0);
    },
  };
};

/** Verifies HTTP 101 Switching Protocols, Sec-WebSocket-Accept, and expected rex.data.terminal.v1 or rex.control.v1 subprotocol on Rex WebSocket handshake. */
const validateUpgradeResponse = (
  rawHeaders: string,
  expectedAccept: string,
  subprotocol: string
): string | null => {
  const lines = rawHeaders.split("\r\n");
  const statusLine = lines[0] || "";
  if (!statusLine.includes(" 101 ")) {
    return `ws_upgrade_failed: ${statusLine}`;
  }
  let acceptHdr = "";
  let protoHdr = "";
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      const k = line.slice(0, colon).trim().toLowerCase();
      const v = line.slice(colon + 1).trim();
      if (k === "sec-websocket-accept") {
        acceptHdr = v;
      }
      if (k === "sec-websocket-protocol") {
        protoHdr = v;
      }
    }
  }
  if (acceptHdr !== expectedAccept) {
    return "ws_invalid_accept_key";
  }
  if (
    subprotocol === REX_CONTROL_SUBPROTOCOL &&
    protoHdr.length > 0 &&
    !hasControlV1Subprotocol(protoHdr)
  ) {
    return "ws_subprotocol_mismatch";
  }
  if (
    subprotocol === REX_DATA_SUBPROTOCOL &&
    protoHdr.length > 0 &&
    !hasTerminalV1Subprotocol(protoHdr)
  ) {
    return "ws_subprotocol_mismatch";
  }
  return null;
};

/** Opens a node:net Socket to a Rex Unix domain socket path or loopback TCP host:port. */
const openRawDataSocket = (endpoint: RexDataEndpoint): Socket => {
  if (endpoint.socketPath) {
    return createConnection({ path: endpoint.socketPath });
  }
  return createConnection({
    host: endpoint.host || "127.0.0.1",
    port: endpoint.port || 0,
  });
};

/** Connects to Rex /api/data with subprotocol rex.data.terminal.v1, completes the 17-byte HELLO / 32-byte WELCOME binary handshake, streams sanitized <=64 KiB PTY deltas within a sub-50ms flush window, and automatically reconnects via the 25-byte RESUME frame ([0x02, token, u64 LE offset]) on transient socket drops. */
export const openRexDataStream = (
  options: RexDataStreamOptions
): Promise<RexDataStreamHandle> =>
  new Promise<RexDataStreamHandle>((resolve, reject) => {
    const ticketBytes = decodeRexDataTicket(options.ticket);
    if (ticketBytes === null) {
      reject(
        new Error("Invalid data.connect ticket (expected 16-byte base64url)")
      );
      return;
    }
    const subprotocol = options.subprotocol || REX_DATA_SUBPROTOCOL;
    const reqFlushMs = options.flushIntervalMs || REX_PTY_FLUSH_INTERVAL_MS;
    const flushMs = isSub50MsFlushWindow(reqFlushMs)
      ? reqFlushMs
      : REX_PTY_FLUSH_INTERVAL_MS;
    const handshakeTimeoutMs =
      typeof options.handshakeTimeoutMs === "number"
        ? Math.max(1, Math.floor(options.handshakeTimeoutMs))
        : 5000;
    const maxResumeAttempts =
      typeof options.maxResumeAttempts === "number"
        ? Math.max(0, Math.floor(options.maxResumeAttempts))
        : REX_DATA_RESUME_MAX_ATTEMPTS;
    const resumeBaseDelayMs =
      typeof options.resumeBaseDelayMs === "number"
        ? Math.max(0, Math.floor(options.resumeBaseDelayMs))
        : REX_DATA_RESUME_BASE_DELAY_MS;
    const resumeMaxDelayMs =
      typeof options.resumeMaxDelayMs === "number"
        ? Math.max(0, Math.floor(options.resumeMaxDelayMs))
        : REX_DATA_RESUME_MAX_DELAY_MS;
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
        clearTimeout(handshakeTimer);
        handshakeTimer = null;
      }
    };
    const clearResumeTimer = () => {
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
    };
    const flushPending = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingText.length === 0) {
        return;
      }
      const rawBatch = pendingText;
      pendingText = "";
      pendingSinceMs = 0;
      const sanitized = sanitizePtyDeltaChunk(rawBatch, channelNonceHex);
      if (sanitized.length > 0) {
        options.onChunk(sanitized, { receivedBytes, snapshotReset: false });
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
          if (sockToClose.writable) {
            sockToClose.end(encodeWsFrame(8, Buffer.alloc(0), true));
          } else {
            sockToClose.destroy();
          }
        } catch (_err) {
          sockToClose.destroy();
        }
      }
      if (options.onClose) {
        options.onClose(reason);
      }
    };
    const failTerminal = (reason: string) => {
      if (!settled) {
        settled = true;
        reject(new Error(reason));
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
      if (
        shouldCoalescePtyFlush(
          bufBytes,
          now - pendingSinceMs,
          REX_PTY_CHUNK_MAX_BYTES,
          flushMs
        )
      ) {
        flushPending();
        return;
      }
      if (flushTimer === null) {
        flushTimer = setTimeout(() => flushPending(), flushMs);
      }
    };
    let openAttempt = ((_isResume: boolean) => {
      return;
    }) as (isResume: boolean) => void;
    const handleTransientDrop = (gen: number, reason: string) => {
      if (closed || gen !== connGen) {
        return;
      }
      connGen += 1;
      clearHandshakeTimer();
      const droppedSock = activeSock;
      activeSock = null;
      if (droppedSock !== null) {
        try {
          droppedSock.destroy();
        } catch (_err) {}
      }
      flushPending();
      if (!hasWelcomedOnce) {
        failTerminal(reason);
        return;
      }
      if (
        !shouldAttemptDataResume(
          hasWelcomedOnce,
          closed,
          false,
          consecutiveResumeAttempts,
          maxResumeAttempts,
          reconnectToken.byteLength
        )
      ) {
        closeStream(reason);
        return;
      }
      consecutiveResumeAttempts += 1;
      const delayMs = computeDataResumeDelayMs(
        consecutiveResumeAttempts,
        resumeBaseDelayMs,
        resumeMaxDelayMs
      );
      clearResumeTimer();
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        if (!closed) {
          openAttempt(true);
        }
      }, delayMs);
    };
    openAttempt = (isResume: boolean) => {
      if (closed) {
        return;
      }
      connGen += 1;
      const myGen = connGen;
      const wsKey = randomBytes(16).toString("base64");
      const expectedAccept = computeWsAcceptKey(wsKey);
      const sock = openRawDataSocket(options.endpoint);
      activeSock = sock;
      let upgraded = false;
      let attemptWelcomed = false;
      let httpBuf = Buffer.alloc(0);
      clearHandshakeTimer();
      handshakeTimer = setTimeout(() => {
        if (!closed && myGen === connGen && !attemptWelcomed) {
          handleTransientDrop(myGen, "rex_data_handshake_timeout");
        }
      }, handshakeTimeoutMs);
      const handleWsFrame = (opcode: number, payload: Buffer) => {
        if (closed || myGen !== connGen) {
          return;
        }
        if (opcode === 9) {
          if (sock.writable) {
            sock.write(encodeWsFrame(10, payload, true));
          }
          return;
        }
        if (opcode === 8) {
          closeStream("remote_close");
          return;
        }
        if (!attemptWelcomed) {
          clearHandshakeTimer();
          const reply = parseRexDataHandshakeReply(payload);
          if (reply.kind !== "welcome") {
            failTerminal(reply.reason || "rex_data_rejected");
            return;
          }
          attemptWelcomed = true;
          channelNonceHex = reply.channelNonceHex || channelNonceHex;
          reconnectToken = reply.reconnectToken || reconnectToken;
          if (!hasWelcomedOnce) {
            hasWelcomedOnce = true;
            settled = true;
            resolve({
              channelNonceHex,
              close: () => closeStream("client_close"),
              getChannelNonceHex: () => channelNonceHex,
              getReceivedBytes: () => receivedBytes,
              getReconnectToken: () => reconnectToken,
              getResumeCount: () => resumeCount,
              reconnectToken,
            });
            return;
          }
          const completedAttempt = consecutiveResumeAttempts;
          consecutiveResumeAttempts = 0;
          resumeCount += 1;
          if (options.onResume) {
            options.onResume({
              attempt: completedAttempt,
              channelNonceHex,
              receivedBytes,
              reconnectToken,
              resumeCount,
            });
          }
          return;
        }
        if (opcode !== 2 && opcode !== 1) {
          return;
        }
        receivedBytes += payload.byteLength;
        const headAscii = payload.subarray(0, 8).toString("ascii");
        if (!firstDataSeen && isGhosttySnapshotPrefix(headAscii)) {
          firstDataSeen = true;
          if (options.onGhosttySnapshot) {
            options.onGhosttySnapshot();
          }
          return;
        }
        firstDataSeen = true;
        return enqueueLiveText(payload.toString("utf8"));
      };
      const decoder = createWsFrameDecoder(
        REX_DATA_MAX_BYTES,
        handleWsFrame,
        (reason: string) => {
          if (closed || myGen !== connGen) {
            return;
          }
          return failTerminal(reason);
        }
      );
      sock.on("connect", () => {
        if (closed || myGen !== connGen) {
          return;
        }
        const ep = options.endpoint;
        const hostHdr = ep.port
          ? `${ep.host || "127.0.0.1"}:${ep.port}`
          : "localhost";
        const reqText = `${"GET /api/data HTTP/1.1\r\nHost: "}${hostHdr}${"\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: "}${wsKey}${"\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: "}${subprotocol}${"\r\n\r\n"}`;
        return sock.write(reqText);
      });
      sock.on("data", (chunk: Buffer) => {
        if (closed || myGen !== connGen) {
          return;
        }
        if (upgraded) {
          decoder.push(chunk);
          return;
        }
        httpBuf = Buffer.concat([httpBuf, chunk]);
        const sepIdx = httpBuf.indexOf(HTTP_HEADER_END_BUF);
        if (sepIdx < 0) {
          return;
        }
        const hdrStr = httpBuf.subarray(0, sepIdx).toString("utf8");
        const err = validateUpgradeResponse(
          hdrStr,
          expectedAccept,
          subprotocol
        );
        if (err !== null) {
          if (isResume && err !== "ws_subprotocol_mismatch") {
            handleTransientDrop(myGen, err);
          } else {
            failTerminal(err);
          }
          return;
        }
        upgraded = true;
        const remainder = httpBuf.subarray(sepIdx + 4);
        httpBuf = Buffer.alloc(0);
        const handshakePayload = isResume
          ? buildRexDataResumeFrame(reconnectToken, receivedBytes)
          : buildRexDataHelloFrame(ticketBytes);
        sock.write(encodeWsFrame(2, handshakePayload, true));
        if (remainder.byteLength > 0) {
          decoder.push(remainder);
        }
      });
      sock.on("error", (err: Error) => handleTransientDrop(myGen, err.message));
      return sock.on("close", () =>
        handleTransientDrop(
          myGen,
          hasWelcomedOnce ? "socket_closed" : "rex_data_socket_closed"
        )
      );
    };
    return openAttempt(false);
  });

/** Builds a compact Rex /api/control hello JSON frame guaranteed to stay within the 512-byte uncompressed hello ceiling. */
export const buildRexControlHelloPayload = (
  options: RexControlConnectionOptions
): string => {
  const clientObj = {
    kind: "agent",
    name: options.clientName || "lion-rex",
    version: options.clientVersion || "0.1.0",
    ...(options.clientLabel ? { label: options.clientLabel } : {}),
  };
  const helloObj = {
    api_min_revision: options.apiMinRevision ?? 0,
    api_revision: options.apiRevision ?? REX_SUPPORTED_MAX_API_REV,
    client: clientObj,
    type: "hello",
    ...(options.reconnectToken && options.reconnectToken.length > 0
      ? { reconnect_token: options.reconnectToken }
      : {}),
  };
  const jsonText = JSON.stringify(helloObj);
  const byteLen = Buffer.byteLength(jsonText, "utf8");
  if (!isValidControlHelloBytes(byteLen)) {
    throw new Error("Rex /api/control hello payload must be <= 512 bytes");
  }
  return jsonText;
};

/** Opens a persistent Rex /api/control (rex.control.v1) WebSocket, completes hello -> welcome -> session.bootstrap, and maintains session.attach state so data.connect succeeds directly without CLI-mode conflict errors. */
export const openRexControlConnection = (
  options: RexControlConnectionOptions
): Promise<RexControlConnection> =>
  new Promise<RexControlConnection>((resolve, reject) => {
    let helloJson = "";
    try {
      helloJson = buildRexControlHelloPayload(options);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const wsKey = randomBytes(16).toString("base64");
    const expectedAccept = computeWsAcceptKey(wsKey);
    const sock = openRawDataSocket(options.endpoint);
    const requestTimeoutMs = options.requestTimeoutMs || 10_000;
    const eventScope = options.eventScope || "session";
    let settled = false;
    let closed = false;
    let upgraded = false;
    let bootstrapped = false;
    let httpBuf = Buffer.alloc(0);
    let reqSeq = 0;
    let welcomeInfo = null as RexControlWelcome | null;
    const attachedSessions = new Set<string>();
    const attachInFlight = new Map<string, Promise<unknown>>();
    const pending = new Map<
      string,
      {
        readonly reject: (err: Error) => void;
        readonly resolve: (val: unknown) => void;
        readonly timer: ReturnType<typeof setTimeout>;
      }
    >();
    const rejectAllPending = (reason: string) => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
      }
      return pending.clear();
    };
    const closeControl = (reason: string) => {
      if (closed) {
        return;
      }
      closed = true;
      rejectAllPending(reason);
      attachInFlight.clear();
      attachedSessions.clear();
      try {
        sock.end(encodeWsFrame(8, Buffer.alloc(0), true));
      } catch (_err) {
        sock.destroy();
      }
      if (options.onClose) {
        options.onClose(reason);
      }
    };
    const failConnect = (reason: string) => {
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
      return closeControl(reason);
    };
    const handshakeTimer = setTimeout(() => {
      if (!settled) {
        failConnect("rex_control_handshake_timeout");
      }
    }, options.handshakeTimeoutMs || 5000);
    const sendTextJson = (obj: unknown) => {
      if (closed) {
        throw new Error("rex_control_closed");
      }
      const buf = Buffer.from(JSON.stringify(obj), "utf8");
      return sock.write(encodeWsFrame(1, buf, true));
    };
    const callRpc = (
      method: string,
      payload?: Readonly<Record<string, unknown>>
    ) =>
      new Promise<unknown>((res, rej) => {
        if (closed) {
          rej(new Error("rex_control_closed"));
          return;
        }
        reqSeq += 1;
        const id = String(reqSeq);
        const timer = setTimeout(() => {
          pending.delete(id);
          return rej(new Error(`rex_control_timeout: ${method}`));
        }, requestTimeoutMs);
        pending.set(id, { reject: rej, resolve: res, timer });
        try {
          sendTextJson(
            payload === undefined
              ? { id, method, type: "request" }
              : { id, method, payload, type: "request" }
          );
        } catch (err) {
          clearTimeout(timer);
          pending.delete(id);
          rej(err instanceof Error ? err : new Error(String(err)));
        }
      });
    const attachSession = async (sessionId: string) => {
      if (attachedSessions.has(sessionId)) {
        return { attached: true, session_id: sessionId };
      }
      const existing = attachInFlight.get(sessionId);
      if (existing !== undefined) {
        return await existing;
      }
      const work = callRpc("session.attach", { session_id: sessionId }).then(
        (res: unknown) => {
          attachedSessions.add(sessionId);
          return res;
        }
      );
      attachInFlight.set(sessionId, work);
      try {
        const attachedRes = await work;
        attachInFlight.delete(sessionId);
        return attachedRes;
      } catch (err) {
        attachInFlight.delete(sessionId);
        throw err;
      }
    };
    const issueDataTicket = async (
      sessionId: string,
      blockId: string,
      dataRefId = "terminal",
      subprotocol: string = REX_DATA_SUBPROTOCOL
    ) => {
      await attachSession(sessionId);
      if (
        !canIssueControlDataConnect(
          !closed,
          bootstrapped,
          attachedSessions.has(sessionId)
        )
      ) {
        throw new Error("rex_control_not_attached_for_data_connect");
      }
      try {
        const res = (await callRpc("data.connect", {
          block_id: blockId,
          data_ref_id: dataRefId,
          session_id: sessionId,
          subprotocol,
        })) as RexControlDataTicket;
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes("conflict")) {
          throw err;
        }
        attachedSessions.delete(sessionId);
        await attachSession(sessionId);
        const retryRes = (await callRpc("data.connect", {
          block_id: blockId,
          data_ref_id: dataRefId,
          session_id: sessionId,
          subprotocol,
        })) as RexControlDataTicket;
        return retryRes;
      }
    };
    const handleControlMessage = (raw: string) => {
      let msg = null as Record<string, unknown> | null;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch (_err) {
        return;
      }
      if (msg === null || typeof msg !== "object") {
        return;
      }
      const msgType = msg.type;
      if (msgType === "welcome") {
        if (welcomeInfo !== null) {
          return;
        }
        const proto =
          typeof msg.protocol === "string" ? (msg.protocol as string) : "";
        const limits = msg.limits as
          | { readonly max_message_bytes?: number }
          | undefined;
        const maxBytes =
          typeof limits?.max_message_bytes === "number"
            ? (limits.max_message_bytes as number)
            : 0;
        if (!isValidControlWelcome(proto, maxBytes)) {
          clearTimeout(handshakeTimer);
          failConnect("rex_control_invalid_welcome");
          return;
        }
        const clientMeta = msg.client as
          | {
              readonly id?: string;
              readonly reconnect_token?: string;
              readonly resumed?: boolean;
            }
          | undefined;
        welcomeInfo = {
          apiRevision:
            typeof msg.api_revision === "number"
              ? (msg.api_revision as number)
              : 0,
          clientId:
            typeof clientMeta?.id === "string" ? (clientMeta.id as string) : "",
          maxMessageBytes: maxBytes,
          protocol: proto,
          reconnectToken:
            typeof clientMeta?.reconnect_token === "string"
              ? (clientMeta.reconnect_token as string)
              : "",
          resumed: clientMeta?.resumed === true,
        };
        callRpc("session.bootstrap", {
          attach_session_ids: [],
          event_scope: eventScope,
        })
          .then(() => {
            clearTimeout(handshakeTimer);
            bootstrapped = true;
            settled = true;
            return resolve({
              attachSession,
              call: callRpc,
              close: () => closeControl("client_close"),
              isAttached: (sid: string) => attachedSessions.has(sid),
              isBootstrapped: () => bootstrapped,
              isOpen: () => !closed,
              issueDataTicket,
              welcome: welcomeInfo as RexControlWelcome,
            });
          })
          .catch((err: unknown) => {
            clearTimeout(handshakeTimer);
            return failConnect(
              err instanceof Error ? err.message : String(err)
            );
          });
        return;
      }
      if (msgType === "response") {
        const id = typeof msg.id === "string" ? (msg.id as string) : "";
        const entry = pending.get(id);
        if (entry === undefined) {
          return;
        }
        clearTimeout(entry.timer);
        pending.delete(id);
        const errObj = msg.error as
          | {
              readonly code?: string;
              readonly message?: string;
              readonly status?: number;
            }
          | null
          | undefined;
        if (errObj !== null && errObj !== undefined) {
          const code = errObj.code || "internal";
          const errMsg = errObj.message || "rex control rpc error";
          entry.reject(new Error(`rex_control_rpc_error (${code}): ${errMsg}`));
          return;
        }
        entry.resolve(msg.payload);
        return;
      }
      if (msgType === "event") {
        const evPayload = msg.payload as
          | {
              readonly payload?: { readonly session_id?: string };
              readonly type?: string;
            }
          | undefined;
        if (
          evPayload?.type === "session_destroyed" &&
          typeof evPayload?.payload?.session_id === "string"
        ) {
          attachedSessions.delete(evPayload.payload.session_id as string);
        }
        if (options.onEvent) {
          options.onEvent(msg);
        }
      }
    };
    const decoder = createWsFrameDecoder(
      REX_CONTROL_MAX_BYTES,
      (opcode: number, payload: Buffer) => {
        if (opcode === 9) {
          sock.write(encodeWsFrame(10, payload, true));
          return;
        }
        if (opcode === 8) {
          const closeReason =
            payload.byteLength > 2
              ? payload.subarray(2).toString("utf8")
              : "remote_close";
          if (settled) {
            closeControl(closeReason);
          } else {
            clearTimeout(handshakeTimer);
            failConnect(`rex_control_closed: ${closeReason}`);
          }
          return;
        }
        if (opcode === 1) {
          handleControlMessage(payload.toString("utf8"));
        }
      },
      (reason: string) => {
        clearTimeout(handshakeTimer);
        return failConnect(reason);
      }
    );
    sock.on("connect", () => {
      const ep = options.endpoint;
      const hostHdr = ep.port
        ? `${ep.host || "127.0.0.1"}:${ep.port}`
        : "localhost";
      const reqText = `${"GET /api/control HTTP/1.1\r\nHost: "}${hostHdr}${"\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: "}${wsKey}${"\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: "}${REX_CONTROL_SUBPROTOCOL}${"\r\n\r\n"}`;
      return sock.write(reqText);
    });
    sock.on("data", (chunk: Buffer) => {
      if (upgraded) {
        decoder.push(chunk);
        return;
      }
      httpBuf = Buffer.concat([httpBuf, chunk]);
      const sepIdx = httpBuf.indexOf(HTTP_HEADER_END_BUF);
      if (sepIdx < 0) {
        return;
      }
      const hdrStr = httpBuf.subarray(0, sepIdx).toString("utf8");
      const err = validateUpgradeResponse(
        hdrStr,
        expectedAccept,
        REX_CONTROL_SUBPROTOCOL
      );
      if (err !== null) {
        clearTimeout(handshakeTimer);
        failConnect(err);
        return;
      }
      upgraded = true;
      const remainder = httpBuf.subarray(sepIdx + 4);
      httpBuf = Buffer.alloc(0);
      sock.write(encodeWsFrame(1, Buffer.from(helloJson, "utf8"), true));
      if (remainder.byteLength > 0) {
        decoder.push(remainder);
      }
    });
    sock.on("error", (err: Error) => {
      clearTimeout(handshakeTimer);
      return failConnect(err.message);
    });
    return sock.on("close", () => {
      clearTimeout(handshakeTimer);
      if (settled) {
        closeControl("socket_closed");
      } else {
        failConnect("rex_control_socket_closed");
      }
    });
  });

/** Creates a lazy, auto-reconnecting persistent Rex /api/control session manager that reuses one bootstrapped WebSocket and reconnect_token for session.attach + data.connect ticket issuance. */
export const createRexControlSessionManager = (
  options: RexControlConnectionOptions
): RexControlSessionManager => {
  let active = null as RexControlConnection | null;
  let inFlight = null as Promise<RexControlConnection> | null;
  let lastReconnectToken = options.reconnectToken || "";
  let disposed = false;
  const getConnection = async () => {
    if (disposed) {
      throw new Error("rex_control_manager_disposed");
    }
    if (active !== null && active.isOpen()) {
      return active;
    }
    if (inFlight !== null) {
      return await inFlight;
    }
    const connPromise = openRexControlConnection({
      ...options,
      ...(lastReconnectToken.length > 0
        ? { reconnectToken: lastReconnectToken }
        : {}),
      onClose: (reason: string) => {
        active = null;
        if (options.onClose) {
          options.onClose(reason);
        }
      },
    }).then((conn: RexControlConnection) => {
      if (disposed) {
        conn.close();
        throw new Error("rex_control_manager_disposed");
      }
      active = conn;
      if (conn.welcome.reconnectToken.length > 0) {
        lastReconnectToken = conn.welcome.reconnectToken;
      }
      return conn;
    });
    inFlight = connPromise;
    try {
      const resConn = await connPromise;
      inFlight = null;
      return resConn;
    } catch (err) {
      inFlight = null;
      throw err;
    }
  };
  return {
    close: () => {
      disposed = true;
      if (active !== null) {
        active.close();
      }
      active = null;
      inFlight = null;
    },
    getConnection,
    issueDataTicket: async (
      sessionId: string,
      blockId: string,
      dataRefId = "terminal",
      subprotocol: string = REX_DATA_SUBPROTOCOL
    ) => {
      const conn = await getConnection();
      return await conn.issueDataTicket(
        sessionId,
        blockId,
        dataRefId,
        subprotocol
      );
    },
  };
};
