import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { type OpsServerHandle, startOpsServer } from "../ops-server.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import {
  makeSyntheticSnapshot,
  slugArb,
  tabArb,
} from "./ops-control-plane-fixtures.ts";

type LiveConnState = "live" | "offline" | "auth-required";

interface LiveShellModule {
  readonly classifyLiveStreamFailure: (
    httpStatus: number,
    streamOpen: boolean
  ) => LiveConnState;
  readonly formatLiveDisconnectBanner: (
    state: LiveConnState,
    reason: string
  ) => string;
  readonly liveBannerStatusAttr: (state: LiveConnState) => string;
  readonly livePillLabel: (state: LiveConnState) => string;
  readonly livePillTone: (state: LiveConnState) => "ok" | "warn" | "error";
  readonly mountLiveUiShell: (
    root: unknown,
    apiBase?: string,
    theme?: "dark" | "light"
  ) => () => void;
  readonly shouldRetryCookieBootstrapOn401: (
    httpStatus: number,
    hasAuthToken: boolean,
    alreadyAttempted: boolean
  ) => boolean;
}

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const LIVE_SHELL_URL = pathToFileURL(
  resolve(REPO_ROOT, "packages/ui/src/live-shell.ts")
).href;
const liveShell = (await import(LIVE_SHELL_URL)) as LiveShellModule;
const {
  classifyLiveStreamFailure,
  formatLiveDisconnectBanner,
  liveBannerStatusAttr,
  livePillLabel,
  livePillTone,
  mountLiveUiShell,
  shouldRetryCookieBootstrapOn401,
} = liveShell;

const DASH_CHAR_RE = /-([a-z])/g;
const SESSION_COOKIE_RE = /lion_ops_session=([^;\s]+)/;

interface FakeNode {
  addEventListener: (ev: string, fn: (e: unknown) => void) => void;
  append: (...nodes: FakeNode[]) => void;
  appendChild: (node: FakeNode) => FakeNode;
  attrs: Record<string, string>;
  childNodes: FakeNode[];
  children: FakeNode[];
  classList: {
    add: (c: string) => void;
    contains: (c: string) => boolean;
    remove: (c: string) => void;
    toggle: (c: string, force?: boolean) => boolean;
  };
  className: string;
  contains: (other: unknown) => boolean;
  dataset: Record<string, string>;
  getAttribute: (k: string) => string | null;
  hidden: boolean;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  isConnected: boolean;
  listeners: Record<string, ((ev: unknown) => void)[]>;
  nodeType: number;
  ownerDocument: unknown;
  parentElement: FakeNode | null;
  parentNode: FakeNode | null;
  querySelector: (selector: string) => FakeNode | null;
  remove: () => void;
  removeAttribute: (k: string) => void;
  removeChild: (child: FakeNode) => FakeNode;
  removeEventListener: (ev: string, fn: (e: unknown) => void) => void;
  replaceChild: (next: FakeNode, prev: FakeNode) => FakeNode;
  replaceChildren: (...nodes: FakeNode[]) => void;
  setAttribute: (k: string, v: string) => void;
  style: { cssText: string; setProperty: () => void };
  tagName: string;
  textContent: string;
}

