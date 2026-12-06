// Generated from specs/ui/live-shell.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Reusable browser shell mounting server-driven @lionlang/ui UiNode trees over loopback HTTP+SSE with X-Lion-Ops CSRF action dispatch (bundled to dist/live-shell.js).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { renderUi } from "./dom.ts";
import type { UiNode } from "./types.ts";

export interface LiveUiPayload {
  readonly activeTab?: string | undefined;
  readonly error?: string | undefined;
  readonly rev?: number | undefined;
  readonly tree?: UiNode | undefined;
}

/** Parses a safe lowercase tab slug from a URL hash string (e.g. '#workers' -> 'workers'), returning undefined if empty or invalid. */
export const readTabFromHash = (rawHash: string | undefined): string | undefined => {
  if (rawHash === undefined) {
    return undefined;
  }
  const trimmed = (((rawHash.trim()).replace(/^#+/, "")).trim()).toLowerCase();
  if ((/^[a-z0-9_-]{1,32}$/).test(trimmed)) {
    return trimmed;
  }
  return undefined;
};

/** Mounts a server-driven @lionlang/ui container connected to <apiBase>/ui, <apiBase>/action, and <apiBase>/events. */
export const mountLiveUiShell = (root: HTMLElement, apiBase: string = "/api/ops", theme: "dark" | "light" = "light"): () => void => {
  let closed: boolean = false;
  let inFlight: boolean = false;
  let lastRev: number = 0;
  let eventSource: EventSource | null = null;
  let bannerEl: HTMLElement | null = null;
  const tabHashEnabled = root.getAttribute("data-lion-tab-hash") === "1";
  const resolveAuthToken = () => {
  const attrTok = root.getAttribute("data-auth-token") ?? "";
  if ((attrTok.trim()).length > 0) {
    return attrTok.trim();
  }
  if (((typeof window) !== "undefined") && (window.location !== undefined)) {
    try {
      {
        const sp = new URLSearchParams(window.location.search);
        const qTok = sp.get("token") ?? "";
        if ((qTok.trim()).length > 0) {
          {
            sp.delete("token");
            const remQ = sp.toString();
            const cleanUrl = `${window.location.pathname}${remQ.length > 0 ? `?${remQ}` : ""}${window.location.hash}`;
            if ((window.history !== undefined) && ((typeof window.history.replaceState) === "function")) {
              window.history.replaceState(null, "", cleanUrl);
            }
            return qTok.trim();
          }
        }
      }
    } catch (tokErr) {
      undefined;
    }
  }
  return "";
};
  const authToken = resolveAuthToken();
  if ((authToken.length > 0) && ((typeof window) !== "undefined") && (window.location !== undefined) && window.location.search.includes("token=")) {
    try {
      {
        const spClean = new URLSearchParams(window.location.search);
        spClean.delete("token");
        const remQ2 = spClean.toString();
        const cleanUrl2 = `${window.location.pathname}${remQ2.length > 0 ? `?${remQ2}` : ""}${window.location.hash}`;
        if ((window.history !== undefined) && ((typeof window.history.replaceState) === "function")) {
          window.history.replaceState(null, "", cleanUrl2);
        }
      }
    } catch (scrubErr) {
      undefined;
    }
  }
  const getWindowHash = () => {
  return ((typeof window) !== "undefined") && (window.location !== undefined) ? window.location.hash : undefined;
};
  let currentTab: string | undefined = tabHashEnabled ? (readTabFromHash(getWindowHash()) ?? "overview") : undefined;
  const withTabQuery = (basePath: string) => {
  return tabHashEnabled && (currentTab !== undefined) ? `${basePath}?tab=${encodeURIComponent(currentTab)}` : basePath;
};
  const syncHashToTab = (tab: string) => {
  if (!(tabHashEnabled) || ((typeof window) === "undefined") || (window.location === undefined)) {
    return;
  }
  const wantHash = `#${tab}`;
  if (window.location.hash === wantHash) {
    return;
  }
  try {
    if ((window.history !== undefined) && ((typeof window.history.replaceState) === "function")) {
      window.history.replaceState(null, "", wantHash);
    } else {
      window.location.hash = wantHash;
    }
  } catch (hashErr) {
    undefined;
  }
};
  let reconnectSse: () => void = () => undefined;
  let fetchTabUi: () => Promise<void> = async () => undefined;
  const setDisconnected = (reason: string | undefined) => {
  if (closed) {
    return;
  }
  if (reason === undefined) {
    {
      if (bannerEl !== null) {
        bannerEl.remove();
      }
      bannerEl = null;
      return;
    }
  }
  const doc = root.ownerDocument;
  if (doc === null) {
    return;
  }
  if (bannerEl === null) {
    {
      bannerEl = doc.createElement("div");
      bannerEl.setAttribute("role", "alert");
      bannerEl.setAttribute("data-lion-live-status", "disconnected");
      bannerEl.style.cssText = "position:sticky;top:0;z-index:9999;background:#7f1d1d;color:#fef2f2;padding:10px 16px;font:600 13px/1.4 system-ui,-apple-system,sans-serif;border-bottom:1px solid #991b1b;text-align:center;";
      const parent = root.parentNode;
      if (parent !== null) {
        parent.insertBefore(bannerEl, root);
      }
    }
  }
  bannerEl.textContent = `Disconnected from local server (${reason}) — start \`bun run ops\` to reconnect (auto-reconnecting…).`;
};
  let applyTree: (tree: UiNode | undefined, rev?: number) => void = (_t: UiNode | undefined, _r: number | undefined) => undefined;
  const pendingDrafts = new Map<string, { readonly action: unknown; readonly value: unknown }>();
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let sseBootTimer: ReturnType<typeof setTimeout> | null = null;
  let draftFlushInFlight: Promise<void> | null = null;
  let scrollTargetKey: string | null = null;
  let pendingActions: number = 0;
  const scrollWindowTop = () => {
  if (((typeof window) !== "undefined") && ((typeof window.scrollTo) === "function")) {
    window.scrollTo(0, 0);
  }
};
  const autoTailLogBoxes = () => {
  const logKeys = ["ops-proc-log-code", "ops-live-worker-log-code"];
  for (const lk of logKeys) {
    {
      const el = root.querySelector(`[data-ui-key="${lk}"]`);
      if (el !== null) {
        {
          const prevLen = Number((el.getAttribute("data-lion-tail-len") ?? "0"));
          const curLen = ((el.textContent ?? "")).length;
          const nearBottom = (prevLen === 0) || (((el.scrollHeight - el.scrollTop) - el.clientHeight) <= 80);
          if ((curLen > 0) && (curLen !== prevLen) && nearBottom) {
            el.scrollTop = el.scrollHeight;
          }
          el.setAttribute("data-lion-tail-len", String(curLen));
        }
      }
    }
  }
};
  const setActionBusy = (delta: number) => {
  pendingActions = Math.max(0, (pendingActions + delta));
  if (pendingActions > 0) {
    root.setAttribute("aria-busy", "true");
  } else {
    root.removeAttribute("aria-busy");
  }
};
  const postActionNow = async (action: unknown, value: unknown, applyResponse: boolean) => {
  if (closed) {
    return;
  }
  const busyBtn = applyResponse && (root.ownerDocument !== null) ? root.ownerDocument.activeElement : null;
  if (applyResponse) {
    {
      setActionBusy(1);
      if ((busyBtn !== null) && (busyBtn.tagName === "BUTTON")) {
        busyBtn.setAttribute("aria-busy", "true");
      }
    }
  }
  try {
    {
      const res = await fetch(withTabQuery(`${apiBase}/action`), { "body": JSON.stringify({ action, value }), "headers": (authToken.length > 0 ? { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json", "X-Lion-Ops": "1" } : { "Content-Type": "application/json", "X-Lion-Ops": "1" }), "method": "POST" });
      const payload = (await res.json()) as LiveUiPayload;
      setDisconnected(undefined);
      if (tabHashEnabled && ((typeof payload.activeTab) === "string") && (payload.activeTab !== currentTab)) {
        {
          currentTab = payload.activeTab;
          syncHashToTab(payload.activeTab);
          lastRev = 0;
          reconnectSse();
          if (payload.activeTab === "workers") {
            scrollTargetKey = "ops-proc-log-card";
          } else {
            scrollWindowTop();
          }
        }
      }
      if (applyResponse) {
        {
          applyTree(payload.tree, payload.rev);
          if (((typeof action) === "object") && (action !== null)) {
            {
              const scrollId = ((action as Record<string, unknown>))["scrollTo"];
              if (((typeof scrollId) === "string") && (scrollId.length > 0)) {
                {
                  const sDoc = root.ownerDocument;
                  let sEl: Element | null = sDoc !== null ? sDoc.getElementById(scrollId) : null;
                  if (sEl === null) {
                    for (const cand of Array.from(root.querySelectorAll("[data-ui-key]"))) {
                      if (cand.getAttribute("data-ui-key") === scrollId) {
                        {
                          sEl = cand;
                          break;
                        }
                      }
                    }
                  }
                  if ((sEl !== null) && ((typeof sEl.scrollIntoView) === "function")) {
                    sEl.scrollIntoView({ "behavior": "smooth", "block": "start" });
                  }
                }
              }
            }
          }
        }
      }
    }
  } catch (err) {
    {
      setDisconnected("server unreachable");
      console.error("Lion live-shell action failed:", err);
    }
  }
  if (applyResponse) {
    {
      if ((busyBtn !== null) && (busyBtn.tagName === "BUTTON")) {
        busyBtn.removeAttribute("aria-busy");
      }
      setActionBusy(-1);
    }
  }
};
  const flushPendingDrafts = async () => {
  if (draftTimer !== null) {
    {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
  }
  if (draftFlushInFlight !== null) {
    await draftFlushInFlight;
  }
  if (pendingDrafts.size === 0) {
    return;
  }
  const entries = Array.from(pendingDrafts.values());
  pendingDrafts.clear();
  const runFlush = ((async () => {
  for (const entry of entries) {
    await postActionNow(entry.action, entry.value, false);
  }
}))();
  draftFlushInFlight = runFlush;
  await runFlush;
  if (draftFlushInFlight === runFlush) {
    draftFlushInFlight = null;
  }
};
  const dispatchAction = async (action: unknown, value: unknown) => {
  if (closed) {
    return;
  }
  const actRec = ((typeof action) === "object") && (action !== null) ? (action as Record<string, unknown>) : {  };
  if ((actRec["debounce"] === true) && ((typeof actRec["field"]) === "string")) {
    {
      pendingDrafts.set((actRec["field"] as string), { action, value });
      if (draftTimer !== null) {
        clearTimeout(draftTimer);
      }
      draftTimer = setTimeout((() => flushPendingDrafts()), 180);
      return;
    }
  }
  if (tabHashEnabled && (actRec["type"] === "set-tab")) {
    {
      const nextTab = readTabFromHash(String(((actRec["tab"] ?? value) ?? "overview"))) ?? "overview";
      await flushPendingDrafts();
      currentTab = nextTab;
      syncHashToTab(nextTab);
      lastRev = 0;
      reconnectSse();
      scrollWindowTop();
      await fetchTabUi();
      return;
    }
  }
  await flushPendingDrafts();
  return await postActionNow(action, value, true);
};
  applyTree = (tree: UiNode | undefined, rev: number | undefined = undefined) => {
  if (closed || (tree === undefined)) {
    return;
  }
  if ((rev !== undefined) && (rev < lastRev)) {
    return;
  }
  if (rev !== undefined) {
    lastRev = rev;
  }
  renderUi(tree, root, { "onAction": dispatchAction, theme });
  autoTailLogBoxes();
  if (scrollTargetKey !== null) {
    {
      const tKey = scrollTargetKey;
      scrollTargetKey = null;
      const tEl = root.querySelector(`[data-ui-key="${tKey}"]`);
      if ((tEl !== null) && ((typeof tEl.scrollIntoView) === "function")) {
        tEl.scrollIntoView({ "behavior": "smooth", "block": "start" });
      } else {
        scrollWindowTop();
      }
    }
  }
};
  const fetchInitial = async () => {
  if (closed || inFlight) {
    return;
  }
  inFlight = true;
  try {
    {
      const uiUrl = withTabQuery(`${apiBase}/ui`);
      const res = await (authToken.length > 0 ? fetch(uiUrl, { "headers": { "Authorization": `Bearer ${authToken}` } }) : fetch(uiUrl));
      const payload = (await res.json()) as LiveUiPayload;
      setDisconnected(undefined);
      applyTree(payload.tree, payload.rev);
      inFlight = false;
    }
  } catch (err) {
    {
      inFlight = false;
      setDisconnected("server unreachable");
      console.error("Lion live-shell load failed:", err);
    }
  }
};
  fetchTabUi = fetchInitial;
  reconnectSse = () => {
  if (eventSource !== null) {
    {
      eventSource.close();
      eventSource = null;
    }
  }
  if (closed || ((typeof EventSource) === "undefined")) {
    return;
  }
  eventSource = new EventSource(withTabQuery(`${apiBase}/events`));
  eventSource.addEventListener("open", (() => {
  lastRev = 0;
  return setDisconnected(undefined);
}));
  eventSource.addEventListener("error", (() => setDisconnected("live stream offline")));
  return eventSource.addEventListener("ui", ((ev: Event) => {
  try {
    {
      const msg = ev as MessageEvent;
      const payload = JSON.parse(String(msg.data)) as LiveUiPayload;
      setDisconnected(undefined);
      applyTree(payload.tree, payload.rev);
    }
  } catch (parseErr) {
    undefined;
  }
}));
};
  const onHashChange = () => {
  if (closed || !(tabHashEnabled)) {
    return;
  }
  const nextTab = readTabFromHash(getWindowHash()) ?? "overview";
  if (nextTab === currentTab) {
    return;
  }
  currentTab = nextTab;
  lastRev = 0;
  reconnectSse();
  return fetchInitial();
};
  if (tabHashEnabled && ((typeof window) !== "undefined") && ((typeof window.addEventListener) === "function")) {
    window.addEventListener("hashchange", onHashChange);
  }
  fetchInitial();
  const scheduleInitialSse = () => {
  if (((typeof document) === "undefined") || (document.readyState === "complete")) {
    reconnectSse();
  } else {
    {
      let started: boolean = false;
      const startOnce = () => {
  if (closed || started) {
    return;
  }
  started = true;
  if (sseBootTimer !== null) {
    {
      clearTimeout(sseBootTimer);
      sseBootTimer = null;
    }
  }
  return reconnectSse();
};
      if (((typeof window) !== "undefined") && ((typeof window.addEventListener) === "function")) {
        window.addEventListener("load", startOnce, { "once": true });
      }
      sseBootTimer = setTimeout(startOnce, 250);
    }
  }
};
  scheduleInitialSse();
  return () => {
  closed = true;
  if (tabHashEnabled && ((typeof window) !== "undefined") && ((typeof window.removeEventListener) === "function")) {
    window.removeEventListener("hashchange", onHashChange);
  }
  if (sseBootTimer !== null) {
    {
      clearTimeout(sseBootTimer);
      sseBootTimer = null;
    }
  }
  if (draftTimer !== null) {
    {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
  }
  pendingDrafts.clear();
  if (bannerEl !== null) {
    bannerEl.remove();
  }
  bannerEl = null;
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
