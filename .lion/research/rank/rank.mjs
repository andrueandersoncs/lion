import { valid } from "./form.mjs";
// Rank zero starts the search. A positive step spends one unit.
// A denial can refute a family of unsupported clauses as a group.
export function solve(program) {
  if (!valid(program)) {
    throw new TypeError("Invalid clause array");
  }
  const top = program.length + 1;
  let table = program.map(() => [0, 0, 0]);
  for (let round = 1; ; round++) {
    let moved = false;
    const read = (x) => (x < 0 ? table[-1 - x][1] : table[x][0]);
    const next = program.map((choices, i) => {
      let yes = top,
        no = 0;
      for (const body of choices) {
        let cost = 0,
          refute = top;
        for (const x of body) {
          cost = Math.max(cost, read(x));
          refute = Math.min(refute, read(-1 - x));
        }
        yes = Math.min(yes, cost + 1);
        no = Math.max(no, refute);
      }
      const [p, q, height] = table[i];
      if (yes !== p || no !== q) {
        moved = true;
      }
      return [yes, no, no === q ? height : round];
    });
    if (!moved) {
      return table;
    }
    table = next;
  }
}
