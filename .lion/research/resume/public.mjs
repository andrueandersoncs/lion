// Native JSON only. Resolve src and the public Effect runner from the package
// under review. Each public call starts a fresh database and callback log.
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { Cause, Effect, Exit } from "effect";

const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const copy = (x) => JSON.parse(JSON.stringify(x));
const fail = (e) => ({
  error: e._tag ?? e.name,
  message: e.message,
  ...(e.limit
    ? { limit: e.limit, actual: e.actual, limitValue: e.limitValue }
    : {}),
});
function call(api, program, environment) {
  try {
    return { value: api.evalLionSync(copy(program), { environment }) };
  } catch (e) {
    return fail(e);
  }
}

// Exercise arity checks before any excluded primitive may read its arguments.
// Variadics with no wrong arity get their empty application instead.
const variadics = {
  "array/concat": [],
  "array/make": [],
  "number/add": 0,
  "number/multiply": 1,
  "object/merge": {},
  "quantity/add": 0,
  "quantity/multiply": 1,
  "schema/allOf": true,
  "schema/anyOf": true,
  "string/concat": "",
};
const empty = { begin: [], and: true, or: false, snapshot: ["begin"] };
function library(api) {
  const { stdlib, safeStdlib, countOf, SPECIAL_FORM_NAMES } = api;
  const names = Object.keys(stdlib)
    .filter((n) => typeof stdlib[n] === "function")
    .sort();
  const hits = [],
    misses = [];
  let safe = 0,
    arity = 0,
    positive = 0;
  for (const name of names) {
    const fn = stdlib[name];
    const [min, max] = countOf(fn) ?? [0, Number.POSITIVE_INFINITY];
    const required = min > 0 || max < Number.POSITIVE_INFINITY;
    const count = min === 0 && required ? max + 1 : 0;
    const available = Object.hasOwn(safeStdlib, name);
    const env = available ? safeStdlib : stdlib;
    if (available) {
      safe++;
    }
    if (!(available || count < min)) {
      throw new Error(`refusing unsafe call ${name}`);
    }
    if (!(required || Object.hasOwn(variadics, name))) {
      throw new Error(`unknown variadic ${name}`);
    }
    const application = [name, ...new Array(count).fill(false)];
    const expression =
      name.startsWith("schema/") && !required
        ? ["value/function?", application]
        : application;
    const direct = call(api, expression, env);
    const later = call(
      api,
      [
        "begin",
        ["relation", "flag", ["id"]],
        ["fact", ["flag", 1]],
        [
          "assuming",
          ["retract", ["flag", 1]],
          [
            "cond",
            [
              ["flag", 1],
              ["func/raise", 99],
            ],
            ["else", expression],
          ],
        ],
      ],
      env
    );
    const ok = required
      ? direct.error === "LogicError" &&
        direct.message.includes(" takes ") &&
        direct.message.endsWith(`but got ${count}.`)
      : same(direct, { value: variadics[name] });
    const row = { name, count, direct, later };
    hits.push(row);
    if (!(ok && same(direct, later))) {
      misses.push(row);
    } else if (required) {
      arity++;
    } else {
      positive++;
    }
  }
  const forms = [...SPECIAL_FORM_NAMES].sort().map((name) => {
    const output = call(api, [name], safeStdlib);
    const row = { name, output };
    if (
      Object.hasOwn(empty, name)
        ? !same(output, { value: empty[name] })
        : output.error !== "MalformedFormError"
    ) {
      misses.push(row);
    }
    return row;
  });
  return {
    total: names.length,
    safe,
    arity,
    positive,
    forms: forms.length,
    misses,
    digest: digest([hits, forms]),
  };
}

