// Every observation here goes through evalLionSync. The trace case uses its
// public environment option. No compiler, solver or proof hooks are installed.
import invariant from "node:assert/strict";

const x = "?x",
  y = "?y";
const quote = (a) => ["quote", a];
const range = (n) => Array.from({ length: n }, (_, i) => i);
const member = (values) => ["in", x, quote(values)];
const first = (g) => ["proof/prove", ["exists", [x], g]];
const bounded = (n) => [
  ["schema/fits?", x, "value/integer?"],
  ["number/greaterThanOrEqualTo", x, 0],
  ["number/lessThanOrEqualTo", x, n - 1],
];

export function universal(values) {
  const claim = [
    "forall",
    [x],
    ["implies", member(values), ["number/greaterThan", x, -1]],
  ];
  return [
    "begin",
    ["define", "p", ["proof/prove", claim]],
    { result: "p", valid: ["proof/valid?", "p"] },
  ];
}

function verdict(run, n) {
  const { result, valid } = run(universal(range(n)));
  const evidence = result.proof?.exhaustion;
  if (n === 0) {
    invariant.equal(result.vacuous, true);
    invariant.equal(result.proved, false);
  } else {
    invariant.equal(result.proved, true);
    invariant.deepEqual(result.witness, { [x]: 0 });
  }
  if (n > 2049) {
    invariant.deepEqual(result.assumptions, [result.proof.absent]);
  }
  return {
    n,
    proved: result.proved,
    valid,
    vacuous: result.vacuous === true,
    checked: evidence?.checkedCases ?? null,
    assumptions: result.assumptions?.length ?? 0,
  };
}

// The ready fact makes the schema a deferred, closed expression. This takes
// the recursive Solved route. A literal schema would be an ordinary binding.
const gate = ["ready", 1],
  row = ["closed", 1];
const finite = (name, values) => [
  "schema/fits?",
  name,
  ["cond", [gate, ["schema/anyOf", ...values]], ["else", 5]],
];
const negative = ["number/lessThan", x, -1];
const contradiction = [
  ["schema/fits?", y, "value/integer?"],
  ["number/greaterThanOrEqualTo", ["number/multiply", 3, y], x],
  [
    "number/lessThanOrEqualTo",
    ["number/multiply", 2, y],
    ["number/subtract", x, 1],
  ],
];
export function examples(values, second) {
  const domain = finite(x, values);
  const base = [
    "begin",
    ["relation", "ready", ["v"]],
    ["fact", gate],
    ["relation", "closed", ["tag"]],
  ];
  const explain = (...rest) => [
    ...base,
    ["rule", row, ["and", domain, ...rest]],
    ["why", row],
  ];
  return {
    explanation: explain(),
    all: [...base, ["query", domain]],
    certificate: explain(...contradiction),
    exhaustion: explain(finite(y, second), negative),
  };
}

function nested(run, a, b) {
  const { exhaustion } = examples(range(a), range(b));
  const why = run(exhaustion).because[0].but;
  invariant.deepEqual(why.contradicting, a * b ? [negative] : []);
  return {
    a,
    b,
    checked: why.exhaustion?.checkedCases ?? null,
    vacuous: why.vacuous === true,
  };
}

// Fail only on the second visit to the final value. This discriminates
// continuing the witness pass from failure during the initial truth check.
export function trace(run, n, listing, fail) {
  const visits = [];
  const failure = new Error("late predicate failure");
  const env = Object.fromEntries(
    [
      "proof/prove",
      "schema/fits?",
      "value/integer?",
      "number/greaterThanOrEqualTo",
      "number/lessThanOrEqualTo",
    ].map((k) => [k, run(k)])
  );
  let last = 0;
  env.record = (v) => {
    visits.push(v);
    if (v === n - 1 && ++last === 2 && fail) {
      throw failure;
    }
    return true;
  };
  const source = listing ? [member(range(n))] : bounded(n);
  const goal = ["and", ...source, ["record", x]];
  try {
    const result = run(first(goal), { environment: env });
    invariant.equal(result.proved, true);
    return { visits, first: result.example[x] };
  } catch (error) {
    invariant.equal(error, failure);
    return { visits, failure: error.message };
  }
}

