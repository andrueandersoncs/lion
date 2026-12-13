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
  readonly ask: (
    current: LogicDatabase
  ) => Effect.Effect<unknown, EvaluationError>;
  last: ReadonlyMap<string, unknown>;
  readonly onChange: (watched: Watched) => void;
  readonly relations?: ReadonlySet<string>;
}

const WATCHERS = new WeakMap<LogicDatabase, Set<Watcher>>();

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
  ask: (current: LogicDatabase) => Effect.Effect<unknown, EvaluationError>,
  onChange: (watched: Watched) => void,
  options?: WatchOptions
): Effect.Effect<
  { readonly answers: unknown; readonly stop: () => void },
  EvaluationError
> =>
  Effect.map(ask(database), (answers) => {
    const watcher: Watcher = {
      ask,
      last: keyed(answers),
      onChange,
      ...(options?.relations === undefined
        ? {}
        : { relations: new Set(options?.relations) }),
    };
    addMapSet(WATCHERS, database, watcher);
    const set = WATCHERS.get(database);
    return {
      answers,
      stop: () => {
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

/** Keep stop handles valid as the journal publishes new snapshots. */
export const transferWatchers = (
  from: LogicDatabase,
  to: LogicDatabase
): void => {
  const watchers = WATCHERS.get(from);
  if (watchers !== undefined && from !== to) {
    WATCHERS.set(to, watchers);
    WATCHERS.delete(from);
  }
};

/** Tells each watcher of a database what its query gives now, when its answers changed. */
export const tellWatchers = (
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
          ? Effect.map(watcher.ask(database), (answers) => {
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