export function authority(b = true, derived = false) {
  const source = ["grant", "a"],
    claim = derived ? ["open", "a"] : source;
  const check = ["proof/valid?", "old", ["quote", claim]];
  const tautology = ["cond", [["grant", "b"], true], ["else", true]];
  const validate = ["cond", [tautology, check], ["else", ["func/raise", 77]]];
  const probe = {
    hold: claim,
    literal: check,
    wait: validate,
    match: [
      "match",
      tautology,
      [true, ["lambda", ["v"], check]],
      ["lambda", ["v"], false],
    ],
    eval: ["eval", ["quote", check]],
    begin: ["begin", tautology, check],
    proved: ["proof/prove", claim],
  };
  return [
    "begin",
    ["relation", "grant", ["who"]],
    ...(derived
      ? [
          ["relation", "open", ["who"]],
          ["rule", ["open", "?who"], ["grant", "?who"]],
        ]
      : []),
    ["fact", source, ...(b ? [["grant", "b"]] : [])],
    ["define", "old", ["proof/prove", claim]],
    {
      before: check,
      preview: [
        "assuming",
        ["retract", source],
        {
          ...probe,
          inner: ["assuming", ["fact", source], probe],
          restored: claim,
        },
      ],
      after: check,
    },
  ];
}
const q = (x) => ["quote", x];
const goal = ["sample", "?v", "?id"];
const mixed = [
  "begin",
  ["relation", "sample", ["v", "id"]],
  ["fact", ["sample", 2, 0], ["sample", 1, 1], ["sample", 2, 2]],
  {
    xs: ["find", "?v", goal],
    distinct: ["query", ["exists", ["?id"], goal]],
    dynamic: [
      "find",
      ["eval", ["array/make", q("number/add"), "?v", 10]],
      goal,
    ],
    tested: [
      "find",
      [
        "match",
        "?v",
        [1, ["lambda", ["x"], ["number/add", "x", 2]]],
        ["lambda", ["x"], ["number/multiply", "x", 2]],
      ],
      goal,
    ],
    preview: ["assuming", ["retract", ["sample", 2, 2]], ["find", "?v", goal]],
    restored: ["find", "?v", goal],
  },
];
export const callback = (items, fail) => [
  "array/map",
  q(items),
  [
    "lambda",
    ["i"],
    [
      "begin",
      ["note", "i"],
      [
        "cond",
        [
          ["=", "i", fail],
          ["func/raise", q("stop")],
        ],
        ["else", ["number/add", "i", 1]],
      ],
    ],
  ],
];
export const chain = (items, fail) => [
  "array/make",
  ...items.map((i) => [
    "begin",
    ["note", i],
    i === fail ? ["func/raise", i] : i,
  ]),
];

const repeat = (n) => [
  "begin",
  [
    "define",
    "sumTo",
    [
      "lambda",
      ["n", "acc"],
      [
        "cond",
        [["=", "n", 0], "acc"],
        [
          "else",
          ["sumTo", ["number/subtract", "n", 1], ["number/add", "n", "acc"]],
        ],
      ],
    ],
  ],
  ["sumTo", n, 0],
];
const forced = [
  "begin",
  ["define", "later", ["delay", ["note", 5]]],
  ["define", "bad", ["delay", ["begin", ["note", 3], ["func/raise", "stop"]]]],
  [
    "array/make",
    ["value/force", "later"],
    ["value/force", "later"],
    ...[1, 2].map((k) => [
      "func/catch",
      ["lambda", [], ["value/force", "bad"]],
      ["lambda", ["err"], k],
    ]),
  ],
];
const guarded = (stop) => [
  "array/some?",
  ["quote", [2, 3, 5]],
  [
    "lambda",
    ["i"],
    [
      "begin",
      ["note", "i"],
      [
        "cond",
        [
          ["=", "i", 5],
          ["func/raise", "end"],
        ],
        ["else", ["=", "i", stop]],
      ],
    ],
  ],
];
const conditional = [
  "cond",
  [
    ["note", true],
    ["note", 3],
  ],
  ["else", ["note", 4]],
];
const partial = [
  ["func/partial", "number/add", ["note", 1]],
  ["note", 2],
];
const dynamic = ["eval", ["note", ["quote", ["number/add", 3, 4]]]];
const layered = [
  ["begin", ["note", 1], "number/add"],
  ["note", 2],
  ["note", 3],
];
const captured = [
  "begin",
  ["define", "n", 0],
  [
    "define",
    "later",
    ["delay", ["begin", ["set!", "n", ["number/add", "n", 1]], "n"]],
  ],
  { first: ["value/force", "later"], second: ["value/force", "later"], n: "n" },
];

export function measured(api, program, maxSteps) {
  const trace = [];
  let metrics;
  const record = (i) => {
    trace.push(i);
    return i;
  };
  // Alternate an ordinary value, a completed Effect and a genuine suspension.
  const note = (i) =>
    typeof i !== "number" || i % 3 === 1
      ? Effect.sync(() => record(i))
      : i % 3 === 2
        ? Effect.succeed(record(i))
        : record(i);
  const exit = Effect.runSyncExit(
    api.run(
      copy(program),
      { ...api.safeStdlib, note },
      {
        limits: maxSteps === undefined ? undefined : { maxSteps },
        onMetrics: ({ steps, totalFacts }) => {
          metrics = { steps, totalFacts };
        },
      }
    )
  );
  return {
    trace,
    ...metrics,
    ...(Exit.isFailure(exit)
      ? fail(Cause.squash(exit.cause))
      : { value: exit.value }),
  };
}

