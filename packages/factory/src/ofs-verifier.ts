/**
 * Open Factory Spec verifier, non-vacuous formal prover, counterfactual semantic PR
 * blast-radius differ (assuming + computeZSetDelta), and Ed25519 ProofEnvelope attester.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analyzeCalm,
  type CalmAnalysis,
  evalLion,
  type LogicDatabase,
  query,
  why,
  type ZSetDeltaReport,
  zsetDelta,
} from "@lionlang/core";
import type { ExecutionLimits } from "@lionlang/core/evaluation";
import {
  createProofEnvelope,
  type ProofEnvelope,
  type SigningKeyPair,
  verifyProofEnvelope,
} from "@lionlang/core/logic";
import { Effect } from "effect";
import { completeEvidence, factoryRequirements } from "./evidence.ts";
import {
  collectFactoryFacts,
  DEFAULT_FACTORY_LIMITS,
  loadFactoryDatabase,
  quoteFactTuple,
} from "./ofs-loader.ts";

export interface OfsViolation {
  readonly code: string;
  readonly detail: string;
  readonly subject: string;
}

export interface ProofObligationReport {
  readonly applicable: boolean;
  readonly name: string;
  readonly proved: boolean;
  readonly vacuous: boolean;
  readonly valid: boolean;
}

export interface OfsVerificationReport {
  readonly calm: CalmAnalysis;
  readonly envelope?: ProofEnvelope;
  readonly loopStages: readonly {
    readonly comp: unknown;
    readonly stage: string;
  }[];
  readonly obligations: readonly ProofObligationReport[];
  readonly ok: boolean;
  readonly rootDir: string;
  readonly violations: readonly OfsViolation[];
}

export interface OfsSemanticDiffReport {
  readonly baselineDir: string;
  readonly calm: CalmAnalysis;
  readonly candidateDir: string;
  readonly delta: ZSetDeltaReport;
  readonly gainedViolations: readonly OfsViolation[];
  readonly lostViolations: readonly OfsViolation[];
  readonly secretPermissionChanges: readonly {
    readonly secret: string;
    readonly weight: 1 | -1;
    readonly worker: string;
  }[];
}

const OFS_PROOFS_PATH = join(import.meta.dirname, "lion", "ofs-proofs.json");

const TRACKED_DIFF_RELATIONS: readonly string[] = [
  "ofs_violation",
  "effective_worker_model",
  "effective_worker_acp",
  "effective_worker_runner",
  "effective_worker_secret",
  "effective_worker_skill",
  "effective_scorer_model",
  "effective_automation_repo",
  "stage_dominator",
  "scope_reaches_end",
];

/** Verifies an Open Factory Spec directory tree and returns both the verified report and live LogicDatabase. */
export const verifyFactoryTreeWithDatabase = (
  rootDir: string,
  options?: {
    readonly keyPair?: SigningKeyPair;
    readonly limits?: ExecutionLimits;
  }
): Promise<{
  readonly database: LogicDatabase;
  readonly report: OfsVerificationReport;
}> => {
  return verifyLoaded(rootDir, options);
};
// Only the on-disk entry point accepts a signing key.
export const verifyOverlay = async (
  rootDir: string,
  overlay: Record<string, unknown>
) => (await verifyLoaded(rootDir, {}, overlay)).report;
const verifyLoaded = async (
  rootDir: string,
  options?: {
    readonly keyPair?: SigningKeyPair;
    readonly limits?: ExecutionLimits;
  },
  overlay?: Record<string, unknown>
) => {
  const limits = options?.limits ?? DEFAULT_FACTORY_LIMITS;
  const { database, facts } = await loadFactoryDatabase(rootDir, {
    limits,
    ...(overlay ? { overlay } : {}),
  });
  const proofsProgram = JSON.parse(
    readFileSync(OFS_PROOFS_PATH, "utf8")
  ) as unknown;
  const rawResult = (await evalLion(proofsProgram, { database, limits })) as {
    readonly loopStages: readonly {
      readonly comp: unknown;
      readonly stage: string;
    }[];
    readonly obligations: readonly ProofObligationReport[];
    readonly violations: readonly OfsViolation[];
  };
  const calm = analyzeCalm(database);
  const allValid = completeEvidence(
    factoryRequirements,
    rawResult.obligations,
    facts
  );
  const ok = rawResult.violations.length === 0 && allValid;
  let envelope: ProofEnvelope | undefined;
  if (options?.keyPair !== undefined) {
    envelope = await Effect.runPromise(
      createProofEnvelope({
        claim: ["ofs/verified", rootDir, ok],
        database,
        issuer: "@lionlang/factory",
        keyPair: options.keyPair,
        query: ["not", ["ofs_violation", "?c", "?s", "?d"]],
        result: {
          obligations: rawResult.obligations,
          ok,
          violationCount: rawResult.violations.length,
        },
      })
    );
  }
  return {
    database,
    report: {
      calm,
      ...(envelope === undefined ? {} : { envelope }),
      loopStages: rawResult.loopStages,
      obligations: rawResult.obligations,
      ok,
      rootDir,
      violations: rawResult.violations,
    },
  };
};

