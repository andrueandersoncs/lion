import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { compiler } from "../branch/language.mjs";
import offers from "../intervals/offers.json";
import { assemble, isolated } from "../parity/build.mjs";
import { expand } from "./compile.mjs";

const input = [
  ["time/parse", "1970-01-02T00:00:00.000Z"],
  [
    "begin",
    ["relation", "offer", ["price", "vendor"]],
    ["relation", "winners", ["selected0", "selected1"]],
    offers.rule,
    ["fact", ...offers.request.start.map((i) => ["offer", ...offers.rows[i]])],
    ["query", ["winners", "?low", "?high"]],
  ],
  ["number/add", 2, 3],
];
const sample = (files) =>
  isolated((path) => {
    assemble(path, files);
    const stmt = `import {evalLionSync} from "./src/index.ts";
      const observations = ${JSON.stringify(input)}.map(e=>evalLionSync(e))
      const valid = x => x === null || Number.isSafeInteger(x)
      if(!valid(observations[0]) || !observations[1].every(r=>valid(r.low)&&valid(r.high))) throw new TypeError("Unrepresentable answer")
      console.log(JSON.stringify(observations))`;
    return JSON.parse(
      execFileSync("bun", ["-e", stmt], { cwd: path, encoding: "utf8" })
    );
  });

export function clients({ programs, library, definitions }) {
  const name = "$endNullEqual";
  invariant.deepEqual(definitions[name], { test: "===", exit: "null" });
  const compile = compiler(library);
  const changed = {
    ...definitions,
    [name]: { ...definitions[name], test: "!==" },
  };
  const root = "packages/core/",
    control = {},
    fault = {},
    single = {};
  let uses = 0;
  for (const [file, text] of Object.entries(programs)) {
    if (!text.includes(name)) {
      continue;
    }
    const local = file.slice(root.length);
    invariant.ok(file.startsWith(root));
    const good = compile(expand(text, definitions));
    const bad = compile(expand(text, changed));
    invariant.equal(readFileSync(file, "utf8") === good, true);
    invariant.equal(good === bad, false);
    uses += text.split(name).length - 1;
    control[local] = good;
    fault[local] = bad;
    if (local === "src/modules/time.ts") {
      single[local] = bad;
    }
  }
  const reference = sample({}),
    matched = sample(control),
    one = sample(single),
    all = sample(fault);
  invariant.deepEqual(reference, matched);
  invariant.deepEqual(reference, [86_400_000, [{ low: 4, high: 1 }], 5]);
  invariant.deepEqual(one, [null, reference[1], 5]);
  invariant.deepEqual(all[1], [{ low: null, high: null }]);
  invariant.equal(all[0], one[0]);
  invariant.equal(all[2], 5);
  return {
    files: Object.keys(fault).sort(),
    uses,
    reference,
    matched,
    one,
    all,
  };
}
