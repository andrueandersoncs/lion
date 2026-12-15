import { deepStrictEqual as equal } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  absent,
  change,
  emit,
  grant,
  guards,
  out,
  select,
  session,
  worlds,
} from "./forms.mjs";

const result = {
  cases: 64,
  extraArgumentErrors: 0,
  wrongArgumentErrors: 0,
  bothMentionsErrors: 0,
  siblingOnlyErrors: 0,
  proofValueErrors: 0,
  initialErrors: 0,
  reverseErrors: 0,
};
const trials = [];
for (const local of [false, true]) {
  for (const sibling of [false, true]) {
    const label = local
      ? sibling
        ? "bothMentionsErrors"
        : "extraArgumentErrors"
      : sibling
        ? "siblingOnlyErrors"
        : "wrongArgumentErrors";
    const lost = {};
    for (const [name, gate, test] of guards.slice(-2)) {
      const [fn, certificate, claim] = gate;
      const pull = [
        "array/at",
        ["array/make", certificate, local ? grant : ["other", "fixed"]],
        0,
      ];
      const choose = select([fn, pull, claim]);
      const body = sibling ? ["and", ["or", grant, absent], choose] : choose;
      for (const w of worlds) {
        const run = session([...w.forms, ["rule", out, body]]);
        const expected = (flag) => (test(flag) ? w.l : w.r);
        function inspect(flag, key) {
          const observed = run(["find", "?x", out]).sort();
          const direct = run(["find", "?x", body]).sort();
          equal(direct, expected(flag));
          if (!same(run(pull), run(certificate))) {
            result.proofValueErrors++;
          }
          if (!same(observed, direct)) {
            result[key]++;
            const k = name + (w.g ? "-remove" : "-add");
            lost[k] ??= { n: 0, example: { id: w.id, direct, observed } };
            lost[k].n++;
          }
        }
        inspect(w.g, "initialErrors");
        run(["fact", ["other", "noise"]]);
        inspect(w.g, "initialErrors");
        run(change(!w.g));
        inspect(!w.g, label);
        run(change(w.g));
        inspect(w.g, "reverseErrors");
      }
    }
    trials.push({ label, local, sibling, lost });
  }
}
emit(result);
emit({ trials });
