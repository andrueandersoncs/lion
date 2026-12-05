import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { renderUi } from "../dom.ts";
import { mountLiveUiShell } from "../live-shell.ts";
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
          expect(banner?.textContent).toContain("bun run ops");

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
});
