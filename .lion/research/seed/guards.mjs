// GF.SEED. Only the harmless synthetic modules below are run as programs.
// In particular the authority routes are examined as syntax, never invoked.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import { emitModuleRaw as stage0 } from "../../../packages/metrics/src/extract-ts-core.ts";
import { emitModuleRaw as stage1 } from "../../../packages/metrics/src/lion-compiler.ts";
import { inventory } from "../implicit/inventory.mjs";

const read = (path) => readFileSync(path, "utf8");
const grouped = (tests) => tests.map((s) => `(${s})`).join(" || ");

// Load just the four local compiler files. Insert one observation immediately
// around each join, retaining the original enclosing clause for source identity.
function load(text, imports, observe) {
  const { outputText, diagnostics } = ts.transpileModule(text, {
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });
  invariant.equal(diagnostics.length, 0);
  const run = runInThisContext(
    `(function(exports, require, observe){ ${outputText}\nreturn exports; })`
  );
  return run(
    {},
    (file) => {
      invariant.ok(Object.hasOwn(imports, file), file);
      return imports[file];
    },
    observe
  );
}

function compilers(observe) {
  const imports = {};
  function add(name, index) {
    const path = `./${name}.ts`;
    let text = read(`packages/metrics/src/${name}.ts`);
    if (index) {
      const call = "joinMergedCond(tests)";
      invariant.equal(text.split(call).length, 2, name);
      text = text.replace(call, `observe(clauses[${index}], tests, ${call})`);
    }
    imports[path] = load(text, imports, observe);
    return imports[path].emitModuleRaw;
  }
  add("extract-ts-barrel");
  add("extract-ts-stmts", "i");
  return [add("extract-ts-core"), add("lion-compiler", "idx")];
}

// Independently index every maximal run of adjacent equal literal results.
// A string-table lowering can bypass the statement emitter altogether.
function candidates(spec) {
  const runs = new Map();
  function visit(x, path) {
    if (!x || typeof x !== "object") {
      return;
    }
    if (
      Array.isArray(x) &&
      x[0] === "cond" &&
      x.slice(1).every((c) => Array.isArray(c) && c.length === 2)
    ) {
      for (let i = 1; i < x.length; ) {
        const [q, result] = x[i];
        let j = i + 1;
        if (q !== "else" && [false, true, null].includes(result)) {
          while (j < x.length && x[j][0] !== "else" && x[j][1] === result) {
            j++;
          }
        }
        if (j > i + 1) {
          const questions = x.slice(i, j).map(([question]) => question);
          runs.set(x[i], { path: `${path}/${i}`, questions, result });
        }
        i = j;
      }
    }
    for (const [k, v] of Object.entries(x)) {
      visit(v, `${path}/${k}`);
    }
  }
  visit(spec, "");
  return runs;
}

// Each opaque predicate occurrence gets its own reply, including repeats.
// Normalize !== as negation of strict equality for the emitter's equality fold.
function parsed(conditions) {
  const atoms = [];
  function lower(node) {
    if (ts.isParenthesizedExpression(node)) {
      return lower(node.expression);
    }
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    ) {
      return ["!", lower(node.operand)];
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.getText();
      if (op === "&&" || op === "||") {
        return [op, lower(node.left), lower(node.right)];
      }
      if (op === "!==") {
        return [
          "!",
          atoms.push(`${node.left.getText()} === ${node.right.getText()}`) - 1,
        ];
      }
    }
    return atoms.push(node.getText()) - 1;
  }
  const tree = [
    "||",
    ...conditions.map((q) => {
      const file = ts.createSourceFile(
        "guard.ts",
        `if (${q}) {}`,
        ts.ScriptTarget.Latest,
        true
      );
      invariant.equal(file.parseDiagnostics.length, 0, q);
      invariant.equal(file.statements.length, 1, q);
      return lower(file.statements[0].expression);
    }),
  ];
  return { tree, atoms };
}

function source(questions) {
  let next = 0;
  function lower(q) {
    if (Array.isArray(q)) {
      const [head, ...parts] = q;
      if (head === "not") {
        return ["!", lower(parts[0])];
      }
      if (head === "and" || head === "or") {
        return [head === "and" ? "&&" : "||", ...parts.map(lower)];
      }
    }
    return next++;
  }
  return { tree: ["||", ...questions.map(lower)], count: next };
}

function inspect(tree, mask) {
  const trace = [];
  function evaluate(node) {
    if (typeof node === "number") {
      trace.push(node);
      return Math.floor(mask / 2 ** node) % 2 === 1;
    }
    const [op, ...children] = node;
    if (op === "!") {
      return !evaluate(children[0]);
    }
    return op === "&&" ? children.every(evaluate) : children.some(evaluate);
  }
  return { value: evaluate(tree), trace: trace.join(",") };
}

