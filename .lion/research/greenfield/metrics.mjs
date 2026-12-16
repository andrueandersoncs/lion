// Run in a built checkout, from the repository root.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { programs, src } from "../../observations/cases.mjs";

const here = `${import.meta.dir}/`;
const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const previous = `${here}../../observations/`;
const tasks = ["bisim", "engineering", "ontology", "consensus"];
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const union = (lists) => [...new Set(lists.flat())].sort();
const record = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Include record keys. Count a quoted datum in full but do not dispatch inside it.
export function nodes(x) {
  if (Array.isArray(x)) {
    return 1 + x.reduce((n, v) => n + nodes(v), 0);
  }
  if (record(x)) {
    return 1 + Object.values(x).reduce((n, v) => n + 1 + nodes(v), 0);
  }
  return 1;
}

// Counted slices include the extra questions asked by the harness. They are
// source inventories. Execute cases.old instead, preserving the original scope.
export function slices() {
  const data = ["fact", "$input"];
  const dev = json(src.engineering.path);
  const extra = src.engineering.extra;
  const wal = src.consensus.sourceForms;
  return {
    bisim: [
      "begin",
      ...src.bisim.sourceForms,
      data,
      ["query", ["bisim", "?x", "?y"]],
    ],
    engineering: [
      "begin",
      ...dev.slice(1, 4),
      data,
      ...dev.slice(5, 8),
      {
        before: extra,
        after: ["assuming", ["fact", "$edit"], extra],
        restored: extra,
      },
    ],
    ontology: [
      "begin",
      ...src.ontology.sourceForms,
      data,
      {
        budget: "total_budget",
        units: "total_units",
        rows: "rows",
        detail: ["query", src.ontology.detailGoal],
      },
    ],
    consensus: [
      "begin",
      ...wal.map((f) => (f[0] === "fact" ? data : f)),
      [
        "lambda",
        ["s"],
        ["number/floor", ["number/divide", ["object/get", "s", "c"], 2]],
      ],
    ],
  };
}

const catalogs = {
  lion: {
    forms:
      "begin relation rule fact assuming query find define lambda cond and not quote",
    host: "= number/lessThanOrEqualTo number/lessThan number/greaterThan number/add number/subtract number/divide number/floor object/get array/head array/make array/length array/map array/filter array/concat array/reduce array/at array/some? array/every? aggregate/sum aggregate/count proof/prove proof/valid?",
  },
  observation: {
    forms: "quote fn let for and or if actions",
    host: "= + - / < floor get list concat distinct count sort sum group reach compare classes determines refines follow",
  },
  candidate: {
    forms: "fn let if",
    host: "= + < keys get list concat range fold",
  },
};
// Surface counts include built-in heads only. Exceptions are reviewed
// departures from an ordinary strict call, distinct from special forms.
const irregular = {
  lion: {
    "aggregate/count": "aggregate in rule head",
    "aggregate/sum": "aggregate in rule head",
    "proof/prove": "dispatch by specification shape",
    fact: "tuple head names relation",
    rule: "shared logic variables",
    find: "projection with goal bindings",
    cond: "else sentinel",
  },
  observation: {
    for: "where clause",
    actions: "distinct labels with guarded evaluation",
    list: "variable arity",
    follow: "opaque machine excluded from data equality",
    refines: "open on state limit",
    classes: "open on pair limit",
    determines: "counterexample takes priority over open",
    reach: "diagnostic on state limit",
  },
  candidate: {
    list: "variable arity",
    get: "record field or array index",
    "<": "string or integer order",
  },
};

