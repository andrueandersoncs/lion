/**
 * Offline finite-domain selection-relation and Nash-product vs Hicks-optimal equilibrium auditor in Lion Datalog detecting misaligned equilibria, coordination traps, and pure-Nash oscillation across multi-agent protocols, shared boards, and Stage-1 Para(Optic) workflows.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { type AgentBoardAdapter, checkProofCertificateValid } from "./board.ts";
import {
  canonicalizeParamRecord,
  mergeParamRecords,
  type WorkflowParamRecord,
  type WorkflowReparametrization2Cell,
} from "./declarative-workflow.ts";
import {
  clampAuditExecutionSteps,
  classifyEquilibriumAlignment,
  computeHicksWelfareGap,
  DEFAULT_EQUILIBRIUM_AUDIT_MAX_STEPS,
  type EquilibriumAlignmentStatus,
  HARD_EQUILIBRIUM_AUDIT_MAX_STEPS,
  isSelectionDomainWithinBound,
  isSelectionProfileCountWithinBound,
  MAX_SELECTION_ACTIONS_PER_AGENT,
  MAX_SELECTION_PROFILES,
  shouldBlockProtocolDeployment,
} from "./equilibrium-auditor-kernel.ts";

export interface SelectionPayoffCell {
  readonly action1: string;
  readonly action2: string;
  readonly payoff1: number;
  readonly payoff2: number;
}

export interface SelectionRelationGame {
  readonly actions1: readonly string[];
  readonly actions2: readonly string[];
  readonly agent1: string;
  readonly agent2: string;
  readonly description?: string;
  readonly id: string;
  readonly payoffs: readonly SelectionPayoffCell[];
}

export interface EquilibriumProfile {
  readonly action1: string;
  readonly action2: string;
  readonly payoff1: number;
  readonly payoff2: number;
  readonly welfare: number;
}

export interface EquilibriumProofCertificate {
  readonly claim: string;
  readonly holds: boolean;
  readonly name: string;
  readonly valid: boolean;
}

export interface SelectionEquilibriumAuditOptions {
  readonly includeProofCertificates?: boolean;
  readonly limits?: Partial<ExecutionLimits>;
  readonly maxActionsPerAgent?: number;
  readonly requireAllNashOptimal?: boolean;
}

export interface SelectionEquilibriumAuditResult {
  readonly alignedEquilibria: readonly EquilibriumProfile[];
  readonly alignment: EquilibriumAlignmentStatus | "rejected_domain_bound";
  readonly bestNashWelfare: number | null;
  readonly blockDeployment: boolean;
  readonly domainError?: string;
  readonly executionLimits: ExecutionLimits;
  readonly gameId: string;
  readonly hicksOptimal: readonly EquilibriumProfile[];
  readonly maxHicksWelfare: number | null;
  readonly misalignedNashEquilibria: readonly EquilibriumProfile[];
  readonly nashEquilibria: readonly EquilibriumProfile[];
  readonly ok: boolean;
  readonly oscillationDetected: boolean;
  readonly profileCount: number;
  readonly proofs: readonly EquilibriumProofCertificate[];
  readonly scopeLimitations: readonly string[];
  readonly welfareGap: number;
  readonly worstNashWelfare: number | null;
}

export interface EquilibriumReparametrizationComparison {
  readonly alignedByReparametrization: boolean;
  readonly baseline: SelectionEquilibriumAuditResult;
  readonly reparametrized: SelectionEquilibriumAuditResult;
  readonly welfareGapReduction: number;
}

export interface WorkflowOpticEquilibriumSpec {
  readonly agent1: string;
  readonly agent1Actions: Readonly<Record<string, WorkflowParamRecord>>;
  readonly agent2: string;
  readonly agent2Actions: Readonly<Record<string, WorkflowParamRecord>>;
  readonly description?: string;
  readonly evaluatePayoff: (params: {
    readonly action1: string;
    readonly action2: string;
    readonly jointParams: WorkflowParamRecord;
  }) => { readonly payoff1: number; readonly payoff2: number };
  readonly id: string;
  readonly reparametrization?: WorkflowReparametrization2Cell;
}

interface ValidatedSelectionGame {
  readonly actions1: readonly string[];
  readonly actions2: readonly string[];
  readonly cellsByKey: ReadonlyMap<string, SelectionPayoffCell>;
  readonly error?: string;
  readonly maxActions: number;
  readonly ok: boolean;
  readonly payoffs: readonly SelectionPayoffCell[];
}

export const DEFAULT_EQUILIBRIUM_AUDIT_LIMITS: ExecutionLimits = {
  maxDurationMs: 4000,
  maxFacts: 20_000,
  maxSteps: DEFAULT_EQUILIBRIUM_AUDIT_MAX_STEPS,
};

export const EQUILIBRIUM_AUDIT_SCOPE_LIMITATIONS: readonly string[] = [
  "Finite-domain pure-strategy scope: bounded strictly to <= 16 abstract actions per agent (<= 256 profiles) and evaluated offline under ExecutionLimits (never loaded on the hot per-turn inference path). Empty pure-Nash games are flagged as oscillation rather than solving mixed-strategy continuous equilibria.",
  "Informal selection-function boundary (Capucci et al., arXiv:2105.06332v2 Section 6 Footnote 8): Nash product (epsilon_1 boxtimes epsilon_2) models independent non-communicating agents, whereas Hicks optimality maximizes shared-player total welfare (u1 + u2).",
];

export const PRISONERS_DILEMMA_GAME: SelectionRelationGame = {
  actions1: ["C", "D"],
  actions2: ["C", "D"],
  agent1: "agent-1",
  agent2: "agent-2",
  description:
    "Canonical Prisoner's Dilemma: unique pure Nash (D,D) welfare 2 strictly disjoint from unique Hicks optimum (C,C) welfare 6.",
  id: "prisoners-dilemma",
  payoffs: [
    { action1: "C", action2: "C", payoff1: 3, payoff2: 3 },
    { action1: "C", action2: "D", payoff1: 0, payoff2: 5 },
    { action1: "D", action2: "C", payoff1: 5, payoff2: 0 },
    { action1: "D", action2: "D", payoff1: 1, payoff2: 1 },
  ],
};

export const MATCHING_PENNIES_GAME: SelectionRelationGame = {
  actions1: ["H", "T"],
  actions2: ["H", "T"],
  agent1: "matcher",
  agent2: "mismatcher",
  description:
    "Canonical 2-agent contention / Matching Pennies game with zero pure-strategy Nash equilibria (oscillation).",
  id: "matching-pennies",
  payoffs: [
    { action1: "H", action2: "H", payoff1: 1, payoff2: -1 },
    { action1: "H", action2: "T", payoff1: -1, payoff2: 1 },
    { action1: "T", action2: "H", payoff1: -1, payoff2: 1 },
    { action1: "T", action2: "T", payoff1: 1, payoff2: -1 },
  ],
};

export const STAG_HUNT_GAME: SelectionRelationGame = {
  actions1: ["Stag", "Hare"],
  actions2: ["Stag", "Hare"],
  agent1: "hunter-1",
  agent2: "hunter-2",
  description:
    "Canonical Stag Hunt coordination game: partially aligned with Hicks-optimal Nash (Stag,Stag) welfare 8 and suboptimal Nash trap (Hare,Hare) welfare 4.",
  id: "stag-hunt",
  payoffs: [
    { action1: "Stag", action2: "Stag", payoff1: 4, payoff2: 4 },
    { action1: "Stag", action2: "Hare", payoff1: 0, payoff2: 3 },
    { action1: "Hare", action2: "Stag", payoff1: 3, payoff2: 0 },
    { action1: "Hare", action2: "Hare", payoff1: 2, payoff2: 2 },
  ],
};

const profileKey = (action1: string, action2: string): string => {
  return `${JSON.stringify(action1)}${":"}${JSON.stringify(action2)}`;
};

const resolveAuditLimits = (
  override: Partial<ExecutionLimits> | undefined
): ExecutionLimits => {
  const reqSteps =
    override !== undefined &&
    typeof override.maxSteps === "number" &&
    Number.isFinite(override.maxSteps)
      ? Math.floor(override.maxSteps)
      : DEFAULT_EQUILIBRIUM_AUDIT_MAX_STEPS;
  const maxSteps = clampAuditExecutionSteps(
    reqSteps,
    HARD_EQUILIBRIUM_AUDIT_MAX_STEPS
  );
  const reqDur =
    override !== undefined &&
    typeof override.maxDurationMs === "number" &&
    Number.isFinite(override.maxDurationMs)
      ? Math.floor(override.maxDurationMs)
      : 4000;
  const maxDurationMs = reqDur < 100 ? 100 : reqDur > 15_000 ? 15_000 : reqDur;
  const reqFacts =
    override !== undefined &&
    typeof override.maxFacts === "number" &&
    Number.isFinite(override.maxFacts)
      ? Math.floor(override.maxFacts)
      : 20_000;
  const maxFacts =
    reqFacts < 500 ? 500 : reqFacts > 100_000 ? 100_000 : reqFacts;
  return { maxDurationMs, maxFacts, maxSteps };
};

const validateSelectionRelationGame = (
  game: SelectionRelationGame,
  requestedMaxActions: number
): ValidatedSelectionGame => {
  const emptyMap = new Map([] as readonly [string, SelectionPayoffCell][]);
  if (
    game.id.trim().length === 0 ||
    game.agent1.trim().length === 0 ||
    game.agent2.trim().length === 0
  ) {
    return {
      actions1: [],
      actions2: [],
      cellsByKey: emptyMap,
      error: "Selection game id, agent1, and agent2 must be non-empty strings.",
      maxActions: requestedMaxActions,
      ok: false,
      payoffs: [],
    };
  }
  if (
    !(
      Number.isInteger(requestedMaxActions) &&
      isSelectionDomainWithinBound(
        game.actions1.length,
        game.actions2.length,
        requestedMaxActions
      )
    )
  ) {
    return {
      actions1: game.actions1,
      actions2: game.actions2,
      cellsByKey: emptyMap,
      error: `${"Finite-domain action bound violated: each agent must have 1.."}${String.call(null, requestedMaxActions)}${" actions (hard cap <= "}${String.call(null, MAX_SELECTION_ACTIONS_PER_AGENT)}${"); got ("}${String.call(null, game.actions1.length)}${", "}${String.call(null, game.actions2.length)}${")."}`,
      maxActions: requestedMaxActions,
      ok: false,
      payoffs: [],
    };
  }
  const set1 = new Set([] as string[]);
  for (const a1 of game.actions1) {
    if (a1.trim().length === 0 || set1.has(a1)) {
      return {
        actions1: game.actions1,
        actions2: game.actions2,
        cellsByKey: emptyMap,
        error: `${"Invalid or duplicate agent1 action: "}${a1}`,
        maxActions: requestedMaxActions,
        ok: false,
        payoffs: [],
      };
    }
    set1.add(a1);
  }
  const set2 = new Set([] as string[]);
  for (const a2 of game.actions2) {
    if (a2.trim().length === 0 || set2.has(a2)) {
      return {
        actions1: game.actions1,
        actions2: game.actions2,
        cellsByKey: emptyMap,
        error: `${"Invalid or duplicate agent2 action: "}${a2}`,
        maxActions: requestedMaxActions,
        ok: false,
        payoffs: [],
      };
    }
    set2.add(a2);
  }
  const expectedProfiles = game.actions1.length * game.actions2.length;
  if (
    !isSelectionProfileCountWithinBound(
      game.payoffs.length,
      MAX_SELECTION_PROFILES
    ) ||
    game.payoffs.length !== expectedProfiles
  ) {
    return {
      actions1: game.actions1,
      actions2: game.actions2,
      cellsByKey: emptyMap,
      error: `${"Payoff table must cover every finite action profile exactly once (expected "}${String.call(null, expectedProfiles)}${", got "}${String.call(null, game.payoffs.length)}${", cap <= "}${String.call(null, MAX_SELECTION_PROFILES)}${")."}`,
      maxActions: requestedMaxActions,
      ok: false,
      payoffs: [],
    };
  }
  const cellsByKey = new Map([] as readonly [string, SelectionPayoffCell][]);
  for (const cell of game.payoffs) {
    if (!(set1.has(cell.action1) && set2.has(cell.action2))) {
      return {
        actions1: game.actions1,
        actions2: game.actions2,
        cellsByKey: emptyMap,
        error: `${"Payoff cell references undeclared action profile ("}${cell.action1}${", "}${cell.action2}${")."}`,
        maxActions: requestedMaxActions,
        ok: false,
        payoffs: [],
      };
    }
    if (!(Number.isFinite(cell.payoff1) && Number.isFinite(cell.payoff2))) {
      return {
        actions1: game.actions1,
        actions2: game.actions2,
        cellsByKey: emptyMap,
        error: `${"Payoff cell contains non-finite utility at ("}${cell.action1}${", "}${cell.action2}${")."}`,
        maxActions: requestedMaxActions,
        ok: false,
        payoffs: [],
      };
    }
    const key = profileKey(cell.action1, cell.action2);
    if (cellsByKey.has(key)) {
      return {
        actions1: game.actions1,
        actions2: game.actions2,
        cellsByKey: emptyMap,
        error: `${"Duplicate payoff cell for ("}${cell.action1}${", "}${cell.action2}${")."}`,
        maxActions: requestedMaxActions,
        ok: false,
        payoffs: [],
      };
    }
    cellsByKey.set(key, cell);
  }
  return {
    actions1: game.actions1,
    actions2: game.actions2,
    cellsByKey,
    maxActions: requestedMaxActions,
    ok: true,
    payoffs: game.payoffs,
  };
};

const makeRejectedAuditResult = (
  gameId: string,
  domainError: string,
  executionLimits: ExecutionLimits,
  profileCount: number
): SelectionEquilibriumAuditResult => {
  return {
    alignedEquilibria: [],
    alignment: "rejected_domain_bound",
    bestNashWelfare: null,
    blockDeployment: true,
    domainError,
    executionLimits,
    gameId,
    hicksOptimal: [],
    maxHicksWelfare: null,
    misalignedNashEquilibria: [],
    nashEquilibria: [],
    ok: false,
    oscillationDetected: false,
    profileCount,
    proofs: [],
    scopeLimitations: EQUILIBRIUM_AUDIT_SCOPE_LIMITATIONS,
    welfareGap: 0,
    worstNashWelfare: null,
  };
};

const extractCert = (
  name: string,
  claim: string,
  rawCert: unknown
): EquilibriumProofCertificate => {
  const rec =
    rawCert !== null && typeof rawCert === "object" && !Array.isArray(rawCert)
      ? (rawCert as Record<string, unknown>)
      : undefined;
  const proved = rec !== undefined && rec.proved === true;
  const valid = proved && checkProofCertificateValid(rawCert);
  return { claim, holds: proved && valid, name, valid };
};

const parseProfileRows = (
  rawRows: unknown,
  cellsByKey: ReadonlyMap<string, SelectionPayoffCell>
): readonly EquilibriumProfile[] => {
  const out = [] as EquilibriumProfile[];
  if (!Array.isArray(rawRows)) {
    return out;
  }
  for (const row of rawRows) {
    if (!Array.isArray(row) || row.length < 2) {
      continue;
    }
    const a1 = String.call(null, row[0]);
    const a2 = String.call(null, row[1]);
    const cell = cellsByKey.get(profileKey(a1, a2));
    if (cell === undefined) {
      continue;
    }
    out.push({
      action1: cell.action1,
      action2: cell.action2,
      payoff1: cell.payoff1,
      payoff2: cell.payoff2,
      welfare: cell.payoff1 + cell.payoff2,
    });
  }
  out.sort((a: EquilibriumProfile, b: EquilibriumProfile) => {
    const cmp = a.action1.localeCompare(b.action1);
    if (cmp !== 0) {
      return cmp;
    }
    return a.action2.localeCompare(b.action2);
  });
  return out;
};

const summarizeEquilibriumAudit = (
  gameId: string,
  profileCount: number,
  executionLimits: ExecutionLimits,
  nashEquilibria: readonly EquilibriumProfile[],
  hicksOptimal: readonly EquilibriumProfile[],
  alignedEquilibria: readonly EquilibriumProfile[],
  misalignedNashEquilibria: readonly EquilibriumProfile[],
  proofs: readonly EquilibriumProofCertificate[],
  requireAllNashOptimal: boolean
): SelectionEquilibriumAuditResult => {
  const alignment = classifyEquilibriumAlignment(
    nashEquilibria.length,
    alignedEquilibria.length,
    hicksOptimal.length
  );
  let maxHicksWelfare: number | null = null;
  for (const h of hicksOptimal) {
    if (maxHicksWelfare === null || h.welfare > maxHicksWelfare) {
      maxHicksWelfare = h.welfare;
    }
  }
  let worstNashWelfare: number | null = null;
  let bestNashWelfare: number | null = null;
  for (const n of nashEquilibria) {
    if (worstNashWelfare === null || n.welfare < worstNashWelfare) {
      worstNashWelfare = n.welfare;
    }
    if (bestNashWelfare === null || n.welfare > bestNashWelfare) {
      bestNashWelfare = n.welfare;
    }
  }
  const welfareGap =
    maxHicksWelfare !== null && worstNashWelfare !== null
      ? computeHicksWelfareGap(maxHicksWelfare, worstNashWelfare)
      : 0;
  const blockDeployment = shouldBlockProtocolDeployment(
    nashEquilibria.length,
    alignedEquilibria.length,
    requireAllNashOptimal
  );
  return {
    alignedEquilibria,
    alignment,
    bestNashWelfare,
    blockDeployment,
    executionLimits,
    gameId,
    hicksOptimal,
    maxHicksWelfare,
    misalignedNashEquilibria,
    nashEquilibria,
    ok: true,
    oscillationDetected: alignment === "no_pure_nash",
    profileCount,
    proofs,
    scopeLimitations: EQUILIBRIUM_AUDIT_SCOPE_LIMITATIONS,
    welfareGap,
    worstNashWelfare,
  };
};

/** Constructs a pure Lion JSON Datalog program encoding finite-domain selection-relation unilateral deviations, Nash-product equilibria (epsilon_1 boxtimes epsilon_2), Hicks-optimal joint welfare profiles, alignment/misalignment sets, and optional kernel-verified proof/prove certificates. */
export const buildSelectionEquilibriumProgram = (
  game: SelectionRelationGame,
  includeProofs = true
): readonly unknown[] => {
  const factAtoms = ["fact"] as unknown[];
  for (const cell of game.payoffs) {
    factAtoms.push([
      "selection_payoff",
      quoteData(cell.action1),
      quoteData(cell.action2),
      cell.payoff1,
      cell.payoff2,
    ]);
  }
  const program = [
    "begin",
    ["relation", "selection_payoff", ["m1", "m2", "u1", "u2"]],
    ["relation", "p1_can_improve", ["m1", "m2"]],
    ["relation", "p2_can_improve", ["m1", "m2"]],
    ["relation", "nash_equilibrium", ["m1", "m2", "welfare"]],
    ["relation", "hicks_dominated", ["m1", "m2"]],
    ["relation", "hicks_optimal", ["m1", "m2", "welfare"]],
    ["relation", "nash_hicks_aligned", ["m1", "m2", "welfare"]],
    ["relation", "nash_hicks_misaligned", ["m1", "m2", "welfare"]],
    factAtoms,
    [
      "rule",
      ["p1_can_improve", "?m1", "?m2"],
      ["selection_payoff", "?m1", "?m2", "?u1", "?_u2"],
      ["selection_payoff", "?alt", "?m2", "?u1alt", "?_u2alt"],
      ["number/greaterThan", "?u1alt", "?u1"],
    ],
    [
      "rule",
      ["p2_can_improve", "?m1", "?m2"],
      ["selection_payoff", "?m1", "?m2", "?_u1", "?u2"],
      ["selection_payoff", "?m1", "?alt", "?_u1alt", "?u2alt"],
      ["number/greaterThan", "?u2alt", "?u2"],
    ],
    [
      "rule",
      ["nash_equilibrium", "?m1", "?m2", ["number/add", "?u1", "?u2"]],
      ["selection_payoff", "?m1", "?m2", "?u1", "?u2"],
      ["not", ["p1_can_improve", "?m1", "?m2"]],
      ["not", ["p2_can_improve", "?m1", "?m2"]],
    ],
    [
      "rule",
      ["hicks_dominated", "?m1", "?m2"],
      ["selection_payoff", "?m1", "?m2", "?u1", "?u2"],
      ["selection_payoff", "?a1", "?a2", "?v1", "?v2"],
      [
        "number/greaterThan",
        ["number/add", "?v1", "?v2"],
        ["number/add", "?u1", "?u2"],
      ],
    ],
    [
      "rule",
      ["hicks_optimal", "?m1", "?m2", ["number/add", "?u1", "?u2"]],
      ["selection_payoff", "?m1", "?m2", "?u1", "?u2"],
      ["not", ["hicks_dominated", "?m1", "?m2"]],
    ],
    [
      "rule",
      ["nash_hicks_aligned", "?m1", "?m2", "?w"],
      ["nash_equilibrium", "?m1", "?m2", "?w"],
      ["hicks_optimal", "?m1", "?m2", "?w"],
    ],
    [
      "rule",
      ["nash_hicks_misaligned", "?m1", "?m2", "?w"],
      ["nash_equilibrium", "?m1", "?m2", "?w"],
      ["not", ["hicks_optimal", "?m1", "?m2", "?_hw"]],
    ],
    [
      "define",
      "nashRows",
      ["find", ["?m1", "?m2", "?w"], ["nash_equilibrium", "?m1", "?m2", "?w"]],
    ],
    [
      "define",
      "hicksRows",
      ["find", ["?m1", "?m2", "?w"], ["hicks_optimal", "?m1", "?m2", "?w"]],
    ],
    [
      "define",
      "alignedRows",
      [
        "find",
        ["?m1", "?m2", "?w"],
        ["nash_hicks_aligned", "?m1", "?m2", "?w"],
      ],
    ],
    [
      "define",
      "misalignedRows",
      [
        "find",
        ["?m1", "?m2", "?w"],
        ["nash_hicks_misaligned", "?m1", "?m2", "?w"],
      ],
    ],
  ] as unknown[];
  if (includeProofs) {
    program.push(
      [
        "define",
        "proofNoPureNash",
        [
          "cond",
          [
            ["=", ["array/length", "nashRows"], 0],
            ["proof/prove", ["not", ["nash_equilibrium", "?m1", "?m2", "?w"]]],
          ],
          ["else", null],
        ],
      ],
      [
        "define",
        "proofNashHicksDisjoint",
        [
          "cond",
          [
            [
              "and",
              ["number/greaterThan", ["array/length", "nashRows"], 0],
              ["=", ["array/length", "alignedRows"], 0],
            ],
            [
              "proof/prove",
              ["not", ["nash_hicks_aligned", "?m1", "?m2", "?w"]],
            ],
          ],
          ["else", null],
        ],
      ],
      [
        "define",
        "proofAllNashOptimal",
        [
          "cond",
          [
            [
              "and",
              ["number/greaterThan", ["array/length", "nashRows"], 0],
              ["=", ["array/length", "misalignedRows"], 0],
            ],
            [
              "proof/prove",
              ["not", ["nash_hicks_misaligned", "?m1", "?m2", "?w"]],
            ],
          ],
          ["else", null],
        ],
      ],
      [
        "define",
        "proofPartitionDisjoint",
        [
          "proof/prove",
          [
            "not",
            [
              "and",
              ["nash_hicks_aligned", "?m1", "?m2", "?w"],
              ["nash_hicks_misaligned", "?m1", "?m2", "?w"],
            ],
          ],
        ],
      ],
      {
        aligned: "alignedRows",
        hicks: "hicksRows",
        misaligned: "misalignedRows",
        nash: "nashRows",
        proofAllNashOptimal: "proofAllNashOptimal",
        proofNashHicksDisjoint: "proofNashHicksDisjoint",
        proofNoPureNash: "proofNoPureNash",
        proofPartitionDisjoint: "proofPartitionDisjoint",
      }
    );
  } else {
    program.push({
      aligned: "alignedRows",
      hicks: "hicksRows",
      misaligned: "misalignedRows",
      nash: "nashRows",
    });
  }
  return program;
};

