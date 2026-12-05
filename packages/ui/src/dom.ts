// Generated from specs/ui/dom.lion.json by `bun run extract`. Do not edit by hand.
/**
 * DOM mounting and SSR entry helpers for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { lowerUiToVNode } from "./lower-ui.ts";
import type { UiNode } from "./types.ts";
import { patchDom } from "./vdom.ts";

export interface RenderUiOptions {
  /** Extra or replacement class names keyed by slot (e.g. `"card"`, `"selectTrigger"`, `"selectMenu"`). */
  readonly classes?: Readonly<Partial<Record<string, string>>>;
  /** Called when the user interacts with a control that carries an action. */
  readonly onAction?: (action: unknown, value?: unknown) => void;
  /** Optional theme preset applied as `data-lion-theme` on the container. */
  readonly theme?: "dark" | "light";
  /** Omit default `lion-ui-*` class names when using custom `classes` only. */
  readonly unstyled?: boolean;
}

const OPEN_SELECTS = new Set<HTMLElement>();

const OUTSIDE_WIRED = new WeakSet<Document>();

const closeSelect = (root: HTMLElement): void => {
  root.classList.remove("is-open", "is-flip-up");
  root.classList.remove("is-dropup");
  const trigger = root.querySelector<HTMLButtonElement>("[data-select-trigger]");
  const menu = root.querySelector<HTMLElement>("[data-select-menu]");
  trigger?.setAttribute("aria-expanded", "false");
  if (menu) {
    menu.hidden = true;
  }
  OPEN_SELECTS.delete(root);
};

const toggleSelect = (root: HTMLElement): void => {
  const trigger = root.querySelector<HTMLButtonElement>("[data-select-trigger]");
  const menu = root.querySelector<HTMLElement>("[data-select-menu]");
  if (!((trigger && menu))) {
    return;
  }
  const opening = menu.hidden;
  for (const other of [...(OPEN_SELECTS)]) {
    if (other !== root) {
      closeSelect(other);
    }
  }
  menu.hidden = !(opening);
  if (opening) {
    {
      const rect = (typeof trigger.getBoundingClientRect) === "function" ? trigger.getBoundingClientRect() : undefined;
      const vh = ((typeof window) !== "undefined") && (window.innerHeight > 0) ? window.innerHeight : 0;
      const dropup = (rect !== undefined) && (vh > 0) && ((vh - rect.bottom) < 240) && (rect.top > (vh - rect.bottom));
      root.classList.toggle("is-dropup", dropup);
    }
  } else {
    root.classList.remove("is-dropup");
  }
  root.classList.toggle("is-open", opening);
  trigger.setAttribute("aria-expanded", String(opening));
  if (opening) {
    {
      if ((typeof trigger.getBoundingClientRect) === "function") {
        {
          const rect = trigger.getBoundingClientRect();
          const winH = ((globalThis as { readonly innerHeight?: number })).innerHeight ?? 800;
          const spaceBelow = winH - rect.bottom;
          const flipUp = (spaceBelow < 260) && (rect.top > spaceBelow);
          root.classList.toggle("is-flip-up", flipUp);
        }
      }
      OPEN_SELECTS.add(root);
    }
  } else {
    {
      root.classList.remove("is-flip-up");
      OPEN_SELECTS.delete(root);
    }
  }
};

const ensureOutsideDismiss = (doc: Document): void => {
  if (OUTSIDE_WIRED.has(doc) || ((typeof doc.addEventListener) !== "function")) {
    return;
  }
  OUTSIDE_WIRED.add(doc);
  doc.addEventListener("pointerdown", ((event) => {
  const target = event.target as Node | null;
  for (const root of [...(OPEN_SELECTS)]) {
    if (!((target && root.contains(target)))) {
      closeSelect(root);
    }
  }
}));
  doc.addEventListener("keydown", ((event) => {
  if (((event as KeyboardEvent)).key === "Escape") {
    for (const root of [...(OPEN_SELECTS)]) {
      closeSelect(root);
    }
  }
}));
};

export const renderUi = (node: UiNode, container: HTMLElement, options: RenderUiOptions = {  }): void => {
  if (options.theme) {
    container.dataset.lionTheme = options.theme;
  }
  ensureOutsideDismiss(container.ownerDocument);
  const vnode = lowerUiToVNode(node, { ...((options.classes ? { "classes": options.classes } : {  })), ...((options.onAction ? { "onAction": options.onAction } : {  })), "onSelectClose": closeSelect, "onSelectToggle": toggleSelect, ...((options.unstyled === undefined ? {  } : { "unstyled": options.unstyled })) });
  patchDom(container, vnode);
  for (const openRoot of [...(OPEN_SELECTS)]) {
    if (openRoot.isConnected === false) {
      OPEN_SELECTS.delete(openRoot);
    } else {
      {
        openRoot.classList.add("is-open");
        const openTrigger = openRoot.querySelector<HTMLButtonElement>("[data-select-trigger]");
        if (openTrigger) {
          openTrigger.setAttribute("aria-expanded", "true");
        }
        const openMenu = openRoot.querySelector<HTMLElement>("[data-select-menu]");
        if (openMenu) {
          openMenu.hidden = false;
        }
      }
    }
  }
};
