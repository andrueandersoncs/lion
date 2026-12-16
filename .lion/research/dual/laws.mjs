import invariant from "node:assert/strict";
import { schedule } from "../lift/schedule.mjs";
import { algebra, questions } from "./derive.mjs";
import { ask, combine } from "./law.mjs";

function tables(u) {
  const counts = { lawful: [], noLeft: [], noRight: [], noDiagonal: [] };
  const bits = [false, true];
  for (let mask = 0; mask < 16; mask++) {
    const op = (a, b) => !!(mask & (1 << (2 * Number(a) + Number(b))));
    const left = bits.every((x) => op(u, x) === x),
      right = bits.every((x) => op(x, u) === x),
      diagonal = bits.every((x) => op(x, x) === x);
    if (left && right && diagonal) {
      counts.lawful.push(mask);
      for (const x of bits) {
        for (const y of bits) {
          invariant.equal(op(x, y), combine(u, x, y));
        }
      }
      invariant.equal(algebra(u).op, op(false, true) ? "or" : "and");
    }
    if (right && diagonal) {
      counts.noLeft.push(mask);
    }
    if (left && diagonal) {
      counts.noRight.push(mask);
    }
    if (left && right) {
      counts.noDiagonal.push(mask);
    }
  }
  invariant.deepEqual(
    Object.values(counts).map((x) => x.length),
    [1, 2, 2, 2]
  );
  return counts;
}

export function laws() {
  const results = [tables(false), tables(true)];
  const { examples } = schedule();
  const modes = [];
  for (const { op, eager, short } of examples) {
    const u = questions[op],
      bad = new Error("invalid suffix");
    // The first symbolic comparison has simplified to a known constant.
    // Replay its actual value and a failure on the second read. No claim
    // about the representation of an open formula is made by this test.
    invariant.equal(eager.trace[1], String(!u));
    const observe = (all) => {
      const trace = [];
      const run = () =>
        ask(u, all, [!u, bad], (x) => {
          if (x === bad) {
            trace.push("value");
            throw bad;
          }
          trace.push("number", String(x));
          return x;
        });
      if (all) {
        invariant.throws(run, (e) => e === bad);
      } else {
        invariant.deepEqual(run(), { truth: !u, index: 0 });
      }
      invariant.deepEqual(trace, all ? eager.trace : short.trace);
      return trace;
    };
    invariant.equal(eager.result.error, "LogicError");
    invariant.deepEqual(short.result, { ok: [] });
    modes.push({ op, all: observe(true), first: observe(false) });
  }
  return { results, modes };
}
if (import.meta.main) {
  console.log(JSON.stringify(laws()));
}
