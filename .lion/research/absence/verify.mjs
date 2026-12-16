import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { audit } from "./audit.mjs";
import { checks } from "./checks.mjs";
import { clients } from "./clients.mjs";
import { auditContext } from "./context.mjs";
import { cycle } from "./cycle.mjs";
import { programs, scoped } from "./scoped.mjs";
import { build, prepare } from "./system.mjs";

function edits() {
  const different = (a, b) => Number(JSON.stringify(a) !== JSON.stringify(b));
  const counts = new Set();
  for (const helper of [false, true]) {
    for (const ids of [[], [0], [0, 1], [1, 0]]) {
      const a = programs("exhausted", helper, ids);
      const b = programs("matched", helper, ids);
      // A local edit replaces one premise in the named rule. Establish both
      // the lower bound (distinct source) and the one-place construction.
      const changed = structuredClone(a.native);
      const rule = changed.at(-1);
      invariant.equal(rule[3][0], "not");
      rule[3] = rule[3][1];
      invariant.deepEqual(changed, b.native);
      invariant.deepEqual(a.projected, a.native);
      invariant.deepEqual(b.projected, b.native);
      counts.add(different(a.native, b.native));
    }
  }
  invariant.deepEqual([...counts], [1]);
  return { native: [...counts][0], local: different("exhausted", "matched") };
}

const control = checks(),
  data = prepare(),
  { variants, cost } = data;
const { checked, api } = await build(data);
invariant.deepEqual(
  [
    checked.complete.files,
    checked.report.input.files,
    checked.report.checked.files,
    checked.report.all.files,
    checked.report.published.files,
  ],
  [497, 413, 469, 469, 57]
);
invariant.equal(checked.report.checked.corruptRejected, true);
invariant.deepEqual(api.candidate, [1346, 814, 1053]);
const split = cycle(variants),
  user = clients(variants),
  local = scoped(variants);
invariant.deepEqual(user.observations.baseline, local.before.observations);
invariant.equal(local.changed.valid, true);
invariant.equal(local.changed.proof.proved, true);
const modes = ["ordered", "family"];
for (const [i, row] of user.observations.flipped.entries()) {
  const witness = user.observations.stale[i];
  invariant.deepEqual(witness.answer, row.answer);
  invariant.equal(witness.valid, row.valid);
  invariant.notDeepEqual(witness.why, row.why);
  for (const mode of modes) {
    invariant.deepEqual(row[mode].make, {
      error: "LogicError",
      message: "Incomplete search certificate",
    });
    invariant.equal(
      local.before.observations[i][mode].price,
      [0, 1, 4, 4][i % 4]
    );
    invariant.equal(
      local.after.observations[i][mode].price,
      [1, 0, 0, 0][i % 4]
    );
  }
}
invariant.equal(
  user.checked.every((x) => x.stale && x.local),
  true
);
invariant.equal(user.results.stale.matched.evidence, 0);
invariant.equal(user.results.flipped.matched.evidence, 8);
invariant.equal(user.results.flipped.matched.proof, 8);
invariant.ok(Object.values(user.results.flipped.matched).every((n) => n === 8));
const law = audit(),
  scope = auditContext(),
  changes = edits();
const lean = Object.fromEntries(
  ["Absence", "Scope"].map((name) => {
    const source = readFileSync(`.lion/proofs/absence/${name}.lean`, "utf8");
    return [
      name,
      {
        bytes: Buffer.byteLength(source),
        lines: source.split("\n").length - 1,
      },
    ];
  })
);
invariant.equal(scope.proof.length, 14);
invariant.equal(scope.rejected, 20);
const metrics = {
  prefix:
    law.proof.length === 16 &&
    law.rejected === 27 &&
    control.cases === 15_625 &&
    control.totals.stops > 0,
  zero: control.totals.empty > 0 && control.complete.found === 4,
  schedule:
    !control.sameCost &&
    control.ordered.work === 768 &&
    control.union.work === 256,
  projections: cost.modules.length >= 4 && cost.uses.length === 8,
  client: user.client && api.equal && checked.execution.mismatches === 0,
  held: user.held,
  edit: user.edit,
  types: control.invalid === 18,
  independent: user.independent,
  cycle: split.cycle,
  parity:
    checked.report.all.files === 469 && checked.report.checked.corruptRejected,
  nodes: cost.absent.nodes < cost.retained.nodes,
  quarter: cost.absent.conservative * 4 <= cost.reference.sites * 3,
};
const premise = { ...local.metrics, fewer: changes.local < changes.native };
console.log(
  JSON.stringify({
    metrics,
    premise,
    cost,
    checked,
    api,
    law,
    scope,
    lean,
    control,
    changes,
    split,
    user,
    local,
  })
);