// Expand dependencies backwards through sequential bindings. Shadowed names
// are local, including a parameter with the same spelling as a library helper.
function usedBy(program, library) {
  const free = new Set();
  function visit(x, bound) {
    if (typeof x === "string" && x.startsWith("$") && !x.startsWith("$$")) {
      const name = x.slice(1).split(".")[0];
      if (!bound.has(name)) {
        free.add(name);
      }
    } else if (Array.isArray(x)) {
      if (x[0] === "fn") {
        visit(x[2], new Set([...bound, ...x[1]]));
      } else if (x[0] === "let") {
        const local = new Set(bound);
        for (const [name, val] of x.slice(1, -1)) {
          visit(val, local);
          local.add(name);
        }
        visit(x.at(-1), local);
      } else {
        for (const v of x) {
          visit(v, bound);
        }
      }
    } else if (record(x)) {
      for (const v of Object.values(x)) {
        visit(v, bound);
      }
    }
  }
  visit(program, new Set());
  return library
    .toReversed()
    .filter(([name, body]) => {
      if (!free.delete(name)) {
        return false;
      }
      visit(body, new Set());
      return true;
    })
    .reverse();
}

export function measure(language, program, library = []) {
  const { forms, host } = catalogs[language];
  const operators = new Set(`${forms} ${host}`.split(" "));
  const heads = new Set(),
    exceptions = new Set(),
    rules = new Set(["literal"]);
  const bindings = [];
  let logicAnd = false,
    valueAnd = false,
    logicNot = false,
    valueNot = false;
  function walk(x, goal = false) {
    if (record(x)) {
      rules.add("record");
      for (const v of Object.values(x)) {
        walk(v);
      }
    } else if (Array.isArray(x)) {
      const [h, ...args] = x;
      if (operators.has(h)) {
        heads.add(h);
        if (h === "and") {
          if (goal) {
            logicAnd = true;
          } else {
            valueAnd = true;
          }
        }
        if (h === "not") {
          if (goal) {
            logicNot = true;
          } else {
            valueNot = true;
          }
        }
        const exception = irregular[language][h];
        if (exception) {
          exceptions.add(exception);
        }
        if (h === "quote") {
          return;
        }
        if (h === "lambda" || h === "fn") {
          rules.add("lookup");
          rules.add("application");
          walk(args[1]);
          return;
        }
        if (h === "let") {
          if (language === "candidate") {
            rules.add("fn");
            rules.add("application");
          }
          for (const [name, val] of args.slice(0, -1)) {
            bindings.push(name);
            walk(val);
          }
          walk(args.at(-1));
          return;
        }
        if (h === "relation" || h === "define" || h === "rule") {
          bindings.push(h === "rule" ? args[0][0] : args[0]);
          if (h === "relation") {
            return;
          }
        }
      } else if (language === "candidate") {
        invariant(
          Array.isArray(h) || (typeof h === "string" && h.startsWith("$")),
          `Unknown head ${h}`
        );
        rules.add("application");
      }
      for (const [i, v] of x.entries()) {
        const isGoal =
          language === "lion" &&
          ((h === "find" && i === 2) ||
            (h === "query" && i === 1) ||
            (h === "rule" && i > 1) ||
            (goal && h === "and"));
        walk(v, isGoal);
      }
    } else if (
      language !== "lion" &&
      typeof x === "string" &&
      x.startsWith("$")
    ) {
      if (x.startsWith("$$")) {
        exceptions.add("escaped dollar");
        return;
      }
      rules.add("lookup");
      if (x.includes(".")) {
        heads.add("get");
        exceptions.add("dot path");
        if (language === "candidate") {
          exceptions.add(irregular.candidate.get);
        }
      }
    }
  }
  walk(program);
  const local = bindings.length;
  const helpers = usedBy(program, library);
  if (helpers.length) {
    walk(["let", ...helpers, null]);
  }
  // Both tasks using follow also compare plain values. Their distinct tests
  // share the compare spelling and are charged separately.
  if (heads.has("follow") && heads.has("compare")) {
    rules.add("behavioral comparison");
    exceptions.add("compare dispatch by observer");
  }
  if (heads.has("define")) {
    rules.add("lookup");
  }
  const hosted = host.split(" ").filter((h) => heads.has(h));
  if (language === "lion") {
    // These operations have special syntax and also call a domain engine.
    for (const [head, service] of Object.entries({
      relation: "schema",
      fact: "fact insertion",
      rule: "closure",
      assuming: "isolated branch",
      query: "binding enumeration",
      find: "binding enumeration",
    })) {
      if (heads.has(head)) {
        hosted.push(service);
      }
    }
    if (logicNot) {
      hosted.push("negation");
    }
    if (valueNot) {
      rules.add("not (value)");
    }
    if (logicAnd) {
      rules.add("and (goal)");
      exceptions.add("and in a goal");
    }
  }
  const inventory = {
    surface: [...heads].sort(),
    rules: union([
      [...heads].filter(
        (h) =>
          (h !== "and" || valueAnd) &&
          (h !== "not" || logicNot) &&
          (h !== "let" || language !== "candidate")
      ),
      [...rules],
    ]),
    exceptions: [...exceptions].sort(),
    host: union([hosted]),
  };
  return {
    nodes: nodes(program),
    bytes: bytes(program),
    definitions: local,
    ...(language === "candidate"
      ? {
          helpers: helpers.map((b) => b[0]),
          libraryDefinitions: bindings.length - local,
        }
      : {}),
    ...sizes(inventory),
    inventory,
  };
}
function sizes(inventory) {
  return Object.fromEntries(
    Object.entries(inventory).map(([key, entries]) => [key, entries.length])
  );
}

