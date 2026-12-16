import { valid } from "../rank/form.mjs";

// Finite dense JSON data. Each ordinary denial level has room for
// a descending chain through all atoms without changing the verdict.
export const price = (program, raw) => Math.ceil(raw / (program.length + 1));

function step(program, table) {
  const unit = program.length + 1;
  return program.map((clauses) => {
    let yes = unit,
      no = 0;
    for (const body of clauses) {
      let cost = 0,
        oppose = unit * unit;
      for (const x of body) {
        const [p, q] = table[x < 0 ? -1 - x : x];
        cost = Math.max(cost, x < 0 ? price(program, q) : p);
        oppose = Math.min(oppose, x < 0 ? p * unit : q);
      }
      yes = Math.min(yes, cost + 1);
      no = Math.max(no, oppose);
    }
    return [yes, Math.max(0, no - 1)];
  });
}

const ready = (program) =>
  valid(program) && Number.isSafeInteger((program.length + 1) ** 2);
const same = (a, b) => a.every(([p, q], i) => p === b[i][0] && q === b[i][1]);

export function solve(program) {
  if (!ready(program)) {
    throw new TypeError("Invalid rule table or unsafe cost range");
  }
  let table = program.map(() => [0, 0]);
  for (;;) {
    const next = step(program, table);
    if (same(next, table)) {
      return table;
    }
    table = next;
  }
}

const natural = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
export function check(program, table) {
  return (
    ready(program) &&
    Array.isArray(table) &&
    table.length === program.length &&
    Array.from(table).every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        Array.from(row).every(natural) &&
        row[0] <= program.length + 1 &&
        row[1] <= (program.length + 1) ** 2
    ) &&
    same(step(program, table), table)
  );
}
