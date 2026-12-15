import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { sha, withCopy } from "../readers/variants.mjs";
import { compact, probe } from "./order.mjs";

const read = (p) => readFileSync(p, "utf8");
export function trial(edit, prior, prepare) {
  return withCopy("current", (temp, changes) => {
    equal(changes, []);
    const source = join(temp, "src/logic/explain.ts");
    const from = "stopped.push([answerKey(vars), vars]);";
    const to = `const local = [...new Set(body.flatMap(termVariables))].filter(n => n.startsWith("_"));
          const display = new Map([...vars].map(([name,value]) => [
            local.includes(name) ? "_local" + local.indexOf(name) : name, value
          ] as const));
          stopped.push([answerKey(display), vars]);`;
    const before = read(source);
    equal(before.split(from).length, 2);
    if (edit) {
      writeFileSync(source, before.replace(from, to));
    }
    for (const name of ["session.mjs", "example.json", "leaves.mjs"]) {
      const content = read(join(import.meta.dir, name))
        .replace("../../../packages/core/src/index.ts", "./src/index.ts")
        .replaceAll('from "./', `from "${import.meta.dir}/`)
        .replace(`${import.meta.dir}/src/index.ts`, "./src/index.ts")
        .replace(
          'from "../derivations/',
          `from "${import.meta.dir}/../derivations/`
        );
      if (name !== "example.json") {
        ok(content.includes('from "./src/index.ts"'));
      }
      writeFileSync(join(temp, name), content);
    }
    const file = join(temp, "session.mjs");
    const rows = probe(file);
    const replay = (cert) =>
      JSON.parse(
        execFileSync("bun", [file, "0", "anonymous", "forward"], {
          encoding: "utf8",
          env: { ...process.env, LION_TEST_PRIOR: JSON.stringify(cert) },
        })
      ).accepted;
    const old = prior ? prior.map(replay) : [];
    const leafFile = prepare ? prepare(temp) : join(temp, "leaves.mjs");
    const [stats, { totals }] = execFileSync("bun", [leafFile], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .map(JSON.parse);
    equal(stats.observations, 9120);
    return { digest: sha(read(source)), stats, totals, old, rows };
  });
}
if (import.meta.main) {
  const control = trial(false);
  const byOrder = (which) =>
    control.rows.find((r) => r.mode === "anonymous" && r.order === which).proof;
  const local = trial(true, [byOrder("ab"), byOrder("ba")]);
  const orders = (trial) =>
    new Set(
      trial.rows.filter((r) => r.mode === "anonymous").map((r) => r.order)
    ).size;
  const named = (trial) => trial.rows.filter((r) => r.mode === "named");
  const result = {
    controlOrders: orders(control),
    localOrders: orders(local),
    controlReconstructionFails: control.stats.rebuildErrors > 0,
    localRebuildErrors: local.stats.rebuildErrors,
    localIntervalErrors: local.stats.intervalErrors,
    localClassErrors: local.stats.classErrors,
    localCoreErrors: local.stats.coreErrors,
    oldOrderRejected: !local.old[1],
    usualOrderAccepted: local.old[0],
    newProofErrors: local.rows.filter((r) => !r.fresh || r.accepted === false)
      .length,
    namedChanged: !same(named(control), named(local)),
  };
  console.log(JSON.stringify(result));
  for (const t of [control, local]) {
    console.log(JSON.stringify({ ...t, rows: t.rows.map(compact) }));
  }
}
