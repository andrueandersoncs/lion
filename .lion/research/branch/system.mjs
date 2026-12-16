import invariant from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { emit, system } from "../implicit/system.mjs";
import { census, typescript } from "../match/census.mjs";
import { measure, sum } from "../parity/cost.mjs";
import { branchTree, compiler } from "./language.mjs";
import { mine } from "./mine.mjs";

const code = (name) => readFileSync(join(import.meta.dirname, name), "utf8");
function sources() {
  return {
    "direct.mjs": code("../sharing/direct.mjs"),
    "generate.mjs": code("../sharing/generate.mjs"),
    "language.mjs": code("language.mjs").replace(
      "../sharing/direct.mjs",
      "./direct.mjs"
    ),
  };
}

export function score() {
  const original = census();
  const inputs = inventory(),
    raw = { ...inputs.core, ...inputs.tool };
  const { programs, library, applications, ...rest } = mine(raw);
  const compile = compiler(library);
  const neutral = {};
  for (const [f, s] of Object.entries(programs)) {
    invariant.equal(compile(s) === raw[f], true, f);
    neutral[f] = branchTree(s).root.text;
  }
  const text = `${JSON.stringify(library, null, 2)}\n`;
  const headers = applications.filter((x) => x.name.startsWith("$when"));
  const definitions = typescript(
    Object.fromEntries(
      Object.entries(library).map(([name, s]) => [
        `${name}.ts`,
        name.startsWith("$when") ? `if (${s}) {}` : s,
      ])
    )
  );
  const lib = measure("library.json", text);
  const body = typescript(neutral);
  const tools = typescript(sources());
  const mining = typescript({
    "expressions.mjs": code("../sharing/mine.mjs"),
    "headers.mjs": code("mine.mjs"),
  });
  const cost = sum(original.specRaw, original.other, body.raw, lib, tools.raw);
  const uses = applications.reduce((s, x) => s + x.uses, 0);
  const parameters = applications.reduce((s, x) => s + x.arity * x.uses, 0);
  const declared = applications.reduce((s, x) => s + x.arity, 0);
  const when = headers.reduce((s, x) => s + x.uses, 0);
  const commas = headers.reduce((s, x) => s + (x.arity - 1) * x.uses, 0);
  const removed = applications.reduce((s, x) => s + x.controls * x.uses, 0);
  const shared = applications.reduce((s, x) => s + x.controls, 0);
  // The parser represents a named statement with an if token. Transfer that
  // charge to the application rather than counting it twice.
  const residual = original.ts.total - (body.total - when) - removed;
  const retained = body.total - when + original.specs.total;
  const before = original.implementation.total;
  const charge = tools.total + 13;
  const after =
    retained +
    residual +
    uses +
    definitions.total +
    applications.length +
    charge;
  invariant.equal(shared, definitions.total);
  invariant.equal(
    uses,
    Object.values(rest.changed).reduce((s, x) => s + x, 0)
  );
  invariant.ok(applications.every((x) => x.controls >= 2 && x.uses > 1));
  invariant.equal(
    before - after,
    removed - uses - shared - applications.length - charge
  );
  const counts = {
    uses,
    when,
    parameters,
    declared,
    removed,
    shared,
    residual,
    retained,
    before,
    after,
    charge,
    includingMining: after + mining.total,
    includingProof: after + original.theorems.total,
    extraPerWhen: after + when,
    extraPerUse: after + uses,
    includingArguments: after + parameters + declared,
    definitions: applications.length,
    branches: headers.length,
    layouts: new Set(
      Object.values(library).map((s) => s.replaceAll(/\s+/g, " "))
    ).size,
  };
  // Use the exact source byte length, not the length of the parser surrogate.
  const actualBytes = Object.values(programs).reduce(
    (n, s) => n + Buffer.byteLength(s),
    0
  );
  invariant.equal(actualBytes, body.raw.bytes);
  const adjusted = {
    ...cost,
    nodes:
      cost.nodes +
      definitions.raw.nodes -
      2 * applications.length -
      2 * commas +
      when,
    expanded: cost.nodes + definitions.raw.nodes + when,
  };
  return {
    programs,
    library,
    rest,
    results: {
      counts,
      applications,
      body,
      tools,
      mining,
      cost,
      adjusted,
      definitions,
    },
  };
}
export function build(data, destination) {
  const input = inventory(),
    root = mkdtempSync(join(tmpdir(), "lion-branch-"));
  try {
    const files = {
      ...sources(),
      "library.json": `${JSON.stringify(data.library, null, 2)}\n`,
    };
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(root, name), text);
    }
    const request = {
      modules: Object.keys(files),
      compilerRoot: root,
      programs: data.programs,
      shared: { ...input.specs, ...input.other },
    };
    if (destination) {
      mkdirSync(destination);
      return emit(destination, request);
    }
    return system(request);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const data = score();
  const result =
    process.argv[2] === "emit"
      ? build(data, resolve(process.argv[3]))
      : process.argv[2] === "build"
        ? build(data)
        : data.results;
  console.log(JSON.stringify(result));
}
