/**
 * Pure `UiNode → DomVNode` lowering for `ui/why` derivation trees and
 * `ui/proof` formal certificate views (zero browser DOM calls).
 */
import type { UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h } from "./vdom.ts";

const LEADING_QMARK = /^\?/;

const str = (value: unknown, fallback = ""): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return fallback;
};

const isObjRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const formatAtom = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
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

// ---------------------------------------------------------------------------
// `ui/why` derivation tree
// ---------------------------------------------------------------------------

const lowerWhyHeader = (rec: Readonly<Record<string, unknown>>): DomVNode => {
  if ("fact" in rec) {
    const tag = rec.given === true ? "given" : "derived";
    const tone = tag === "given" ? "is-ok" : "is-accent";
    return h(
      "div",
      { className: "lion-ui-why-head" },
      h("span", { className: `lion-ui-why-tag ${tone}` }, tag),
      h("code", { className: "lion-ui-why-atom" }, formatAtom(rec.fact))
    );
  }
  if ("absent" in rec) {
    return h(
      "div",
      { className: "lion-ui-why-head" },
      h("span", { className: "lion-ui-why-tag is-error" }, "absent"),
      h("code", { className: "lion-ui-why-atom" }, formatAtom(rec.absent))
    );
  }
  if ("check" in rec) {
    return h(
      "div",
      { className: "lion-ui-why-head" },
      h("span", { className: "lion-ui-why-tag is-ok" }, "check"),
      h("code", { className: "lion-ui-why-atom" }, formatAtom(rec.check))
    );
  }
  if ("rule" in rec) {
    return h(
      "div",
      { className: "lion-ui-why-head" },
      h("span", { className: "lion-ui-why-tag is-muted" }, "rule"),
      h("code", { className: "lion-ui-why-atom" }, formatAtom(rec.rule))
    );
  }
  return h(
    "div",
    { className: "lion-ui-why-head" },
    h("code", { className: "lion-ui-why-atom" }, JSON.stringify(rec))
  );
};

const lowerWhyTree = (data: unknown, depth = 0): DomVNode => {
  const cls = `lion-ui-why-node depth-${Math.min(depth, 4)}`;
  if (typeof data !== "object" || data === null) {
    return h(
      "div",
      { className: cls },
      h("span", { className: "lion-ui-why-empty" }, str(data, "No explanation"))
    );
  }
  const rec = data as Record<string, unknown>;
  const children: DomVChild[] = [lowerWhyHeader(rec)];
  if ("but" in rec && rec.but !== undefined) {
    children.push(
      h(
        "div",
        { className: "lion-ui-why-but" },
        h("span", { className: "lion-ui-why-label" }, "blocked by"),
        lowerWhyTree(rec.but, depth + 1)
      )
    );
  }
  if (Array.isArray(rec.because) && rec.because.length > 0) {
    children.push(
      h(
        "div",
        { className: "lion-ui-why-children" },
        rec.because.map((item) => lowerWhyTree(item, depth + 1))
      )
    );
  }
  return h("div", { className: cls }, children);
};

export const lowerWhy = (
  node: UiNode,
  className: string,
  key: string
): DomVNode =>
  h(
    "div",
    {
      className,
      dataset: { uiKey: key, uiKind: "why" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-why-title" }, str(node.props.title))
      : null,
    lowerWhyTree(node.props.data)
  );

// ---------------------------------------------------------------------------
// `ui/proof` formal certificate views
// ---------------------------------------------------------------------------

const proofBadge = (
  props: Readonly<Record<string, unknown>>,
  data: Record<string, unknown> | null
): readonly [label: string, tone: string] => {
  if (props.valid === true) {
    return ["kernel verified", "is-ok"];
  }
  if (data?.kind === "optimize") {
    if (data.status === "optimal") {
      return props.valid === false
        ? ["tampered", "is-error"]
        : ["optimal certified", "is-ok"];
    }
    return [str(data.status, "optimize"), "is-warn"];
  }
  if (data?.holds === true || data?.refines === true) {
    return ["proved", "is-ok"];
  }
  if (data?.holds === false || data?.refines === false) {
    return ["counterexample", "is-error"];
  }
  if (data?.satisfiable === false) {
    return ["unsat · proved", "is-ok"];
  }
  if (data?.satisfiable === true && !("min" in data)) {
    return ["sat · counterexample", "is-error"];
  }
  if (data?.proved === true) {
    return ["proved", "is-ok"];
  }
  if (data?.proved === false) {
    return ["refuted", "is-error"];
  }
  if (data && "min" in data && "max" in data) {
    return props.valid === false
      ? ["bound failed", "is-error"]
      : ["exact bounds", "is-ok"];
  }
  return ["unchecked", "is-muted"];
};

const summarizeProofKind = (
  data: Record<string, unknown> | null
): string | undefined => {
  const inner = isObjRecord(data?.proof) ? data.proof : data;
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
  if (isObjRecord(cert.substitution)) {
    sub = cert.substitution;
  } else if (isObjRecord(cert.bindings)) {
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
  const cert = isObjRecord(raw.certificate) ? raw.certificate : raw;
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
  const inner = isObjRecord(data?.proof) ? data.proof : data;
  const rows: (readonly [string, string])[] = [];
  if (inner?.kind === "dpll-t" && Array.isArray(inner.lemmas)) {
    for (const item of inner.lemmas) {
      if (isObjRecord(item)) {
        rows.push(describeLemma(item));
      }
    }
    if (isObjRecord(inner.rup)) {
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
    isObjRecord(data.witness)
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
  const inner = isObjRecord(data.proof) ? data.proof : data;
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
          `${label}(${items.map((w) => str(w)).join(", ")})`
        )
      );
    }
  }
  const out: DomVChild[] =
    stats.length > 0
      ? [h("div", { className: "lion-ui-proof-bounds" }, stats)]
      : [];
  const ce = isObjRecord(data.counterexample) ? data.counterexample : null;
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
        `Trace (${data.trace.length} steps): ${data.trace.map((s, i) => `s${i}=${JSON.stringify(s)}`).join(" → ")}`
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
    (isObjRecord(data.model) || isObjRecord(data.assignment))
  ) {
    const model = isObjRecord(data.model)
      ? data.model
      : (data.assignment as Record<string, unknown>);
    return [lowerAssignmentStrip("Live Counterexample Model", model, "error")];
  }
  if ("counterexample" in data && data.counterexample !== null) {
    if (isObjRecord(data.counterexample)) {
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
        `Trace (${data.trace.length} steps): ${data.trace.map((s, i) => `s${i}=${JSON.stringify(s)}`).join(" → ")}`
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
      isObjRecord(data.witnessMin)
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
  const data = isObjRecord(node.props.data) ? node.props.data : null;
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
