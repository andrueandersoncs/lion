/** Run from the repo root after bun run build. Raw times include certification
 * in makeTrue and full independent checking plus replay in verifyChange.
 * 2^n counts unconstrained subsets, never a claim about measured work. */
import { strict as ensure } from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import {
  approveChange,
  evalLionSync,
  type Goal,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@lionlang/core";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { lionImportProblem } from "../../../packages/factory/src/plan-domains.ts";
import { planWorkflow } from "../../../packages/factory/src/plan-workflow.ts";
import { analyzeTypeScriptCorpus } from "../../../packages/metrics/src/quality-analysis.ts";
import { listNonTestPackageTs } from "../../../packages/metrics/src/quality-inventory.ts";

function get<T>(xs: readonly T[], i: number) {
  const item = xs[i];
  ensure(item !== undefined);
  return item;
}
const median = (a: number[]) =>
  a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];
const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x));
const samples = 5;
console.log(
  JSON.stringify({
    samples,
    platform: process.platform,
    cpu: cpus()[0]?.model,
    bun: Bun.version,
  })
);
const atom = (i: number) => ["on", i] as const;
const data = (n: number, goal: Goal): MakeTrueProblem => ({
  revision: "v1",
  program: [
    "begin",
    ["relation", "on", ["id"]],
    ["relation", "node", ["id"]],
    ["fact", ...Array.from({ length: n }, (_, i) => ["node", i])],
  ],
  goal,
  preserve: [],
  budget: 2048,
  actions: Array.from({ length: n }, (_, i) => ({
    id: String(i),
    cost: 1,
    edit: ["fact", atom(i)],
  })),
});
const space = (n: number) => (2n ** BigInt(n)).toString();
function measure(name: string, p: MakeTrueProblem, expect: number | null) {
  const n = p.actions.length;
  const q = makeTrue(p);
  ensure(q.coverage?.cuts, name);
  ensure.equal(q.status, expect === null ? "impossible" : "optimal");
  ensure.equal(q.cost, expect);
  ensure(verifyChange(p, q));
  const raw: { search: number; verify: number; rss: number }[] = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const r = makeTrue(p);
    const at = performance.now();
    ensure(verifyChange(p, r));
    const stop = performance.now();
    ensure.equal(r.digest, q.digest);
    raw.push({
      search: at - start,
      verify: stop - at,
      rss: process.memoryUsage().rss,
    });
  }
  console.log(
    JSON.stringify({
      name,
      n,
      subsets: space(n),
      cost: q.cost,
      status: q.status,
      edits: q.witness?.steps.length ?? 0,
      prefixes: q.visits.length,
      nodes: q.coverage.cuts.nodes.length,
      coverageBytes: bytes(q.coverage),
      wireBytes: bytes(q),
      searchMs: median(raw.map((x) => x.search)),
      verifyMs: median(raw.map((x) => x.verify)),
      raw,
    })
  );
  return q;
}
const oracle = createPlanner(runtimeFor(() => safeStdlib));
for (const n of [6, 7, 32, 128]) {
  const p = data(n, atom(-1));
  if (n <= 7) {
    const t = performance.now();
    const ref = oracle.exhaustive(p);
    const at = performance.now();
    ensure(oracle.verifyChange(p, ref));
    const end = performance.now();
    ensure.equal(ref.status, n === 6 ? "impossible" : "incomplete");
    console.log(
      JSON.stringify({
        name: "ordered reference",
        n,
        status: ref.status,
        prefixes: ref.visits.length,
        wireBytes: bytes(ref),
        searchMs: at - t,
        verifyMs: end - at,
      })
    );
  }
  measure("unavailable", p, null);
}
for (const n of [8, 32, 64, 128, 256]) {
  const p = data(n, [
    "forall",
    ["?i"],
    ["implies", ["node", "?i"], ["on", "?i"]],
  ]);
  const q = measure("all", p, n);
  ensure.deepEqual(
    q.visits.at(-1)?.path,
    p.actions.map((_, i) => i)
  );
}
for (const n of [8, 16, 24, 32]) {
  const p = data(n, atom(0));
  const preserve = p.actions.slice(1).map((_, i) => ({
    atom: ["and", atom(i), ["not", atom(i + 1)]] as const,
    holds: false,
  }));
  const q = measure("reverse chain", { ...p, preserve }, n);
  ensure.deepEqual(q.visits.at(-1)?.path, p.actions.map((_, i) => i).reverse());
}
// Independently generate weighted path covers. Validate using a two-state
// dynamic program on the graph, without evaluating any Lion rules.
for (const n of [12, 24, 40, 64, 100]) {
  let seed = 4321 + n;
  const random = (m: number) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((seed * m) / 2 ** 32);
  };
  const vertices = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = random(i + 1);
    [vertices[i], vertices[j]] = [get(vertices, j), get(vertices, i)];
  }
  const edge = (i: number) =>
    ["or", atom(get(vertices, i)), atom(get(vertices, i + 1))] as const;
  const p = data(n, [
    "and",
    edge(0),
    ...vertices.slice(2).map((_, i) => edge(i + 1)),
  ]);
  const actions = p.actions.map((a) => ({ ...a, cost: 1 + random(7) }));
  let selected = 0,
    skipped = 0;
  for (const v of vertices) {
    [selected, skipped] = [
      Math.min(selected, skipped) + get(actions, v).cost,
      selected,
    ];
  }
  measure("weighted path", { ...p, actions }, Math.min(skipped, selected));
}
// A safe target behind a wall of individually forbidden changes.
const wall = data(32, atom(0));
measure(
  "unreachable",
  {
    ...wall,
    preserve: wall.actions.map((_, i) => ({
      atom: ["and", atom(i), ["not", atom((i + 1) % 32)]] as const,
      holds: false,
    })),
  },
  null
);
// An archived input tree keeps the import benchmark fixed across refactors.
const root = process.argv[2] ?? process.cwd();
const files = listNonTestPackageTs(root).filter((f) =>
  f.startsWith("packages/core/src/")
);
const edges = analyzeTypeScriptCorpus(root, files).importEdges;
const groups = new Set(
  files.map((x) => x.split("/")[3] ?? "").filter((x) => /^[a-z-]+$/.test(x))
);
const pairs = [
  ...new Set(
    edges.map(([a, b]) => [a.split("/")[3], b.split("/")[3]].join(":"))
  ),
]
  .map((s) => s.split(":") as [string, string])
  .filter(([a, b]) => a !== b && groups.has(a) && groups.has(b))
  .sort();
