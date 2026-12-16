import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compiler } from "../branch/language.mjs";
import { compiler as specialize } from "../direction/lower.mjs";
import { typescript } from "../match/census.mjs";
import { lower, parts } from "./print.mjs";
import { questions } from "./questions.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const place = {
  model: ["simple", "conditional", "all"],
  explain: ["held", "missing"],
  compile: ["counter", "domain", "cancel", "prepare"],
  proof: ["prove", "witness"],
  symbolic: ["boolean"],
};
const path = (key) => `packages/core/src/logic/${key}.ts`;
export const files = Object.keys(place).map(path);

function charge(input, sites = 0) {
  const normalized = Object.fromEntries(
    Object.entries(input).map(([file, source]) => [
      file,
      source
        .replace(/\$handler\((\d)\)/g, "$handler$1,")
        .replace(/\| \$role\((\w+)\)/g, "| $role$1"),
    ])
  );
  const c = typescript(normalized);
  return {
    nodes: c.raw.nodes,
    bytes: Object.values(input).reduce((n, v) => n + Buffer.byteLength(v), 0),
    sites: c.total + sites,
  };
}
function remove(source, needle, token) {
  invariant.equal(source.split(needle).length, 2, token);
  return source.replace(needle, () => token);
}
const bare = (key, where) => {
  const token = `$bounds("${key}")`;
  if (where === "model") {
    return `...${token},`;
  }
  if (where === "symbolic") {
    return token;
  }
  return `${token};`;
};

// These anchors are for migration and independent charging only. No
// reference source, or source spans from it, are given to the new compiler.
export function erase(source, where, forms = parts()) {
  let s = source;
  for (const key of place[where]) {
    const fragment =
      key === "prove" && source.includes("$askChooseSame6(goal.form")
        ? `    const desugared = new LogicForm("not", [
      $askChooseSame6(goal.form, "forall", universalCounterexampleGoal(goal), counterexampleBodyOf(goal)),
    ]);`
        : forms[key];
    s = remove(s, fragment, bare(key, where));
  }
  return s;
}
export function implementation(data) {
  const compilation = compiler(JSON.parse(data.files["library.json"])),
    project = specialize();
  const before = {},
    after = {},
    base = {},
    left = {};
  const build = (coded, forms) => lower(compilation(project(coded)), forms);
  const forms = parts();
  const laws = { ...questions, implies: ["not", ["and", 1, ["not", 0]]] };
  const reverse = parts(laws);
  const alternate = parts({
    not: questions.not,
    forall: questions.forall,
    implies: questions.implies,
  });
  invariant.deepEqual(forms, alternate);
  const mutations = [],
    reversed = [];
  for (const [where, keys] of Object.entries(place)) {
    const f = path(where),
      standard = readFileSync(f, "utf8");
    before[f] = data.programs[f];
    after[f] = erase(before[f], where);
    base[f] = standard;
    left[f] = erase(standard, where);
    invariant.ok(build(after[f], forms) === standard, where);
    if (build(after[f], reverse) !== standard) {
      reversed.push(where);
    }
    for (const k of keys) {
      const substituted = { ...forms, [k]: forms[k].replace(/[A-Za-z]/, "X") };
      invariant.ok(build(after[f], substituted) !== standard, k);
      mutations.push(k);
    }
  }
  invariant.deepEqual(reversed, ["model", "compile", "proof", "symbolic"]);
  const old = data.files["generate.mjs"];
  const added = {
    "generate.mjs": `import {lower,parts} from "./print.mjs";
const answers = parts();
${remove(old, "compile(project(text))", "lower(compile(project(text)), answers)")}`,
    "print.mjs": read("print.mjs"),
    "questions.mjs": read("questions.mjs"),
  };
  const uses = Object.keys(forms).length;
  const emitted = charge(base).sites - charge(left).sites;
  const cost = charge(added, uses + emitted),
    former = charge({ "generate.mjs": old });
  const applications = files.reduce(
    (acc, f) =>
      acc +
      (before[f].match(/\$ask\w+\(/g) ?? []).length -
      (after[f].match(/\$ask\w+\(/g) ?? []).length,
    0
  );
  invariant.equal(applications, 1);
  const retained = charge(after),
    prior = charge(before, applications);
  const baseline = { nodes: 559_163, bytes: 4_655_785, sites: 24_782 };
  const delta = Object.fromEntries(
    Object.keys(baseline).map((k) => [
      k,
      retained[k] - prior[k] + cost[k] - former[k],
    ])
  );
  const result = Object.fromEntries(
    Object.keys(baseline).map((k) => [k, baseline[k] + delta[k]])
  );
  Object.assign(data.programs, after);
  Object.assign(data.files, added);
  return {
    cost: {
      baseline,
      delta,
      after: result,
      strict: result.sites + 32,
      uses,
      emitted,
      cost,
      former,
      retained,
      prior,
      migration: charge({ "migrate.mjs": read("migrate.mjs") }),
    },
    changes: { mutations, reversed },
  };
}
