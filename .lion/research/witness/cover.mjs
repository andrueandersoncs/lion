import invariant from "node:assert/strict";
import { answer, covered, forms, slots } from "./connectives.mjs";

const bit = (a, i) => (a & (1 << i)) !== 0;
const not = (a) => ["not", a];
const meet = (a, b) => ["and", a, b];
const join = (a, b) => not(meet(not(a), not(b)));
const bottom = meet(0, not(0));
const top = not(bottom);
const indices = Array.from({ length: 4 }, (_, i) => i);
const values = Array.from({ length: 16 }, (_, i) => i);
function minimal(table) {
  const clauses = [];
  for (const x of values) {
    if (!bit(table, x)) {
      continue;
    }
    let fresh = true;
    for (const i of indices) {
      if (bit(x, i)) {
        if (bit(table, x ^ (1 << i))) {
          fresh = false;
        }
      } else if (!bit(table, x | (1 << i))) {
        return null;
      }
    }
    if (fresh) {
      clauses.push(x);
    }
  }
  return clauses;
}
// Construct terms from only the minimal satisfying sets. The oracle
// below reads the full original table and never evaluates these terms.
const term = (clauses) =>
  clauses
    .map((x) => indices.filter((i) => bit(x, i)).reduce(meet, top))
    .reduce(join, bottom);
export function checkCoverage() {
  let increasing = 0,
    tested = 0,
    accepted = 0,
    denied = 0,
    wrong = 0;
  for (let table = 0; table < 65_536; table++) {
    const clauses = minimal(table);
    if (clauses === null) {
      continue;
    }
    increasing++;
    const q = term(clauses);
    for (const sources of values) {
      const read = (i) => bit(sources, i);
      invariant.equal(answer(q, read), bit(table, sources));
      const ok = covered(q, read);
      // An uncovered satisfying vector supplies a one-element universe
      // and exact singleton/empty sources where the schedule loses it.
      const miss = values.find((x) => bit(table, x) && (x & sources) === 0);
      invariant.equal(ok, miss === undefined);
      if (ok) {
        accepted++;
      } else {
        denied++;
      }
      if (ok !== answer(q, read)) {
        wrong++;
      }
      tested++;
    }
  }
  invariant.throws(() => slots({ ...forms, anyOf: 0 }), TypeError);
  invariant.throws(() => slots({ ...forms, anyOf: forms.allOf }), TypeError);
  invariant.throws(
    () => slots({ ...forms, allOf: not(forms.allOf) }),
    TypeError
  );
  // Negative case beyond the monotone fragment. With no source, negating
  // an empty predicate accepts the point yet the top test says covered.
  invariant.equal(
    covered(not(0), () => false),
    true
  );
  invariant.equal(
    answer(not(0), () => false),
    true
  );
  return { increasing, tested, accepted, denied, wrong };
}
if (import.meta.main) {
  console.log(JSON.stringify(checkCoverage()));
}
