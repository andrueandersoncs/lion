import invariant from "node:assert/strict";
import ts from "typescript";
import { prepare } from "../absence/system.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { specification, typescript } from "../match/census.mjs";

const core = "packages/core/src/";
const direct = [
  "logic/model",
  "logic/fast-operators",
  "logic/wcoj-join",
  "logic/self-join-aggregate",
  "modules/planning/lineage",
];
const broader = [
  ...direct,
  "logic/proof",
  "logic/terms",
  "logic/explain",
  "logic/fast-semijoin",
  "logic/asof-join",
  "logic/iejoin",
];
function profile(path, text, library, exits) {
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  invariant.equal(ast.parseDiagnostics.length, 0);
  let calls = 0,
    open = 0,
    branches = 0,
    searches = 0;
  const used = new Set();
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText();
      if (name.startsWith("$ask")) {
        invariant.ok(Object.hasOwn(library, name));
        used.add(name);
        calls++;
      } else if (name.startsWith("$end")) {
        const { test, exit } = exits[name];
        const flexible = Number(exit === "throw" || exit === "return");
        const width = 1 + Number(test !== "truth" && test !== "!") + flexible;
        const n = node.arguments.length / width;
        invariant.ok(Number.isSafeInteger(n) && n > 0);
        used.add(name);
        calls++;
        open += flexible * n;
        branches += n;
      } else if (name.startsWith("$seek.")) {
        searches++;
        calls++;
        used.add(name);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const source = typescript({ [path]: text });
  return {
    plain: source.total,
    nodes: source.raw.nodes,
    calls,
    open,
    branches,
    searches,
    used,
  };
}

export function scope({ programs, all, cost } = prepare()) {
  const library = JSON.parse(all["library.json"]),
    exits = JSON.parse(all["exits.json"]);
  const table = Object.fromEntries(
    Object.entries(programs).map(([path, text]) => [
      path,
      profile(path, text, library, exits),
    ])
  );
  const defs = new Map();
  for (const [name, body] of Object.entries(library)) {
    invariant.ok(name.startsWith("$ask"));
    defs.set(name, 1 + typescript({ "rule.ts": body }).total);
  }
  for (const [name, { test }] of Object.entries(exits)) {
    defs.set(name, 3 + Number(test !== "truth"));
  }
  for (const role of cost.roles) {
    defs.set(`$seek.${role}`, 1);
  }
  const ledger = (paths) => {
    const only = new Set(paths);
    invariant.equal(only.size, paths.length);
    const remaining = new Set(
      Object.entries(table)
        .filter(([k]) => !only.has(k))
        .flatMap(([, v]) => [...v.used])
    );
    let nodes = 0,
      plain = 0,
      calls = 0,
      open = 0,
      extra = 0,
      exclusive = 0;
    for (const path of paths) {
      const row = table[path];
      invariant.ok(row, path);
      nodes += row.nodes;
      plain += row.plain;
      calls += row.calls;
      open += row.open;
      extra += row.branches - row.open + row.searches;
    }
    for (const [key, price] of defs) {
      if (!remaining.has(key)) {
        exclusive += price;
      }
    }
    return {
      nodes,
      plain,
      calls,
      open,
      extra,
      exclusive,
      sites: plain + calls + open + exclusive,
      conservative: plain + calls + open + extra + exclusive,
    };
  };
  const sets = Object.keys(table);
  const total = ledger(sets);
  const common = typescript(
    Object.fromEntries(Object.entries(all).filter(([k]) => k.endsWith(".mjs")))
  ).total;
  const spec = specification(inventory().specs).specs.total;
  // The residual evaluator has 13 operations. Add 8 tests, 10 exits,
  // one shared sign and one premise. The caller code is included above.
  const fixed = common + spec + 13 + 8 + 10 + 1 + 1;
  const target = Math.floor((cost.reference.sites * 3) / 4);
  const region = (names) => {
    const paths = names.map((name) => `${core}${name}.ts`);
    const upper = ledger(paths);
    const room = upper.conservative + target - cost.scoped.conservative;
    return {
      upper,
      room,
      roomOpen: upper.sites + target - cost.scoped.sites,
      eligible: room >= 0,
    };
  };
  invariant.deepEqual(
    [total.sites + fixed, total.conservative + fixed],
    [cost.scoped.sites, cost.scoped.conservative]
  );
  const modules = Object.fromEntries(
    broader.map((name) => [name, region([name]).upper.conservative])
  );
  return {
    files: sets.length,
    modules,
    total,
    common,
    spec,
    fixed,
    target,
    scoped: cost.scoped,
    direct: region(direct),
    broader: region(broader),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(scope()));
}
