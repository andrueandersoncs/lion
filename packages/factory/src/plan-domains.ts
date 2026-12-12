import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createSession, extractHoles } from "@lionlang/core";
import { makeTrue, verifyChange } from "./make-true.ts";
import {
  digest,
  type MakeTrueProblem,
  requireCondition,
  strict,
} from "./plan-world.ts";

const program = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "lion", `${name}.json`), "utf8")
  ) as unknown[];

type Pair = readonly [string, string];
export interface LionImports {
  readonly budget: number;
  readonly components: readonly string[];
  readonly edges: readonly Pair[];
  readonly removable: readonly Pair[];
  readonly retain: readonly Pair[];
}
// The universe is the induced graph of declared Lion core components. Cost counts the
// distinct file dependencies which would need rerouting. Edits never add a public API.
export const lionImportProblem = (input: LionImports): MakeTrueProblem => {
  strict(input, ["edges", "components", "removable", "retain", "budget"]);
  requireCondition(
    isDeepStrictEqual(input, JSON.parse(JSON.stringify(input))),
    "Expected JSON data"
  );
  const { edges, components, removable, retain, budget } = input;
  for (const list of [edges, removable, retain]) {
    requireCondition(Array.isArray(list), "Expected dependency pairs");
    for (const pair of list) {
      requireCondition(
        Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((part) => typeof part === "string" && part.length > 0),
        "Expected two endpoints"
      );
    }
  }
  requireCondition(Array.isArray(components), "Expected component names");
  const names = new Set(components);
  requireCondition(
    names.size >= 2 &&
      names.size === components.length &&
      components.every((x) => /^[a-z][a-z-]*$/.test(x)),
    "Expected distinct Lion core component names"
  );
  const pairs = new Map<string, Set<string>>();
  const found = new Set<string>();
  const component = (file: string) => {
    requireCondition(
      file.startsWith("packages/core/src/") &&
        file.endsWith(".ts") &&
        !file.includes("\\") &&
        !file.split("/").some((x) => x === "" || x === ".." || x === "."),
      "Expected a normalized Lion core source path"
    );
    const match = /^packages\/core\/src\/([a-z][a-z-]*)\/.+\.ts$/.exec(file);
    return match?.[1] ?? "";
  };
  for (const [a, b] of edges) {
    const from = component(a);
    const to = component(b);
    if (names.has(from)) {
      found.add(from);
    }
    if (names.has(to)) {
      found.add(to);
    }
    if (!(names.has(from) && names.has(to)) || from === to) {
      continue;
    }
    const key = `${from}/${to}`;
    const files = pairs.get(key) ?? new Set<string>();
    files.add(JSON.stringify([a, b]));
    pairs.set(key, files);
  }
  requireCondition(found.size === names.size, "Missing Lion core dependencies");
  const facts = [...pairs.keys()].map((key) => ["imports", ...key.split("/")]);
  const actions = removable.map(([from, to]) => {
    const cost = pairs.get(`${from}/${to}`)?.size;
    requireCondition(cost, "Unknown dependency");
    return {
      id: `${from} → ${to}`,
      cost,
      edit: ["retract", ["imports", from, to]] as const,
    };
  });
  return {
    revision: digest({ edges, components }),
    program: [
      ...program("plan-imports"),
      ...(facts.length ? [["fact", ...facts]] : []),
    ],
    actions,
    budget,
    goal: ["acyclic", 1],
    preserve: retain.map(([a, b]) => ({
      atom: ["reaches", a, b],
      holds: true,
    })),
    observe: [["cycle", 1], ...actions.map((a) => a.edit[1])],
  };
};

type Scalar = boolean | string | number;
export interface HoleProblem {
  readonly budget: number;
  readonly candidates: readonly { value: Scalar; cost: number }[];
  readonly cases: readonly { args: readonly Scalar[]; expected: Scalar }[];
  readonly expression: unknown;
}
// One explicit typed hole in a trusted Lion function. Evaluate each literal substitution
// in a fresh session. A finite example contract proves only these input/output pairs.
export const planHole = (input: HoleProblem) => {
  strict(input, ["expression", "candidates", "cases", "budget"]);
  const { expression, candidates, cases, budget } = input;
  requireCondition(
    Array.isArray(candidates) && Array.isArray(cases),
    "Expected candidates and cases"
  );
  for (const c of cases) {
    strict(c, ["args", "expected"]);
  }
  for (const c of candidates) {
    strict(c, ["value", "cost"]);
  }
  const holes = extractHoles(expression);
  const hole = holes[0];
  requireCondition(
    holes.length === 1 &&
      hole &&
      hole.kind === "hole" &&
      typeof hole.schema === "string" &&
      ["boolean", "number", "string"].includes(hole.schema),
    "Expected one scalar func/hole"
  );
  requireCondition(
    Array.isArray(expression) &&
      expression[0] === "lambda" &&
      Array.isArray(expression[1]) &&
      cases.length > 0 &&
      candidates.length <= 48,
    "Expected a lambda, nonempty contract and at most 48 candidates"
  );
  const scalar = (v: unknown) =>
    typeof v === "string" || typeof v === "boolean" || Number.isSafeInteger(v);
  requireCondition(
    isDeepStrictEqual(input, JSON.parse(JSON.stringify(input))) &&
      cases.every(
        (c) =>
          Array.isArray(c.args) &&
          c.args.length === expression[1].length &&
          c.args.every(scalar) &&
          scalar(c.expected)
      ),
    "Invalid example contract"
  );
  const choices = candidates.map(({ value, cost }, i) => {
    requireCondition(
      scalar(value) && typeof value === hole.schema,
      "Wrong hole type"
    );
    // Use the parser's pointer. A quoted lookalike with the same name is data.
    const filled = structuredClone(expression);
    const path = hole.pointer
      .split("/")
      .slice(1)
      .map((k) => k.replaceAll("~1", "/").replaceAll("~0", "~"));
    const last = path.pop();
    let target: unknown = filled;
    for (const key of path) {
      requireCondition(
        target !== null &&
          typeof target === "object" &&
          Object.hasOwn(target, key),
        "Invalid hole pointer"
      );
      target = Reflect.get(target, key);
    }
    requireCondition(
      last !== undefined &&
        target !== null &&
        typeof target === "object" &&
        Object.hasOwn(target, last) &&
        Reflect.set(target, last, ["quote", value]) &&
        extractHoles(filled).length === 0,
      "Hole substitution failed"
    );
    const passed = cases.every(
      (c) =>
        createSession({
          limits: { maxSteps: 100_000, maxFacts: 1000, maxSlots: 100_000 },
        }).evalSync([filled, ...c.args.map((a: Scalar) => ["quote", a])], {
          permissions: { readOnly: true },
        }) === c.expected
    );
    return {
      filled,
      passed,
      action: { id: String(i), cost, edit: ["fact", ["choose", i]] as const },
    };
  });
  const evidence = choices.map((c, i) => ["result", i, c.passed]);
  const problem: MakeTrueProblem = {
    revision: digest(input),
    program: [
      ...program("plan-hole"),
      ...(evidence.length ? [["fact", ...evidence]] : []),
    ],
    goal: ["matches", 1],
    preserve: [{ atom: ["violates", 1], holds: false }],
    actions: choices.map((c) => c.action),
    budget,
  };
  const proposal = makeTrue(problem);
  requireCondition(verifyChange(problem, proposal), "Invalid hole selection");
  const id = proposal.witness?.steps[0]?.action.id;
  return {
    problem,
    proposal,
    filled:
      proposal.status === "optimal" && id !== undefined
        ? choices[Number(id)]?.filled
        : null,
  };
};
