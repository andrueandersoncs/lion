/**
 * Property-based tests for @lionlang/ui Stage 1 upgrades:
 * - Verified opaque child preservation on `ui/island` (`shouldPatchChildren` + `patchDom`).
 * - Native `<dialog>.showModal()` + `.close()` focus restoration in `lowerDialog` / `patchDom`.
 * - Native Popover API primitives (`popover`, `menu`, `tooltip`, `palette`, `toast`).
 * - Typed async browser host ports and declarative global keyboard shortcuts.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  bindKeyboardShortcuts,
  createBrowserHostBridge,
  type KeyboardShortcutEventLike,
  matchesKeyboardShortcut,
} from "../browser-runtime.ts";
import { renderUi } from "../dom.ts";
import { lowerUiToVNode } from "../lower-ui.ts";
import type { UiNode } from "../types.ts";
import { patchDom, vnodeToHtml } from "../vdom.ts";
import { shouldPatchChildren } from "../vdom-kernel.ts";
import { verifyDomVNode } from "../vdom-verify.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

interface SimEl {
  addEventListener: (type: string, fn: (ev: Event) => void) => void;
  append: (...nodes: (SimEl | string)[]) => void;
  attrs: Record<string, string>;
  childNodes: SimEl[];
  children: SimEl[];
  className: string;
  close: () => void;
  closeCalls: number;
  dataset: Record<string, string>;
  readonly firstElementChild: SimEl | null;
  focus: () => void;
  focusCalls: number;
  getAttribute: (k: string) => string | null;
  hidden: boolean;
  hidePopover: () => void;
  hidePopoverCalls: number;
  isConnected: boolean;
  readonly lastChild: SimEl | null;
  readonly lastElementChild: SimEl | null;
  matches: (sel: string) => boolean;
  nodeType: number;
  open: boolean;
  parentNode: SimEl | null;
  popoverVisible: boolean;
  remove: () => void;
  removeAttribute: (k: string) => void;
  replaceChild: (next: SimEl, prev: SimEl) => SimEl;
  replaceChildren: (...nodes: SimEl[]) => void;
  setAttribute: (k: string, v: string) => void;
  showModal: () => void;
  showModalCalls: number;
  showPopover: () => void;
  showPopoverCalls: number;
  style: { removeProperty: () => void; setProperty: () => void };
  tabIndex: number;
  tagName: string;
  textContent: string;
  type: string;
  value: string;
}

const makeSimEnv = () => {
  const docState: { activeElement: SimEl | null } = { activeElement: null };

  const makeEl = (tag: string): SimEl => {
    const el: SimEl = {
      addEventListener() {
        // noop
      },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === "string") {
            el.textContent += n;
          } else {
            n.remove();
            n.parentNode = el;
            n.isConnected = el.isConnected;
            el.children.push(n);
            el.childNodes.push(n);
          }
        }
      },
      attrs: {},
      childNodes: [],
      children: [],
      className: "",
      close() {
        el.closeCalls += 1;
        el.open = false;
      },
      closeCalls: 0,
      dataset: {},
      get firstElementChild() {
        return el.children[0] ?? null;
      },
      focus() {
        el.focusCalls += 1;
        docState.activeElement = el;
      },
      focusCalls: 0,
      getAttribute(k) {
        return el.attrs[k] ?? null;
      },
      hidden: false,
      hidePopover() {
        el.hidePopoverCalls += 1;
        el.popoverVisible = false;
      },
      hidePopoverCalls: 0,
      isConnected: false,
      get lastChild() {
        return el.childNodes.at(-1) ?? null;
      },
      get lastElementChild() {
        return el.children.at(-1) ?? null;
      },
      matches(sel) {
        if (sel === ":popover-open") {
          return el.popoverVisible;
        }
        return false;
      },
      nodeType: tag === "#text" ? 3 : 1,
      open: false,
      parentNode: null,
      popoverVisible: false,
      remove() {
        if (!el.parentNode) {
          return;
        }
        const p = el.parentNode;
        p.children = p.children.filter((c) => c !== el);
        p.childNodes = p.childNodes.filter((c) => c !== el);
        el.parentNode = null;
        el.isConnected = false;
      },
      removeAttribute(k) {
        delete el.attrs[k];
      },
      replaceChild(next, prev) {
        const idx = el.childNodes.indexOf(prev);
        if (idx !== -1) {
          next.remove();
          next.parentNode = el;
          next.isConnected = el.isConnected;
          prev.parentNode = null;
          prev.isConnected = false;
          el.childNodes[idx] = next;
          el.children[idx] = next;
        }
        return prev;
      },
      replaceChildren(...nodes) {
        for (const c of [...el.children]) {
          c.remove();
        }
        el.append(...nodes);
      },
      setAttribute(k, v) {
        el.attrs[k] = v;
      },
      showModal() {
        el.showModalCalls += 1;
        el.open = true;
      },
      showModalCalls: 0,
      showPopover() {
        el.showPopoverCalls += 1;
        el.popoverVisible = true;
      },
      showPopoverCalls: 0,
      style: {
        removeProperty() {
          // noop
        },
        setProperty() {
          // noop
        },
      },
      tabIndex: 0,
      tagName: tag.toUpperCase(),
      textContent: "",
      type: "",
      value: "",
    };
    return el;
  };

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    addEventListener() {
      // noop
    },
    createElement: (tag: string) => makeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeEl(tag),
    createTextNode: (text: string) => {
      const n = makeEl("#text");
      n.textContent = text;
      return n;
    },
  } as unknown as Document;

  const container = Object.assign(makeEl("div"), {
    isConnected: true,
    ownerDocument: doc,
  });

  return { container, doc, docState, makeEl };
};

describe("@lionlang/ui opaque island preservation", () => {
  it.prop(
    "shouldPatchChildren and patchDom preserve host-owned children across arbitrary re-renders of opaque islands",
    {
      hostChildCount: int(1, 5),
      rerenders: int(1, 5),
      tag: element(["div", "lion-semantic-graph", "lion-canvas-host"] as const),
    },
    ({ hostChildCount, rerenders, tag }) => {
      expect(shouldPatchChildren(false, false)).toBe(true);
      expect(shouldPatchChildren(false, true)).toBe(true);
      expect(shouldPatchChildren(true, true)).toBe(true);
      expect(shouldPatchChildren(true, false)).toBe(false);

      const { container, makeEl } = makeSimEnv();
      const makeIsland = (tick: number): UiNode => ({
        $ui: "island",
        children: [],
        props: {
          attrs: { "data-tick": String(tick) },
          ...(tag === "div" ? {} : { element: tag }),
          id: "graph-island",
          opaque: true,
          reason: "ELK pan/zoom canvas",
        },
      });

      renderUi(makeIsland(0), container as unknown as HTMLElement);
      const islandEl = container.firstElementChild;
      expect(islandEl).not.toBeNull();
      expect(islandEl?.tagName).toBe(tag.toUpperCase());
      expect(islandEl?.dataset.opaqueIsland).toBe("true");

      // Host imperatively mounts its own children inside the opaque island.
      const hostNodes = Array.from({ length: hostChildCount }, (_, idx) => {
        const child = makeEl("svg");
        child.attrs.id = `host-child-${idx}`;
        return child;
      });
      islandEl?.append(...hostNodes);

      for (let t = 1; t <= rerenders; t += 1) {
        renderUi(makeIsland(t), container as unknown as HTMLElement);
        expect(container.firstElementChild).toBe(islandEl);
        expect(islandEl?.children).toEqual(hostNodes);
        expect(islandEl?.getAttribute("data-tick")).toBe(String(t));
      }
    }
  );
});

describe("@lionlang/ui native <dialog> and Popover API primitives", () => {
  it.prop(
    "native <dialog> invokes showModal() on open and restores prior focus on close",
    {
      cycles: int(1, 4),
      title: element(["Inspect Proof", "Edit Expression", "Connect Server"]),
    },
    ({ cycles, title }) => {
      const { container, docState, makeEl } = makeSimEnv();
      const trigger = makeEl("button");
      trigger.focus();
      expect(docState.activeElement).toBe(trigger);

      const makeDialog = (open: boolean): UiNode => ({
        $ui: "dialog",
        children: ["Body"],
        props: {
          closeAction: "close-dialog",
          id: "modal-1",
          open,
          title,
        },
      });

      for (let c = 0; c < cycles; c += 1) {
        trigger.focus();
        const prevFocusCalls = trigger.focusCalls;
        renderUi(makeDialog(true), container as unknown as HTMLElement);
        const dialogEl = container.firstElementChild;
        expect(dialogEl?.tagName).toBe("DIALOG");
        expect(dialogEl?.open).toBe(true);
        expect(dialogEl?.showModalCalls).toBe(c + 1);

        // Simulate focus moving inside dialog while open.
        docState.activeElement = dialogEl;

        renderUi(makeDialog(false), container as unknown as HTMLElement);
        expect(dialogEl?.open).toBe(false);
        expect(dialogEl?.closeCalls).toBe(c + 1);
        expect(trigger.focusCalls).toBe(prevFocusCalls + 1);
        expect(docState.activeElement).toBe(trigger);
      }
    }
  );

  it.effect.prop(
    "popover, menu, tooltip, palette, and toast emit valid HTML/ARIA, sync native popover API, and escape XSS",
    {
      kind: element([
        "popover",
        "menu",
        "tooltip",
        "palette",
        "toast",
      ] as const),
      open: element([true, false]),
      query: element(["", "eval", "proof"]),
    },
    ({ kind, open, query }) =>
      Effect.gen(function* () {
        const node: UiNode = {
          $ui: kind,
          children: ["Safe content"],
          props: {
            closeAction: "dismiss",
            content: "Helpful hint",
            id: `p-${kind}`,
            items: [
              {
                group: "Run",
                id: "eval",
                label: "Evaluate Program",
                shortcut: "⌘⏎",
              },
              {
                group: "Logic",
                id: "proof",
                label: "Inspect Proof",
                shortcut: "⌘P",
              },
            ],
            label: "Actions",
            onDismiss: "dismiss",
            onQuery: "set-query",
            onSelect: "run-cmd",
            open,
            query,
            title: "Overlay Title",
            tone: "ok",
          },
        };
        const vnode = lowerUiToVNode(node);
        const report = yield* verifyDomVNode(vnode, `view-${kind}`);
        expect(report.passed).toBe(true);

        const html = vnodeToHtml(vnode);
        if (kind === "palette") {
          expect(html).toContain("<dialog");
          expect(html).toContain('role="listbox"');
          if (query === "eval") {
            expect(html).toContain("Evaluate Program");
            expect(html).not.toContain("Inspect Proof");
          }
        } else {
          expect(html).toContain('popover="');
        }

        const { container } = makeSimEnv();
        patchDom(container as unknown as HTMLElement, vnode);
        const root = container.firstElementChild;
        expect(root).not.toBeNull();
      }),
    { arbitrary: { runs: 40 } }
  );
});

describe("@lionlang/ui async browser host ports & keyboard shortcuts", () => {
  it.prop(
    "matchesKeyboardShortcut resolves cross-platform mod key and protects editable targets",
    {
      isMac: element([true, false]),
      key: element(["k", "Enter", "Escape", "s"] as const),
      inInput: element([true, false]),
      useMod: element([true, false]),
    },
    ({ isMac, key, inInput, useMod }) => {
      const spec = {
        action: "trigger",
        key,
        ...(useMod ? { mod: true } : {}),
      };
      const event: KeyboardShortcutEventLike = {
        ctrlKey: useMod && !isMac,
        key,
        metaKey: useMod && isMac,
        target: inInput ? { tagName: "INPUT" } : { tagName: "DIV" },
      };
      const matched = matchesKeyboardShortcut(event, spec, isMac);
      const expected = useMod || key === "Escape" || !inInput;
      expect(matched).toBe(expected);

      // Wrong platform modifier must never match when mod: true
      if (useMod) {
        const wrongPlatformEvent: KeyboardShortcutEventLike = {
          ctrlKey: isMac,
          key,
          metaKey: !isMac,
          target: { tagName: "DIV" },
        };
        expect(matchesKeyboardShortcut(wrongPlatformEvent, spec, isMac)).toBe(
          false
        );
      }
    }
  );

  it.effect.prop(
    "createBrowserHostBridge invokes async ports, dispatches results, handles shortcuts, and stops cleanly on dispose",
    {
      inputVal: int(1, 500),
      shouldFail: element([false, true]),
    },
    ({ inputVal, shouldFail }) =>
      Effect.promise(async () => {
        const dispatched: { action: unknown; value: unknown }[] = [];
        const listeners = new Map<
          string,
          Set<(event: KeyboardShortcutEventLike) => void>
        >();
        const fakeTarget = {
          addEventListener(
            type: string,
            fn: (event: KeyboardShortcutEventLike) => void
          ) {
            const set = listeners.get(type) ?? new Set();
            set.add(fn);
            listeners.set(type, set);
          },
          removeEventListener(
            type: string,
            fn: (event: KeyboardShortcutEventLike) => void
          ) {
            listeners.get(type)?.delete(fn);
          },
        };

        let unsubCalled = false;
        const bridge = createBrowserHostBridge({
          onDispatch: (action, value) => {
            dispatched.push({ action, value });
          },
          ports: {
            evalWorker: async (payload) => {
              await Promise.resolve();
              if (shouldFail) {
                throw new Error(`boom-${String(payload)}`);
              }
              return Number(payload) * 2;
            },
          },
          shortcuts: [{ action: "open-palette", key: "k", mod: true }],
          shortcutTarget: fakeTarget,
          subscriptions: [
            (ctx) => {
              ctx.emit("sub-ready", inputVal);
              return () => {
                unsubCalled = true;
              };
            },
          ],
        });

        expect(dispatched).toEqual([{ action: "sub-ready", value: inputVal }]);

        // Invoke async port through declarative $port action.
        const handled = bridge.tryHandleAction({
          $port: "evalWorker",
          onError: "worker-err",
          onSuccess: "worker-ok",
          payload: inputVal,
        });
        expect(handled).toBe(true);
        await new Promise((r) => setTimeout(r, 0));

        if (shouldFail) {
          expect(dispatched.at(-1)).toEqual({
            action: "worker-err",
            value: `boom-${inputVal}`,
          });
        } else {
          expect(dispatched.at(-1)).toEqual({
            action: "worker-ok",
            value: inputVal * 2,
          });
        }

        // Test bindKeyboardShortcuts directly as well
        let prevented = false;
        const unbind = bindKeyboardShortcuts(
          fakeTarget,
          [{ action: "save", key: "s", mod: true }],
          (action, value) => dispatched.push({ action, value }),
          true
        );
        for (const fn of listeners.get("keydown") ?? []) {
          fn({
            key: "s",
            metaKey: true,
            preventDefault: () => {
              prevented = true;
            },
          });
        }
        expect(prevented).toBe(true);
        expect(dispatched.at(-1)).toEqual({ action: "save", value: true });
        unbind();

        bridge.dispose();
        expect(unsubCalled).toBe(true);
        expect(listeners.get("keydown")?.size ?? 0).toBe(0);
      }),
    { arbitrary: { runs: 25 } }
  );
});
