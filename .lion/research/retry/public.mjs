// GF.RETRY. Run each side in its own package and process. For the source
// replay wrap Lion's real stats collector to see the work it later forgets.
// Rebuild and repeat the public programs without that observer as a control.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { sequence } from "../footprint/reuse.mjs";
import {
  assemble,
  compare,
  contents,
  isolated,
  reference,
  revision,
} from "../parity/build.mjs";
import { compile } from "../resume/system.mjs";
import { replacement } from "./package.mjs";

// The duplicate alternative repeats a complete binding. Projecting x can
// also make two different bindings produce one and the same value.
export function ordinary(left, right) {
  const facts = [];
  for (const [name, mask] of [
    ["left", left],
    ["right", right],
  ]) {
    for (let i = 0; i < 4; i++) {
      if (mask & (1 << i)) {
        facts.push([name, i >> 1, i % 2]);
      }
    }
  }
  const pair = [
    "or",
    ["left", "?x", "?y"],
    ["right", "?x", "?y"],
    ["left", "?x", "?y"],
  ];
  const projected = ["exists", ["?y"], pair];
  return [
    "begin",
    ["relation", "left", ["x", "y"]],
    ["relation", "right", ["x", "y"]],
    ...(facts.length ? [["fact", ...facts]] : []),
    {
      truth: projected,
      rows: ["query", projected],
      pairs: ["query", pair],
      values: ["find", "?x", projected],
      witness: ["proof/prove", ["exists", ["?x", "?y"], pair]],
    },
  ];
}

export function retry(mode, kind, filtered) {
  const argument =
    kind === "fault"
      ? ["number/divide", "?k", 0]
      : [
          "cond",
          [["=", "?k", 1], kind === "escape" ? "number/add" : 3],
          ["else", 1],
        ];
  const arm = (name, arg) => [
    "and",
    ["start", "?k"],
    [name, arg, "?v"],
    ["=", "?z", ["tap", "?v"]],
    ...(filtered ? [["=", "?z", 12]] : []),
  ];
  const goal = ["or", arm("d1", 1), arm("d2", argument)];
  if (mode === "truth") {
    return { truth: goal };
  }
  if (mode === "values") {
    return ["find", "?z", goal];
  }
  return ["query", goal, ...(mode === "stats" ? [{ stats: true }] : [])];
}
export const setup = [
  "begin",
  ["relation", "row", ["x", "v"]],
  ["relation", "start", ["k"]],
  ["relation", "d1", ["x", "v"]],
  ["relation", "d2", ["x", "v"]],
  ["fact", ["row", 1, 2], ["row", 3, 4], ["start", 1]],
  ["rule", ["d1", "?x", "?v"], ["row", "?x", "?v"]],
  ["rule", ["d2", "?x", "?v"], ["row", "?x", "?v"]],
];

// Only uses the public API. The proxy forwards every request unchanged.
// Discard paths, line numbers and all but the first few function names.
function host({ createSession, LogicDatabase, safeStdlib }, init) {
  const seen = [];
  const database = new Proxy(new LogicDatabase(), {
    get(db, key, receiver) {
      if (key === "goalDirected") {
        seen.push(
          new Error("caller").stack
            .split("\n")
            .slice(1, 7)
            .map((s) => s.trim().split(" ")[1])
            .map((name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : "-"))
        );
      }
      return Reflect.get(db, key, receiver);
    },
  });
  const look = () => seen.some((stack) => stack.includes("attempt"));
  const session = createSession({
    database,
    environment: { ...safeStdlib, look },
  });
  session.evalSync(init);
  seen.length = 0;
  const result = session.evalSync([
    "begin",
    ["query", ["and", ["start", "?k"], ["d1", 1, "?v"]]],
    ["look"],
  ]);
  return { result, seen };
}

