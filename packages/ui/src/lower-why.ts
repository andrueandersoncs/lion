/**
 * Pure UiNode `ui/why` derivation tree lowering for @lionlang/ui.
 * Supports both canonical v2 `@lionlang/core` `["why", ...]` objects
 * (`{ kind: "base" | "derived" | "absent" | "undecided" }`) and normalized
 * `whyExplanationToUiTree` records (`{ fact, given, rule, because, ... }`).
 */

import { str } from "./render-rich.ts";
import type { UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h } from "./vdom.ts";
import { planTrigger } from "./why-plan.ts";

const WHY_EVIDENCE = ["example", "certificate", "induction", "contradicting"];

const formatAtom = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
};

const atomFromRelArgs = (
  rec: Readonly<Record<string, unknown>>
): readonly unknown[] | undefined =>
  typeof rec.rel === "string"
    ? [rec.rel, ...(Array.isArray(rec.args) ? rec.args : [])]
    : undefined;

/** What a node of a why tree says of itself: its tag, its tone, and the goal or fact it is about. */
const whyHead = (
  rec: Readonly<Record<string, unknown>>
): readonly [tag: string, tone: string, atom: unknown] => {
  if ("fact" in rec) {
    if (rec.given === true) {
      return ["given", "is-ok", rec.fact];
    }
    if (rec.computed === true) {
      return ["computed", "is-ok", rec.fact];
    }
    return ["derived", "is-accent", rec.fact];
  }
  if ("absent" in rec) {
    return ["absent", "is-error", rec.absent];
  }
  if ("undecided" in rec) {
    return ["undecided", "is-warn", rec.undecided];
  }
  if ("check" in rec) {
    return ["check", "is-ok", rec.check];
  }
  if ("same" in rec) {
    return ["same", "is-muted", rec.same];
  }
  if ("rule" in rec) {
    return ["way", "is-muted", rec.rule];
  }
  if (rec.kind === "base") {
    return ["given", "is-ok", atomFromRelArgs(rec) ?? rec];
  }
  if (rec.kind === "derived") {
    const atom =
      atomFromRelArgs(rec) ??
      (typeof rec.ruleId === "string" ? `rule ${rec.ruleId}` : "derived");
    return ["derived", "is-accent", atom];
  }
  if (rec.kind === "absent") {
    return [
      "absent",
      "is-error",
      typeof rec.reason === "string" ? rec.reason : "absent",
    ];
  }
  if (rec.kind === "undecided") {
    return [
      "undecided",
      "is-warn",
      typeof rec.reason === "string" ? rec.reason : "undecided",
    ];
  }
  return ["node", "is-muted", rec];
};

const INTERNAL_STR_PREFIX_RE = /\bs:"/g;

const formatNegAtom = (item: unknown): unknown =>
  typeof item === "string" ? item.replace(INTERNAL_STR_PREFIX_RE, '"') : item;

/** The groups of nodes under a node: what it holds because of, absent negations, aggregate matches, and blockers. */
const whyBranches = (
  rec: Readonly<Record<string, unknown>>
): readonly (readonly [label: string, items: readonly unknown[]])[] => {
  const out: (readonly [label: string, items: readonly unknown[]])[] = [];
  if (Array.isArray(rec.because) && rec.because.length > 0) {
    out.push(["because", rec.because]);
  } else if (Array.isArray(rec.premises) && rec.premises.length > 0) {
    out.push(["because", rec.premises]);
  }
  if (Array.isArray(rec.absentNegs) && rec.absentNegs.length > 0) {
    out.push(["without", rec.absentNegs.map(formatNegAtom)]);
  }
  if (Array.isArray(rec.matches)) {
    rec.matches.forEach((match: unknown, at: number) => {
      out.push([
        `match ${at + 1}`,
        Array.isArray(match) ? (match as readonly unknown[]) : [match],
      ]);
    });
  }
  if ("but" in rec && rec.but !== undefined) {
    out.push(["blocked by", [rec.but]]);
  }
  return out;
};

