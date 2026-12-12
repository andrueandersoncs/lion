// Generated from specs/ui/browser-shortcuts-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified keyboard shortcut modifier matching and editable-target input-guard kernel for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] expectedMetaModifier agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] matchesShortcutModifiers agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] mod maps strictly to meta on macOS and ctrl on non-macOS (proved: true, proof/valid?: true)
 * - [prove] unmodified plain keys are blocked inside editable controls unless allowInInput or escape (proved: true, proof/valid?: true)
 * - [prove] isEditableTagName accepts INPUT, TEXTAREA, SELECT and rejects DIV, BUTTON, SPAN (proved: true, proof/valid?: true)
 * - [prove] matchesShortcutModifiers rejects editable target when bypassInputGuard is false (proved: true, proof/valid?: true)
 */

/** Returns true iff an uppercased HTML tag name represents a native text/selection input control. */
export const isEditableTagName = (upperTag: string): boolean =>
  (upperTag === "INPUT") || (upperTag === "TEXTAREA") || (upperTag === "SELECT");

/** Resolves whether metaKey (Cmd) is required given mod, explicit meta, and platform isMac. */
export const expectedMetaModifier = (hasMod: boolean, wantMetaExplicit: boolean, isMac: boolean): boolean =>
  hasMod ? isMac : wantMetaExplicit;

/** Resolves whether ctrlKey is required given mod, explicit ctrl, and platform isMac. */
export const expectedCtrlModifier = (hasMod: boolean, wantCtrlExplicit: boolean, isMac: boolean): boolean =>
  hasMod ? !(isMac) : wantCtrlExplicit;

/** Returns true iff a keyboard shortcut may fire while focus is inside an editable input control. */
export const shouldBypassInputGuard = (allowInInput: boolean, hasMod: boolean, wantMeta: boolean, wantCtrl: boolean, lowerKey: string): boolean =>
  allowInInput || hasMod || wantMeta || wantCtrl || (lowerKey === "escape");

/** Returns true iff event modifier flags and editable-target guard match the resolved shortcut requirements. */
export const matchesShortcutModifiers = (eventMeta: boolean, eventCtrl: boolean, eventAlt: boolean, eventShift: boolean, wantMeta: boolean, wantCtrl: boolean, wantAlt: boolean, wantShift: boolean, bypassInputGuard: boolean, targetEditable: boolean): boolean =>
  (eventMeta === wantMeta) && (eventCtrl === wantCtrl) && (eventAlt === wantAlt) && (eventShift === wantShift) && (bypassInputGuard || !(targetEditable));
