// Generated from specs/ui-vdom-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Virtual DOM reconciliation, input focus-preservation, URL safety, and HTML void-tag decision kernel for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canReuseDomNode agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] reconcileOp always reuses an existing DOM node when (tag, ns, key) match (proved: true, proof/valid?: true)
 * - [prove] reconcileOp replaces when tag, namespace, or key differs and mounts when absent (proved: true, proof/valid?: true)
 * - [prove] shouldSyncInputValue never clobbers a focused text input and always syncs range sliders when value changes (proved: true, proof/valid?: true)
 * - [prove] isSafeHrefProtocol accepts safe URLs and relative paths and rejects javascript:, data:, vbscript:, and protocol-relative // schemes (proved: true, proof/valid?: true)
 * - [prove] shouldPatchChildren preserves reused opaque island children and patches normal or newly mounted nodes (proved: true, proof/valid?: true)
 * - [prove] isVoidHtmlTag classifies HTML5 void elements vs container elements (proved: true, proof/valid?: true)
 * - [prove] normalizeCodeSpanContent strips one symmetric space pad on non-blank code spans and preserves all-space or unpadded spans (proved: true, proof/valid?: true)
 */

/** Returns true iff an existing mounted DOM node matches the target (tag, ns, key) identity so it can be patched in place without detaching focus or active pointer drags. */
export const canReuseDomNode = (existingTag: string, existingNs: string, existingKey: string, nextTag: string, nextNs: string, nextKey: string): boolean =>
  (existingTag === nextTag) && (existingNs === nextNs) && (existingKey === nextKey);

/** Decides the exact DOM reconciliation operation: 'mount' when no node exists, 'reuse' when (tag, ns, key) match in place, or 'replace' otherwise. */
export const reconcileOp = (hasExisting: boolean, existingTag: string, existingNs: string, existingKey: string, nextTag: string, nextNs: string, nextKey: string): "mount" | "replace" | "reuse" => {
  if (!(hasExisting)) {
    return "mount";
  }
  if (canReuseDomNode(existingTag, existingNs, existingKey, nextTag, nextNs, nextKey)) {
    return "reuse";
  }
  return "replace";
};

/** Returns true iff patchDom should write nextValue onto an <input>/<textarea>: never overwrites a focused text/number control while typing, and only writes when the value actually changed. */
export const shouldSyncInputValue = (skipWhenFocused: boolean, isFocused: boolean, currentValue: string, nextValue: string): boolean =>
  !(skipWhenFocused && isFocused) && !(currentValue === nextValue);

/** Fail-closed allowlist for hyperlink hrefs: accepts https://, http://, root-relative / (excluding protocol-relative //), fragment #, and colon-free relative paths. */
export const isSafeHrefProtocol = (href: string): boolean =>
  (href).startsWith("https://") || (href).startsWith("http://") || ((href).startsWith("/") && !((href).startsWith("//"))) || (href).startsWith("#") || (((href).length > 0) && !((href).includes(":")) && !((href).startsWith("//")));

/** Returns true iff patchDom should reconcile children of an element: always true for normal nodes, true on initial mount of an opaque island, and false when reusing an opaque host-owned island so host-managed children are never clobbered. */
export const shouldPatchChildren = (preserveChildren: boolean, isNew: boolean): boolean =>
  !(preserveChildren) || isNew;

/** Returns true for HTML5 void elements that must not emit a closing tag during SSR serialization. */
export const isVoidHtmlTag = (tag: string): boolean =>
  (tag === "br") || (tag === "hr") || (tag === "img") || (tag === "input") || (tag === "meta") || (tag === "link") || (tag === "source") || (tag === "col") || (tag === "wbr");

/** Applies CommonMark 6.1 inline code span normalization: converts line endings to spaces and strips one leading and one trailing ASCII space when both are present and the span is not all spaces. */
export const normalizeCodeSpanContent = (raw: string): string => {
  const singleLine = ((raw).replaceAll("\r\n", " ")).replaceAll("\n", " ");
  if (((singleLine).length >= 2) && (singleLine).startsWith(" ") && (singleLine).endsWith(" ") && ((singleLine).replaceAll(" ", "") !== "")) {
    return (singleLine).slice(1, ((singleLine).length - 1));
  }
  return singleLine;
};
