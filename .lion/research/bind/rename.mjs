import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { compile, read } from "../implicit/language.mjs";

// Retain the domain of reserved words. Compare structural roles with all
// ordinary identifiers replaced by fresh names, including property names.
// This tests choice of policy, never equivalence of renamed JS programs.
export function rename(source) {
  const names = new Map();
  const tree = ts.createSourceFile(
    "test.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(tree.parseDiagnostics.length, 0);
  let tag = "zzBinding",
    count = 0;
  while (source.includes(tag)) {
    tag += "z";
  }
  let pos = 0,
    out = "";
  function walk(n) {
    if (
      ts.isIdentifier(n) &&
      n.text !== "undefined" &&
      !["$q", "$all", "$present", "$any"].includes(n.text)
    ) {
      if (!names.has(n.text)) {
        names.set(n.text, tag + names.size);
      }
      out += source.slice(pos, n.getStart()) + names.get(n.text);
      pos = n.end;
      count++;
    }
    ts.forEachChild(n, walk);
  }
  walk(tree);
  return { out: out + source.slice(pos), count, names: names.size };
}

// Use the exact preceding compiler with just one predictor clause removed.
// No residual classifier or table is supplied by the input.
export function anonymous() {
  const src = readFileSync(
    new URL("../implicit/language.mjs", import.meta.url),
    "utf8"
  );
  const first = src.indexOf("  if (\n    ts.isCallExpression(x) &&");
  const stop = src.indexOf("\n}", first);
  invariant.ok(first > 0 && stop > first);
  invariant.ok(src.slice(first, stop).includes("x.expression.getText()"));
  return src.slice(0, first) + src.slice(stop + 1);
}
export function load() {
  const text = anonymous().replace(
    'from "typescript"',
    `from ${JSON.stringify(import.meta.resolve("typescript"))}`
  );
  return import(
    `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`
  );
}

function inspect(files, language) {
  let groups = 0,
    hits = 0,
    changes = 0,
    old = 0,
    names = 0,
    uses = 0;
  const hash = createHash("sha256");
  function get(reader, input) {
    const rows = [];
    const source = reader(input, ({ name, guess, arity }) =>
      rows.push({ name, guess, arity })
    );
    return { rows, source };
  }
  for (const file of Object.keys(files).sort()) {
    const input = files[file];
    const prior = get(read, input);
    const next = get(language.read, input);
    invariant.equal(compile(prior.source), input);
    invariant.equal(language.compile(next.source), input);
    const renaming = rename(input);
    const again = get(language.read, renaming.out);
    invariant.equal(language.compile(again.source), renaming.out);
    invariant.deepEqual(again.rows, next.rows, file);
    invariant.equal(prior.rows.length, next.rows.length);
    names += renaming.names;
    uses += renaming.count;
    for (const [i, a] of prior.rows.entries()) {
      const b = next.rows[i];
      invariant.equal(a.name, b.name);
      changes += Number(a.guess !== b.guess);
      old += Number(a.name === a.guess);
      hits += Number(b.name === b.guess);
      groups++;
    }
    hash.update(JSON.stringify([file, next.rows, again.rows, renaming.out]));
  }
  return {
    files: Object.keys(files).length,
    names,
    uses,
    groups,
    changes,
    old,
    hits,
    digest: hash.digest("hex"),
  };
}
export async function audit() {
  const { core, tool } = inventory();
  const lang = await load();
  const check = (fn) =>
    fn("$q(isValid(), fail())").replace("isValid", "valid") ===
    fn("$q(valid(), fail())");
  invariant.equal(check(compile), false);
  invariant.equal(check(lang.compile), true);
  return { core: inspect(core, lang), tool: inspect(tool, lang) };
}
if (import.meta.main) {
  console.log(JSON.stringify(await audit()));
}
