// GF.FOOTPRINT. Eight separate packages. All changes are interventions:
// success means agreeing with fresh answers on these particular examples.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { census, typescript } from "../match/census.mjs";
import {
  assemble,
  compare,
  contents,
  isolated,
  reference,
  revision,
} from "../parity/build.mjs";

const names = [
  "normal",
  "goal",
  "global",
  "recheck",
  "goalRecheck",
  "globalRecheck",
  "marker",
  "selective",
];
const logic = "src/logic/database.ts",
  modules = "src/modules/index.ts";
const read = (name) => readFileSync(`packages/core/${name}`, "utf8");
const digest = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
function once(text, before, after) {
  invariant.equal(text.split(before).length, 2, before);
  return text.replace(before, () => after);
}

// Use one of three sites. Forgetting only directed goals leaves the model
// underneath them intact. Invalidating the latter also clears directed goals
// and pending derived deltas. Selective refusal is database-wide on any
// opaque rule, including edits unrelated to that rule.
export function intervention(name) {
  invariant.ok(names.includes(name), name);
  const files = {};
  let db = read(logic);
  const entry = "    const { goals, model } = database;";
  const marker = name === "marker" || name === "selective";
  if (marker) {
    files[modules] = once(
      read(modules),
      "readsOnlyArguments(pureStdlib);",
      `readsOnlyArguments(
  Object.fromEntries(
    Object.entries(pureStdlib).filter(([name]) => name !== "proof/valid?")
  )
);`
    );
  }
  const prelude = name.startsWith("goal")
    ? "    database.goals.clear();"
    : name.startsWith("global")
      ? "    invalidateDatabaseModel(database);"
      : name === "selective"
        ? `    if (
      database.rules.some((rule) =>
        rule.body.some(isOpaque) ||
        headsOf(rule).some((head) => head.args.some(isOpaque))
      )
    ) {
      invalidateDatabaseModel(database);
    }`
        : "";
  if (prelude) {
    db = once(db, entry, `${prelude}\n${entry}`);
  }
  if (name.toLowerCase().endsWith("recheck")) {
    const at = db.indexOf("const unaffected = (");
    const start = db.indexOf("  Effect.suspend(() => {", at);
    const end = db.indexOf("\n\n/** Runs a query with `model.before`", start);
    invariant.ok(at > 0 && at < start && start < end);
    const body = db.slice(start, end);
    invariant.ok(body.includes("const { net, touched } = change;"));
    db = once(db, body, "  Effect.succeed<boolean>(false);");
  }
  if (db !== read(logic)) {
    files[logic] = db;
  }
  return files;
}

