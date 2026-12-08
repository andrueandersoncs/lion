// Generated from specs/ui/live-shell.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Reusable browser shell mounting server-driven @lionlang/ui UiNode trees over loopback HTTP+SSE with X-Lion-Ops CSRF action dispatch (bundled to dist/live-shell.js).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyLiveStreamFailure always fails closed to auth-required on HTTP 401 regardless of streamOpen (proved: true, proof/valid?: true)
 * - [prove] classifyLiveStreamFailure never reports live when streamOpen is false or HTTP status is an error (proved: true, proof/valid?: true)
 * - [prove] livePillLabel and livePillTone map every connection state honestly and never show Live or ok when disconnected (proved: true, proof/valid?: true)
 * - [prove] formatLiveDisconnectBanner displays token re-auth guidance on 401 without bun run ops and preserves start bun run ops on offline (proved: true, proof/valid?: true)
 * - [prove] isDeduplicatedActionType and formatOptimisticActionLabel guard mutating launch actions while leaving navigation and drafts non-deduplicated (proved: true, proof/valid?: true)
 * - [prove] shouldRetryCookieBootstrapOn401 allows at most one bounded retry on HTTP 401 with an auth token and never loops (proved: true, proof/valid?: true)
 */

import { renderUi } from "./dom.ts";
import type { UiNode } from "./types.ts";

export interface LiveUiPayload {
  readonly activeTab?: string | undefined;
  readonly error?: string | undefined;
  readonly rev?: number | undefined;
  readonly tree?: UiNode | undefined;
}

export interface BusyButtonHandle {
  readonly btn: HTMLButtonElement;
  readonly origDisabled: boolean;
  readonly origLabel: string;
}

const LAUNCH_ACTION_TYPES: readonly string[] = ["start-worker", "retry-run", "run-research-cycle", "run-inbox-research", "run-research-digest", "run-scout-harvest", "run-merge-queue", "run-jaz-eval"];

const QUEUE_ACTION_TYPES: readonly string[] = ["enqueue-task", "promote-candidate", "promote-run", "enqueue-research-merge", "queue-branch", "queue-scout-lead"];

const NON_DEDUP_ACTION_TYPES: readonly string[] = ["", "update-draft", "set-tab", "set-page", "set-page-size", "clear-toast"];

/** Classifies live-shell connection state from an HTTP status code (0 for network disconnect / unknown) and SSE open flag, always failing closed to auth-required on HTTP 401. */
export const classifyLiveStreamFailure = (httpStatus: number, streamOpen: boolean): "live" | "offline" | "auth-required" => {
  if (httpStatus === 401) {
    return "auth-required";
  }
  if (streamOpen && ((httpStatus === 0) || ((httpStatus >= 200) && (httpStatus < 400)))) {
    return "live";
  }
  return "offline";
};

const LIVE_PILL_LABEL_TABLE: Readonly<Record<string, string>> = {
  "auth-required": "Auth Required",
  "offline": "Offline",
};

/** Maps a live-shell connection state to its honest topbar pill label (Live, Offline, or Auth Required). */
export const livePillLabel = (state: "live" | "offline" | "auth-required"): string =>
  LIVE_PILL_LABEL_TABLE[state] ?? "Live";

const LIVE_PILL_TONE_TABLE: Readonly<Record<string, "ok" | "warn" | "error">> = {
  "auth-required": "error",
  "offline": "warn",
};

/** Maps a live-shell connection state to its semantic @lionlang/ui badge tone (ok, warn, or error). */
export const livePillTone = (state: "live" | "offline" | "auth-required"): "ok" | "warn" | "error" =>
  LIVE_PILL_TONE_TABLE[state] ?? "ok";

const LIVE_BANNER_STATUS_ATTR_TABLE: Readonly<Record<string, string>> = {
  "auth-required": "auth-required",
  "offline": "disconnected",
};

/** Maps a live-shell connection state to the alert banner data-lion-live-status attribute value. */
export const liveBannerStatusAttr = (state: "live" | "offline" | "auth-required"): string =>
  LIVE_BANNER_STATUS_ATTR_TABLE[state] ?? "live";