const obligations = {
  bisim: ["all ordered pairs", "root verdict"],
  engineering: [
    "direct before/after",
    "positive closure before/after",
    "two-state determination",
  ],
  ontology: [
    "ordered supplier rows",
    "units",
    "budget",
    "ordered shipment records",
  ],
  consensus: [
    "initial value",
    "every projected transition",
    "visited states",
    "edges",
    "stutters",
    "violating action and endpoints",
  ],
};
function adapter(source) {
  const declarations = source.match(
    /^(?:export )?(?:(?:async )?function |(?:const|let|class) )/gm
  );
  return {
    bytes: Buffer.byteLength(source),
    declarations: declarations?.length ?? 0,
  };
}

function profile(language, examples) {
  const rows = {};
  const bridge = read(`${previous}cases.mjs`);
  const start = bridge.indexOf("export function prepare");
  const stop = bridge.indexOf("export async function old");
  const end = bridge.indexOf("export const defaultInput");
  invariant(start >= 0 && stop > start && end > stop);
  const production = language === "lion";
  for (const key of tasks) {
    const program = examples[key];
    const source = production
      ? read(`${previous + key}-source.mjs`)
          .split("if(import.meta.main)")[0]
          .split("if (import.meta.main)")[0]
      : "";
    const certificate = production && key === "consensus";
    const checks = [
      ...obligations[key],
      ...(certificate ? ["Lion refinement certificate"] : []),
    ];
    rows[key] = {
      ...measure(language, program),
      adapter: adapter(source),
      checks: checks.length,
      certificate,
    };
  }
  const shared = adapter(
    production ? bridge.slice(stop, end) : bridge.slice(start, stop)
  );
  return { total: totals(rows, shared), shared, rows };
}
function totals(rows, shared) {
  const values = Object.values(rows);
  const inventory = Object.fromEntries(
    Object.keys(values[0].inventory).map((k) => [
      k,
      union(values.map((v) => v.inventory[k])),
    ])
  );
  const sum = (key) => values.reduce((n, v) => n + v[key], 0);
  return {
    nodes: sum("nodes"),
    bytes: sum("bytes"),
    definitions: sum("definitions"),
    ...sizes(inventory),
    checks: sum("checks"),
    adapter: {
      bytes: shared.bytes + values.reduce((n, v) => n + v.adapter.bytes, 0),
      declarations:
        shared.declarations +
        values.reduce((n, v) => n + v.adapter.declarations, 0),
    },
  };
}

export function baseline() {
  return {
    obligations,
    lion: profile("lion", slices()),
    observation: profile("observation", programs),
  };
}

