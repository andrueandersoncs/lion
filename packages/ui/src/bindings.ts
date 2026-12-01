/**
 * Pure `ui/*` Lion language bindings (`@lionlang/ui`).
 *
 * Kept in a leaf module so both `createUiSession` (`index.ts`) and the formal
 * verifier (`verify.ts`) can construct UI environments without circular imports.
 */
import {
  isPropsRecord,
  isUiNode,
  normalizeChildren,
  UI_KINDS,
  type UiKind,
  type UiNode,
  type UiProps,
} from "./types.ts";

const makeNode = (
  kind: UiKind,
  props: UiProps,
  children: readonly unknown[]
): UiNode => ({
  $ui: kind,
  props,
  children: normalizeChildren(children),
});

const element =
  (kind: UiKind) =>
  (...args: readonly unknown[]): UiNode => {
    if (args.length > 0 && isPropsRecord(args[0])) {
      return makeNode(kind, args[0], args.slice(1));
    }
    return makeNode(kind, {}, args);
  };

const whyElement = (...args: readonly unknown[]): UiNode => {
  if (args.length >= 2 && isPropsRecord(args[0])) {
    return makeNode("why", { ...args[0], data: args[1] }, args.slice(2));
  }
  return makeNode("why", { data: args[0] ?? null }, []);
};

const proofElement = (...args: readonly unknown[]): UiNode => {
  if (args.length >= 2 && isPropsRecord(args[0])) {
    return makeNode("proof", { ...args[0], data: args[1] }, args.slice(2));
  }
  return makeNode("proof", { data: args[0] ?? null }, []);
};

/**
 * Creates the `ui/*` bindings to spread into a Lion environment:
 *
 * ```ts
 * const env = { ...stdlib, ...makeUiBindings() };
 * ```
 */
export const makeUiBindings = (
  namespace = "ui"
): Record<string, (...args: readonly unknown[]) => unknown> => {
  const bindings: Record<string, (...args: readonly unknown[]) => unknown> = {
    [`${namespace}/node?`]: (value: unknown) => isUiNode(value),
  };

  for (const kind of UI_KINDS) {
    if (kind === "why") {
      bindings[`${namespace}/why`] = whyElement;
    } else if (kind === "proof") {
      bindings[`${namespace}/proof`] = proofElement;
    } else {
      bindings[`${namespace}/${kind}`] = element(kind);
    }
  }

  return bindings;
};
