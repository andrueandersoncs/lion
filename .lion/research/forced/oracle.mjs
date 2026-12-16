// GF.FORCED. Two separate finite questions. First choose an action for
// each observed reply. Then ask what a programmer must explicitly retain
// to identify one complete assignment among many permitted programs.
import invariant from "node:assert/strict";

const actions = [0, 1];
const masks = [0, 1, 2, 3];
const permits = (mask, action) => Boolean(mask & (1 << action));

// A row is [observed bit, mask of permitted actions]. Strategies differing
// solely at an unobserved answer have the same observable restriction.
export function decisions(worlds) {
  for (const [r, mask] of worlds) {
    invariant.ok(actions.includes(r) && masks.includes(mask));
  }
  const direct = new Map();
  let total = 0;
  for (const a of actions) {
    for (const b of actions) {
      const plan = [a, b];
      if (worlds.every(([r, m]) => permits(m, plan[r]))) {
        total++;
        const observed = plan.map((x, r) =>
          worlds.some(([s]) => s === r) ? x : null
        );
        direct.set(JSON.stringify(observed), observed);
      }
    }
  }
  const common = actions.map((r) => {
    const group = worlds.filter(([s]) => s === r);
    return group.length ? group.reduce((n, [, m]) => n & m, 3) : null;
  });
  const allowed = common.map((m) =>
    m === null ? [null] : actions.filter((a) => permits(m, a))
  );
  const plans = allowed[0].flatMap((a) => allowed[1].map((b) => [a, b]));
  invariant.deepEqual([...direct.values()], plans);
  invariant.equal(
    plans.length === 1,
    common.every((m) => m === null || m === 1 || m === 2)
  );
  return { common, plans, total };
}

function strategies() {
  const result = {
    tested: 0,
    none: 0,
    unique: 0,
    ambiguous: 0,
    uninhabited: 0,
    spuriousTies: 0,
    conflict: 0,
    overlap: 0,
    examples: {},
  };
  // Each base-eight digit independently selects one reply and one mask.
  for (let code = 0; code < 512; code++) {
    const worlds = [0, 1, 2].map((i) => {
      const digit = Math.floor(code / 8 ** i) % 8;
      return [digit >> 2, digit & 3];
    });
    const { common, plans, total } = decisions(worlds);
    const kind = plans.length
      ? plans.length === 1
        ? "unique"
        : "ambiguous"
      : "none";
    result.tested++;
    result[kind]++;
    if (common.includes(null)) {
      result.uninhabited++;
    }
    const example = (name) => {
      result[name]++;
      result.examples[name] ??= { worlds, common, plans, total };
    };
    if (plans.length === 1 && total > 1) {
      example("spuriousTies");
    }
    // Every world individually admits some decision, no common policy.
    if (!plans.length && worlds.every(([, m]) => m !== 0)) {
      example("conflict");
    }
    if (plans.length === 1 && worlds.some(([, m]) => m === 3)) {
      example("overlap");
    }
  }
  return result;
}

const assignments = Array.from({ length: 16 }, (_, i) => i);
const bits = [1, 2, 4, 8];
const width = (m) => bits.filter((b) => m & b).length;

// Entries are complete assignments. Holding coordinate i fixes its bit
// to the original. Minimize over all 16 possible sets of disclosures.
export function disclosure(rows, original = 0) {
  invariant.ok(
    rows.includes(original) && rows.every((x) => assignments.includes(x))
  );
  invariant.equal(new Set(rows).size, rows.length);
  const mandatory = bits.filter((b) => rows.includes(original ^ b));
  const differences = rows
    .filter((x) => x !== original)
    .map((x) => x ^ original);
  const varies = differences.reduce((a, b) => a | b, 0);
  // A subset of its projection product is the whole product iff sizes agree.
  const product = rows.length === 2 ** width(varies);
  const sufficient = assignments.filter((held) => {
    const agreeing = rows.filter((x) => (x & held) === (original & held));
    const recovers = agreeing.length === 1;
    invariant.equal(
      recovers,
      differences.every((d) => (d & held) !== 0)
    );
    if (recovers) {
      invariant.ok(mandatory.every((b) => held & b));
    }
    return recovers;
  });
  const minimum = Math.min(...sufficient.map(width));
  const best = sufficient.filter((m) => width(m) === minimum);
  invariant.ok(minimum >= mandatory.length);
  if (product) {
    invariant.deepEqual(best, [varies]);
    invariant.equal(minimum, mandatory.length);
  }
  return { single: mandatory.length, product, minimum, best };
}

