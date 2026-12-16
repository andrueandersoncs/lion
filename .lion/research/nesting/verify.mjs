import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { levels, screen } from "./screen.mjs";
import { solve } from "./select.mjs";
import { oracle } from "./tiny.mjs";

const study = screen();
const tiny = oracle(solve);
const law = proof();
const [basic, strict] = study.profiles;
const { expression, statement, body } = basic.scopes;
const threshold = 1000 * study.needed;
invariant.equal(
  study.reference + study.language + basic.held.bootstrap,
  study.start
);
invariant.equal(study.needed, 6252);
for (const row of study.profiles) {
  for (const level of levels) {
    const s = row.scopes[level];
    invariant.equal(s.ts + s.lion, s.unrestricted);
    invariant.equal(s.total + row.fixed, study.start);
    invariant.equal(s.total - s.paid, s.coverage - s.uses - s.headers - s.body);
    invariant.ok(s.free <= s.unrestricted * 1000);
    invariant.ok(s.bound <= s.free && s.gain <= s.bound);
  }
}
invariant.equal(tiny.longer.missed > 0, true);
invariant.equal(tiny.longer.profitable > 0, true);
invariant.equal(tiny.extra[2].optimum, 2000);
invariant.equal(tiny.extra[2].gain, 0);
const metrics = {
  census:
    study.sources === 196 && study.specs === 52 && study.language === 3532,
  disjoint: study.spans.all === 7135,
  nested: expression.ts > study.spans.retained,
  free: expression.unrestricted >= study.needed,
  wider:
    statement.unrestricted > expression.unrestricted &&
    body.unrestricted > statement.unrestricted,
  expression: expression.bound >= threshold,
  function: body.bound >= threshold,
  selected: body.gain >= threshold,
  sensitive: levels.every((k) => basic.scopes[k].gain > strict.scopes[k].gain),
  exhaustive:
    tiny.tested === 480 && tiny.longer.tested === 2047 && tiny.controls === 5,
  laws: law.proof.length === 21 && law.rejected >= 18,
  parity: false,
};
console.log(JSON.stringify({ study, tiny, law, metrics }));
