// GF.SIGNED. Column i of every atom is its extension in world i.
// One saturation operator works for both bounds and across all worlds.
import { isDeepStrictEqual as equal } from "node:util";

function requireInput(ok) {
  if (!ok) {
    throw new Error("Invalid signed question");
  }
}
function index(i, n) {
  return Number.isInteger(i) && !Object.is(i, -0) && i >= 0 && i < n;
}
const ref = (x) => (x < 0 ? ~x : x);
const lane = (i) => 1n << BigInt(i);
const has = (m, i) => (m & lane(i)) !== 0n;
const record = (row) => row.map((x) => x.toString(16));
const same = (a, b) => a.every((x, i) => x === b[i]);

export function interpret(basis) {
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
  const every = lane(count) - 1n;
  const base = new Array(n).fill(0n);
  // At input i, the set bits are alternating runs of 2^i ones and zeroes.
  inputs.forEach((a, i) => {
    const span = lane(2 ** i);
    base[a] |= (every / (span + 1n)) * span;
  });
  function closure(against) {
    let prev = base;
    const layers = [];
    for (let step = 0; step <= n; step++) {
      const result = prev.slice();
      const added = [];
      for (const [head, ...body] of rules) {
        let newWorlds = every ^ result[head];
        for (const x of body) {
          newWorlds &= x < 0 ? every ^ against[~x] : prev[x];
        }
        added.push(newWorlds);
        result[head] |= newWorlds;
      }
      if (same(prev, result)) {
        return { result, layers };
      }
      layers.push(added);
      prev = result;
    }
    throw new Error("No positive fixed point");
  }
  let lo = base.map(() => 0n),
    hi = base.map(() => every);
  const trace = [];
  for (let i = 0; i <= 2 * n; i++) {
    const a = closure(hi),
      b = closure(lo);
    trace.push([a.layers.map(record), b.layers.map(record)]);
    if (same(lo, a.result) && same(hi, b.result)) {
      const evidence = {
        basis: structuredClone(basis),
        trace,
        lower: record(lo),
        upper: record(hi),
      };
      function truth(world, atom) {
        requireInput(index(world, count) && valid(atom));
        if (has(lo[atom], world)) {
          return 1;
        }
        return has(hi[atom], world) ? 0 : -1;
      }
      function why(world, atom) {
        const sign = truth(world, atom);
        if (has(base[atom], world)) {
          return {
            sign,
            input: inputs.findIndex((x, j) => x === atom && (world >>> j) & 1),
          };
        }
        const rows = sign === 1 ? a.layers : b.layers;
        for (const [rank, row] of rows.entries()) {
          const rule = row.findIndex(
            (bits, r) => rules[r][0] === atom && has(bits, world)
          );
          if (rule !== -1) {
            return { sign, rank: rank + 1, rule };
          }
        }
        // No rule reached the upper bound. One blocker per defining rule.
        const blocked = [];
        rules.forEach(([head, ...body], r) => {
          if (head !== atom) {
            return;
          }
          const j = body.findIndex(
            (x) => truth(world, ref(x)) === (x < 0 ? 1 : -1)
          );
          requireInput(j >= 0);
          blocked.push([r, j]);
        });
        return { sign, blocked };
      }
      function changes(worlds, atom, sign) {
        requireInput(
          Array.isArray(worlds) &&
            worlds.length > 0 &&
            valid(atom) &&
            (sign === 1 || sign === -1)
        );
        for (const w of worlds) {
          requireInput(index(w, count));
        }
        const target = sign === 1 ? lo[atom] : every ^ hi[atom];
        let price = Number.POSITIVE_INFINITY,
          choices = [];
        for (let xor = 0; xor < count; xor++) {
          if (!worlds.every((w) => has(target, (w ^ xor) >>> 0))) {
            continue;
          }
          let cost = 0;
          for (let bits = xor; bits; bits = (bits & (bits - 1)) >>> 0) {
            cost++;
          }
          if (cost < price) {
            choices = [];
            price = cost;
          }
          if (cost === price) {
            choices.push(xor);
          }
        }
        return choices;
      }
      return { truth, why, changes, evidence };
    }
    lo = a.result;
    hi = b.result;
  }
  throw new Error("No alternating fixed point");
}

export function answer(program, request) {
  const value = interpret(program);
  return { evidence: value.evidence, ...observe(value, request) };
}
function observe(value, request) {
  const { worlds, atom, sign } = request;
  requireInput(equal(Object.keys(request).sort(), ["atom", "sign", "worlds"]));
  const edits = value.changes(worlds, atom, sign);
  const reasons = worlds.map((w) => value.why(w, atom));
  return { request: structuredClone(request), reasons, edits };
}
// Exact replay checks a public JSON result at an externally supplied basis.
// An old result does not select the question against which it is checked.
export function replay(program, request, result) {
  try {
    return equal(answer(program, request), result);
  } catch {
    return false;
  }
}
if (import.meta.main) {
  const [program, request, claim] = process.argv
    .slice(2)
    .map((x) => JSON.parse(x));
  console.log(
    JSON.stringify(
      process.argv.length === 5
        ? replay(program, request, claim)
        : answer(program, request)
    )
  );
}