/** Verifies an Open Factory Spec directory tree using Lion Datalog, graph/dominators, and non-vacuous formal proofs. */
export const verifyFactoryTree = async (
  rootDir: string,
  options?: {
    readonly keyPair?: SigningKeyPair;
    readonly limits?: ExecutionLimits;
  }
): Promise<OfsVerificationReport> =>
  (await verifyFactoryTreeWithDatabase(rootDir, options)).report;

/** Explains why a derived fact holds or fails in a loaded OFS factory (positive & negative why provenance). */
export const explainFactoryFact = async (
  rootDir: string,
  goal: unknown
): Promise<unknown> => {
  const { database } = await loadFactoryDatabase(rootDir);
  return why(database, goal);
};

/** Queries any OFS base or derived relation (e.g., effective_worker_secret, stage_dominator) in a Factory tree. */
export const queryFactory = async (
  rootDir: string,
  goal: unknown
): Promise<readonly Record<string, unknown>[]> => {
  const { database } = await loadFactoryDatabase(rootDir);
  return (await query(database, goal)) as readonly Record<string, unknown>[];
};

/** Computes a counterfactual semantic blast-radius diff between two Open Factory Spec trees via computeZSetDelta. */
export const diffFactoryTrees = async (
  baselineDir: string,
  candidateDir: string
): Promise<OfsSemanticDiffReport> => {
  const baseline = await loadFactoryDatabase(baselineDir);
  const candidate = collectFactoryFacts(candidateDir);
  const baseFactKeys = new Set(baseline.facts.map((f) => JSON.stringify(f)));
  const candFactKeys = new Set(candidate.facts.map((f) => JSON.stringify(f)));
  const retractions = baseline.facts
    .filter((f) => !candFactKeys.has(JSON.stringify(f)))
    .map((f) => ["retract", quoteFactTuple(f as readonly unknown[])]);
  const assertions = candidate.facts
    .filter((f) => !baseFactKeys.has(JSON.stringify(f)))
    .map((f) => quoteFactTuple(f as readonly unknown[]));
  const candidateChanges: unknown[] = ["begin", ...retractions];
  if (assertions.length > 0) {
    candidateChanges.push(["fact", ...assertions]);
  }
  const delta = await zsetDelta(baseline.database, candidateChanges, {
    explain: true,
    relations: TRACKED_DIFF_RELATIONS,
  });
  const gainedViolations: OfsViolation[] = [];
  const lostViolations: OfsViolation[] = [];
  const secretPermissionChanges: {
    readonly secret: string;
    readonly weight: 1 | -1;
    readonly worker: string;
  }[] = [];
  for (const entry of delta.entries) {
    if (entry.relation === "ofs_violation") {
      const v: OfsViolation = {
        code: String(entry.tuple[0] ?? ""),
        detail: String(entry.tuple[2] ?? ""),
        subject: String(entry.tuple[1] ?? ""),
      };
      if (entry.weight === 1) {
        gainedViolations.push(v);
      } else {
        lostViolations.push(v);
      }
    } else if (entry.relation === "effective_worker_secret") {
      secretPermissionChanges.push({
        secret: String(entry.tuple[1] ?? ""),
        weight: entry.weight,
        worker: String(entry.tuple[0] ?? ""),
      });
    }
  }
  return {
    baselineDir,
    calm: analyzeCalm(baseline.database),
    candidateDir,
    delta,
    gainedViolations,
    lostViolations,
    secretPermissionChanges,
  };
};

/** Verifies an Ed25519-signed factory ProofEnvelope offline. */
export const verifyFactoryEnvelope = (envelope: ProofEnvelope) =>
  Effect.runPromise(verifyProofEnvelope(envelope));
