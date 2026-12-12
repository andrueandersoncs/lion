// Generated from specs/ui/types.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure JSON-serializable UI node types, guards, and child normalization kernel for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isRecord agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isUiKind accepts core UI kinds and rejects unknown tag names (proved: true, proof/valid?: true)
 * - [prove] isUiNode and isPropsRecord partition UI nodes from plain props records cleanly (proved: true, proof/valid?: true)
 * - [prove] normalizeChildren flattens nested arrays and filters out null and false (proved: true, proof/valid?: true)
 */

export interface UiNode {
  readonly $ui: UiKind;
  readonly children: readonly UiChild[];
  readonly props: UiProps;
}

export type UiKind = "stack" | "row" | "grid" | "split" | "section" | "card" | "hero" | "nav" | "form" | "dialog" | "popover" | "menu" | "tooltip" | "palette" | "toast" | "island" | "tabs" | "accordion" | "divider" | "heading" | "text" | "prose" | "badge" | "metric" | "kv" | "list" | "link" | "alert" | "table" | "pagination" | "progress" | "code" | "playground" | "chart" | "graph" | "timeline" | "diff" | "source" | "media" | "input" | "textarea" | "number" | "slider" | "select" | "toggle" | "checkbox" | "button" | "why" | "proof";

export type UiChild = UiNode | string | number | boolean;

export type UiProps = Readonly<Record<string, unknown>>;

export const UI_KINDS: readonly UiKind[] = ["stack", "row", "grid", "split", "section", "card", "hero", "nav", "form", "dialog", "popover", "menu", "tooltip", "palette", "toast", "island", "tabs", "accordion", "divider", "heading", "text", "prose", "badge", "metric", "kv", "list", "link", "alert", "table", "pagination", "progress", "code", "playground", "chart", "graph", "timeline", "diff", "source", "media", "input", "textarea", "number", "slider", "select", "toggle", "checkbox", "button", "why", "proof"];

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Returns true iff kind is one of the registered UI_KINDS. */
export const isUiKind = (kind: string): boolean =>
  ((UI_KINDS as unknown as readonly unknown[])).includes(kind);

/** Returns true when a value is a well-formed Lion UI node. */
export const isUiNode = (value: unknown): value is UiNode =>
  (typeof (value) === "object" && (value) !== null && !Array.isArray(value)) && (typeof (__get(value, "$ui", null)) === "string") && isUiKind((__get(value, "$ui", "") as unknown as string)) && (typeof (__get(value, "props", null)) === "object" && (__get(value, "props", null)) !== null && !Array.isArray(__get(value, "props", null))) && Array.isArray(__get(value, "children", null));

/** Returns true when a value is a non-null, non-array object record. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof (value) === "object" && (value) !== null && !Array.isArray(value);

/** Returns true when an argument is a plain props record (not a UI node). */
export const isPropsRecord = (value: unknown): value is UiProps =>
  (typeof (value) === "object" && (value) !== null && !Array.isArray(value)) && !(Object.hasOwn((value as unknown as Record<string, unknown>), "$ui"));

/** Normalizes a single child item into a flat UiChild array. */
const normalizeChildItem = (item: unknown): readonly UiChild[] => {
  if (((item) === null) || ((item) === undefined) || (item === false)) {
    return (([]) as unknown as readonly UiChild[]);
  }
  if (Array.isArray(item)) {
    return normalizeChildren((item as unknown as readonly unknown[]));
  }
  if (isUiNode(item) || (typeof (item) === "string") || (typeof (item) === "number" && Number.isFinite(item)) || (typeof (item) === "boolean")) {
    return (([item]) as unknown as readonly UiChild[]);
  }
  return (([JSON.stringify(item)]) as unknown as readonly UiChild[]);
};

/** Flattens nested child arrays and skips null, undefined, and false. */
export const normalizeChildren = (items: readonly unknown[]): readonly UiChild[] =>
  (((items).flatMap(((item: unknown) => normalizeChildItem(item)))) as unknown as readonly UiChild[]);
