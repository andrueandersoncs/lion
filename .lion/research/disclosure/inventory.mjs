// GF.DISCLOSURE. A historical registration, a current public call, and a
// derivation of the entire contract are three different claims.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { parts } from "../bounds/print.mjs";
import { questions } from "../bounds/questions.mjs";
import { forms, generate } from "../parity/forms/generate.mjs";

const root = ".lion/research/";
const old = ".lion/kernel-audit/";
const core = "packages/core/src/";
const read = (p) => readFileSync(p, "utf8");
const sha = (s) => createHash("sha256").update(s).digest("hex");
function pinned(p, expected) {
  const text = read(p);
  invariant.equal(sha(text), expected, p);
  return JSON.parse(text);
}
const tally = (xs) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(xs, (x) => x)).map(([k, v]) => [k, v.length])
  );
const sorted = (xs) => [...xs].sort();
const bun = (...args) =>
  JSON.parse(
    execFileSync("bun", args, {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    })
  );

// The index is positional. A key contains the complete source field, even
// when it is a section label or a list rather than a repository pathname.
export function reconcile(keys, rows) {
  invariant.equal(rows.length, keys.length, "missing or extra rows");
  invariant.equal(
    new Set(keys.map((x) => JSON.stringify(x))).size,
    keys.length
  );
  for (const [i, k] of keys.entries()) {
    invariant.deepEqual(rows[i].slice(0, 3), k, `identity ${i}`);
  }
}

// Check every archived cell, not just the summary counts. Never turn an
// unexecuted grid position into equivalence evidence.
function gridReport() {
  const grid = pinned(
    `${old}grid.json`,
    "cb2b2d617c5299010225ff19d71a04afa88279690779fd028630f11f0043f203"
  );
  const current = bun(
    "-e",
    `
    import {Effect} from "effect";
    import {load} from "./packages/metrics/src/lion.ts";
    import {runGrid, summarize} from "./packages/metrics/src/grid.ts";
    import {EXPRESSIONS,POSITIONS} from "./packages/metrics/src/grid-cases.ts";
    const lion = await Effect.runPromise(load(process.cwd()+"/packages/core/src"));
    const cells = await Effect.runPromise(runGrid(lion));
    const expressions = EXPRESSIONS.map(({name,form,setup})=>({name,form,setup}));
    console.log(JSON.stringify({summary:summarize(cells),expressions,cells,
      positions:POSITIONS.map(p=>p.name)},(_,v)=>typeof v==="bigint"?String(v):v));
  `
  );
  const { positions, ...actual } = current;
  invariant.deepEqual(actual, grid);
  const pairs = grid.expressions.flatMap(({ name }) =>
    positions.map((p) => [name, p])
  );
  invariant.deepEqual(
    grid.cells.map((c) => [c.expression, c.position]),
    pairs
  );
  return {
    expressions: grid.expressions.length,
    positions: positions.length,
    cells: pairs.length,
    ...grid.summary,
    refusals: grid.cells
      .filter((c) => c.verdict === "refused")
      .map((c) => [c.expression, c.position]),
  };
}

// Observe the original invocations before the evaluator sees them. Capture
// syntax in the input only. A quoted list, binder or printed counterexample
// does not count as an invocation. This walker is specific to these fixtures.
export function heads(program) {
  const found = new Set();
  function visit(term) {
    if (!Array.isArray(term)) {
      return;
    }
    const [op, ...args] = term;
    invariant.equal(typeof op, "string");
    if (
      ![
        "r",
        "move",
        "win",
        "checked",
        "member",
        "clear",
        "gate",
        "counter",
      ].includes(op)
    ) {
      found.add(op);
    }
    if (op === "quote" || op === "relation") {
      return;
    }
    for (const x of args.slice(
      Number(["lambda", "forall", "exists"].includes(op))
    )) {
      visit(x);
    }
  }
  visit(program);
  return sorted(found);
}

