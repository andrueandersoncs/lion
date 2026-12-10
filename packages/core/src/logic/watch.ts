/**
 * Watching a query: host code told when its answers change after committed database updates.
 */

import { Effect } from "effect";
import type { LogicDatabase } from "@/logic/database";
import { dependencyEdges, reachableFrom } from "@/logic/strata";
import { addMapSet, valueKey } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface WatchOptions {
  /** When set, only re-evaluates the watched query when one of these relations (or a relation they depend on via rules) is touched. */
  readonly relations?: readonly string[];
}

export interface Watched {
  readonly added: readonly unknown[];
  readonly answers: readonly unknown[];
  readonly removed: readonly unknown[];
}

interface Watcher {
  readonly ask: () => Effect.Effect<unknown, EvaluationError>;
  last: ReadonlyMap<string, unknown>;
  readonly onChange: (watched: Watched) => void;
  readonly relations?: ReadonlySet<string>;
}

export interface DeferredWatch {
  all: boolean;
  dirty: boolean;
  readonly relations: Set<string>;
}

const WATCHERS = new WeakMap<LogicDatabase, Set<Watcher>>();

const DEFERRED = new WeakMap<LogicDatabase, DeferredWatch>();

/** Normalizes a single answer or array of answers into an array. */
const normalizeAnswerList = (answers: unknown): readonly unknown[] =>
  Array.isArray(answers) ? answers : [answers];

/** The answers of a query, by their value, in the order given. */
const keyed = (answers: unknown): ReadonlyMap<string, unknown> =>
  new Map(
    normalizeAnswerList(answers).map((answer) => [valueKey(answer), answer])
  );

/** The answers in `a` that `b` does not have. */
const without = (
  a: ReadonlyMap<string, unknown>,
  b: ReadonlyMap<string, unknown>
): readonly unknown[] =>
  [...a].filter((entry) => !b.has(entry[0])).map((entry) => entry[1]);

/** Watches a query of a database and notifies `onChange` whenever committed changes alter its answers. */
export const watchQuery = (
  database: LogicDatabase,
  ask: () => Effect.Effect<unknown, EvaluationError>,
  onChange: (watched: Watched) => void,
  options?: WatchOptions
): Effect.Effect<
  { readonly answers: unknown; readonly stop: () => void },
  EvaluationError
> =>
  Effect.map(ask(), (answers) => {
    const watcher: Watcher = {
      ask,
      last: keyed(answers),
      onChange,
      ...(options?.relations === undefined
        ? {}
        : { relations: new Set(options?.relations) }),
    };
    addMapSet(WATCHERS, database, watcher);
    return {
      answers,
      stop: () => {
        const set = WATCHERS.get(database);
        if (set !== undefined) {
          set.delete(watcher);
        }
      },
    };
  });

const watcherAffected = (
  database: LogicDatabase,
  watcher: Watcher,
  touched: ReadonlySet<string> | undefined
): boolean => {
  if (touched === undefined || watcher.relations === undefined) {
    return true;
  }
  const deps = reachableFrom(
    [...watcher.relations],
    dependencyEdges(database.rules)
  );
  for (const rel of touched) {
    if (deps.has(rel)) {
      return true;
    }
  }
  return false;
};

/** Defers watcher notifications for `database` until the enclosing journal transaction commits or rolls back. */
export const beginDeferredWatch = (database: LogicDatabase): void => {
  DEFERRED.set(database, {
    all: false,
    dirty: false,
    relations: new Set<string>(),
  });
};

/** Ends deferral for `database` and returns any accumulated notification state. */
export const takeDeferredWatch = (
  database: LogicDatabase
): DeferredWatch | undefined => {
  const state = DEFERRED.get(database);
  DEFERRED.delete(database);
  return state;
};

/** Transfers registered query watchers from `from` to `to` when a journal replaces its backing `LogicDatabase` on rollback or snapshot install. */
export const transferWatchers = (
  from: LogicDatabase,
  to: LogicDatabase
): void => {
  if (from === to) {
    return;
  }
  const deferred = DEFERRED.get(from);
  if (deferred !== undefined) {
    DEFERRED.set(to, deferred);
    DEFERRED.delete(from);
  }
  const watchers = WATCHERS.get(from);
  if (watchers === undefined) {
    return;
  }
  for (const watcher of watchers) {
    addMapSet(WATCHERS, to, watcher);
  }
  WATCHERS.delete(from);
};

/** Delivers a previously captured deferred notification after durable commit. */
export const flushDeferredWatch = (
  database: LogicDatabase,
  state: DeferredWatch | undefined
): Effect.Effect<void, EvaluationError> =>
  state === undefined || !state.dirty
    ? Effect.void
    : notifyWatchers(database, state.all ? undefined : state.relations);

const notifyWatchers = (
  database: LogicDatabase,
  touched?: ReadonlySet<string>
): Effect.Effect<void, EvaluationError> =>
  Effect.suspend(() => {
    const watchers = WATCHERS.get(database);
    if (watchers === undefined || watchers.size === 0) {
      return Effect.void;
    }
    return Effect.forEach(
      [...watchers],
      (watcher) =>
        watcherAffected(database, watcher, touched)
          ? Effect.map(watcher.ask(), (answers) => {
              const now = keyed(answers);
              const added = without(now, watcher.last);
              const removed = without(watcher.last, now);
              watcher.last = now;
              if (added.length > 0 || removed.length > 0) {
                watcher.onChange({
                  added,
                  answers: normalizeAnswerList(answers),
                  removed,
                });
              }
            })
          : Effect.void,
      { discard: true }
    );
  });

/** Tells each watcher of a database what its query gives now, when its answers changed. */
export const tellWatchers = (
  database: LogicDatabase,
  touched?: ReadonlySet<string>
): Effect.Effect<void, EvaluationError> =>
  Effect.suspend(() => {
    const deferred = DEFERRED.get(database);
    if (deferred !== undefined) {
      deferred.dirty = true;
      if (touched === undefined) {
        deferred.all = true;
      } else {
        for (const rel of touched) {
          deferred.relations.add(rel);
        }
      }
      return Effect.void;
    }
    return notifyWatchers(database, touched);
  });