function runExamples(
  api,
  Effect,
  run,
  observe,
  init,
  histories,
  program,
  question
) {
  const { createSession, LogicDatabase, safeStdlib } = api;
  const events = [];
  let trace = [];
  if (observe) {
    observe.register(() => {
      const stats = observe.make();
      return {
        beginBody(body) {
          trace.push(["begin", body.map((l) => l.relation?.name ?? l.form)]);
          stats.beginBody(body);
        },
        onStep(i, j, lits, n, xs, m, ys, ms) {
          trace.push(["step", i, j, n, xs, m, ys]);
          stats.onStep(i, j, lits, n, xs, m, ys, ms);
        },
        reset() {
          trace.push("reset");
          stats.reset();
        },
        finish(n) {
          trace.push(["finish", n]);
          return stats.finish(n);
        },
      };
    });
  }
  function evaluate(expr, database, environment) {
    let steps = null;
    const onMetrics = (m) => {
      steps = m.steps;
    };
    try {
      const value = Effect.runSync(
        run(expr, environment, { database, onMetrics })
      );
      return { value, steps };
    } catch (error) {
      return { error: error._tag, message: error.message, steps };
    }
  }
  const ordinary = [];
  for (let left = 0; left < 16; left++) {
    for (let right = 0; right < 16; right++) {
      const expr = JSON.parse(JSON.stringify(program(left, right)));
      ordinary.push({
        left,
        right,
        ...evaluate(expr, new LogicDatabase(), safeStdlib),
      });
    }
  }
  const retry = [];
  for (const directed of [true, false]) {
    for (const mode of ["rows", "truth", "values", "stats"]) {
      for (const kind of ["escape", "ordinary", "fault"]) {
        for (const filtered of [true, false]) {
          const database = new LogicDatabase({ goalDirected: directed });
          const session = createSession({ database });
          session.evalSync(init);
          const taps = [];
          trace = [];
          const tap = (v) => {
            const z = v + 10 * (taps.length + 1);
            taps.push([v, z]);
            trace.push(["tap", v, z]);
            return z;
          };
          const expr = question(mode, kind, filtered);
          const observation = evaluate(expr, database, { ...safeStdlib, tap });
          retry.push({ directed, mode, kind, filtered, taps, ...observation });
          if (mode === "stats" && observe) {
            events.push({ directed, kind, filtered, trace });
          }
        }
      }
    }
  }
  const history = histories.map((commands) => {
    const s = createSession();
    return commands.map((expr) => evaluate(expr, s.database, safeStdlib));
  });
  return { ordinary, retry, history, events };
}

const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
function runPackage(dir, source) {
  const path = source ? "./src/index.ts" : "./dist/index.mjs";
  const effect = source ? "./src/effect.ts" : "./dist/effect.mjs";
  const script = `
    import * as api from "${path}";
    import {Effect} from "effect";
    import {run} from "${effect}";
    ${
      source
        ? `
      import {registerQueryStatsFactory as register} from "./src/logic/database.ts";
      import {createQueryStatsObserver as make} from "./src/logic/datomic.ts";
      const observer={register,make};
    `
        : "const observer=undefined;"
    }
    const init=${JSON.stringify(setup)};
    const result=(${runExamples})(api,Effect,run,observer,init,
      ${JSON.stringify([sequence(false), sequence(true)])},${ordinary},${retry});
    const host=(${host})(api,init);
    console.log(JSON.stringify({...result,host},(k,v)=>k==="ms"||k==="totalMs"?undefined:v));
  `;
  return JSON.parse(
    execFileSync("bun", ["-e", script], { cwd: dir, encoding: "utf8" })
  );
}

function pack(pin, files) {
  return isolated((dir) => {
    assemble(dir, files);
    const expected = new Map(pin);
    for (const [k, v] of Object.entries(files)) {
      expected.set(k, Buffer.from(v));
    }
    const input = compare(expected, contents(dir));
    const { host: sourceHost, events, ...source } = runPackage(dir, true);
    compile(dir);
    const tree = contents(dir);
    const built = compare(tree, tree);
    const {
      host: publishedHost,
      events: none,
      ...published
    } = runPackage(dir, false);
    invariant.deepEqual(none, []);
    invariant.deepEqual(source, published);
    return {
      input,
      built,
      events,
      observations: published,
      host: { source: sourceHost, published: publishedHost },
    };
  });
}

// Independent bitset specification. A pair is present once, whether it is
// proved on the left or right or both. Listing x forgets y after counting.
export function projection({ left, right, value, steps }) {
  const union = left | right;
  const pairs = [];
  for (const x of [0, 1]) {
    for (const y of [0, 1]) {
      if (union & (1 << (2 * x + y))) {
        pairs.push({ x, y });
      }
    }
  }
  const xs = pairs.map((p) => p.x);
  const rows = [...new Set(xs)].map((x) => ({ x }));
  const proof = value?.witness;
  return (
    Number.isInteger(steps) &&
    steps > 0 &&
    value?.truth === Boolean(union) &&
    same(
      rows,
      value.rows.toSorted((a, b) => a.x - b.x)
    ) &&
    same(
      pairs,
      value.pairs.toSorted((a, b) => a.x - b.x || a.y - b.y)
    ) &&
    same(xs, value.values) &&
    proof.proved === Boolean(union) &&
    (union
      ? pairs.some((p) => same(proof.example, { "?x": p.x, "?y": p.y }))
      : proof.reason?.absent?.[0] === "exists")
  );
}

