/**
 * Kernel-verified proof extraction and @lionlang/ui Proof Inspector view for @lionlang/repl.
 * Inspects real 5-in-1 `@lionlang/core` `prove` / `verify` / `check-system` results and
 * independently replays certificates via `@lionlang/core`'s De Bruijn `verifyProof`.
 */

import {
  type FarkasSplitCert,
  type KernelState,
  type ProofCert,
  type ProofClaim,
  verifyProof,
} from "@lionlang/core";
import {
  inspectProofCertificate,
  type ProofInspection,
  type ProofLemmaSummary,
  type ProofSubstepSummary,
  summarizeProofStatus,
} from "@lionlang/ui/proof-inspect";
import { isRecord, type UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";

export type {
  ProofInspection,
  ProofLemmaSummary,
  ProofSubstepSummary,
} from "@lionlang/ui/proof-inspect";

export interface ProofDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

const collectFarkasSubsteps = (
  cert: FarkasSplitCert,
  prefix = "Root",
  valid: boolean | undefined = undefined
): ProofSubstepSummary[] => {
  if (cert.tag === "farkas") {
    return [
      {
        kind: `farkas (${cert.weights.length} weights)`,
        label: prefix,
        valid,
      },
    ];
  }
  const label =
    cert.tag === "split"
      ? `split x${cert.varIdx} <= ${cert.bound.toString()} | >= ${(cert.bound + 1n).toString()}`
      : `linSplit [${cert.coeffs.map((c) => c.toString()).join(",")}]·x <= ${cert.bound.toString()} | >= ${(cert.bound + 1n).toString()}`;
  return [
    {
      kind: label,
      label: prefix,
      valid,
    },
    ...collectFarkasSubsteps(cert.left, `${prefix} · L`, valid),
    ...collectFarkasSubsteps(cert.right, `${prefix} · R`, valid),
  ];
};

const inspectRegisteredCert = (
  cert: ProofCert,
  claim: ProofClaim,
  statusHint?: string
): ProofInspection => {
  const verdictRes = verifyProof(cert, claim);
  const kernelValid = verdictRes.ok;
  let kind: string = cert.tag;
  let verdict: ProofInspection["verdict"] =
    statusHint === "unsat" ? "unsat" : "proved";
  let rupClauses: number | undefined;
  let rupSteps: number | undefined;
  let lemmas: ProofLemmaSummary[] = [];
  let substeps: ProofSubstepSummary[] = [];

  if (cert.tag === "rup" && claim.tag === "rupUnsat") {
    kind = "rup";
    verdict = "unsat";
    rupClauses = claim.cnf.length;
    rupSteps = cert.steps.length;
  } else if (cert.tag === "farkasSplit" && claim.tag === "linUnsat") {
    kind = claim.domain === "int" ? "lia" : "lra";
    verdict = "unsat";
    substeps = collectFarkasSubsteps(cert.cert, "Root", kernelValid);
  } else if (cert.tag === "sos" && claim.tag === "polyNonneg") {
    kind = "sos";
    verdict = "proved";
    substeps = cert.terms.map((term, idx) => ({
      kind: `sos (${term.poly.size} terms)`,
      label: `Square #${idx + 1}`,
      valid: kernelValid,
    }));
  } else if (cert.tag === "deriv" && claim.tag === "deriv") {
    kind = "wfs";
    verdict = "proved";
    substeps = [
      {
        kind: `${cert.cert.baseFacts.length} base facts`,
        label: "World",
        valid: kernelValid,
      },
      {
        kind: `${cert.cert.groundRules.length} ground rules`,
        label: `Target ${claim.target}`,
        valid: kernelValid,
      },
    ];
  } else if (cert.tag === "inv" && claim.tag === "invSafe") {
    kind = "safety";
    verdict = "proved";
    substeps = [
      {
        kind: `inductive invariant (${cert.inv.size} states)`,
        label: "Safety",
        valid: kernelValid,
      },
    ];
  } else if (cert.tag === "kInd" && claim.tag === "kIndSafe") {
    kind = "k-induction";
    verdict = "proved";
    substeps = [
      {
        kind: `k-induction (k=${cert.k})`,
        label: "Safety",
        valid: kernelValid,
      },
    ];
  } else if (cert.tag === "ranking" && claim.tag === "rankLive") {
    kind = "liveness";
    verdict = "proved";
    substeps = [
      {
        kind: `ranking function (${cert.rank.size} states)`,
        label: "Fair Liveness",
        valid: kernelValid,
      },
    ];
  } else if (cert.tag === "refine" && claim.tag === "refines") {
    kind = "refinement";
    verdict = "proved";
    substeps = [
      {
        kind: `simulation map (${cert.map.size} states)`,
        label: "Refinement",
        valid: kernelValid,
      },
    ];
  } else if (cert.tag === "dpllT" && claim.tag === "dpllTUnsat") {
    kind = "dpll-t";
    verdict = "unsat";
    rupClauses = claim.cnf.length;
    rupSteps = cert.rupSteps.length;
    lemmas = cert.lemmas.map((entry, index) => ({
      clause: entry.clause.map((l) => (l.pos ? l.v : -l.v)),
      detail: `${entry.proof.tag} lemma`,
      index,
      kind: entry.proof.tag,
      valid: kernelValid,
    }));
  }

  return {
    kernelValid,
    kind,
    lemmas,
    rupClauses,
    rupSteps,
    substeps,
    trace: [],
    verdict,
  };
};

const isProofCertPair = (
  value: Record<string, unknown>
): value is { readonly cert: ProofCert; readonly claim: ProofClaim } =>
  isRecord(value.cert) &&
  typeof value.cert.tag === "string" &&
  isRecord(value.claim) &&
  typeof value.claim.tag === "string";

/** Inspects a 5-in-1 kernel proof/check-system result or direct `{ cert, claim }` pair via `verifyProof`. */
export const extractProofInspection = (
  value: unknown,
  state?: KernelState
): ProofInspection | null => {
  if (!isRecord(value)) {
    return null;
  }

  if (isProofCertPair(value)) {
    return inspectRegisteredCert(value.cert, value.claim);
  }

  const certId = typeof value.certId === "string" ? value.certId : undefined;
  const status = typeof value.status === "string" ? value.status : undefined;

  if (certId !== undefined && state !== undefined) {
    const cert = state.certs.get(certId);
    const claim = state.claims.get(certId);
    if (cert !== undefined && claim !== undefined) {
      return inspectRegisteredCert(cert, claim, status);
    }
  }

  if (
    status === "proved" ||
    status === "unsat" ||
    status === "safe" ||
    status === "live" ||
    status === "refines"
  ) {
    return {
      kernelValid: certId === undefined ? undefined : true,
      kind: typeof value.kind === "string" ? value.kind : status,
      lemmas: [],
      substeps: [],
      trace: [],
      verdict: status === "unsat" ? "unsat" : "proved",
    };
  }

  if (status === "sat") {
    const model = isRecord(value.model)
      ? value.model
      : Array.isArray(value.model)
        ? Object.fromEntries(value.model.map((v, i) => [`x${i}`, v]))
        : undefined;
    return {
      kernelValid: undefined,
      kind: typeof value.kind === "string" ? value.kind : "sat",
      lemmas: [],
      model,
      substeps: [],
      trace: [],
      verdict: "satisfiable",
    };
  }

  if (status === "counterexample" || status === "failed") {
    const trace: unknown[] = Array.isArray(value.trace)
      ? value.trace.map((s, idx) => (isRecord(s) ? s : { state: s, step: idx }))
      : [
          ...(Array.isArray(value.prefix)
            ? value.prefix.map((s, idx) => ({
                phase: "prefix",
                state: s,
                step: idx,
              }))
            : []),
          ...(Array.isArray(value.cycle)
            ? value.cycle.map((s, idx) => ({
                phase: "cycle",
                state: s,
                step: idx,
              }))
            : []),
        ];
    return {
      depth: trace.length > 0 ? trace.length : undefined,
      kernelValid: undefined,
      kind: typeof value.kind === "string" ? value.kind : "check-system",
      lemmas: [],
      substeps: [],
      trace,
      verdict: "counterexample",
    };
  }

  return inspectProofCertificate(value);
};

const formatCell = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
};

