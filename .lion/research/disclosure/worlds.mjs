import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { erase, files } from "../bounds/migrate.mjs";
import { lower, parts } from "../bounds/print.mjs";
import { questions } from "../bounds/questions.mjs";
import { assemble, isolated } from "../parity/build.mjs";

export const switches = [
  "rule direction",
  "runtime direction",
  "proof direction",
  "symbolic direction",
  "premise side",
  "conclusion side",
  "negation side",
  "universal side",
  "witness side",
];
const original = parts();
const reversed = parts({
  ...questions,
  implies: ["not", ["and", 1, ["not", 0]]],
});
const paths = files.map((f) => [
  f.replace("packages/core/", ""),
  f.split("/").at(-1).split(".")[0],
  readFileSync(f, "utf8"),
]);
const templates = paths.map(([f, k, s]) => [f, erase(s, k)]);
function change(source, from, to) {
  invariant.equal(source.split(from).length, 2, from);
  return source.replace(from, () => to);
}
export function variant(mask) {
  invariant.ok(Number.isInteger(mask) && mask >= 0 && mask < 512);
  const fields = { ...original };
  for (const [index, name] of [
    "counter",
    "conditional",
    "witness",
    "boolean",
  ].entries()) {
    if (mask & (1 << index)) {
      fields[name] = reversed[name];
    }
  }
  if (mask & 16) {
    fields.conditional = change(
      fields.conditional,
      "!optimistic",
      "optimistic"
    );
  }
  if (mask & 32) {
    fields.conditional = change(
      fields.conditional,
      "vars, optimistic)\n          :",
      "vars, !optimistic)\n          :"
    );
  }
  if (mask & 64) {
    fields.simple = change(fields.simple, "!optimistic", "optimistic");
  }
  if (mask & 128) {
    fields.all = change(fields.all, "!optimistic", "optimistic");
  }
  if (mask & 256) {
    fields.missing = change(
      fields.missing,
      "never, vars)",
      "never, vars, true)"
    );
  }
  return fields;
}
// Compare rewriting the reference pieces in situ to constructing the
// same intervention by filling the erased GF.BOUNDS inputs.
export function sources(mask) {
  const forms = variant(mask);
  const result = {};
  for (const [i, [f, , raw]] of paths.entries()) {
    let direct = raw;
    for (const [key, before] of Object.entries(original)) {
      if (raw.includes(before)) {
        direct = change(direct, before, forms[key]);
      }
    }
    const [path, template] = templates[i];
    invariant.equal(path, f);
    const candidate = lower(template, forms);
    invariant.ok(direct === candidate, `${mask}: ${f}`);
    result[f] = candidate;
  }
  return result;
}
export const sha = (s) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
function driver() {
  const standard = readFileSync(
    new URL("../bounds/native.mjs", import.meta.url),
    "utf8"
  );
  const imported = standard
    .replace('"@lionlang/core"', '"./src/index.ts"')
    .split("if (import.meta.main)")[0];
  const client = readFileSync(new URL("held.mjs", import.meta.url), "utf8");
  // Capture public inputs before any code that labels their correctness.
  const ask = `function ask(base, form, options) {
   const program=[...base,form];
   const input=structuredClone({program,options});
   let value;
   try { value=evalLionSync(program,options); }
   catch(e) {value={error:e._tag??e.name,message:e.message};}
   calls.push({...input,value});
   return value;
 }\n`;
  return `const calls=[];\n${imported.replace(/function ask\([\s\S]*?(?=function observe)/, () => ask)}\n${client}
native();
const extra=held(evalLionSync);
console.log(JSON.stringify([...calls,...extra]));`;
}
export function block(start, end) {
  const code = driver();
  return isolated((cwd) => {
    assemble(cwd, {});
    const literals = {},
      rows = [];
    const hashes = [];
    let inputs, signature;
    for (let mask = start; mask < end; mask++) {
      const fileset = sources(mask);
      hashes.push(sha(fileset));
      for (const [f, s] of Object.entries(fileset)) {
        writeFileSync(join(cwd, f), s);
      }
      const results = JSON.parse(
        execFileSync(process.execPath, ["-e", code], { cwd, encoding: "utf8" })
      );
      const current = results.map(({ value, ...item }) => item);
      if (!inputs) {
        inputs = current;
        signature = JSON.stringify(current);
      }
      invariant.ok(
        signature === JSON.stringify(current),
        `Inputs changed at ${mask}`
      );
      const row = results.map(({ value }, i) => {
        invariant.notEqual(value, undefined, `undefined response ${mask} ${i}`);
        const result = JSON.stringify(value);
        const id = sha(result);
        if (Object.hasOwn(literals, id)) {
          invariant.equal(literals[id], result);
        }
        literals[id] = result;
        return id;
      });
      rows.push(row);
    }
    return { inputs, literals, rows, hashes };
  });
}
export async function matrix() {
  const script = fileURLToPath(import.meta.url);
  const outputs = await Promise.all(
    Array.from({ length: 4 }, async (_, i) => {
      const p = Bun.spawn(
        [process.execPath, script, String(i * 128), String(128 * (i + 1))],
        { stdout: "pipe", stderr: "inherit" }
      );
      const data = await new Response(p.stdout).text();
      invariant.equal(await p.exited, 0);
      return JSON.parse(data);
    })
  );
  const inputs = outputs[0].inputs,
    values = new Map(),
    rows = [];
  const hashes = outputs.flatMap((x) => x.hashes);
  invariant.equal(new Set(hashes).size, 512);
  for (const batch of outputs) {
    invariant.deepEqual(batch.inputs, inputs);
    for (const [id, v] of Object.entries(batch.literals)) {
      invariant.equal(sha(v), id);
      if (values.has(id)) {
        invariant.equal(values.get(id), v);
      }
      values.set(id, v);
    }
    rows.push(...batch.rows);
  }
  invariant.equal(rows.length, 512);
  const names = [...values.keys()];
  const ids = new Map(names.map((k, i) => [k, i]));
  const data = rows.map((row) => row.map((k) => ids.get(k)));
  invariant.ok(
    data.every(
      (row) => row.length === inputs.length && row.every(Number.isInteger)
    )
  );
  return {
    inputs,
    replies: [...values.values()].map((x) => JSON.parse(x)),
    data,
    programs: sha(hashes),
  };
}
if (import.meta.main) {
  const [, , a, b] = process.argv;
  console.log(JSON.stringify(a ? block(Number(a), Number(b)) : await matrix()));
}