export function compare(questions, tests, merged) {
  const reference = source(questions),
    individual = parsed(tests);
  const actual = parsed([merged]),
    corrected = parsed([grouped(tests)]);
  invariant.equal(reference.count, individual.atoms.length);
  invariant.deepEqual(actual.atoms, individual.atoms);
  invariant.deepEqual(corrected.atoms, individual.atoms);
  const assignments = 2 ** reference.count;
  invariant.ok(Number.isSafeInteger(assignments));
  let truth = 0,
    trace = 0,
    traceOnly = 0,
    repairedDifferences = 0;
  for (let mask = 0; mask < assignments; mask++) {
    const expected = inspect(reference.tree, mask),
      old = inspect(actual.tree, mask),
      fixed = inspect(corrected.tree, mask);
    invariant.deepEqual(inspect(individual.tree, mask), expected);
    truth += Number(old.value !== expected.value);
    trace += Number(old.trace !== expected.trace);
    traceOnly += Number(
      old.value === expected.value && old.trace !== expected.trace
    );
    repairedDifferences += Number(
      fixed.value !== expected.value || fixed.trace !== expected.trace
    );
  }
  return {
    atoms: reference.count,
    assignments,
    truth,
    trace,
    traceOnly,
    repairedDifferences,
  };
}

function audit(spec, path, raw, events) {
  const runs = candidates(spec);
  const target = read(spec.target);
  const shipped = target.replace(/\/\*\*[\s\S]*?\*\//, (header) =>
    header.replace(/^ \* - \[(?:prove|invariant|calc)\] .*\n/gm, "")
  );
  invariant.ok(raw.trimEnd() === shipped.trimEnd(), spec.target);
  const sites = [];
  const locations = new Map();
  const tables = new Set();
  if (runs.size) {
    const file = ts.createSourceFile(
      spec.target,
      target,
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(file.parseDiagnostics.length, 0, spec.target);
    for (const stmt of file.statements) {
      if (!ts.isVariableStatement(stmt)) {
        continue;
      }
      const definition = stmt.declarationList.declarations[0];
      if (definition.initializer?.getText().includes("_TABLE[")) {
        tables.add(definition.name.getText());
      }
      function visit(n) {
        if (ts.isIfStatement(n)) {
          const key = `${definition.name.getText()} ${n.expression.getText()}`;
          const values = locations.get(key) ?? [];
          values.push(
            file.getLineAndCharacterOfPosition(n.getStart()).line + 1
          );
          locations.set(key, values);
        }
        ts.forEachChild(n, visit);
      }
      visit(definition);
    }
  }
  const seen = new Set();
  for (const { clause, tests, merged } of events) {
    if (tests.length < 2) {
      continue;
    }
    const run = runs.get(clause);
    invariant.ok(run, "merged run missing from source");
    invariant.equal(run.questions.length, tests.length, run.path);
    invariant.ok(!seen.has(run.path), run.path);
    seen.add(run.path);
    const { path: address, questions, result } = run;
    const fn = spec.functions[Number(address.split("/")[2])].name;
    const lines = locations.get(`${fn} ${merged}`);
    invariant.equal(lines?.length, 1, `${fn} ${merged}`);
    const neg = tests.map((s) => s.startsWith("!"));
    sites.push({
      fn,
      spec: path,
      path: address,
      target: spec.target,
      line: lines[0],
      result,
      tests: tests.length,
      sourceNegated: questions.filter((q) => q[0] === "not").length,
      leadingNegations: neg.filter(Boolean).length,
      deMorganRuns: neg.filter((v, i) => v && !neg[i - 1] && neg[i + 1]).length,
      ...compare(questions, tests, merged),
    });
  }
  const bypassed = [...runs.values()]
    .filter((r) => !seen.has(r.path))
    .map((r) => {
      const fn = spec.functions[Number(r.path.split("/")[2])].name;
      invariant.ok(tables.has(fn), `Unaccounted run in ${fn}`);
      return { target: spec.target, spec: path, path: r.path, fn };
    });
  return { sites, bypassed };
}

// Harmless complete modules. Run both unchanged compilers and their in-memory
// variants with each test parenthesized, then observe actual callback order.
function specimen(numeric, control) {
  const q = [0, 1, 2].map((i) =>
    numeric ? ["number/greaterThan", ["read", i], 0] : ["read", i]
  );
  return {
    description: "Guard grouping",
    functions: [
      {
        name: "pick",
        params: [["read", `(i: number) => ${numeric ? "number" : "boolean"}`]],
        returns: "number | null",
        body: [
          "cond",
          [["not", [control ? "and" : "or", q[0], q[1]]], null],
          [["not", q[2]], null],
          ["else", 1],
        ],
      },
    ],
  };
}

export function examples() {
  const fixed = compilers((_, tests) => grouped(tests));
  return [false, true].flatMap((numeric) =>
    [false, true].map((control) => {
      const spec = specimen(numeric, control);
      const [zero, one, zeroGrouped, oneGrouped] = [
        stage0,
        stage1,
        ...fixed,
      ].map((emit) => load(emit(spec, "sample", [])).pick);
      function run(data) {
        const observe = (pick) => {
          const trace = [];
          const value = pick((i) => {
            trace.push(i);
            return data[i];
          });
          return { value, trace };
        };
        const expected = observe((read) => {
          const yes = (i) => (numeric ? read(i) > 0 : read(i));
          if (!(control ? yes(0) && yes(1) : yes(0) || yes(1))) {
            return null;
          }
          if (!yes(2)) {
            return null;
          }
          return 1;
        });
        return {
          expected,
          zero: observe(zero),
          one: observe(one),
          zeroGrouped: observe(zeroGrouped),
          oneGrouped: observe(oneGrouped),
        };
      }
      return { numeric, control, run };
    })
  );
}

function synthetic() {
  return examples().map(({ numeric, control, run }) => {
    const domain = numeric ? [-1, 0, 1] : [false, true];
    const cases = [];
    for (const a of domain) {
      for (const b of domain) {
        for (const c of domain) {
          const data = [a, b, c];
          const results = run(data);
          invariant.deepEqual(results.zero, results.one);
          invariant.deepEqual(results.zeroGrouped, results.expected);
          invariant.deepEqual(results.oneGrouped, results.expected);
          cases.push({ data, ...results });
        }
      }
    }
    const failures = cases.filter((r) => r.zero.value !== r.expected.value);
    return {
      numeric,
      control,
      cases: cases.length,
      different: failures.length,
      trace: cases.filter(
        (r) => r.zero.trace.join() !== r.expected.trace.join()
      ).length,
      first: failures[0] ?? null,
    };
  });
}

export function guards() {
  const events = [];
  const stages = compilers((clause, tests, merged) => {
    events.push({ clause, tests, merged });
    return merged;
  });
  const sites = [],
    bypassed = [];
  const inputs = Object.entries(inventory().specs);
  let joins = 0;
  for (const [path, text] of inputs) {
    const spec = JSON.parse(text);
    const output = stage0(spec, path, []);
    invariant.ok(stage1(spec, path, []) === output, path);
    const rows = stages.map((emit) => {
      events.length = 0;
      const code = emit(spec, path, []);
      invariant.ok(code === output, path);
      const result = audit(spec, path, code, events);
      return { ...result, joins: events.length };
    });
    invariant.deepEqual(rows[0], rows[1]);
    joins += rows[0].joins;
    sites.push(...rows[0].sites);
    bypassed.push(...rows[0].bypassed);
  }
  invariant.ok(sites.length > 0 && sites.some((s) => s.deMorganRuns));
  const divergent = sites.filter((s) => s.truth || s.trace);
  const concrete = synthetic();
  const sum = (k) => sites.reduce((n, r) => n + r[k], 0);
  return {
    scope: [
      "The measured core and extractor dependency closure. Count each source run once after checking both stages.",
      "The target comparison omits theorem summary comments and trailing whitespace. The two raw compiler outputs are compared in full.",
      "Each opaque predicate occurrence has an independent Boolean result. The trace lists the occurrences requested in order.",
      "This checks grouping, assuming each individual predicate's lowering. Some abstract assignments may be impossible on real inputs.",
      "Concrete values and callback traces come only from the synthetic programs.",
    ],
    metrics: {
      truth: sum("truth") > 0,
      trace: sum("trace") > 0,
      concrete: concrete.some((s) => s.different > 0),
      tree: sum("repairedDifferences") === 0,
      rare: divergent.length < 10,
    },
    counts: {
      targets: inputs.length,
      stages: stages.length,
      joins,
      merged: sites.length,
      bypassed: bypassed.length,
      tests: sum("tests"),
      sourceNegated: sum("sourceNegated"),
      leadingNegations: sum("leadingNegations"),
      deMorganRuns: sum("deMorganRuns"),
      assignments: sum("assignments"),
      divergent: divergent.length,
      truth: sum("truth"),
      trace: sum("trace"),
      traceOnly: sum("traceOnly"),
      repairedDifferences: sum("repairedDifferences"),
    },
    sites,
    bypassed,
    synthetic: concrete,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(guards(), null, 2));
}
