// Derive all conversations from calls of one ordinary program. World inputs
// must be constant during one fresh call and observable only via read.
import invariant from "node:assert/strict";
import { least, range, reply, same, subset } from "../maxima/language.mjs";

function run(all, answer, readWorld) {
  const events = [];
  function read(i) {
    invariant.ok(all.includes(i), "Undeclared input");
    const bit = readWorld(i);
    invariant.equal(typeof bit, "boolean");
    events.push([i, bit]);
    return bit;
  }
  const result = answer(read);
  const value = { events, result };
  invariant.deepEqual(
    JSON.parse(JSON.stringify(value)),
    value,
    "Expected a public JSON reply"
  );
  return value;
}
function index(bits) {
  invariant.ok(Number.isSafeInteger(bits) && bits >= 0);
  return range(bits);
}
export function discover(bits, answer, limit = Number.POSITIVE_INFINITY) {
  invariant.ok(
    limit === Number.POSITIVE_INFINITY ||
      (Number.isSafeInteger(limit) && limit >= 0)
  );
  const all = index(bits);
  const pending = [[]],
    records = [];
  while (pending.length) {
    if (records.length === limit) {
      return { status: "unknown", calls: records.length };
    }
    const prefix = pending.pop();
    const selected = new Map(prefix);
    const row = run(all, answer, (i) => selected.get(i) ?? false);
    const t = row.events;
    invariant.deepEqual(
      t.slice(0, prefix.length),
      prefix,
      "Repeated run changed its questions"
    );
    // For each genuinely new question, the false answer is already being
    // tried. Queue the opposite answer after exactly the same history.
    for (let j = prefix.length; j < t.length; j++) {
      const [i, v] = t[j];
      if (!selected.has(i)) {
        invariant.equal(v, false);
        pending.push([...t.slice(0, j), [i, true]]);
        selected.set(i, v);
      }
    }
    records.push(row);
  }
  return { status: "complete", records };
}

// Recheck a supplied proof without trusting the discovery order or stack.
// "full" is measured only in the largest number of distinct observations,
// so the count is independent of the number of unobserved switches.
export function check(bits, answer, proof) {
  const all = index(bits);
  invariant.equal(proof.status, "complete");
  invariant.ok(Array.isArray(proof.records) && proof.records.length > 0);
  const rows = [];
  let depth = 0;
  for (const value of proof.records) {
    const fixed = new Map(value.events);
    const fresh = run(all, answer, (i) => fixed.get(i) ?? false);
    invariant.deepEqual(fresh, value);
    invariant.ok(same(fresh.result, value.result), "Changed payload");
    const need = all.filter((i) => fixed.get(i) === true);
    const top = all.filter((i) => fixed.get(i) !== false);
    invariant.equal(fixed.size, need.length + bits - top.length);
    for (const other of rows) {
      invariant.ok(
        !(subset(other.need, top) && subset(need, other.top)),
        "Overlapping executions"
      );
    }
    rows.push({ need, top, value: structuredClone(fresh) });
    depth = Math.max(depth, fixed.size);
  }
  const covered = rows.reduce(
    (sum, r) =>
      sum + (1n << BigInt(depth - (bits - r.top.length + r.need.length))),
    0n
  );
  invariant.equal(covered, 1n << BigInt(depth), "Incomplete executions");
  const q = { n: bits, status: "complete", rows };
  return {
    at: (xs) => reply(q, xs).value,
    decide(known, predicate) {
      const possible = new Set();
      invariant.ok(
        Array.isArray(known) &&
          known.every((x) => Array.isArray(x) && x.length === 2)
      );
      const info = new Map(known);
      invariant.ok(
        known.every(
          ([i, b]) =>
            all.includes(i) && typeof b === "boolean" && info.get(i) === b
        )
      );
      for (const row of rows) {
        if (
          row.value.events.every(([i, b]) => !info.has(i) || info.get(i) === b)
        ) {
          const v = predicate(structuredClone(row.value));
          invariant.equal(typeof v, "boolean");
          possible.add(v);
        }
      }
      invariant.ok(possible.size > 0);
      return { possible: possible.has(true), guaranteed: !possible.has(false) };
    },
    edit: (xs, prices, want, locked = []) => least(q, xs, prices, want, locked),
  };
}
