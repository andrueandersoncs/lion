// Only disposable copies of the evaluator are edited.
import { deepStrictEqual as equal } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha, withCopy } from "../readers/variants.mjs";

const results = { trialsPerCell: 64 },
  runs = [];
let controlErrors = 0;
for (const mode of ["baseline", "relaxed", "recompute", "forced"]) {
  withCopy("current", (temp, changes) => {
    equal(changes, []);
    const edits = [];
    const patch = (file, from, to) => {
      const path = join(temp, "src/logic", `${file}.ts`);
      const s = readFileSync(path, "utf8");
      equal(s.split(from).length, 2);
      const code = s.replace(from, to);
      writeFileSync(path, code);
      edits.push({ file, sha: sha(code) });
    };
    if (mode === "relaxed") {
      patch(
        "weights",
        "} else if (!asks(literal)) {\n      plain.set(literal, literal);\n    }",
        "}"
      );
    }
    if (mode === "recompute" || mode === "forced") {
      patch(
        "maintain",
        "if (done && kept && !blind && !renewed && follows(pass, stratum))",
        'if (!stratum.members.has("chosen") && done && kept && !blind && !renewed && follows(pass, stratum))'
      );
    }
    if (mode === "forced") {
      patch(
        "maintain",
        "  isBlind(stratum) ||",
        '  stratum.members.has("chosen") || isBlind(stratum) ||'
      );
    }
    for (const file of ["repair.mjs", "forms.mjs"]) {
      writeFileSync(
        join(temp, file),
        readFileSync(join(import.meta.dir, file), "utf8").replaceAll(
          "../../../packages/core/src/",
          "./src/"
        )
      );
    }
    const [measures, detail] = execFileSync("bun", [join(temp, "repair.mjs")], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    const { counts } = detail;
    equal(measures.directBreaksWhenRuleChanges, true);
    for (const c of Object.values(counts)) {
      equal(c.n, results.trialsPerCell);
      controlErrors += c.initial + c.unrelated + c.undo;
    }
    controlErrors += counts.opaque.flip + counts.explicit.flip;
    results[`${mode}Hidden`] = counts.hidden.flip;
    results[`${mode}Sibling`] = counts.visible.flip;
    runs.push({ mode, edits, counts });
  });
}
console.log(JSON.stringify({ ...results, controlErrors }));
for (const row of runs) {
  console.log(JSON.stringify(row));
}
