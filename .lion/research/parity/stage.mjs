// GF.STAGE. Cross-check serialization separately from the extracted Lean law.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contents, paired } from "./build.mjs";
import { closure } from "./closure.mjs";
import { demandCosts, measure, sum } from "./cost.mjs";
import { observer } from "./demand/observer.mjs";
import { checkLean } from "./exact.mjs";
import { profile, proofs } from "./profile.mjs";
import { generate } from "./stage/generate.mjs";

function validate(rows) {
  const keys = new Set();
  const counts = { reject: 0, keep: 0, drop: 0, stop: 0 };
  for (const { op, first, open, reply, action, decisive } of rows) {
    invariant.ok(["not", "was", "and", "or", "implies"].includes(op));
    invariant.equal(typeof first, "boolean");
    invariant.equal(typeof open, "boolean");
    invariant.ok(["true", "false", "symbolic", "invalid"].includes(reply));
    const key = JSON.stringify([op, first, open, reply]);
    invariant.ok(!keys.has(key));
    keys.add(key);
    invariant.equal(decisive, op !== "and");
    // The probe forces one additional, symbolic operand after this one.
    let expected = "keep";
    if (reply === "invalid") {
      expected = "reject";
    } else if (reply !== "symbolic") {
      const yes = reply === "true";
      if ((op === "and" && yes) || (op === "or" && !yes)) {
        expected = "drop";
      } else if (
        !open &&
        (op === "not" || op === "and" || (op === "implies" && first)
          ? !yes
          : yes)
      ) {
        expected = "stop";
      }
    }
    invariant.equal(action, expected, key);
    counts[action]++;
  }
  invariant.equal(keys.size, 80);
  return counts;
}

function perturb(rows, original) {
  let refused = 0;
  let changed = 0;
  const tryTable = (table) => {
    let result;
    try {
      result = generate(table);
    } catch (error) {
      invariant.ok(error instanceof Error);
      refused++;
      return;
    }
    invariant.notDeepEqual(result, original);
    changed++;
  };
  for (const [i, row] of rows.entries()) {
    const without = rows.filter((_, j) => j !== i);
    tryTable(without);
    tryTable([...rows, row]);
    tryTable([...without, { ...row, decisive: !row.decisive }]);
    for (const action of ["keep", "stop", "drop", "reject"]) {
      if (row.action !== action) {
        tryTable([...without, { ...row, action }]);
      }
    }
  }
  invariant.equal(refused + changed, 480);
  invariant.deepEqual(generate(rows.toReversed()), original);
  const swapped = rows.map((row) => ({
    ...row,
    op: { and: "or", or: "and" }[row.op] ?? row.op,
  }));
  tryTable(swapped);
  return { refused, changed, permutations: true };
}

function costs() {
  const { host, specs, extractor, forms, written, runtime } = demandCosts();
  const root = import.meta.dirname;
  const stage = sum(
    ...[...contents(join(root, "stage"))].map(([name, code]) =>
      measure(name, code.toString())
    ),
    measure("profile.mjs", readFileSync(join(root, "profile.mjs"), "utf8"))
  );
  const lean = ["Demand.lean", "Stage.lean"].map((name) => {
    const raw = readFileSync(join(proofs, name), "utf8");
    return {
      name,
      bytes: Buffer.byteLength(raw),
      lines: raw.split("\n").length - Number(raw.endsWith("\n")),
    };
  });
  const candidate = sum(host, specs, extractor, forms, stage);
  return {
    reference: written.reference,
    candidate,
    lean,
    stage,
    bytesIncludingLean: lean.reduce(
      (n, item) => n + item.bytes,
      candidate.bytes
    ),
    linesIncludingLean: lean.reduce(
      (n, item) => n + item.lines,
      candidate.lines
    ),
    runtime: runtime.reference,
  };
}

export function stage() {
  const { rows, axioms } = profile();
  const counts = validate(rows);
  const source = generate(rows);
  const mutants = perturb(rows, source);
  const packageProof = paired(source, closure, checkLean);
  const pinned = JSON.parse(readFileSync(join(proofs, "builds.json"), "utf8"));
  invariant.equal(packageProof.revision, pinned.revision);
  invariant.deepEqual(packageProof.input, pinned.input);
  invariant.deepEqual(packageProof.all, pinned.present);
  return {
    counts,
    axioms,
    mutants,
    packageProof,
    costs: costs(),
    observers: observer(source),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(stage()));
}
