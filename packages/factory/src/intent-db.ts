/**
 * Live Lion Datalog User Intent Fact Database with secret redaction,
 * polarity supersession tracking, non-vacuous coverage proofs, and snapshots.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  evalLion,
  formatSnapshot,
  type LogicDatabase,
  loadDatabase,
  query,
  why,
} from "@lionlang/core";
import type { ExecutionLimits } from "@lionlang/core/evaluation";
import { completeEvidence, intentRequirements } from "./evidence.ts";
import type {
  AgentSessionMeta,
  ExtractedIntentCandidate,
} from "./intent-extract.ts";
import {
  type IntentPolarity,
  intentConfidenceBps,
  isSecretBearingText,
  shouldSupersedeIntent,
} from "./intent-kernel.ts";
import { DEFAULT_FACTORY_LIMITS, quoteFactTuple } from "./ofs-loader.ts";

export {
  type AgentSessionMeta,
  type ExtractedIntentCandidate,
  extractIntentsFromDecisionMarkdown,
  extractIntentsFromJsonl,
  scanLocalAgentTranscripts,
} from "./intent-extract.ts";

export interface IntentProofObligation {
  readonly name: string;
  readonly proved: boolean;
  readonly vacuous: boolean;
  readonly valid: boolean;
}

export interface IntentVerificationReport {
  readonly conflicts: readonly {
    readonly id1: string;
    readonly id2: string;
    readonly topic: string;
  }[];
  readonly missingEvidence: readonly {
    readonly id: string;
    readonly topic: string;
  }[];
  readonly obligations: readonly IntentProofObligation[];
  readonly ok: boolean;
  readonly uncovered: readonly {
    readonly id: string;
    readonly statement: string;
    readonly topic: string;
  }[];
}

export interface IntentDatabaseHandle {
  readonly database: LogicDatabase;
  readonly disableIntent: (intentId: string, reason?: string) => Promise<void>;
  readonly explain: (goal: unknown) => Promise<unknown>;
  readonly queryIntents: (
    goal: unknown
  ) => Promise<readonly Record<string, unknown>[]>;
  readonly recordIntent: (
    session: AgentSessionMeta,
    candidate: ExtractedIntentCandidate,
    satisfiedBy?: { readonly mechanism: string; readonly ruleId: string }
  ) => Promise<string>;
  readonly restoreIntent: (intentId: string) => Promise<void>;
  readonly saveToFile: (filePath: string) => void;
  readonly verify: () => Promise<IntentVerificationReport>;
}

const INTENT_RULES_PATH = join(
  import.meta.dirname,
  "lion",
  "intent-rules.json"
);
const INTENT_PROOFS_PATH = join(
  import.meta.dirname,
  "lion",
  "intent-proofs.json"
);

const shortHash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

/** Opens a live Lion Intent Fact Database (optionally preloaded from an existing Lion snapshot file). */
export const openIntentDatabase = async (
  snapshotPath?: string,
  options?: { readonly limits?: ExecutionLimits }
): Promise<IntentDatabaseHandle> => {
  const limits = options?.limits ?? DEFAULT_FACTORY_LIMITS;
  const rulesProgram = JSON.parse(
    readFileSync(INTENT_RULES_PATH, "utf8")
  ) as unknown;
  const database: LogicDatabase =
    snapshotPath !== undefined && existsSync(snapshotPath)
      ? await loadDatabase(
          JSON.parse(readFileSync(snapshotPath, "utf8")) as unknown,
          { limits }
        )
      : await loadDatabase(rulesProgram, { limits });

  const topicHistory = new Map<
    string,
    {
      readonly id: string;
      readonly polarity: IntentPolarity;
      readonly rev: number;
    }
  >();

  if (snapshotPath !== undefined && existsSync(snapshotPath)) {
    const existingActive = (await query(
      database,
      ["active_intent", "?id", "?topic", "?scope", "?pol", "?stmt", "?conf"],
      undefined,
      { limits }
    )) as readonly {
      readonly id: string;
      readonly pol: IntentPolarity;
      readonly topic: string;
    }[];
    for (const row of existingActive) {
      topicHistory.set(row.topic, {
        id: row.id,
        polarity: row.pol,
        rev: 0,
      });
    }
  }

  return {
    database,
    disableIntent: async (intentId, reason = "Disabled by operator") => {
      const fact = quoteFactTuple([
        "intent_supersedes",
        `operator:disable:${shortHash(`${intentId}|${Date.now()}`)}`,
        intentId,
        reason,
      ]);
      await evalLion(["fact", fact], { database, limits });
    },
    explain: (goal) => why(database, goal, { limits }),
    queryIntents: async (goal) =>
      (await query(database, goal, undefined, { limits })) as readonly Record<
        string,
        unknown
      >[],
    recordIntent: async (session, candidate, satisfiedBy) => {
      const secretFlagged =
        isSecretBearingText(candidate.statement) ||
        isSecretBearingText(candidate.excerpt);
      const safeStatement = secretFlagged
        ? "[REDACTED_SECRET]"
        : candidate.statement;
      const safeExcerpt = secretFlagged
        ? "[REDACTED_SECRET]"
        : candidate.excerpt;
      const id = `intent_${shortHash(`${candidate.topic}|${candidate.polarity}|${safeStatement}`)}`;
      const conf = intentConfidenceBps(candidate.sourceKind, 1);
      const facts: unknown[] = [
        [
          "agent_session",
          session.sessionId,
          session.sourceTool,
          session.startedAt,
          session.cwd,
          session.gitBranch,
          session.sourcePath,
        ],
        [
          "intent_record",
          id,
          session.sessionId,
          candidate.topic,
          candidate.scope,
          candidate.polarity,
          safeStatement,
          candidate.sourceKind,
          conf,
          candidate.recordedAt,
          secretFlagged,
        ],
        [
          "intent_evidence",
          id,
          candidate.sourceFile,
          candidate.locator,
          safeExcerpt,
        ],
      ];
      for (const tag of candidate.tags) {
        facts.push(["intent_tag", id, tag]);
      }
      if (candidate.component !== undefined) {
        facts.push(["intent_applies_to", id, candidate.component]);
      }
      if (satisfiedBy !== undefined) {
        facts.push([
          "factory_rule_satisfies",
          satisfiedBy.ruleId,
          id,
          satisfiedBy.mechanism,
        ]);
      }
      const prev = topicHistory.get(candidate.topic);
      if (
        prev !== undefined &&
        prev.id !== id &&
        shouldSupersedeIntent(
          prev.rev,
          candidate.revision,
          true,
          (prev.polarity === "must" && candidate.polarity === "must_not") ||
            (prev.polarity === "must_not" && candidate.polarity === "must")
        )
      ) {
        facts.push([
          "intent_supersedes",
          id,
          prev.id,
          "newer directive supersedes conflicting polarity",
        ]);
      }
      topicHistory.set(candidate.topic, {
        id,
        polarity: candidate.polarity,
        rev: candidate.revision,
      });
      const quoted = facts.map((f) => quoteFactTuple(f as readonly unknown[]));
      await evalLion(["fact", ...quoted], { database, limits });
      return id;
    },
    restoreIntent: async (intentId) => {
      const edges = (await query(
        database,
        ["intent_supersedes", "?newer", intentId, "?reason"],
        undefined,
        { limits }
      )) as readonly { newer: string; reason: string }[];
      if (edges.length === 0) {
        return;
      }
      const retractions = edges.map((e) =>
        quoteFactTuple(["intent_supersedes", e.newer, intentId, e.reason])
      );
      await evalLion(["retract", ...retractions], { database, limits });
    },
    saveToFile: (filePath) => {
      writeFileSync(filePath, `${formatSnapshot(database)}\n`, "utf8");
    },
    verify: async () => {
      const proofsProgram = JSON.parse(
        readFileSync(INTENT_PROOFS_PATH, "utf8")
      ) as unknown;
      const raw = (await evalLion(proofsProgram, { database, limits })) as {
        readonly conflicts: readonly {
          readonly id1: string;
          readonly id2: string;
          readonly topic: string;
        }[];
        readonly missingEvidence: readonly {
          readonly id: string;
          readonly topic: string;
        }[];
        readonly obligations: readonly IntentProofObligation[];
        readonly uncovered: readonly {
          readonly id: string;
          readonly statement: string;
          readonly topic: string;
        }[];
      };
      const ok =
        completeEvidence(intentRequirements, raw.obligations) &&
        raw.conflicts.length === 0 &&
        raw.missingEvidence.length === 0 &&
        raw.uncovered.length === 0;
      return { ...raw, ok };
    },
  };
};
