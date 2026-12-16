import invariant from "node:assert/strict";
// Check literal study entries before evaluation can collapse duplicate facts.
// The replay also queries the open project to verify each claim and its links.
export function checkClaims(program) {
  const ids = new Set();
  for (const form of program) {
    if (form[0] !== "fact") {
      continue;
    }
    for (const row of form.slice(1)) {
      if (
        row[0] !== "claim" ||
        row[2]?.[0] !== "quote" ||
        row[2][1] !== "parity_report"
      ) {
        continue;
      }
      invariant.equal(row[1][0], "quote");
      const name = row[1][1];
      invariant.ok(typeof name === "string" && name.trim());
      invariant.ok(!ids.has(name), `duplicate claim ${name}`);
      ids.add(name);
    }
  }
  invariant.ok(ids.size > 0, "missing claims");
  return ids;
}