function pure(run) {
  const test = ["array/at", quote([true]), x];
  const integer = ["and", ...bounded(2), test];
  const listed = ["and", member([0, 1]), test];
  const attempt = (program) => {
    try {
      return run(program);
    } catch (error) {
      invariant.equal(error._tag, "LogicError");
      invariant.match(error.message, /Index 1 is outside a list of length 1/);
      return error.message;
    }
  };
  return {
    first: attempt(first(integer)),
    all: attempt(["query", integer]),
    listed: attempt(first(listed)),
  };
}

export function publicProbes(run) {
  const direct = [0, 1, 2047, 2048, 2049, 2050].map((n) => verdict(run, n));
  const recursive = [
    [0, 1],
    [1, 0],
    [1, 1],
    [32, 64],
    [3, 683],
    [41, 50],
  ].map(([a, b]) => nested(run, a, b));
  const sample = examples([0, 1], [0]);
  const choice = run(sample.explanation).because[0].example;
  const rows = run(sample.all);
  invariant.deepEqual(choice, { [x]: 0 });
  invariant.deepEqual(rows, [{ x: 0 }, { x: 1 }]);
  const proofs = run(sample.certificate).because[0].but.certificate;
  invariant.equal(proofs.length, 2);
  const swapped = examples([1, 0], [0]);
  const reversed = {
    choice: run(swapped.explanation).because[0].example,
    rows: run(swapped.all),
    proofs: run(swapped.certificate).because[0].but.certificate,
  };
  // WHY has already selected a derivation. Its example need not be the
  // first value in the independently enumerated query.
  invariant.deepEqual(reversed.choice, choice);
  invariant.deepEqual(reversed.rows, rows.toReversed());
  invariant.deepEqual(reversed.proofs, proofs.toReversed());
  for (const proof of proofs) {
    invariant.equal(run(["proof/valid?", quote(proof)]), true);
    invariant.equal(
      run(["proof/valid?", quote({ ...proof, steps: [] })]),
      false
    );
  }
  const ordinary = pure(run);
  const stop = trace(run, 2, false, true);
  const drain = trace(run, 2, true, false);
  const late = trace(run, 2, true, true);
  invariant.deepEqual(stop.visits, [0, 0]);
  invariant.deepEqual(late.visits, [0, 1, 0, 1]);
  invariant.deepEqual(drain.visits, late.visits);
  const metrics = {
    drain:
      stop.first === 0 &&
      drain.first === 0 &&
      late.failure === "late predicate failure" &&
      ordinary.first.example?.[x] === 0 &&
      typeof ordinary.all === "string" &&
      ordinary.all === ordinary.listed,
    boundary:
      direct
        .slice(2)
        .every((r) =>
          r.n <= 2049
            ? r.valid && r.checked === r.n
            : !r.valid && r.checked === null
        ) &&
      recursive
        .slice(3)
        .every((r) => r.checked === (r.a * r.b <= 2049 ? r.a * r.b : null)),
    vacuity:
      direct[0].vacuous &&
      !direct[0].valid &&
      direct[1].valid &&
      direct[1].checked === 1 &&
      recursive.slice(0, 2).every((r) => r.vacuous && r.checked === null) &&
      !recursive[2].vacuous &&
      recursive[2].checked === 1,
  };
  return {
    metrics,
    direct,
    recursive,
    choice,
    rows,
    proofs,
    reversed,
    ordinary,
    callback: { stop, drain, late },
  };
}

export async function native() {
  const { evalLionSync } = await import("../../../packages/core/src/index.ts");
  return publicProbes(evalLionSync);
}
if (import.meta.main) {
  console.log(JSON.stringify(await native()));
}
