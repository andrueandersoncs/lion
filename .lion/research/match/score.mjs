import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit } from "../implicit/system.mjs";
import { sum } from "../parity/cost.mjs";
import { census, typescript } from "./census.mjs";
import { compile as c0, read as r0 } from "./initial.mjs";
import { compile, read } from "./language.mjs";

const add = (list) => Object.values(list).reduce((a, b) => a + b, 0);
const group = new Set(["&&", "||", "??"]);
export function evaluate(files, language) {
  const programs = {};
  const matrix = {};
  const hash = createHash("sha256");
  let groups = 0,
    derived = 0,
    relations = 0,
    inferred = 0,
    all = 0;
  for (const [file, raw] of Object.entries(files)) {
    const source = language.read(raw);
    programs[file] = source;
    const decisions = new Map();
    const restored = language.compile(source, (token, actual, guess) => {
      hash.update(JSON.stringify([file, token.pos, actual, guess]));
      matrix[actual] ??= {};
      matrix[actual][guess] = (matrix[actual][guess] ?? 0) + 1;
      all += Number(actual === guess);
      if (group.has(actual)) {
        let root = token.parent;
        while (root.parent.operatorToken?.getText() === actual) {
          root = root.parent;
        }
        decisions.set(root, (decisions.get(root) ?? true) && actual === guess);
      } else {
        relations++;
        inferred += Number(actual === guess);
      }
    });
    groups += decisions.size;
    derived += [...decisions.values()].filter(Boolean).length;
    invariant.equal(restored === raw, true, file);
  }
  return {
    programs,
    results: {
      groups,
      derived,
      relations,
      inferred,
      all,
      matrix,
      digest: hash.digest("hex"),
    },
  };
}

export function analyze(prior = false) {
  const original = census();
  const { core, tool, specs, other } = inventory();
  const { implementation, ts, withProof } = original;
  const files = { ...core, ...tool };
  const { programs, results } = evaluate(
    files,
    prior ? { read: r0, compile: c0 } : { read, compile }
  );
  const sources = prior ? { "language.mjs": "initial.mjs" } : {};
  const modules = ["language.mjs", "generate.mjs", "execute.mjs"];
  const src = typescript(programs);
  const compiler = typescript(
    Object.fromEntries(
      modules.map((name) => [
        name,
        readFileSync(join(import.meta.dirname, sources[name] ?? name), "utf8"),
      ])
    )
  );
  const retained = sum(original.specRaw, original.other);
  const cost = sum(src.raw, compiler.raw, retained);
  invariant.equal(results.all, src.omitted["=="]);
  invariant.equal(
    src.raw.nodes,
    original.core.raw.nodes + original.tool.raw.nodes
  );
  invariant.equal(results.groups, ts.groups);
  invariant.equal(results.relations + ts.relation["!"], ts.relations);
  // Every mixed group with a residual choice counts at least once, even
  // if only one of the original edges is explicit. Also charge each
  // separated residual run, the compiler, direct evaluator and all op cases.
  invariant.ok(src.groups >= results.groups - results.derived);
  invariant.equal(src.relations, ts.relations - results.inferred);
  const definitions = 11;
  const charge = compiler.total + definitions;
  const before = implementation.total;
  const after = original.specs.total + src.total + charge;
  const selected = results.inferred + results.derived;
  const allUses = after + selected;
  const incidental = add(implementation.omitted);
  const counts = {
    before,
    after,
    charge,
    definitions,
    allUses,
    otherTests: incidental,
    proof: withProof.total,
    withProof: withProof.total - before + after,
    withOther: after + incidental + add(compiler.omitted),
    controlOnly:
      implementation.controls +
      src.controls -
      ts.controls +
      compiler.controls +
      3,
    edges: original.implementation.ungrouped,
    edgeNet:
      original.implementation.ungrouped -
      results.all +
      compiler.ungrouped +
      definitions,
  };
  return {
    programs,
    shared: { ...specs, ...other },
    modules,
    sources,
    compilerRoot: import.meta.dirname,
    summary: { original, results, compiler, src, cost, counts },
  };
}
if (import.meta.main) {
  const data = analyze(process.argv.includes("--initial"));
  if (process.argv[2] === "emit") {
    const dir = resolve(process.argv[3]);
    mkdirSync(dir);
    console.log(JSON.stringify(emit(dir, data)));
  } else {
    console.log(JSON.stringify(data.summary));
  }
}
