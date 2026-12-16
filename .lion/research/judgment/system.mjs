import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { audit } from "../branch/charge.mjs";
import { prepare } from "../direction/system.mjs";
import { typescript } from "../match/census.mjs";
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { measure } from "../parity/cost.mjs";
import { checkLean } from "../parity/exact.mjs";
import { thresholds } from "../residual/public.mjs";
import { cold, dependencies, run, source } from "../seed/boot.mjs";
import { examples } from "../unit/client.mjs";
import { change, erase, guides, path, read } from "./migrate.mjs";
import { specialize } from "./print.mjs";

const price = (files, additional = 0) => {
  const measured = typescript(files);
  const { nodes, bytes } = measured.raw;
  return { nodes, bytes, sites: measured.total + additional };
};
const program = (body) => ({ [path]: body });
function implementation(data) {
  const original = readFileSync(path, "utf8"),
    form = data.programs[path];
  const removed = erase(form);
  const breaks = guides(original);
  const instructions = JSON.stringify(breaks);
  invariant.ok(specialize(erase(original), breaks) === original);
  const before = data.files["generate.mjs"];
  const generate = `import {specialize as checkEvidence} from "./print.mjs";
const lineBreaks=${instructions};
${before.replace("compile(project(text))", 'name === "packages/core/src/logic/proof.ts" ? checkEvidence(compile(project(text)), lineBreaks) : compile(project(text))')}`;
  const extra = {
    "generate.mjs": generate,
    "relation.mjs": read("relation.mjs"),
    "print.mjs": read("print.mjs"),
    "interpret.mjs": read("interpret.mjs"),
    "ask.mjs": read("ask.mjs"),
    "search.mjs": read("search.mjs").split("// Oracle")[0],
  };
  const lib = JSON.parse(data.files["library.json"]);
  const charge = (body) =>
    price(program(body), audit(body, lib).applications.length);
  const base = charge(form),
    remaining = charge(removed);
  const old = price({ "generate.mjs": before });
  const emitted =
    typescript(program(original)).total -
    typescript(program(erase(original))).total;
  const uses = (removed.match(/\$judgment\(/g) ?? []).length;
  invariant.equal(uses, 2);
  const added = price(extra, emitted + uses);
  const search = price({
    "search.mjs": extra["search.mjs"],
    "ask.mjs": extra["ask.mjs"],
  });
  const delta = Object.fromEntries(
    Object.keys(old).map((k) => [k, remaining[k] - base[k] + added[k] - old[k]])
  );
  const baseline = { nodes: 559_163, bytes: 4_655_785, sites: 24_782 };
  const after = Object.fromEntries(
    Object.keys(delta).map((k) => [k, baseline[k] + delta[k]])
  );
  const layout = measure("breaks.json", instructions);
  const migration = price({ "migrate.mjs": read("migrate.mjs") });
  const fault = change(original, (_k, part) =>
    part.replace(" || proof.vacuous === true", "")
  );

  invariant.equal(
    (fault.match(/proof\.vacuous === true/g) ?? []).length + 2,
    (original.match(/proof\.vacuous === true/g) ?? []).length
  );
  data.programs[path] = removed;
  Object.assign(data.files, extra);
  return {
    base,
    remaining,
    old,
    added,
    uses,
    emitted,
    layout,
    migration,
    search,
    delta,
    baseline,
    after,
    strict: after.sites + 32,
  };
}

const build = (cwd) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd,
  });
export async function system(destination) {
  const dir = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-evidence-"));
  if (destination) {
    mkdirSync(dir);
  }
  try {
    const input = prepare(),
      cost = implementation(input);
    const authored = join(dir, "source"),
      output = join(dir, "restored"),
      core = join(output, "packages/core");
    const specs = source(join(authored, "input"), input.programs);
    for (const [name, body] of Object.entries(input.files)) {
      writeFileSync(join(authored, name), body);
    }
    dependencies(dir);
    const prior = contents(authored);
    run(authored, "generate.mjs", output);
    const unchanged = compare(prior, contents(authored));
    invariant.ok(
      readFileSync(join(output, path), "utf8") === readFileSync(path, "utf8")
    );
    const { result, independent, checked } = cold(output, specs);
    for (const file of ["bun.lock", "package.json", "vitest.shared.ts"]) {
      copyFileSync(file, join(output, file));
    }
    symlinkSync(resolve("node_modules"), join(output, "node_modules"), "dir");
    build(core);
    copyFileSync(".lion/research/presence/eval.mjs", join(output, "eval.mjs"));
    const report = isolated((base) => {
      reference(base);
      build(base);
      const a = contents(base),
        b = contents(core);
      const published = (m) =>
        new Map(
          [...m].filter(([f]) => f.startsWith("dist/") || f === "package.json")
        );
      const all = compare(a, b);
      return {
        input: independent,
        all,
        published: compare(published(a), published(b)),
        checked: checkLean(base, core, all.files),
        scope: closure(core),
      };
    });
    return {
      cost,
      unchanged,
      compiler: result,
      checked,
      report,
      execution: examples(core),
      evidence: JSON.parse(
        execFileSync(
          process.execPath,
          [".lion/research/judgment/example.mjs", dir],
          { encoding: "utf8" }
        )
      ),
      api: await thresholds(output),
    };
  } finally {
    if (!destination) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await system(process.argv[2])));
}
