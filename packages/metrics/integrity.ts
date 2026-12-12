/** Enumerate verification surfaces independently from the checks which certify them. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion } from "@lionlang/core";
import { BENCHMARKS } from "./src/benchmarks.ts";
import { LOCAL_GATES } from "./src/local-gates.ts";
import { MUTATIONS } from "./src/mutations.ts";
import { loadPolicyProgram } from "./src/policy.ts";
import { walkWholeRepoInventory } from "./src/quality-inventory.ts";
import { REPOSITORY } from "./src/sources.ts";

const dispositions = {
  mutation: [
    "strengthen",
    "Seeded fault in the mutation catalog",
    "Run the same tests on the clean baseline and a single changed implementation. Require a failed assertion.",
    "A crash, timeout or stale anchor cannot earn credit.",
  ],
  theorem: [
    "strengthen",
    "Exact stated formula over spec implementations",
    "Extraction checks stubs collectively. Mutate each referenced definition separately before inferring behavioral coverage.",
    "More formulas can repeat the same behavior.",
  ],
  exemption: [
    "replace",
    "Per-function stub baseline exception",
    "Remove the exception and kill constant, projection and negation stubs.",
    "A baseline can hide an unobserved implementation.",
  ],
  proof: [
    "strengthen",
    "Lion proof expression at a JSON path",
    "Perturb one premise and validate the resulting certificate and rejection.",
    "A proof occurrence can be quoted example data.",
  ],
  invariant: [
    "strengthen",
    "Policy rule over collected facts",
    "Inject a violation via the filesystem and require its exact code.",
    "An empty collector can make absence true.",
  ],
  metric: [
    "keep",
    "Descriptive structural observation only",
    "Compare an independent count against measured inventory and perturb one record.",
    "Optimizing structure alone can harm behavior.",
  ],
  benchmark: [
    "keep",
    "Timing of this workload only",
    "Run paired baseline and candidate samples and check equal semantic output.",
    "Microbenchmark gains do not imply application gains.",
  ],
  task: [
    "strengthen",
    "Pinned historical Factory replay",
    "Require a failing baseline and passing candidate on frozen acceptance cases.",
    "Published prompts are training data, never blind evidence.",
  ],
  gate: [
    "keep",
    "Local command exit status",
    "Inject a known failing input and require nonzero exit.",
    "Passing a wrapper can conceal ignored results.",
  ],
} as const;
type Kind = keyof typeof dispositions;
interface Entry {
  readonly claim: string;
  readonly digest: string;
  readonly kind: Kind;
  readonly path: string;
}
const fingerprint = (item: unknown) =>
  createHash("sha256").update(JSON.stringify(item)).digest("hex");
const proofHead =
  /^proof\/(prove|smt|bounds|invariant|bmc|liveness|refines|trace|laws|rules|verify|ltl)$/;
const verifyDeclarations = (entries: readonly Entry[]) => {
  const read = (p: string) =>
    JSON.parse(readFileSync(join(REPOSITORY, p), "utf8"));
  const targets = read("policy/spec-targets.json").entries as {
    spec: string;
    target: string;
  }[];
  const contracts = targets.flatMap(({ spec, target }) => {
    const compiled = readFileSync(join(REPOSITORY, target), "utf8");
    if (!compiled.startsWith(`// Generated from ${spec}`)) {
      throw new Error(`Unexpected spec target ${target}`);
    }
    const specBody = read(spec);
    return (specBody.theorems ?? []).map(
      (thm: { name: string }) => `${spec} ${thm.name}`
    );
  });
  const program = loadPolicyProgram(REPOSITORY);
  if (!Array.isArray(program)) {
    throw new Error("Expected a policy program");
  }
  const rules = program
    .filter((x) => x[0] === "rule" && x[1]?.[0] === "policy_violation")
    .map((x) => String(x[1][1]));
  const same = (a: string[], b: string[]) =>
    JSON.stringify(a.sort()) === JSON.stringify(b.sort());
  if (
    !(
      same(
        contracts,
        entries
          .filter((e) => e.kind === "theorem")
          .map((e) => `${e.path.split("#")[0]} ${e.claim}`)
      ) &&
      same(
        rules,
        entries.filter((e) => e.kind === "invariant").map((e) => e.claim)
      )
    )
  ) {
    throw new Error(
      "Disk scan diverges from extractor targets or the assembled policy program"
    );
  }
  const metrics = entries
    .filter((e) => e.kind === "metric")
    .map((e) => e.claim.split(" ")[0] ?? "");
  const source = readFileSync(
    join(REPOSITORY, "packages/metrics/src/quality.ts"),
    "utf8"
  );
  const observations = [...source.matchAll(/id: "([a-z-]+)",\s+quality:/g)].map(
    (m) => m[1] ?? ""
  );
  if (!same(metrics, observations)) {
    throw new Error("Metric definitions and instrumented observations differ");
  }
  return {
    targets: targets.length,
    rules: rules.length,
    observations: metrics.length,
  };
};
const inventory = () => {
  const entries: Entry[] = [];
  const add = (kind: Kind, path: string, claim: string, value: unknown) =>
    entries.push({ claim, digest: fingerprint(value), kind, path });
  const walk = (path: string, node: unknown) => {
    if (!node || typeof node !== "object") {
      return;
    }
    if (Array.isArray(node)) {
      if (node[0] === "rule" && node[1]?.[0] === "policy_violation") {
        add("invariant", path, String(node[1][1]), node);
      }
      if (
        node[0] === "metric_def" &&
        !String(node[1]).startsWith("?") &&
        path.startsWith("packages/metrics/src/quality-model.json")
      ) {
        add("metric", path, `${String(node[1])} ${String(node[5])}`, node);
      }
      if (typeof node[0] === "string" && proofHead.test(node[0])) {
        add("proof", path, node[0], node);
      }
    }
    for (const [key, v] of Object.entries(node)) {
      walk(`${path}/${key}`, v);
    }
  };
  for (const { path } of walkWholeRepoInventory(REPOSITORY).files) {
    if (/^factory\/benchmarks\/[^/]+\/tasks\/[^/]+\.yaml$/.test(path)) {
      const yaml = readFileSync(join(REPOSITORY, path), "utf8");
      add("task", path, yaml.split("\n")[0] ?? path, yaml);
    }
    if (!path.endsWith(".json") || path.includes("/dist/")) {
      continue;
    }
    const text = readFileSync(join(REPOSITORY, path), "utf8");
    if (
      !/proof\/|theorems|policy_violation|metric_def|per-function/.test(text)
    ) {
      continue;
    }
    const value = JSON.parse(text);
    if (path.startsWith("specs/")) {
      for (const [index, t] of (value.theorems ?? []).entries()) {
        add("theorem", `${path}#/theorems/${index}`, t.name, t.goal ?? t);
      }
    }
    if (path === "policy/per-function-stub-baseline.json") {
      for (const [spec, names] of Object.entries(
        value.functions as Record<string, string[]>
      )) {
        for (const fn of names) {
          add("exemption", spec, fn, [spec, fn]);
        }
      }
    }
    walk(`${path}#`, value);
  }
  for (const m of MUTATIONS) {
    add("mutation", m.file, m.name, [m.file, m.find, m.replace, m.tests]);
  }
  for (const b of BENCHMARKS) {
    add("benchmark", "packages/metrics/src/benchmarks.ts", b.name, b.program);
  }
  for (const args of LOCAL_GATES) {
    add(
      "gate",
      "packages/metrics/src/local-gates.ts",
      `bun ${args.join(" ")}`,
      args
    );
  }
  return entries.sort(
    (a, b) => a.path.localeCompare(b.path) || a.claim.localeCompare(b.claim)
  );
};

/** A certificate of accounting only. Every classification must have one source and vice versa. */
export const verifyPartition = async (
  universe: readonly number[],
  rows: readonly (readonly [number, string])[]
) => {
  const known = Object.keys(dispositions);
  if (
    universe.length === 0 ||
    rows.length !== universe.length ||
    new Set(universe).size !== universe.length
  ) {
    return false;
  }
  const program = [
    "begin",
    ["relation", "candidate", ["id"]],
    ["relation", "classification", ["id", "kind"]],
    ["relation", "known", ["kind"]],
    ["relation", "gap", ["id"]],
    [
      "fact",
      ...universe.map((i) => ["candidate", i]),
      ...rows.map(([id, k]) => ["classification", id, ["quote", k]]),
      ...known.map((k) => ["known", ["quote", k]]),
    ],
    [
      "rule",
      ["gap", "?i"],
      ["candidate", "?i"],
      ["not", ["classification", "?i", "?_"]],
    ],
    [
      "rule",
      ["gap", "?i"],
      ["classification", "?i", "?k"],
      ["not", ["known", "?k"]],
    ],
    [
      "rule",
      ["gap", "?i"],
      ["classification", "?i", "?k"],
      ["not", ["candidate", "?i"]],
    ],
    [
      "rule",
      ["gap", "?i"],
      ["classification", "?i", "?a"],
      ["classification", "?i", "?b"],
      ["not", ["=", "?a", "?b"]],
    ],
    ["define", "p", ["proof/prove", ["not", ["gap", "?i"]]]],
    {
      proved: ["object/get", "p", "proved"],
      valid: [
        "and",
        ["object/has?", "p", "proof"],
        ["proof/valid?", ["object/get", "p", "proof"]],
      ],
      missing: [
        "assuming",
        ["retract", ["classification", rows[0]?.[0], ["quote", rows[0]?.[1]]]],
        ["find", "?i", ["gap", "?i"]],
      ],
    },
  ];
  const result = (await evalLion(program)) as {
    proved: boolean;
    valid: boolean;
    missing: number[];
  };
  return (
    result.proved &&
    result.valid &&
    result.missing.length === 1 &&
    result.missing[0] === rows[0]?.[0]
  );
};

