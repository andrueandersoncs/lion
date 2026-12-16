// Fix n switches, a total output and permission to toggle each switch.
// Position i in a column gives the complete observation after choosing i.
// All methods below use the same equality of observations, including key order.
import invariant from "node:assert/strict";

function classes(n, key) {
  const names = new Map();
  const ids = Array.from({ length: n }, (_, i) => {
    const k = key(i);
    if (!names.has(k)) {
      names.set(k, names.size);
    }
    return names.get(k);
  });
  return { ids, size: names.size };
}
const dimensions = (n) => {
  const bits = Math.log2(n);
  invariant.ok(Number.isInteger(bits) && Number.isSafeInteger(n * (n - 1)));
  return Array.from({ length: bits }, (_, i) => 2 ** i);
};

// Refine through an extra change until no two memories split.
// Class numbers use the first occurrence and are stable under relabeling.
export function refine(values) {
  const keys = dimensions(values.length);
  let current = classes(values.length, (i) => values[i]);
  const sizes = [current.size];
  for (;;) {
    const ids = current.ids;
    const next = classes(ids.length, (i) =>
      [ids[i], ...keys.map((k) => ids[i ^ k])].join(",")
    );
    if (next.size === current.size) {
      invariant.deepEqual(next.ids, current.ids);
      return { sizes, ...current };
    }
    current = next;
    sizes.push(current.size);
  }
}

export function periods(values) {
  const stable = [],
    counter = new Int32Array(values.length);
  for (let d = 0; d < values.length; d++) {
    const i = values.findIndex((value, x) => value !== values[x ^ d]);
    if (i === -1) {
      stable.push(d);
    }
    counter[d] = i;
  }
  return { stable, counter };
}

// For the transform, any one-to-one assignment of distinct integer names
// works. A change preserves the output exactly when it has even intersection
// with every nonzero frequency. Use a basis of those parity questions.
function spectrum(ids) {
  const coefficients = ids.slice();
  for (const step of dimensions(ids.length)) {
    for (let x = 0; x < ids.length; x++) {
      if (x & step) {
        continue;
      }
      const a = coefficients[x],
        b = coefficients[x + step];
      coefficients[x] = a + b;
      coefficients[x + step] = a - b;
    }
  }
  return coefficients;
}
function parity(v) {
  let result = 0;
  for (let x = v; x; x &= x - 1) {
    result ^= 1;
  }
  return result;
}

export function encode(ids) {
  const n = ids.length;
  invariant.ok(ids.every((x) => Number.isInteger(x) && x >= 0 && x < n));
  const rows = [];
  const spectrumOf = spectrum(ids);
  for (let i = 1; i < n; i++) {
    if (!spectrumOf[i]) {
      continue;
    }
    let x = i;
    for (const r of rows) {
      x = Math.min(x, x ^ r);
    }
    if (x) {
      rows.push(x);
    }
  }
  const code = (x) => rows.reduce((v, r) => 2 * v + parity(r & x), 0);
  const read = [],
    representative = [];
  for (let i = 0; i < n; i++) {
    const label = code(i);
    if (read[label] === undefined) {
      read[label] = ids[i];
      representative[label] = i;
    }
    invariant.equal(read[label], ids[i]);
  }
  invariant.equal(read.length, 2 ** rows.length);
  invariant.equal(Object.keys(read).length, read.length);
  return { rows, read, representative, code };
}

// Human-readable example. The same current reply can demand different
// answers after exactly one further change. If the current partition is
// not stable some such pair must exist.
function example(ids, flags) {
  const seen = new Map();
  for (let i = 0; i < ids.length; i++) {
    const x = seen.get(ids[i]);
    if (x === undefined) {
      seen.set(ids[i], i);
      continue;
    }
    for (const flag of flags) {
      if (ids[x ^ flag] !== ids[i ^ flag]) {
        return { x, y: i, flag };
      }
    }
  }
  return null;
}

export function compare(labels, values) {
  const flags = dimensions(values.length);
  invariant.equal(flags.length, labels.length);
  invariant.equal(new Set(labels).size, labels.length);
  const { ids, size } = classes(values.length, (i) => {
    const key = JSON.stringify(values[i]);
    invariant.ok(typeof key === "string");
    return key;
  });
  const { sizes, ids: partition, size: future } = refine(ids);
  const { stable, counter } = periods(ids);
  const { rows, read, code, representative } = encode(ids);
  invariant.equal(future * stable.length, ids.length);
  invariant.equal(future, read.length);
  const minimal = classes(ids.length, code);
  invariant.deepEqual(minimal.ids, partition);
  for (let x = 0; x < ids.length; x++) {
    const c = code(x);
    invariant.equal(read[c], ids[x]);
    invariant.equal(code(representative[c]), c);
    invariant.equal(counter[x] < 0, c === 0);
    if (c !== 0) {
      invariant.notEqual(ids[counter[x]], ids[counter[x] ^ x]);
    }
    for (const f of flags) {
      invariant.equal(code(x ^ f), c ^ code(f));
    }
  }
  const hit = example(ids, flags);
  invariant.equal(!!hit, size < future);
  const which = (x) => labels.filter((_, i) => x & flags[i]);
  const exampleOf = hit && {
    left: which(hit.x),
    right: which(hit.y),
    toggle: which(hit.flag)[0],
    before: values[hit.x],
    after: [values[hit.x ^ hit.flag], values[hit.y ^ hit.flag]],
  };
  return {
    states: ids.length,
    today: size,
    sizes,
    future,
    bits: rows.length,
    invisible: flags.filter((k) => !code(k)).map((f) => which(f)[0]),
    periods: stable.length,
    basis: rows.map(which),
    example: exampleOf,
  };
}

export function control() {
  const labels = ["first", "second"];
  const pair = compare(labels, [0, 1, 1, 0]);
  const competing = compare(labels, [0, 1, 1, 1]);
  invariant.deepEqual(pair.basis, [labels]);
  invariant.equal(pair.bits, 1);
  invariant.equal(competing.bits, 2);
  invariant.equal(pair.invisible.length, 0);
  invariant.equal(pair.periods, 2);
  invariant.equal(competing.periods, 1);
  invariant.ok(competing.example);
  return { pair, competing };
}