const components = [...new Set(pairs.flat())];
const imports = lionImportProblem({
  edges,
  components,
  removable: pairs,
  retain: [["logic", "errors"]],
  budget: 256,
});
// Every DAG has a topological order. For each order keep every forward edge
// (strictly positive removal prices) and require the direct retained edge.
let min = Number.POSITIVE_INFINITY,
  orders = 0;
function rank(order: string[]) {
  if (order.length !== components.length) {
    for (const c of components) {
      if (!order.includes(c)) {
        rank([...order, c]);
      }
    }
    return;
  }
  orders++;
  if (order.indexOf("logic") >= order.indexOf("errors")) {
    return;
  }
  const cost = pairs.reduce(
    (total, [a, b], i) =>
      total +
      (order.indexOf(a) > order.indexOf(b) ? get(imports.actions, i).cost : 0),
    0
  );
  min = Math.min(min, cost);
}
rank([]);
const answer = measure("Lion imports", imports, min);
const snapshot = approveChange(imports, answer, answer.digest);
ensure.deepEqual(evalLionSync([...snapshot, ["query", ["cycle", 1]]]), []);
ensure.deepEqual(
  evalLionSync([...snapshot, ["query", ["reaches", "logic", "errors"]]]),
  [{}]
);
console.log(
  JSON.stringify({
    files: files.length,
    edges: edges.length,
    components,
    orders,
    min,
    cut: answer.witness?.steps.map((x) => x.action.id),
  })
);
const dir = mkdtempSync(join(tmpdir(), "lion-repair-"));
try {
  cpSync("factory", dir, { recursive: true });
  const file = join(dir, "factory.yaml");
  let text = readFileSync(file, "utf8");
  for (const [from, targets] of [
    ["triage", ["implement", "review", "verify", "handoff"]],
    ["spec", ["verify", "handoff"]],
    ["review", ["handoff"]],
  ] as const) {
    const stage = `    ${from}:\n`;
    const at = text.indexOf("      to:\n", text.indexOf(stage) + stage.length);
    ensure(at > 0);
    text =
      text.slice(0, at) +
      text
        .slice(at)
        .replace(
          "      to:\n",
          "      to:\n" +
            targets
              .map(
                (to) =>
                  "        - stage: " +
                  to +
                  "\n          when: shortcut from " +
                  from +
                  " to " +
                  to +
                  "\n"
              )
              .join("")
        );
  }
  const allowed = [
    ["implement", "implementer"],
    ["review", "reviewer"],
    ["verify", "verifier"],
  ] as const;
  const choices = allowed.flatMap(([stage, worker]) => {
    text = text.replace(`worker: ${worker}`, `worker: missing-${stage}`);
    return allowed.map(([, candidate]) => ({
      stage,
      worker: candidate,
      cost: worker === candidate ? 1 : 4,
    }));
  });
  writeFileSync(file, text);
  const times: number[] = [];
  const first = await planWorkflow(dir, undefined, choices);
  ensure(first.verified && first.proposal.coverage?.cuts);
  ensure.equal(first.patch.filter((x) => x.op === "replace").length, 3);
  for (let i = 0; i < samples; i++) {
    const t = performance.now();
    const r = await planWorkflow(dir, undefined, choices);
    times.push(performance.now() - t);
    ensure.equal(r.proposal.digest, first.proposal.digest);
    ensure(r.verified);
  }
  const replayed = await planWorkflow(dir, first.proposal.digest, choices);
  ensure("snapshot" in replayed);
  ensure.equal(readFileSync(file, "utf8"), text);
  const q = first.proposal;
  console.log(
    JSON.stringify({
      name: "Factory",
      n: first.permitted,
      subsets: space(first.permitted),
      cost: q.cost,
      edits: q.witness?.steps.map((x) => x.action.id),
      obligations: first.obligations.length,
      verified: first.verified,
      coverageBytes: bytes(q.coverage),
      wireBytes: bytes(q),
      endToEndMs: median(times),
      times,
    })
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
