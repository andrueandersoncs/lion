import { deepStrictEqual as equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emit } from "./model.mjs";

// Indices are bit sets. The independent oracle compares full result tables
// after each deletion mask. The candidate only compares neighboring subsets.
const result = {
  tables: 0,
  booleanPairs: 0,
  leastErrors: 0,
  signatureErrors: 0,
  stepErrors: 0,
  factorErrors: 0,
  pairErrors: 0,
  nativeErrors: 0,
  todayInsufficient: false,
  globalOverstates: false,
  additionBreaks: false,
};
const examples = {};
const subset = (a, b) => (a & b) === a;
function scan(xs, native = false) {
  const worlds = xs.map((_, i) => i);
  const bits = worlds.filter((i) => i && !(i & (i - 1)));
  const profile = worlds.map((w) =>
    JSON.stringify(worlds.map((d) => xs[w & ~d]))
  );
  const immediate = worlds.map((w) =>
    bits.reduce((k, b) => (xs[w] === xs[w & ~b] ? k : k | b), 0)
  );
  const core = worlds.map((w) =>
    worlds.reduce((k, s) => (subset(s, w) ? k | immediate[s] : k), 0)
  );
  let errors = 0;
  for (const w of worlds) {
    const cls = worlds.filter((u) => profile[u] === profile[w]);
    const least = cls.filter((u) => cls.every((v) => subset(u, v)));
    if (least.length !== 1 || least[0] !== core[w]) {
      errors++;
      if (!native) {
        result.leastErrors++;
      }
    }
    for (const v of worlds) {
      if ((profile[w] === profile[v]) !== (core[w] === core[v])) {
        errors++;
        if (!native) {
          result.signatureErrors++;
        }
      }
      if (core[w & ~v] !== core[core[w] & ~v]) {
        errors++;
        if (!native) {
          result.stepErrors++;
        }
      }
    }
    if (native) {
      continue;
    }
    if (!result.todayInsufficient && xs[immediate[w]] !== xs[w]) {
      result.todayInsufficient = true;
      examples.today = { xs, w, immediate: immediate[w], core: core[w] };
    }
    if (!result.globalOverstates && (core.at(-1) & w) !== core[w]) {
      result.globalOverstates = true;
      examples.global = { xs, w, local: core[w], all: core.at(-1) };
    }
    if (!result.additionBreaks) {
      const added = bits.find((b) => !(w & b) && xs[w | b] !== xs[core[w] | b]);
      if (added) {
        result.additionBreaks = true;
        examples.addition = { xs, w, core: core[w], added };
      }
    }
  }
  if (native) {
    result.nativeErrors += errors;
  }
  return { xs, worlds, core, profile };
}
function compare(a, b, native = false) {
  const determines = a.worlds.every((u) =>
    a.worlds.every(
      (v) => a.profile[u] !== a.profile[v] || b.profile[u] === b.profile[v]
    )
  );
  const contains = a.worlds.every((u) => subset(b.core[u], a.core[u]));
  const joint = a.worlds.map((u) => JSON.stringify([a.xs[u], b.xs[u]]));
  // Derive the joint representative by looking for the first profile-equal
  // subset in increasing cardinality-independent binary order.
  const exact = a.worlds.every((u) => {
    const least = a.worlds.find(
      (v) =>
        subset(v, u) && a.worlds.every((d) => joint[u & ~d] === joint[v & ~d])
    );
    return least === (a.core[u] | b.core[u]);
  });
  if (native) {
    if (determines !== contains || !exact) {
      result.nativeErrors++;
    }
  } else {
    if (determines !== contains) {
      result.factorErrors++;
    }
    if (!exact) {
      result.pairErrors++;
    }
  }
  return determines;
}
const tables = [];
for (let n = 0; n < 3 ** 8; n++) {
  const xs = Array.from({ length: 8 }, (_, i) => Math.floor(n / 3 ** i) % 3);
  const row = scan(xs);
  if (!xs.includes(2)) {
    tables.push(row);
  }
  result.tables++;
}
equal(tables.length, 256);
for (const a of tables) {
  for (const b of tables) {
    compare(a, b);
    result.booleanPairs++;
  }
}
const encoded = JSON.parse(
  readFileSync(new URL("native.jsonl", import.meta.url), "utf8").split("\n")[2]
);
const reports = {};
for (const [name, modes] of Object.entries(encoded)) {
  const scans = Object.fromEntries(
    Object.entries(modes).map(([k, xs]) => [k, scan(xs, true)])
  );
  const items = Object.entries(scans);
  reports[name] = Object.fromEntries(
    items.map(([k, a]) => [
      k,
      {
        retained: a.core[63],
        representatives: [...new Set(a.core)].sort((x, y) => x - y),
        determines: items
          .filter(([, b]) => compare(a, b, true))
          .map(([j]) => j),
      },
    ])
  );
}
equal(Object.keys(reports).length, 5);
emit(result);
emit({ examples, reports });
