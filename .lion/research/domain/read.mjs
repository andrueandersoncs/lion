// GF.DOMAIN. Independent replay on finite, acyclic JSON certificates.
// Inputs use safe integer Numbers. Intermediate coefficients are unbounded
// BigInts. Declaration labels are checked for syntax but never grant a right.
const invalid = Symbol("invalid certificate");
function requireShape(condition) {
  if (!condition) {
    throw invalid;
  }
}
function record(value) {
  requireShape(value !== null && typeof value === "object");
  const proto = Object.getPrototypeOf(value);
  requireShape(proto === Object.prototype || proto === null);
  return value;
}
function whole(value) {
  requireShape(typeof value === "number");
  if (!Number.isSafeInteger(value)) {
    throw new RangeError("Expected a safe integer Number in certificate data");
  }
  return BigInt(value);
}
function variables(raw) {
  const terms = new Map();
  for (const [name, value] of Object.entries(record(raw))) {
    const k = whole(value);
    if (k !== 0n) {
      terms.set(name, k);
    }
  }
  return terms;
}

// In a licensed nonzero combination, the strongest relation wins.
// Zero multiples contribute no strictness, signs, or integer requirements.
const relations = ["=", ">=", ">"];
function parse(raw) {
  const { relation, sum, constant } = record(raw);
  const strength = relations.indexOf(relation);
  requireShape(strength >= 0);
  return { strength, terms: variables(sum), offset: whole(constant) };
}
function same(a, b) {
  return (
    a.strength === b.strength &&
    a.offset === b.offset &&
    a.terms.size === b.terms.size &&
    [...a.terms].every(([v, k]) => b.terms.get(v) === k)
  );
}
function sum(rows, from) {
  const terms = new Map();
  let strength = 0;
  let offset = 0n;
  for (const pair of from) {
    requireShape(Array.isArray(pair) && pair.length === 2);
    const [index, factor] = pair;
    requireShape(
      Number.isSafeInteger(index) && index >= 0 && index < rows.length
    );
    const k = whole(factor);
    if (k === 0n) {
      continue;
    }
    const source = rows[index];
    requireShape(source.strength === 0 || k > 0n);
    strength = Math.max(strength, source.strength);
    offset += k * source.offset;
    for (const [name, value] of source.terms) {
      const updated = (terms.get(name) ?? 0n) + k * value;
      if (updated === 0n) {
        terms.delete(name);
      } else {
        terms.set(name, updated);
      }
    }
  }
  return { strength, terms, offset };
}

function divisor(terms) {
  let common = 0n;
  for (const k of terms.values()) {
    let other = k < 0n ? -k : k;
    while (other !== 0n) {
      [common, other] = [other, common % other];
    }
  }
  return common || 1n;
}

// Normalize by the Euclidean remainder, so negative right sides round
// toward minus infinity. An indivisible equality ends the entire proof.
function cut(line) {
  const g = divisor(line.terms);
  const n = line.strength === 2 ? line.offset - 1n : line.offset;
  const residue = ((n % g) + g) % g;
  if (line.strength === 0 && residue !== 0n) {
    return null;
  }
  for (const [name, k] of line.terms) {
    line.terms.set(name, k / g);
  }
  return {
    strength: Math.min(1, line.strength),
    terms: line.terms,
    offset: (n - residue) / g,
  };
}
function linear(rows, steps, note) {
  requireShape(Array.isArray(steps) && steps.length > 0);
  for (const [i, step] of steps.entries()) {
    const { from, tightened } = record(step);
    requireShape(Array.isArray(from) && typeof tightened === "boolean");
    const result = sum(rows, from);
    if (tightened) {
      note(i, result.terms);
      const next = cut(result);
      if (next === null) {
        requireShape(i === steps.length - 1);
        return;
      }
      rows.push(next);
    } else {
      rows.push(result);
    }
  }
  const { strength, terms, offset } = rows.at(-1);
  const holds = [offset === 0n, offset >= 0n, offset > 0n];
  requireShape(terms.size === 0 && !holds[strength]);
}

// A child must inherit the ordered parent premises and add exactly its
// own side of the split. Neither a new premise nor a swapped side is valid.
function replay(root) {
  const pending = [{ node: root, path: [] }];
  const uses = [];
  while (pending.length) {
    const { node, path, expected } = pending.pop();
    const { kind, sorts, constraints } = record(node);
    requireShape(kind === undefined || kind === "linear" || kind === "split");
    if (sorts !== undefined) {
      requireShape(
        Object.values(record(sorts)).every(
          (v) => v === "integer" || v === "real"
        )
      );
    }
    requireShape(Array.isArray(constraints));
    const rows = Array.from(constraints, parse);
    if (expected) {
      requireShape(
        rows.length === expected.length &&
          rows.every((row, i) => same(row, expected[i]))
      );
    }
    const note = (step, terms) =>
      uses.push({ path, step, names: [...terms.keys()].sort() });
    if (kind === "split") {
      const terms = variables(node.expr);
      const bound = whole(node.bound);
      requireShape(terms.size > 0);
      note(null, terms);
      const opposite = new Map([...terms].map(([name, k]) => [name, -k]));
      const low = { strength: 1, terms: opposite, offset: bound };
      const high = { strength: 1, terms, offset: -bound - 1n };
      pending.push(
        { node: node.high, path: [...path, "high"], expected: [...rows, high] },
        { node: node.low, path: [...path, "low"], expected: [...rows, low] }
      );
    } else {
      linear(rows, node.steps, note);
    }
  }
  return uses;
}

// Visit the split first, then its low and high subproofs. A null step is
// the split, a numeric step is a zero-based position in a linear proof.
// null as a whole reply means no assignment can validate this derivation.
export function requirements(cert) {
  try {
    return replay(cert);
  } catch (error) {
    if (error === invalid) {
      return null;
    }
    throw error;
  }
}
export function read(cert) {
  const uses = requirements(cert);
  return uses === null
    ? null
    : [...new Set(uses.flatMap((u) => u.names))].sort();
}
