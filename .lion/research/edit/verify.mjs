import invariant from "node:assert/strict";
import { history } from "./history.mjs";
import { controls, local } from "./local.mjs";

const faults = controls(),
  now = local(),
  past = history();
const { totals } = past;
invariant.ok(
  totals.changed > 0 && totals.covered > 0 && totals.intervened > totals.covered
);
invariant.ok(
  now.uses >= now.direct && now.total > now.relaxed && now.missing > 0
);
const edits = past.steps.flatMap((row) => row.edits);
invariant.equal(edits.length, totals.changed);
invariant.equal(edits.filter((x) => x.statement).length, totals.statements);
invariant.equal(edits.filter((x) => x.uses).length, totals.covered);
const metrics = {
  full: past.steps.length === 24 && past.blobs === 334 && now.files === 199,
  local: now.direct === 4019 && now.total === 6207,
  coordinated: 4 * totals.coordinated >= totals.changed,
  dictionary: past.applications === 15_127 && totals.intervened === 1320,
  repair: faults.filter((x) => x.old).length === 6 && !faults[3].old,
};
console.log(JSON.stringify({ metrics, faults, now, past }));
