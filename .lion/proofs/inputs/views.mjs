// Two implementations with the same ordinary arguments. One reads through
// the active service, the other uses only the view supplied by the rule.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { Effect } from "effect";
import { createSession, safeStdlib } from "../../../packages/core/src/index.ts";
import { readsOnlyArguments } from "../../../packages/core/src/logic/terms.ts";
import {
  change,
  emit,
  grant,
  guards,
  out,
  pos,
  rel,
  select,
  session,
  valid,
  worlds,
} from "./forms.mjs";

const inputs = [
  grant,
  ["array/includes?", ["find", "?person", ["grant", "?person"]], "u"],
];
const ambient = safeStdlib["proof/valid?"];
const copies = [false, true].map((g) =>
  session([rel("grant"), ...(g ? [change(g)] : [])])
);
function supplied(flag, p, c) {
  return copies[Number(flag)](valid(p, c));
}
function run(mode, w, input, condition) {
  const observations = [];
  const check = (flag, p, c) => {
    equal(typeof flag, "boolean");
    if (mode === "supplied") {
      return Effect.succeed(supplied(flag, p, c));
    }
    if (mode === "ambient") {
      return ambient(p, c);
    }
    return Effect.map(ambient(p, c), (live) => {
      const local = supplied(flag, p, c);
      observations.push({ flag, live, local });
      return mode === "observe-supplied" ? local : live;
    });
  };
  const binding = { "trial/check": check };
  readsOnlyArguments(binding);
  const db = createSession({ environment: { ...safeStdlib, ...binding } });
  const body = select(["trial/check", input, ...condition.slice(1)]);
  db.evalSync(["begin", ...w.forms, ["rule", out, body]]);
  const read = () => db.evalSync(["find", "?x", out]).sort();
  const first = read();
  observations.length = 0;
  db.evalSync(change(!w.g));
  const next = read();
  return { first, next, observations };
}
let cases = 0,
  suppliedErrors = 0,
  ambientErrors = 0,
  instrumentationChanges = 0;
const evidence = [];
for (const [inputId, input] of inputs.entries()) {
  let disagreements = 0,
    reads = 0,
    failures = 0,
    misses = 0;
  let sample;
  for (const [name, g, test] of guards.slice(-2)) {
    for (const w of worlds) {
      cases++;
      const expected = test(!w.g) ? w.l : w.r;
      const live = run("ambient", w, input, g);
      const local = run("supplied", w, input, g);
      equal(live.first, test(w.g) ? w.l : w.r);
      equal(local.first, live.first);
      const bad = !same(live.next, expected);
      if (!same(local.next, expected)) {
        suppliedErrors++;
      }
      if (bad) {
        ambientErrors++;
        failures++;
      }
      for (const [mode, ref] of [
        ["observe-ambient", live],
        ["observe-supplied", local],
      ]) {
        const observed = run(mode, w, input, g);
        if (
          !(same(observed.next, ref.next) && same(observed.first, ref.first))
        ) {
          instrumentationChanges++;
        }
        if (mode === "observe-ambient") {
          const differing = observed.observations.filter(
            (x) => x.live !== x.local
          );
          reads += observed.observations.length;
          disagreements += differing.length;
          if (bad && !differing.length) {
            misses++;
          }
          if (bad && !sample) {
            sample = { id: w.id, name, expected, observed };
          }
        }
      }
    }
  }
  evidence.push({ inputId, reads, disagreements, failures, misses, sample });
}
const alt = session([
  ...worlds[1].forms,
  ["rule", ["grant", "?x"], ["lhs", "?x"]],
]);
const present = alt({ granted: grant, live: valid(pos, grant) });
const local = supplied(present.granted, pos, grant);
ok(present.granted);
emit({
  cases,
  suppliedErrors,
  ambientFails: ambientErrors > 0,
  inputDisagreement: evidence.some((r) => r.disagreements > 0),
  instrumentationChanges,
  equalRowsInsufficient: present.live !== local,
});
emit({ ambientErrors, evidence, control: { ...present, local } });
