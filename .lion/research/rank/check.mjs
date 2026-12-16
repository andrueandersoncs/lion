// Check the offered table locally, without running the producer.
// Wrong or missing ranks never supply a negative answer.
import { valid } from "./form.mjs";

const natural = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
export function check(program, table) {
  if (
    !(valid(program) && Array.isArray(table) && program.length === table.length)
  ) {
    return false;
  }
  const top = program.length + 1;
  for (const row of table) {
    if (
      !(
        Array.isArray(row) &&
        row.length === 3 &&
        Array.from(row).every(natural) &&
        row[0] >= 1 &&
        row[0] <= top &&
        row[1] <= top
      )
    ) {
      return false;
    }
  }
  const pos = (x) => (x < 0 ? table[-1 - x][1] : table[x][0]);
  return program.every((clauses, i) => {
    const [p, q, h] = table[i];
    return (
      (p === top || clauses.some((c) => c.every((x) => pos(x) < p))) &&
      (p === 1 || clauses.every((c) => c.some((x) => pos(x) >= p - 1))) &&
      (q === top || clauses.every((c) => c.some((x) => pos(-1 - x) <= q))) &&
      (q === 0 ||
        clauses.some((c) =>
          c.every((x) => {
            const dual = pos(-1 - x);
            return dual > q || (dual === q && (x < 0 || table[x][2] < h));
          })
        ))
    );
  });
}
