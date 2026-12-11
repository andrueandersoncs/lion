/**
 * Cross-database URI references (`lion://<dbId>/<relation>/<key>[?branch=...&commit=...&tx=...&valid=...]`) and federated multi-database Datalog queries.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { viewDatabaseValidAt } from "@/logic/bitemporal";
import { LogicDatabase } from "@/logic/database";
import { dbApiError, viewDatabaseAsOf } from "@/logic/datomic";
import type { DistributedStore } from "@/logic/distributed";
import type { Tuple } from "@/logic/model";
import {
  hasRequiredRefSegments,
  isValidDbRefScheme,
} from "@/logic/reference-kernel";
import { safeStdlib } from "@/modules/index";
import type { EvaluationError } from "@/types/evaluation";

export interface CrossDbRef {
  readonly branch?: string;
  readonly commit?: string;
  readonly dbId: string;
  readonly key: string;
  readonly relation: string;
  readonly tx?: number;
  readonly validAt?: string;
}

export interface DatabaseRegistryEntry {
  readonly database?: LogicDatabase;
  readonly store?: DistributedStore;
}

export type DatabaseRegistry = Readonly<Record<string, DatabaseRegistryEntry>>;

export interface ResolvedCrossDbRef {
  readonly ref: CrossDbRef;
  readonly rows: readonly Tuple[];
}

export interface FederatedRelationSlice {
  /** Relation name exposed inside the composed federated query database. */
  readonly alias?: string;
  readonly branch?: string;
  readonly commit?: string;
  readonly dbId: string;
  readonly relation: string;
  readonly tx?: number;
  readonly validAt?: string;
}

/** Formats a canonical `lion://` cross-database URI. */
export const formatCrossDbRef = (ref: CrossDbRef): string => {
  const base = `lion://${encodeURIComponent(ref.dbId)}/${encodeURIComponent(ref.relation)}/${encodeURIComponent(ref.key)}`;
  const params: string[] = [];
  if (ref.branch !== undefined) {
    params.push(`branch=${encodeURIComponent(ref.branch)}`);
  }
  if (ref.commit !== undefined) {
    params.push(`commit=${encodeURIComponent(ref.commit)}`);
  }
  if (ref.tx !== undefined) {
    params.push(`tx=${encodeURIComponent(String(ref.tx))}`);
  }
  if (ref.validAt !== undefined) {
    params.push(`valid=${encodeURIComponent(ref.validAt)}`);
  }
  return params.length === 0 ? base : `${base}?${params.join("&")}`;
};

const safeDecodeUri = (segment: string): Effect.Effect<string, LogicError> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(decodeURIComponent(segment));
    } catch {
      return dbApiError("ref/parse", "malformed URI encoding", segment);
    }
  });

const parseQueryString = (
  query: string
): Effect.Effect<Readonly<Record<string, string>>, LogicError> =>
  Effect.gen(function* () {
    const out: Record<string, string> = {};
    if (query === "") {
      return out;
    }
    for (const part of query.split("&")) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        const k = yield* safeDecodeUri(part.slice(0, eq));
        const v = yield* safeDecodeUri(part.slice(eq + 1));
        out[k] = v;
      }
    }
    return out;
  });

/** Parses and validates a `lion://<dbId>/<relation>/<key>[?branch=...&commit=...&tx=...&valid=...]` URI. */
export const parseCrossDbRef = (
  uri: string
): Effect.Effect<CrossDbRef, LogicError> =>
  Effect.gen(function* () {
    const schemeSep = uri.indexOf("://");
    if (schemeSep <= 0) {
      return yield* dbApiError("ref/parse", "missing scheme", uri);
    }
    const scheme = uri.slice(0, schemeSep);
    if (!isValidDbRefScheme(scheme)) {
      return yield* dbApiError("ref/parse", "invalid scheme", scheme);
    }
    const rest = uri.slice(schemeSep + 3);
    const qIdx = rest.indexOf("?");
    const pathPart = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
    const queryPart = qIdx >= 0 ? rest.slice(qIdx + 1) : "";
    const segments = pathPart.split("/");
    if (segments.length !== 3) {
      return yield* dbApiError("ref/parse", "expected dbId/relation/key", uri);
    }
    const dbId = yield* safeDecodeUri(segments[0] as string);
    const relation = yield* safeDecodeUri(segments[1] as string);
    const key = yield* safeDecodeUri(segments[2] as string);
    if (!hasRequiredRefSegments(dbId.length, relation.length, key.length)) {
      return yield* dbApiError("ref/parse", "empty URI segment", uri);
    }
    const q = yield* parseQueryString(queryPart);
    let tx: number | undefined;
    if (q.tx !== undefined) {
      const parsedTx = Number(q.tx);
      if (!Number.isInteger(parsedTx)) {
        return yield* dbApiError("ref/parse", "invalid tx param", q.tx);
      }
      tx = parsedTx;
    }
    return {
      ...(q.branch === undefined ? {} : { branch: q.branch }),
      ...(q.commit === undefined ? {} : { commit: q.commit }),
      dbId,
      key,
      relation,
      ...(tx === undefined ? {} : { tx }),
      ...(q.valid === undefined ? {} : { validAt: q.valid }),
    };
  });

