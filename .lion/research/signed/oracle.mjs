// Independent scalar reference. Van Gelder, Ross & Schlipf (1991), §§3.1–3.2
// https://static.aminer.org/pdf/PDF/000/950/401/the_well_founded_semantics_for_general_logic_programs.pdf#page=6
// One finite, ground normal program per world. Literal ~i is negation of i.
// World bits are unsigned 32-bit positions. Several enabled positions for
// one atom count as several supporting facts. The rule list can be empty.
const inRange = (n, size) => Number.isInteger(n) && n >= 0 && n < size;
function domain({ atoms, inputs, rules }) {
  if (
    !(inRange(atoms, 2 ** 31 + 1) && Array.isArray(inputs)) ||
    inputs.length > 32 ||
    !Array.isArray(rules)
  ) {
    throw new RangeError("Invalid ground program or more than 32 inputs");
  }
  function atom(x) {
    if (!inRange(x, atoms)) {
      throw new RangeError("Unknown atom");
    }
  }
  for (const x of inputs) {
    atom(x);
  }
  for (const rule of rules) {
    if (!Array.isArray(rule)) {
      throw new TypeError("Expected an array of literals");
    }
    const [head, ...body] = rule;
    atom(head);
    for (const literal of body) {
      // Reject malformed literals before bitwise conversion can wrap them.
      if (!Number.isInteger(literal)) {
        throw new RangeError("Expected a signed integer literal");
      }
      atom(literal < 0 ? -1 - literal : literal);
    }
  }
  function world(w) {
    if (!inRange(w, 2 ** inputs.length)) {
      throw new RangeError("Invalid input world");
    }
  }
  return { atom, world };
}

// W(I) = consequences supported in I together with negations of atoms
// in the greatest unfounded set relative to I. Recompute both from I.
// This does not alternate lower and upper closures.
function evaluate({ atoms, inputs, rules }, world) {
  const program = rules.slice();
  for (const [i, x] of inputs.entries()) {
    if ((world >>> i) & 1) {
      program.push([x]);
    }
  }
  let current = new Array(atoms).fill(0);
  for (;;) {
    const value = (lit) => (lit < 0 ? -current[~lit] : current[lit]);
    const next = new Array(atoms).fill(0);
    for (const [head, ...body] of program) {
      if (body.every((lit) => value(lit) === 1)) {
        next[head] = 1;
      }
    }

    // Remove a candidate if some rule can support it from outside. Until
    // convergence all unfounded sets remain contained in the candidate.
    // At convergence the remaining candidate is itself unfounded.
    const unsupported = new Array(atoms).fill(true);
    let changed;
    do {
      changed = false;
      for (const [head, ...body] of program) {
        if (
          unsupported[head] &&
          body.every(
            (lit) => value(lit) !== -1 && (lit < 0 || !unsupported[lit])
          )
        ) {
          unsupported[head] = false;
          changed = true;
        }
      }
    } while (changed);
    for (const i of next.keys()) {
      if (unsupported[i]) {
        if (next[i]) {
          throw new Error("Contradictory conclusions");
        }
        next[i] = -1;
      }
      if (current[i] && current[i] !== next[i]) {
        throw new Error("Lost a conclusion");
      }
    }
    if (next.every((x, i) => x === current[i])) {
      return next;
    }
    current = next;
  }
}

export function scalar(program, world) {
  domain(program).world(world);
  return evaluate(program, world);
}

// Every XOR mask is considered. Work is exponential in inputs, intended
// only for small comparisons. [] means impossible and [0] means do nothing.
export function optimal(program, worlds, atom, sign) {
  const check = domain(program);
  check.atom(atom);
  if (sign !== 1 && sign !== -1) {
    throw new RangeError("Expected truth or falsity");
  }
  if (!Array.isArray(worlds) || worlds.length === 0) {
    throw new RangeError("Missing worlds");
  }
  for (const w of worlds) {
    check.world(w);
  }
  let best = Number.POSITIVE_INFINITY;
  const result = [];
  for (let mask = 0; mask < 2 ** program.inputs.length; mask++) {
    if (
      !worlds.every((w) => evaluate(program, (w ^ mask) >>> 0)[atom] === sign)
    ) {
      continue;
    }
    let cost = 0;
    for (let bits = mask; bits; bits &= bits - 1) {
      cost++;
    }
    if (cost < best) {
      best = cost;
      result.length = 0;
    }
    if (cost === best) {
      result.push(mask);
    }
  }
  return result;
}
