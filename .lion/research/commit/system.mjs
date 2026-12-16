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
import { measure } from "../parity/cost.mjs";
import { score } from "../residual/cost.mjs";
import { thresholds } from "../residual/public.mjs";
import { count } from "./count.mjs";
import { migrate } from "./migrate.mjs";

const code = (file) => readFileSync(join(import.meta.dirname, file), "utf8");
const local = (file) =>
  code(file).replace("../sharing/direct.mjs", "./direct.mjs");
const asJSON = (x) => `${JSON.stringify(x, null, 2)}\n`;
function files(library, definitions) {
  const old = code("../sharing/generate.mjs");
  const changed = old
    .replace(
      "import { compiler }",
      'import {expand} from "./compile.mjs";\nimport { compiler }'
    )
    .replace(
      "const src =",
      'const rules = JSON.parse(readFileSync(join(import.meta.dirname,"exits.json"),"utf8"));\nconst src ='
    )
    .replace("compile(text)", "compile(expand(text,rules))");
  invariant.ok(changed.includes("compile(expand("));
  return {
    "direct.mjs": code("../sharing/direct.mjs"),
    "language.mjs": local("../branch/language.mjs"),
    "generate.mjs": changed,
    "law.mjs": local("law.mjs"),
    "compile.mjs": code("compile.mjs"),
    "library.json": asJSON(library),
    "exits.json": asJSON(definitions),
  };
}

export function prepare(base = score()) {
  const { data, cost } = base,
    before = data.programs;
  invariant.equal(data.plan.guarded, 0);
  invariant.deepEqual([cost.after.sites, cost.after.nodes], [25_475, 574_530]);
  const { programs, definitions, rows } = migrate(before);
  const audit = count(before, programs, definitions);
  const all = files(data.library, definitions);
  const sites = rows.reduce((n, r) => n + r.length, 0);
  invariant.equal(audit.sites, sites);
  invariant.equal(audit.uses, rows.length);
  invariant.equal(
    audit.args,
    rows.reduce((n, r) => n + r.args.length, 0)
  );
  invariant.equal(audit.groups, rows.filter((r) => r.length > 1).length);
  const usage = Object.fromEntries(
    Object.entries(Object.groupBy(rows, (r) => r.name)).map(([id, list]) => [
      id,
      { uses: list.length, sites: list.reduce((n, r) => n + r.length, 0) },
    ])
  );
  const a = typescript(before),
    b = typescript(programs);
  const same = Object.fromEntries(
    Object.entries(all).filter(([k]) => k.endsWith(".mjs"))
  );
  const compiler = typescript(same);
  const defs = measure("exits.json", all["exits.json"]);
  const tools = typescript({ "migrate.mjs": code("migrate.mjs") });
  const engine = {
    nodes: compiler.raw.nodes,
    sites: compiler.total + 13,
    bytes: compiler.raw.bytes,
  };
  const retained = cost.after;
  const discount = a.total - b.total;
  invariant.equal(
    discount,
    rows.reduce(
      (n, r) => n + r.length * (1 + Number(r.def.test !== "truth")),
      0
    )
  );
  const entries = Object.values(definitions);
  // Count each header, predicate, branch, and exit policy. Charge all
  // role implementations as well, including unused ones in the compiler.
  const templates = entries.reduce(
    (n, r) => n + 3 + Number(r.test !== "truth"),
    0
  );
  const primitive = 8 + 10;
  const operations = engine.sites - 13 - cost.compiler.sites + primitive;
  const adjusted =
    retained.sites - discount + operations + templates + audit.uses;
  const after = {
    nodes:
      retained.nodes -
      a.raw.nodes +
      b.raw.nodes -
      cost.compiler.nodes +
      engine.nodes +
      defs.nodes,
    bytes:
      retained.bytes -
      a.raw.bytes +
      b.raw.bytes -
      cost.compiler.bytes +
      engine.bytes +
      defs.bytes,
    fixed: adjusted,
    sites: adjusted + audit.open,
    conservative: adjusted + audit.sites,
    arguments: adjusted + audit.args,
  };
  const migration = {
    nodes: cost.migration.nodes + tools.raw.nodes,
    sites: cost.migration.sites + tools.total,
    bytes: cost.migration.bytes + tools.raw.bytes,
  };
  return {
    programs,
    all,
    definitions,
    library: data.library,
    record: {
      usage,
      audit,
      engine,
      discount,
      primitive,
      operations,
      templates,
      migration,
      reference: cost.before,
      retained,
      after,
    },
  };
}

export async function build(prepared, destination) {
  const { programs, all } = prepared;
  const { specs, other } = inventory();
  const root = mkdtempSync(join(tmpdir(), "committed-"));
  try {
    for (const [name, text] of Object.entries(all)) {
      writeFileSync(join(root, name), text);
    }
    const input = {
      programs,
      modules: Object.keys(all),
      compilerRoot: root,
      shared: { ...specs, ...other },
    };
    if (destination) {
      mkdirSync(destination);
      return emit(destination, input);
    }
    const checked = system(input);
    const copy = mkdtempSync(join(tmpdir(), "transfer-"));
    try {
      const { path, complete, authored, independent } = emit(copy, input);
      invariant.deepEqual(
        [complete, authored, independent],
        [checked.complete, checked.authored, checked.report.input]
      );
      const api = await thresholds(resolve(path, "../.."));
      return { checked, api };
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const prepared = prepare();
  const destination =
    process.argv[2] === "emit" ? resolve(process.argv[3]) : undefined;
  console.log(
    JSON.stringify({
      cost: prepared.record,
      ...(await build(prepared, destination)),
    })
  );
}
