// Relaxed problem. A word keeps its original order. Each entry is a
// nonrecursive word of 2..8 labels. No interning of equal operand requests.
import invariant from "node:assert/strict";

const one = 1000;
export function index(words) {
  const vocabulary = new Map();
  const ranges = [];
  for (const word of words) {
    invariant.ok(
      word.every((s) => typeof s === "string" && s.length && !s.includes(","))
    );
    const ends = word.map(() => []);
    for (let start = 0; start < word.length; start++) {
      let key = word[start];
      for (let i = start + 1; i < Math.min(word.length, start + 8); i++) {
        key += `,${word[i]}`;
        let t = vocabulary.get(key);
        if (!t) {
          t = { key, size: i - start + 1, matches: 0, price: 0 };
          vocabulary.set(key, t);
        }
        t.matches++;
        ends[i].push(t);
      }
    }
    ranges.push(ends);
  }
  for (const t of vocabulary.values()) {
    t.price = one + Math.floor((one * (t.size + 1)) / t.matches);
  }
  return { vocabulary, ranges };
}
// A literal is always an alternative. A word can end in any available
// entry ending there, preceded by an optimal prefix on the same prices.
function choose(ranges, banned) {
  const usage = new Map(),
    plan = [];
  let units = 0;
  for (const ends of ranges) {
    const best = [0],
      last = [];
    for (const [i, candidates] of ends.entries()) {
      let cost = best[i] + one,
        pick;
      for (const t of candidates) {
        if (banned.has(t)) {
          continue;
        }
        const option = best[i + 1 - t.size] + t.price;
        if (option < cost) {
          cost = option;
          pick = t;
        }
      }
      best.push(cost);
      last.push(pick);
    }
    const taken = [];
    for (let pos = ends.length; pos > 0; ) {
      const t = last[pos - 1];
      if (t) {
        usage.set(t, (usage.get(t) ?? 0) + 1);
        pos -= t.size;
        taken.push([pos, t.key]);
      } else {
        pos--;
      }
    }
    plan.push(taken.reverse());
    units += best.at(-1);
  }
  return { usage, plan, units };
}
export function solve(words, detailed = false) {
  const { vocabulary, ranges } = index(words);
  const total = words.reduce((n, w) => n + w.length, 0);
  const free =
    one * words.reduce((n, w) => n + w.length - Math.ceil(w.length / 8), 0);
  const banned = new Set();
  let bound,
    iterations = 0;
  for (;;) {
    const { usage, plan, units } = choose(ranges, banned);
    bound ??= one * total - units;
    iterations++;
    const before = banned.size;
    let coverage = 0,
      uses = 0,
      body = 0;
    for (const [t, count] of usage) {
      invariant.ok(count <= t.matches);
      if (count * (t.size - 1) <= t.size + 1) {
        banned.add(t);
      }
      uses += count;
      coverage += t.size * count;
      body += t.size;
    }
    if (banned.size === before) {
      const headers = usage.size;
      const gain = one * (coverage - uses - headers - body);
      invariant.ok(gain >= 0 && gain <= bound && bound <= free);
      return {
        free,
        bound,
        gain,
        total,
        uses,
        headers,
        body,
        coverage,
        iterations,
        entries: vocabulary.size,
        ...(detailed ? { plan } : {}),
      };
    }
  }
}
// Recount the installed program by reading actual labels at each
// reported location. Repeated and overlapping applications must pay.
export function audit(words, result) {
  invariant.equal(words.length, result.plan.length);
  const definitions = new Set();
  let used = 0,
    paid = 0,
    total = 0;
  for (const [i, word] of words.entries()) {
    total += word.length;
    let pos = 0;
    for (const [start, key] of result.plan[i]) {
      const pattern = key.split(",");
      invariant.ok(
        Number.isInteger(start) &&
          start >= pos &&
          pattern.length >= 2 &&
          pattern.length <= 8
      );
      invariant.deepEqual(word.slice(start, start + pattern.length), pattern);
      paid += start - pos + 1;
      pos = start + pattern.length;
      used++;
      definitions.add(key);
    }
    paid += word.length - pos;
  }
  for (const key of definitions) {
    paid += key.split(",").length + 1;
  }
  invariant.deepEqual(
    [total, used, definitions.size, one * (total - paid)],
    [result.total, result.uses, result.headers, result.gain]
  );
  return paid;
}
