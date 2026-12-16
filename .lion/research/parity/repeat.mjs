// GF.BUILD. Default and serial trials are deliberately separate from the approval
// check. A difference in any file is retained, including a declaration-only change.
import { renameSync } from "node:fs";
import {
  assemble,
  build,
  compare,
  contents,
  isolated,
  reference,
} from "./build.mjs";
import { generate } from "./forms/generate.mjs";

function trial(control) {
  return isolated((path) => {
    const left = reference(path);
    const a = build(path);
    renameSync(path, `${path}-original`);
    if (control) {
      reference(path);
    } else {
      assemble(path, generate());
    }
    const input = compare(left, contents(path));
    const b = build(path);
    const changes = [];
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(name);
      const y = b.get(name);
      if (x && y && x.equals(y)) {
        continue;
      }
      changes.push({ name, old: x?.length, new: y?.length });
    }
    return { input: input.sha256, changes };
  });
}
if (import.meta.main) {
  for (const control of [true, false]) {
    for (let round = 0; round < 4; round++) {
      console.log(JSON.stringify({ control, round, ...trial(control) }));
    }
  }
}
