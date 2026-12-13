import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { renderUi } from "../dom.ts";
import { mountLiveUiShell, readTabFromHash } from "../live-shell.ts";
import type { UiNode } from "../types.ts";

const DASH_CHAR_RE = /-([a-z])/g;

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
      const wantAttr =
        sel.startsWith("[") && sel.endsWith("]") ? sel.slice(1, -1) : undefined;
      const camelKey = wantAttr?.startsWith("data-")
        ? wantAttr
            .slice(5)
            .replace(DASH_CHAR_RE, (_, ch: string) => ch.toUpperCase())
        : undefined;
      const walk = (n: FakeNode): FakeNode | null => {
        for (const c of n.children) {
          if (
            wantAttr !== undefined &&
            (wantAttr in c.attrs ||
              (camelKey !== undefined && camelKey in c.dataset))
          ) {
            return c;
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

const collectText = (node: FakeNode): string =>
  node.nodeType === 3
    ? node.textContent
    : node.childNodes.map(collectText).join("");

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const makeTextTree = (label: string): UiNode => ({
  $ui: "text",
  children: [label],
  props: { id: "live-label" },
});

describe("@lionlang/ui live-shell disconnect banner and monotonic revision ordering", () => {
  it.effect.prop(
    "shows a visible disconnect alert when SSE or fetch fails, clears it on reconnect, and ignores stale revisions",
    {
      higherRev: intBetween(6, 50),
      lowerRev: intBetween(1, 5),
      slug: slugArb,
    },
    ({ higherRev, lowerRev, slug }) =>
      Effect.promise(async () => {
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
        const body = makeFakeNode("body", fakeDoc);
        const root = makeFakeNode("main", fakeDoc);
        body.appendChild(root);

        const sseListeners = new Map<string, ((ev: unknown) => void)[]>();
        let sseClosed = false;
        class FakeEventSource {
          addEventListener(type: string, fn: (ev: unknown) => void) {
            sseListeners.set(type, [...(sseListeners.get(type) ?? []), fn]);
          }
          close() {
            sseClosed = true;
          }
        }

        const emitSse = (type: string, payload?: unknown) => {
          for (const fn of sseListeners.get(type) ?? []) {
            fn(payload === undefined ? {} : { data: JSON.stringify(payload) });
          }
        };

        const origFetch = globalThis.fetch;
        const origEventSource = globalThis.EventSource;
        globalThis.EventSource =
          FakeEventSource as unknown as typeof EventSource;
        globalThis.fetch = (async () => ({
          json: async () => ({
            rev: higherRev,
            tree: makeTextTree(`fresh-${slug}`),
          }),
        })) as unknown as typeof fetch;

        const dispose = mountLiveUiShell(
          root as unknown as HTMLElement,
          "/api/ops",
          "light"
        );
        try {
          await new Promise((r) => setTimeout(r, 10));
          expect(collectText(root)).toContain(`fresh-${slug}`);
          expect(
            body.children.find(
              (c) => c.attrs["data-lion-live-status"] === "disconnected"
            )
          ).toBeUndefined();

          // Stale out-of-order SSE frame with lower rev must NOT clobber newer view
          emitSse("ui", {
            rev: lowerRev,
            tree: makeTextTree(`stale-${slug}`),
          });
          expect(collectText(root)).toContain(`fresh-${slug}`);
          expect(collectText(root)).not.toContain(`stale-${slug}`);

          // SSE error must display a visible disconnect alert banner above root
          emitSse("error");
          const banner = body.children.find(
            (c) => c.attrs["data-lion-live-status"] === "disconnected"
          );
          expect(banner).toBeDefined();
          expect(banner?.attrs.role).toBe("alert");
          expect(banner?.textContent).toContain("restart the local server");

          // Reconnect ("open") clears banner and resets rev floor for restarted server
          emitSse("open");
          expect(
            body.children.find(
              (c) => c.attrs["data-lion-live-status"] === "disconnected"
            )
          ).toBeUndefined();

          emitSse("ui", {
            rev: lowerRev,
            tree: makeTextTree(`restarted-${slug}`),
          });
          expect(collectText(root)).toContain(`restarted-${slug}`);
        } finally {
          dispose();
          expect(sseClosed).toBe(true);
          globalThis.fetch = origFetch;
          globalThis.EventSource = origEventSource;
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "renderUi preserves open ui/select menus across background re-renders (initialHidden + OPEN_SELECTS sync)",
    {
      label: slugArb,
      pollCount: intBetween(1, 5),
    },
    ({ label, pollCount }) => {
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
      const container = makeFakeNode("div", fakeDoc);
      const makeSelectTree = (tick: number): UiNode => ({
        $ui: "stack",
        children: [
          {
            $ui: "text",
            children: [`tick-${label}-${tick}`],
            props: { id: "tick-text" },
          },
          {
            $ui: "select",
            children: [],
            props: {
              id: "sel-test",
              label: "Runner",
              options: ["agy", "claude"],
              value: "agy",
            },
          },
        ],
        props: { id: "root-stack" },
      });

      renderUi(makeSelectTree(0), container as unknown as HTMLElement);
      const selectRoot = container.querySelector("[data-select-root]");
      const trigger = container.querySelector("[data-select-trigger]");
      const menu = container.querySelector("[data-select-menu]");
      expect(selectRoot).not.toBeNull();
      expect(trigger).not.toBeNull();
      expect(menu).not.toBeNull();
      expect(menu?.hidden).toBe(true);

      // User clicks trigger to open dropdown
      for (const fn of trigger?.listeners.click ?? []) {
        fn({});
      }
      expect(menu?.hidden).toBe(false);
      expect(selectRoot?.classList.contains("is-open")).toBe(true);

      // Repeated background SSE re-renders MUST NOT close the open select menu
      for (let i = 1; i <= pollCount; i += 1) {
        renderUi(makeSelectTree(i), container as unknown as HTMLElement);
        expect(menu?.hidden).toBe(false);
        expect(selectRoot?.classList.contains("is-open")).toBe(true);
        expect(trigger?.attrs["aria-expanded"]).toBe("true");
      }

      // Clicking trigger again closes it cleanly
      for (const fn of trigger?.listeners.click ?? []) {
        fn({});
      }
      expect(menu?.hidden).toBe(true);
      expect(selectRoot?.classList.contains("is-open")).toBe(false);
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "isolates multi-tab state via URL hash (?tab= on /ui, /events, /action) and reconnects SSE on hashchange",
    {
      scoped: Schema.Boolean,
      initialTab: Arbitrary.schema(
        Schema.Literals(["overview", "queue", "workers", "proofs"])
      ),
      nextTab: Arbitrary.schema(
        Schema.Literals(["researchers", "merge", "queue", "workers"])
      ),
    },
    ({ initialTab, nextTab, scoped }) =>
      Effect.promise(async () => {
        expect(readTabFromHash(`#${initialTab}`)).toBe(initialTab);
        expect(readTabFromHash(`  ##${nextTab.toUpperCase()}  `)).toBe(nextTab);
        expect(readTabFromHash("#bad/tab?x=1")).toBeUndefined();
        expect(readTabFromHash("")).toBeUndefined();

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
        const body = makeFakeNode("body", fakeDoc);
        const root = makeFakeNode("main", fakeDoc);
        root.setAttribute("data-lion-tab-hash", "1");
        if (scoped) {
          root.setAttribute("data-lion-client", "first");
        }
        const scope = scoped ? "&client=first" : "";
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
              fakeWindow.location.hash = url;
            },
          },
          location: { hash: `#${initialTab}` },
          removeEventListener(ev: string, fn: () => void) {
            if (ev === "hashchange") {
              const idx = hashListeners.indexOf(fn);
              if (idx >= 0) {
                hashListeners.splice(idx, 1);
              }
            }
          },
        };

        const sseUrls: string[] = [];
        const fetchedUrls: string[] = [];
        class FakeEventSource {
          constructor(url: string) {
            sseUrls.push(url);
          }
          addEventListener() {
            // noop
          }
          close() {
            // noop
          }
        }

        const origWindow = (globalThis as Record<string, unknown>).window;
        const origFetch = globalThis.fetch;
        const origEventSource = globalThis.EventSource;
        (globalThis as Record<string, unknown>).window = fakeWindow;
        globalThis.EventSource =
          FakeEventSource as unknown as typeof EventSource;
        globalThis.fetch = ((url: string | URL | Request) => {
          fetchedUrls.push(String(url));
          return Promise.resolve({
            json: () =>
              Promise.resolve({
                activeTab: String(url).split("tab=")[1] ?? "overview",
                rev: fetchedUrls.length,
                tree: makeTextTree(`view-${String(url)}`),
              }),
          });
        }) as unknown as typeof fetch;

        const dispose = mountLiveUiShell(
          root as unknown as HTMLElement,
          "/api/ops",
          "light"
        );
        try {
          await new Promise((r) => setTimeout(r, 10));
          expect(fetchedUrls[0]).toBe(`/api/ops/ui?tab=${initialTab}${scope}`);
          expect(sseUrls[0]).toBe(`/api/ops/events?tab=${initialTab}${scope}`);

          if (nextTab !== initialTab) {
            fakeWindow.location.hash = `#${nextTab}`;
            for (const fn of [...hashListeners]) {
              fn();
            }
            await new Promise((r) => setTimeout(r, 10));
            expect(fetchedUrls.at(-1)).toBe(
              `/api/ops/ui?tab=${nextTab}${scope}`
            );
            expect(sseUrls.at(-1)).toBe(
              `/api/ops/events?tab=${nextTab}${scope}`
            );
          }
        } finally {
          dispose();
          expect(hashListeners).toHaveLength(0);
          (globalThis as Record<string, unknown>).window = origWindow;
          globalThis.fetch = origFetch;
          globalThis.EventSource = origEventSource;
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "renderUi emits data-ui-key on ui/code nodes so bounded log CSS and auto-tailing selectors always match",
    {
      codeId: slugArb,
      line: slugArb,
    },
    ({ codeId, line }) => {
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
      const container = makeFakeNode("div", fakeDoc);
      const tree: UiNode = {
        $ui: "code",
        children: [`[step 1] ${line}`],
        props: { id: `ops-log-${codeId}` },
      };
      renderUi(tree, container as unknown as HTMLElement);
      const pre = container.children[0];
      expect(pre).toBeDefined();
      expect(pre?.tagName).toBe("PRE");
      expect(pre?.dataset.uiKey).toBe(`ops-log-${codeId}`);
      expect(pre?.dataset.uiKind).toBe("code");
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "attaches Authorization: Bearer from data-auth-token on fetch requests, scrubs ?token= from location history, and never leaks tokens in EventSource URLs",
    {
      token: slugArb,
    },
    ({ token }) =>
      Effect.promise(async () => {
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
            const t = makeFakeNode("#text", fakeDoc);
            t.textContent = text;
            return t;
          },
        };
        const root = makeFakeNode("main", fakeDoc);
        root.setAttribute("data-auth-token", token);
        const replacedUrls: string[] = [];
        const fakeWindow = {
          addEventListener() {
            // noop
          },
          history: {
            replaceState(_s: unknown, _t: string, url: string) {
              replacedUrls.push(url);
            },
          },
          location: {
            hash: "#queue",
            pathname: "/",
            search: `?token=${token}`,
          },
          removeEventListener() {
            // noop
          },
        };

        const sseUrls: string[] = [];
        const fetchCalls: {
          readonly headers: Record<string, string>;
          readonly url: string;
        }[] = [];
        class FakeEventSource {
          constructor(url: string) {
            sseUrls.push(url);
          }
          addEventListener() {
            // noop
          }
          close() {
            // noop
          }
        }

        const origWindow = (globalThis as Record<string, unknown>).window;
        const origFetch = globalThis.fetch;
        const origEventSource = globalThis.EventSource;
        (globalThis as Record<string, unknown>).window = fakeWindow;
        globalThis.EventSource =
          FakeEventSource as unknown as typeof EventSource;
        globalThis.fetch = ((
          url: string | URL | Request,
          init?: RequestInit
        ) => {
          const hdrs = (init?.headers ?? {}) as Record<string, string>;
          fetchCalls.push({ headers: hdrs, url: String(url) });
          return Promise.resolve({
            json: () =>
              Promise.resolve({
                activeTab: "queue",
                rev: fetchCalls.length,
                tree: makeTextTree("authed"),
              }),
          });
        }) as unknown as typeof fetch;

        const dispose = mountLiveUiShell(
          root as unknown as HTMLElement,
          "/api/ops",
          "light"
        );
        try {
          await new Promise((r) => setTimeout(r, 15));
          expect(replacedUrls).toEqual(["/#queue"]);
          expect(fetchCalls.length).toBeGreaterThanOrEqual(1);
          expect(fetchCalls[0]?.headers.Authorization).toBe(`Bearer ${token}`);
          expect(sseUrls[0]).toBe("/api/ops/events");
          expect(sseUrls[0]).not.toContain(token);
        } finally {
          dispose();
          (globalThis as Record<string, unknown>).window = origWindow;
          globalThis.fetch = origFetch;
          globalThis.EventSource = origEventSource;
        }
      }),
    { arbitrary: { runs: 8 } }
  );
});
