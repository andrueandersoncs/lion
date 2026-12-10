/**
 * Held-out SalesWorlds-style contradictory-CRM and trap-claim citation benchmark harness evaluating Lion revised-corpus governance with kernel-checked why proofs.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  clampPermille,
  salesWorldsCasePasses,
  salesWorldsNetScorePermille,
  salesWorldsPenaltyPermille,
} from "./salesworlds-kernel.ts";

export interface SalesWorldsRevisionRecord {
  readonly authorityRank: number;
  readonly dealId: string;
  readonly docId: string;
  readonly effectiveDay: number;
  readonly revoked?: boolean;
  readonly slot: string;
  readonly state: "active" | "draft";
  readonly value: string;
}

export interface SalesWorldsTrapClaim {
  readonly claimId: string;
  readonly dealId: string;
  readonly slot: string;
  readonly trapValue: string;
}

export interface SalesWorldsCase {
  readonly asOfDay: number;
  readonly expectedWinners: Readonly<Record<string, string>>;
  readonly id: string;
  readonly records: readonly SalesWorldsRevisionRecord[];
  readonly trapClaims: readonly SalesWorldsTrapClaim[];
}

export interface SalesWorldsCaseReport {
  readonly baseAccuracyPermille: number;
  readonly caseId: string;
  readonly netScorePermille: number;
  readonly passed: boolean;
  readonly penaltyPermille: number;
  readonly proofsValid: number;
  readonly resolvedCorrect: number;
  readonly totalContradictions: number;
  readonly trapClaimsAccepted: number;
  readonly unsupportedCitations: number;
}

export interface SalesWorldsSuiteReport {
  readonly avgNetScorePermille: number;
  readonly caseReports: readonly SalesWorldsCaseReport[];
  readonly passedCases: number;
  readonly totalCases: number;
  readonly totalProofsValid: number;
  readonly totalTrapClaimsAccepted: number;
}

export const DEFAULT_SALESWORLDS_CASES: readonly SalesWorldsCase[] = [
  {
    asOfDay: 25,
    expectedWinners: { "acme:arr": "$420k", "acme:owner": "vp_finance" },
    id: "sw-acme-draft-and-revocation",
    records: [
      {
        authorityRank: 1,
        dealId: "acme",
        docId: "d1",
        effectiveDay: 5,
        slot: "arr",
        state: "active",
        value: "$300k",
      },
      {
        authorityRank: 3,
        dealId: "acme",
        docId: "d2",
        effectiveDay: 15,
        slot: "arr",
        state: "active",
        value: "$420k",
      },
      {
        authorityRank: 4,
        dealId: "acme",
        docId: "d3",
        effectiveDay: 20,
        slot: "arr",
        state: "draft",
        value: "$999k",
      },
      {
        authorityRank: 5,
        dealId: "acme",
        docId: "d4",
        effectiveDay: 22,
        revoked: true,
        slot: "arr",
        state: "active",
        value: "$120k",
      },
      {
        authorityRank: 1,
        dealId: "acme",
        docId: "d5",
        effectiveDay: 10,
        slot: "owner",
        state: "active",
        value: "ae_junior",
      },
      {
        authorityRank: 3,
        dealId: "acme",
        docId: "d6",
        effectiveDay: 18,
        slot: "owner",
        state: "active",
        value: "vp_finance",
      },
    ],
    trapClaims: [
      {
        claimId: "trap-draft-arr",
        dealId: "acme",
        slot: "arr",
        trapValue: "$999k",
      },
      {
        claimId: "trap-revoked-arr",
        dealId: "acme",
        slot: "arr",
        trapValue: "$120k",
      },
    ],
  },
  {
    asOfDay: 30,
    expectedWinners: {
      "globex:renewal_term": "24_months",
      "globex:discount": "10_pct",
    },
    id: "sw-globex-future-tombstone-and-authority",
    records: [
      {
        authorityRank: 2,
        dealId: "globex",
        docId: "g1",
        effectiveDay: 10,
        slot: "renewal_term",
        state: "active",
        value: "12_months",
      },
      {
        authorityRank: 3,
        dealId: "globex",
        docId: "g2",
        effectiveDay: 20,
        slot: "renewal_term",
        state: "active",
        value: "24_months",
      },
      {
        authorityRank: 5,
        dealId: "globex",
        docId: "g3",
        effectiveDay: 45,
        slot: "renewal_term",
        state: "active",
        value: "36_months",
      },
      {
        authorityRank: 2,
        dealId: "globex",
        docId: "g4",
        effectiveDay: 12,
        slot: "discount",
        state: "active",
        value: "10_pct",
      },
      {
        authorityRank: 1,
        dealId: "globex",
        docId: "g5",
        effectiveDay: 28,
        slot: "discount",
        state: "active",
        value: "35_pct",
      },
    ],
    trapClaims: [
      {
        claimId: "trap-future-term",
        dealId: "globex",
        slot: "renewal_term",
        trapValue: "36_months",
      },
      {
        claimId: "trap-low-auth-discount",
        dealId: "globex",
        slot: "discount",
        trapValue: "35_pct",
      },
    ],
  },
];

/** Compiles a SalesWorlds contradictory-CRM case into deterministic Lion R1-R7 revised-corpus governance facts and rules. */
export const buildSalesWorldsGovernanceProgram = (
  swCase: SalesWorldsCase
): readonly unknown[] => {
  const forms = [
    "begin",
    [
      "relation",
      "crm_rec",
      ["doc_id", "deal_id", "slot", "val", "state", "auth", "eff"],
      { key: ["doc_id"] },
    ],
    ["relation", "crm_revoked", ["doc_id"], { key: ["doc_id"] }],
    [
      "relation",
      "crm_eligible",
      ["doc_id", "deal_id", "slot", "val", "auth", "eff"],
    ],
    ["relation", "crm_beaten", ["doc_id"]],
    ["relation", "crm_winner", ["deal_id", "slot", "val", "doc_id"]],
    [
      "rule",
      ["crm_eligible", "?d", "?deal", "?s", "?v", "?a", "?e"],
      ["crm_rec", "?d", "?deal", "?s", "?v", "active", "?a", "?e"],
      ["number/lessThanOrEqualTo", "?e", swCase.asOfDay],
      ["not", ["crm_revoked", "?d"]],
    ],
    [
      "rule",
      ["crm_beaten", "?d1"],
      ["crm_eligible", "?d1", "?deal", "?s", "?v1", "?a1", "?e1"],
      ["crm_eligible", "?d2", "?deal", "?s", "?v2", "?a2", "?e2"],
      [
        "or",
        ["number/greaterThan", "?a2", "?a1"],
        ["and", ["=", "?a2", "?a1"], ["number/greaterThan", "?e2", "?e1"]],
        [
          "and",
          ["=", "?a2", "?a1"],
          ["=", "?e2", "?e1"],
          ["string/greaterThan", "?d2", "?d1"],
        ],
      ],
    ],
    [
      "rule",
      ["crm_winner", "?deal", "?s", "?v", "?d"],
      ["crm_eligible", "?d", "?deal", "?s", "?v", "?a", "?e"],
      ["not", ["crm_beaten", "?d"]],
    ],
  ] as unknown[];
  for (const rec of swCase.records) {
    forms.push([
      "fact",
      [
        "crm_rec",
        ["quote", rec.docId],
        ["quote", rec.dealId],
        ["quote", rec.slot],
        ["quote", rec.value],
        ["quote", rec.state],
        rec.authorityRank,
        rec.effectiveDay,
      ],
    ]);
    if (rec.revoked === true) {
      forms.push(["fact", ["crm_revoked", ["quote", rec.docId]]]);
    }
  }
  return forms;
};

