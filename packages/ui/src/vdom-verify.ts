/**
 * Post-Lowering HTML/ARIA Datalog Verification (`@lionlang/ui`).
 *
 * Verifies the *actual lowered `DomVNode` HTML/ARIA tree* produced by
 * `lowerUiToVNode()` — closing the gap between abstract `UiNode` checks and
 * the concrete HTML/ARIA elements that `patchDom` mounts and `vnodeToHtml`
 * serializes.
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { type DomVChild, type DomVNode, isDomElementVNode } from "./vdom.ts";
import { isSafeHrefProtocol } from "./vdom-kernel.ts";

export const VDOM_RELATION_DECLS: readonly unknown[] = [
  [
    "relation",
    "vdom_el",
    [
      "view",
      "id",
      "tag",
      "role",
      "has_label_ancestor",
      "has_aria_label",
      "has_type",
      "has_alt",
    ],
  ],
  ["relation", "vdom_href", ["view", "id", "href", "safe"]],
  ["relation", "vdom_dialog_aria", ["view", "id", "has_modal", "has_name"]],
];

export const VDOM_DATALOG_RULES: readonly unknown[] = [
  [
    "rule",
    [
      "raw_ux_violation",
      "vdom/unsafe-href",
      "?v",
      "?id",
      "Lowered <a> element carries a disallowed href scheme.",
    ],
    ["vdom_href", "?v", "?id", "?_", 0],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "vdom/button-missing-type",
      "?v",
      "?id",
      "Lowered <button> element lacks an explicit type attribute.",
    ],
    ["vdom_el", "?v", "?id", "button", "?_", "?_", "?_", 0, "?_"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "vdom/dialog-missing-aria",
      "?v",
      "?id",
      'Lowered [role="dialog"] element lacks aria-modal="true" or an accessible label.',
    ],
    ["vdom_dialog_aria", "?v", "?id", "?modal", "?named"],
    ["or", ["=", "?modal", 0], ["=", "?named", 0]],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "vdom/input-unlabeled",
      "?v",
      "?id",
      "Lowered <input>/<textarea> element has neither a wrapping <label> nor an aria-label/aria-labelledby.",
    ],
    ["vdom_el", "?v", "?id", "?tag", "?_", 0, 0, "?_", "?_"],
    ["or", ["=", "?tag", "input"], ["=", "?tag", "textarea"]],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "vdom/img-missing-alt",
      "?v",
      "?id",
      "Lowered <img> element is missing an alt attribute.",
    ],
    ["vdom_el", "?v", "?id", "img", "?_", "?_", "?_", "?_", 0],
  ],
];

const hasNonEmptyAttr = (
  attrs: Readonly<Record<string, string | number | boolean | undefined>>,
  name: string
): boolean => {
  const val = attrs[name];
  return typeof val === "string" && val.trim().length > 0;
};

const resolveVNodeId = (
  child: ReturnType<typeof Object> & {
    readonly attrs?: Readonly<
      Record<string, string | number | boolean | undefined>
    >;
    readonly dataset?: Readonly<Record<string, string | undefined>>;
    readonly key?: string;
    readonly tag: string;
  },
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
  facts: unknown[]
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

/**
 * Walks a lowered `DomVNode` tree and emits Lion Datalog facts describing its
 * concrete HTML tags, ARIA roles/labels, button types, dialog modal attributes,
 * and sanitized hyperlink hrefs.
 */
export const emitLoweredVNodeFacts = (
  viewId: string,
  root: DomVNode,
  facts: unknown[]
): void => {
  let seq = 0;
  const walk = (child: DomVChild, inLabel: boolean): void => {
    if (!isDomElementVNode(child)) {
      return;
    }
    seq += 1;
    emitSingleVNodeFact(viewId, child, inLabel, seq, facts);
    const nextInLabel = inLabel || child.tag === "label";
    for (const c of child.children ?? []) {
      walk(c, nextInLabel);
    }
  };
  walk(root, false);
};

export interface VDomViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly viewId: string;
}

/**
 * Directly verifies any `DomVNode` tree against the post-lowering HTML/ARIA
 * Lion Datalog rules (useful for both renderer audits and property tests).
 */
export const verifyDomVNode = (
  vnode: DomVNode,
  viewId = "main"
): Effect.Effect<
  { readonly passed: boolean; readonly violations: readonly VDomViolation[] },
  unknown
> =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const facts: unknown[] = [];
    emitLoweredVNodeFacts(viewId, vnode, facts);
    yield* run(
      [
        "begin",
        ...VDOM_RELATION_DECLS,
        ["relation", "raw_ux_violation", ["rule", "view", "node", "message"]],
        ...(facts.length > 0 ? [["fact", ...facts]] : []),
        ...VDOM_DATALOG_RULES,
      ],
      { ...stdlib },
      { database: db }
    );
    const violations = (yield* run(
      [
        "find",
        { message: "?msg", nodeId: "?node", rule: "?rule", viewId: "?v" },
        ["raw_ux_violation", "?rule", "?v", "?node", "?msg"],
      ],
      { ...stdlib },
      { database: db }
    )) as readonly VDomViolation[];
    return { passed: violations.length === 0, violations };
  });