/** Offline pre-deployment selection-relation and Nash-product vs Hicks-optimal equilibrium auditor evaluated inside a sandboxed Lion Datalog runtime under strict finite-domain bounds (<= 16 actions/agent) and ExecutionLimits. */
export const auditSelectionEquilibrium = (
  game: SelectionRelationGame,
  options: SelectionEquilibriumAuditOptions = {}
): SelectionEquilibriumAuditResult => {
  const executionLimits = resolveAuditLimits(options.limits);
  const maxActions =
    options.maxActionsPerAgent ?? MAX_SELECTION_ACTIONS_PER_AGENT;
  const validated = validateSelectionRelationGame(game, maxActions);
  if (!validated.ok) {
    return makeRejectedAuditResult(
      game.id,
      validated.error ?? "Invalid finite selection-relation domain.",
      executionLimits,
      game.payoffs.length
    );
  }
  const includeProofs = options.includeProofCertificates !== false;
  const requireAllNashOptimal = options.requireAllNashOptimal !== false;
  const program = buildSelectionEquilibriumProgram(game, includeProofs);
  const raw = Effect.runSync(
    run(program, safeStdlib, { limits: executionLimits })
  ) as Record<string, unknown>;
  const nashEquilibria = parseProfileRows(raw.nash, validated.cellsByKey);
  const hicksOptimal = parseProfileRows(raw.hicks, validated.cellsByKey);
  const alignedEquilibria = parseProfileRows(raw.aligned, validated.cellsByKey);
  const misalignedNashEquilibria = parseProfileRows(
    raw.misaligned,
    validated.cellsByKey
  );
  const proofs = [] as EquilibriumProofCertificate[];
  if (includeProofs) {
    if (raw.proofNoPureNash !== null) {
      proofs.push(
        extractCert(
          "no_pure_nash_exists",
          "not(nash_equilibrium(?m1, ?m2, ?w))",
          raw.proofNoPureNash
        )
      );
    }
    if (raw.proofNashHicksDisjoint !== null) {
      proofs.push(
        extractCert(
          "nash_hicks_disjoint",
          "not(nash_hicks_aligned(?m1, ?m2, ?w))",
          raw.proofNashHicksDisjoint
        )
      );
    }
    if (raw.proofAllNashOptimal !== null) {
      proofs.push(
        extractCert(
          "all_nash_hicks_optimal",
          "not(nash_hicks_misaligned(?m1, ?m2, ?w))",
          raw.proofAllNashOptimal
        )
      );
    }
    if (raw.proofPartitionDisjoint !== null) {
      proofs.push(
        extractCert(
          "aligned_misaligned_partition_disjoint",
          "not(nash_hicks_aligned(?m1, ?m2, ?w) and nash_hicks_misaligned(?m1, ?m2, ?w))",
          raw.proofPartitionDisjoint
        )
      );
    }
  }
  return summarizeEquilibriumAudit(
    game.id,
    validated.payoffs.length,
    executionLimits,
    nashEquilibria,
    hicksOptimal,
    alignedEquilibria,
    misalignedNashEquilibria,
    proofs,
    requireAllNashOptimal
  );
};

