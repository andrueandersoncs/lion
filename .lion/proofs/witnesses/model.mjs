// Bit order within a path is link, badge, open. The two path blocks
// are independent. All comparisons of worlds keep the same rule text.
import { createSession } from "../../../packages/core/src/index.ts";
export const names = ["a", "b"];
export const facts = names.flatMap((y) => [
  ["link", "u", y],
  ["badge", "u", y],
  ["open", y],
]);
export const states = Array.from({ length: 2 ** facts.length }, (_, i) => i);
export const inputs = (w) => facts.filter((_, i) => w & (1 << i));
const [link, badge, via] = ["link", "badge", "via"].map((n) => [n, "?x", "?y"]);
const base = ["rule", via, link],
  extra = ["rule", via, link, badge];
export const plans = {
  single: [base],
  duplicate: [base, base],
  badge: [extra, base],
  plain: [base, extra],
  independent: [base, ["rule", via, badge]],
};
const head = ["access", "?x"],
  gate = ["open", "?y"];
export const claim = ["access", "u"];
export const polarity = (ok) => (ok ? claim : ["not", claim]);
export const rules = (plan) => [
  ...["link", "badge", "via"].map((n) => ["relation", n, ["person", "path"]]),
  ["relation", "open", ["path"]],
  ["relation", "access", ["person"]],
  ...plans[plan],
  ["rule", head, via, gate],
];
export const read = {
  truth: claim,
  rows: ["query", head],
  values: ["find", "?x", head],
  matches: ["query", ["and", via, gate]],
  full: ["why", claim],
};
export const proof = (truth) => ["proof/prove", polarity(truth)];
export const check = (certificate, truth) => [
  "proof/valid?",
  ["quote", certificate],
  ["quote", polarity(truth)],
];
export function session(plan, w) {
  const db = createSession();
  db.evalSync(["begin", ...rules(plan), ...inputs(w).map((f) => ["fact", f])]);
  return (expr) => db.evalSync(expr);
}
export function observe(run) {
  const o = run(read);
  o.matches.sort((a, b) => a.y.localeCompare(b.y));
  return {
    ...o,
    positive: o.truth ? o.full : null,
    certificate: run(proof(o.truth)),
  };
}
export const emit = (x) => console.log(JSON.stringify(x));