function timed(api) {
  const observations = [],
    misses = [];
  for (const b of [true, false]) {
    for (const derived of [true, false]) {
      const result = measured(api, authority(b, derived));
      const p = result.value?.preview;
      const ok =
        result.value?.before === true &&
        result.value?.after === true &&
        p?.restored === false &&
        [p, p.inner].every(
          (r, i) =>
            r?.literal === true &&
            r.eval === true &&
            [r.hold, r.wait, r.match, r.begin, r.proved?.proved].every(
              (x) => x === Boolean(i)
            )
        );
      observations.push([b, derived, result]);
      if (!ok) {
        misses.push([b, derived, result]);
      }
    }
  }
  return {
    count: observations.length,
    misses,
    digest: digest(observations),
    example: observations[1][2],
  };
}

const items = [2, 1, 3];
const tests = {
  mixed: [
    mixed,
    [],
    {
      xs: [1, 2, 2],
      distinct: [{ v: 2 }, { v: 1 }],
      dynamic: [11, 12, 12],
      tested: [3, 4, 4],
      preview: [1, 2],
      restored: [1, 2, 2],
    },
  ],
  recursion: [repeat(103), [], 5356],
  forced: [forced, [5, 3, 3], [5, 5, 1, 2]],
  delay: [captured, [], { first: 1, second: 1, n: 1 }],
  selected: [guarded(3), [2, 3], true],
  error: [guarded(4), [2, 3, 5], undefined, "end"],
  condition: [conditional, [true, 3], 3],
  partial: [partial, [1, 2], 3],
  dynamic: [dynamic, [["number/add", 3, 4]], 7],
  callee: [layered, [1, 2, 3], 5],
  map: [callback(items, 0), items, [3, 2, 4]],
  aborted: [callback(items, 1), [2, 1], undefined, "stop"],
  arguments: [chain(items, 0), items, items],
  prefix: [chain(items, 1), [2, 1], undefined, "1"],
};

function runs(api) {
  const traces = {},
    work = [],
    misses = [],
    wrong = [];
  for (const [name, [program, trace, value, error]] of Object.entries(tests)) {
    const r = measured(api, program);
    traces[name] = r;
    if (
      !(
        same(r.trace, trace) &&
        (error
          ? r.error === "LogicError" && r.message === error
          : !r.error && same(r.value, value))
      )
    ) {
      wrong.push(name);
    }
    // Relational queries also charge slots and separate Datalog work. Test
    // all integer step prefixes on simple pure application workloads only.
    if (name === "mixed" || r.error || !Number.isSafeInteger(r.steps)) {
      continue;
    }
    const budgets =
      r.steps <= 20
        ? Array.from({ length: r.steps + 1 }, (_, i) => i)
        : [0, 1, 100, 200, r.steps - 1, r.steps];
    for (const limit of budgets) {
      const out = measured(api, program, limit);
      const good =
        limit === r.steps
          ? same(out, r)
          : out.error === "ResourceLimitError" &&
            out.limit === "steps" &&
            out.limitValue === limit &&
            out.actual === limit + 1 &&
            out.steps === limit + 1 &&
            same(out.trace, trace.slice(0, out.trace.length));
      const row = [name, limit, out];
      work.push(row);
      if (!good) {
        misses.push(row);
      }
    }
  }
  return {
    traces,
    wrong,
    work: { tested: work.length, digest: digest(work), misses },
  };
}

async function asynchronous(api) {
  const trace = [];
  const note = (i) =>
    Effect.promise(async () => {
      await Promise.resolve();
      trace.push(i);
      return i;
    });
  try {
    const answer = await api.evalLion(callback(items, 0), {
      environment: { ...api.safeStdlib, note },
    });
    return { answer, trace };
  } catch (e) {
    return { ...fail(e), trace };
  }
}
export async function audit(api) {
  const lib = library(api),
    auth = timed(api),
    { traces, wrong, work } = runs(api),
    asyncMap = await asynchronous(api);
  const metrics = {
    names: lib.total === 210 && lib.safe === 201 && lib.forms === 31,
    arity: lib.arity === 200 && lib.positive === 10 && lib.misses.length === 0,
    authority: auth.count === 4 && auth.misses.length === 0,
    order: wrong.length === 0,
    work: work.tested === 65 && work.misses.length === 0,
    asynchronous: same(asyncMap, { answer: [3, 2, 4], trace: items }),
  };
  const evidence = {
    metrics,
    library: lib,
    authority: auth,
    traces,
    wrong,
    work,
    asyncMap,
  };
  return { ...evidence, digest: digest(evidence) };
}
export async function publicCases(
  root = basename(process.cwd()) === "core"
    ? process.cwd()
    : resolve("packages/core")
) {
  const load = (path) => import(resolve(root, "src", `${path}.ts`));
  const core = await load("index"),
    { run } = await load("effect"),
    { countOf } = await load("errors/evaluation"),
    { SPECIAL_FORM_NAMES } = await load("schemas/evaluation");
  return audit({ ...core, run, countOf, SPECIAL_FORM_NAMES });
}

if (import.meta.main) {
  console.log(JSON.stringify(await publicCases(process.argv[2])));
}
