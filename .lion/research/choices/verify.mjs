import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { audit } from "./audit.mjs";
import { extra } from "./extra.mjs";
import { compare, control } from "./future.mjs";
import { native } from "./native.mjs";
import { ports } from "./ports.mjs";
import { requests } from "./requests.mjs";

function examples(cubes) {
  const result = {};
  for (const { name, labels, ...fields } of cubes) {
    invariant.ok(!Object.hasOwn(result, name));
    const observed = {};
    for (const [key, column] of Object.entries(fields)) {
      const { example, ...s } = compare(labels, column);
      const sha256 = createHash("sha256")
        .update(JSON.stringify(column))
        .digest("hex");
      observed[key] = { ...s, sha256, hidden: !!example };
    }
    result[name] = observed;
  }
  return result;
}

const cubes = examples(await ports()),
  fresh = extra(),
  depot = compare(fresh.labels, fresh.outputs),
  tests = control();
const run = requests(),
  reference = native(),
  laws = audit();
const r = run.result;
invariant.equal(run.costs.literal, reference.costs.original.nodes);
invariant.equal(run.costs.literalBytes, reference.costs.original.bytes);
invariant.equal(run.damage.goalLoss, reference.changes.values);
invariant.equal(reference.changes.valid, reference.eager.mismatches);
invariant.deepEqual(
  reference.staging.limits.map((x) => [x.id, x.run]),
  reference.limits.map((x) => [x.id, x.original])
);
invariant.ok(reference.limits.some((x) => x.factored !== x.original));
invariant.equal(r.code.today, run.total);
invariant.equal(
  Object.values(cubes).reduce((n, x) => n + x.common.states, 0),
  72
);
const metrics = {
  laws: laws.proof.length === 27 && laws.rejected === 16,
  programs:
    run.total === 8192 &&
    run.damage.mixed === 4096 &&
    run.damage.rowLoss === 0 &&
    run.damage.goalLoss === 2800,
  future:
    r.full.future > r.full.today && r.full.sizes.length > 1 && !!r.full.example,
  full:
    r.full.bits === 11 &&
    run.split.full.data === 8 &&
    run.split.full.policy === 3,
  rows:
    r.rows.bits === 8 &&
    r.rows.invisible.includes("binder") &&
    !r.values.invisible.includes("binder"),
  valid: r.valid.bits === 1 && r.valid.basis[0][0] === "guard",
  context:
    r.extended.bits === 13 &&
    run.split.extended.policy === 4 &&
    run.split.extended.data === 9 &&
    r.extended.future === r.code.future,
  cancellation:
    tests.pair.bits === 1 &&
    tests.pair.invisible.length === 0 &&
    tests.competing.bits === 2,
  methods: Object.values(r).every(
    (x) => x.sizes.at(-1) === 2 ** x.bits && x.periods * x.future === x.states
  ),
  sharing: reference.metrics.sharing && reference.eager.mismatches > 0,
  ports:
    Object.keys(cubes).length === 6 &&
    Object.values(cubes).every((x) => Object.keys(x).length === 4),
  hidden: Object.values(cubes).some((x) => x.common.hidden),
  parity: false,
  simpler: false,
  depot:
    depot.today === 5 &&
    depot.future === 16 &&
    depot.bits === 4 &&
    depot.invisible.length === 0 &&
    depot.periods === 2,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["parity", "simpler"]
);
console.log(
  JSON.stringify({ metrics, run, reference, cubes, depot, tests, laws })
);