// Hold the grant fixed and withdraw an unrelated fact. A reader returning
// the same value can still have a different step charge. Each invocation
// starts afresh so the measurement does not itself prime the tested query.
function work(create, example, run) {
  const one = (mode, query, limit) => {
    const setup = example(mode).slice(0, -2);
    const before = setup.pop();
    const warm = before[2];
    const s = create();
    s.evalSync([
      ...setup,
      ["relation", "other", ["id"]],
      ["fact", ["other", 1]],
      before,
    ]);
    const edit = ["retract", ["other", 1]];
    const expr = query ? warm : edit;
    const model = s.database.model;
    if (query) {
      s.evalSync(edit);
    }
    if (limit === undefined) {
      const { value, metrics } = run(expr, s.database);
      return {
        value,
        steps: metrics.steps,
        retained: model !== undefined && s.database.model === model,
      };
    }
    try {
      return { value: s.evalSync(expr, { limits: { maxSteps: limit } }) };
    } catch (e) {
      return {
        error: e._tag,
        limit: e.limit,
        cap: e.limitValue,
        actual: e.actual,
      };
    }
  };
  return Object.fromEntries(
    ["ground", "all"].flatMap((mode) =>
      [false, true].map((query) => {
        const { value, steps, retained } = one(mode, query);
        const bounded = [];
        for (let cap = 1; cap <= 64; cap++) {
          const trial = one(mode, query, cap);
          bounded.push(trial);
          if ("value" in trial) {
            break;
          }
        }
        const minimum = "value" in bounded.at(-1) ? bounded.length : null;
        return [
          mode + (query ? "Read" : "Edit"),
          { value, steps, bounded, minimum, retained },
        ];
      })
    )
  );
}
// A host callback can see a fact it is not passed. Keep this genuine opaque
// callback as a control for the older argument-only annotation on proof/valid?.
function callback(create, stdlib, live) {
  const s = create();
  const environment = {
    ...stdlib,
    "host/present?": (x) => live(x, s.database),
  };
  const ask = (p) => s.evalSync(p, { environment });
  const grant = ["grant", 1],
    ok = ["ok", "?x"];
  const body = [
    ["issued", "?x"],
    ["host/present?", "?x"],
  ];
  const rule = ["rule", ok, ...body];
  const before = ask([
    "begin",
    ["relation", "grant", ["id"]],
    ["relation", "issued", ["id"]],
    ["relation", "ok", ["id"]],
    ["fact", grant, ["issued", 1]],
    rule,
    ["query", ok],
  ]);
  ask(["retract", grant]);
  const after = ask(["query", ok]);
  ask(["fact", grant]);
  const restored = ask(["query", ok]);
  ask(["invariant", ["and", ...body], { assert: "some" }]);
  let refusal;
  try {
    refusal = ask(["retract", grant]);
  } catch (e) {
    refusal = e._tag;
  }
  return { before, after, restored, refusal, final: ask(["query", grant]) };
}

// Evaluate each form in order in the same session. The only difference
// between these restoration histories is the intervening free-variable scan.
export function sequence(scan) {
  const grant = ["grant", 1],
    ok = ["ok", 1],
    point = ["query", ok];
  return [
    [
      "begin",
      ["relation", "grant", ["id"]],
      ["relation", "issued", ["cert"]],
      ["fact", grant],
      ["fact", ["issued", ["proof/prove", grant]]],
      ["relation", "ok", ["id"]],
      ["rule", ok, ["issued", "?p"], ["proof/valid?", "?p"]],
      point,
    ],
    ["retract", grant],
    point,
    ...(scan ? [["query", ["ok", "?x"]]] : []),
    ["fact", grant],
    point,
  ];
}
function trial(files, source) {
  // Reuse the exact earlier observer, resolving the single package import
  // only against this checkout. Do not load an installed copy in the child.
  const harness = readFileSync(
    new URL("../reopen/dependencies.mjs", import.meta.url),
    "utf8"
  );
  const observer = once(harness, '"@lionlang/core"', '"./src/index.ts"');
  const script =
    once(observer, "if (import.meta.main) {", "if (false) {") +
    `
    import {runWithMetrics,run} from "./src/effect.ts";
    import {safeStdlib} from "./src/index.ts";
    import {Effect} from "effect";
    const measure=(expr,database)=>Effect.runSync(runWithMetrics(expr,safeStdlib,{database}));
    const charge=(${work})(createSession,example,measure);
    const live=(x,database)=>Effect.map(run(["find","?v",["grant","?v"]],safeStdlib,{database}),xs=>xs.includes(x));
    const host=(${callback})(createSession,safeStdlib,live);
    const histories=${JSON.stringify([sequence(false), sequence(true)])}.map(program=>{
      const s=createSession();
      return program.map(form=>s.evalSync(form));
    });
    console.log(JSON.stringify({result:dependencies(createSession),charge,host,histories}));
  `;
  return isolated((dir) => {
    assemble(dir, files);
    const data = JSON.parse(
      execFileSync("bun", ["-e", script], { cwd: dir, encoding: "utf8" })
    );
    if (source) {
      const expected = new Map(source);
      for (const [k, v] of Object.entries(files)) {
        expected.set(k, Buffer.from(v));
      }
      data.package = compare(expected, contents(dir));
    }
    return data;
  });
}

export function observe(name) {
  return trial(intervention(name));
}

const yes = [{}],
  listed = [{ x: 1 }];
