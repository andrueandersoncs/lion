import invariant from "node:assert/strict";
import ts from "typescript";
import { compiler } from "../direction/lower.mjs";
import { mapping, slots, subjects } from "../forced/guards.mjs";
import { resolve } from "../forced/screen.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { retired } from "../seed/boot.mjs";

const parse = (text) =>
  ts.createSourceFile("sample.ts", text, ts.ScriptTarget.Latest, true);
// A marker on an authored predicate must survive the direction expansion
// exactly once. It carries its ordinal and has no role in selecting a reply.
export function locate(text, rows, library, expected, lower = compiler()) {
  const neutral = text
    .replace(/\$handler\((\d)\)/g, "$handler$1, ")
    .replace(/\| \$role\((\w+)\)/g, "| $role$$$1 ");
  invariant.equal(text.length, neutral.length);
  const tree = parse(neutral);
  invariant.deepEqual(tree.parseDiagnostics, []);
  const sites = slots(tree);
  const kinds = (xs) => xs.map(({ kind, op }) => [kind, op]);
  invariant.deepEqual(kinds(sites), kinds(rows));
  const tag = /\/\*origin:(\d+)\*\//g;
  invariant.equal(text.match(tag), null);
  let marked = text;
  for (const [i, slot] of [...sites.entries()].sort(
    (a, b) => b[1].at - a[1].at
  )) {
    marked = `${marked.slice(0, slot.at)}/*origin:${i}*/${marked.slice(slot.at)}`;
  }
  const expanded = lower(marked);
  const index = new Map();
  let removed = 0;
  const clean = expanded.replace(tag, (m, i, at) => {
    invariant.ok(!index.has(+i));
    invariant.equal(+i, index.size);
    index.set(+i, at - removed);
    removed += m.length;
    return "";
  });
  invariant.equal(index.size, rows.length);
  invariant.ok(clean === lower(text));
  const ast = parse(clean);
  invariant.deepEqual(ast.parseDiagnostics, []);
  const { out, position } = mapping(ast, library);
  invariant.ok(out === expected);
  return rows.map((r, i) => {
    const offset = position.get(index.get(i));
    invariant.ok(Number.isInteger(offset));
    return { ...r, offset };
  });
}
export async function align(diagnostics) {
  const { prepare } = await import("../direction/system.mjs");
  const prepared = prepare();
  const { programs, files } = prepared;
  const library = JSON.parse(files["library.json"]);
  const { core, tool } = inventory();
  const scan = (area) =>
    subjects(
      Object.fromEntries(
        Object.keys(area)
          .filter((f) => !retired.includes(f))
          .map((f) => [f, programs[f]])
      ),
      library,
      area
    );
  const { opaque, rows } = scan(core);
  const prior = resolve(rows, diagnostics);
  invariant.equal(
    prior.hash,
    "7ff4f4e692874e5ef82f0caa7eb5a7116047a562c9e21b70ed034e22a115c90c"
  );
  const recovered = opaque.flatMap((file) =>
    locate(
      programs[file],
      rows.filter((r) => r.file === file),
      library,
      core[file]
    )
  );
  const others = rows.filter((r) => r.offset !== null);
  invariant.equal(recovered.length, 432);
  const joint = resolve([...others, ...recovered], diagnostics);
  const { entries, ...added } = resolve(recovered, diagnostics);
  invariant.equal(joint.status.accepted, 2331 + added.status.accepted);
  invariant.equal(joint.status.unknown, 0);
  const extraction = scan(tool);
  invariant.equal(extraction.rows.length, 645);
  return {
    core,
    prepared,
    prior: prior.hash,
    added,
    joint,
    tools: extraction.rows,
  };
}
