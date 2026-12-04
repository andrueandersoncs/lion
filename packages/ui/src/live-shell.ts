// Generated from specs/ui/live-shell.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Reusable browser shell mounting server-driven @lionlang/ui UiNode trees over loopback HTTP+SSE with X-Lion-Ops CSRF action dispatch (bundled to dist/live-shell.js).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { renderUi } from "./dom.ts";
import type { UiNode } from "./types.ts";

export interface LiveUiPayload {
  readonly error?: string | undefined;
  readonly rev?: number | undefined;
  readonly tree?: UiNode | undefined;
}

/** Mounts a server-driven @lionlang/ui container connected to <apiBase>/ui, <apiBase>/action, and <apiBase>/events. */
export const mountLiveUiShell = (root: HTMLElement, apiBase: string = "/api/ops", theme: "dark" | "light" = "light"): () => void => {
  let closed: boolean = false;
  let inFlight: boolean = false;
  let eventSource: EventSource | null = null;
  let applyTree: (tree: UiNode | undefined) => void = (_t: UiNode | undefined) => undefined;
  const dispatchAction = async (action: unknown, value: unknown) => {
  if (closed) {
    return;
  }
  try {
    {
      const res = await fetch(`${apiBase}/action`, { "body": JSON.stringify({ action, value }), "headers": { "Content-Type": "application/json", "X-Lion-Ops": "1" }, "method": "POST" });
      const payload = (await res.json()) as LiveUiPayload;
      applyTree(payload.tree);
    }
  } catch (err) {
    console.error("Lion live-shell action failed:", err);
  }
};
  applyTree = (tree: UiNode | undefined) => {
  if (closed || (tree === undefined)) {
    return;
  }
  return renderUi(tree, root, { "onAction": dispatchAction, theme });
};
  const fetchInitial = async () => {
  if (closed || inFlight) {
    return;
  }
  inFlight = true;
  try {
    {
      const res = await fetch(`${apiBase}/ui`);
      const payload = (await res.json()) as LiveUiPayload;
      applyTree(payload.tree);
      inFlight = false;
    }
  } catch (err) {
    {
      inFlight = false;
      console.error("Lion live-shell load failed:", err);
    }
  }
};
  fetchInitial();
  if ((typeof EventSource) !== "undefined") {
    {
      eventSource = new EventSource(`${apiBase}/events`);
      eventSource.addEventListener("ui", ((ev: Event) => {
  try {
    {
      const msg = ev as MessageEvent;
      const payload = JSON.parse(String(msg.data)) as LiveUiPayload;
      applyTree(payload.tree);
    }
  } catch (parseErr) {
    undefined;
  }
}));
    }
  }
  return () => {
  closed = true;
  if (eventSource !== null) {
    eventSource.close();
  }
};
};

const autoBootLiveShell = (): boolean => {
  if ((typeof document) === "undefined") {
    return false;
  }
  const boot = () => {
  const root = document.getElementById("lion-live-root");
  if (root === null) {
    return;
  }
  const apiBase = root.getAttribute("data-api-base") || "/api/ops";
  const rawTheme = root.getAttribute("data-theme");
  const theme = rawTheme === "dark" ? "dark" : "light";
  return mountLiveUiShell(root, apiBase, theme);
};
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
  return true;
};

const LIVE_SHELL_BOOTED = autoBootLiveShell();