const id = (c) =>
  [
    c.explicit ? "explicit" : "implicit",
    c.bound ? "claim" : "proof",
    c.guarded ? "guard" : "direct",
  ].join("/");

// dependencies.inspect requires restoration to succeed before it reports a
// fully supported comparison. Keep that count. Also inspect each transition
// separately so a fault after restoration cannot erase an earlier failure.
export function transitions(c) {
  const { ground: g, all: a, invariant: v } = c;
  const present = {
    present: yes,
    issued: yes,
    other: [],
    direct: true,
    bound: yes,
  };
  const absent = {
    present: [],
    issued: yes,
    other: [],
    direct: false,
    bound: [],
  };
  const rows = [
    [g, yes],
    [a, listed],
  ];
  const valid =
    rows.every(
      ([x, row]) =>
        same(x.before, { ...present, other: yes, row }) &&
        same(x.edit, [["grant", 1]]) &&
        same(x.changed, { ...absent, row: x.changed.row }) &&
        same(x.fresh, { ...absent, row: [] }) &&
        same(x.freshRows, []) &&
        same(x.freshPoint, [])
    ) && same(v.prior, present);
  const equal = (x) =>
    same(x.changed, x.fresh) &&
    same(x.rows, x.freshRows) &&
    same(x.point, x.freshPoint);
  return {
    id: id(c),
    valid,
    unrelated: rows.every(
      ([x, row]) =>
        same(x.irrelevant, [["other", 1]]) &&
        same(x.unrelated, { ...present, row })
    ),
    ground: valid && equal(g),
    scan: valid && equal(a),
    invariant:
      valid &&
      v.edit?.error === "LogicError" &&
      v.edit.message.includes("breaks an invariant") &&
      same(v.after, present),
    restoredGround: same(g.restored, { ...present, row: yes }),
    restoredScan: same(a.restored, { ...present, row: listed }),
  };
}
const fields = [
  "valid",
  "unrelated",
  "ground",
  "scan",
  "invariant",
  "restoredGround",
  "restoredScan",
];
const eight = (r, key) => r.counts[key] === 8;
const passes = (r) =>
  fields.every((k) => eight(r, k)) &&
  r.unknown.length === 0 &&
  r.rows.length === 8;
function summarize(data) {
  const { result, charge, host } = data;
  const rows = result.cases.map(transitions);
  invariant.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  const counts = Object.fromEntries(
    fields.map((k) => [k, rows.filter((r) => r[k]).length])
  );
  const work = Object.fromEntries(
    Object.entries(charge).map(([k, v]) => {
      invariant.ok(
        v.minimum !== null && same(v.bounded.at(-1), { value: v.value })
      );
      invariant.ok(
        v.bounded
          .slice(0, -1)
          .every(
            (b, i) =>
              b.error === "ResourceLimitError" &&
              b.limit === "steps" &&
              b.cap === i + 1 &&
              b.actual > b.cap
          )
      );
      return [
        k,
        { reported: v.steps, minimum: v.minimum, retained: v.retained },
      ];
    })
  );
  return {
    counts,
    priorKnown: result.known,
    unknown: result.unknown,
    rows,
    work,
    host,
    histories: data.histories,
    observation: digest(result),
    source: data.package,
  };
}
const vector = (m) => ({
  sites: m.total,
  controls: m.controls,
  relations: m.relations,
  nodes: m.raw.nodes,
  bytes: m.raw.bytes,
  some: m.omitted[".some()"] ?? 0,
  filter: m.omitted[".filter()"] ?? 0,
});
function cost() {
  const basis = census();
  const baseline = {
    files: basis.raw.files,
    sites: basis.implementation.total,
    coreTS: basis.core.total,
    withProof: basis.withProof.total,
    nodes: basis.raw.nodes,
    bytes: basis.raw.bytes,
  };
  const measured = new Map();
  const measure = (k, text) => {
    if (!measured.has(text)) {
      measured.set(text, vector(typescript({ [k]: text })));
    }
    return measured.get(text);
  };
  const changes = {};
  for (const name of names) {
    const modules = {};
    for (const [k, text] of Object.entries(intervention(name))) {
      const before = measure(k, read(k)),
        after = measure(k, text);
      modules[k] = {
        before,
        after,
        delta: Object.fromEntries(
          Object.keys(before).map((field) => [
            field,
            after[field] - before[field],
          ])
        ),
      };
    }
    const delta = (k) =>
      Object.values(modules).reduce((n, r) => n + r.delta[k], 0);
    changes[name] = {
      modules,
      sites: baseline.sites + delta("sites"),
      coreTS: baseline.coreTS + delta("sites"),
      withProof: baseline.withProof + delta("sites"),
      nodes: baseline.nodes + delta("nodes"),
      bytes: baseline.bytes + delta("bytes"),
    };
  }
  return { baseline, changes };
}

