import invariant from "node:assert/strict";
import { examples } from "./client.mjs";
import { unitCost } from "./cost.mjs";
import { composed } from "./system.mjs";

export function verify() {
  const result = composed(unitCost, examples);
  invariant.equal(result.authored.files, 421);
  invariant.equal(new Set(result.touched).size, 4);
  invariant.equal(result.execution.examples, 6);
  invariant.equal(result.execution.mismatches, 0);
  invariant.equal(result.cost.net, 746);
  invariant.equal(result.cost.quarterNet, false);
  return result;
}
if (import.meta.main) {
  console.log(JSON.stringify(verify()));
}
