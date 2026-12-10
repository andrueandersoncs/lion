/**
 * Lion standard library `db/*` module: declarative `pull`, reified transaction log/history (`tx-log`, `tx-range`, `tx-data`, `history`), temporal views (`as-of`, `since`), composable filtered views (`filter`), and excision audit records (`excisions`).
 */

import { Effect } from "effect";
import { expects, takes, WaitingError } from "@/errors/evaluation";
import { isWriting } from "@/evaluation/asking";
import { madeNow } from "@/evaluation/environment";
import { call } from "@/evaluation/special-forms/function";
import { askDatabase, type LogicDatabase } from "@/logic/database";
import {
  type DescribeRelationOptions,
  dbApiError,
  describeRelation,
  filterDatabase,
  historyOf,
  pullFromDatabase,
  txDataOf,
  txRangeOf,
  viewDatabaseAsOf,
  viewDatabaseSince,
} from "@/logic/datomic";
import {
  type SearchOptions,
  type SearchRelationOptions,
  searchFulltext,
  searchRelation,
} from "@/logic/search-index";
import { type LogicValue, relationOf, show } from "@/logic/terms";
import { LionAskerService } from "@/services/asker";
import { LionDatabaseService } from "@/services/database";

const resolveRelationName = (value: unknown): string | undefined =>
  typeof value === "string" ? value : relationOf(value)?.name;

const isIntegerNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

const runInView = (view: LogicDatabase, thunk: unknown) =>
  call(thunk).pipe(
    Effect.provideService(LionDatabaseService, view),
    Effect.provideService(LionAskerService, {
      answer: (question) => askDatabase(view, question as LogicValue),
      since: madeNow(),
    })
  );

/** Database views, declarative pull projections, reified transaction history, and excision audit records (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`). */
export const module = {
  "as-of": takes(
    2,
    (txCutoff: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!isIntegerNumber(txCutoff)) {
          return yield* dbApiError("db/as-of", "tx id", show(txCutoff));
        }
        const db = yield* LionDatabaseService;
        const view = viewDatabaseAsOf(db, txCutoff);
        return yield* runInView(view, thunk);
      }),
    "txId, thunk"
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
        return yield* pullFromDatabase(db, resolvedName, keyValue, pattern);
      }),
    "relation, key, pattern"
  ),
  search: takes(
    [2, 4],
    (
      relationName: unknown,
      fieldOrQuery: unknown,
      queryOrOpts?: unknown,
      fieldOpts?: unknown
    ) =>
      Effect.gen(function* () {
        const resolved = resolveRelationName(relationName);
        if (resolved === undefined) {
          return yield* dbApiError("db/search", "relation", show(relationName));
        }
        if (yield* isWriting) {
          return yield* new WaitingError({ value: null });
        }
        const db = yield* LionDatabaseService;
        if (typeof queryOrOpts === "string") {
          if (typeof fieldOrQuery !== "string") {
            return yield* dbApiError("db/search", "field", show(fieldOrQuery));
          }
          const sOpts =
            typeof fieldOpts === "object" && fieldOpts !== null
              ? (fieldOpts as SearchOptions)
              : {};
          return yield* searchRelation(
            db,
            resolved,
            fieldOrQuery,
            queryOrOpts,
            sOpts
          );
        }
        if (typeof fieldOrQuery !== "string") {
          return yield* expects("db/search", "a string query", fieldOrQuery);
        }
        const fOpts =
          typeof queryOrOpts === "object" && queryOrOpts !== null
            ? (queryOrOpts as SearchRelationOptions)
            : {};
        return yield* searchFulltext(db, resolved, fieldOrQuery, fOpts);
      }),
    "relation, query, [opts]"
  ),
  since: takes(
    2,
    (txCutoff: unknown, thunk: unknown) =>
      Effect.gen(function* () {
        if (!isIntegerNumber(txCutoff)) {
          return yield* dbApiError("db/since", "tx id", show(txCutoff));
        }
        const db = yield* LionDatabaseService;
        const view = viewDatabaseSince(db, txCutoff);
        return yield* runInView(view, thunk);
      }),
    "txId, thunk"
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
};
