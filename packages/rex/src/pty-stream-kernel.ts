// Generated from specs/rex/pty-stream-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified real-time binary PTY streaming kernel for Rex data.connect /api/data (rex.data.terminal.v1): 64 KiB chunk ceiling, sub-50ms coalescing flush window, HELLO/RESUME/WELCOME/REJECT wire frame validation, Ghostty snapshot prefix detection, nonce-tagged rex1 control sequence stripping, Sec-WebSocket-Protocol bearer auth parsing, and transport fallback classification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isPtyChunkWithin64KiB and isSub50MsFlushWindow enforce 64 KiB chunk ceiling and sub-50ms flush window (proved: true, proof/valid?: true)
 * - [prove] Rex /api/data HELLO ticket, WELCOME, REJECT, and GHOSTSNP frame validators match wire specification (proved: true, proof/valid?: true)
 * - [prove] classifyPtyTransportState upgrades to binary-pty-live only with Tier-2, ticket, WELCOME, and active stream (proved: true, proof/valid?: true)
 * - [prove] shouldCoalescePtyFlush flushes on 64 KiB fill or sub-50ms deadline and never on empty buffers (proved: true, proof/valid?: true)
 * - [prove] Sec-WebSocket-Protocol parser validates rex.data.terminal.v1 and extracts lion.auth bearer tokens (proved: true, proof/valid?: true)
 * - [prove] Rex /api/control hello, welcome, subprotocol, and session.bootstrap + session.attach readiness predicates hold (proved: true, proof/valid?: true)
 * - [prove] shouldAttemptDataResume and computeDataResumeDelayMs bound automatic RESUME retries and backoff (proved: true, proof/valid?: true)
 */

export type RexPtyTransportState = "binary-pty-live" | "sse-vt-snapshot" | "demo-vt";

/** Canonical WebSocket subprotocol for Rex /api/data terminal binary streams. */
export const REX_DATA_SUBPROTOCOL: string = "rex.data.terminal.v1";

/** Strict 64 KiB (65,536 bytes) per-chunk ceiling for live binary PTY streaming frames. */
export const REX_PTY_CHUNK_MAX_BYTES: number = 65_536;

/** Sub-50ms (16 ms, ~60 fps) coalescing flush window for live PTY delta streaming. */
export const REX_PTY_FLUSH_INTERVAL_MS: number = 16;

/** Sub-50ms end-to-end live PTY delivery SLA ceiling in milliseconds. */
export const REX_PTY_TARGET_LATENCY_MS: number = 50;

/** Client HELLO handshake opcode byte (0x01) on Rex /api/data. */
export const REX_DATA_HELLO_OPCODE: number = 1;

/** Client RESUME handshake opcode byte (0x02) on Rex /api/data. */
export const REX_DATA_RESUME_OPCODE: number = 2;

/** Exact decoded byte length of a single-use Rex data.connect ticket (16 bytes). */
export const REX_DATA_TICKET_BYTES: number = 16;

/** Exact byte length of a Rex /api/data HELLO frame: 1-byte opcode + 16-byte ticket = 17 bytes. */
export const REX_DATA_HELLO_BYTES: number = 17;

/** Exact byte length of a Rex /api/data RESUME frame: 1-byte opcode + 16-byte token + 8-byte u64 LE offset = 25 bytes. */
export const REX_DATA_RESUME_BYTES: number = 25;

/** Minimum byte length of a Rex /api/data server WELCOME frame (32 bytes). */
export const REX_DATA_WELCOME_BYTES: number = 32;

/** Exact byte length of a Rex /api/data server REJECT frame (2 bytes: [0x00, reason]). */
export const REX_DATA_REJECT_BYTES: number = 2;

/** 8-byte ASCII magic header prefixing binary libghostty-vt terminal snapshots on rex.data.terminal.v1. */
export const REX_GHOSTTY_SNAPSHOT_MAGIC: string = "GHOSTSNP";

/** Bridge-to-browser binary WebSocket frame type byte (0x01) carrying a full sanitized VT snapshot. */
export const REX_BRIDGE_PTY_FRAME_SNAPSHOT: number = 1;

