import invariant from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "../seed/boot.mjs";
import { read } from "./system.mjs";

// Run exactly the same caller code in separate processes. Raw plan
// identity tests match public host inputs inside execute.mjs.
export function compare(path) {
  const local = import.meta.dirname;
  const expected = JSON.parse(run(resolve("."), join(local, "execute.mjs")));
  const example =
    '{"bits":2,"program":["and",["read-bit",0],["read-bit",1]],"prices":[3,1]}';
  const client = JSON.parse(run(path, "client.mjs", example));
  invariant.deepEqual(
    client,
    JSON.parse(run(resolve("."), join(local, "client.mjs"), example))
  );
  const context = ["src/index.ts", "dist/index.mjs"];
  for (const entry of context) {
    const body = read("execute.mjs").replace(
      "./lion.mjs",
      "./exercise-lion.mjs"
    );
    const files = {
      "exercise-lion.mjs": read("lion.mjs"),
      "interaction.mjs": read("interaction.mjs"),
      "execute.mjs": body,
    };
    const created = [];
    const put = (name, text) => {
      writeFileSync(join(path, name), text, { flag: "wx" });
      created.push(name);
    };
    try {
      put("programs.mjs", read("programs.mjs"));
      for (const [f, t] of Object.entries(files)) {
        const replaced = t.replaceAll(
          "@lionlang/core",
          `./packages/core/${entry}`
        );
        if (f !== "execute.mjs") {
          invariant.notEqual(replaced, t);
        }
        put(f, replaced);
      }
      const result = JSON.parse(run(path, "execute.mjs"));
      invariant.deepEqual(result, expected);
    } finally {
      for (const f of created) {
        rmSync(join(path, f), { force: true });
      }
    }
  }
  return { context, expected, client };
}
if (import.meta.main) {
  console.log(JSON.stringify(compare(process.argv[2])));
}
