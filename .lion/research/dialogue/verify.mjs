import invariant from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalog } from "../maxima/native.mjs";
import { audit } from "./audit.mjs";
import { compare } from "./comparison.mjs";
import { controls, interaction, rawInteraction } from "./interaction.mjs";
import { evaluate } from "./lion.mjs";
import { counterexamples, inspect, order, outcomes } from "./oracle.mjs";
import { chain, programs } from "./programs.mjs";
import { assemble, build, price, read } from "./system.mjs";

const data = assemble();
const cost = data.comparison;
const dir = mkdtempSync(join(tmpdir(), "lion-dialogue-"));
let built, evidence;
try {
  const path = join(dir, "candidate");
  built = await build(data, path);
  evidence = compare(join(path, "restored"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const { expected } = evidence;
const { compiler, report, execution, api, checked, scope } = built;
invariant.equal(scope.rows, 1668);
invariant.equal(report.checked.corruptRejected, true);
invariant.equal(evidence.context.length, 2);
invariant.deepEqual(api.candidate, [1346, 814, 1053]);
const before = catalog();
const recovered = programs()
  .slice(1, -1)
  .map(({ id, n, program }) => {
    const from = before.find(
      (x) => x.id === (id === "prefix" ? "overlap" : id)
    );
    const { t } = inspect(n, evaluate(program));
    const missed = from.ask(Array.from({ length: n }, (_, i) => i));
    let different = 0;
    for (const [i, xs] of t.xs.entries()) {
      const value = t.replies[i].value.result.returned;
      const native = from.ask(xs).value;
      invariant.deepEqual(value, native);
      invariant.equal(JSON.stringify(value), JSON.stringify(native));
      if (
        missed.need.every((x) => xs.includes(x)) &&
        JSON.stringify(value) !== JSON.stringify(missed.value)
      ) {
        different++;
      }
    }
    return { id, worlds: t.xs.length, different };
  });
const failures = counterexamples();
const repair = order();
const matrix = outcomes();
const cross = controls();
const law = audit();
const meter = (names) =>
  price(Object.fromEntries(names.map((f) => [f, read(f)])));
const lean = read("../../proofs/dialogue/Dialogue.lean");
const code = [
  ...programs(),
  ...interaction(),
  ...rawInteraction(),
  { id: "lazy", program: chain(72) },
];
const clients = code.map(({ id, program }) => {
  const count = (x) =>
    1 +
    (x && typeof x === "object"
      ? Object.values(x).reduce((s, c) => s + count(c), 0)
      : 0);
  return {
    id,
    nodes: count(program),
    bytes: Buffer.byteLength(JSON.stringify(program)),
  };
});
const extra = {
  checks: meter([
    "system.mjs",
    "execute.mjs",
    "comparison.mjs",
    "oracle.mjs",
    "verify.mjs",
    "audit.mjs",
    "programs.mjs",
    "interaction.mjs",
  ]),
  tests: meter([
    "vitest.config.mjs",
    "dialogue.test.mjs",
    "programs.test.mjs",
    "interaction.test.mjs",
  ]),
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
  clients,
};
const distinct = new Set(compiler.compiler);
const total = recovered.reduce((s, x) => s + x.worlds, 0);
invariant.equal(total, 88);
invariant.deepEqual(
  expected.small.map((x) => x.calls),
  [6, 4, 4, 16, 64, 8]
);
invariant.equal(expected.plans.calls, 10);
invariant.equal(expected.identity.identities, 36);
invariant.equal(cross.staleRejected, 16);
invariant.equal(expected.runs, 5152);
invariant.equal(expected.stops, 3412);
invariant.equal(matrix.interrupted.last, 58);
const metrics = {
  partition: matrix.rows.every((r) => r.calls > 0) && failures.rejected === 12,
  cover:
    expected.plans.worlds === 16 &&
    expected.identity.hash !== expected.different,
  repeat: failures.byOccurrence === 8 && failures.worlds === 16,
  certainty: matrix.partial === 1017,
  cheapest:
    matrix.changes === 1536 && matrix.plans === 1591 && matrix.ties === 58,
  duplicate: failures.duplicate === failures.worlds,
  live:
    total === 88 &&
    recovered.some((r) => r.different > 0) &&
    cross.traces === 10,
  budget:
    expected.stops > 0 &&
    expected.stops < expected.runs &&
    matrix.interrupted.first === 51,
  proofs: cross.rows.length === 16 && expected.plans.calls === cross.traces,
  guarded: expected.large.calls === 73 && expected.large.ties === 36,
  eager: expected.small.find((r) => r.id === "chain").calls === 64,
  escape: failures.ignored !== failures.live,
  ordered: repair.ordered,
  safety: repair.safety,
  boot:
    checked.files === 52 &&
    compiler.targets === 52 &&
    compiler.proofs === 328 &&
    distinct.size === 1,
  parity:
    report.input.files === 413 &&
    report.checked.files === 469 &&
    report.published.files === 57,
  clients: execution.examples === 6 && !execution.mismatches && api.equal,
  smaller:
    cost.original.after.nodes < 557_244 && cost.original.after.sites < 24_192,
  lean: law.proof.length === 48 && law.rejected === 40,
  quarter: 4 * cost.full.conservative <= 3 * cost.original.reference.sites,
};
console.log(
  JSON.stringify({
    metrics,
    law,
    evidence,
    repair,
    failures,
    recovered,
    matrix,
    cross,
    cost,
    extra,
    built,
  })
);
