// Public rule induction versus the row actually produced. All proofs come
// from proof/prove. The optional claim to proof/valid? binds the relation
// name only. It does not independently establish the target schema.
import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export function program(kind, key, value, rows, target) {
  return [
    "begin",
    ["schema", "Input", { key, value }],
    ["schema", "Claim", { answer: target }],
    ["relation", "source", ["key", "value"], { schema: "Input" }],
    ["relation", "best", ["answer"]],
    [
      "rule",
      ["best", [`aggregate/${kind}`, ["array/make", "?k", "?v"]]],
      ["source", "?k", "?v"],
    ],
    ["fact", ...rows.map(([k, v]) => ["source", k, v])],
    ["define", "p", ["proof/prove", "best", "Claim"]],
    ["define", "rows", ["query", ["best", "?answer"]]],
    {
      proof: "p",
      valid: ["proof/valid?", "p"],
      bound: ["proof/valid?", "p", ["quote", "best"]],
      wrong: ["proof/valid?", "p", ["quote", "source"]],
      baseFits: [
        "array/every?",
        ["query", ["source", "?key", "?value"]],
        ["lambda", ["r"], ["schema/fits?", "r", "Input"]],
      ],
      rows: "rows",
      fits: ["schema/fits?", ["array/head", "rows"], "Claim"],
    },
  ];
}

const int = "value/integer?",
  str = "value/string?",
  bool = "value/boolean?";
const cases = [
  ["literal", 1, 2, [[1, 2]]],
  [
    "integerKey",
    int,
    bool,
    [
      [7, true],
      [9, false],
    ],
  ],
  [
    "stringKey",
    str,
    int,
    [
      ["red", 3],
      ["blue", 5],
    ],
  ],
  [
    "both",
    int,
    int,
    [
      [0, 1],
      [2, 3],
    ],
  ],
];
const kinds = ["argMin", "argMax"];
function observe(run) {
  const out = [];
  for (const kind of kinds) {
    for (const [sample, key, value, rows] of cases) {
      for (const [claim, target] of [
        ["key", key],
        ["value", value],
        ["neither", "value/null?"],
      ]) {
        if (claim === "value" && key === value) {
          continue;
        }
        const {
          proof,
          rows: answers,
          ...flags
        } = run(program(kind, key, value, rows, target));
        invariant.equal(answers.length, 1);
        const winner = rows.reduce((best, item) =>
          (kind === "argMin" ? item[0] < best[0] : item[0] > best[0])
            ? item
            : best
        );
        invariant.deepEqual(answers[0], { answer: winner[1] });
        const { proved } = proof;
        let certificates = 0;
        if (proved) {
          invariant.equal(proof.kind, "induction");
          invariant.equal(proof.basis, "rules");
          invariant.equal(proof.target, "best");
          invariant.equal(proof.cases.length, 1);
          invariant.ok(Array.isArray(proof.cases[0].certificates));
          certificates = proof.cases[0].certificates.length;
          invariant.ok(certificates > 0);
        } else {
          invariant.equal(proof.proved, false);
          invariant.ok(proof.counterexample && !proof.vacuous);
        }
        out.push({
          kind,
          sample,
          claim,
          answer: answers[0].answer,
          ...flags,
          proved,
          certificates,
        });
      }
    }
  }
  return out;
}

// Load only the referenced distribution in each fresh process. The second
// process changes one subscript in memory. No certificate is edited.
async function child(entry, alternate) {
  const actual = realpathSync(entry);
  let switches = 0;
  if (alternate) {
    Bun.plugin({
      name: "project-answer",
      setup(build) {
        build.onLoad({ filter: /\/dist\/wire-[^/]+\.mjs$/ }, ({ path }) => {
          invariant.equal(dirname(realpathSync(path)), dirname(actual));
          const src = readFileSync(path, "utf8");
          const start = "const abstractArgExtremum =";
          invariant.equal(src.split(start).length, 2);
          const from = src.indexOf(start);
          const to = src.indexOf("const abstractAggregateHead =", from);
          invariant.ok(to > from);
          const block = src.slice(from, to);
          const match = "sym: items[0]";
          invariant.equal(block.split(match).length, 2);
          switches++;
          return {
            loader: "js",
            contents:
              src.slice(0, from) +
              block.replace(match, "sym: items[1]") +
              src.slice(to),
          };
        });
      },
    });
  }
  const { evalLionSync } = await import(actual);
  const results = observe(evalLionSync);
  invariant.equal(switches, Number(alternate));
  return results;
}

export async function induction(
  entry = fileURLToPath(import.meta.resolve("@lionlang/core"))
) {
  const run = async (mode) => {
    const { stdout } = await promisify(execFile)("bun", [
      fileURLToPath(import.meta.url),
      mode,
      entry,
    ]);
    return JSON.parse(stdout);
  };
  const [a, b] = await Promise.all([run("--current"), run("--payload")]);
  invariant.equal(a.length, b.length);
  const verdict = ({ proved, valid, bound, certificates }) => ({
    proved,
    valid,
    bound,
    certificates,
  });
  const rows = a.map((x, i) => {
    const y = b[i];
    const { kind, sample, claim, answer, fits } = x;
    for (const z of [x, y]) {
      invariant.equal(z.baseFits, true);
      invariant.equal(z.wrong, false);
      invariant.deepEqual(
        [z.kind, z.sample, z.claim, z.answer, z.fits],
        [kind, sample, claim, answer, fits]
      );
    }
    return {
      kind,
      sample,
      claim,
      answer,
      fits,
      current: verdict(x),
      payload: verdict(y),
    };
  });
  const gap = (x) => x.proved && x.valid && x.bound && !x.fits;
  const agrees = (x) => [x.proved, x.valid, x.bound].every((v) => v === x.fits);
  const proofGap = kinds.every((k) => a.some((x) => x.kind === k && gap(x)));
  return {
    proofGap,
    projection: proofGap && b.every(agrees),
    falseAccepts: a.filter(gap).length,
    rejectedMatchingRows: a.filter((x) => !x.proved && x.fits).length,
    wrongRelationRejected: a.length + b.length,
    example: program("argMin", 1, 2, [[1, 2]], 1),
    rows,
  };
}

if (import.meta.main) {
  const [, , mode, entry] = process.argv;
  const result =
    mode === "--current" || mode === "--payload"
      ? await child(entry, mode === "--payload")
      : await induction(mode);
  console.log(JSON.stringify(result));
}