/** Bridge-to-browser binary WebSocket frame type byte (0x02) carrying an incremental sanitized PTY delta. */
export const REX_BRIDGE_PTY_FRAME_DELTA: number = 2;

/** Bridge-to-browser binary WebSocket frame type byte (0x03) carrying JSON stream mode / unsafe_rex_write metadata. */
export const REX_BRIDGE_PTY_FRAME_MODE: number = 3;

/** Sec-WebSocket-Protocol prefix carrying the bridge bearer token without query-string token leakage. */
export const REX_WS_AUTH_SUBPROTOCOL_PREFIX: string = "lion.auth.";

/** Canonical WebSocket subprotocol for Rex /api/control JSON RPC and event sessions. */
export const REX_CONTROL_SUBPROTOCOL: string = "rex.control.v1";

/** Maximum byte length for a Rex /api/control client hello frame (must stay under 512 bytes, uncompressed). */
export const REX_CONTROL_HELLO_MAX_BYTES: number = 512;

/** Minimum max_message_bytes limit guaranteed by Rex /api/control welcome frames (64 KiB). */
export const REX_CONTROL_MIN_MAX_MESSAGE_BYTES: number = 65_536;

/** Default maximum consecutive automatic RESUME reconnect attempts after a transient /api/data socket drop. */
export const REX_DATA_RESUME_MAX_ATTEMPTS: number = 5;

/** Default base backoff delay in milliseconds before sending a 25-byte RESUME frame after a transient /api/data socket drop. */
export const REX_DATA_RESUME_BASE_DELAY_MS: number = 100;

/** Default maximum backoff delay ceiling in milliseconds between automatic RESUME reconnect attempts. */
export const REX_DATA_RESUME_MAX_DELAY_MS: number = 2000;

/** Returns true iff a live PTY chunk byte length is within [0, 65536] (64 KiB cap). */
export const isPtyChunkWithin64KiB = (byteLen: number): boolean =>
  (byteLen >= 0) && (byteLen <= 65_536);

/** Returns true iff a coalescing flush interval in milliseconds is strictly positive and strictly under 50 ms. */
export const isSub50MsFlushWindow = (flushMs: number): boolean =>
  (flushMs > 0) && (flushMs < 50);

/** Returns true iff decoded data.connect ticket bytes equal exactly 16 bytes. */
export const isValidDataTicketByteLen = (byteLen: number): boolean =>
  byteLen === 16;

/** Returns true iff a Rex /api/data WELCOME frame has at least 32 bytes. */
export const isValidWelcomeFrameLen = (byteLen: number): boolean =>
  byteLen >= 32;

/** Returns true iff a Rex /api/data frame is a canonical 2-byte REJECT [0x00, 0x01..=0x07]. */
export const isValidRejectFrame = (byteLen: number, firstByte: number, reasonByte: number): boolean =>
  (byteLen === 2) && (firstByte === 0) && (reasonByte >= 1) && (reasonByte <= 7);

/** Maps a Rex /api/data REJECT reason byte (0x01..=0x07) to a deterministic diagnostic string. */
export const classifyDataRejectReason = (code: number): string => {
  if (code === 1) {
    return "unknown_or_consumed_ticket";
  }
  if (code === 2) {
    return "expired_ticket";
  }
  if (code === 3) {
    return "unauthorized";
  }
  if (code === 4) {
    return "block_unavailable";
  }
  if (code === 5) {
    return "stream_limit_exceeded";
  }
  if (code === 6) {
    return "resume_unavailable";
  }
  if (code === 7) {
    return "subprotocol_mismatch";
  }
  return "unknown_reject";
};

/** Returns true iff an initial /api/data payload starts with the 8-byte GHOSTSNP snapshot magic. */
export const isGhosttySnapshotPrefix = (headAscii: string): boolean =>
  (headAscii).startsWith("GHOSTSNP");

