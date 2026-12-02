// Generated from specs/mod-db.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `db/*` module: declarative `pull`, reified transaction log/history (`tx-log`, `tx-range`, `tx-data`, `history`), temporal views (`as-of`, `since`), composable filtered views (`filter`), and excision audit records (`excisions`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { logicError, takes, WaitingError } from "@/errors/evaluation";
import { isWriting } from "@/evaluation/asking";
import { madeNow } from "@/evaluation/environment";
import { call } from "@/evaluation/special-forms/function";
import { askDatabase, type LogicDatabase } from "@/logic/database";
import { filterDatabase, historyOf, pullFromDatabase, txDataOf, txRangeOf, viewDatabaseAsOf, viewDatabaseSince } from "@/logic/datomic";
import { describeRelation, type DescribeRelationOptions, searchFulltext, type SearchRelationOptions } from "@/logic/fts";
import { type SearchOptions, searchRelation } from "@/logic/search-index";
import { type LogicValue, relationOf, show } from "@/logic/terms";
import { LionAskerService } from "@/services/asker";
import { LionDatabaseService } from "@/services/database";

const resolveRelationName = (value: unknown): string | undefined =>
  (typeof value) === "string" ? value : (relationOf(value))?.name;

const isIntegerNumber = (value: unknown): value is number =>
  ((typeof value) === "number") && Number.isInteger(value);

const runInView = (view: LogicDatabase, thunk: unknown) =>
  (call(thunk)).pipe(Effect.provideService(LionDatabaseService, view), Effect.provideService(LionAskerService, { "answer": ((question) => askDatabase(view, (question as LogicValue))), "since": madeNow() }));