/** Compares baseline Nash vs Hicks equilibrium alignment against a reparametrized payoff/incentive structure (e.g., side-payment transfer or shared coordination objective) to check whether reparametrization repairs misaligned equilibria. */
export const auditEquilibriumWithReparametrization = (
  game: SelectionRelationGame,
  transformPayoff: (cell: SelectionPayoffCell) => {
    readonly payoff1: number;
    readonly payoff2: number;
  },
  options: SelectionEquilibriumAuditOptions = {}
): EquilibriumReparametrizationComparison => {
  const baseline = auditSelectionEquilibrium(game, options);
  const reparamPayoffs = game.payoffs.map((cell: SelectionPayoffCell) => {
    const next = transformPayoff(cell);
    return {
      action1: cell.action1,
      action2: cell.action2,
      payoff1: next.payoff1,
      payoff2: next.payoff2,
    };
  });
  const reparamGame = {
    ...game,
    id: `${game.id}${":reparametrized"}`,
    payoffs: reparamPayoffs,
  };
  const reparametrized = auditSelectionEquilibrium(reparamGame, options);
  const alignedByReparametrization =
    baseline.ok &&
    reparametrized.ok &&
    baseline.alignment !== "aligned" &&
    reparametrized.alignment === "aligned";
  const welfareGapReduction = baseline.welfareGap - reparametrized.welfareGap;
  return {
    alignedByReparametrization,
    baseline,
    reparametrized,
    welfareGapReduction,
  };
};

