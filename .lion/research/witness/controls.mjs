import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { assemble, isolated } from "../parity/build.mjs";
import { link, slots } from "./connectives.mjs";
import { erase, files, opposite } from "./migrate.mjs";

function execute(cwd, entry, program) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["-e", program.replace('"@lionlang/core"', JSON.stringify(entry))],
      { cwd, encoding: "utf8", timeout: 60_000 }
    )
  );
}
export function observe(cwd, entry) {
  return Object.fromEntries(
    ["native", "order"].map((name) => {
      const source = readFileSync(
        new URL(`${name}.mjs`, import.meta.url),
        "utf8"
      ).split("if (import.meta.main)")[0];
      invariant.equal(source.split('"@lionlang/core"').length, 2);
      return [
        name,
        execute(
          cwd,
          entry,
          `${source}\nconsole.log(JSON.stringify(${name}()));`
        ),
      ];
    })
  );
}
function client(evaluate) {
  const either = (...xs) => ["schema/anyOf", ...xs];
  const shared = (...xs) => ["schema/allOf", ...xs];
  const match = (v, s) => ["schema/fits?", v, s];
  const results = {};
  for (const [label, goal] of Object.entries({
    supplied: match(1, either(1, 2)),
    same: match(1, shared(1, 2)),
    listed: ["query", match("?v", either(1, 2))],
    why: ["schema/problems", 3, either(1, 2)],
    proof: ["proof/prove", ["schema/includes?", either(1, 2), 1]],
    symbolic: [
      "schema/includes?",
      shared("value/integer?", [
        "lambda",
        ["n"],
        ["number/greaterThan", "n", 0],
      ]),
      "value/integer?",
    ],
    required: [
      "schema/includes?",
      "value/integer?",
      shared("value/integer?", 0),
    ],
    missing: ["query", match("?v", shared("value/integer?", 1))],
    recursive: [
      "begin",
      ["schema", "Node", either(0, "Node")],
      ["query", match("?v", "Node")],
    ],
  })) {
    try {
      results[label] = evaluate(goal);
    } catch (e) {
      results[label] = { error: e._tag ?? e.name, message: e.message };
    }
  }
  return results;
}

function live(affected) {
  const generated = {};
  for (const path of files) {
    const key = path.split("/").at(-1).split(".")[0];
    generated[path.replace("packages/core/", "")] = link(
      erase(readFileSync(path, "utf8"), key),
      affected(key)
    );
  }
  return isolated((cwd) => {
    assemble(cwd, generated);
    return execute(
      cwd,
      "./src/index.ts",
      `import {evalLionSync} from "@lionlang/core";console.log(JSON.stringify((${client})(evalLionSync)));`
    );
  });
}
export function controls() {
  const standard = slots(),
    swap = opposite(),
    ref = live(() => standard);
  const results = {};
  for (const key of ["all", "fit", "listing", "symbolic", "symbols"]) {
    const changed = live((name) =>
      key === "all" || name === key ? swap : standard
    );
    results[key] = {
      changed,
      detected: Object.keys(ref).filter(
        (k) => JSON.stringify(ref[k]) !== JSON.stringify(changed[k])
      ),
    };
  }
  return { ref, results };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
