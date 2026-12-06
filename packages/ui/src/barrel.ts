// Generated from specs/ui/barrel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declaratively synthesized static ESM barrel and kernel registry for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { makeUiBindings as __barrel_0 } from "./bindings.ts";
import { reconcileOp as __barrel_1 } from "./vdom-kernel.ts";

export { makeUiBindings } from "./bindings.ts";
export { renderUi, type RenderUiOptions } from "./dom.ts";
export { isPropsRecord, isUiNode, normalizeChildren, UI_KINDS, type UiChild, type UiKind, type UiNode, type UiProps } from "./types.ts";
export { canReuseDomNode, isSafeHrefProtocol, isVoidHtmlTag, normalizeCodeSpanContent, reconcileOp, shouldPatchChildren, shouldSyncInputValue } from "./vdom-kernel.ts";

/** Static ESM registry of verified kernel entry points registered via `registerIn`. */
export const UI_KERNEL_EXPORTS: Readonly<Record<string, unknown>> = { "reconcileOp": __barrel_1 };

/** Static ESM registry of pure UI binding factories. */
export const UI_PURE_FACTORIES: readonly unknown[] = [__barrel_0];