export function reuse() {
  const source = isolated(reference);
  const data = Object.fromEntries(
    names.map((name) => [name, trial(intervention(name), source)])
  );
  const roles = Object.fromEntries(
    names.map((name) => [name, summarize(data[name])])
  );
  const { normal, goal, global, recheck, globalRecheck, marker, selective } =
    roles;
  const explicit = (r) => r.rows.filter((x) => x.id.startsWith("explicit/"));
  const factorial = names.slice(0, 6);
  const recovered = (role) =>
    ["ground", "scan", "invariant"].every((k) => eight(role, k));
  invariant.ok(
    Object.values(roles).every(
      (r) => r.rows.length === 8 && r.unknown.length === 0
    )
  );
  for (const r of Object.values(roles)) {
    invariant.deepEqual(
      r.rows.map((x) => x.id),
      normal.rows.map((x) => x.id)
    );
  }
  const price = cost();
  const successes = names.filter((name) => passes(roles[name]));
  const metrics = {
    goal:
      explicit(normal).some((x) => !x.ground) &&
      explicit(goal).length === 4 &&
      explicit(goal).every((x) => x.ground && x.restoredGround),
    rows: goal.rows.some(
      (x) => x.id.startsWith("implicit/") && x.valid && !x.scan
    ),
    recheck: eight(recheck, "invariant"),
    global:
      eight(global, "ground") &&
      eight(global, "scan") &&
      eight(global, "restoredGround") &&
      eight(global, "restoredScan"),
    separate:
      recovered(globalRecheck) &&
      factorial.slice(0, -1).every((name) => !recovered(roles[name])),
    marker:
      marker.rows.filter((r) => r.id.endsWith("/direct") && r.invariant)
        .length === 4,
    selective: passes(selective),
    preserved: successes.some(
      (name) =>
        same(data[name].result.witnesses, data.normal.result.witnesses) &&
        same(data[name].histories, data.normal.histories)
    ),
    quarter: successes.some(
      (name) => price.changes[name].sites * 4 <= price.baseline.sites * 3
    ),
  };
  const fault = intervention("marker");
  fault[modules] = once(fault[modules], '"proof/valid?"', '"proof/prove"');
  const wrong = trial(fault, source);
  const stale = data.goal.result.cases.find(
    (x) => !(x.explicit || x.guarded || x.bound)
  ).ground;
  const witnesses = {
    normal: data.normal.result.witnesses,
    marker: data.marker.result.witnesses,
    sameThree: successes.filter((name) =>
      same(data[name].result.witnesses, data.marker.result.witnesses)
    ),
    afterGoal: {
      withdrawn: stale.changed,
      why: stale.why,
      restored: stale.restored,
      expected: stale.unrelated,
    },
    unchangedGrant: Object.fromEntries(
      ["normal", "global", "marker", "selective"].map((name) => [
        name,
        data[name].charge.allRead,
      ])
    ),
    wrongMarker: {
      changed: "proof/prove",
      sameAsBaseline: same(wrong.result, data.normal.result),
      counts: summarize(wrong).counts,
    },
  };
  return { revision, metrics, successes, roles, price, witnesses };
}
if (import.meta.main) {
  console.log(JSON.stringify(reuse()));
}
