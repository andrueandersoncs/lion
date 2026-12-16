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
import { typescript } from "../match/census.mjs";
import { score } from "../residual/cost.mjs";
import { thresholds } from "../residual/public.mjs";
import { compiler } from "./lower.mjs";
import { migrate } from "./migrate.mjs";
import { modes } from "./modes.mjs";

const read = (file) => readFileSync(join(import.meta.dirname, file), "utf8");
const bytes = (files) =>
  Object.values(files).reduce((s, x) => s + Buffer.byteLength(x), 0);
function count(files) {
  const measured = typescript(files);
  return {
    nodes: measured.raw.nodes,
    sites: measured.total,
    bytes: bytes(files),
  };
}
function controls(original, programs) {
  const changes = [];
  for (const [i, [form]] of modes.entries()) {
    const rename = structuredClone(modes);
    rename[i][0] = "changedInput";
    const lower = compiler(rename);
    const touched = Object.keys(programs).filter(
      (name) => lower(programs[name]) !== original[name]
    );
    invariant.equal(touched.length, 4);
    changes.push({ form, touched });
  }
  const reversed = modes.toReversed();
  const different = compiler(reversed);
  const paths = Object.keys(programs).filter(
    (name) => different(programs[name]) !== original[name]
  );
  invariant.ok(paths.some((x) => x.endsWith("/compile.ts")));
  return { changes, paths };
}
export function prepare() {
  const { data, cost } = score();
  invariant.equal(data.plan.guarded, 0);
  const { programs, stats } = migrate(data.programs);
  const touched = Object.keys(programs).filter(
    (name) => data.programs[name] !== programs[name]
  );
  const before = count(
    Object.fromEntries(touched.map((f) => [f, data.programs[f]]))
  );
  const lowered = Object.fromEntries(touched.map((f) => [f, programs[f]]));
  const normalized = Object.fromEntries(
    touched.map((f) => [
      f,
      programs[f]
        .replace(/\$handler\((\d)\)/g, "$handler$1,")
        .replace(/\| \$role\((\w+)\)/g, "| $role$1"),
    ])
  );
  const changed = { ...count(normalized), bytes: bytes(lowered) };
  const old = read("../sharing/generate.mjs");
  const extra = {
    "lower.mjs": read("lower.mjs"),
    "modes.mjs": read("modes.mjs"),
  };
  const adapter = `import { compiler as specialize } from "./lower.mjs";\nconst project = specialize();\n${old.replace("compile(text)", "compile(project(text))")}`;
  const generated = { "generate.mjs": adapter, ...extra };
  const tools = count(generated),
    prior = count({ "generate.mjs": old });
  const files = {
    ...generated,
    "direct.mjs": read("../sharing/direct.mjs"),
    "language.mjs": read("../branch/language.mjs").replace(
      "../sharing/direct.mjs",
      "./direct.mjs"
    ),
    "library.json": `${JSON.stringify(data.library, null, 2)}\n`,
  };
  const rows = Object.values(stats);
  const uses = rows.reduce(
    (s, row) => s + Object.values(row).reduce((a, b) => a + b, 0),
    0
  );
  const migration = count({ "migrate.mjs": read("migrate.mjs") });
  const baseline = cost.after;
  const after = Object.fromEntries(
    ["nodes", "sites", "bytes"].map((k) => [
      k,
      baseline[k] + changed[k] - before[k] + tools[k] - prior[k],
    ])
  );
  // Also expose the cost if every projection, every directional case and
  // every branch encoded by a template is counted as another selection.
  const entries = modes.flatMap(([, a, b]) => [a, b]).filter(Boolean).length;
  const strict = after.sites + uses + entries + modes.length;
  const result = {
    stats,
    uses,
    entries,
    before,
    changed,
    prior,
    tools,
    baseline,
    after,
    strict,
    migration,
    controls: controls(data.programs, programs),
  };
  return { result, programs, files };
}
export async function build({ programs, files }, destination) {
  const input = inventory();
  const tmp = mkdtempSync(join(tmpdir(), "lion-binding-"));
  try {
    for (const [name, source] of Object.entries(files)) {
      writeFileSync(join(tmp, name), source);
    }
    const request = {
      programs,
      shared: { ...input.specs, ...input.other },
      modules: Object.keys(files),
      compilerRoot: tmp,
    };
    if (destination) {
      mkdirSync(destination);
      return emit(destination, request);
    }
    const checked = system(request);
    mkdirSync(join(tmp, "paired"));
    const { path, complete, authored, independent } = emit(
      join(tmp, "paired"),
      request
    );
    invariant.deepEqual(
      [complete, authored, independent],
      [checked.complete, checked.authored, checked.report.input]
    );
    const api = await thresholds(resolve(path, "../.."));
    return { checked, api };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const data = prepare();
  console.log(
    JSON.stringify({
      result: data.result,
      ...(await build(
        data,
        process.argv[2] ? resolve(process.argv[2]) : undefined
      )),
    })
  );
}
