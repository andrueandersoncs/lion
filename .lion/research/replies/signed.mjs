// Signed application from the measured GF.BALANCE comparison.
// Each row describes one possible world with its own rule table.
import { isDeepStrictEqual as equal } from "node:util";
import { check, price as denial, solve } from "../balance/balance.mjs";

function requireInput(ok) {
  if (!ok) {
    throw new Error("Invalid signed question");
  }
}
function index(i, n) {
  return Number.isInteger(i) && !Object.is(i, -0) && i >= 0 && i < n;
}
const ref = (x) => (x < 0 ? ~x : x);

export function price(table, x) {
  return x < 0 ? table[-1 - x][1] : table[x][0];
}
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

export function answer(basis, request, offered) {
  const { atoms: n, inputs, rules } = structuredClone(basis);
  requireInput(
    equal(Object.keys(basis).sort(), ["atoms", "inputs", "rules"]) &&
      index(n, 2 ** 31 + 1) &&
      Array.isArray(inputs) &&
      inputs.length <= 32 &&
      Array.isArray(rules)
  );
  const valid = (i) => index(i, n);
  for (const i of inputs) {
    requireInput(valid(i));
  }
  for (const [head, ...tests] of rules) {
    requireInput(valid(head));
    for (const t of tests) {
      requireInput(Number.isInteger(t) && t >= -(2 ** 31) && valid(ref(t)));
    }
  }
  const count = 2 ** inputs.length;
  const { worlds, atom, sign } = request;
  requireInput(equal(Object.keys(request).sort(), ["atom", "sign", "worlds"]));
  requireInput(
    Array.isArray(worlds) &&
      worlds.length > 0 &&
      valid(atom) &&
      (sign === 1 || sign === -1)
  );
  for (const w of worlds) {
    requireInput(index(w, count));
  }

  const programs = Array.from({ length: count }, (_, i) =>
    instantiate(basis, i)
  );
  const tables = offered === undefined ? programs.map(solve) : offered;
  requireInput(
    Array.isArray(tables) &&
      tables.length === count &&
      programs.every((p, i) => check(p, tables[i]))
  );
  const decoded = tables.map((t, i) =>
    t.map(([p, q]) => [p, denial(programs[i], q)])
  );
  const signs = worlds.map((w) => {
    const [p, q] = decoded[w][atom];
    return p <= n ? 1 : q <= n ? -1 : 0;
  });
  const edits = changes(decoded, worlds, sign === 1 ? atom : -1 - atom);
  return {
    evidence: { basis: structuredClone(basis), tables },
    request: structuredClone(request),
    signs,
    edits,
  };
}
export function replay(basis, request, claim) {
  try {
    const tables = claim.evidence.tables;
    return (
      Array.isArray(tables) && equal(answer(basis, request, tables), claim)
    );
  } catch {
    return false;
  }
}
