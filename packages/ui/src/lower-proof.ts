/**
 * Pure UiNode proof and why tree lowering for @lionlang/ui.
 */

import { classifyProofBadge } from "./proof-inspect.ts";
import { str } from "./render-rich.ts";
import { isRecord, type UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h } from "./vdom.ts";
import { planTrigger } from "./why-plan.ts";

const LEADING_QMARK = /^\?/;
const WHY_EVIDENCE = ["example", "certificate", "induction", "contradicting"];
const formatAtom = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${(value.map((item) => JSON.stringify(item))).join(", ")}]`;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
};
const formatModelValue = (val: unknown): string => {
  if (typeof val === "boolean" || typeof val === "number") {
    return String(val);
  }
  if (typeof val === "string") {
    return val;
  }
  return JSON.stringify(val);
};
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
  return ["node", "is-muted", rec];
};
/** The groups of nodes under a node: what it holds because of, each match an aggregate combined, and the goal that blocked a way. */
const whyBranches = (
  rec: Readonly<Record<string, unknown>>
): readonly (readonly [label: string, items: readonly unknown[]])[] => {
  const out: (readonly [label: string, items: readonly unknown[]])[] = [];
  if (Array.isArray(rec.because) && rec.because.length > 0) {
    out.push(["because", rec.because]);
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
  const head: DomVChild[] = [
    h("span", { className: `lion-ui-why-tag ${tone}` }, tag),
    h("code", { className: "lion-ui-why-atom" }, formatAtom(atom)),
    planTrigger(
      atom,
      depth === 0 || "fact" in rec || "absent" in rec || "undecided" in rec
    ),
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
  const rule =
    "fact" in rec && rec.rule !== undefined
      ? h(
          "div",
          { className: "lion-ui-why-rule" },
          h("span", { className: "lion-ui-why-label" }, "by rule"),
          h("code", { className: "lion-ui-why-atom" }, formatAtom(rec.rule))
        )
      : null;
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
const proofBadge = (
  props: Readonly<Record<string, unknown>>,
  data: Record<string, unknown> | null
): readonly [label: string, tone: string] =>
  classifyProofBadge(data, props.valid);
const summarizeProofKind = (
  data: Record<string, unknown> | null
): string | undefined => {
  const inner = isRecord(data?.proof) ? data.proof : data;
  if (!(inner && typeof inner.kind === "string")) {
    return undefined;
  }
  const parts: string[] = [inner.kind];
  if (inner.kind === "dpll-t" && Array.isArray(inner.lemmas)) {
    parts.push(`${inner.lemmas.length} theory lemmas`);
  }
  if (inner.kind === "k-induction" && typeof inner.k === "number") {
    parts.push(`k = ${inner.k}`);
  }
  if (Array.isArray(data?.strengthened) && data.strengthened.length > 0) {
    parts.push(`lemmas: ${(data.strengthened as string[]).join(", ")}`);
  }
  return parts.join(" · ");
};
const lowerAssignmentStrip = (
  label: string,
  rec: Record<string, unknown>,
  tone: "error" | "ok"
): DomVNode | null => {
  const entries = Object.entries(rec).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    return null;
  }
  return h(
    "div",
    {
      className: `lion-ui-proof-model ${tone === "error" ? "is-error" : "is-ok"}`,
    },
    h("div", { className: "lion-ui-proof-model-label" }, label),
    h(
      "div",
      { className: "lion-ui-proof-kvs" },
      entries
        .slice(0, 16)
        .map(([k, val]) =>
          h(
            "span",
            { className: "lion-ui-proof-kv" },
            h(
              "span",
              { className: "lion-ui-proof-k" },
              k.replace(LEADING_QMARK, "")
            ),
            h("span", { className: "lion-ui-proof-eq" }, "="),
            h("span", { className: "lion-ui-proof-v" }, formatModelValue(val))
          )
        )
    )
  );
};
const inferLemmaKind = (cert: Record<string, unknown>): string => {
  if (typeof cert.kind === "string") {
    return cert.kind;
  }
  if ("constraints" in cert && "steps" in cert) {
    return "linear";
  }
  return "lemma";
};
const describeForallLemma = (cert: Record<string, unknown>): string => {
  let sub: Record<string, unknown> | null = null;
  if (isRecord(cert.substitution)) {
    sub = cert.substitution;
  } else if (isRecord(cert.bindings)) {
    sub = cert.bindings;
  }
  if (!sub) {
    return "quantifier E-matching instance";
  }
  const bind = Object.entries(sub)
    .map(([k, v]) => `${k} ↦ ${formatModelValue(v)}`)
    .join(", ");
  return bind
    ? `E-matching instantiation: ${bind}`
    : "quantifier E-matching instance";
};

const describeRupLemma = (cert: Record<string, unknown>): string => {
  let steps = 0;
  if (Array.isArray(cert.steps)) {
    steps = cert.steps.length;
  } else if (Array.isArray(cert.clauses)) {
    steps = cert.clauses.length;
  }
  return steps > 0
    ? `${steps} CDCL RUP derivation steps`
    : "CDCL reverse unit propagation proof";
};

const describeLemma = (
  raw: Record<string, unknown>
): readonly [string, string] => {
  const cert = isRecord(raw.certificate) ? raw.certificate : raw;
  const kind = inferLemmaKind(cert);
  if (kind === "forall-inst") {
    return [kind, describeForallLemma(cert)];
  }
  if (kind === "array-axiom") {
    return [kind, str(cert.rule, "QF_AUFLIA read-over-write axiom")];
  }
  if (kind === "congruence") {
    const steps = Array.isArray(cert.steps) ? cert.steps.length : 0;
    return [
      kind,
      steps > 0 ? `${steps} EUF congruence steps` : "EUF congruence closure",
    ];
  }
  if (kind === "linear" || kind === "split") {
    const steps = Array.isArray(cert.steps) ? cert.steps.length : 0;
    const lines = Array.isArray(cert.constraints) ? cert.constraints.length : 0;
    return [
      kind,
      steps > 0
        ? `${steps} Farkas / CG steps over ${lines} constraints`
        : "linear arithmetic refutation",
    ];
  }
  if (kind === "rup") {
    return [kind, describeRupLemma(cert)];
  }
  if (kind === "sos") {
    return [kind, "sum-of-squares polynomial certificate"];
  }
  return [kind, str(cert.summary, str(cert.formula, "verified theory lemma"))];
};

const lowerTheoryLemmas = (
  data: Record<string, unknown> | null
): DomVNode | null => {
  const inner = isRecord(data?.proof) ? data.proof : data;
  const rows: (readonly [string, string])[] = [];
  if (inner?.kind === "dpll-t" && Array.isArray(inner.lemmas)) {
    for (const item of inner.lemmas) {
      if (isRecord(item)) {
        rows.push(describeLemma(item));
      }
    }
    if (isRecord(inner.rup)) {
      rows.push(describeLemma({ kind: "rup", ...inner.rup }));
    }
  } else if (inner?.kind === "rup") {
    rows.push(describeLemma(inner));
  }
  if (Array.isArray(data?.strengthened)) {
    for (const inv of data.strengthened) {
      rows.push(["pdr-lemma", str(inv)]);
    }
  }
  if (rows.length === 0) {
    return null;
  }
  const kinds = [...new Set(rows.map(([k]) => k))].join(", ");
  return h(
    "details",
    { className: "lion-ui-proof-lemmas" },
    h(
      "summary",
      { className: "lion-ui-proof-lemmas-summary" },
      `Inspect ${rows.length} kernel lemma${rows.length === 1 ? "" : "s"} (${kinds})`
    ),
    h(
      "div",
      { className: "lion-ui-proof-lemma-list" },
      rows.map(([kind, text]) =>
        h(
          "div",
          { className: "lion-ui-proof-lemma" },
          h("span", { className: "lion-ui-proof-lemma-kind" }, kind),
          h("span", { className: "lion-ui-proof-lemma-text" }, text)
        )
      )
    )
  );
};

const lowerOptimizeBody = (data: Record<string, unknown>): DomVChild[] => {
  const dir = str(data.direction, "min").toUpperCase();
  const stats: DomVChild[] =
    data.status === "optimal"
      ? [
          h(
            "span",
            { className: "lion-ui-proof-stat" },
            `${dir} = ${str(data.optimal)}`
          ),
          h(
            "span",
            { className: "lion-ui-proof-stat is-muted" },
            data.inclusive === true ? "attained" : "strict inf/sup"
          ),
          Array.isArray(data.proof)
            ? h(
                "span",
                { className: "lion-ui-proof-stat is-ok" },
                `${data.proof.length} duality cert${data.proof.length === 1 ? "" : "s"}`
              )
            : null,
        ]
      : [
          h(
            "span",
            { className: "lion-ui-proof-stat" },
            `${dir}: ${str(data.status)}`
          ),
        ];
  return [
    h("div", { className: "lion-ui-proof-bounds" }, stats),
    isRecord(data.witness)
      ? lowerAssignmentStrip("Optimal Witness", data.witness, "ok")
      : null,
  ];
};

const firstArrayField = (
  a: Record<string, unknown> | null,
  b: Record<string, unknown>,
  key: string
): readonly unknown[] | null => {
  if (a && Array.isArray(a[key])) {
    return a[key] as readonly unknown[];
  }
  if (Array.isArray(b[key])) {
    return b[key] as readonly unknown[];
  }
  return null;
};

const lowerTemporalBody = (data: Record<string, unknown>): DomVChild[] => {
  const stats: DomVChild[] = [];
  const states =
    typeof data.checkedStates === "number" ? data.checkedStates : data.states;
  if (typeof states === "number") {
    stats.push(
      h(
        "span",
        { className: "lion-ui-proof-stat" },
        `${states} reachable states`
      )
    );
  }
  const inner = isRecord(data.proof) ? data.proof : data;
  if (typeof inner.kind === "string") {
    stats.push(
      h("span", { className: "lion-ui-proof-stat is-ok" }, inner.kind)
    );
  }
  for (const [key, label] of [
    ["wf", "WF"],
    ["sf", "SF"],
  ] as const) {
    const items = data[key];
    if (Array.isArray(items) && items.length > 0) {
      stats.push(
        h(
          "span",
          { className: "lion-ui-proof-stat is-muted" },
          `${label}(${(items.map((w) => str(w))).join(", ")})`
        )
      );
    }
  }
  const out: DomVChild[] =
    stats.length > 0
      ? [h("div", { className: "lion-ui-proof-bounds" }, stats)]
      : [];
  const ce = isRecord(data.counterexample) ? data.counterexample : null;
  const stem = firstArrayField(ce, data, "stem");
  const cycle = firstArrayField(ce, data, "cycle");
  if (stem || cycle) {
    const fmt = (items: readonly unknown[]) =>
      items.map((s) => JSON.stringify(s)).join(" → ");
    const text =
      stem && stem.length > 0
        ? `Lasso counterexample: ${fmt(stem)} → ↻ [ ${fmt(cycle ?? [])} ]`
        : `Cycle counterexample: ↻ [ ${fmt(cycle ?? [])} ]`;
    out.push(h("p", { className: "lion-ui-proof-note is-error" }, text));
    return out;
  }
  if (ce) {
    out.push(lowerAssignmentStrip("Refinement Violation Witness", ce, "error"));
    return out;
  }
  if (Array.isArray(data.trace) && data.trace.length > 0) {
    out.push(
      h(
        "p",
        { className: "lion-ui-proof-note is-error" },
        `Trace (${data.trace.length} steps): ${(data.trace.map((s, i) => `s${i}=${JSON.stringify(s)}`)).join(" → ")}`
      )
    );
  }
  return out;
};

const lowerCounterexampleBody = (
  data: Record<string, unknown>
): DomVChild[] | null => {
  if (
    data.satisfiable === true &&
    (isRecord(data.model) || isRecord(data.assignment))
  ) {
    const model = isRecord(data.model)
      ? data.model
      : (data.assignment as Record<string, unknown>);
    return [lowerAssignmentStrip("Live Counterexample Model", model, "error")];
  }
  if ("counterexample" in data && data.counterexample !== null) {
    if (isRecord(data.counterexample)) {
      return [
        lowerAssignmentStrip("Counterexample", data.counterexample, "error"),
      ];
    }
    return [
      h(
        "p",
        { className: "lion-ui-proof-note is-error" },
        `Counterexample: ${JSON.stringify(data.counterexample)}`
      ),
    ];
  }
  if (Array.isArray(data.trace) && data.trace.length > 0) {
    return [
      h(
        "p",
        { className: "lion-ui-proof-note is-error" },
        `Trace (${data.trace.length} steps): ${(data.trace.map((s, i) => `s${i}=${JSON.stringify(s)}`)).join(" → ")}`
      ),
    ];
  }
  return null;
};

const lowerProofPrimary = (
  data: Record<string, unknown> | null
): DomVChild[] => {
  if (!data) {
    return [];
  }
  if (data.kind === "optimize") {
    return lowerOptimizeBody(data);
  }
  if ("min" in data && "max" in data) {
    return [
      h(
        "div",
        { className: "lion-ui-proof-bounds" },
        h("span", { className: "lion-ui-proof-stat" }, `min ${str(data.min)}`),
        h("span", { className: "lion-ui-proof-stat" }, `max ${str(data.max)}`)
      ),
      isRecord(data.witnessMin)
        ? lowerAssignmentStrip(
            "Worst-Case Witness (min)",
            data.witnessMin,
            "ok"
          )
        : null,
    ];
  }
  if ("holds" in data || "refines" in data) {
    return lowerTemporalBody(data);
  }
  const ce = lowerCounterexampleBody(data);
  if (ce) {
    return ce;
  }
  const kindNote = summarizeProofKind(data);
  return kindNote === undefined
    ? []
    : [h("p", { className: "lion-ui-proof-note" }, kindNote)];
};

export const lowerProof = (
  node: UiNode,
  className: string,
  badgeClass: (extra: string) => string,
  key: string
): DomVNode => {
  const data = isRecord(node.props.data) ? node.props.data : null;
  const [badgeText, badgeTone] = proofBadge(node.props, data);
  return h(
    "div",
    {
      className,
      dataset: {
        proofStatus: badgeTone === "is-ok" ? "verified" : "unverified",
        uiKey: key,
        uiKind: node.$ui,
      },
      key,
    },
    h(
      "div",
      { className: "lion-ui-proof-head" },
      h(
        "span",
        { className: "lion-ui-proof-title" },
        str(node.props.title, "Formal proof")
      ),
      h("span", { className: badgeClass(badgeTone) }, badgeText)
    ),
    ...lowerProofPrimary(data),
    lowerTheoryLemmas(data),
    node.props.summary
      ? h("p", { className: "lion-ui-proof-note" }, str(node.props.summary))
      : null
  );
};
