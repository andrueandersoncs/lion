import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { mountLiveUiShell } from "../live-shell.ts";
import type { UiNode } from "../types.ts";

interface FakeNode {
  addEventListener: (ev: string, fn: (e: unknown) => void) => void;
  append: (...nodes: FakeNode[]) => void;
  appendChild: (node: FakeNode) => FakeNode;
  attrs: Record<string, string>;
  childNodes: FakeNode[];
  children: FakeNode[];
  className: string;
  dataset: Record<string, string>;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  listeners: Record<string, ((ev: unknown) => void)[]>;
  nodeType: number;
  ownerDocument: unknown;
  parentNode: FakeNode | null;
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
    className: "",
    dataset: {},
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
    listeners: {},
    nodeType: tag === "#text" ? 3 : 1,
    ownerDocument,
    parentNode: null,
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
});
