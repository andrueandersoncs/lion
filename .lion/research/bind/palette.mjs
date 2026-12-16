import invariant from "node:assert/strict";

// The restricted handler sees only the missing sentinel and an optional
// site tag. Charge different source actions even if their returned JS value
// is equal. A handler may know both columns. No implicit site identity.
export function palette(data) {
  const columns = Object.entries(data.responses).map(([sentinel, table]) => {
    const column = Object.entries(table)
      .filter(([tag]) => Object.hasOwn(data.outcomes, tag))
      .sort(([a], [b]) => (a < b ? -1 : 1));
    invariant.equal(
      column.reduce((n, [, count]) => n + count, 0),
      data.absent[sentinel].fixed
    );
    return { sentinel, column };
  });
  const types = Math.max(...columns.map((c) => c.column.length));
  const defaultHits = columns.reduce(
    (n, c) => n + Math.max(0, ...c.column.map(([, count]) => count)),
    0
  );
  const keyed = Array.from({ length: types }, (_, i) =>
    Object.fromEntries(
      columns.flatMap(({ sentinel, column }) =>
        column[i] ? [[sentinel, column[i][0]]] : []
      )
    )
  );
  for (const { sentinel, column } of columns) {
    for (const [i, [tag]] of column.entries()) {
      invariant.equal(keyed[i][sentinel], tag);
    }
  }
  const clique = columns.find((c) => c.column.length === types);
  invariant.equal(new Set(clique.column.map(([tag]) => tag)).size, types);
  return { types, table: keyed, defaultHits, conflicting: clique.sentinel };
}
