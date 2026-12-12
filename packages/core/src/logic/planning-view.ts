import type { LogicDatabase } from "./database.ts";

// Hypothetical writes may ignore assertions during exploration. An executable
// plan must still honor the source assertions and cannot use a paged subset.
const inherited = new WeakMap<LogicDatabase, LogicDatabase["invariants"]>();
export const partialViews = new WeakSet<LogicDatabase>();
export const commitRoots = new WeakMap<LogicDatabase, string>();
export const planningInvariants = (db: LogicDatabase) =>
  inherited.get(db) ?? db.invariants;
export const inheritView = (db: LogicDatabase, copy: LogicDatabase) => {
  if (db.externalView || partialViews.has(db)) {
    partialViews.add(copy);
  }
  const constraints = planningInvariants(db);
  if (constraints.length) {
    inherited.set(copy, constraints);
  }
};