const makeFakeNode = (tag: string, ownerDocument: unknown): FakeNode => {
  const el: FakeNode = {
    addEventListener(ev, fn) {
      el.listeners[ev] = [...(el.listeners[ev] ?? []), fn];
    },
    append(...nodes) {
      for (const n of nodes) {
        el.appendChild(n);
      }
    },
    appendChild(node) {
      node.remove();
      node.parentNode = el;
      el.childNodes.push(node);
      if (node.nodeType === 1) {
        el.children.push(node);
      }
      return node;
    },
    attrs: {},
    childNodes: [],
    children: [],
    classList: {
      add(c) {
        const parts = new Set(el.className.split(" ").filter(Boolean));
        parts.add(c);
        el.className = [...parts].join(" ");
      },
      contains(c) {
        return el.className.split(" ").includes(c);
      },
      remove(c) {
        el.className = el.className
          .split(" ")
          .filter((x) => x && x !== c)
          .join(" ");
      },
      toggle(c, force) {
        const has = el.classList.contains(c);
        const want = force === undefined ? !has : force;
        if (want) {
          el.classList.add(c);
        } else {
          el.classList.remove(c);
        }
        return want;
      },
    },
    className: "",
    contains(other) {
      if (other === el) {
        return true;
      }
      return el.children.some((c) => c.contains(other));
    },
    dataset: {},
    getAttribute(k) {
      return el.attrs[k] ?? null;
    },
    hidden: false,
    insertBefore(node, ref) {
      node.remove();
      node.parentNode = el;
      const idx = ref ? el.childNodes.indexOf(ref) : -1;
      if (idx === -1) {
        el.childNodes.push(node);
      } else {
        el.childNodes.splice(idx, 0, node);
      }
      if (node.nodeType === 1) {
        const cIdx = ref ? el.children.indexOf(ref) : -1;
        if (cIdx === -1) {
          el.children.push(node);
        } else {
          el.children.splice(cIdx, 0, node);
        }
      }
      return node;
    },
    isConnected: true,
    listeners: {},
    nodeType: tag === "#text" ? 3 : 1,
    ownerDocument,
    get parentElement() {
      return el.parentNode;
    },
    parentNode: null,
    querySelector(sel) {
      const wantClass = sel.startsWith(".") ? sel.slice(1) : undefined;
      const wantAttr =
        sel.startsWith("[") && sel.endsWith("]") ? sel.slice(1, -1) : undefined;
      const eqIdx = wantAttr?.indexOf("=") ?? -1;
      const attrName =
        wantAttr !== undefined && eqIdx >= 0
          ? wantAttr.slice(0, eqIdx)
          : wantAttr;
      const attrVal =
        wantAttr !== undefined && eqIdx >= 0
          ? wantAttr.slice(eqIdx + 1).replace(/^"|"$/g, "")
          : undefined;
      const camelKey = attrName?.startsWith("data-")
        ? attrName
            .slice(5)
            .replace(DASH_CHAR_RE, (_, ch: string) => ch.toUpperCase())
        : undefined;
      const walk = (n: FakeNode): FakeNode | null => {
        for (const c of n.children) {
          if (wantClass !== undefined && c.classList.contains(wantClass)) {
            return c;
          }
          if (attrName !== undefined) {
            const actual =
              c.attrs[attrName] ??
              (camelKey === undefined ? undefined : c.dataset[camelKey]);
            if (
              attrVal === undefined ? actual !== undefined : actual === attrVal
            ) {
              return c;
            }
          }
          const sub = walk(c);
          if (sub) {
            return sub;
          }
        }
        return null;
      };
      return walk(el);
    },
    remove() {
      if (!el.parentNode) {
        return;
      }
      const p = el.parentNode;
      p.childNodes = p.childNodes.filter((c) => c !== el);
      p.children = p.children.filter((c) => c !== el);
      el.parentNode = null;
    },
    removeAttribute(k) {
      delete el.attrs[k];
    },
    removeChild(child) {
      child.remove();
      return child;
    },
    removeEventListener(ev, fn) {
      el.listeners[ev] = (el.listeners[ev] ?? []).filter((f) => f !== fn);
    },
    replaceChild(next, prev) {
      const idx = el.childNodes.indexOf(prev);
      if (idx !== -1) {
        next.remove();
        next.parentNode = el;
        prev.parentNode = null;
        el.childNodes[idx] = next;
        const cIdx = el.children.indexOf(prev);
        if (cIdx !== -1 && next.nodeType === 1) {
          el.children[cIdx] = next;
        }
      }
      return prev;
    },
    replaceChildren(...nodes) {
      for (const c of [...el.childNodes]) {
        c.remove();
      }
      el.append(...nodes);
    },
    setAttribute(k, v) {
      el.attrs[k] = v;
    },
    style: {
      cssText: "",
      setProperty() {
        // noop
      },
    },
    tagName: tag.toUpperCase(),
    textContent: "",
  };
  return el;
};

