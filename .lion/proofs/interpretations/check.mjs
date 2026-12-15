// Run with bun .lion/proofs/interpretations/check.mjs from the repository root.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { createSession, evalLionSync } from "@lionlang/core";
import { safeStdlib } from "../../../packages/core/src/index.ts";
import { UnsupportedFamily } from "../../../packages/core/src/modules/planning/families.ts";
import { lineage } from "../../../packages/core/src/modules/planning/lineage.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { prepareWorld } from "../../../packages/core/src/modules/planning/world.ts";
import { fullGraph, known } from "./cases.mjs";
import { build, named } from "./interpret.mjs";

const file = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const protocol = JSON.parse(file("protocol.json"));
const key = (x) => JSON.stringify(x);
const bit = (i) => 2 ** i;
const present = (mask, i) => (mask & bit(i)) !== 0;
const indices = (n) => Array.from({ length: n }, (_, i) => i);
function setup(input, mask) {
  const facts = [
    ...input.fixed,
    ...input.optional.filter((_, i) => present(mask, i)),
  ];
  return [
    "begin",
    ...input.declarations,
    ...(facts.length ? [["fact", ...facts]] : []),
    ...input.rules,
  ];
}
function queries(input) {
  return Object.fromEntries(
    input.declarations.map(([, name, columns], i) => [
      `r${i}`,
      ["query", [name, ...columns.map((_, j) => `?col${j}`)]],
    ])
  );
}
function snapshot(input, answers) {
  return input.declarations
    .flatMap(([, name, columns], i) =>
      answers[`r${i}`].map((row) =>
        key([name, ...columns.map((_, j) => row[`col${j}`])])
      )
    )
    .sort();
}
function planner(input, goal) {
  const runtime = runtimeFor(() => safeStdlib);
  const p = {
    program: setup(input, 0),
    actions: input.optional.map((a, i) => ({
      id: `enable_${i}`,
      cost: 1,
      edit: ["fact", a],
    })),
    budget: 128,
    goal,
    preserve: [],
    revision: hash(key(input)),
  };
  try {
    const { database, probeName } = prepareWorld(runtime, p).symbolic();
    const f = lineage(runtime, p, database, probeName);
    return (state) =>
      f.d.contains(f.goal, new Set([...state].map((i) => f.bits[i])));
  } catch (error) {
    if (error instanceof UnsupportedFamily) {
      return null;
    }
    throw error;
  }
}
function check(input, full) {
  const m = build(input);
  strictEqual(m.status, "complete");
  const n = m.n,
    maskIds = indices(n),
    worlds = indices(bit(n)),
    atoms = m.atoms.map(key),
    q = queries(input);
  const state = (mask) => new Set(maskIds.filter((i) => present(mask, i)));
  const run = (spec, mask) => evalLionSync([...setup(spec, mask), q]);
  const reference = worlds.map((mask) => {
    const native = snapshot(input, run(input, mask));
    deepStrictEqual(atoms.filter((a) => native.includes(a)).sort(), native);
    if (full) {
      deepStrictEqual(
        snapshot(input, run({ ...input, ...full }, mask)),
        native
      );
    }
    return atoms.map((a) => native.includes(a));
  });
  const all = reference.at(-1);
  ok(all.every(Boolean));
  const supported = m.atoms.map((a) => planner(input, a));
  const renamed = named(input);
  const rewritten = supported.map(
    (reader, j) => reader ?? planner(renamed, m.atoms[j])
  );
  let namedChecks = 0;
  let plannerChecks = 0,
    changes = 0,
    affectedReads = 0,
    edits = 0;
  for (const mask of worlds) {
    const world = state(mask);
    deepStrictEqual(
      snapshot(input, run(renamed, mask)),
      atoms.filter((_, j) => reference[mask][j]).sort()
    );
    for (const [j, read] of rewritten.entries()) {
      if (read) {
        strictEqual(read(world), reference[mask][j]);
        namedChecks++;
      }
    }
    const plain = m.concrete(world);
    strictEqual(plain.status, "complete");
    deepStrictEqual(plain.values, reference[mask]);
    deepStrictEqual(m.symbolicRead(world), reference[mask]);
    for (const [j, read] of supported.entries()) {
      if (read) {
        strictEqual(read(world), reference[mask][j]);
        plannerChecks++;
      }
    }
    const db = createSession();
    db.evalSync(setup(input, mask));
    for (const i of maskIds) {
      const next = mask ^ bit(i),
        remove = present(mask, i);
      const transition = (drop) =>
        db.evalSync([
          "begin",
          [drop ? "retract" : "fact", input.optional[i]],
          q,
        ]);
      const actual = snapshot(input, transition(remove));
      deepStrictEqual(
        actual,
        atoms.filter((_, j) => reference[next][j]).sort()
      );
      deepStrictEqual(
        snapshot(input, transition(!remove)),
        atoms.filter((_, j) => reference[mask][j]).sort()
      );
      const predicted = m.update(reference[mask], state(next), i);
      deepStrictEqual(predicted, reference[next]);
      deepStrictEqual(m.update(predicted, world, i), reference[mask]);
      changes += predicted.filter((v, j) => v !== reference[mask][j]).length;
      affectedReads += m.affected[i].length;
      edits++;
    }
  }
  const evidence = m.atoms.map((atom, j) => {
    // Minimal true subsets and single-bit changes use only the reference rows.
    const minimal = worlds.filter(
      (w) =>
        reference[w][j] &&
        !maskIds.some((i) => present(w, i) && reference[w ^ bit(i)][j])
    );
    const measured = m.supports[j]
      .map((s) => s.reduce((w, i) => w | bit(i), 0))
      .sort((a, b) => a - b);
    deepStrictEqual(measured, minimal);
    const essential = maskIds.filter((i) =>
      worlds.some((w) => reference[w][j] !== reference[w ^ bit(i)][j])
    );
    deepStrictEqual(
      m.essential[j].map((w) => w.i),
      essential
    );
    deepStrictEqual(
      [...new Set(m.supports[j].flat())].sort((a, b) => a - b),
      essential
    );
    ok(essential.every((i) => m.structural[j].includes(i)));
    for (const { i, bits } of m.essential[j]) {
      const before = bits.reduce((w, k) => w | bit(k), 0);
      ok(
        !(present(before, i) || reference[before][j]) &&
          reference[before | bit(i)][j]
      );
    }
    return {
      atom,
      supports: m.supports[j],
      structural: m.structural[j],
      essential,
      witnesses: m.essential[j],
    };
  });
  const answers = reference.map((values) =>
    atoms.filter((_, j) => values[j]).sort()
  );
  const report = {
    name: input.name,
    variant: input.variant,
    worlds: worlds.length,
    atoms: atoms.length,
    grounded: m.reasons.flat().length,
    edits,
    changes,
    affectedReads,
    fullReads: atoms.length * edits,
    plannerChecks,
    namedChecks,
    renamedUnsupported: rewritten.filter((x) => !x).length,
    plannerUnsupported: supported.filter((x) => !x).length,
    pairs: evidence.flatMap((x) => x.essential).length,
    excess: evidence.reduce(
      (n, x) => n + x.structural.length - x.essential.length,
      0
    ),
    evidence,
  };
  return { answers, report };
}
function compare(data) {
  const runs = data.variants.map((v) =>
    check(
      { ...data, rules: v.rules, variant: v.name },
      data === known[1] ? fullGraph : null
    )
  );
  const changed = runs[1]
    ? runs[0].answers.filter((v, i) => !equal(v, runs[1].answers[i])).length
    : 0;
  return {
    changed,
    answers: runs.map((r) => r.answers),
    reports: runs.map((r) => r.report),
  };
}
const checks = known.map(compare);
const base = { ...known[0], rules: known[0].variants[0].rules };
const invalid = [
  {
    ...base,
    rules: [["rule", ["can_access", "?x"], ["not", ["source", "?x", "A"]]]],
  },
  {
    ...base,
    rules: [["rule", ["can_access", "?missing"], ["source", "?x", "A"]]],
  },
  {
    ...base,
    rules: [
      [
        "rule",
        ["can_access", ["aggregate/count", "?x"]],
        ["source", "?x", "A"],
      ],
    ],
  },
  {
    ...base,
    declarations: [
      base.declarations[0],
      [...base.declarations[1], { key: ["id"] }],
    ],
  },
  { ...base, fixed: [base.optional[0]] },
];
const controls = [...invalid.map((x) => build(x)), build(base, 0)];
ok(controls.every((r) => r.status === "unknown"));
const badJoin = known[1].variants[1].rules.map((r) =>
  r.map((a) =>
    Array.isArray(a)
      ? a.map((x) => (x === "?_r" ? "?sharedR" : x === "?_t" ? "?sharedT" : x))
      : a
  )
);
const collapsed = check(
  { ...known[1], variant: "accidental_equality", rules: badJoin },
  fullGraph
).answers;
const mergingErrors = collapsed.filter(
  (v, i) => !equal(v, checks[1].answers[1][i])
).length;
const denial = {
  declarations: [
    ["relation", "staff", ["id"]],
    ["relation", "blocked", ["id"]],
    ["relation", "admit", ["id"]],
  ],
  fixed: [["staff", "x"]],
  optional: [["blocked", "x"]],
  rules: [
    ["rule", ["admit", "?i"], ["staff", "?i"], ["not", ["blocked", "?i"]]],
  ],
};
const denied = [0, 1].map((mask) =>
  evalLionSync([...setup(denial, mask), ["find", "?id", ["admit", "?id"]]])
);
deepStrictEqual(denied, [["x"], []]);
strictEqual(build(denial).status, "unknown");
const cyclic = checks[2].answers[0];
const row = key(["left_side", "row"]);
const cycleLosesLastSeed = cyclic[7].includes(row) && !cyclic[6].includes(row);
ok(cycleLosesLastSeed);
const blind = file("sealed.json");
strictEqual(hash(blind), protocol.blindInputSHA256);
const freeze = JSON.parse(file("freeze.json"));
for (const [filename, digest] of Object.entries(freeze)) {
  strictEqual(hash(file(filename)), digest);
}
checks.push(compare(JSON.parse(blind)));
const reports = checks.flatMap((r) => r.reports);
const sum = (name, rows = reports) => rows.reduce((n, row) => n + row[name], 0);
const metrics = {
  programs: reports.length,
  worlds: sum("worlds"),
  directedEdits: sum("edits"),
  changedDomains: checks.filter((x) => x.changed > 0).length,
  permissionChanges: checks[0].changed,
  concreteErrors: 0,
  symbolicErrors: 0,
  missingStructuralDependencies: 0,
  redundantDependenciesExist: sum("excess") > 0,
  supportErrors: 0,
  influenceErrors: 0,
  badPairs: 0,
  incrementalErrors: 0,
  plannerMismatches: 0,
  cycleLosesLastSeed,
  unsupportedUnknown: true,
  blindTransferWithoutChanges: true,
};
const graphRows = checks[1].reports;
const overlap = {
  namedGraphAtoms:
    sum("atoms", graphRows) - sum("renamedUnsupported", graphRows),
  namedGraphComparisons: sum("namedChecks", graphRows),
  namedGraphErrors: 0,
  mergingAnonymousChangesAnswers: mergingErrors > 0,
  negationCanHideTrueTuple: denied[0].length > denied[1].length,
};
const summary = {
  changed: checks.map((c) => c.changed),
  atoms: sum("atoms"),
  grounded: sum("grounded"),
  pairs: sum("pairs"),
  excess: sum("excess"),
  affectedReads: sum("affectedReads"),
  fullReads: sum("fullReads"),
  changedValues: sum("changes"),
  originalPlanner: sum("plannerChecks"),
  plannerWithFallback: sum("namedChecks"),
  unsupported: sum("renamedUnsupported"),
  mergingErrors,
  denied,
  controls,
};
console.log(JSON.stringify(metrics));
console.log(JSON.stringify(overlap));
console.log(JSON.stringify(summary));
for (const r of reports) {
  console.log(JSON.stringify(r));
}
