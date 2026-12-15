// UNIFY.L. At one public input, each starting world has a nonempty set
// of leaves. null represents blockage. No postcondition accepts null.
import { deepStrictEqual as equal } from "node:assert/strict";

const bits = [0, 1];
const leaves = [...bits.flatMap((v) => bits.map((b) => [v, b])), null];
const rows = Array.from({ length: 2 ** leaves.length - 1 }, (_, mask) =>
  leaves.filter((_, i) => (mask + 1) & (1 << i))
);
const predicates = Array.from(
  { length: 16 },
  (_, mask) =>
    ([v, b]) =>
      Boolean(mask & (1 << (2 * v + b)))
);

const may = (row, test) => row.some((e) => e !== null && test(e));
const must = (row, test) => row.every((e) => e !== null && test(e));

function observe(relation) {
  const total = relation.every((row) => must(row, () => true));
  const exact = relation.every((row) =>
    predicates.every((test) => may(row, test) === must(row, test))
  );
  const preserve = relation.every((row, w) => must(row, ([v]) => v === w));
  const uniform = bits.some((answer) =>
    relation.every((row) => must(row, ([, b]) => b === answer))
  );
  return [total, exact, preserve, uniform];
}

// A pure function here has just one argument value. Fix its result
// before quantifying over either hidden worlds or postconditions.
function replaceable(relation) {
  return bits.some((a) =>
    relation.every((row, w) =>
      predicates.every(
        (test) =>
          may(row, test) === test([w, a]) && must(row, test) === test([w, a])
      )
    )
  );
}

function probes() {
  return {
    pure: observe(bits.map((w) => [[w, 0]])),
    read: observe(bits.map((w) => [[w, w]])),
    write: observe(bits.map(() => [[0, 0]])),
    branch: observe(bits.map((w) => bits.map((a) => [w, a]))),
    blocked: observe(bits.map(() => [null])),
  };
}

export function sweep() {
  const table = probes();
  const signatures = Object.fromEntries(
    Object.entries(table).map(([name, row]) => [name, row.map(Number).join("")])
  );
  const results = {
    signatures: new Set(Object.values(signatures)).size,
    ...signatures,
    relations: 0,
    total: 0,
    exact: 0,
    preserve: 0,
    uniform: 0,
    replaceable: 0,
    errors: 0,
  };
  const diagnostics = {
    successSingletons: 0,
    determinacyErrors: 0,
    replacementErrors: 0,
    blockedOnlyExample: [],
  };
  for (const left of rows) {
    for (const right of rows) {
      const relation = [left, right];
      const [total, exact, preserve, uniform] = observe(relation);
      const pure = replaceable(relation);
      const singletonSuccess = relation.every(
        (row) => row.length === 1 && row[0] !== null
      );
      results.relations++;
      results.total += Number(total);
      results.exact += Number(exact);
      results.preserve += Number(preserve);
      results.uniform += Number(uniform);
      results.replaceable += Number(pure);
      diagnostics.successSingletons += Number(singletonSuccess);
      diagnostics.replacementErrors += Number(pure !== (preserve && uniform));
      if (exact !== singletonSuccess) {
        diagnostics.determinacyErrors++;
        if (relation.flat().every((e) => e === null)) {
          diagnostics.blockedOnlyExample = relation;
        }
      }
    }
  }
  results.errors =
    diagnostics.determinacyErrors + diagnostics.replacementErrors;
  equal(results.relations, 31 ** 2);
  return { table, results, diagnostics };
}
