// Migration is separate from the new implementation. Only this step sees
// the input host package. No unmodified copies of owned modules are needed.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { migrate, name } from "../mode/migrate.mjs";
import { revision } from "../parity/build.mjs";
import { read } from "../parity/clause/language.mjs";
import { testFile } from "../parity/cost.mjs";

const frames = {
  "src/schemas/evaluation.ts": "forms/evaluation.txt",
  "src/evaluation/base-forms/array.ts": "forms/array.txt",
  "src/evaluation/special-forms/logic.ts": "stage/logic.ts.txt",
  [name]: "bmc.ts",
};
export function materialize(root) {
  mkdirSync(root);
  function put(path, body) {
    const dest = join(root, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body, { flag: "wx" });
  }
  const copy = (path, from) => put(path, readFileSync(from));
  const parity = ".lion/research/parity/";
  copy("compile.mjs", join(import.meta.dirname, "compile.mjs"));
  for (const script of [
    "profile.mjs",
    "forms/generate.mjs",
    "stage/generate.mjs",
    "clause/language.mjs",
  ]) {
    copy(`compiler/${script}`, parity + script);
  }
  copy("compiler/modes.mjs", ".lion/research/mode/program/modes.mjs");
  for (const source of ["Demand.lean", "Stage.lean"]) {
    const path = `.lion/proofs/parity/${source}`;
    copy(path, path);
  }
  const files = execFileSync(
    "git",
    ["ls-tree", "-rz", "--name-only", revision, "--", "packages/core"],
    { encoding: "utf8" }
  )
    .split("\0")
    .filter(Boolean);
  let regular = 0,
    fixed = 0,
    special = 0;
  for (const path of files) {
    const target = path.slice("packages/core/".length);
    if (Object.hasOwn(frames, target)) {
      const frame = frames[target];
      const context =
        target === name
          ? migrate(readFileSync(path, "utf8"))
          : readFileSync(parity + frame, "utf8").replace(
              /\{\{\w+\}\}/g,
              (token) => `/*${token}*/`
            );
      put(`frames/${frame}.ask`, read(context));
      special++;
    } else if (
      target.startsWith("src/") &&
      target.endsWith(".ts") &&
      !testFile.test(target) &&
      !readFileSync(path, "utf8").startsWith("// Generated from ")
    ) {
      put(`programs/${target}.ask`, read(readFileSync(path, "utf8")));
      regular++;
    } else {
      copy(`support/${target}`, path);
      fixed++;
    }
  }
  invariant.deepEqual([regular, special, fixed], [168, 4, 241]);
  return { regular, special, fixed };
}
if (import.meta.main) {
  console.log(JSON.stringify(materialize(process.argv[2])));
}
