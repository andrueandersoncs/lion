/**
 * Shared declarative UiNode builder for @lionlang/repl panels.
 */

import type { UiChild, UiNode, UiProps } from "@lionlang/ui/types";

/** Builds a declarative UiNode, filtering out null, undefined, and false children. */
export const ui = (
  kind: UiNode["$ui"],
  props: UiProps,
  ...children: readonly (UiChild | null | undefined | false)[]
): UiNode => ({
  $ui: kind,
  children: children.filter(
    (c): c is UiChild => c !== null && c !== undefined && c !== false
  ),
  props,
});
