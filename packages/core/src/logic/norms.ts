/**
 * Idempotent SHA-256 checksummed schema & data migration norms (`ensureNorms`) tracked in `_lion_norms`.
 */

import { Effect } from "effect";
import { run } from "@/evaluation/evaluate";
import type { LogicDatabase } from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import { canonicalSortedJson } from "@/logic/envelope";
import { safeStdlib } from "@/modules/index";
import { sha256Utf8 } from "@/modules/lib/encoding";
import type { EvaluationError } from "@/types/evaluation";

export interface MigrationNorm {
  readonly description?: string;
  readonly id: string;
  /** Lion program executed once idempotently (e.g. `["begin", ["relation", ...], ...]`). */
  readonly program: unknown;
}

export interface EnsureNormsReport {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
  readonly total: number;
}

const NORMS_RELATION = "_lion_norms";

const normChecksum = (norm: MigrationNorm): string =>
  sha256Utf8(canonicalSortedJson({ id: norm.id, program: norm.program }));

/** Idempotently applies ordered migration norms to `database`, recording SHA-256 checksums in `_lion_norms` and failing closed if a previously applied norm's checksum changed. */
export const ensureNorms = (
  database: LogicDatabase,
  norms: readonly MigrationNorm[],
  environment: Record<string, unknown> = safeStdlib
): Effect.Effect<EnsureNormsReport, EvaluationError> =>
  Effect.gen(function* () {
    if (!database.relations.has(NORMS_RELATION)) {
      yield* run(
        [
          "relation",
          NORMS_RELATION,
          ["id", "checksum", "applied_at_ms"],
          { key: ["id"] },
        ],
        environment,
        { database }
      );
    }
    const applied: string[] = [];
    const skipped: string[] = [];
    const existingRows = database.facts.get(NORMS_RELATION);
    for (const norm of norms) {
      const digest = normChecksum(norm);
      const found =
        existingRows === undefined
          ? []
          : [...existingRows.lookup([0], [norm.id])];
      if (found.length > 0) {
        const storedDigest = (found[0] as readonly unknown[])[1];
        if (storedDigest !== digest) {
          return yield* dbApiError(
            "norms/ensure",
            "checksum mismatch",
            `${norm.id}: expected ${String(storedDigest)}, got ${digest}`
          );
        }
        skipped.push(norm.id);
        continue;
      }
      yield* run(norm.program, environment, { database });
      yield* run(
        [
          "fact",
          [NORMS_RELATION, ["quote", norm.id], ["quote", digest], Date.now()],
        ],
        environment,
        { database }
      );
      applied.push(norm.id);
    }
    return { applied, skipped, total: norms.length };
  });
