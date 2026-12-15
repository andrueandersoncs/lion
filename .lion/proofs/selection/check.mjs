import { deepStrictEqual as equal } from "node:assert/strict";

// F is bit 0 and N (no inheritance) is bit 1. A requirement fixes
// zero or more bits, positively or negatively, on the same candidate.
export function contracts(width) {
  const positive = [];
  const single = [];
  const signed = [];
  for (let mask = 0; mask < 2 ** width; mask++) {
    for (let value = 0; value <= mask; value++) {
      if ((value & mask) !== value) {
        continue;
      }
      const request = { mask, value };
      signed.push(request);
      if (mask === value) {
        positive.push(request);
      }
      if ((mask & (mask - 1)) === 0) {
        single.push(request);
      }
    }
  }
  return { base: [signed[0]], positive, single, signed };
}

export function meets({ bits }, { mask, value }) {
  return (bits & mask) === value;
}

function best(options, request) {
  let min = Number.POSITIVE_INFINITY;
  for (const option of options) {
    if (option.price < min && meets(option, request)) {
      min = option.price;
    }
  }
  return min;
}

function safe(full, kept, requests) {
  return requests.every((p) => best(full, p) === best(kept, p));
}

export function plans(rows) {
  return rows.map(([name, price, future, inherits]) => ({
    name,
    price,
    bits: Number(future) + 2 * Number(!inherits),
  }));
}

export function trial(full) {
  const families = contracts(2);
  const keys = Object.keys(families);
  equal(
    Object.values(families).map((r) => r.length),
    [1, 4, 5, 9]
  );
  const subsets = Array.from({ length: 8 }, (_, mask) => {
    const kept = full.filter((_, i) => mask & (1 << i));
    return {
      kept: kept.map((x) => x.name),
      safe: keys.map((k) => safe(full, kept, families[k])),
    };
  });
  const direct = subsets[2].safe;
  const pair = subsets[5].safe;
  const minimumKept = keys.map((_, i) =>
    Math.min(
      ...subsets.filter((row) => row.safe[i]).map((row) => row.kept.length)
    )
  );
  const table = Object.fromEntries(
    keys.map((k, i) => [k, [direct[i], pair[i]]])
  );
  const signatures = new Set(Object.values(table).map((v) => v.join())).size;
  return { table, subsets, results: { signatures, direct, pair, minimumKept } };
}

// One digit per complete truth profile. A digit says absent, kept at
// price 1 or 2, or dropped at price 1 or 2. Compare optimum prices by
// request against an independent check for a single replacement per row.
export function sweep() {
  const { positive, single, signed } = contracts(3);
  equal([positive.length, single.length, signed.length], [8, 7, 27]);
  let weightedCases = 0;
  let conjunctionErrors = 0;
  let fullPreserved = 0;
  let singlePreserved = 0;
  let positivePreserved = 0;
  const prices = [0, 1, 2, 1, 2];
  for (let code = 0; code < 5 ** 8; code++) {
    const kept = [];
    const dropped = [];
    let rest = code;
    for (let bits = 0; bits < 8; bits++) {
      const digit = rest % 5;
      rest = Math.floor(rest / 5);
      if (digit > 0) {
        (digit <= 2 ? kept : dropped).push({ bits, price: prices[digit] });
      }
    }
    if (!(kept.length && dropped.length)) {
      continue;
    }
    weightedCases++;
    const full = kept.concat(dropped);
    const replace = dropped.every((x) =>
      kept.some((y) => y.price <= x.price && (y.bits & x.bits) === x.bits)
    );
    const covered = safe(full, kept, positive);
    if (replace !== covered) {
      conjunctionErrors++;
    }
    if (covered) {
      positivePreserved++;
    }
    if (safe(full, kept, signed)) {
      fullPreserved++;
    }
    // For both signs of each feature a uniform replacement needs the
    // same bits. Each profile occurs only once in the entire family.
    if (safe(full, kept, single)) {
      singlePreserved++;
    }
  }
  equal(weightedCases, 5 ** 8 - 2 * 3 ** 8 + 1);
  return {
    results: {
      weightedCases,
      conjunctionErrors,
      fullPreserved,
      singleWithoutReplacement: singlePreserved > 0,
    },
    counts: { singlePreserved, positivePreserved },
  };
}

export function controls() {
  const { positive, signed } = contracts(3);
  const triple = [3, 5, 6, 7].map((bits) => ({ bits, price: 1 }));
  const pairs = triple.slice(0, -1);
  const cheaper = [
    { bits: 0, price: 1 },
    { bits: 1, price: 2 },
  ];
  const cheap = cheaper.slice(0, 1);
  const duplicates = ["a", "b"].map((name) => ({ name, bits: 1, price: 1 }));
  const one = duplicates.slice(0, 1);
  const f = { mask: 1, value: 1 };
  return {
    pairChecksMissTriple:
      safe(
        triple,
        pairs,
        signed.filter((q) => q.mask !== 7)
      ) && !safe(triple, pairs, positive),
    localCheapestFails:
      safe(cheaper, cheap, [positive[0]]) && !safe(cheaper, cheap, [f]),
    priceOnlyLosesMultiplicity:
      safe(duplicates, one, signed) &&
      duplicates.filter((x) => meets(x, f)).length !==
        one.filter((x) => meets(x, f)).length,
  };
}
