// Generated from specs/rex/vt-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified VT100/ANSI stream-routing, OSC-52 clipboard-injection stripping, byte-budget capping, and unsafe_rex_write-aligned interactive keystroke gating kernel for <lion-rex-canvas> opaque ui/island xterm.js tiles.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isVtPayloadWithinCap and capVtChunk enforce the 128 KiB per-tile ceiling (proved: true, proof/valid?: true)
 * - [prove] stripUnsafeOsc52 removes BEL, ST, and unterminated OSC 52 injections while preserving 24-bit ANSI SGR colors (proved: true, proof/valid?: true)
 * - [prove] chooseVtStreamMode separates offline demo, Tier 1 snapshot fallback, and Tier 2 live VT stream (proved: true, proof/valid?: true)
 * - [prove] shouldForwardVtKeystroke blocks unapproved user panes and sensitive ssh/sudo/su processes (proved: true, proof/valid?: true)
 * - [prove] stripRexNonceControlSequences removes matching nonce control messages and preserves ANSI VT bytes (proved: true, proof/valid?: true)
 */

/** Maximum VT100/ANSI chunk size retained per tile inside the opaque <lion-rex-canvas> ui/island (128 KiB, zero JournaledDatabase writes). */
export const REX_VT_BUFFER_MAX_BYTES: number = 131_072;

/** Returns true iff a VT100 payload size in bytes is within [0, REX_VT_BUFFER_MAX_BYTES]. */
export const isVtPayloadWithinCap = (byteLen: number): boolean =>
  (byteLen >= 0) && (byteLen <= 131_072);

/** Caps a VT100/ANSI stream chunk to at most maxChars trailing characters so live terminal tails stay bounded inside the opaque ui/island. */
export const capVtChunk = (raw: string, maxChars: number): string => {
  if (maxChars <= 0) {
    return "";
  }
  if ((raw).length > maxChars) {
    return (raw).slice(((raw).length - maxChars), (raw).length);
  }
  return raw;
};

/** Returns true iff a VT chunk contains an OSC 52 clipboard-access escape sequence (ESC ] 52 ;). */
export const hasUnsafeOsc52 = (raw: string): boolean =>
  (raw).includes("\u001b]52;");

/** Drops the body of an OSC sequence up through BEL (0x07) or ST (ESC \), or drops an unterminated sequence. */
const stripAfterOscTerminator = (tail: string): string => {
  const belIdx = (tail).indexOf("\u0007");
  const stIdx = (tail).indexOf("\u001b\\");
  const len = (tail).length;
  if ((belIdx >= 0) && ((stIdx < 0) || (belIdx < stIdx))) {
    return (tail).slice((belIdx + 1), len);
  }
  if (stIdx >= 0) {
    return (tail).slice((stIdx + 2), len);
  }
  return "";
};

/** Strips every OSC 52 clipboard-write sequence while preserving safe CSI SGR 24-bit color and cursor escape sequences. */
export const stripUnsafeOsc52 = (raw: string): string => {
  if (!(hasUnsafeOsc52(raw))) {
    return raw;
  }
  const parts = (raw).split("\u001b]52;");
  const head = (parts).at(0);
  const rest = (parts).slice(1);
  const cleaned = (rest).map(((seg) => stripAfterOscTerminator(seg)));
  return `${head}${(cleaned).join("")}`;
};

/** Splits off in-band Rex nonce-tagged APC control sequences (ESC _ rex1:<nonce>... ST/BEL) while preserving every other VT100/ANSI byte in order. */
export const stripRexNonceControlSequences = (raw: string, channelNonceHex: string): string => {
  if ((channelNonceHex).length === 0) {
    return raw;
  }
  const marker = `${"\u001b_rex1:"}${channelNonceHex}`;
  if (!((raw).includes(marker))) {
    return raw;
  }
  const parts = (raw).split(marker);
  const head = (parts).at(0);
  const rest = (parts).slice(1);
  const cleaned = (rest).map(((seg) => stripAfterOscTerminator(seg)));
  return `${head}${(cleaned).join("")}`;
};

/** Selects the VT100 rendering transport mode: tier2-vt-live when connected on Tier 2 with a data ticket and VT payload, tier1-vt-snapshot when connected otherwise, and demo-vt when offline. */
export const chooseVtStreamMode = (connected: boolean, tier: string, ticketIssued: boolean, hasVtPayload: boolean): "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live" => {
  if (!(connected)) {
    return "demo-vt";
  }
  if ((tier === "tier2-live") && ticketIssued && hasVtPayload) {
    return "tier2-vt-live";
  }
  return "tier1-vt-snapshot";
};

/** Gates interactive xterm.js keystroke forwarding in alignment with Lion's unsafe_rex_write Datalog invariant: requires allowInteractive, non-sensitive process (not ssh/sudo/su), and Lion ownership or explicit approval. */
export const shouldForwardVtKeystroke = (owner: string, processName: string, approved: boolean, allowInteractive: boolean): boolean =>
  allowInteractive && (processName !== "ssh") && (processName !== "sudo") && (processName !== "su") && ((owner === "lion") || approved);
