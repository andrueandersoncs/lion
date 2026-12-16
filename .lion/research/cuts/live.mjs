// Author the positive ground question once and supply prices. No separate
// enumeration of every proof. The same statement generates the ordinary
// Lion setup and the original plan controls. Keep every trial in memory.
import invariant from "node:assert/strict";
import { createSession } from "@lionlang/core";
import { reader } from "./boundary.mjs";
import { derive, verify } from "./language.mjs";
import { program } from "./plans.mjs";

export function live(input, budget = Number.POSITIVE_INFINITY) {
  const { supports, prices } = input;
  const setup = program(supports, prices).slice(0, -2);
  const question = {
    setup,
    query: ["ok", 1],
    facts: prices.map((_, i) => ["piece", i]),
  };
  const calls = [];
  const read = reader(question);
  const candidate = derive(input, budget, (xs) => {
    const result = read(xs);
    calls.push([
      xs,
      result === null ? null : result.slice().sort((a, b) => a - b),
    ]);
    return result;
  });
  invariant.deepEqual(calls, candidate.log);
  if (candidate.status === "unknown") {
    return { candidate, calls: calls.length };
  }
  invariant.ok(verify(input, candidate));
  const s = createSession();
  s.evalSync(setup);
  const view = {
    answer: ["query", question.query],
    clear: ["query", ["clear", 1]],
    monitored: ["query", ["monitored", 1]],
  };
  const before = s.evalSync(view);
  const explanation = s.evalSync(["why", question.query]);
  const sensitivity = s.evalSync(["proof/sensitivity", question.query]);
  const previews = candidate.cuts.map((indices) => {
    const edits = indices.map((i) => ["retract", question.facts[i]]);
    const after = edits.length
      ? s.evalSync(["assuming", ...edits, view])
      : before;
    invariant.deepEqual(after, { answer: [], clear: [{}], monitored: [{}] });
    invariant.deepEqual(s.evalSync(view), before);
    return { edits, after };
  });
  return {
    candidate,
    calls: calls.length,
    before,
    explanation,
    sensitivity,
    previews,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      live(
        JSON.parse(process.argv[2]),
        Number(process.argv[3] ?? Number.POSITIVE_INFINITY)
      )
    )
  );
}
