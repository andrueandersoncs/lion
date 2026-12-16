import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { samples, survey } from "../authority/routes.mjs";
import { assemble, isolated } from "../parity/build.mjs";
import { example } from "./client.mjs";
import { variants } from "./migrate.mjs";

const file = "src/logic/proof.ts";
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const once = (s, key, value) => {
  invariant.equal(s.split(key).length, 2);
  return s.replace(key, () => value);
};
function controls(native) {
  const from = native.indexOf(
    "  const verifySub = (p: unknown) => verifyProofAt(p, undefined, db);"
  );
  const to = native.indexOf("\n};\nconst verifyCurrent =", from);
  invariant.ok(from > 0 && to > from);
  const local = once(
    native,
    native.slice(from, to),
    "  return verifyProof(proof, claim);"
  );
  const root = once(
    once(native, "verifyProofAt(p, undefined, db)", "verifyProofValue(p)"),
    "verifyProofAt(proof.proof, claim, db)",
    "verifyProof(proof.proof, claim)"
  );
  return { native, local, root };
}
function run(source, rows) {
  invariant.ok(
    typeof source === "string" &&
      source.includes("export const verifyProofAt =")
  );
  const client = JSON.stringify(
    fileURLToPath(new URL("./client.mjs", import.meta.url))
  );
  const script = `import {client} from ${client};
    import * as core from "./src/index.ts";
    console.log(JSON.stringify(client(core,await Bun.stdin.json())))`;
  return isolated((cwd) => {
    assemble(cwd, { [file]: source });
    invariant.equal(readFileSync(join(cwd, file), "utf8"), source);
    return JSON.parse(
      execFileSync("bun", ["-e", script], {
        cwd,
        encoding: "utf8",
        input: JSON.stringify(rows),
      })
    );
  });
}

const yes = (record) => Object.keys(record).filter((k) => record[k]);
const totals = (routes) =>
  Object.fromEntries(
    Object.keys(routes.trivial).map((name) => [
      name,
      Object.values(routes).filter((x) => x[name]).length,
    ])
  );
function changes(a, b) {
  const changed = {};
  for (const k of Object.keys(a)) {
    for (const test of Object.keys(a[k])) {
      if (a[k][test] !== b[k][test]) {
        changed[test] = (changed[test] ?? 0) + 1;
      }
    }
  }
  return changed;
}

export function live(replacements = variants()) {
  invariant.deepEqual(Object.keys(replacements).sort(), ["candidate", "wrong"]);
  const native = readFileSync(join("packages/core", file), "utf8");
  const sources = { ...controls(native), ...replacements };
  invariant.equal(new Set(Object.values(sources)).size, 5);
  const rows = samples();
  const reference = survey(rows);
  const results = Object.fromEntries(
    Object.entries(sources).map(([k, source]) => [k, run(source, rows)])
  );
  const { native: a, local, root, candidate, wrong } = results;
  invariant.deepEqual(a.routes.current, reference);
  invariant.deepEqual(candidate, a);
  const kinds = Object.keys(rows).length,
    tests = Object.keys(reference.trivial).length;
  invariant.deepEqual([kinds, tests], [27, 15]);
  const { contexts: facts, producers, order } = a;
  invariant.equal(facts.local.nestedBound, false);
  invariant.equal(facts.before.nestedBound, true);
  for (const phase of Object.values(facts)) {
    for (const k of [
      "wrong",
      "nestedWrong",
      "lemmaWrong",
      "casesWrong",
      "arrayWrong",
    ]) {
      invariant.equal(phase[k], false);
    }
  }
  invariant.deepEqual(facts.before, facts.restored);
  invariant.deepEqual(facts.before, facts.portable);
  invariant.deepEqual(yes(facts.gone), ["other"]);
  invariant.deepEqual(yes(facts.otherGone), [
    "fact",
    "answer",
    "nested",
    "bound",
    "nestedBound",
    "array",
  ]);
  const contexts = {};
  for (const [key, output] of Object.entries({ native: a, local, root })) {
    contexts[key] = yes(output.contexts.gone);
  }
  invariant.ok(local.contexts.gone.fact && !root.contexts.gone.fact);
  for (const key of [
    "answer",
    "nested",
    "array",
    "mixed",
    "cases",
    "lemma",
    "deep",
  ]) {
    invariant.ok(
      facts.before[key] &&
        !facts.gone[key] &&
        local.contexts.gone[key] &&
        root.contexts.gone[key]
    );
  }
  invariant.deepEqual(Object.keys(producers).sort(), ["law-bundle", "lemma"]);
  for (const r of Object.values(producers)) {
    invariant.deepEqual(r, { proved: true, local: false, current: false });
  }
  invariant.deepEqual(order.local, order.current);
  for (const results of Object.values(order.local)) {
    const fault = { error: "child read", trace: ["kind"] };
    invariant.deepEqual(results, [{ value: false, trace: [] }, fault, fault]);
  }
  const shared = { native: a.shared, wrong: wrong.shared };
  invariant.deepEqual(shared, {
    native: { local: false, current: false },
    wrong: { local: true, current: true },
  });
  const routes = {};
  for (const mode of ["local", "current"]) {
    const answers = a.routes[mode];
    const damage = changes(answers, wrong.routes[mode]);
    invariant.deepEqual(damage, {
      vacuous: 21,
      innerVacuous: 21,
      outerVacuous: 26,
    });
    routes[mode] = { digest: sha(answers), totals: totals(answers), damage };
  }
  const accepted = a.malformed.filter((r) => r.local || r.current);
  invariant.equal(a.malformed.length, 21);
  invariant.equal(accepted.length, 2);
  invariant.ok(accepted.every((r) => r.local && !r.current));
  return {
    metrics: {
      kinds: kinds === 27 && tests === 15,
      withdrawal: facts.before.fact && !facts.gone.fact && facts.gone.other,
      contexts: new Set(Object.values(contexts).map(sha)).size === 3,
      producer: Object.values(producers).every(
        (r) => r.proved && !r.local && !r.current
      ),
      shared:
        !(a.shared.local || a.shared.current) &&
        wrong.shared.local &&
        wrong.shared.current,
    },
    kinds,
    tests,
    routes,
    shared,
    producers,
    order: order.current,
    malformed: { total: a.malformed.length, accepted },
    facts: Object.fromEntries(
      Object.entries(facts).map(([k, r]) => [k, yes(r)])
    ),
    contexts,
  };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv.includes("--example") ? example() : live())
  );
}
