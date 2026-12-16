// Independent GF.SIGNED native oracle. Each ground observation builds a fresh
// database, including the disjunction. No two-valued completion is assumed.
import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { evalLionSync } from "@lionlang/core";

const clauses = [0, 1].flatMap((head) =>
  [0, 1, ~0, ~1].map((lit) => [head, lit])
);
const atom = (i) => ["r", i];
const literal = (i) => (i < 0 ? ["not", atom(~i)] : atom(i));
const domain = (rules, atoms = 2) => ({ atoms, inputs: [0, 1], rules });

function begin({ inputs, rules }, world) {
  const facts = inputs.filter((i) => world & (1 << i)).map(atom);
  return [
    "begin",
    ["relation", "r", ["i"]],
    ...(facts.length ? [["fact", ...facts]] : []),
    ...rules.map(([head, ...body]) => [
      "rule",
      atom(head),
      ...body.map(literal),
    ]),
  ];
}

function observe(base, form) {
  try {
    return evalLionSync([...base, form]);
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}

function queries(base, i) {
  const yes = atom(i),
    no = ["not", yes];
  return [yes, no, ["or", yes, no]].map((goal) =>
    observe(base, ["query", goal])
  );
}

// Reconstruct every JSON input for a second interpreter, without importing
// its parser or equating the reported disjunction with either signed answer.
export function* programs(rows = native().rows) {
  for (const { program: p, world, signs, excluded } of rows) {
    const base = begin(p, world);
    for (const [i, sign] of signs.entries()) {
      const a = atom(i),
        neg = ["not", a];
      for (const [question, goal, ok] of [
        ["positive", a, sign === null ? null : sign === 1],
        ["negative", neg, sign === null ? null : sign === -1],
        ["excluded", ["or", a, neg], excluded[i]],
      ]) {
        yield {
          program: [...base, ["query", goal]],
          p,
          world,
          atom: i,
          question,
          expected: ok === null ? null : ok ? [{}] : [],
        };
      }
    }
  }
}

function verdict(output) {
  if (isDeepStrictEqual(output, [{}])) {
    return true;
  }
  if (isDeepStrictEqual(output, [])) {
    return false;
  }
  return null;
}

function example(program, world, i = 0) {
  const base = begin(program, world);
  const ask = (head) => observe(base, [head, atom(i)]);
  return {
    program,
    world,
    i,
    base,
    queries: queries(base, i),
    why: ask("why"),
    proof: ask("proof/prove"),
    negativeProof: observe(base, ["proof/prove", literal(~i)]),
    sensitivity: ask("proof/sensitivity"),
  };
}

// Exact outputs for distinct observations on representative inputs. The
// last two are outside the 2-atom census: two competing successful rules
// for a third atom, holding the input positions and facts fixed.
function examples() {
  return {
    missing: example(domain([]), 0),
    positiveLoop: example(domain([[0, 0]]), 0),
    negativeLoop: example(domain([[0, ~0]]), 0),
    supportedLoop: example(domain([[0, ~0]]), 1),
    negatedPair: example(
      domain([
        [0, ~1],
        [1, ~0],
      ]),
      0
    ),
    negatedPremise: example(domain([[0, ~1]]), 0),
    firstSupport: example(domain([[0, 1]]), 1),
    alternative: example(domain([[0, 1]]), 3),
    order: example(
      domain(
        [
          [2, 0],
          [2, 1],
        ],
        3
      ),
      3,
      2
    ),
    reversed: example(
      domain(
        [
          [2, 1],
          [2, 0],
        ],
        3
      ),
      3,
      2
    ),
  };
}

export function native() {
  const rows = [],
    issues = [];
  const counts = {
    positive: 0,
    negative: 0,
    undecided: 0,
    conflict: 0,
    unsupported: 0,
    excluded: 0,
  };
  for (let mask = 0; mask < 256; mask++) {
    const program = domain(clauses.filter((_, index) => mask & (1 << index)));
    for (let world = 0; world < 4; world++) {
      const base = begin(program, world);
      const signs = [],
        excluded = [];
      for (const i of [0, 1]) {
        const outputs = queries(base, i);
        const [yes, no, either] = outputs.map(verdict);
        const conflict = yes === true && no === true;
        const unsupported = yes === null || no === null || either === null;
        const sign =
          conflict || yes === null || no === null
            ? null
            : Number(yes) - Number(no);
        signs.push(sign);
        excluded.push(either);
        counts.positive += Number(sign === 1);
        counts.negative += Number(sign === -1);
        counts.undecided += Number(sign === 0);
        counts.conflict += Number(conflict);
        counts.unsupported += Number(unsupported);
        counts.excluded += Number(either === true);
        if (conflict || unsupported || either !== (yes || no)) {
          issues.push({ mask, world, i, outputs });
        }
      }
      rows.push({ program, world, signs, excluded });
    }
  }
  invariant.equal(
    new Set(rows.map(({ program, world }) => JSON.stringify([program, world])))
      .size,
    1024
  );
  return {
    rows,
    counts,
    issues,
    clauses,
    queries: rows.length * 6,
    examples: examples(),
  };
}

if (import.meta.main) {
  const { rows, ...report } = native();
  console.log(JSON.stringify({ rows: rows.length, ...report }));
}