function calls() {
  const src = read(`${root}bounds/native.mjs`).split(
    "if (import.meta.main)"
  )[0];
  const at = "return evalLionSync([...base, form], options);";
  invariant.equal(src.split(at).length, 2);
  const { inputs, extra, ok, refusals, existential } = bun(
    "-e",
    `
    import {held} from "./.lion/research/disclosure/held.mjs";
    const inputs=[];
    ${src.replace(at, `inputs.push(structuredClone({program:[...base, form],options})); ${at}`)}
    const result=native();
    const extra=held(evalLionSync).map(({id,program})=>({id,program}));
    console.log(JSON.stringify({inputs,extra,ok:Object.values(result.metrics).every(Boolean)
      && result.terms.matched===124 && !result.terms.unsupported,
      refusals:result.witness.directRefusals,
      existential:result.witness.why.filter(x=>x.ok && x.inner[0]==="exists").length}));
  `
  );
  invariant.deepEqual(
    [inputs.length, extra.length, ok, refusals, existential],
    [374, 7, true, 9, 3]
  );
  return { inputs, extra, refusals, existential };
}

function checkPaths(paths, revision) {
  const names = sorted(paths);
  const entries = execFileSync(
    "git",
    ["ls-tree", "-r", "-z", revision, "--", ...names],
    {
      encoding: "utf8",
      env: { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" },
    }
  )
    .split("\0")
    .filter(Boolean);
  const blobs = new Map(
    entries.map((row) => {
      const [header, p] = row.split("\t");
      return [p, header.split(" ")[2]];
    })
  );
  invariant.deepEqual(sorted(blobs.keys()), names);
  for (const path of names) {
    const file = readFileSync(path);
    invariant.equal(
      createHash("sha1")
        .update(`blob ${file.length}\0`)
        .update(file)
        .digest("hex"),
      blobs.get(path),
      path
    );
  }
  return names.length;
}

const dispatch = "evaluation/base-forms/array.ts";
const operations = new Set(["query", "why", "proof/prove", "proof/valid?"]);
function bind(name, source) {
  if (name.includes("/")) {
    const [ns, op] = name.split("/");
    invariant.equal(source, `${core}modules/${ns}.ts`);
    invariant.ok(
      read(`${core}modules/index.ts`).includes(
        `namespaceEntries("${ns}", ${ns})`
      )
    );
    const key = op.endsWith("?") ? JSON.stringify(op) : op;
    invariant.ok(read(source).includes(`\n  ${key}: `), name);
    return source;
  }
  const form = forms.find((x) => x.name === name);
  invariant.equal(source, `logic.md • ${name}`);
  invariant.ok(form);
  return `${core}${dispatch}#${form.target}`;
}

// Verify the twelve generated regions against their separate, live consumers.
// This identifies the code at risk. The fault matrix establishes sensitivity.
function consumers(paths) {
  const expected = {
    model: ["all", "conditional", "simple"],
    compile: ["cancel", "counter", "domain", "prepare"],
    proof: ["prove", "witness"],
    explain: ["held", "missing"],
    symbolic: ["boolean"],
  };
  const generated = parts();
  invariant.deepEqual(
    sorted(Object.keys(generated)),
    sorted(Object.values(expected).flat())
  );
  for (const [file, names] of Object.entries(expected)) {
    const path = `${core}logic/${file}.ts`;
    paths.add(path);
    const text = read(path);
    for (const [name, fragment] of Object.entries(generated)) {
      invariant.equal(
        text.split(fragment).length - 1,
        Number(names.includes(name)),
        name
      );
    }
  }
  return expected;
}

export function inventory(render = false) {
  // This replay independently enumerates all 24 areas via parity/closure,
  // including JS subpaths, options, proof handlers and unsafe bindings.
  const live = bun(`${root}atlas-parity/check.mjs`);
  const atlas = pinned(`${root}atlas-parity/facets.json`, live.sha256);
  const stage = pinned(
    `${root}parity/coverage.json`,
    "d5f3ba16014b5d5404b6ec786dcc6d68276717e529a70e3b5ca0b46b893bec54"
  );
  const seed = pinned(
    `${root}seed/coverage.json`,
    "4a39ee16888f324908ab6e4733ec48c1b27f6b007ccd7f6aea524b9df5263783"
  );
  const finite = pinned(
    `${root}greenfield/coverage.json`,
    "68ebe1884392564210417851911edcd442ce8e12ea7f2952ff495dba2366523d"
  );
  invariant.deepEqual(atlas.revisions, [finite.revision, seed.revision]);
  invariant.deepEqual(atlas.registries.inventory, stage.census);
  invariant.equal(atlas.registries.graph, stage.proof.scope.digest);
  invariant.deepEqual(seed.package, stage.proof.all);
  invariant.equal(finite.sha256, stage.historical.rows);
  const keys = pinned(`${old}rows.json`, finite.sha256).map(
    ({ area, name, source }) => [area, name, source]
  );
  for (const table of [seed, stage, finite]) {
    reconcile(keys, table.rows);
  }
  invariant.equal(keys.length, stage.census.rows);
  const facets = keys.filter(([area]) => area === "Atlas");
  reconcile(
    facets,
    atlas.sections.map((x) => ["Atlas", x.title, x.family])
  );
  const paths = new Set(
    keys
      .flatMap((k) => k[2].split(" • "))
      .filter((p) => /^(packages|specs|api_spec)\//.test(p))
  );
  const historicalPaths = paths.size;
  const regions = consumers(paths);
  for (const [path, text] of Object.entries(generate())) {
    invariant.ok(read(`packages/core/${path}`) === text, path);
    paths.add(`packages/core/${path}`);
  }
  paths.add(`${core}modules/index.ts`);
  paths.add(`${core}index.ts`);
  invariant.match(read(`${core}index.ts`), /export const evalLionSync = /);
  const { inputs, extra, refusals, existential } = calls();
  const counts = (xs) => tally(xs.flatMap(({ program }) => heads(program)));
  const bounds = counts(inputs);
  const held = counts(extra);
  const needed = new Set([...Object.keys(bounds), ...Object.keys(held)]);
  const rows = keys.map(([area, name, source], i) => {
    const [, , , status, disposition, evidence] = seed.rows[i];
    let role = "outside",
      route = null,
      primary = 0,
      additional = 0;
    if (area === "Atlas") {
      role = "aggregate";
      route = atlas.sections.find(
        (s) => s.title === name && s.family === source
      ).scope;
    } else if (area === "JS exports" && name === "core / evalLionSync") {
      role = "entry";
      route = `${core}index.ts`;
      primary = inputs.length;
      additional = extra.length;
    } else if (area === "Forms" || area === "Library") {
      if (needed.delete(name)) {
        primary = bounds[name] ?? 0;
        additional = held[name] ?? 0;
        role = Object.hasOwn(questions, name)
          ? "question"
          : operations.has(name)
            ? "consumer"
            : primary
              ? "support"
              : "held";
        route = bind(name, source);
      } else if (name === "exists") {
        role = "evidence";
        route = bind(name, source);
      }
    }
    if (!["outside", "aggregate"].includes(role)) {
      invariant.equal(status, "sameCore");
    }
    return [
      area,
      name,
      source,
      status,
      disposition,
      evidence,
      role,
      route,
      primary,
      additional,
    ];
  });
  const mismatches = rows.filter(
    (r, i) => r[4] !== finite.rows[i][3] || r[5] !== finite.rows[i][4]
  ).length;
  invariant.equal(mismatches, 0, "prototype evidence mismatch");
  invariant.equal(needed.size, 0);
  const roles = tally(rows.map((r) => r[6]));
  invariant.deepEqual(roles, {
    outside: 1602,
    aggregate: 40,
    question: 3,
    consumer: 4,
    support: 12,
    held: 5,
    evidence: 1,
    entry: 1,
  });
  const summary = {
    revision: seed.revision,
    historical: finite.revision,
    identities: keys.length,
    areas: new Set(keys.map((k) => k[0])).size,
    registrations: stage.census,
    historicalPaths,
    checkedPaths: checkPaths(paths, seed.revision),
    regions,
    mismatches,
    seed: seed.count,
    finite: finite.summary.dispositions,
    roles,
    bounds,
    held,
    refusals,
    existential,
    calls: [inputs.length, extra.length],
    inputs: sha(JSON.stringify([...inputs, ...extra])),
    atlas: {
      sections: live.sections,
      primary: live.primary,
      symbols: live.symbols,
      routes: live.routes,
      citations: live.citations,
    },
    grid: gridReport(),
    provedWholeContracts: 0,
    limitations: [
      "Call counts record programs containing a head, including malformed and refused calls. No handler reachability or correctness follows from a head.",
      "The held-out integer predicate appears as a value. It is not counted as a head. An existential in returned reasons is not a public call.",
      "Only explicit repository paths and registration targets are checked here. Atlas routing, host dependencies and generated outputs remain separate.",
      "Grid cells and prototype statuses belong to their own comparisons. No full inventory obligation is proved by these finite interventions.",
    ],
    digest: sha(JSON.stringify(rows)),
  };
  if (!render) {
    return summary;
  }
  return {
    summary,
    fields: [...seed.fields, "role", "route", "boundsCalls", "heldCalls"],
    rows,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(inventory(process.argv.includes("--rows"))));
}