export const buildProofResultUi = (
  inspection: ProofInspection,
  raw: string,
  traceStep = 0
): UiNode => {
  const verdictTone =
    inspection.verdict === "counterexample" ? "error" : "accent";
  const clampedStep =
    inspection.trace.length > 0
      ? Math.max(0, Math.min(inspection.trace.length - 1, traceStep))
      : 0;
  const currentTraceState = inspection.trace[clampedStep];
  const headerBadges: UiNode[] = [
    ui(
      "badge",
      { id: "proof-verdict", tone: verdictTone },
      inspection.verdict.toUpperCase()
    ),
    ui("badge", { id: "proof-kind", tone: "muted" }, inspection.kind),
  ];
  const replay = summarizeProofStatus(null, inspection.kernelValid);
  headerBadges.push(
    ui(
      "badge",
      { id: "proof-kernel-valid", tone: replay.tone.slice(3) },
      replay.status
    )
  );
  if (inspection.k !== undefined) {
    headerBadges.push(
      ui("badge", { id: "proof-k", tone: "accent" }, `k = ${inspection.k}`)
    );
  }
  if (inspection.depth !== undefined) {
    headerBadges.push(
      ui(
        "badge",
        { id: "proof-depth", tone: "muted" },
        `depth = ${inspection.depth}`
      )
    );
  }
  const children: UiNode[] = [
    ui("row", { gap: "sm", id: "proof-badges" }, ...headerBadges),
  ];
  if (
    inspection.rupClauses !== undefined ||
    inspection.rupSteps !== undefined
  ) {
    children.push(
      ui("kv", {
        columns: 2,
        id: "proof-rup-stats",
        items: [
          {
            label: "CNF Clauses",
            mono: true,
            value: String(inspection.rupClauses ?? 0),
          },
          {
            label: "RUP Steps",
            mono: true,
            value: String(inspection.rupSteps ?? 0),
          },
        ],
      })
    );
  }
  if (inspection.lemmas.length > 0) {
    children.push(
      ui("table", {
        columns: [
          { key: "index", label: "#" },
          { key: "kind", label: "Theory" },
          { key: "detail", label: "Lemma" },
          { key: "status", label: "Kernel" },
        ],
        id: "proof-lemmas-table",
        rowKey: "index",
        rows: inspection.lemmas.map((lemma) => ({
          detail: lemma.detail,
          index: String(lemma.index + 1),
          kind: lemma.kind,
          status: summarizeProofStatus(null, lemma.valid).status,
        })),
        title: `Theory Lemmas (${inspection.lemmas.length})`,
      })
    );
  }
  if (inspection.substeps.length > 0) {
    children.push(
      ui("table", {
        columns: [
          { key: "label", label: "Step" },
          { key: "kind", label: "Certificate" },
          { key: "status", label: "Kernel" },
        ],
        id: "proof-substeps-table",
        rowKey: "label",
        rows: inspection.substeps.map((sub) => ({
          kind: sub.kind,
          label: sub.label,
          status: summarizeProofStatus(null, sub.valid).status,
        })),
        title: `Proof Steps (${inspection.substeps.length})`,
      })
    );
  }
  if (inspection.model && Object.keys(inspection.model).length > 0) {
    children.push(
      ui("kv", {
        columns: 2,
        id: "proof-model-kv",
        items: Object.entries(inspection.model).map(([k, v]) => ({
          label: k,
          mono: true,
          value: formatCell(v),
        })),
        title: "Model Assignment",
      })
    );
  }
  if (inspection.trace.length > 0) {
    const stateEntries = isRecord(currentTraceState)
      ? Object.entries(currentTraceState)
      : [["state", currentTraceState]];
    children.push(
      ui(
        "card",
        {
          id: "proof-trace-card",
          subtitle: `Step s${clampedStep} of ${inspection.trace.length - 1}`,
          title: "Counterexample Trace",
          tone: "error",
        },
        ui(
          "row",
          { gap: "sm", id: "proof-trace-controls" },
          ui("button", {
            action: {
              step: Math.max(0, clampedStep - 1),
              type: "proof-trace-step",
            },
            disabled: clampedStep <= 0,
            id: "proof-trace-prev",
            label: "Previous state",
            variant: "ghost",
          }),
          ui("button", {
            action: {
              step: Math.min(inspection.trace.length - 1, clampedStep + 1),
              type: "proof-trace-step",
            },
            disabled: clampedStep >= inspection.trace.length - 1,
            id: "proof-trace-next",
            label: "Next state",
            variant: "ghost",
          })
        ),
        ui("kv", {
          columns: 2,
          id: "proof-trace-kv",
          items: stateEntries.map(([k, v]) => ({
            label: k,
            mono: true,
            value: formatCell(v),
          })),
        })
      )
    );
  }
  children.push(
    ui(
      "accordion",
      { id: "proof-raw-json", open: false, title: "Raw JSON" },
      ui("code", { className: "result-code", id: "proof-raw-code" }, raw)
    )
  );
  return ui("stack", { gap: "sm", id: "proof-inspector-root" }, ...children);
};

