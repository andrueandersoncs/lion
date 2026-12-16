// This reconciliation describes relative preservation at a fixed boundary.
// A legacy row never acquires an intrinsic correctness theorem by association.
import invariant from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { revision } from "../parity/build.mjs";

const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const path = join(import.meta.dirname, "coverage.json");
export function coverage(boot, write = false) {
  const old = read(".lion/kernel-audit/rows.json");
  const finite = read(".lion/research/greenfield/coverage.json");
  const stage = read(".lion/research/parity/coverage.json");
  invariant.deepEqual(stage.proof, { revision, ...boot.report });
  invariant.equal(stage.historical.rows, finite.sha256);
  const { specs } = inventory();
  const inputs = new Set(Object.keys(specs));
  const classify = ([area, , source, where, role]) => {
    if (area === "Lion specs" && inputs.has(source)) {
      return where === "output" ? "generatedCore" : "generatedTool";
    }
    if (where === "claim") {
      return "unresolved";
    }
    if (where === "context") {
      return "sameContext";
    }
    invariant.equal(where, "core");
    if (role === "refusal" || role === "unsafe") {
      return role;
    }
    return "sameCore";
  };
  const rows = old.map(({ area, name, source }, i) => {
    const a = stage.rows[i],
      b = finite.rows[i];
    invariant.deepEqual([area, name, source], a.slice(0, 3));
    invariant.deepEqual([area, name, source], b.slice(0, 3));
    return [area, name, source, classify(a), b[3], b[4]];
  });
  const fields = [
    "area",
    "name",
    "source",
    "seed",
    "finiteDisposition",
    "finiteEvidence",
  ];
  const legend = {
    sameCore:
      "Same public core behavior. Includes syntax and constructors implemented by inherited modules.",
    unsafe:
      "Preserved callable outside the safe library. Requires matching host behavior.",
    refusal:
      "The existing refusal is preserved. No evidence that the refused capability is supported.",
    generatedCore:
      "Core target rebuilt from source and compared byte for byte after its declared checks.",
    generatedTool:
      "Build target rebuilt and compared. This is a tool result outside the public core.",
    sameContext:
      "External behavior preserved only by core substitution in an unchanged context. No equivalence claim for other clients or earlier revisions.",
    unresolved:
      "An audit claim without a corresponding independent implementation check.",
  };
  const count = Object.fromEntries(
    Object.entries(Object.groupBy(rows, (r) => r[3])).map(([k, v]) => [
      k,
      v.length,
    ])
  );
  invariant.deepEqual(count, {
    sameCore: 615,
    unsafe: 9,
    refusal: 1,
    generatedCore: 47,
    generatedTool: 5,
    sameContext: 951,
    unresolved: 40,
  });
  invariant.equal(
    boot.checked.files,
    count.generatedCore + count.generatedTool
  );
  invariant.equal(rows.length, 1668);
  invariant.equal(old.length, stage.rows.length);
  invariant.equal(old.length, finite.rows.length);
  invariant.deepEqual(
    new Set(rows.filter((r) => r[3].startsWith("generated")).map((r) => r[2])),
    inputs
  );
  const matrix = {
    revision,
    historical: stage.historical,
    package: boot.report.all,
    outputs: boot.checked,
    count,
    legend,
    fields,
  };
  const serialized = `${JSON.stringify(matrix, null, 2).slice(0, -2)},\n  "rows": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]\n}\n`;
  if (write) {
    writeFileSync(path, serialized);
  }
  const verify = (raw) =>
    invariant.ok(serialized === raw, "Stale or different coverage");
  verify(readFileSync(path, "utf8"));
  const sample = rows.find((r) => r[3] === "refusal");
  for (const r of [
    rows[0],
    sample,
    rows.find((r) => r[3] === "generatedTool"),
    rows.find((r) => r[3] === "unresolved"),
  ]) {
    invariant.throws(() =>
      verify(
        serialized.replace(
          JSON.stringify(r),
          JSON.stringify(r.with(3, "derived"))
        )
      )
    );
  }
  return { count, controls: 4, rows: rows.length };
}
if (import.meta.main) {
  const { verify } = await import("./system.mjs");
  console.log(
    JSON.stringify(coverage(await verify(), process.argv.includes("--write")))
  );
}
