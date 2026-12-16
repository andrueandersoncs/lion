import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { audit } from "../branch/charge.mjs";
import { compiler } from "../branch/language.mjs";
import { compiler as project } from "../direction/lower.mjs";
import { modes } from "../direction/modes.mjs";
import { prepare } from "../direction/system.mjs";
import { typescript } from "../match/census.mjs";
import { assemble, isolated } from "../parity/build.mjs";
import { check, file, replacement } from "./replace.mjs";

function cost(source, library) {
  const m = typescript({ [file]: source });
  const uses = audit(source, library).applications;
  invariant.ok(uses.every((x) => x.name.startsWith("$ask") && !x.hidden));
  return {
    nodes: m.raw.nodes,
    sites: m.total + uses.length,
    bytes: m.raw.bytes,
    uses: uses.length,
  };
}
export function candidate() {
  const { programs, files } = prepare();
  const original = readFileSync(file, "utf8");
  const library = JSON.parse(files["library.json"]);
  const recover = (text) => compiler(library)(project(modes)(text));
  const source = programs[file];
  invariant.ok(recover(source) === original);
  const { output, snippets, old } = replacement(source);
  const translated = recover(output);
  invariant.ok(translated === replacement(original).output);
  const removed = cost(old.join("\n"), library);
  const explicit = Object.values(snippets).join("\n");
  const unshared = cost(explicit, library);
  // Use the two already installed questions again on the new branches.
  const shared = (s) =>
    s
      .replace(
        "firstOnly && xs.length > 0",
        "$askAllGreater(firstOnly, xs.length, 0)"
      )
      .replace(
        "state.incomplete || state.checkedCases > MAX_EXHAUSTION_BRANCHES",
        "$askAnyGreater(state.incomplete, state.checkedCases, MAX_EXHAUSTION_BRANCHES)"
      );
  invariant.equal(recover(shared(output)) === translated, true);
  const added = cost(shared(explicit), library);
  invariant.equal(added.uses, unshared.uses + 2);
  const baseline = { nodes: 559_163, sites: 24_782, bytes: 4_655_785 };
  const after = Object.fromEntries(
    Object.keys(baseline).map((k) => [k, baseline[k] - removed[k] + added[k]])
  );
  return {
    translated,
    model: {
      removed,
      unshared,
      added,
      baseline,
      after,
      strict: after.sites + 32,
    },
  };
}
const probe = (path) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        "-e",
        `import {publicProbes} from ${JSON.stringify(join(import.meta.dirname, "native.mjs"))};import {evalLionSync} from ${JSON.stringify(path)}; console.log(JSON.stringify(publicProbes(evalLionSync)))`,
      ],
      { encoding: "utf8" }
    )
  );
export function run(suite = false) {
  const { translated, model } = candidate();
  const delta = check();
  const baseline = probe(resolve("packages/core/src/index.ts"));
  return isolated((path) => {
    assemble(path, { "src/logic/model.ts": translated });
    invariant.ok(
      readFileSync(join(path, "src/logic/model.ts"), "utf8") === translated
    );
    const actual = probe(join(path, "src/index.ts"));
    invariant.deepEqual(actual, baseline);
    if (suite) {
      execFileSync(process.execPath, ["run", "--cwd", path, "test"], {
        stdio: "inherit",
      });
    }
    return {
      delta,
      model,
      baseline,
      metrics: {
        ...actual.metrics,
        native: true,
        quarter: 4 * model.after.sites <= 3 * 29_310,
      },
    };
  });
}
if (import.meta.main) {
  console.log(JSON.stringify(run(process.argv.includes("--suite"))));
}
