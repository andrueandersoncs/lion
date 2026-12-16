// GF.CLAUSE. The migration reads the host once. The compiler sees only
// the new question programs, without AST nodes, offsets or original bytes.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runInThisContext } from "node:vm";
import { contents, paired } from "./build.mjs";
import { compile, policy, read } from "./clause/language.mjs";
import { closure } from "./closure.mjs";
import { demandCosts, measure, sum, testFile } from "./cost.mjs";
import { checkLean } from "./exact.mjs";

const proofs = ".lion/proofs/parity";
export function migrate() {
  const programs = {};
  for (const [name, data] of contents("packages/core/src")) {
    if (
      testFile.test(name) ||
      !name.endsWith(".ts") ||
      data.toString().startsWith("// Generated from")
    ) {
      continue;
    }
    programs[`src/${name}`] = read(data.toString());
  }
  return programs;
}
function aggregate(module) {
  return sum(
    ...Object.entries(module).map(([name, code]) => measure(name, code))
  );
}

export function lower(programs) {
  const histogram = {};
  let edges = 0,
    questions = 0;
  const record = (test, arity) => {
    histogram[test] ??= {};
    const cases = histogram[test];
    cases[arity] = (cases[arity] ?? 0) + 1;
    questions++;
    edges += arity - 1;
  };
  const output = Object.fromEntries(
    Object.entries(programs).map(([file, text]) => [
      file,
      compile(text, record),
    ])
  );
  return { histogram, edges, questions, output };
}

function count(programs, { edges, questions, output }) {
  const source = aggregate(programs);
  const original = aggregate(output);
  invariant.equal(original.branches - source.branches, edges);
  const generator = aggregate(
    Object.fromEntries(
      [...contents(join(import.meta.dirname, "clause"))].map(([name, data]) => [
        name,
        data.toString(),
      ])
    )
  );
  const {
    written: { reference },
    host,
    original: demandOriginal,
  } = demandCosts();
  invariant.equal(host.branches + demandOriginal.branches, original.branches);
  const fresh = sum(generator, source);
  const candidate = Object.fromEntries(
    ["files", "nodes", "branches", "lines", "bytes", "cognitive"].map((k) => [
      k,
      reference[k] + fresh[k] - original[k],
    ])
  );
  const policies = Object.keys(policy).length;
  const charged = candidate.branches + questions + policies;
  return {
    source,
    original,
    generator,
    reference,
    candidate,
    policies,
    charged,
    net: reference.branches - charged,
  };
}

function exercise() {
  const object = Object.freeze({ identity: true });
  const trap = Symbol("tail");
  const cases = [
    undefined,
    null,
    false,
    true,
    0,
    -0,
    Number.NaN,
    "",
    object,
    trap,
  ];
  const probes = ["falsy", "truthy", "present"];
  const matches = [(x) => !x, (x) => !!x, (x) => x !== null && x !== undefined];
  let trials = 0;
  const answers = [];
  for (const [i, key] of probes.entries()) {
    const code = compile(`$ask(${key},ask(0), ask(1), ask(2))`);
    const evaluate = runInThisContext(`(ask)=>${code}`);
    for (const a of cases) {
      for (const b of cases) {
        for (const c of cases) {
          const inputs = [a, b, c];
          const decided = inputs.findIndex((x) => x === trap || matches[i](x));
          const end = decided < 0 ? 2 : decided;
          const trace = [];
          let value;
          try {
            value = evaluate((index) => {
              trace.push(index);
              if (inputs[index] === trap) {
                throw trap;
              }
              return inputs[index];
            });
          } catch (error) {
            invariant.equal(error, trap);
            value = trap;
          }
          invariant.ok(Object.is(value, inputs[end]));
          invariant.deepEqual(trace, [0, 1, 2].slice(0, end + 1));
          trials++;
        }
      }
    }
    answers.push(evaluate((j) => [null, 0, true][j]));
  }
  invariant.deepEqual(answers, [null, true, 0]);
  const bad = [
    "$ask(falsy,a || b, c)",
    "$ask(present,x)",
    "$ask(wrong,x, y)",
    "$ask(present,$ask(present,a, b), c)",
  ];
  for (const source of bad) {
    invariant.throws(() => compile(source));
  }
  invariant.equal(
    compile("$ask(falsy,($ask(truthy,a, b)), c)"),
    "(a || b) && c"
  );
  return { trials, distinct: answers, refused: bad.length };
}

export function clause() {
  const programs = migrate();
  const built = lower(JSON.parse(JSON.stringify(programs)));
  const cost = count(programs, built);
  const probes = exercise();
  const packageProof = paired(built.output, closure, checkLean);
  const pinned = JSON.parse(readFileSync(join(proofs, "builds.json"), "utf8"));
  invariant.deepEqual(packageProof.input, pinned.input);
  invariant.deepEqual(packageProof.all, pinned.present);
  const content = Object.fromEntries(
    Object.keys(programs)
      .sort()
      .map((path) => [path, programs[path]])
  );
  const digest = createHash("sha256")
    .update(JSON.stringify(content))
    .digest("hex");
  const proof = execFileSync("lean", [join(proofs, "Clause.lean")], {
    encoding: "utf8",
  }).trim();
  invariant.doesNotMatch(proof, /sorryAx|warning:|error:/);
  invariant.ok(proof.includes("axioms"));
  return {
    digest,
    histogram: built.histogram,
    edges: built.edges,
    questions: built.questions,
    cost,
    probes,
    packageProof,
    proof: proof.split("\n"),
  };
}

if (import.meta.main) {
  if (process.argv[2] === "emit") {
    const target = process.argv[3];
    mkdirSync(target);
    for (const [file, text] of Object.entries(migrate())) {
      const dest = join(target, `${file}.ask`);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text, { flag: "wx" });
    }
  } else if (process.argv[2] === "compile") {
    const target = process.argv[4];
    const programs = Object.fromEntries(
      [...contents(process.argv[3])]
        .filter(([f]) => f.endsWith(".ts.ask"))
        .map(([f, x]) => [f.slice(0, -4), x.toString()])
    );
    const { output } = lower(programs);
    mkdirSync(target);
    for (const [file, text] of Object.entries(output)) {
      const dest = join(target, file);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text, { flag: "wx" });
    }
  } else {
    console.log(JSON.stringify(clause()));
  }
}
