/**
 * Live Lion Datalog User Intent Fact Database with secret redaction,
 * polarity supersession tracking, non-vacuous coverage proofs, and snapshots.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import {
  type ExecutionLimits,
  evalLion,
  type FactoryDatabase,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
  quoteFactTuple,
  whyDb,
} from "./lion-runtime.ts";
import { DEFAULT_FACTORY_LIMITS } from "./ofs-loader.ts";
import {
  intentProjection,
  readRevision,
  validateProjectText,
  writeIntents,
} from "./project.ts";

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
  readonly database: FactoryDatabase;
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

const INTENT_PROOFS_PATH = join(
  import.meta.dirname,
  "lion",
  "intent-proofs.json"
);

const shortHash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

/** Opens a live Lion Intent Fact Database (optionally preloaded from an existing Lion snapshot file). */
export const openIntentDatabase = (
  snapshotPath?: string,
  options?: { readonly limits?: ExecutionLimits }
): Promise<IntentDatabaseHandle> =>
  Promise.resolve().then(() => {
    const limits = options?.limits ?? DEFAULT_FACTORY_LIMITS;
    let revision =
      snapshotPath === undefined ? undefined : readRevision(snapshotPath);
    const database = loadFactoryDb(intentProjection(revision), { limits });

    const topicHistory = new Map<
      string,
      {
        readonly id: string;
        readonly polarity: IntentPolarity;
        readonly rev: number;
      }
    >();

    if (revision !== undefined) {
      const existingActive = queryDb(
        database,
        ["active_intent", "?id", "?topic", "?scope", "?pol", "?stmt", "?conf"],
        { limits }
      ) as readonly {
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
        const fact = quoteFactExpr([
          "intent_supersedes",
          `operator:disable:${shortHash(`${intentId}|${Date.now()}`)}`,
          intentId,
          reason,
        ]);
        await evalLion(fact, { database, limits });
      },
      explain: (goal) =>
        Promise.resolve(
          whyDb(database, Array.isArray(goal) ? quoteFactTuple(goal) : goal, {
            limits,
          })
        ),
      queryIntents: (goal) =>
        Promise.resolve(queryDb(database, goal, { limits })),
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
        if (!secretFlagged) {
          validateProjectText(revision, [["goal", id, safeStatement]]);
        }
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
        const stmts = facts.map((f) => quoteFactExpr(f as readonly unknown[]));
        await evalLion(["begin", ...stmts], { database, limits });
        return id;
      },
      restoreIntent: async (intentId) => {
        const edges = queryDb(
          database,
          ["intent_supersedes", "?newer", ["quote", intentId], "?reason"],
          { limits }
        ) as readonly { newer: string; reason: string }[];
        if (edges.length === 0) {
          return;
        }
        const retractions = edges.map((e) => [
          "retract",
          ...quoteFactTuple(["intent_supersedes", e.newer, intentId, e.reason]),
        ]);
        await evalLion(["begin", ...retractions], { database, limits });
      },
      saveToFile: (filePath) => {
        revision = writeIntents(filePath, revision, database);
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
  });
