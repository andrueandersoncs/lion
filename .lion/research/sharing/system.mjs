import invariant from "node:assert/strict";
import {
  copyFileSync,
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
import { compiler } from "./language.mjs";
import { mine } from "./mine.mjs";

const modules = ["direct.mjs", "generate.mjs", "language.mjs"];
const file = (name) => join(import.meta.dirname, name);
const code = (name) => readFileSync(file(name), "utf8");
const programs = (names) => Object.fromEntries(names.map((n) => [n, code(n)]));
export function score() {
  const original = census();
  const inputs = inventory(),
    raw = { ...inputs.core, ...inputs.tool };
  const { programs: source, library, applications, ...rest } = mine(raw);
  const compile = compiler(library);
  for (const [f, s] of Object.entries(source)) {
    invariant.equal(compile(s) === raw[f], true, f);
  }
  const text = `${JSON.stringify(library, null, 2)}\n`;
  const definitions = typescript(
    Object.fromEntries(
      Object.entries(library).map(([name, s]) => [`${name}.ts`, s])
    )
  );
  const lib = measure("library.json", text);
  const body = typescript(source);
  const tools = typescript(programs(modules));
  const mining = typescript(programs(["mine.mjs"]));
  const cost = sum(original.specRaw, original.other, body.raw, lib, tools.raw);
  const uses = applications.reduce((s, x) => s + x.uses, 0);
  const parameters = applications.reduce((s, x) => s + x.arity * x.uses, 0);
  const declared = applications.reduce((s, x) => s + x.arity, 0);
  const removed = applications.reduce((s, x) => s + x.controls * x.uses, 0);
  const shared = applications.reduce((s, x) => s + x.controls, 0);
  const residual = original.ts.total - body.total - removed;
  const retained = body.total + original.specs.total;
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
    includingArguments: after + parameters + declared,
    definitions: applications.length,
    layouts: new Set(
      Object.values(library).map((s) => s.replaceAll(/\s+/g, " "))
    ).size,
  };
  const adjusted = {
    ...cost,
    nodes: cost.nodes + definitions.raw.nodes - 2 * applications.length,
  };
  return {
    source,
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
    root = mkdtempSync(join(tmpdir(), "lion-share-"));
  try {
    for (const name of modules) {
      copyFileSync(file(name), join(root, name));
    }
    writeFileSync(
      join(root, "library.json"),
      `${JSON.stringify(data.library, null, 2)}\n`
    );
    const request = {
      modules: [...modules, "library.json"],
      compilerRoot: root,
      programs: data.source,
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
