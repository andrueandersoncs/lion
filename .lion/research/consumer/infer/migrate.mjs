// The migration has access to the legacy program. The elaborator does not.
import invariant from "node:assert/strict";
import { assemble, contents, isolated } from "../../parity/build.mjs";
import { testFile } from "../../parity/cost.mjs";
import { erase } from "../sites.mjs";
import { elaborate, readTypes } from "./compile.mjs";

export function migrate() {
  const source = {},
    truth = {},
    erased = {};
  for (const [name, data] of contents("packages/core/src")) {
    if (
      testFile.test(name) ||
      !name.endsWith(".ts") ||
      data.toString().startsWith("// Generated from")
    ) {
      continue;
    }
    const file = `src/${name}`;
    source[file] = data.toString();
    const { text, actual } = erase(source[file]);
    erased[file] = text;
    truth[file] = actual;
  }
  const sites = isolated((path) => {
    assemble(path, erased);
    return readTypes(path);
  });
  invariant.deepEqual(Object.keys(sites).sort(), Object.keys(source).sort());
  const stats = { erased: 0, accesses: 0, hits: 0, falseAlarm: 0, misses: 0 };
  const errors = {};
  for (const [file, { text, calls }] of Object.entries(sites)) {
    invariant.equal(text, erased[file]);
    const actual = truth[file];
    stats.erased += actual.size;
    stats.accesses += calls.length;
    for (const [i, { absent, pos, op }] of calls.entries()) {
      const used = actual.get(pos) === op;
      if (used) {
        actual.delete(pos);
        if (absent) {
          stats.hits++;
        } else {
          stats.misses++;
        }
      } else if (absent) {
        stats.falseAlarm++;
      }
      if (used !== absent) {
        errors[file] ??= [];
        errors[file].push(i);
      }
    }
    invariant.equal(actual.size, 0, file);
  }
  const out = elaborate(sites, errors);
  invariant.deepEqual(out, source);
  return { source, erased, stats, errors, out };
}
if (import.meta.main) {
  console.log(JSON.stringify(migrate().stats));
}
