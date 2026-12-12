import { equal, plainCopy, requireCondition, type Session } from "./runtime.ts";
import type { Atom, MakeTrueProblem } from "./world.ts";

export interface Changes {
  readonly added: readonly Atom[];
  readonly removed: readonly Atom[];
}
export type World = Map<string, Atom>;
// JSON scalars are the wire domain for editable facts. Other snapshot values must
// be losslessly serializable for comparison. Never omit a relation we could not read.
const keyOf = (row: Atom) => JSON.stringify(row);
export const inventory = (
  s: Session,
  relations: readonly string[],
  independent = false
): World => {
  const result: World = new Map();
  for (const name of relations) {
    const info = s.database.relations.get(name);
    requireCondition(info, "Undeclared observed relation");
    const variables = info.columns.map((_, i) => `?v${i}`);
    const goal = [name, ...variables];
    const tuples = independent
      ? (
          s.evalSync(["query", goal], { readOnly: true }) as Record<
            string,
            unknown
          >[]
        ).map((row) => variables.map((k) => row[k.slice(1)]))
      : (s.evalSync(["find", ["array/make", ...variables], goal], {
          readOnly: true,
        }) as unknown[][]);
    for (const tuple of tuples) {
      const row = plainCopy([name, ...tuple]) as Atom;
      result.set(keyOf(row), row);
      requireCondition(
        result.size <= 50_000,
        "Planning inventory exceeds 50000 rows"
      );
    }
  }
  return result;
};
const difference = (a: World, b: World) =>
  [...a.keys()]
    .filter((k) => !b.has(k))
    .sort()
    .map((k) => a.get(k) as Atom);
export const changes = (before: World, after: World): Changes => ({
  added: difference(after, before),
  removed: difference(before, after),
});
export const breach = (p: MakeTrueProblem, before: World, after: World) => {
  const { added, removed } = changes(before, after);
  const exceptions = p.protect ?? [];
  for (const row of [...added, ...removed]) {
    const index = exceptions.findIndex(
      (lock) =>
        lock.relation === row[0] && !lock.except.some((ex) => equal(ex, row))
    );
    if (index >= 0) {
      return { failed: p.preserve.length + index, conflict: row };
    }
  }
  return undefined;
};
export const equalInventory = (a: World, b: World) =>
  a.size === b.size && [...a.keys()].every((k) => b.has(k));
