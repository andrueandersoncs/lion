// GF.LIFT. For any Lion integer x, compareNumbers(x,x) is zero. On JS
// integers the equality branch in numbers/exact.ts:359 applies. For Exact
// integers the numerator difference in numbers/exact-math.ts:73 is n-n.
// Thus modules/number.ts:85,88 give x<x false and x>=x true. Each equals
// the stop value in modules/array.ts:185-186, so findMatching returns from
// its first iteration for every x. The string itself is valid list data.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";

const inputs = [
  Number.MIN_SAFE_INTEGER,
  -1,
  0,
  1,
  Number.MAX_SAFE_INTEGER,
  ["number/fromString", "9007199254740993"],
];
const operators = ["array/some?", "array/every?"];

function cases(op) {
  const some = op === "array/some?";
  const predicate = some ? "number/greaterThanOrEqualTo" : "number/lessThan";
  const body = (items, rhs = "v") => [
    op,
    ["array/make", ...items],
    ["lambda", ["v"], [predicate, "v", rhs]],
  ];
  const premise = ["schema/fits?", "?x", "value/integer?"];
  const counterexample = (expr) => [
    "query",
    ["and", premise, some ? ["not", expr] : expr],
  ];
  const bad = body(["?x", "bad"]);
  return {
    plain: body([0, "bad"]),
    reversed: body(["bad", 0]),
    symbolic: counterexample(bad),
    reversedSymbolic: counterexample(body(["bad", "?x"])),
    healthy: counterexample(body(["?x", 0])),
    // v>=0 and v<0 are open for the first item. Both need the second.
    open: counterexample(body(["?x", 0], 0)),
    // Neither x nor -x reaches 1 only for the integer x=0.
    witness: counterexample(body(["?x", ["number/subtract", 0, "?x"]], 1)),
    bounded: [
      "query",
      [
        "and",
        premise,
        ["number/greaterThan", "?x", -3],
        ["number/lessThan", "?x", 3],
        some ? bad : ["not", bad],
      ],
    ],
    ...Object.fromEntries(
      inputs.map((x, i) => [`integer${i}`, body([x, "bad"])])
    ),
  };
}

function observe(evaluate, program) {
  try {
    return { ok: evaluate(program) };
  } catch (error) {
    return { error: error._tag ?? error.name, message: error.message };
  }
}

// A fresh process per policy. Only the two source loads in that process
// are instrumented. The installed package independently checks every result
// of the original schedule. No source or build output is written.
async function source(lazy) {
  const trace = [];
  globalThis.recordDemand = (value) => trace.push(value);
  const step =
    "Effect.flatMap(applyCallable(f, [item], context, depth), formulaOf)";
  const all = `Effect.forEach(items, (item) =>
      ${step}
    )`;
  const call = `Effect.gen(function*(){
    globalThis.recordDemand(item.kind);
    const answer=yield* ${step};
    globalThis.recordDemand(answer.length===0?"false":answer.some(row=>row.length===0)?"true":"open");
    return answer;
  })`;
  // Preserve the original and/or reduction. Stop gathering once a literal
  // true disjunct or false conjunct is available, never at an open formula.
  const short = `Effect.gen(function*(){
    const answers=[];
    for(const item of items){
      const answer=yield* ${call};
      answers.push(answer);
      if(some?answer.some(row=>row.length===0):answer.length===0) break;
    }
    return answers;
  })`;
  const concrete = "booleanResult(name, show(item), yield* call(fn, item))";
  const loaded = [];
  Bun.plugin({
    name: "observe-lion-callbacks",
    setup(build) {
      build.onLoad(
        { filter: /\/core\/src\/(?:logic\/symbolic|modules\/array)\.ts$/ },
        ({ path }) => {
          const text = readFileSync(path, "utf8");
          const symbolic = path.endsWith("/symbolic.ts");
          const target = symbolic ? all : concrete;
          invariant.equal(text.split(target).length, 2, path);
          const replacement = symbolic
            ? lazy
              ? short
              : all.replace(step, call)
            : `(globalThis.recordDemand(typeof item),${concrete})`;
          loaded.push(symbolic);
          return {
            loader: "ts",
            contents: text.replace(target, () => replacement),
          };
        }
      );
    },
  });
  const { evalLionSync: evaluate } = await import(
    "../../../packages/core/src/index.ts"
  );
  invariant.deepEqual(loaded.sort(), [false, true]);
  return operators.map((op) =>
    Object.fromEntries(
      Object.entries(cases(op)).map(([key, expr]) => {
        trace.length = 0;
        return [key, { result: observe(evaluate, expr), trace: [...trace] }];
      })
    )
  );
}

const policy = (name) =>
  JSON.parse(
    execFileSync("bun", [import.meta.filename, name], { encoding: "utf8" })
  );

export function schedule() {
  const eager = policy("eager"),
    short = policy("short");
  const examples = operators.map((op, i) => {
    const programs = cases(op);
    const stop = op === "array/some?";
    const regular = eager[i],
      changed = short[i];
    for (const [key, program] of Object.entries(programs)) {
      invariant.deepEqual(
        regular[key].result,
        observe(evalLionSync, program),
        key
      );
      if (key !== "symbolic") {
        invariant.deepEqual(regular[key].result, changed[key].result, key);
      }
    }
    for (const [index] of inputs.entries()) {
      invariant.deepEqual(regular[`integer${index}`].result, { ok: stop });
    }
    invariant.deepEqual(regular.plain, {
      result: { ok: stop },
      trace: ["number"],
    });
    invariant.deepEqual(regular.reversed.trace, ["string"]);
    invariant.equal(regular.reversed.result.error, "LogicError");
    invariant.match(regular.reversed.result.message, /takes a number/);
    invariant.deepEqual(regular.symbolic.trace, [
      "number",
      String(stop),
      "value",
    ]);
    invariant.equal(regular.symbolic.result.error, "LogicError");
    invariant.match(regular.symbolic.result.message, /infinitely many/);
    invariant.deepEqual(changed.symbolic, {
      result: { ok: [] },
      trace: ["number", String(stop)],
    });
    invariant.deepEqual(regular.reversedSymbolic.trace, ["value"]);
    invariant.equal(regular.reversedSymbolic.result.error, "LogicError");
    invariant.deepEqual(regular.healthy.result, { ok: [] });
    invariant.deepEqual(regular.open.result, { ok: [] });
    invariant.deepEqual(changed.open.trace, [
      "number",
      "open",
      "number",
      String(stop),
    ]);
    invariant.deepEqual(changed.witness, {
      result: { ok: [{ x: 0 }] },
      trace: ["number", "open", "number", "open"],
    });
    invariant.deepEqual(regular.bounded.result, {
      ok: [-2, -1, 0, 1, 2].map((x) => ({ x })),
    });
    return {
      op,
      program: programs.symbolic,
      plain: regular.plain,
      reversed: regular.reversed,
      eager: regular.symbolic,
      short: changed.symbolic,
      reversedSymbolic: regular.reversedSymbolic,
      healthy: regular.healthy,
      open: changed.open,
      witness: changed.witness,
      bounded: regular.bounded.result,
    };
  });
  return { refusal: true, control: true, inputs, examples };
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode === "eager" || mode === "short") {
    console.log(JSON.stringify(await source(mode === "short")));
  } else {
    console.log(JSON.stringify(schedule()));
  }
}
