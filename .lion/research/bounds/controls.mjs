import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { assemble, isolated } from "../parity/build.mjs";
import { erase, files } from "./migrate.mjs";
import { native } from "./native.mjs";
import { lower, parts } from "./print.mjs";
import { questions } from "./questions.mjs";

export function probe(cwd, entry) {
  const source = readFileSync(new URL("native.mjs", import.meta.url), "utf8");
  const label = '"@lionlang/core"';
  invariant.equal(source.split(label).length, 2);
  const script = source
    .replace(label, JSON.stringify(entry))
    .split("if (import.meta.main)")[0];
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["-e", `${script}\nconsole.log(JSON.stringify(native()));`],
      { cwd, encoding: "utf8" }
    )
  );
}
function live(forms) {
  const generated = {};
  for (const path of files) {
    const original = readFileSync(path, "utf8");
    const where = path.split("/").at(-1).split(".")[0];
    generated[path.replace("packages/core/", "")] = lower(
      erase(original, where),
      forms
    );
  }
  return isolated((cwd) => {
    assemble(cwd, generated);
    return probe(cwd, "./src/index.ts");
  });
}

function compare(a, b) {
  const changes = {};
  for (const [id, name, field] of [
    ["compound", "queries", "actual"],
    ["witness", "why", "tree"],
    ["terms", "terms", "actual"],
    ["proof", "proofs", "result"],
  ]) {
    const rows = a[id][name],
      others = b[id][name];
    invariant.equal(others.length, rows.length);
    const diffs = rows.flatMap((r, i) =>
      isDeepStrictEqual(r, others[i]) ? [] : [i]
    );
    const i = diffs[0];
    changes[id] = {
      count: diffs.length,
      ...(i === undefined
        ? {}
        : {
            index: i,
            goal: rows[i].goal,
            old: rows[i][field],
            changed: others[i][field],
          }),
    };
  }
  return changes;
}
export function controls() {
  const standard = parts();
  const oracle = native();
  invariant.deepEqual(live(standard), JSON.parse(JSON.stringify(oracle)));
  const opposite = parts({
    ...questions,
    implies: ["not", ["and", 1, ["not", 0]]],
  });
  const reference = JSON.parse(JSON.stringify(oracle));
  const result = {};
  for (const [k, forms] of Object.entries({
    shared: opposite,
    lower: {
      ...standard,
      simple: standard.simple.replace("!optimistic", "optimistic"),
    },
    why: {
      ...standard,
      missing: standard.missing.replace("never, vars)", "never, vars, true)"),
    },
    premise: {
      ...standard,
      conditional: standard.conditional.replace("!optimistic", "optimistic"),
    },
    conclusion: {
      ...standard,
      conditional: standard.conditional.replace(
        "vars, optimistic)\n          :",
        "vars, !optimistic)\n          :"
      ),
    },
    quantifier: {
      ...standard,
      all: standard.all.replace("!optimistic", "optimistic"),
    },
    proof: { ...standard, witness: opposite.witness },
  })) {
    invariant.notDeepEqual(forms, standard, k);
    result[k] = compare(reference, live(forms));
  }
  return result;
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
