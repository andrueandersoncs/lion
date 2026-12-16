import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loop } from "./first.mjs";
import { generate } from "./generate.mjs";
import plans from "./plans.json";

// Intervene once on the shared producer. Check the full output independently
// using only one replacement per occurrence of the four distinct assignments.
export async function linked(data) {
  const program = data.programs["packages/core/src/logic/symbolic.ts"];
  const source = readFileSync(new URL("./first.mjs", import.meta.url), "utf8");
  const from = "p.not(test)";
  invariant.equal(source.split(from).length, 2);
  const url = `data:text/javascript;base64,${Buffer.from(source.replace(from, "test")).toString("base64")}`;
  const altered = await import(url);
  const previous = generate(program, plans);
  const expected = previous.split("\n"),
    diffs = [];
  for (const [i, s] of expected.entries()) {
    if (
      /^\s*(before|notYet) = (?:pruneFormula\()?and\(\1, not\((?:fits|holds|eq)\)\)/.test(
        s
      )
    ) {
      expected[i] = s.replace(/not\((fits|holds|eq)\)/, "$1");
      diffs.push(i + 1);
    }
  }
  invariant.deepEqual(diffs, [2299, 2426, 3298, 3342]);
  const changed = generate(program, plans, altered.loop);
  invariant.ok(changed === expected.join("\n"));
  const names = Object.keys(plans);
  for (const key of names) {
    invariant.notEqual(loop(plans[key]), altered.loop(plans[key]));
    const missing = { ...plans };
    delete missing[key];
    invariant.throws(() => generate(program, missing));
  }
  const trace = (fn) => {
    const out = [];
    fn(
      {
        read: (item) => item,
        and: (x, y) => x && y,
        not: (x) => !x,
        restrict: (x) => x,
        done: (x) => !x,
        emit: (x) => out.push(x),
        finish: (x) => out.push(x),
      },
      [true, true],
      true
    );
    return out;
  };
  invariant.deepEqual(trace(altered.first), [true, true, true]);
  invariant.deepEqual(trace((await import("./first.mjs")).first), [true]);
  return { diffs, missing: names.length };
}
