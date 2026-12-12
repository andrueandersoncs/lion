import type { DatabaseCopyMode, LogicDatabase } from "./database.ts";

// Hypothetical writes may ignore assertions during exploration. An executable
// plan must still honor the source assertions and cannot use a paged subset.
const inherited = new WeakMap<LogicDatabase, LogicDatabase["invariants"]>();
export const partialViews = new WeakSet<LogicDatabase>();
export const commitRoots = new WeakMap<LogicDatabase, string>();
export const planningInvariants = (db: LogicDatabase) => {
  const extra = inherited.get(db);
  return extra ? [...extra, ...db.invariants] : db.invariants;
};
export const inheritView = (
  db: LogicDatabase,
  copy: LogicDatabase,
  mode: DatabaseCopyMode
) => {
  if (db.externalView || partialViews.has(db)) {
    partialViews.add(copy);
  }
  // Clones already own live copies of their local assertions. Only propagate
  // constraints omitted from an enclosing hypothetical or temporal view.
  const omitted = mode === "clone" ? inherited.get(db) : planningInvariants(db);
  if (omitted?.length) {
    inherited.set(copy, omitted);
  }
};
