import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build, prepare } from "../absence/system.mjs";
import { typescript } from "../match/census.mjs";
import { auditNative } from "./actual.mjs";
import { clients, rule } from "./clients.mjs";
import { count } from "./count.mjs";
import { decision } from "./decision.mjs";
import { audit } from "./partitions.mjs";
import { scope } from "./scope.mjs";
import { teaching } from "./teaching.mjs";

const assessment = prepare();
const bound = scope(assessment);
const client = clients();
const directory = mkdtempSync(join(tmpdir(), "lion-wiring-"));
try {
  const { path, complete, independent } = await build(
    assessment,
    join(directory, "export")
  );
  invariant.equal(complete.files, 497);
  invariant.equal(independent.files, 413);
  const entry = resolve(import.meta.dirname, "clients.mjs");
  const program = `import {createSession} from "./src/index.ts";
    import {clients} from ${JSON.stringify(entry)};
    console.log(JSON.stringify(clients(createSession)))`;
  const rebuilt = JSON.parse(
    execFileSync("bun", ["-e", program], { encoding: "utf8", cwd: path })
  );
  invariant.deepEqual(client, rebuilt);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
const cost = (files) => {
  const r = typescript(
    Object.fromEntries(
      files.map((f) => [
        f,
        readFileSync(resolve(import.meta.dirname, f), "utf8"),
      ])
    )
  );
  return { nodes: r.raw.nodes, sites: r.total, bytes: r.raw.bytes };
};
const lean = Object.fromEntries(
  ["Count", "Teaching"].map((name) => {
    const s = readFileSync(`.lion/proofs/wiring/${name}.lean`, "utf8");
    return [
      name,
      { lines: s.split("\n").length - 1, bytes: Buffer.byteLength(s) },
    ];
  })
);
const rules = cost(["binding.mjs"]);
const application = cost(["decision.mjs"]);
const tests = cost(["examples.mjs"]);
const law = count(),
  identification = teaching(),
  suite = audit(),
  actual = auditNative();
invariant.deepEqual(
  [
    law.proof.length,
    law.rejected,
    identification.proof.length,
    identification.rejected,
  ],
  [10, 16, 12, 19]
);
invariant.deepEqual(
  [suite.targets, suite.subsets, suite.removed],
  [279, 65_814, 1558]
);
invariant.equal(suite.removed, suite.substitutions);
invariant.equal(suite.removed, suite.contradictions);
invariant.deepEqual(
  [actual.cases, actual.hits, actual.ticks, actual.unsafe, actual.extra],
  [2248, 6325, 10_909, 744, 624]
);
invariant.ok(Object.values(client.metrics).every(Boolean));
const r = rule("repeated"),
  f = rule("free");
invariant.notDeepEqual(r, f);
r[2][3] = "?approver";
invariant.deepEqual(r, f);
const native = 1;
const menu = new Map([
  [10, 1],
  [20, 3],
  [30, 5],
  [40, 7],
]);
const approval = [
  [1, 2, 2, 10],
  [1, 1, 1, 20],
  [1, 0, 3, 30],
  [2, 0, 0, 40],
];
const expected = client.cases.map(
  ({ order, policy, why, preview, ordered, family }) => {
    const rows = [...order, 40].map((id) => approval.find((x) => x[3] === id));
    const ask = (rows) =>
      decision(rule(policy), rows, new Map([["?case", 1]]), menu);
    const answer = ask(rows);
    invariant.equal(why.because[0].fact[4], answer.first);
    for (const plan of [ordered, family]) {
      invariant.equal(plan.price, answer.price);
      invariant.deepEqual(
        plan.path.map(Number).sort((a, b) => a - b),
        answer.events
      );
    }
    const after = ask(rows.filter((row) => row[3] !== answer.first));
    invariant.equal(
      preview.why.fact ? preview.why.because[0].fact[4] : undefined,
      after.first
    );
    return answer;
  }
);
// The identical rule is the complete variable input to the new calculation.
// A single slot edit suffices by the syntactic comparison above. The
// different prices witness that zero edits cannot suffice in either system.
invariant.notEqual(expected[0].price, expected[1].price);
const edit = 1;
const c = client.metrics;
const metrics = {
  characterize: identification.proof.length === 12 && suite.targets === 279,
  minimum: suite.subsets === 65_814 && suite.widths.at(-1).max === 31,
  omission: suite.removed === suite.positive + suite.negative,
  forward: actual.hits === 6325 && actual.cases === actual.empty,
  reverse: actual.reversed > 0 && actual.charges[0] === 4,
  zero: law.proof.length === 10 && actual.extra > 0 && actual.unsafe > 0,
  representative: actual.free[0] !== actual.prior[0],
  client: c.answers && c.restored && c.preview,
  explanation: c.evidence && c.stale && c.stable,
  plans: c.ordered && c.family && c.verified && c.replayed,
  fewer: edit < native,
  scope: bound.direct.eligible,
  broader: bound.broader.eligible,
};
console.log(
  JSON.stringify({
    metrics,
    bound,
    law,
    identification,
    suite,
    actual,
    client,
    lean,
    rules,
    application,
    expected,
    tests,
    edit,
    native,
  })
);
