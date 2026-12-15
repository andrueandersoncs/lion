// Each subject and variant gets a fresh module registry and database service.

import { deepStrictEqual, ok } from "node:assert/strict";
import { contextCases, replayCases } from "./contexts.mjs";
import { databaseCases } from "./database.mjs";
import { dependents } from "./dependents.mjs";
import { controls, phaseCases } from "./phase.mjs";
import { planCases } from "./plans.mjs";
import { proofCases } from "./proof.mjs";

const folder = process.argv[2];
const core = await import(`${folder}/src/index.ts`);
const { isArgumentsOnly } = await import(`${folder}/src/logic/terms.ts`);
const { readsDatabase } = await import(`${folder}/src/evaluation/asking.ts`);
const names = Object.entries(core.safeStdlib).flatMap(([k, v]) =>
  typeof v === "function" &&
  /^(db|plan|proof)\//.test(k) &&
  k !== "proof/facts" &&
  k !== "proof/assumptions"
    ? [k]
    : []
);
names.push("snapshot");
const classified = names.filter((k) => isArgumentsOnly(core.safeStdlib[k]));
const delayed = names.filter((k) => readsDatabase?.(core.safeStdlib[k]));
const cases = [
  ...contextCases(core),
  ...databaseCases(core),
  ...planCases(core),
  ...proofCases(core),
];
const inventory = [
  ...new Set(cases.map((c) => c.name).filter((n) => n !== "pure")),
].sort();
deepStrictEqual(inventory, names.sort());
const ids = new Set();
for (const row of cases) {
  const id = JSON.stringify([row.name, row.test]);
  ok(
    !ids.has(id) && row.actual !== undefined && row.expected !== undefined,
    id
  );
  ids.add(id);
}
const replay = replayCases(core);
console.log(
  JSON.stringify({
    classified,
    delayed,
    inventory,
    cases,
    replay,
    controls: controls(core),
    history: phaseCases(core),
    downstream: await dependents(core),
    phase: globalThis.readerPhase,
  })
);