/** Draws a why tree. A node with nothing under it is a leaf, marked with its tag (`given` for a fact that was added) and its fact; any other node is a disclosure, opened and closed from the keyboard, with the rule that derived it, its evidence, and the nodes under it. */
export const lowerWhyTree = (data: unknown, depth = 0): DomVNode => {
  const cls = `lion-ui-why-node depth-${Math.min(depth, 4)}`;
  if (typeof data !== "object" || data === null) {
    return h(
      "div",
      { className: `${cls} is-leaf`, dataset: { whyLeaf: "value" } },
      h("span", { className: "lion-ui-why-empty" }, str(data, "No explanation"))
    );
  }
  const rec = data as Record<string, unknown>;
  const [tag, tone, atom] = whyHead(rec);
  const canPlan =
    depth === 0 ||
    "fact" in rec ||
    "absent" in rec ||
    "undecided" in rec ||
    rec.kind === "base";
  const head: DomVChild[] = [
    h("span", { className: `lion-ui-why-tag ${tone}` }, tag),
    h("code", { className: "lion-ui-why-atom" }, formatAtom(atom)),
    planTrigger(atom, canPlan, depth === 0 ? rec : undefined),
    rec.assumed === true
      ? h(
          "span",
          {
            className: "lion-ui-why-tag is-warn",
            attrs: { title: "could change once an unknown is known" },
          },
          "assumed"
        )
      : null,
    rec.vacuous === true
      ? h("span", { className: "lion-ui-why-tag is-error" }, "vacuous")
      : null,
  ];
  const ruleValue =
    "fact" in rec && rec.rule !== undefined
      ? rec.rule
      : rec.kind === "derived" &&
          typeof rec.ruleId === "string" &&
          typeof rec.rel === "string"
        ? rec.ruleId
        : undefined;
  const rule =
    ruleValue === undefined
      ? null
      : h(
          "div",
          { className: "lion-ui-why-rule" },
          h("span", { className: "lion-ui-why-label" }, "by rule"),
          h("code", { className: "lion-ui-why-atom" }, formatAtom(ruleValue))
        );
  const evidence = WHY_EVIDENCE.filter((name) => rec[name] !== undefined).map(
    (name) =>
      h(
        "div",
        { className: "lion-ui-why-evidence" },
        h("span", { className: "lion-ui-why-label" }, name),
        h("code", { className: "lion-ui-why-atom" }, JSON.stringify(rec[name]))
      )
  );
  const branches = whyBranches(rec).map((branch) =>
    h(
      "div",
      { className: "lion-ui-why-branch" },
      h("span", { className: "lion-ui-why-label" }, branch[0]),
      h(
        "div",
        { className: "lion-ui-why-children" },
        branch[1].map((item) => lowerWhyTree(item, depth + 1))
      )
    )
  );
  if (rule === null && evidence.length === 0 && branches.length === 0) {
    return h(
      "div",
      {
        className: `${cls} is-leaf`,
        dataset: { whyLeaf: tag, whyAtom: JSON.stringify(atom) },
      },
      h("div", { className: "lion-ui-why-head" }, head)
    );
  }
  return h(
    "details",
    { className: cls, dataset: { whyNode: tag }, initialOpen: depth < 3 },
    h("summary", { className: "lion-ui-why-head" }, head),
    rule,
    evidence,
    branches
  );
};

/** Draws a ui/why node. With children, the children are the value shown, and activating them, by click or from the keyboard, opens the value's derivation. */
export const lowerWhy = (
  node: UiNode,
  className: string,
  key: string,
  trigger: readonly DomVChild[] = []
): DomVNode => {
  const title = node.props.title
    ? h("div", { className: "lion-ui-why-title" }, str(node.props.title))
    : null;
  const tree = lowerWhyTree(node.props.data);
  if (trigger.length === 0) {
    return h(
      "div",
      { className, dataset: { uiKey: key, uiKind: "why" }, key },
      title,
      tree
    );
  }
  return h(
    "details",
    {
      className: `${className} is-trigger`,
      dataset: { uiKey: key, uiKind: "why" },
      key,
      initialOpen: node.props.open === true,
    },
    h(
      "summary",
      {
        className: "lion-ui-why-trigger",
        attrs: { title: "Show why this holds" },
      },
      trigger,
      h(
        "span",
        { className: "lion-ui-why-hint", attrs: { "aria-hidden": "true" } },
        "why"
      )
    ),
    h("div", { className: "lion-ui-why-panel" }, title, tree)
  );
};