/** Formats the live-shell status banner text: empty when live, token re-auth guidance on HTTP 401 (without 'bun run ops'), and reconnect instructions on network disconnect. */
export const formatLiveDisconnectBanner = (state: "live" | "offline" | "auth-required", reason: string): string => {
  if (state === "live") {
    return "";
  }
  if (state === "auth-required") {
    return "Authentication required (HTTP 401) — session token is missing or expired. Re-open the authenticated launch URL (?token=...) or reload with the active bearer token from .cache/ops-server/token-<port>.";
  }
  return `${"Disconnected from local server ("}${reason}${") — start `bun run ops` to reconnect (auto-reconnecting…)."}`;
};

/** Returns true iff a live-shell action type should suppress duplicate concurrent in-flight requests until the active POST settles. */
export const isDeduplicatedActionType = (actType: string): boolean =>
  !((NON_DEDUP_ACTION_TYPES).includes(actType));

/** Returns an immediate optimistic button label while a clicked action is in flight (Launching… for Run/Start actions, Queueing… for Enqueue/Promote actions, Verifying… for verify-models, Compacting… for compact-db, else Working…). */
export const formatOptimisticActionLabel = (actType: string, originalLabel: string): string => {
  if ((LAUNCH_ACTION_TYPES).includes(actType)) {
    return "Launching…";
  }
  if ((QUEUE_ACTION_TYPES).includes(actType)) {
    return "Queueing…";
  }
  if (actType === "verify-models") {
    return "Verifying…";
  }
  if (actType === "compact-db") {
    return "Compacting…";
  }
  if ((originalLabel).startsWith("Run ") || (originalLabel).startsWith("Start ") || (originalLabel).startsWith("Launch ")) {
    return "Launching…";
  }
  return "Working…";
};

/** Computes a deterministic in-flight deduplication key for a mutating live-shell action, or empty string for non-deduplicated navigation/draft actions. */
export const actionFlightKey = (action: unknown): string => {
  if (((typeof action) !== "object") || (action === null)) {
    return "";
  }
  const rec = action as Record<string, unknown>;
  const actType = String((rec["type"] ?? ""));
  if (!(isDeduplicatedActionType(actType))) {
    return "";
  }
  const target = String(((((rec["taskId"] ?? rec["runId"]) ?? (rec["branchName"] ?? rec["branch"])) ?? (rec["leadId"] ?? rec["id"])) ?? ""));
  return `${actType}:${target}`;
};

const beginBusyButton = (el: Element | null, actType: string): BusyButtonHandle | null => {
  if ((el === null) || (el.tagName !== "BUTTON")) {
    return null;
  }
  const btn = el as HTMLButtonElement;
  const origDisabled = btn.disabled === true;
  const origLabel = btn.textContent ?? "";
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.setAttribute("data-lion-launching", "true");
  btn.textContent = formatOptimisticActionLabel(actType, origLabel);
  return { btn, origDisabled, origLabel };
};

const endBusyButton = (handle: BusyButtonHandle | null): void => {
  if (handle === null) {
    return;
  }
  const btn = handle.btn;
  const wasLaunching = btn.getAttribute("data-lion-launching") === "true";
  btn.removeAttribute("aria-busy");
  btn.removeAttribute("data-lion-launching");
  if (wasLaunching) {
    {
      btn.disabled = handle.origDisabled;
      btn.textContent = handle.origLabel;
    }
  }
};

