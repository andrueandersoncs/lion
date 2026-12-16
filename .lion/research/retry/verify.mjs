import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { typescript } from "../match/census.mjs";
import { proof } from "./audit.mjs";
import { cost } from "./package.mjs";
import { publicCheck } from "./public.mjs";
import { suite } from "./suite.mjs";

const pkg = cost();
let limits;
const receipt = suite(false, (root) => {
  limits = JSON.parse(
    execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, "../residual/public.mjs"), root],
      { encoding: "utf8" }
    )
  );
});
const user = publicCheck();
invariant.equal(receipt.inputs.revision, user.revision);
invariant.deepEqual(receipt.inputs.pin, user.reference);
invariant.deepEqual(receipt.inputs.changed, user.changed);
invariant.deepEqual(receipt.built.all, user.builds.after);
invariant.deepEqual(
  [user.ordinary.total, user.ordinary.truths, user.ordinary.repeated],
  [256, 255, 207]
);
invariant.deepEqual(
  [
    user.retry.total,
    user.retry.failures,
    user.retry.escapes,
    user.retry.profiles,
    user.retry.resets,
  ],
  [48, 16, 8, 12, 2]
);
invariant.deepEqual(
  [user.host.before.published.result, user.host.after.published.result],
  [false, true]
);
invariant.deepEqual(limits.candidate, [1346, 814, 1053]);
invariant.deepEqual(
  [pkg.baseline.sites, pkg.delta.nodes, pkg.delta.sites, pkg.delta.bytes],
  [29_310, 28, 3, -102]
);
const law = proof();
const { witnesses: w, checks, trials, results, partial, catches } = law.traces;
invariant.deepEqual(
  [trials, checks, catches, partial],
  [5196, 20_784, 1321, 637]
);
invariant.deepEqual(results, { 15: 3423, 16: 230, 17: 1543 });
const killed = (name) =>
  Object.hasOwn(w, name) &&
  !Object.is(JSON.stringify(w[name].saw), JSON.stringify(w[name].expected));
const metrics = {
  open:
    law.names.includes("link") &&
    law.names.includes("everyCaller") &&
    law.names.includes("truth"),
  trace:
    law.names.includes("tests") &&
    law.names.includes("preserved") &&
    law.rejected === 24,
  actions: checks === 4 * trials && killed("identity"),
  second: killed("second"),
  reset: killed("reset"),
  late: killed("late"),
  private: killed("private"),
  ...user.metrics,
  suite: receipt.suite.tests === 1144 && receipt.typed,
  limits: limits.equal,
  quarter: pkg.changed.sites * 4 <= pkg.baseline.sites * 3,
};
const read = (f) => readFileSync(resolve(import.meta.dirname, f), "utf8");
const files = (names) => Object.fromEntries(names.map((f) => [f, read(f)]));
const tools = typescript(
  files(["audit.mjs", "scripts.mjs", "public.mjs", "suite.mjs", "verify.mjs"])
);
const lean = Object.values(
  files(["../../proofs/retry/Retry.lean", "../../proofs/retry/Trials.lean"])
).join("");
const extra = {
  tools: { nodes: tools.raw.nodes, bytes: tools.raw.bytes, sites: tools.total },
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
};
console.log(
  JSON.stringify({ metrics, pkg, receipt, user, law, limits, extra })
);
