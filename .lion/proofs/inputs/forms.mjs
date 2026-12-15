// A controlled intervention in a session. Withhold the database itself.
// Count a read even if the verifier catches the sentinel internally.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { Effect } from "effect";
import { WaitingError } from "../../../packages/core/src/errors/evaluation.ts";
import { isWriting } from "../../../packages/core/src/evaluation/asking.ts";
import { createSession, safeStdlib } from "../../../packages/core/src/index.ts";
import { verifyProofAt } from "../../../packages/core/src/logic/proof.ts";
import {
  isArgumentsOnly,
  readsOnlyArguments,
} from "../../../packages/core/src/logic/terms.ts";

export function probe(p, c) {
  let read = false;
  const marker = new Error("missing database");
  const missing = new Proxy(
    {},
    {
      get() {
        read = true;
        throw marker;
      },
    }
  );
  try {
    const value = verifyProofAt(p, c, missing);
    if (!read) {
      return { ready: true, value };
    }
  } catch (error) {
    if (error !== marker) {
      throw error;
    }
  }
  return { ready: false };
}
const original = safeStdlib["proof/valid?"];
export const policies = ["current", "wait", "demand"];
function environment(policy) {
  ok(policies.includes(policy) || policy === "opaque");
  if (policy === "current") {
    return safeStdlib;
  }
  const fn = (...args) =>
    Effect.flatMap(isWriting, (writing) => {
      if (!writing) {
        return original(...args);
      }
      ok(args.length === 1 || args.length === 2);
      if (policy !== "wait") {
        const early = probe(...args);
        if (early.ready) {
          return Effect.succeed(early.value);
        }
      }
      return Effect.fail(new WaitingError({ value: null }));
    });
  if (policy !== "opaque") {
    readsOnlyArguments({ fn });
  }
  equal(isArgumentsOnly(fn), policy !== "opaque" && isArgumentsOnly(original));
  return { ...safeStdlib, "proof/valid?": fn };
}
export function session(forms, policy = "current") {
  const db = createSession({ environment: environment(policy) });
  if (forms.length) {
    db.evalSync(["begin", ...forms]);
  }
  return (x) => db.evalSync(x);
}
export const quote = (x) => ["quote", x];
export const rel = (r) => ["relation", r, ["id"]];
export const grant = ["grant", "u"];
export const absent = ["not", grant];
export const prove = (x) => ["proof/prove", x];
export const valid = (p, c) => [
  "proof/valid?",
  quote(p),
  ...(c === undefined ? [] : [quote(c)]),
];
const seed = session([rel("grant")]);
export const neg = seed(prove(absent));
seed(["fact", grant]);
export const pos = seed(prove(grant));
export const bounds = seed([
  "proof/bounds",
  "?z",
  [
    "and",
    ["schema/fits?", "?z", "value/number?"],
    ["number/greaterThanOrEqualTo", "?z", 1],
    ["number/lessThanOrEqualTo", "?z", 3],
  ],
]);
ok(neg.proved && pos.proved);
equal(seed(valid(bounds, { atLeast: 1 })), true);
equal(seed(valid(bounds, { atLeast: 2 })), false);
equal(seed(valid(pos, grant)), true);
equal(seed(valid(neg, absent)), false);
export const cond = (g, t, e) => ["cond", [g, t], ["else", e]];
export const left = ["lhs", "?x"],
  right = ["rhs", "?x"];
export const select = (g, t = left, e = right) => [
  "or",
  ["and", g, t],
  ["and", ["not", g], e],
];
export const guards = [
  ["literal", true, () => true],
  ["question", cond(grant, true, true), () => true],
  ["bound", valid(bounds, { atLeast: 1 }), () => true],
  ["below", valid(bounds, { atLeast: 2 }), () => false],
  ["grant", valid(pos, grant), (x) => x],
  ["absence", valid(neg, absent), (x) => !x],
];
export const emit = (x) => console.log(JSON.stringify(x));

export const out = ["chosen", "?x"];
export const change = (g) => [g ? "fact" : "retract", grant];
export const values = ["u", "v"];
export const worlds = Array.from({ length: 32 }, (_, id) => {
  const members = (n) =>
    values.filter((_, i) => Boolean(id & (2 ** (2 * n + i))));
  const l = members(0),
    r = members(1),
    g = id >= 16;
  const forms = [
    ...["lhs", "rhs", "grant", "chosen", "domain", "other"].map(rel),
    [
      "fact",
      ...values.map((v) => ["domain", v]),
      ...l.map((v) => ["lhs", v]),
      ...r.map((v) => ["rhs", v]),
      ...(g ? [grant] : []),
    ],
  ];
  return { id, g, l, r, forms };
});
