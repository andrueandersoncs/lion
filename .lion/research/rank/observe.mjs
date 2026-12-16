import { check } from "./check.mjs";
import { solve } from "./rank.mjs";

export function price(table, x) {
  return x < 0 ? table[-1 - x][1] : table[x][0];
}
// These indices are positions in the externally supplied rule table.
// Repeating the same premise or the same rule keeps separate occurrences.
export function observe(program, table) {
  if (!check(program, table)) {
    throw new TypeError("Invalid local evidence");
  }
  const n = program.length;
  return program.map((choices, i) => {
    const [p, q] = table[i];
    if (p <= n) {
      return {
        sign: 1,
        supports: choices.flatMap((body, j) =>
          body.every((x) => price(table, x) < p) ? [j] : []
        ),
      };
    }
    if (q <= n) {
      return {
        sign: -1,
        blocked: choices.map((body) =>
          body.findIndex((x) => price(table, -1 - x) <= q)
        ),
      };
    }
    return { sign: 0 };
  });
}

// Translate a validated finite signed basis and input valuation.
// True inputs add empty clauses, with no new semantic rule.
export function instantiate({ atoms, inputs, rules }, world) {
  const program = Array.from({ length: atoms }, () => []);
  inputs.forEach((x, i) => {
    if ((world >>> i) & 1) {
      program[x].push([]);
    }
  });
  for (const [head, ...body] of rules) {
    program[head].push(body);
  }
  return program;
}
// All worlds are supplied by the caller in increasing bitmask order.
// Price is the number of toggles. Apply a single public mask in every world.
export function changes(tables, worlds, goal) {
  if (
    !(
      worlds.length &&
      worlds.every(
        (w) => Number.isSafeInteger(w) && w >= 0 && w < tables.length
      )
    )
  ) {
    throw new RangeError("Invalid information set");
  }
  let best = Number.POSITIVE_INFINITY,
    out = [];
  for (let edit = 0; edit < tables.length; edit++) {
    if (
      worlds.every((w) => {
        const t = tables[(w ^ edit) >>> 0];
        return price(t, goal) <= t.length;
      })
    ) {
      let cost = 0;
      for (let bits = edit; bits; bits &= bits - 1) {
        cost++;
      }
      if (cost < best) {
        best = cost;
        out = [];
      }
      if (cost === best) {
        out.push(edit);
      }
    }
  }
  return out;
}

export function answer(program) {
  const evidence = solve(program);
  return { evidence, answers: observe(program, evidence) };
}

if (import.meta.main) {
  const p = JSON.parse(process.argv[2]);
  console.log(
    JSON.stringify(
      process.argv[3] ? observe(p, JSON.parse(process.argv[3])) : answer(p)
    )
  );
}
