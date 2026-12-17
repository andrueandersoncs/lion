/**
 * Post-Lowering HTML/ARIA Datalog Verification (`@lionlang/ui`).
 * Verifies the concrete lowered `DomVNode` HTML/ARIA tree produced by
 * `lowerUiToVNode()` directly on `@lionlang/core`'s `DatalogEngine`.
 */

import { DatalogEngine, type DatalogRule } from "@lionlang/core";
import {
  addRules,
  anyCols,
  assertRawFacts,
  c,
  declareRelations,
  numOf,
  pos,
  queryRel,
  type RawFact,
  type RelDecl,
  rule,
  strOf,
  v,
  when,
} from "./datalog-helpers.ts";
import { type DomVChild, type DomVNode, isDomElementVNode } from "./vdom.ts";
import { isSafeHrefProtocol } from "./vdom-kernel.ts";

export interface VDomViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly viewId: string;
}

export const VDOM_RELATION_DECLS: readonly RelDecl[] = [
  ["vdom_el", anyCols(8)],
  ["vdom_href", anyCols(4)],
  ["vdom_dialog_aria", anyCols(4)],
];

export const VDOM_DATALOG_RULES: readonly DatalogRule[] = [
  rule(
    "vdom/unsafe-href",
    "raw_ux_violation",
    [
      c("vdom/unsafe-href"),
      v("?v"),
      v("?id"),
      c("Lowered <a> element carries a disallowed href scheme."),
    ],
    pos("vdom_href", v("?v"), v("?id"), v("?_"), c(0))
  ),
  rule(
    "vdom/button-missing-type",
    "raw_ux_violation",
    [
      c("vdom/button-missing-type"),
      v("?v"),
      v("?id"),
      c("Lowered <button> element lacks an explicit type attribute."),
    ],
    pos(
      "vdom_el",
      v("?v"),
      v("?id"),
      c("button"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(0),
      v("?_")
    )
  ),
  rule(
    "vdom/dialog-missing-aria",
    "raw_ux_violation",
    [
      c("vdom/dialog-missing-aria"),
      v("?v"),
      v("?id"),
      c(
        'Lowered [role="dialog"] element lacks aria-modal="true" or an accessible label.'
      ),
    ],
    pos("vdom_dialog_aria", v("?v"), v("?id"), v("?modal"), v("?named")),
    when(
      ["?modal", "?named"],
      (e) => numOf(e, "?modal") === 0 || numOf(e, "?named") === 0
    )
  ),
  rule(
    "vdom/input-unlabeled",
    "raw_ux_violation",
    [
      c("vdom/input-unlabeled"),
      v("?v"),
      v("?id"),
      c(
        "Lowered <input>/<textarea> element has neither a wrapping <label> nor an aria-label/aria-labelledby."
      ),
    ],
    pos(
      "vdom_el",
      v("?v"),
      v("?id"),
      v("?tag"),
      v("?_"),
      c(0),
      c(0),
      v("?_"),
      v("?_")
    ),
    when(["?tag"], (e) => {
      const tag = strOf(e, "?tag");
      return tag === "input" || tag === "textarea";
    })
  ),
  rule(
    "vdom/img-missing-alt",
    "raw_ux_violation",
    [
      c("vdom/img-missing-alt"),
      v("?v"),
      v("?id"),
      c("Lowered <img> element is missing an alt attribute."),
    ],
    pos(
      "vdom_el",
      v("?v"),
      v("?id"),
      c("img"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(0)
    )
  ),
];

const hasNonEmptyAttr = (
  attrs: Readonly<Record<string, string | number | boolean | undefined>>,
  name: string
): boolean => {
  const val = attrs[name];
  return typeof val === "string" && val.trim().length > 0;
};

const resolveVNodeId = (
  child: Extract<DomVChild, { readonly tag: string }>,
  seq: number
): string => {
  const idAttr = child.attrs?.id;
  if (typeof idAttr === "string" && idAttr.length > 0) {
    return idAttr;
  }
  return child.dataset?.uiKey || child.key || `${child.tag}-${seq}`;
};

const emitSingleVNodeFact = (
  viewId: string,
  child: Extract<DomVChild, { readonly tag: string }>,
  inLabel: boolean,
  seq: number,
  facts: RawFact[]
): void => {
  const attrs = child.attrs ?? {};
  const id = resolveVNodeId(child, seq);
  const role = typeof attrs.role === "string" ? attrs.role : "";
  const hasAriaLabel =
    hasNonEmptyAttr(attrs, "aria-label") ||
    hasNonEmptyAttr(attrs, "aria-labelledby")
      ? 1
      : 0;
  const hasType =
    (typeof child.type === "string" && child.type.length > 0) ||
    hasNonEmptyAttr(attrs, "type")
      ? 1
      : 0;
  const hasAlt = typeof attrs.alt === "string" ? 1 : 0;
  facts.push([
    "vdom_el",
    viewId,
    id,
    child.tag,
    role,
    inLabel ? 1 : 0,
    hasAriaLabel,
    hasType,
    hasAlt,
  ]);
  if (child.tag === "a" && typeof attrs.href === "string") {
    facts.push([
      "vdom_href",
      viewId,
      id,
      attrs.href,
      isSafeHrefProtocol(attrs.href) ? 1 : 0,
    ]);
  }
  if (child.tag === "dialog" || role === "dialog") {
    const hasModal = attrs["aria-modal"] === "true" ? 1 : 0;
    facts.push(["vdom_dialog_aria", viewId, id, hasModal, hasAriaLabel]);
  }
};

export const emitLoweredVNodeFacts = (
  viewId: string,
  root: DomVNode,
  facts: RawFact[]
): void => {
  let seq = 0;
  const walk = (child: DomVChild, inLabel: boolean) => {
    if (!isDomElementVNode(child)) {
      return;
    }
    seq += 1;
    emitSingleVNodeFact(viewId, child, inLabel, seq, facts);
    const nextInLabel = inLabel || child.tag === "label";
    for (const ch of child.children ?? []) {
      walk(ch, nextInLabel);
    }
  };
  walk(root, false);
};

export const verifyDomVNode = (
  vnode: DomVNode,
  viewId = "main"
): {
  readonly passed: boolean;
  readonly violations: readonly VDomViolation[];
} => {
  const db = new DatalogEngine();
  declareRelations(db, [
    ...VDOM_RELATION_DECLS,
    ["raw_ux_violation", anyCols(4)],
  ]);
  addRules(db, VDOM_DATALOG_RULES);
  const facts: RawFact[] = [];
  emitLoweredVNodeFacts(viewId, vnode, facts);
  assertRawFacts(db, facts);
  const snap = db.evaluateWFS();
  const rows = queryRel(
    db,
    "raw_ux_violation",
    ["?rule", "?viewId", "?nodeId", "?message"],
    snap
  );
  const violations: VDomViolation[] = rows.map((row) => ({
    message: String(row.message ?? ""),
    nodeId: String(row.nodeId ?? ""),
    rule: String(row.rule ?? ""),
    viewId: String(row.viewId ?? ""),
  }));
  return { passed: violations.length === 0, violations };
};