/** Composes offline equilibrium auditing over Stage-1 Para(Optic) workflow parameter spaces: merges canonicalized per-agent WorkflowParamRecords, applies any WorkflowReparametrization2Cell forward 2-cell, evaluates finite payoffs (<= 16 actions/agent), and audits Nash vs Hicks alignment in Lion Datalog. */
export const auditWorkflowOpticEquilibrium = (
  spec: WorkflowOpticEquilibriumSpec,
  options: SelectionEquilibriumAuditOptions = {}
): SelectionEquilibriumAuditResult => {
  const actions1 = Object.keys(spec.agent1Actions);
  const actions2 = Object.keys(spec.agent2Actions);
  const maxActions =
    options.maxActionsPerAgent ?? MAX_SELECTION_ACTIONS_PER_AGENT;
  const executionLimits = resolveAuditLimits(options.limits);
  if (
    !(
      Number.isInteger(maxActions) &&
      isSelectionDomainWithinBound(actions1.length, actions2.length, maxActions)
    )
  ) {
    return makeRejectedAuditResult(
      spec.id,
      `${"Workflow optic action space exceeds finite bound 1.."}${String.call(null, maxActions)}${" (got "}${String.call(null, actions1.length)}${" x "}${String.call(null, actions2.length)}${")."}`,
      executionLimits,
      actions1.length * actions2.length
    );
  }
  const payoffs = [] as SelectionPayoffCell[];
  for (const a1 of actions1) {
    for (const a2 of actions2) {
      const p1 = spec.agent1Actions[a1] ?? {};
      const p2 = spec.agent2Actions[a2] ?? {};
      const merged = mergeParamRecords(p1, p2);
      const reparam = spec.reparametrization;
      const jointParams = canonicalizeParamRecord(
        reparam === undefined ? merged : reparam.forward(merged)
      );
      const score = spec.evaluatePayoff({
        action1: a1,
        action2: a2,
        jointParams,
      });
      payoffs.push({
        action1: a1,
        action2: a2,
        payoff1: score.payoff1,
        payoff2: score.payoff2,
      });
    }
  }
  const game = {
    actions1,
    actions2,
    agent1: spec.agent1,
    agent2: spec.agent2,
    description: spec.description ?? "Workflow optic equilibrium game",
    id: spec.id,
    payoffs,
  };
  return auditSelectionEquilibrium(game, options);
};