/** Selects binary-pty-live iff connected on tier2-live with an issued data.connect ticket, successful WELCOME handshake, and active stream; falls back cleanly to sse-vt-snapshot when connected otherwise, or demo-vt offline. */
export const classifyPtyTransportState = (connected: boolean, tier: string, ticketIssued: boolean, wsHandshakeOk: boolean, streamActive: boolean): RexPtyTransportState => {
  if (!(connected)) {
    return "demo-vt";
  }
  if ((tier === "tier2-live") && ticketIssued && wsHandshakeOk && streamActive) {
    return "binary-pty-live";
  }
  return "sse-vt-snapshot";
};

/** Returns true iff buffered PTY bytes should flush immediately (hit maxChunkBytes ceiling or elapsedMs >= flushWindowMs). */
export const shouldCoalescePtyFlush = (bufferedBytes: number, elapsedMs: number, maxChunkBytes: number, flushWindowMs: number): boolean =>
  (bufferedBytes > 0) && ((bufferedBytes >= maxChunkBytes) || (elapsedMs >= flushWindowMs));

/** Returns true iff a comma-separated Sec-WebSocket-Protocol header includes rex.data.terminal.v1. */
export const hasTerminalV1Subprotocol = (headerValue: string): boolean => {
  const parts = (headerValue).split(",");
  const matches = (parts).filter(((p) => (p).trim() === "rex.data.terminal.v1"));
  return (matches).length > 0;
};

/** Extracts the bearer token from a Sec-WebSocket-Protocol entry prefixed with lion.auth., or empty string if absent. */
export const extractWsAuthTokenFromSubprotocol = (headerValue: string): string => {
  const parts = (headerValue).split(",");
  const matches = (parts).filter(((p) => ((p).trim()).startsWith("lion.auth.")));
  if ((matches).length > 0) {
    return (((matches).slice(0, 1)).map(((hit) => {
  const trimmed = (hit).trim();
  return (trimmed).slice(10, (trimmed).length);
}))).join("");
  }
  return "";
};

/** Returns true iff a comma-separated Sec-WebSocket-Protocol header includes rex.control.v1. */
export const hasControlV1Subprotocol = (headerValue: string): boolean => {
  const parts = (headerValue).split(",");
  const matches = (parts).filter(((p) => (p).trim() === "rex.control.v1"));
  return (matches).length > 0;
};

/** Returns true iff a serialized Rex /api/control hello JSON frame is non-empty and within the 512-byte ceiling. */
export const isValidControlHelloBytes = (byteLen: number): boolean =>
  (byteLen > 0) && (byteLen <= 512);

/** Returns true iff a Rex /api/control welcome message negotiates rex.control.v1 with max_message_bytes >= 65536. */
export const isValidControlWelcome = (protocol: string, maxMessageBytes: number): boolean =>
  (protocol === "rex.control.v1") && (maxMessageBytes >= 65_536);

/** Returns true iff a persistent /api/control WebSocket is open, bootstrapped via session.bootstrap, and attached to the target session via session.attach so data.connect will not fail with conflict. */
export const canIssueControlDataConnect = (controlReady: boolean, bootstrapped: boolean, sessionAttached: boolean): boolean =>
  controlReady && bootstrapped && sessionAttached;

/** Returns true iff an established /api/data stream may attempt an automatic 25-byte RESUME reconnect after a transient socket drop. */
export const shouldAttemptDataResume = (welcomed: boolean, clientClosed: boolean, remoteCleanClose: boolean, attempt: number, maxAttempts: number, tokenByteLen: number): boolean =>
  welcomed && !(clientClosed) && !(remoteCleanClose) && (attempt >= 0) && (attempt < maxAttempts) && isValidDataTicketByteLen(tokenByteLen);

/** Computes bounded exponential backoff delay in milliseconds for a 1-based RESUME reconnect attempt. */
export const computeDataResumeDelayMs = (attempt: number, baseDelayMs: number, maxDelayMs: number): number => {
  if ((baseDelayMs <= 0) || (maxDelayMs <= 0)) {
    return 0;
  }
  const multiplier = attempt <= 1 ? 1 : (attempt === 2 ? 2 : (attempt === 3 ? 4 : (attempt === 4 ? 8 : (attempt === 5 ? 16 : 32))));
  const rawDelay = baseDelayMs * multiplier;
  if (rawDelay > maxDelayMs) {
    return maxDelayMs;
  }
  return rawDelay;
};
