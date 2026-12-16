// Corrections at even indices address guards, odd indices address reads.
// Only after reconstructing the guards can uses depend on their evidence.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { elaborate, readTypes } from "./compile.mjs";

export function stage(root, k) {
  const sites = readTypes(root);
  for (const file of Object.values(sites)) {
    file.calls = file.calls.filter((s) => (s.op === "test") === (k === 0));
  }
  return sites;
}
export function recover(root, errors, observe = () => {}) {
  for (const pairs of Object.values(errors)) {
    for (const pair of pairs) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !Number.isSafeInteger(pair[0]) ||
        pair[0] < 0
      ) {
        throw new Error("Invalid site");
      }
    }
  }
  function apply(base, k) {
    const fixes = {};
    for (const [file, pairs] of Object.entries(errors)) {
      fixes[file] = pairs
        .filter(([i]) => i % 2 === k)
        .map(([i, w]) => [(i - k) / 2, w]);
    }
    const sites = stage(base, k);
    const output = elaborate(sites, fixes);
    observe(k, sites, fixes, output);
    return output;
  }
  const tests = apply(root, 0);
  const dir = mkdtempSync(join(dirname(root), "refined-"));
  try {
    cpSync(root, dir, { recursive: true });
    for (const [file, code] of Object.entries(tests)) {
      writeFileSync(join(dir, file), code);
    }
    return apply(dir, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
