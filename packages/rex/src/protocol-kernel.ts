// Generated from specs/rex/protocol-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Rex wire framing ceilings, two-tier attachment fallback, subagent pane caps, event debouncing/ring limits, write-safety guard, and infinite-canvas geometry for @lionlang/rex.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] chooseRexAttachmentTier falls back to tier1-documented whenever data socket is unavailable or API revision is out of range (proved: true, proof/valid?: true)
 * - [prove] isSafeRexWriteTarget always blocks unapproved non-Lion and SSH/mosh/sudo panes (proved: true, proof/valid?: true)
 * - [prove] canAllocateSubagentPane never permits activePanes >= maxPanes (proved: true, proof/valid?: true)
 * - [prove] isDataFrameWithinCeiling rejects oversized >1MiB and negative frames (proved: true, proof/valid?: true)
 */

/** Maximum control WebSocket frame size (16 MiB, matching rweb hardened ceiling). */
export const REX_CONTROL_MAX_BYTES: number = 16_777_216;

/** Maximum data WebSocket frame size (1 MiB, matching rweb hardened ceiling). */
export const REX_DATA_MAX_BYTES: number = 1_048_576;

/** Maximum buffered Rex events in the ring buffer before oldest entries are evicted. */
export const REX_EVENT_RING_MAX_COUNT: number = 1024;

/** Maximum cumulative bytes buffered in the Rex event ring (4 MiB). */
export const REX_EVENT_RING_MAX_BYTES: number = 4_194_304;

/** Maximum terminal mirror memory budget per viewed pane (4 MiB). */
export const REX_MIRROR_PER_PANE_BYTES: number = 4_194_304;

/** Maximum total mirror memory budget across all viewed panes in the local bridge (64 MiB). */
export const REX_MIRROR_TOTAL_BYTES: number = 67_108_864;

/** Proven ceiling on concurrent viewed subagent panes under memory and LLM concurrency caps. */
export const REX_MAX_SUBAGENT_PANES: number = 10;

/** Minimum Rex Server API revision supported for Tier-2 live /api/data streaming. */
export const REX_SUPPORTED_MIN_API_REV: number = 18;

/** Maximum Rex Server API revision verified for Tier-2 live /api/data streaming. */
export const REX_SUPPORTED_MAX_API_REV: number = 31;

/** Selects tier2-live iff dataSocketReady and serverApiRev is within [minRev, maxRev]; otherwise falls back cleanly to tier1-documented. */
export const chooseRexAttachmentTier = (serverApiRev: number, dataSocketReady: boolean, minRev: number, maxRev: number): string =>
  dataSocketReady && (serverApiRev >= minRev) && (serverApiRev <= maxRev) ? "tier2-live" : "tier1-documented";

/** True iff control message byte length is non-negative and within the 16 MiB ceiling. */
export const isControlFrameWithinCeiling = (byteLength: number): boolean =>
  (byteLength >= 0) && (byteLength <= 16_777_216);

/** True iff data stream message byte length is non-negative and within the 1 MiB ceiling. */
export const isDataFrameWithinCeiling = (byteLength: number): boolean =>
  (byteLength >= 0) && (byteLength <= 1_048_576);

/** True iff spawning another Lion subagent pane stays strictly under maxPanes (default 10). */
export const canAllocateSubagentPane = (activePanes: number, maxPanes: number): boolean =>
  (activePanes >= 0) && (maxPanes > 0) && (activePanes < maxPanes);

/** True for high-frequency Rex events that should be debounced before persisting into JournaledDatabase. */
export const isHighChurnRexEvent = (eventType: string): boolean =>
  (eventType === "terminal.title_changed") || (eventType === "session_view_changed") || (eventType === "terminal.pwd_changed");

/** True iff appending incomingBytes keeps ring count <= 1024 and bytes <= 4 MiB. */
export const shouldAcceptEventIntoRing = (currentCount: number, currentBytes: number, incomingBytes: number): boolean =>
  (currentCount >= 0) && (currentBytes >= 0) && (incomingBytes >= 0) && (currentCount < 1024) && ((currentBytes + incomingBytes) <= 4_194_304);

/** Pure mirror of unsafe_rex_write invariant: allows automated terminal.write only on Lion-owned non-SSH/mosh panes unless explicitly approved. */
export const isSafeRexWriteTarget = (owner: string, processName: string, explicitApproval: boolean): boolean =>
  explicitApproval || ((owner === "lion") && (processName !== "ssh") && (processName !== "mosh") && (processName !== "sudo"));

/** Clamps infinite-canvas zoom factor to [0.25, 2.5]. */
export const clampCanvasZoom = (zoom: number): number => {
  if (zoom < 0.25) {
    return 0.25;
  }
  if (zoom > 2.5) {
    return 2.5;
  }
  return zoom;
};

/** Maps a world-space coordinate to screen space given pan offset and zoom. */
export const worldToScreenCoord = (world: number, pan: number, zoom: number): number =>
  (world * zoom) + pan;

/** Maps a screen-space coordinate back to world space given pan offset and positive zoom. */
export const screenToWorldCoord = (screen: number, pan: number, zoom: number): number =>
  (screen - pan) / zoom;

/** Exact axis-aligned bounding-box intersection check for infinite-canvas marquee multi-selection. */
export const rectsIntersect = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean =>
  (ax <= (bx + bw)) && ((ax + aw) >= bx) && (ay <= (by + bh)) && ((ay + ah) >= by);
