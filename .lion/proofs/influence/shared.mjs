import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { trial } from "./local.mjs";

// Preserve the original sharing between capture, planning and the native oracle.
function prepare(temp) {
  const paths = [
    "derivations/capture.mjs",
    "derivations/derive.mjs",
    "derivations/select.lion.json",
    "interpretations/cases.mjs",
    "interpretations/fold.lion.json",
    "interpretations/sealed.json",
    "symbolic/worlds.mjs",
    "witnesses/model.mjs",
    ...["leaves", "engine", "programs", "mixed", "prefix"].map(
      (x) => `influence/${x}.mjs`
    ),
  ];
  for (const file of paths) {
    const dest = join(temp, "proofs", file);
    const body = readFileSync(join(import.meta.dir, "..", file), "utf8")
      .replaceAll("../../../packages/core/src/", "../../src/")
      .replaceAll('"@lionlang/core"', '"../../src/index.ts"');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
  }
  return join(temp, "proofs/influence/leaves.mjs");
}
const control = trial(false, null, prepare),
  treated = trial(true, null, prepare);
const counts = (prefix, t) => ({
  [`${prefix}Rebuild`]: t.stats.rebuildErrors,
  [`${prefix}Intervals`]: t.stats.intervalErrors,
  [`${prefix}Classes`]: t.stats.classErrors,
  [`${prefix}Cores`]: t.stats.coreErrors,
});
console.log(
  JSON.stringify({
    ...counts("control", control),
    ...counts("treated", treated),
    inputErrors: control.stats.prefixErrors + treated.stats.prefixErrors,
  })
);
for (const { digest, stats, totals } of [control, treated]) {
  console.log(JSON.stringify({ digest, stats, totals }));
}