const loadTargetDatabase = (
  entry: DatabaseRegistryEntry,
  target: {
    readonly branch?: string;
    readonly commit?: string;
    readonly tx?: number;
    readonly validAt?: string;
  },
  environment: Record<string, unknown>
): Effect.Effect<LogicDatabase, EvaluationError> =>
  Effect.gen(function* () {
    let db: LogicDatabase;
    if (entry.store !== undefined) {
      const ref = target.commit ?? target.branch ?? "main";
      db = yield* entry.store.branchAsDb(ref, environment);
    } else if (entry.database === undefined) {
      return yield* dbApiError(
        "ref/resolve",
        "empty registry entry",
        "missing database or store"
      );
    } else {
      db = entry.database;
    }
    if (target.tx !== undefined) {
      db = viewDatabaseAsOf(db, target.tx);
    }
    if (target.validAt !== undefined) {
      db = yield* viewDatabaseValidAt(db, target.validAt);
    }
    return db;
  });

/** Resolves a `CrossDbRef` (or URI string) against `registry`, honoring optional `branch`, `commit`, `tx` (`as-of`), and `valid` (`valid-at`) views. */
export const resolveCrossDbRef = (
  refOrUri: CrossDbRef | string,
  registry: DatabaseRegistry,
  environment: Record<string, unknown> = safeStdlib
): Effect.Effect<ResolvedCrossDbRef, EvaluationError> =>
  Effect.gen(function* () {
    const ref =
      typeof refOrUri === "string"
        ? yield* parseCrossDbRef(refOrUri)
        : refOrUri;
    const entry = registry[ref.dbId];
    if (entry === undefined) {
      return yield* dbApiError("ref/resolve", "unknown database", ref.dbId);
    }
    const db = yield* loadTargetDatabase(entry, ref, environment);
    const rel = db.relations.get(ref.relation);
    const rows = db.facts.get(ref.relation);
    if (rel === undefined || rows === undefined) {
      return { ref, rows: [] };
    }
    const keyCol = rel.key?.[0] ?? 0;
    const numKey = Number(ref.key);
    const matched = [...rows.lookup([keyCol], [ref.key])];
    if (
      matched.length === 0 &&
      !Number.isNaN(numKey) &&
      String(numKey) === ref.key
    ) {
      return { ref, rows: [...rows.lookup([keyCol], [numKey])] };
    }
    return { ref, rows: matched };
  });

/** Executes a federated Lion query/program across multiple databases in `registry` by projecting requested relation slices into a unified read-only `LogicDatabase` where full Lion `query`/`rule`/`why`/`proof/prove` work natively. */
export const queryAcrossDatabases = (
  registry: DatabaseRegistry,
  slices: readonly FederatedRelationSlice[],
  program: unknown,
  environment: Record<string, unknown> = safeStdlib
): Effect.Effect<unknown, EvaluationError> =>
  Effect.gen(function* () {
    const composed = new LogicDatabase();
    for (const slice of slices) {
      const entry = registry[slice.dbId];
      if (entry === undefined) {
        return yield* dbApiError(
          "ref/federate",
          "unknown database",
          slice.dbId
        );
      }
      const srcDb = yield* loadTargetDatabase(entry, slice, environment);
      const srcRel = srcDb.relations.get(slice.relation);
      const srcRows = srcDb.facts.get(slice.relation);
      if (srcRel === undefined) {
        return yield* dbApiError(
          "ref/federate",
          "unknown relation",
          `${slice.dbId}/${slice.relation}`
        );
      }
      const targetName = slice.alias ?? `${slice.dbId}_${slice.relation}`;
      yield* run(["relation", targetName, [...srcRel.columns]], environment, {
        database: composed,
      });
      if (srcRows !== undefined && srcRows.size > 0) {
        const targetRows = composed.facts.get(targetName);
        if (targetRows !== undefined) {
          for (const tuple of srcRows.values()) {
            targetRows.add(tuple);
          }
          composed.revision += 1;
          composed.model = undefined;
        }
      }
    }
    return yield* run(program, environment, { database: composed });
  });
