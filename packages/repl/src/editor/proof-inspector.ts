/**
 * Kernel-verified proof extraction and @lionlang/ui Proof Inspector view for @lionlang/repl.
 */

import { verifyProof } from "@lionlang/core/logic/proof";
import {
  inspectProofCertificate,
  type ProofInspection,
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

export const extractProofInspection = (
  value: unknown
): ProofInspection | null => inspectProofCertificate(value, verifyProof);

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
    inspection.verdict === "proved" || inspection.verdict === "unsat"
      ? "ok"
      : inspection.verdict === "counterexample"
        ? "error"
        : "accent";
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
  if (inspection.kernelValid !== undefined) {
    headerBadges.push(
      ui(
        "badge",
        {
          id: "proof-kernel-valid",
          tone: inspection.kernelValid ? "ok" : "error",
        },
        inspection.kernelValid ? "kernel valid" : "kernel INVALID"
      )
    );
  }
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
          status: lemma.valid ? "valid" : "invalid",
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
          status: sub.valid ? "valid" : "invalid",
        })),
        title: `Induction / BMC Sub-Proofs (${inspection.substeps.length})`,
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
      "QF_AUFLIA arrays + Nelson-Oppen equality sharing with kernel-checked DPLL(T) proof",
    id: "dpllt-arrays",
    label: "DPLL(T) Arrays + Nelson-Oppen",
    source: `${JSON.stringify(["proof/smt", ["quote", ["and", ["=", "b", ["store", "a", "i", 10]], ["<=", "i", "j"], ["<=", "j", "i"], ["<", ["select", "b", "j"], 10]]]], null, 2)}\n`,
  },
  {
    description:
      "Automated k-induction (k=2) on a 2-stage pipeline that fails 1-induction",
    id: "k-induction-pipeline",
    label: "k-Induction Pipeline (k=2)",
    source: `${JSON.stringify(["proof/invariant", { init: ["lambda", ["s"], ["and", ["=", ["object/get", "s", "a"], 0], ["=", ["object/get", "s", "b"], 0]]], invariant: ["lambda", ["s"], ["number/greaterThanOrEqualTo", ["object/get", "s", "b"], 0]], k: 3, next: ["lambda", ["s", "s2"], ["and", ["=", ["object/get", "s2", "a"], 1], ["=", ["object/get", "s2", "b"], ["object/get", "s", "a"]]]], vars: { a: "value/integer?", b: "value/integer?" } }], null, 2)}\n`,
  },
  {
    description:
      "Symbolic BMC discovering a concrete 3-step counterexample trace (s0 → s1 → s2)",
    id: "bmc-counterexample",
    label: "BMC Counterexample Trace",
    source: `${JSON.stringify(["proof/bmc", { depth: 4, init: ["lambda", ["s"], ["and", ["=", ["object/get", "s", "count"], 0], ["=", ["object/get", "s", "limit"], 2]]], next: ["lambda", ["s", "s2"], ["and", ["=", ["object/get", "s2", "count"], ["number/add", ["object/get", "s", "count"], 1]], ["=", ["object/get", "s2", "limit"], ["object/get", "s", "limit"]]]], property: ["lambda", ["s"], ["number/lessThan", ["object/get", "s", "count"], ["object/get", "s", "limit"]]], vars: { count: "value/integer?", limit: "value/integer?" } }], null, 2)}\n`,
  },
];