function jointSearch() {
  let tested = 0,
    product = 0,
    strict = 0,
    largestGap = 0,
    example;
  const gaps = [0, 0, 0, 0, 0];
  const minima = [0, 0, 0, 0, 0];
  // Bit zero is always set. Bits 1..15 are independent membership flags.
  for (let mask = 1; mask < 2 ** 16; mask += 2) {
    const rows = assignments.filter((x) => mask & (1 << x));
    const entry = disclosure(rows);
    const gap = entry.minimum - entry.single;
    minima[entry.minimum]++;
    gaps[gap]++;
    tested++;
    product += Number(entry.product);
    strict += Number(gap > 0);
    if (gap > largestGap) {
      largestGap = gap;
      example = { rows, ...entry };
    }
  }
  const pair = { rows: [0, 3], ...disclosure([0, 3]) };
  invariant.deepEqual(pair.best, [1, 2]);
  return { tested, product, strict, largestGap, gaps, minima, pair, example };
}

// Here the two *actions* are choices of one guard for the entire program.
// Its author picks before the reply is known, so all rows share one class.
// Callback events are observable even when all return values coincide.
const absence = (read, fallback) => read() ?? fallback();
const falsity = (read, fallback) => read() || fallback();
export function observe(input, alternative, fallback) {
  const calls = [];
  const value = (alternative ? falsity : absence)(
    () => {
      calls.push("read");
      return input;
    },
    () => {
      calls.push("fallback");
      return fallback();
    }
  );
  return { value, calls };
}
function zeroExample() {
  const rows = [
    ["undefined", undefined, 0, true],
    ["null", null, 0, true],
    ["ordinary", 7, 7, false],
    ["zero", 0, 0, false],
  ].map(([label, input, expected, required]) => {
    const bodies = actions.map((i) => observe(input, i, () => 0));
    const mask = (test) =>
      bodies.reduce((n, x, i) => (test(x) ? n | (1 << i) : n), 0);
    const trace = required ? ["read", "fallback"] : ["read"];
    return {
      label,
      bodies,
      typed: mask((o) => typeof o.value === "number"),
      returned: mask((o) => o.value === expected),
      observed: mask(
        (o) =>
          o.value === expected &&
          o.calls.length === trace.length &&
          trace.every((k, i) => k === o.calls[i])
      ),
    };
  });
  const count = (name, worlds = rows) =>
    decisions(worlds.map((row) => [0, row[name]])).plans.length;
  const typed = count("typed"),
    returned = count("returned"),
    observed = count("observed"),
    withoutZero = count("observed", rows.slice(0, -1));
  return { typed, returned, observed, withoutZero, rows };
}
export function oracle() {
  const strategy = strategies(),
    joint = jointSearch(),
    zero = zeroExample();
  const metrics = {
    exhaustive:
      strategy.tested === 512 &&
      [
        strategy.unique,
        strategy.none,
        strategy.ambiguous,
        strategy.conflict,
        strategy.overlap,
        strategy.spuriousTies,
      ].every((x) => x > 0),
    coupled:
      joint.tested === 32_768 &&
      joint.product === 16 &&
      joint.strict > 0 &&
      joint.pair.single === 0 &&
      joint.pair.minimum === 1,
    zero:
      zero.typed === 2 &&
      zero.returned === 2 &&
      zero.observed === 1 &&
      zero.withoutZero === 2,
  };
  return { metrics, strategy, joint, zero };
}
if (import.meta.main) {
  console.log(JSON.stringify(oracle()));
}