/** Database views, declarative pull projections, reified transaction history, and excision audit records (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`). */
export const module = { "as-of": takes(2, ((txCutoff: unknown, thunk: unknown) => Effect.gen(function* () {
  if (!(isIntegerNumber(txCutoff))) {
    {
      return yield* logicError(`db/as-of expects an integer transaction id, but found ${show(txCutoff)}.`);
    }
  }
  const db = yield* LionDatabaseService;
  const view = viewDatabaseAsOf(db, txCutoff);
  return yield* runInView(view, thunk);
})), "a transaction id and a zero-argument lambda"), "describe": takes([0, 2], ((relationOrOpts?: unknown, maybeOpts?: unknown) => Effect.gen(function* () {
  let relName: string | undefined = undefined;
  let rawOpts: unknown = undefined;
  if (relationOrOpts !== undefined) {
    if (((typeof relationOrOpts) === "object") && (relationOrOpts !== null) && (resolveRelationName(relationOrOpts) === undefined)) {
      rawOpts = relationOrOpts;
    } else {
      {
        const resolved = resolveRelationName(relationOrOpts);
        if (resolved === undefined) {
          return yield* logicError(`db/describe expects a relation name or options record, but found ${show(relationOrOpts)}.`);
        }
        relName = resolved;
        rawOpts = maybeOpts;
      }
    }
  }
  const opts = ((typeof rawOpts) === "object") && (rawOpts !== null) ? (rawOpts as DescribeRelationOptions) : {  };
  if (yield* isWriting) {
    return yield* new WaitingError({ "value": null });
  }
  const db = yield* LionDatabaseService;
  return yield* describeRelation(db, relName, opts);
})), "optional relation name and describe options"), "excisions": takes(0, (() => Effect.map(LionDatabaseService, ((db) => [...(db.excisions)]))), "no arguments"), "filter": takes(2, ((predicate: unknown, thunk: unknown) => Effect.gen(function* () {
  const db = yield* LionDatabaseService;
  const view = yield* filterDatabase(db, ((datom) => Effect.gen(function* () {
  const res = yield* call(predicate, datom);
  if ((typeof res) !== "boolean") {
    {
      return yield* logicError(`db/filter needs its predicate to return true or false, but found ${show(res)}.`);
    }
  }
  return res;
})));
  return yield* runInView(view, thunk);
})), "a datom predicate and a zero-argument lambda"), "history": takes([0, 1], ((relationName?: unknown) => Effect.gen(function* () {
  let resolved: string | undefined;
  if (relationName !== undefined) {
    {
      resolved = resolveRelationName(relationName);
      if (resolved === undefined) {
        {
          return yield* logicError(`db/history expects an optional relation or relation name, but found ${show(relationName)}.`);
        }
      }
    }
  }
  const db = yield* LionDatabaseService;
  return historyOf(db, resolved);
})), "an optional relation name"), "pull": takes(3, ((relationName: unknown, keyValue: unknown, pattern: unknown) => Effect.gen(function* () {
  const resolvedName = resolveRelationName(relationName);
  if (resolvedName === undefined) {
    {
      return yield* logicError(`db/pull expects a relation or relation name, but found ${show(relationName)}.`);
    }
  }
  if (!(Array.isArray(pattern))) {
    {
      return yield* logicError(`db/pull expects a pull pattern list, but found ${show(pattern)}.`);
    }
  }
  const db = yield* LionDatabaseService;
  return yield* pullFromDatabase(db, resolvedName, keyValue, pattern);
})), "a relation name, a key value, and a pull pattern"), "search": takes([2, 4], ((relationName: unknown, fieldOrQuery: unknown, queryOrOpts?: unknown, fieldOpts?: unknown) => Effect.gen(function* () {
  const resolved = resolveRelationName(relationName);
  if (resolved === undefined) {
    return yield* logicError(`db/search expects a relation or relation name, but found ${show(relationName)}.`);
  }
  if (yield* isWriting) {
    return yield* new WaitingError({ "value": null });
  }
  const db = yield* LionDatabaseService;
  if ((typeof queryOrOpts) === "string") {
    {
      if ((typeof fieldOrQuery) !== "string") {
        return yield* logicError(`db/search expects a string field name, but found ${show(fieldOrQuery)}`);
      }
      const sOpts = ((typeof fieldOpts) === "object") && (fieldOpts !== null) ? (fieldOpts as SearchOptions) : {  };
      return yield* searchRelation(db, resolved, fieldOrQuery, queryOrOpts, sOpts);
    }
  }
  if ((typeof fieldOrQuery) !== "string") {
    return yield* logicError(`db/search expects a string query, but found ${show(fieldOrQuery)}.`);
  }
  const fOpts = ((typeof queryOrOpts) === "object") && (queryOrOpts !== null) ? (queryOrOpts as SearchRelationOptions) : {  };
  return yield* searchFulltext(db, resolved, fieldOrQuery, fOpts);
})), "a relation name, a search query string, and optional search options"), "since": takes(2, ((txCutoff: unknown, thunk: unknown) => Effect.gen(function* () {
  if (!(isIntegerNumber(txCutoff))) {
    {
      return yield* logicError(`db/since expects an integer transaction id, but found ${show(txCutoff)}.`);
    }
  }
  const db = yield* LionDatabaseService;
  const view = viewDatabaseSince(db, txCutoff);
  return yield* runInView(view, thunk);
})), "a transaction id and a zero-argument lambda"), "symbol": Symbol("db"), "tx-data": takes(1, ((tx: unknown) => Effect.gen(function* () {
  if (!(isIntegerNumber(tx))) {
    {
      return yield* logicError(`db/tx-data expects an integer transaction id, but found ${show(tx)}.`);
    }
  }
  const db = yield* LionDatabaseService;
  return txDataOf(db, tx);
})), "a transaction id"), "tx-log": takes(0, (() => Effect.map(LionDatabaseService, ((db) => [...(db.txLog)]))), "no arguments"), "tx-range": takes([0, 2], ((startTx?: unknown, endTx?: unknown) => Effect.gen(function* () {
  if ((startTx !== undefined) && !(isIntegerNumber(startTx))) {
    {
      return yield* logicError(`db/tx-range expects an integer start transaction id, but found ${show(startTx)}.`);
    }
  }
  if ((endTx !== undefined) && !(isIntegerNumber(endTx))) {
    {
      return yield* logicError(`db/tx-range expects an integer end transaction id, but found ${show(endTx)}.`);
    }
  }
  const db = yield* LionDatabaseService;
  return txRangeOf(db, (startTx as number | undefined), (endTx as number | undefined));
})), "optional start and end transaction ids") };