/** Returns true iff a 401 SSE probe may perform a single bounded same-origin cookie refresh using an available bearer authToken. */
export const shouldRetryCookieBootstrapOn401 = (httpStatus: number, hasAuthToken: boolean, alreadyAttempted: boolean): boolean =>
  (httpStatus === 401) && hasAuthToken && !(alreadyAttempted);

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
  let connectionState: "live" | "offline" | "auth-required" = "live";
  let sseGen: number = 0;
  let cookieRefreshAttempted: boolean = false;
  let probeAbort: AbortController | null = null;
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
  const findLivePillEl = () => {
  if ((typeof root.querySelector) === "function") {
    {
      const byAttr = root.querySelector("[data-lion-live-pill]");
      if (byAttr !== null) {
        return byAttr;
      }
      const byCls = root.querySelector(".lion-live-pill");
      if (byCls !== null) {
        return byCls;
      }
      const byKey = root.querySelector("[data-ui-key=\"ops-live-badge\"]");
      if (byKey !== null) {
        return byKey;
      }
    }
  }
  const stack = [root];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if ((cur === undefined) || (cur === null)) {
        continue;
      }
      const kids = cur.children;
      if (kids === undefined) {
        continue;
      }
      for (const child of kids) {
        {
          const childEl = child as HTMLElement;
          const ds = childEl.dataset;
          const hasPillCls = (childEl.classList !== undefined) && ((typeof childEl.classList.contains) === "function") && childEl.classList.contains("lion-live-pill");
          const isMatch = (childEl.getAttribute("data-lion-live-pill") !== null) || (childEl.getAttribute("data-ui-key") === "ops-live-badge") || ((ds !== undefined) && (ds.uiKey === "ops-live-badge")) || hasPillCls;
          if (isMatch) {
            return childEl;
          }
          stack.push(childEl);
        }
      }
    }
  }
  return null;
};
  const syncLivePill = (state: "live" | "offline" | "auth-required") => {
  const pill = findLivePillEl();
  if (pill === null) {
    return;
  }
  const label = livePillLabel(state);
  const tone = livePillTone(state);
  if ((pill.childNodes !== undefined) && (pill.childNodes.length === 1) && (pill.childNodes[0] !== undefined) && (pill.childNodes[0].nodeType === 3)) {
    pill.childNodes[0].textContent = label;
  }
  pill.textContent = label;
  pill.setAttribute("data-lion-live-state", state);
  if (pill.classList !== undefined) {
    {
      pill.classList.remove("is-ok");
      pill.classList.remove("is-warn");
      pill.classList.remove("is-error");
      pill.classList.add(`is-${tone}`);
    }
  }
};
  const setConnectionStatus = (nextState: "live" | "offline" | "auth-required", reason: string | undefined) => {
  if (closed) {
    return;
  }
  connectionState = nextState;
  syncLivePill(nextState);
  if (nextState === "live") {
    {
      if (bannerEl !== null) {
        bannerEl.remove();
      }
      bannerEl = null;
      return;
    }
  }
  if (nextState === "auth-required") {
    {
      sseGen += 1;
      if (probeAbort !== null) {
        {
          try {
            probeAbort.abort();
          } catch (abAuthErr) {
            undefined;
          }
          probeAbort = null;
        }
      }
      if (eventSource !== null) {
        {
          eventSource.close();
          eventSource = null;
        }
      }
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
      const parent = root.parentNode;
      if (parent !== null) {
        parent.insertBefore(bannerEl, root);
      }
    }
  }
  bannerEl.setAttribute("data-lion-live-status", liveBannerStatusAttr(nextState));
  bannerEl.style.cssText = nextState === "auth-required" ? "position:sticky;top:0;z-index:9999;background:#7c2d12;color:#fff7ed;padding:10px 16px;font:600 13px/1.4 system-ui,-apple-system,sans-serif;border-bottom:1px solid #9a3412;text-align:center;" : "position:sticky;top:0;z-index:9999;background:#7f1d1d;color:#fef2f2;padding:10px 16px;font:600 13px/1.4 system-ui,-apple-system,sans-serif;border-bottom:1px solid #991b1b;text-align:center;";
  bannerEl.textContent = formatLiveDisconnectBanner(nextState, (reason ?? "live stream offline"));
};
  let applyTree: (tree: UiNode | undefined, rev?: number) => void = (_t: UiNode | undefined, _r: number | undefined) => undefined;
  const pendingDrafts = new Map<string, { readonly action: unknown; readonly value: unknown }>();
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let sseBootTimer: ReturnType<typeof setTimeout> | null = null;
  let draftFlushInFlight: Promise<void> | null = null;
  let scrollTargetKey: string | null = null;
  let pendingActions: number = 0;
  const inFlightActionKeys = new Set<string>();
  let lastClickedBtn: Element | null = null;
  const onRootClickCapture = (ev: Event) => {
  const tgt = ev.target;
  if ((tgt !== null) && ((typeof ((tgt as Element)).closest) === "function")) {
    lastClickedBtn = ((tgt as Element)).closest("button");
  }
};
  root.addEventListener("click", onRootClickCapture, true);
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
  const flightKey = applyResponse ? actionFlightKey(action) : "";
  if ((flightKey.length > 0) && inFlightActionKeys.has(flightKey)) {
    return;
  }
  if (flightKey.length > 0) {
    inFlightActionKeys.add(flightKey);
  }
  const actType = ((typeof action) === "object") && (action !== null) ? String((((action as Record<string, unknown>))["type"] ?? "")) : "";
  const activeEl = root.ownerDocument !== null ? root.ownerDocument.activeElement : null;
  const busyEl = applyResponse ? (lastClickedBtn || activeEl) : null;
  if (applyResponse) {
    lastClickedBtn = null;
  }
  const busyHandle = applyResponse ? beginBusyButton(busyEl, actType) : null;
  if (applyResponse) {
    setActionBusy(1);
  }
  try {
    {
      const res = await fetch(withTabQuery(`${apiBase}/action`), { "body": JSON.stringify({ action, value }), "credentials": "same-origin", "headers": (authToken.length > 0 ? { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json", "X-Lion-Ops": "1" } : { "Content-Type": "application/json", "X-Lion-Ops": "1" }), "method": "POST" });
      const resStatus = (typeof res.status) === "number" ? res.status : 200;
      if (resStatus === 401) {
        {
          cookieRefreshAttempted = true;
          setConnectionStatus("auth-required", "HTTP 401");
        }
      } else if (resStatus >= 400) {
        setConnectionStatus("offline", `HTTP ${resStatus}`);
      } else {
        {
          const payload = (await res.json()) as LiveUiPayload;
          if (connectionState !== "auth-required") {
            setConnectionStatus("live", undefined);
          }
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
      }
    }
  } catch (err) {
    {
      setConnectionStatus("offline", "server unreachable");
      console.error("Lion live-shell action failed:", err);
    }
  }
  if (flightKey.length > 0) {
    inFlightActionKeys.delete(flightKey);
  }
  if (applyResponse) {
    {
      endBusyButton(busyHandle);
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
  syncLivePill(connectionState);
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
      const res = await (authToken.length > 0 ? fetch(uiUrl, { "credentials": "same-origin", "headers": { "Authorization": `Bearer ${authToken}` } }) : fetch(uiUrl, { "credentials": "same-origin" }));
      const resStatus = (typeof res.status) === "number" ? res.status : 200;
      if (resStatus === 401) {
        {
          inFlight = false;
          cookieRefreshAttempted = true;
          setConnectionStatus("auth-required", "HTTP 401");
          return;
        }
      }
      if (resStatus >= 400) {
        {
          inFlight = false;
          setConnectionStatus("offline", `HTTP ${resStatus}`);
          return;
        }
      }
      const payload = (await res.json()) as LiveUiPayload;
      if (connectionState !== "auth-required") {
        setConnectionStatus("live", undefined);
      }
      applyTree(payload.tree, payload.rev);
      inFlight = false;
    }
  } catch (err) {
    {
      inFlight = false;
      setConnectionStatus("offline", "server unreachable");
      console.error("Lion live-shell load failed:", err);
    }
  }
};
  fetchTabUi = fetchInitial;
  const probeSseDisconnect = async (gen: number, probeUrl: string) => {
  if (closed || (gen !== sseGen)) {
    return;
  }
  if (probeAbort !== null) {
    {
      try {
        probeAbort.abort();
      } catch (abPrevErr) {
        undefined;
      }
      probeAbort = null;
    }
  }
  const ctrl = (typeof AbortController) !== "undefined" ? new AbortController() : null;
  probeAbort = ctrl;
  try {
    {
      const probeRes = await (ctrl !== null ? fetch(probeUrl, { "credentials": "same-origin", "headers": { "Accept": "text/event-stream" }, "method": "GET", "signal": ctrl.signal }) : fetch(probeUrl, { "credentials": "same-origin", "headers": { "Accept": "text/event-stream" }, "method": "GET" }));
      if (ctrl !== null) {
        try {
          ctrl.abort();
        } catch (abAfterErr) {
          undefined;
        }
      }
      if (probeAbort === ctrl) {
        probeAbort = null;
      }
      if (closed || (gen !== sseGen) || (connectionState === "live")) {
        return;
      }
      const st = (typeof probeRes.status) === "number" ? probeRes.status : 0;
      const classified = classifyLiveStreamFailure(st, false);
      if (classified === "auth-required") {
        {
          if (shouldRetryCookieBootstrapOn401(st, (authToken.length > 0), cookieRefreshAttempted)) {
            {
              cookieRefreshAttempted = true;
              try {
                {
                  const bootRes = await fetch("/", { "credentials": "same-origin", "headers": { "Authorization": `Bearer ${authToken}` }, "method": "GET" });
                  if (closed || (gen !== sseGen)) {
                    return;
                  }
                  const bootSt = (typeof bootRes.status) === "number" ? bootRes.status : 0;
                  if ((bootSt >= 200) && (bootSt < 300)) {
                    {
                      reconnectSse();
                      return;
                    }
                  }
                }
              } catch (bootErr) {
                {
                  if (closed || (gen !== sseGen)) {
                    return;
                  }
                  setConnectionStatus("offline", "server unreachable");
                  return;
                }
              }
            }
          }
          setConnectionStatus("auth-required", "HTTP 401");
          return;
        }
      }
      if (st >= 400) {
        setConnectionStatus("offline", `HTTP ${st}`);
      }
    }
  } catch (probeErr) {
    {
      if (probeAbort === ctrl) {
        probeAbort = null;
      }
      if (closed || (gen !== sseGen) || (connectionState === "live")) {
        return;
      }
      setConnectionStatus("offline", "server unreachable");
    }
  }
};
  reconnectSse = () => {
  sseGen += 1;
  const myGen = sseGen;
  if (probeAbort !== null) {
    {
      try {
        probeAbort.abort();
      } catch (abReconnErr) {
        undefined;
      }
      probeAbort = null;
    }
  }
  if (eventSource !== null) {
    {
      eventSource.close();
      eventSource = null;
    }
  }
  if (closed || ((typeof EventSource) === "undefined")) {
    return;
  }
  const sseUrl = withTabQuery(`${apiBase}/events`);
  eventSource = new EventSource(sseUrl, { "withCredentials": true });
  eventSource.addEventListener("open", (() => {
  if (closed || (myGen !== sseGen)) {
    return;
  }
  lastRev = 0;
  cookieRefreshAttempted = false;
  return setConnectionStatus("live", undefined);
}));
  eventSource.addEventListener("error", (() => {
  if (closed || (myGen !== sseGen)) {
    return;
  }
  setConnectionStatus("offline", "live stream offline");
  return probeSseDisconnect(myGen, sseUrl);
}));
  return eventSource.addEventListener("ui", ((ev: Event) => {
  try {
    {
      if (closed || (myGen !== sseGen)) {
        return;
      }
      const msg = ev as MessageEvent;
      const payload = JSON.parse(String(msg.data)) as LiveUiPayload;
      cookieRefreshAttempted = false;
      setConnectionStatus("live", undefined);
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
  root.removeEventListener("click", onRootClickCapture, true);
  inFlightActionKeys.clear();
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
  if (probeAbort !== null) {
    {
      try {
        probeAbort.abort();
      } catch (abDisposeErr) {
        undefined;
      }
      probeAbort = null;
    }
  }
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

autoBootLiveShell();