export function recovered(row) {
  const { directed, kind, mode, taps, filtered, value, error, steps } = row;
  const restarted = kind === "escape" && directed;
  const expected = [[2, 12]];
  if (restarted) {
    expected.push([2, 22]);
  }
  if (kind === "ordinary") {
    expected.push([4, 24]);
  }
  const work =
    8 - Number(mode === "truth") + Number(directed && kind !== "fault");
  if (!same(taps, expected) || steps !== work) {
    return false;
  }
  if (kind === "fault") {
    return error === "ArithmeticError" && value === undefined;
  }
  if (error !== undefined || value === undefined) {
    return false;
  }
  const rows = expected
    .slice(restarted ? 1 : 0)
    .filter(([, z]) => !filtered || z === 12)
    .map(([v, z]) => ({ k: 1, v, z }));
  if (mode === "truth") {
    return same(value, { truth: rows.length > 0 });
  }
  if (mode === "rows") {
    return same(value, rows);
  }
  if (mode === "values") {
    return same(
      value,
      rows.map((r) => r.z)
    );
  }
  return (
    mode === "stats" &&
    same(value.rows, rows) &&
    value.stats.resultCount === rows.length &&
    (!restarted ||
      value.stats.clauses.every((c) => !c.clause.includes("u0000")))
  );
}

export function observed({ directed, kind, filtered, trace }) {
  const resets = trace.filter((t) => t === "reset");
  const finishes = trace.filter((t) => t[0] === "finish");
  const starts = trace.filter((t) => t[0] === "begin").map((t) => t[1]);
  const restarted = directed && kind === "escape";
  if (
    resets.length !== Number(restarted) ||
    finishes.length !== Number(kind !== "fault") ||
    starts.length !== (restarted ? 4 : 2)
  ) {
    return false;
  }
  if (!restarted) {
    return true;
  }
  const at = trace.indexOf("reset");
  const before = trace.slice(0, at);
  const after = trace.slice(at + 1);
  return (
    before.some((t) => t[0] === "step" && t[5] === 1 && t[6].length === 3) &&
    same(
      before.filter((t) => t[0] === "tap"),
      [["tap", 2, 12]]
    ) &&
    same(
      after.filter((t) => t[0] === "tap"),
      [["tap", 2, 22]]
    ) &&
    starts[0].includes("\0d1^bf") &&
    starts[1].includes("\0d2^bf") &&
    starts[2].includes("d1") &&
    starts[3].includes("d2") &&
    same(after.at(-1), ["finish", Number(!filtered)])
  );
}

export function publicCheck(details = false) {
  const pin = isolated(reference);
  const before = pack(pin, {}),
    after = pack(pin, { "src/logic/database.ts": replacement() });
  invariant.notDeepEqual(before.input, after.input);
  const { ordinary: table, retry: cases, history } = before.observations;
  const publicAgreement =
    same(before.observations, after.observations) &&
    same(before.events, after.events);
  const all = [before, after];
  const complete = all.every(
    ({ observations, events }) =>
      observations.ordinary.length === 256 &&
      observations.retry.length === 48 &&
      observations.history.length === 2 &&
      events.length === 12
  );
  invariant.ok(complete);
  const metrics = {
    quotient: all.every(
      ({ observations: o }) =>
        o.ordinary.every(projection) &&
        o.ordinary.some(({ value: v }) => v.rows.length < v.values.length)
    ),
    public: publicAgreement,
    real: all.every(
      ({ observations: o, events }) =>
        o.retry.every(recovered) &&
        events.every(observed) &&
        events.filter((x) => x.trace.includes("reset")).length === 2
    ),
    host: same(before.host, after.host),
  };
  const vector = (r) => ({
    observations: digest(r.observations),
    events: digest(r.events),
  });
  return {
    revision,
    metrics,
    ...(details ? { details: all } : {}),
    reference: before.input,
    changed: after.input,
    builds: { before: before.built, after: after.built },
    digests: { before: vector(before), after: vector(after) },
    ordinary: {
      total: table.length,
      truths: table.filter((x) => x.value.truth).length,
      repeated: table.filter((r) => r.value.rows.length < r.value.values.length)
        .length,
      example: table.at(-1),
    },
    retry: {
      total: cases.length,
      failures: cases.filter((c) => c.error).length,
      escapes: cases.filter((c) => c.directed && c.kind === "escape").length,
      profiles: before.events.length,
      resets: before.events.filter((c) => c.trace.includes("reset")).length,
      arrived: cases.filter(
        (c) => c.kind === "escape" && c.directed && c.mode !== "stats"
      ),
      observer: before.events.find(
        (x) => x.directed && x.kind === "escape" && !x.filtered
      ),
    },
    histories: history,
    host: { before: before.host, after: after.host },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(publicCheck(process.argv.includes("--details"))));
}
