// No implementation edits. Directly evaluate expressions against the source.
import { ok } from "node:assert/strict";
import { createSession, safeStdlib } from "../../../packages/core/src/index.ts";

const A = ["grant", "a"],
  B = ["grant", "b"];
const bit = (n, i) => Boolean(n & (2 ** i));
const worlds = [0, 1, 2, 3];
const cond = (guard, t, e) => ["cond", [guard, t], ["else", e]];
const quote = (x) => ["quote", x];
const edits = [
  ["fact", A],
  ["fact", B],
  ["retract", A],
  ["retract", B],
];
const wrap = (word, e) =>
  word.reduceRight((x, a) => ["assuming", edits[a], x], e);
const move = (w, a) => (a < 2 ? w | (2 ** a) : w & ~(2 ** (a - 2)));
const words = [
  [],
  ...worlds.map((i) => [i]),
  ...worlds.flatMap((i) => worlds.map((j) => [i, j])),
];
const start = (mask, environment = safeStdlib) => {
  const session = createSession({ environment });
  const facts = [["pin", "same"], ...[A, B].filter((_, i) => bit(mask, i))];
  session.evalSync([
    "begin",
    ["relation", "grant", ["id"]],
    ["relation", "pin", ["item"]],
    ["fact", ...facts],
  ]);
  // A bare ground call returns a question. Require its answer explicitly.
  return (form, raw = false) =>
    raw ? session.evalSync(form) : session.evalSync({ answer: form }).answer;
};
const at = worlds.map((w) => start(w));
const proof = at[1](["proof/prove", A]);
ok(proof.proved);
const old = quote(proof);
const valid = (x) => ["proof/valid?", x, quote(A)];
const check = valid(old);
const pick = (x) => cond(x, old, old);
const monitor = (x) => valid(pick(x));
const branch = (x) => cond(x, check, check);
const taut = cond(B, true, true);
const show = (xs) => console.log(JSON.stringify(xs));

export {
  A,
  at,
  B,
  bit,
  branch,
  check,
  cond,
  edits,
  monitor,
  move,
  old,
  pick,
  proof,
  quote,
  show,
  start,
  taut,
  words,
  worlds,
  wrap,
};