if (import.meta.main) {
  const entries = inventory();
  const declarations = verifyDeclarations(entries);
  const counts = Object.fromEntries(
    Object.keys(dispositions).map((k) => [
      k,
      entries.filter((e) => e.kind === k).length,
    ])
  );
  const covered = await verifyPartition(
    entries.map((_, i) => i),
    entries.map(({ kind }, i) => [i, kind])
  );
  if (
    !covered ||
    Object.entries(counts).some(([k, n]) => k !== "exemption" && n === 0)
  ) {
    throw new Error(`Incomplete integrity inventory ${JSON.stringify(counts)}`);
  }
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const paths = groups.get(entry.digest) ?? [];
    paths.push(entry.path);
    groups.set(entry.digest, paths);
  }
  const overlap = [...groups.values()].filter((g) => g.length > 1);
  const summary = {
    counts,
    declarations,
    covered,
    identicalInputs: overlap.length,
    scope:
      "Spec theorems, JSON proof expressions (including examples), mutation catalog, policy rules, structural observations, timed workloads, Factory YAML tasks and local commands. Coverage does not imply correctness.",
  };
  console.log(
    JSON.stringify(
      process.argv.includes("--json")
        ? { ...summary, dispositions, entries, overlap }
        : summary,
      null,
      2
    )
  );
}