const extras = {
  museum: ["feasibility", "ordered status for every pair"],
  grant: [
    "each world",
    "shared grant",
    "hypothetical survivors",
    "all branches",
    "may",
    "must",
  ],
};
const richer = {
  grant: "basis, claim and branch replay",
  consensus: "reachable graph witness check",
};
const fields = [
  "nodes",
  "bytes",
  "definitions",
  "surface",
  "rules",
  "exceptions",
  "host",
  "checks",
];
const numbers = (row) => Object.fromEntries(fields.map((k) => [k, row[k]]));
function compareCounts(lion, observation, candidate, library) {
  const delta = (baseline) =>
    Object.fromEntries(fields.map((k) => [k, candidate[k] - baseline[k]]));
  return {
    lion: numbers(lion),
    observation: numbers(observation),
    candidate: numbers(candidate),
    withLibrary: {
      nodes: candidate.nodes + library.nodes,
      bytes: candidate.bytes + library.bytes,
      definitions: candidate.definitions + library.definitions,
    },
    deltaLion: delta(lion),
    deltaObservation: delta(observation),
  };
}

export async function compare(selected = [...tasks, ...Object.keys(extras)]) {
  const { expand, library, program } = await import("./language.mjs");
  const original = baseline();
  invariant.deepEqual(original, json(`${here}baseline.json`));
  const names = library.map(([name]) => name);
  invariant.equal(names.length, new Set(names).size);
  const selectedRows = { lion: {}, observation: {}, candidate: {} };
  const result = {
    rows: {},
    obligations: { ...obligations, ...extras },
    richer,
  };
  function librarySize(used) {
    const subset = library.filter(([name]) => used.includes(name));
    const sum = (measure) => subset.reduce((n, b) => n + measure(b), 0);
    return {
      nodes: sum(nodes),
      bytes: sum(bytes),
      definitions:
        subset.length +
        subset.reduce((n, b) => n + measure("candidate", b[1]).definitions, 0),
    };
  }
  for (const task of selected) {
    const plain = program(task);
    const checks = result.obligations[task].length;
    for (const lang of ["lion", "observation"]) {
      selectedRows[lang][task] = original[lang].rows[task] ?? {
        ...measure(lang, json(`${here}programs/${task}.${lang}.json`)),
        adapter: adapter(""),
        checks,
      };
    }
    const candidate = {
      ...measure("candidate", plain, library),
      adapter: adapter(""),
      checks: checks + Number(Object.hasOwn(richer, task)),
    };
    selectedRows.candidate[task] = candidate;
    const size = librarySize(candidate.helpers);
    invariant.equal(size.definitions, candidate.libraryDefinitions);
    const expanded = expand(plain);
    result.rows[task] = {
      ...compareCounts(
        selectedRows.lion[task],
        selectedRows.observation[task],
        candidate,
        size
      ),
      library: size,
      expanded: { nodes: nodes(expanded), bytes: bytes(expanded) },
      helpers: candidate.helpers,
      inventory: candidate.inventory,
    };
  }
  const uses = Object.fromEntries(
    names.map((name) => [
      name,
      selected.filter((task) => result.rows[task].helpers.includes(name)),
    ])
  );
  const usedByCount = (predicate) =>
    librarySize(names.filter((n) => predicate(uses[n].length)));
  const used = usedByCount((n) => n > 0);
  const total = (lang) => totals(selectedRows[lang], adapter(""));
  const expanded = Object.values(result.rows).map((row) => row.expanded);
  result.total = compareCounts(
    total("lion"),
    total("observation"),
    total("candidate"),
    used
  );
  result.expanded = {
    nodes: expanded.reduce((a, b) => a + b.nodes, 0),
    bytes: expanded.reduce((a, b) => a + b.bytes, 0),
  };
  result.library = {
    used,
    shared: usedByCount((n) => n > 1),
    single: usedByCount((n) => n === 1),
    unused: usedByCount((n) => n === 0),
    uses,
  };
  return result;
}
if (import.meta.main) {
  const args = Bun.argv.slice(2);
  if (args[0] === "--compare") {
    console.log(
      JSON.stringify(
        await compare(args.length === 1 ? undefined : args.slice(1)),
        null,
        2
      )
    );
  } else if (args[0] === "--baseline") {
    console.log(JSON.stringify(baseline(), null, 2));
  } else {
    const result = baseline();
    invariant.deepEqual(result, json(`${here}baseline.json`));
    console.log(
      JSON.stringify({
        lion: result.lion.total,
        observation: result.observation.total,
      })
    );
  }
}
