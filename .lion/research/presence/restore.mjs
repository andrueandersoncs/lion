import invariant from "node:assert/strict";
import { migrate as access } from "../consumer/infer/migrate.mjs";
import { assemble, isolated } from "../parity/build.mjs";
import { elaborate } from "./compile.mjs";
import { erase } from "./migrate.mjs";
import { recover, stage } from "./phase.mjs";

const clean = (programs, fn) =>
  isolated((root) => {
    assemble(root, programs);
    return fn(root);
  });

// A failed comparison remains an ordinary explicit test at the next
// iteration. At least one further original test is kept in each retry.
function refine(original, keep) {
  const inputs = Object.fromEntries(
    Object.entries(original).map(([name, text]) => [
      name,
      erase(text, keep[name]),
    ])
  );
  const programs = Object.fromEntries(
    Object.entries(inputs).map(([name, data]) => [name, data.text])
  );
  const sites = clean(programs, (root) => stage(root, 0));
  const errors = {};
  let inferred = 0,
    retained = 0,
    excess = 0;
  for (const [file, { calls }] of Object.entries(sites)) {
    const wanted = new Map();
    let adjustment = 0;
    for (const [pos, word] of inputs[file].expected) {
      if (word.startsWith(" ")) {
        wanted.set(pos, [word, pos + adjustment]);
      }
      adjustment += word.length;
    }
    for (const [i, { pos, proposed }] of calls.entries()) {
      const item = wanted.get(pos);
      if (item) {
        wanted.delete(pos);
        if (item[0] === proposed) {
          inferred++;
        } else {
          invariant.ok(!keep[file].has(item[1]));
          keep[file].add(item[1]);
          retained++;
        }
      } else if (proposed) {
        errors[file] ??= [];
        errors[file].push([2 * i, ""]);
        excess++;
      }
    }
    invariant.equal(wanted.size, 0);
  }
  return { programs, errors, inferred, retained, excess };
}

export function restore() {
  const { source: original, erased, errors: optional } = access();
  const keep = Object.fromEntries(
    Object.keys(original).map((name) => [name, new Set()])
  );
  const passes = [];
  let trial;
  do {
    trial = refine(original, keep);
    const { inferred, retained, excess } = trial;
    passes.push({ inferred, retained, excess });
  } while (trial.retained);
  const { programs, errors } = trial;
  const reads = clean(erased, (root) => stage(root, 1));
  for (const [file, indices] of Object.entries(optional)) {
    errors[file] ??= [];
    for (const i of indices) {
      const { op, proposed } = reads[file].calls[i];
      errors[file].push([2 * i + 1, proposed ? "" : op]);
    }
  }
  const omissions = [0, 0];
  const output = clean(programs, (root) =>
    recover(root, errors, (step, sites, fixes, out) => {
      invariant.deepEqual(out, step === 0 ? erased : original);
      for (const [file, items] of Object.entries(fixes)) {
        if (step === 1) {
          invariant.deepEqual(
            items.map(([i]) => i),
            optional[file] ?? []
          );
        }
        for (const [id] of items) {
          const given = items.filter(([i]) => id !== i);
          const changed = elaborate({ [file]: sites[file] }, { [file]: given });
          invariant.notEqual(changed[file], out[file]);
          omissions[step]++;
        }
      }
    })
  );
  invariant.deepEqual(output, original);
  return { original, programs, errors, output, passes, omissions };
}
if (import.meta.main) {
  const { passes, omissions } = restore();
  console.log(JSON.stringify({ passes, omissions }));
}
