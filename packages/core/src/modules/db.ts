/**
 * Lion standard library `db/*` module: declarative `pull`/`pull-many` (base + derived), reified transaction log/history (`tx-log`, `tx-range`, `tx-data`, `history`, `history-view`), bitemporal views (`as-of`, `since`, `valid-at`, `valid-between`, `valid-during`), composable filtered views (`filter`), and excision audit records (`excisions`).
 */

import { Effect } from "effect";
import { takes, WaitingError } from "@/errors/evaluation";
import { isWriting } from "@/evaluation/asking";
import { madeNow } from "@/evaluation/environment";
import { call } from "@/evaluation/special-forms/function";
import {
  resolveTxCutoff,
  type TimePointInput,
  viewDatabaseHistory,
  viewDatabaseValidAt,
  viewDatabaseValidBetween,
  viewDatabaseValidDuring,
} from "@/logic/bitemporal";
import {
  askDatabase,
  type LogicDatabase,
  reading,
  relationValue,
} from "@/logic/database";
import {
  type DescribeRelationOptions,
  dbApiError,
  describeRelation,
  filterDatabase,
  historyOf,
  pullFromDatabase,
  pullManyFromDatabase,
  txDataOf,
  txRangeOf,
  viewDatabaseAsOf,
  viewDatabaseSince,
} from "@/logic/datomic";
import { ensure } from "@/logic/model";
import { discoverForeignKeys } from "@/logic/ontology";
import { type LogicValue, lambdaInfo, relationOf, show } from "@/logic/terms";
import { LionAskerService } from "@/services/asker";
import { LionDatabaseService } from "@/services/database";

const resolveRelationName = (value: unknown): string | undefined =>
  typeof value === "string" ? value : relationOf(value)?.name;

const isIntegerNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

const isTimeCutoff = (value: unknown): value is TimePointInput =>
  isIntegerNumber(value) || typeof value === "string" || value instanceof Date;

const runInView = (
  view: LogicDatabase,
  thunk: unknown,
  args: readonly unknown[] = []
) =>
  call(thunk, ...args).pipe(
    Effect.provideService(LionDatabaseService, view),
    Effect.provideService(LionAskerService, {
      answer: (question) => askDatabase(view, question as LogicValue),
      since: madeNow(),
    })
  );

const collectTargetsForRef = (
  db: LogicDatabase,
  curRelName: string,
  refName: string,
  fks: ReturnType<typeof discoverForeignKeys>
): Set<string> => {
  const rawTarget = refName.startsWith("_") ? refName.slice(1) : refName;
  const targets = new Set<string>([rawTarget]);
  const directRef = db.relations.get(curRelName)?.references?.[rawTarget];
  if (directRef !== undefined) {
    targets.add(directRef[0]);
  }
  const bridgeRel = db.relations.get(rawTarget);
  if (bridgeRel?.references !== undefined && bridgeRel.columns.length === 2) {
    for (const refPair of Object.values(bridgeRel.references)) {
      if (refPair[0] !== curRelName) {
        targets.add(refPair[0]);
      }
    }
  }
  for (const edge of fks) {
    if (
      edge.from === curRelName &&
      (edge.fromColumn === rawTarget || edge.to === rawTarget)
    ) {
      targets.add(edge.to);
    } else if (edge.to === curRelName && edge.from === rawTarget) {
      targets.add(edge.from);
    }
  }
  return targets;
};

const resolvePatternTargetNames = (
  db: LogicDatabase,
  curRelName: string,
  pattern: readonly unknown[],
  out: Set<string>,
  fks: ReturnType<typeof discoverForeignKeys>
): void => {
  for (const item of pattern) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const spec = item as Readonly<Record<string, unknown>>;
    const pairs: [string, unknown][] =
      typeof spec.ref === "string"
        ? [[spec.ref, spec.pattern]]
        : Object.entries(spec).filter(
            ([k, v]) =>
              k !== "attr" && k !== "as" && k !== "default" && Array.isArray(v)
          );
    for (const [refName, subPattern] of pairs) {
      for (const target of collectTargetsForRef(db, curRelName, refName, fks)) {
        out.add(target);
        if (Array.isArray(subPattern)) {
          resolvePatternTargetNames(db, target, subPattern, out, fks);
        }
      }
    }
  }
};