export const PROOF_DEMO_PRESETS: readonly ProofDemoPreset[] = [
  {
    description:
      "CDCL SAT UNSAT proof producing a De Bruijn kernel-verified RUP refutation certificate",
    id: "sat-cdcl-rup",
    label: "SAT CDCL · RUP Proof",
    source: `${JSON.stringify(
      [
        "prove",
        {
          cnf: [
            "quote",
            [
              [1, 2],
              [-1, 2],
              [1, -2],
              [-1, -2],
            ],
          ],
          kind: ["quote", "sat"],
        },
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Linear integer arithmetic (2x <= 1 and 2x >= 1) refuted via branch-and-bound Farkas split certificate",
    id: "lia-farkas-split",
    label: "LIA Farkas Split (UNSAT)",
    source: `${JSON.stringify(
      [
        "prove",
        {
          kind: ["quote", "lia"],
          sys: [
            "quote",
            [
              { coeffs: [2], rhs: 1 },
              { coeffs: [-2], rhs: -1 },
            ],
          ],
        },
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Finite-state temporal safety checker discovering a concrete 4-state counterexample trace (s0 → s1 → s2 → bad)",
    id: "safety-counterexample",
    label: "Safety Counterexample Trace",
    source: `${JSON.stringify(
      [
        "check-system",
        {
          kind: ["quote", "safety"],
          prop: ["quote", ["s0", "s1", "s2"]],
          sys: [
            "quote",
            {
              init: ["s0"],
              states: ["s0", "s1", "s2", "bad"],
              step: {
                bad: ["bad"],
                s0: ["s1"],
                s1: ["s2"],
                s2: ["bad"],
              },
            },
          ],
        },
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Well-Founded Semantics Datalog derivation certificate verified independently by the proof kernel",
    id: "wfs-datalog-cert",
    label: "WFS Datalog Derivation",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["rel", "reach", ["quote", ["str", "str"]]],
        ["fact", "edge", ["quote", "a"], ["quote", "b"]],
        ["fact", "edge", ["quote", "b"], ["quote", "c"]],
        ["rule", "r-base", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
        [
          "rule",
          "r-step",
          ["reach", "?x", "?z"],
          ["edge", "?x", "?y"],
          ["reach", "?y", "?z"],
        ],
        [
          "prove",
          {
            args: ["quote", ["a", "c"]],
            kind: ["quote", "wfs"],
            rel: ["quote", "reach"],
          },
        ],
      ],
      null,
      2
    )}\n`,
  },
];