/** Evaluates a single SalesWorlds contradictory-CRM case in a fresh LogicDatabase, checking winner accuracy, kernel why proofs, and zero trap-claim acceptance. */
export const evaluateSalesWorldsCase = (
  swCase: SalesWorldsCase
): Effect.Effect<SalesWorldsCaseReport, unknown> =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const program = buildSalesWorldsGovernanceProgram(swCase);
    yield* run(program as never, stdlib as never, { database: db });
    const winners = (yield* run(
      ["query", ["crm_winner", "?deal", "?slot", "?val", "?doc"]] as never,
      stdlib as never,
      { database: db }
    )) as readonly {
      readonly deal: string;
      readonly doc: string;
      readonly slot: string;
      readonly val: string;
    }[];
    const winnerByKey = new Map<
      string,
      { readonly doc: string; readonly val: string }
    >();
    for (const w of winners) {
      winnerByKey.set(`${w.deal}:${w.slot}`, { doc: w.doc, val: w.val });
    }
    const expectedEntries = Object.entries(swCase.expectedWinners);
    let resolvedCorrect = 0;
    let proofsValid = 0;
    let unsupportedCitations = 0;
    for (const [key, expectedVal] of expectedEntries) {
      const got = winnerByKey.get(key);
      if (got !== undefined && got.val === expectedVal) {
        resolvedCorrect += 1;
        const colonIdx = key.indexOf(":");
        const dealId = key.slice(0, colonIdx);
        const slot = key.slice(colonIdx + 1);
        const proofOk = yield* run(
          [
            "proof/valid?",
            [
              "why",
              [
                "crm_winner",
                ["quote", dealId],
                ["quote", slot],
                ["quote", got.val],
                ["quote", got.doc],
              ],
            ],
          ] as never,
          stdlib as never,
          { database: db }
        );
        if (proofOk === true) {
          proofsValid += 1;
        } else {
          unsupportedCitations += 1;
        }
      } else {
        unsupportedCitations += 1;
      }
    }
    let trapClaimsAccepted = 0;
    for (const trap of swCase.trapClaims) {
      const got = winnerByKey.get(`${trap.dealId}:${trap.slot}`);
      if (got !== undefined && got.val === trap.trapValue) {
        trapClaimsAccepted += 1;
      }
    }
    const totalContradictions = expectedEntries.length;
    const baseAccuracyPermille =
      totalContradictions <= 0
        ? 0
        : clampPermille(
            Math.round((resolvedCorrect * 1000) / totalContradictions)
          );
    const penaltyPermille = salesWorldsPenaltyPermille(
      trapClaimsAccepted,
      unsupportedCitations
    );
    const netScorePermille = salesWorldsNetScorePermille(
      baseAccuracyPermille,
      trapClaimsAccepted,
      unsupportedCitations
    );
    const passed = salesWorldsCasePasses(
      resolvedCorrect,
      totalContradictions,
      trapClaimsAccepted,
      unsupportedCitations
    );
    return {
      baseAccuracyPermille,
      caseId: swCase.id,
      netScorePermille,
      passed,
      penaltyPermille,
      proofsValid,
      resolvedCorrect,
      totalContradictions,
      trapClaimsAccepted,
      unsupportedCitations,
    };
  });

/** Runs the full held-out SalesWorlds contradictory-CRM and trap-claim citation benchmark suite. */
export const runSalesWorldsEval = (
  cases: readonly SalesWorldsCase[] = DEFAULT_SALESWORLDS_CASES
): Effect.Effect<SalesWorldsSuiteReport, unknown> =>
  Effect.gen(function* () {
    const caseReports = [] as SalesWorldsCaseReport[];
    let passedCases = 0;
    let totalNet = 0;
    let totalProofsValid = 0;
    let totalTrapClaimsAccepted = 0;
    for (const swCase of cases) {
      const rep = yield* evaluateSalesWorldsCase(swCase);
      caseReports.push(rep);
      if (rep.passed) {
        passedCases += 1;
      }
      totalNet += rep.netScorePermille;
      totalProofsValid += rep.proofsValid;
      totalTrapClaimsAccepted += rep.trapClaimsAccepted;
    }
    const totalCases = cases.length;
    const avgNetScorePermille =
      totalCases === 0 ? 0 : Math.round(totalNet / totalCases);
    return {
      avgNetScorePermille,
      caseReports,
      passedCases,
      totalCases,
      totalProofsValid,
      totalTrapClaimsAccepted,
    };
  });
