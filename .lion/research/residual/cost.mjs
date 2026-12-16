import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { charge } from "../branch/charge.mjs";
import { typescript } from "../match/census.mjs";
import { measure } from "../parity/cost.mjs";
import { select } from "./select.mjs";
import { survey } from "./terms.mjs";

const code = (f) => readFileSync(join(import.meta.dirname, f), "utf8");
const size = (files) => {
  const row = typescript(files);
  return { nodes: row.raw.nodes, bytes: row.raw.bytes, sites: row.total };
};
export function score() {
  const { screen, files, prior } = survey();
  const migration = size(
    Object.fromEntries(
      ["terms.mjs", "select.mjs", "machine.mjs"].map((n) => [n, code(n)])
    )
  );
  const compiler = size({
    "language.mjs": code("../branch/language.mjs").replace(
      "../sharing/direct.mjs",
      "./direct.mjs"
    ),
    "direct.mjs": code("../sharing/direct.mjs"),
    "generate.mjs": code("../sharing/generate.mjs"),
  });
  const before = {
    nodes: prior.raw.nodes,
    bytes: prior.raw.bytes,
    sites: screen.total,
  };
  const proposals = [0, 1].map((extra) => {
    const data = select(files, extra);
    const { programs, library, plan } = data;
    const c = charge(programs, library);
    invariant.equal(c.hiddenSites, 0);
    invariant.equal(c.uses, plan.uses);
    invariant.equal(c.when, plan.guarded);
    invariant.equal(c.headers, plan.definitions);
    invariant.equal(before.sites - (c.after + extra * c.when), plan.gain);
    const grammar = size(
      Object.fromEntries(
        Object.entries(library).map(([name, s]) => [
          `${name}.ts`,
          name.startsWith("$when") ? `if (${s}) {}` : s,
        ])
      )
    );
    const lib = measure(
      "library.json",
      `${JSON.stringify(library, null, 2)}\n`
    );
    invariant.equal(grammar.sites, c.templates + c.branchDefinitions);
    const common = [prior.specRaw, prior.other, c.source, compiler, lib];
    const rawNodes = common.reduce((n, v) => n + v.nodes, 0);
    const rawBytes = common.reduce((n, v) => n + v.bytes, 0);
    const ordinary = c.after + compiler.sites + 13;
    const strict = ordinary + c.when;
    const after = {
      nodes: rawNodes + grammar.nodes - 2 * c.headers,
      bytes: rawBytes,
      sites: strict,
      ordinary,
      allSelectors: ordinary + c.uses,
      allArguments: ordinary + c.argumentsSupplied + plan.formal,
    };
    const includingMigration = {
      nodes: after.nodes + migration.nodes,
      sites: after.sites + migration.sites,
      bytes: after.bytes + migration.bytes,
    };
    const { calls, adaptedRaw, ...audit } = c;
    return { data, report: { plan, audit, after, includingMigration } };
  });
  const best = proposals.toSorted(
    (a, b) => a.report.after.sites - b.report.after.sites
  )[0];
  return {
    data: best.data,
    cost: {
      screen,
      before,
      compiler,
      migration,
      selected: best.report.plan.extra,
      alternatives: proposals.map((p) => p.report),
      after: best.report.after,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(score().cost));
}
