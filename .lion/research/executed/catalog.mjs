// Scope from specification targets in Git, plus a fresh static reachability
// walk of the extractor. Read target syntax only. Never import a target.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { revision } from "../parity/build.mjs";

function readers() {
  const rows = execFileSync(
    "git",
    [
      "--no-replace-objects",
      "ls-tree",
      "-rz",
      revision,
      "--",
      "specs",
      "packages/core/src",
      "packages/metrics",
    ],
    { encoding: "utf8", env: cleanGitEnv(), maxBuffer: 16 * 1024 * 1024 }
  );
  const hashes = new Map();
  for (const row of rows.split("\0").filter(Boolean)) {
    const [meta, path] = row.split("\t");
    hashes.set(path, meta.split(" ")[2]);
  }
  function read(path) {
    const bytes = readFileSync(path);
    const oid = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    invariant.equal(oid, hashes.get(path), path);
    return bytes.toString();
  }
  function parse(path) {
    const tree = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest);
    invariant.equal(tree.parseDiagnostics.length, 0, path);
    return tree;
  }
  const tools = new Set(["packages/metrics/extract.ts"]);
  for (const path of tools) {
    const tree = parse(path);
    function walk(n) {
      let ref;
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
        ref = n.moduleSpecifier;
      } else if (ts.isImportTypeNode(n)) {
        ref = n.argument.literal;
      } else if (
        ts.isCallExpression(n) &&
        ["import", "lazyRequire", "require"].includes(
          n.expression.getText(tree)
        )
      ) {
        ref = n.arguments[0];
      }
      if (ref && ts.isStringLiteral(ref) && ref.text.startsWith(".")) {
        const dest = join(dirname(path), ref.text);
        if (dest.startsWith("packages/metrics/")) {
          tools.add(dest);
        }
      }
      ts.forEachChild(n, walk);
    }
    walk(tree);
  }
  invariant.equal(tools.size, 32);
  const specs = [...hashes.keys()]
    .filter((p) => p.startsWith("specs/") && p.endsWith(".lion.json"))
    .sort();
  return { specs, tools, parse, read };
}

// Theorem expressions only. Count spellings even in unreachable arms, skip
// quoted data and field names. This is not lexical resolution or a call log.
function mentions(term) {
  const found = new Set();
  function visit(x) {
    if (typeof x === "string") {
      found.add(x);
    } else if (Array.isArray(x)) {
      if (x[0] === "quote") {
        return;
      }
      if (x[0] === "lambda" || x[0] === "define") {
        x.slice(2).forEach(visit);
      } else {
        x.forEach(visit);
      }
    } else if (x && typeof x === "object") {
      Object.values(x).forEach(visit);
    }
  }
  visit(term);
  return found;
}

export function rowsFor(path, spec) {
  const functions = (spec.functions ?? []).filter(
    (f) => f.runtimeOnly !== true
  );
  const local = functions.map((f) => f.name);
  const exported = functions
    .filter((f) => f.export !== false)
    .map((f) => f.name);
  invariant.equal(new Set(local).size, local.length, path);
  return spec.theorems.map((item, index) => {
    const kind = item.kind ?? "prove";
    invariant.ok(["prove", "calc", "invariant"].includes(kind));
    const expr = kind === "prove" ? item.goal : item.spec;
    invariant.notEqual(expr, undefined);
    const names = mentions(expr);
    return {
      path,
      index,
      kind,
      name: item.name,
      local,
      exported,
      mentioned: local.filter((n) => names.has(n)),
    };
  });
}

// The comments identify the obligations present when written. Their
// assertions provide no evidence of which calls have run.
export function checkTarget(tree, rows) {
  invariant.ok(rows.length);
  const { path, local, exported } = rows[0];
  invariant.ok(tree.text.startsWith(`// Generated from ${path} `));
  invariant.deepEqual(
    tree.text.split("\n").filter((line) => line.startsWith(" * - [")),
    rows.map(
      ({ name, kind }) =>
        ` * - [${kind}] ${name} (proved: true, proof/valid?: true)`
    )
  );
  const seen = new Map();
  for (const n of tree.statements) {
    const isPublic =
      n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    function add(name) {
      invariant.ok(!seen.has(name));
      seen.set(name, isPublic);
    }
    if (ts.isFunctionDeclaration(n) && n.body) {
      add(n.name.text);
    }
    if (ts.isVariableStatement(n)) {
      for (const d of n.declarationList.declarations) {
        const x = d.initializer;
        if (x && (ts.isArrowFunction(x) || ts.isFunctionExpression(x))) {
          add(d.name.text);
        }
      }
    }
  }
  for (const name of local) {
    invariant.equal(seen.get(name), exported.includes(name), `${path} ${name}`);
  }
  const extra = [...seen.keys()].filter((name) => !local.includes(name));
  for (const name of extra) {
    invariant.equal(seen.get(name), false, `unexpected export ${name}`);
  }
  return extra;
}

export function census() {
  const { specs, tools, read, parse } = readers();
  const targets = new Set();
  const rows = [];
  const counts = [];
  for (const path of specs) {
    const spec = JSON.parse(read(path));
    const target = spec.target;
    if (!(target.startsWith("packages/core/src/") || tools.has(target))) {
      continue;
    }
    invariant.ok(!targets.has(target));
    targets.add(target);
    const items = rowsFor(path, spec);
    const extras = checkTarget(parse(target), items);
    const { local, exported } = items[0];
    const mentioned = new Set(items.flatMap((r) => r.mentioned));
    counts.push({
      path,
      local: local.length,
      exported: exported.length,
      private: local.length - exported.length,
      runtimeOnly: spec.functions.length - local.length,
      explicit: spec.functions.filter(
        (f) => f.runtimeOnly !== true && f.export === true
      ).length,
      defaultExport: spec.functions.filter(
        (f) => f.runtimeOnly !== true && f.export === undefined
      ).length,
      theorems: items.length,
      defaultProve: spec.theorems.filter((t) => t.kind === undefined).length,
      prove: items.filter((r) => r.kind === "prove").length,
      invariant: items.filter((r) => r.kind === "invariant").length,
      calc: items.filter((r) => r.kind === "calc").length,
      mentioned: mentioned.size,
      mentionedExports: exported.filter((name) => mentioned.has(name)).length,
      noLocal: items.filter((r) => !r.mentioned.length).length,
      privateOnly: items.filter(
        (r) =>
          r.mentioned.length &&
          r.mentioned.every((name) => !exported.includes(name))
      ).length,
      mixed: items.filter(
        (r) =>
          r.mentioned.some((name) => exported.includes(name)) &&
          r.mentioned.some((name) => !exported.includes(name))
      ).length,
      extras,
    });
    rows.push(...items);
  }
  invariant.equal([...targets].filter((t) => tools.has(t)).length, 5);
  invariant.equal(targets.size, 52);
  invariant.equal(rows.length, 328);
  const totals = {};
  for (const row of counts) {
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "number") {
        totals[k] = (totals[k] ?? 0) + v;
      }
    }
  }
  return { revision, repositorySpecs: specs.length, totals, counts, rows };
}
export function catalog() {
  return census().rows;
}
if (import.meta.main) {
  const { rows, ...report } = census();
  console.log(JSON.stringify(report, null, 2));
}