const makeFakeDoc = () => {
  const fakeDoc: Record<string, unknown> = {
    addEventListener() {
      // noop
    },
    createElement(tag: string) {
      return makeFakeNode(tag, fakeDoc);
    },
    createElementNS(_ns: string, tag: string) {
      return makeFakeNode(tag, fakeDoc);
    },
    createTextNode(text: string) {
      const n = makeFakeNode("#text", fakeDoc);
      n.textContent = text;
      return n;
    },
  };
  return fakeDoc;
};

const httpStatusArb = Arbitrary.schema(
  Schema.Literals([0, 200, 204, 302, 400, 401, 403, 404, 421, 500, 502, 503])
);

const probeSseHeaders = (opts: {
  readonly headers?: Record<string, string>;
  readonly path: string;
  readonly port: number;
}): Promise<{
  readonly contentType: string;
  readonly status: number;
}> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        headers: opts.headers,
        host: "127.0.0.1",
        method: "GET",
        path: opts.path,
        port: opts.port,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        res.destroy();
        resolve({ contentType, status });
      }
    );
    req.on("error", reject);
    req.end();
  });

describe("Ops SSE HTTP 401 vs network disconnect, Live pill honesty, and auth cookie preservation", () => {
  it.prop(
    "verified live-shell state classifiers, pill labels/tones, banner copy, and bounded 401 cookie-bootstrap retry hold across all inputs",
    {
      alreadyAttempted: Arbitrary.schema(Schema.Boolean),
      hasAuthToken: Arbitrary.schema(Schema.Boolean),
      httpStatus: httpStatusArb,
      reason: slugArb,
      streamOpen: Arbitrary.schema(Schema.Boolean),
    },
    ({ alreadyAttempted, hasAuthToken, httpStatus, reason, streamOpen }) => {
      const state = classifyLiveStreamFailure(httpStatus, streamOpen);
      if (httpStatus === 401) {
        expect(state).toBe("auth-required");
      } else if (!streamOpen || httpStatus >= 400) {
        expect(state).toBe("offline");
      } else {
        expect(state).toBe("live");
      }

      if (state === "live") {
        expect(livePillLabel(state)).toBe("Live");
        expect(livePillTone(state)).toBe("ok");
        expect(liveBannerStatusAttr(state)).toBe("live");
        expect(formatLiveDisconnectBanner(state, reason)).toBe("");
      } else if (state === "offline") {
        expect(livePillLabel(state)).toBe("Offline");
        expect(livePillTone(state)).toBe("warn");
        expect(liveBannerStatusAttr(state)).toBe("disconnected");
        const msg = formatLiveDisconnectBanner(state, reason);
        expect(msg).toContain(reason);
        expect(msg).toContain("bun run ops");
      } else {
        expect(livePillLabel(state)).toBe("Auth Required");
        expect(livePillTone(state)).toBe("error");
        expect(liveBannerStatusAttr(state)).toBe("auth-required");
        const msg = formatLiveDisconnectBanner(state, reason);
        expect(msg).toContain("401");
        expect(msg).toContain("token");
        expect(msg).not.toContain("bun run ops");
      }

      expect(
        shouldRetryCookieBootstrapOn401(
          httpStatus,
          hasAuthToken,
          alreadyAttempted
        )
      ).toBe(httpStatus === 401 && hasAuthToken && !alreadyAttempted);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "flips Mission Control's app.lion.json topbar Live pill to Offline on network drop and Auth Required with token re-auth guidance on HTTP 401, and preserves auth credentials across tab switches",
    {
      initialTab: tabArb,
      nextTab: tabArb,
      slug: slugArb,
      token: slugArb,
    },
    ({ initialTab, nextTab, slug, token }) =>
      Effect.gen(function* () {
        const snap = makeSyntheticSnapshot(slug, 2, 150);
        const treeFor = (tab: typeof initialTab) =>
          buildOpsDashboardUi(
            snap,
            { ...createDefaultOpsUiState(), activeTab: tab },
            []
          );
        const initialTree = treeFor(initialTab);
        expect(JSON.stringify(initialTree)).toContain("lion-live-pill");
        const verified = yield* verifyUiTree(initialTree);
        expect(verified.violations).toEqual([]);
        expect(verified.hardPassed).toBe(true);

        yield* Effect.promise(async () => {
          const fakeDoc = makeFakeDoc();
          const body = makeFakeNode("body", fakeDoc);
          const root = makeFakeNode("main", fakeDoc);
          root.setAttribute("data-lion-tab-hash", "1");
          root.setAttribute("data-auth-token", token);
          body.appendChild(root);

          const hashListeners: (() => void)[] = [];
          const fakeWindow = {
            addEventListener(ev: string, fn: () => void) {
              if (ev === "hashchange") {
                hashListeners.push(fn);
              }
            },
            history: {
              replaceState(_s: unknown, _t: string, url: string) {
                if (url.startsWith("#")) {
                  fakeWindow.location.hash = url;
                }
              },
            },
            location: {
              hash: `#${initialTab}`,
              pathname: "/",
              search: "",
            },
            removeEventListener(ev: string, fn: () => void) {
              if (ev === "hashchange") {
                const idx = hashListeners.indexOf(fn);
                if (idx >= 0) {
                  hashListeners.splice(idx, 1);
                }
              }
            },
          };

          interface SseRecord {
            closed: boolean;
            readonly init: { readonly withCredentials?: boolean } | undefined;
            readonly listeners: Map<string, ((ev: unknown) => void)[]>;
            readonly url: string;
          }
          const sseRecords: SseRecord[] = [];
          class FakeEventSource {
            readonly rec: SseRecord;
            constructor(
              url: string,
              init?: { readonly withCredentials?: boolean }
            ) {
              this.rec = {
                closed: false,
                init,
                listeners: new Map(),
                url,
              };
              sseRecords.push(this.rec);
            }
            addEventListener(type: string, fn: (ev: unknown) => void) {
              this.rec.listeners.set(type, [
                ...(this.rec.listeners.get(type) ?? []),
                fn,
              ]);
            }
            close() {
              this.rec.closed = true;
            }
          }
          const emitLatestSse = (type: string, payload?: unknown) => {
            const latest = sseRecords.at(-1);
            if (!latest) {
              return;
            }
            for (const fn of latest.listeners.get(type) ?? []) {
              fn(
                payload === undefined ? {} : { data: JSON.stringify(payload) }
              );
            }
          };

          let sseProbeMode:
            | "network-error"
            | "401-invalid"
            | "401-cookie-lost" = "network-error";
          let cookieBootCalls = 0;
          const fetchCalls: {
            readonly credentials: string | undefined;
            readonly headers: Record<string, string>;
            readonly url: string;
          }[] = [];

          const globals = globalThis as Record<string, unknown>;
          const origWindow = globals.window;
          const origFetch = globalThis.fetch;
          const origEventSource = globals.EventSource;
          globals.window = fakeWindow;
          globals.EventSource = FakeEventSource;
          globalThis.fetch = ((
            url: string | URL | Request,
            init?: RequestInit
          ) => {
            const urlStr = String(url);
            const hdrs = (init?.headers ?? {}) as Record<string, string>;
            fetchCalls.push({
              credentials:
                typeof init?.credentials === "string"
                  ? init.credentials
                  : undefined,
              headers: hdrs,
              url: urlStr,
            });
            if (urlStr.startsWith("/api/ops/events")) {
              if (sseProbeMode === "network-error") {
                return Promise.reject(new TypeError("Failed to fetch"));
              }
              return Promise.resolve({ status: 401 });
            }
            if (urlStr === "/") {
              cookieBootCalls += 1;
              if (sseProbeMode === "401-cookie-lost") {
                return Promise.resolve({ status: 200 });
              }
              return Promise.resolve({ status: 401 });
            }
            const reqTab = (urlStr.split("tab=")[1] ??
              initialTab) as typeof initialTab;
            return Promise.resolve({
              json: () =>
                Promise.resolve({
                  activeTab: reqTab,
                  rev: fetchCalls.length,
                  tree: treeFor(reqTab),
                }),
              status: 200,
            });
          }) as unknown as typeof fetch;

          const dispose = mountLiveUiShell(root, "/api/ops", "light");
          try {
            await new Promise((r) => setTimeout(r, 15));
            const pill = root.querySelector(".lion-live-pill");
            expect(pill).not.toBeNull();
            expect(pill?.textContent).toBe("Live");
            expect(pill?.classList.contains("is-ok")).toBe(true);
            expect(sseRecords[0]?.init?.withCredentials).toBe(true);
            expect(sseRecords[0]?.url).toBe(
              `/api/ops/events?tab=${initialTab}`
            );
            expect(sseRecords[0]?.url).not.toContain(token);
            expect(fetchCalls[0]?.credentials).toBe("same-origin");
            expect(fetchCalls[0]?.headers.Authorization).toBe(
              `Bearer ${token}`
            );

            // 1. Network disconnect -> Offline pill + start bun run ops banner
            sseProbeMode = "network-error";
            emitLatestSse("error");
            await new Promise((r) => setTimeout(r, 15));
            expect(pill?.textContent).toBe("Offline");
            expect(pill?.classList.contains("is-warn")).toBe(true);
            expect(pill?.classList.contains("is-ok")).toBe(false);
            expect(pill?.getAttribute("data-lion-live-state")).toBe("offline");
            const offlineBanner = body.children.find(
              (c) => c.attrs["data-lion-live-status"] === "disconnected"
            );
            expect(offlineBanner).toBeDefined();
            expect(offlineBanner?.textContent).toContain("bun run ops");

            // Stream reconnect restores Live pill & removes banner
            emitLatestSse("open");
            expect(pill?.textContent).toBe("Live");
            expect(pill?.classList.contains("is-ok")).toBe(true);
            expect(
              body.children.find(
                (c) => c.attrs["data-lion-live-status"] !== undefined
              )
            ).toBeUndefined();

            // 2. Tab switch preserves withCredentials + same-origin credentials; dropped cookie recovers once via GET /
            const targetTab = nextTab === initialTab ? "queue" : nextTab;
            const beforeTabSseCount = sseRecords.length;
            fakeWindow.location.hash = `#${targetTab}`;
            for (const fn of [...hashListeners]) {
              fn();
            }
            await new Promise((r) => setTimeout(r, 15));
            expect(sseRecords.length).toBeGreaterThan(beforeTabSseCount);
            expect(sseRecords.at(-1)?.init?.withCredentials).toBe(true);
            expect(sseRecords.at(-1)?.url).toBe(
              `/api/ops/events?tab=${targetTab}`
            );
            expect(sseRecords.at(-1)?.url).not.toContain(token);
            const tabUiFetch = fetchCalls
              .filter((c) => c.url === `/api/ops/ui?tab=${targetTab}`)
              .at(-1);
            expect(tabUiFetch?.credentials).toBe("same-origin");
            expect(tabUiFetch?.headers.Authorization).toBe(`Bearer ${token}`);

            sseProbeMode = "401-cookie-lost";
            const preBootSseCount = sseRecords.length;
            emitLatestSse("error");
            await new Promise((r) => setTimeout(r, 20));
            expect(cookieBootCalls).toBe(1);
            expect(sseRecords.length).toBe(preBootSseCount + 1);
            expect(sseRecords.at(-1)?.init?.withCredentials).toBe(true);
            emitLatestSse("open");
            expect(root.querySelector(".lion-live-pill")?.textContent).toBe(
              "Live"
            );

            // 3. Genuine HTTP 401 (stale/rotated token) -> Auth Required pill + token re-auth guidance (NO 'bun run ops') + closed EventSource
            sseProbeMode = "401-invalid";
            const activeSse = sseRecords.at(-1);
            emitLatestSse("error");
            await new Promise((r) => setTimeout(r, 20));
            const authPill = root.querySelector(".lion-live-pill");
            expect(authPill?.textContent).toBe("Auth Required");
            expect(authPill?.classList.contains("is-error")).toBe(true);
            expect(authPill?.classList.contains("is-ok")).toBe(false);
            expect(authPill?.getAttribute("data-lion-live-state")).toBe(
              "auth-required"
            );
            const authBanner = body.children.find(
              (c) => c.attrs["data-lion-live-status"] === "auth-required"
            );
            expect(authBanner).toBeDefined();
            expect(authBanner?.attrs.role).toBe("alert");
            expect(authBanner?.textContent).toContain("401");
            expect(authBanner?.textContent).toContain("token");
            expect(authBanner?.textContent).not.toContain("bun run ops");
            expect(activeSse?.closed).toBe(true);
          } finally {
            dispose();
            globals.window = origWindow;
            globalThis.fetch = origFetch;
            globals.EventSource = origEventSource;
          }
        });
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "live ops-server preserves HttpOnly lion_ops_session cookie across SSE tab switches, refreshes it via Bearer GET /, and rejects stale cookies with HTTP 401",
    {
      slug: slugArb,
      tabA: tabArb,
      tabB: tabArb,
    },
    ({ slug, tabA, tabB }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-sse401-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: OpsServerHandle | undefined;
        try {
          srv = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });

          // 1. Launch URL establishes HttpOnly SameSite=Strict lion_ops_session cookie
          const rootRes = await fetch(srv.launchUrl);
          expect(rootRes.status).toBe(200);
          const cookieMatch = SESSION_COOKIE_RE.exec(
            rootRes.headers.get("set-cookie") ?? ""
          );
          expect(cookieMatch?.[1]).toBe(srv.authToken);
          const cookieHeader = `lion_ops_session=${cookieMatch?.[1] ?? ""}`;

          // 2. Preserved cookie authenticates SSE across arbitrary tab switches
          for (const tab of [tabA, tabB]) {
            const sseRes = await probeSseHeaders({
              headers: {
                Accept: "text/event-stream",
                Cookie: cookieHeader,
              },
              path: `/api/ops/events?tab=${tab}`,
              port: srv.port,
            });
            expect(sseRes.status).toBe(200);
            expect(sseRes.contentType).toContain("text/event-stream");
          }

          // 3. Missing or stale session cookie fails closed with HTTP 401 on SSE
          const unauthSse = await probeSseHeaders({
            headers: {
              Accept: "text/event-stream",
              Cookie: `lion_ops_session=stale-${slug}`,
            },
            path: `/api/ops/events?tab=${tabB}`,
            port: srv.port,
          });
          expect(unauthSse.status).toBe(401);

          // 4. Bearer GET / re-issues the session cookie for one-shot recovery when cookie was dropped
          const rehydrateRes = await fetch(`${srv.url}/`, {
            headers: { Authorization: `Bearer ${srv.authToken}` },
          });
          expect(rehydrateRes.status).toBe(200);
          expect(rehydrateRes.headers.get("set-cookie") ?? "").toContain(
            `lion_ops_session=${srv.authToken}`
          );
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