/** Builds a Lion commit program asserting board/selection_game and board/selection_payoff facts into board-ontology.json after enforcing the verified <= 16 actions/agent finite-domain bound. */
export const buildBoardSelectionGameProgram = (
  game: SelectionRelationGame,
  maxActionsPerAgent: number = MAX_SELECTION_ACTIONS_PER_AGENT
): readonly unknown[] => {
  const validated = validateSelectionRelationGame(game, maxActionsPerAgent);
  if (!validated.ok) {
    throw new Error(validated.error ?? "Invalid board selection game.");
  }
  const facts = [
    "fact",
    [
      "board/selection_game",
      quoteData(game.id),
      quoteData(game.agent1),
      quoteData(game.agent2),
      quoteData(game.description ?? ""),
      maxActionsPerAgent,
    ],
  ] as unknown[];
  for (const cell of validated.payoffs) {
    facts.push([
      "board/selection_payoff",
      quoteData(game.id),
      quoteData(cell.action1),
      quoteData(cell.action2),
      cell.payoff1,
      cell.payoff2,
    ]);
  }
  return facts;
};

/** Commits a bounded finite-domain selection game into an offline/shared AgentBoardAdapter and evaluates board/nash_equilibrium, board/hicks_optimal, board/nash_hicks_aligned, board/nash_hicks_misaligned, and board/selection_game_oscillation directly via board-ontology.json Datalog rules. */
export const auditBoardSelectionGame = async (
  board: AgentBoardAdapter,
  game: SelectionRelationGame,
  options: SelectionEquilibriumAuditOptions = {}
): Promise<SelectionEquilibriumAuditResult> => {
  const executionLimits = resolveAuditLimits(options.limits);
  const maxActions =
    options.maxActionsPerAgent ?? MAX_SELECTION_ACTIONS_PER_AGENT;
  const validated = validateSelectionRelationGame(game, maxActions);
  if (!validated.ok) {
    return makeRejectedAuditResult(
      game.id,
      validated.error ?? "Invalid finite selection-relation domain.",
      executionLimits,
      game.payoffs.length
    );
  }
  const commitProg = buildBoardSelectionGameProgram(game, maxActions);
  const commitRes = await board.commit(commitProg);
  if (!commitRes.ok) {
    return makeRejectedAuditResult(
      game.id,
      commitRes.error ?? "Failed to commit selection game to board.",
      executionLimits,
      validated.payoffs.length
    );
  }
  const quotedId = quoteData(game.id);
  const evalRes = await board.eval({
    aligned: [
      "find",
      ["?m1", "?m2", "?w"],
      ["board/nash_hicks_aligned", quotedId, "?m1", "?m2", "?w"],
    ],
    hicks: [
      "find",
      ["?m1", "?m2", "?w"],
      ["board/hicks_optimal", quotedId, "?m1", "?m2", "?w"],
    ],
    misaligned: [
      "find",
      ["?m1", "?m2", "?w"],
      ["board/nash_hicks_misaligned", quotedId, "?m1", "?m2", "?w"],
    ],
    nash: [
      "find",
      ["?m1", "?m2", "?w"],
      ["board/nash_equilibrium", quotedId, "?m1", "?m2", "?w"],
    ],
    oscillation: ["find", "?g", ["board/selection_game_oscillation", quotedId]],
  });
  if (!evalRes.ok) {
    return makeRejectedAuditResult(
      game.id,
      evalRes.error ?? "Failed to evaluate board selection equilibrium rules.",
      executionLimits,
      validated.payoffs.length
    );
  }
  const raw = evalRes.value as Record<string, unknown>;
  const nashEquilibria = parseProfileRows(raw.nash, validated.cellsByKey);
  const hicksOptimal = parseProfileRows(raw.hicks, validated.cellsByKey);
  const alignedEquilibria = parseProfileRows(raw.aligned, validated.cellsByKey);
  const misalignedNashEquilibria = parseProfileRows(
    raw.misaligned,
    validated.cellsByKey
  );
  const proofs = [] as EquilibriumProofCertificate[];
  const includeProofs = options.includeProofCertificates !== false;
  if (includeProofs) {
    if (nashEquilibria.length === 0) {
      const pRes = await board.eval([
        "proof/prove",
        ["not", ["board/nash_equilibrium", quotedId, "?m1", "?m2", "?w"]],
      ]);
      proofs.push({
        claim: "not(board/nash_equilibrium(gameId, ?m1, ?m2, ?w))",
        holds: pRes.holds === true,
        name: "board_no_pure_nash_exists",
        valid: pRes.valid === true,
      });
    } else if (alignedEquilibria.length === 0) {
      const pRes = await board.eval([
        "proof/prove",
        ["not", ["board/nash_hicks_aligned", quotedId, "?m1", "?m2", "?w"]],
      ]);
      proofs.push({
        claim: "not(board/nash_hicks_aligned(gameId, ?m1, ?m2, ?w))",
        holds: pRes.holds === true,
        name: "board_nash_hicks_disjoint",
        valid: pRes.valid === true,
      });
    } else if (misalignedNashEquilibria.length === 0) {
      const pRes = await board.eval([
        "proof/prove",
        ["not", ["board/nash_hicks_misaligned", quotedId, "?m1", "?m2", "?w"]],
      ]);
      proofs.push({
        claim: "not(board/nash_hicks_misaligned(gameId, ?m1, ?m2, ?w))",
        holds: pRes.holds === true,
        name: "board_all_nash_hicks_optimal",
        valid: pRes.valid === true,
      });
    }
  }
  const requireAllNashOptimal = options.requireAllNashOptimal !== false;
  return summarizeEquilibriumAudit(
    game.id,
    validated.payoffs.length,
    executionLimits,
    nashEquilibria,
    hicksOptimal,
    alignedEquilibria,
    misalignedNashEquilibria,
    proofs,
    requireAllNashOptimal
  );
};
