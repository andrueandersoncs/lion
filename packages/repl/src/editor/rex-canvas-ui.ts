// Generated from specs/repl/rex-canvas-ui.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure @lionlang/ui declarative views, query parameter parser, and opaque <lion-rex-canvas> island builder for the Lion x Rex infinite-canvas workspace in @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isRexCanvasEnabledFlag accepts 1 and true and rejects 0, false, and empty (proved: true, proof/valid?: true)
 * - [prove] rexAttentionTone maps all conductor attention reasons to valid tones (proved: true, proof/valid?: true)
 * - [prove] rexTierLabel distinguishes offline demo, tier 1, and tier 2 live stream (proved: true, proof/valid?: true)
 */

import type { UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers.ts";

export interface RexCanvasAttentionBadge {
  readonly block_id: string;
  readonly host_id?: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

export interface RexCanvasBridgeParams {
  readonly bridgeUrl: string | null;
  readonly enabled: boolean;
  readonly token: string | null;
}

export interface RexCanvasUiState {
  readonly activeHostId?: string;
  readonly apiRevision: number | null;
  readonly attentionNeeded?: readonly RexCanvasAttentionBadge[];
  readonly attentionQueue: readonly RexCanvasAttentionBadge[];
  readonly bridgeUrl: string | null;
  readonly connected: boolean;
  readonly hosts?: readonly { readonly connected: boolean; readonly id: string }[];
  readonly revision: number;
  readonly simulationNote: string | null;
  readonly tier: "tier1-documented" | "tier2-live";
}

/** Returns true iff a query string rex flag enables the infinite-canvas workspace. */
export const isRexCanvasEnabledFlag = (value: string): boolean =>
  (value === "1") || (value === "true");

const REX_ATTENTION_TONE_TABLE: Readonly<Record<string, "accent" | "error" | "muted" | "ok" | "warn">> = {
  "blocked_permission": "warn",
  "blocked_question": "accent",
  "done": "ok",
  "error": "error",
};

/** Maps a Datalog attention_queue reason to a verified @lionlang/ui badge tone. */
export const rexAttentionTone = (reason: string): "accent" | "error" | "muted" | "ok" | "warn" =>
  REX_ATTENTION_TONE_TABLE[reason] ?? "muted";

/** Formats the attachment tier pill for the Rex canvas toolbar. */
export const rexTierLabel = (tier: string, connected: boolean): string => {
  if (!(connected)) {
    return "Demo · Offline";
  }
  if (tier === "tier2-live") {
    return "Tier 2 · Live Stream";
  }
  return "Tier 1 · Documented API";
};

/** Parses ?rex=1&rexBridge=...&rexToken=... from a URL search string. */
export const parseRexCanvasBridgeParams = (search: string): RexCanvasBridgeParams => {
  const params = new URLSearchParams(search);
  const rexFlag = params.get("rex") ?? "";
  const rawBridge = params.get("rexBridge");
  const rawToken = params.get("rexToken");
  const bridgeUrl = (rawBridge !== null) && (rawBridge.length > 0) ? rawBridge : null;
  const token = (rawToken !== null) && (rawToken.length > 0) ? rawToken : null;
  return { bridgeUrl, "enabled": (isRexCanvasEnabledFlag(rexFlag) || (bridgeUrl !== null)), token };
};

/** Builds the verified @lionlang/ui Rex infinite-canvas shell containing the attention-queue toolbar and opaque <lion-rex-canvas> island. */
export const buildRexCanvasIslandUi = (state: RexCanvasUiState): UiNode => {
  const tierTone = state.connected ? "accent" : "muted";
  const attentionList = state.attentionNeeded ?? state.attentionQueue;
  const attentionBadges = attentionList.map(((item) => ui("badge", { "id": `rex-attn-${item.block_id}`, "tone": rexAttentionTone(item.reason) }, (item.host_id ? `[${item.host_id}] ${item.reason} · ${item.block_id}` : `${item.reason} · ${item.block_id}`))));
  return ui("stack", { "className": "rex-canvas-shell", "gap": "xs", "id": "rex-canvas-shell" }, ui("row", { "className": "rex-canvas-toolbar", "gap": "sm", "id": "rex-canvas-toolbar" }, ui("badge", { "id": "rex-tier-badge", "tone": tierTone }, rexTierLabel(state.tier, state.connected)), ui("badge", { "id": "rex-rev-badge", "tone": "muted" }, `Journal r${state.revision}`), (state.activeHostId ? ui("badge", { "id": "rex-host-badge", "tone": "accent" }, `Host · ${state.activeHostId}`) : null), ...(attentionBadges), (state.simulationNote !== null ? ui("badge", { "id": "rex-sim-note", "tone": "ok" }, state.simulationNote) : null), ui("button", { "action": { "type": "rex-sync" }, "id": "rex-btn-sync", "label": "Sync Rex", "variant": "ghost" }), ui("button", { "action": { "type": "rex-simulate-approval" }, "id": "rex-btn-assume", "label": "Simulate Approval (assuming)", "variant": "ghost" }), ui("button", { "action": { "type": "rex-toggle-view" }, "id": "rex-btn-back", "label": "Back to Graph", "variant": "primary" })), ui("island", { "attrs": { "data-active-host": (state.activeHostId ?? "local"), "data-connected": (state.connected ? "true" : "false"), "data-testid": "rex-canvas", "data-tier": state.tier }, "className": "repl-rex-canvas-island", "element": "lion-rex-canvas", "id": "rex-canvas-island", "opaque": true, "reason": "Interactive infinite-canvas workspace combining Rex terminal panes and Lion proof nodes" }));
};
