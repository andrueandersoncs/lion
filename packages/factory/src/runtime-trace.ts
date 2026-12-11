/**
 * Open Factory Spec blueprint stage policy compiler (driven directly by Lion Datalog over
 * factory/factory.yaml) and live TLA+-style `proof/trace` conformance program builder.
 */

import { query } from "@lionlang/core";
import { loadFactoryDatabase } from "./ofs-loader.ts";

export interface FactoryStagePolicy {
  readonly gateName: string;
  readonly nextStage: string;
  readonly requiresGate: boolean;
  readonly requiresReview: boolean;
  readonly stage: string;
  readonly worker: string;
}

export interface FactoryTraceEntry {
  readonly action: string;
  readonly state: {
    readonly gateApproved: boolean;
    readonly gateRequired: boolean;
    readonly headSha: string;
    readonly retries: number;
    readonly reviewPassed: boolean;
    readonly stage: string;
    readonly status: "completed" | "failed" | "running" | "waiting_gate";
  };
}

export interface TraceConformanceReport {
  readonly kernelValid: boolean;
  readonly matchedActions: readonly string[];
  readonly proof: unknown;
  readonly proved: boolean;
  readonly steps: number;
}

export const DEFAULT_STAGE_POLICIES: readonly FactoryStagePolicy[] = [
  {
    gateName: "",
    nextStage: "spec",
    requiresGate: false,
    requiresReview: false,
    stage: "triage",
    worker: "triage",
  },
  {
    gateName: "proof_architecture_signoff",
    nextStage: "implement",
    requiresGate: true,
    requiresReview: false,
    stage: "spec",
    worker: "architect",
  },
  {
    gateName: "",
    nextStage: "review",
    requiresGate: false,
    requiresReview: false,
    stage: "implement",
    worker: "implementer",
  },
  {
    gateName: "",
    nextStage: "verify",
    requiresGate: false,
    requiresReview: false,
    stage: "review",
    worker: "reviewer",
  },
  {
    gateName: "",
    nextStage: "handoff",
    requiresGate: false,
    requiresReview: true,
    stage: "verify",
    worker: "verifier",
  },
  {
    gateName: "",
    nextStage: "end",
    requiresGate: false,
    requiresReview: true,
    stage: "handoff",
    worker: "foreman",
  },
];

/** Compiles live FactoryStagePolicy records directly from factory/factory.yaml via Lion Datalog. */
export const loadStagePoliciesFromFactory = async (
  factoryDir: string
): Promise<readonly FactoryStagePolicy[]> => {
  const { database } = await loadFactoryDatabase(factoryDir);
  const [stages, edges, gates, doms] = await Promise.all([
    query(database, [
      "blueprint_stage",
      "root",
      "?stage",
      "?worker",
      "?_kind",
      "?_valid",
      "?_prompt",
    ]) as Promise<
      readonly { readonly stage: string; readonly worker: string }[]
    >,
    query(database, [
      "blueprint_edge",
      "root",
      "?from",
      "?to",
      "?_cond",
    ]) as Promise<readonly { readonly from: string; readonly to: string }[]>,
    query(database, ["blueprint_gate", "?stage", "?gate", "?_when"]) as Promise<
      readonly { readonly gate: string; readonly stage: string }[]
    >,
    query(database, ["stage_dominator", "review", "?node"]) as Promise<
      readonly { readonly node: string }[]
    >,
  ]);

  const gateByStage = new Map(gates.map((g) => [g.stage, g.gate]));
  const dominatedByReview = new Set(doms.map((d) => d.node));
  const stageIndex = new Map(stages.map((s, idx) => [s.stage, idx]));

  return stages.map((st) => {
    const out = edges
      .filter((e) => e.from === st.stage && e.to !== st.stage)
      .map((e) => e.to);
    const curIdx = stageIndex.get(st.stage) ?? 0;
    // Prefer the primary forward stage in declaration order (falling back to "end" or first edge)
    const forward = out.find((target) => {
      const idx = stageIndex.get(target);
      return idx !== undefined && idx > curIdx;
    });
    const nextStage =
      forward ?? (out.includes("end") ? "end" : out[0]) ?? "end";
    const gateName = gateByStage.get(st.stage) ?? "";
    return {
      gateName,
      nextStage,
      requiresGate: gateName.length > 0,
      requiresReview: dominatedByReview.has(st.stage),
      stage: st.stage,
      worker: st.worker,
    };
  });
};

/** Builds the live Lion `proof/prove` (trace mode) conformance spec for an executed factory trajectory. */
export const buildTraceConformanceProgram = (
  entries: readonly FactoryTraceEntry[],
  maxRetries: number
): unknown => [
  "proof/prove",
  {
    actionProperty: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "retries"],
          maxRetries,
        ],
        [
          "or",
          [
            "not",
            ["=", ["object/get", "s2", "status"], ["quote", "completed"]],
          ],
          [
            "and",
            ["=", ["object/get", "s", "reviewPassed"], true],
            ["=", ["object/get", "s2", "reviewPassed"], true],
          ],
        ],
      ],
    ],
    actions: {
      approve_gate: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s2", "gateApproved"], true],
      ],
      dispatch_stage: [
        "lambda",
        ["s", "s2"],
        [
          "and",
          [
            "or",
            ["=", ["object/get", "s", "gateRequired"], false],
            ["=", ["object/get", "s", "gateApproved"], true],
          ],
          ["number/lessThan", ["object/get", "s", "retries"], maxRetries],
        ],
      ],
      emit_handoff: [
        "lambda",
        ["s", "s2"],
        [
          "and",
          ["=", ["object/get", "s", "stage"], ["quote", "handoff"]],
          ["=", ["object/get", "s", "reviewPassed"], true],
          ["=", ["object/get", "s2", "status"], ["quote", "completed"]],
        ],
      ],
      open_gate: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s2", "status"], ["quote", "waiting_gate"]],
      ],
      record_review: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s", "headSha"], ["object/get", "s2", "headSha"]],
      ],
    },
    init: [
      "lambda",
      ["s"],
      [
        "and",
        ["=", ["object/get", "s", "retries"], 0],
        ["=", ["object/get", "s", "status"], ["quote", "running"]],
      ],
    ],
    invariant: [
      "lambda",
      ["s"],
      [
        "and",
        ["number/greaterThanOrEqualTo", ["object/get", "s", "retries"], 0],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s", "retries"],
          maxRetries,
        ],
        [
          "or",
          ["not", ["=", ["object/get", "s", "status"], ["quote", "completed"]]],
          ["=", ["object/get", "s", "reviewPassed"], true],
        ],
      ],
    ],
    mode: "trace",
    stuttering: true,
    trace: ["quote", entries],
  },
];