const ensureDerivedForPull = (
  db: LogicDatabase,
  targetName: string,
  pattern: readonly unknown[]
) => {
  if (db.rules.length === 0) {
    return Effect.void;
  }
  const heads = new Set(db.rules.map((r) => r.head.relation.name));
  const wanted = new Set<string>([targetName]);
  resolvePatternTargetNames(
    db,
    targetName,
    pattern,
    wanted,
    discoverForeignKeys(db)
  );
  const rels = [...wanted]
    .filter(
      (name) => heads.has(name) && db.model?.state.get(name) !== "running"
    )
    .map((name) => db.relations.get(name))
    .filter((r): r is NonNullable<typeof r> => r !== undefined);
  if (rels.length === 0) {
    return Effect.void;
  }
  return reading(db, (model) =>
    Effect.forEach(rels, (rel) => ensure(model, rel), { discard: true })
  );
};

/** Database views, declarative pull projections, reified transaction history, bitemporal valid-time views, and excision audit records. */
export const module = {
  "as-of": takes(
    2,
    (txCutoff: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!isTimeCutoff(txCutoff)) {
          return yield* dbApiError("db/as-of", "tx id", show(txCutoff));
        }
        const db = yield* LionDatabaseService;
        const resolved = yield* resolveTxCutoff(db, txCutoff);
        return yield* runInView(viewDatabaseAsOf(db, resolved), thunk);
      }),
    "txIdOrTime, thunk"
  ),
  describe: takes(
    [0, 2],
    (relationOrOpts?: unknown, maybeOpts?: unknown) =>
      Effect.gen(function* () {
        let relName: string | undefined;
        let rawOpts: unknown;
        if (relationOrOpts !== undefined) {
          if (
            typeof relationOrOpts === "object" &&
            relationOrOpts !== null &&
            resolveRelationName(relationOrOpts) === undefined
          ) {
            rawOpts = relationOrOpts;
          } else {
            const resolved = resolveRelationName(relationOrOpts);
            if (resolved === undefined) {
              return yield* dbApiError(
                "db/describe",
                "target",
                show(relationOrOpts)
              );
            }
            relName = resolved;
            rawOpts = maybeOpts;
          }
        }
        const opts =
          typeof rawOpts === "object" && rawOpts !== null
            ? (rawOpts as DescribeRelationOptions)
            : {};
        if (yield* isWriting) {
          return yield* new WaitingError({ value: null });
        }
        const db = yield* LionDatabaseService;
        return yield* describeRelation(db, relName, opts);
      }),
    "[relation, opts]"
  ),
  excisions: takes(
    0,
    () => Effect.map(LionDatabaseService, (db) => [...db.excisions]),
    "no arguments"
  ),
  filter: takes(
    2,
    (predicate: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        const db = yield* LionDatabaseService;
        const view = yield* filterDatabase(db, (datom) =>
          Effect.gen(function* () {
            const res = yield* call(predicate, datom);
            if (typeof res !== "boolean") {
              return yield* dbApiError("db/filter", "predicate", show(res));
            }
            return res;
          })
        );
        return yield* runInView(view, thunk);
      }),
    "predicate, thunk"
  ),
  history: takes(
    [0, 1],
    (relationName?: unknown) =>
      Effect.gen(function* () {
        let resolved: string | undefined;
        if (relationName !== undefined) {
          resolved = resolveRelationName(relationName);
          if (resolved === undefined) {
            return yield* dbApiError(
              "db/history",
              "relation",
              show(relationName)
            );
          }
        }
        const db = yield* LionDatabaseService;
        return historyOf(db, resolved);
      }),
    "[relation]"
  ),
  "history-view": takes(
    1,
    (thunk: unknown) =>
      Effect.gen(function* () {
        const db = yield* LionDatabaseService;
        const view = viewDatabaseHistory(db);
        const paramCount = lambdaInfo(thunk)?.parameters.length ?? 0;
        const histRel = view.relations.get("tx_history");
        const metaRel = view.relations.get("tx_meta");
        const args: unknown[] = [];
        if (paramCount >= 1 && histRel !== undefined) {
          args.push(relationValue(histRel));
        }
        if (paramCount >= 2 && metaRel !== undefined) {
          args.push(relationValue(metaRel));
        }
        return yield* runInView(view, thunk, args);
      }),
    "thunk"
  ),
  pull: takes(
    3,
    (relationName: unknown, keyValue: unknown, pattern: unknown) =>
      Effect.gen(function* () {
        const resolvedName = resolveRelationName(relationName);
        if (resolvedName === undefined) {
          return yield* dbApiError("db/pull", "relation", show(relationName));
        }
        if (!Array.isArray(pattern)) {
          return yield* dbApiError("db/pull", "pull pattern", show(pattern));
        }
        const db = yield* LionDatabaseService;
        yield* ensureDerivedForPull(db, resolvedName, pattern);
        return yield* pullFromDatabase(db, resolvedName, keyValue, pattern);
      }),
    "relation, key, pattern"
  ),
  "pull-many": takes(
    3,
    (relationName: unknown, keyValues: unknown, pattern: unknown) =>
      Effect.gen(function* () {
        const resolvedName = resolveRelationName(relationName);
        if (resolvedName === undefined) {
          return yield* dbApiError(
            "db/pull-many",
            "relation",
            show(relationName)
          );
        }
        if (!Array.isArray(keyValues)) {
          return yield* dbApiError("db/pull-many", "keys", show(keyValues));
        }
        if (!Array.isArray(pattern)) {
          return yield* dbApiError(
            "db/pull-many",
            "pull pattern",
            show(pattern)
          );
        }
        const db = yield* LionDatabaseService;
        yield* ensureDerivedForPull(db, resolvedName, pattern);
        return yield* pullManyFromDatabase(
          db,
          resolvedName,
          keyValues,
          pattern
        );
      }),
    "relation, keys, pattern"
  ),
  since: takes(
    2,
    (txCutoff: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!isTimeCutoff(txCutoff)) {
          return yield* dbApiError("db/since", "tx id", show(txCutoff));
        }
        const db = yield* LionDatabaseService;
        const resolved = yield* resolveTxCutoff(db, txCutoff);
        return yield* runInView(viewDatabaseSince(db, resolved), thunk);
      }),
    "txIdOrTime, thunk"
  ),
  symbol: Symbol("db"),
  "tx-data": takes(
    1,
    (tx: unknown) =>
      Effect.gen(function* () {
        if (!isIntegerNumber(tx)) {
          return yield* dbApiError("db/tx-data", "tx id", show(tx));
        }
        const db = yield* LionDatabaseService;
        return txDataOf(db, tx);
      }),
    "a transaction id"
  ),
  "tx-log": takes(
    0,
    () => Effect.map(LionDatabaseService, (db) => [...db.txLog]),
    "no arguments"
  ),
  "tx-range": takes(
    [0, 2],
    (startTx?: unknown, endTx?: unknown) =>
      Effect.gen(function* () {
        if (startTx !== undefined && !isIntegerNumber(startTx)) {
          return yield* dbApiError("db/tx-range", "start tx", show(startTx));
        }
        if (endTx !== undefined && !isIntegerNumber(endTx)) {
          return yield* dbApiError("db/tx-range", "end tx", show(endTx));
        }
        const db = yield* LionDatabaseService;
        return txRangeOf(
          db,
          startTx as number | undefined,
          endTx as number | undefined
        );
      }),
    "[startTx, endTx]"
  ),
  "valid-at": takes(
    2,
    (at: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!isTimeCutoff(at)) {
          return yield* dbApiError("db/valid-at", "time point", show(at));
        }
        const db = yield* LionDatabaseService;
        const view = yield* viewDatabaseValidAt(db, at);
        return yield* runInView(view, thunk);
      }),
    "time, thunk"
  ),
  "valid-between": takes(
    3,
    (from: unknown, to: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!(isTimeCutoff(from) && isTimeCutoff(to))) {
          return yield* dbApiError(
            "db/valid-between",
            "time range",
            `${show(from)}, ${show(to)}`
          );
        }
        const db = yield* LionDatabaseService;
        const view = yield* viewDatabaseValidBetween(db, from, to);
        return yield* runInView(view, thunk);
      }),
    "from, to, thunk"
  ),
  "valid-during": takes(
    3,
    (from: unknown, to: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!(isTimeCutoff(from) && isTimeCutoff(to))) {
          return yield* dbApiError(
            "db/valid-during",
            "time range",
            `${show(from)}, ${show(to)}`
          );
        }
        const db = yield* LionDatabaseService;
        const view = yield* viewDatabaseValidDuring(db, from, to);
        return yield* runInView(view, thunk);
      }),
    "from, to, thunk"
  ),
};
