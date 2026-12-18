import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "./lion-planner.ts";
import {
  createFactorySession,
  extractHoles,
  type JsonExpr,
  quoteFactExpr,
} from "./lion-runtime.ts";
import { digest, plainCopy, requireCondition, strict } from "./plan-world.ts";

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
export const lionImportProblem = (source: LionImports): MakeTrueProblem => {
  const input = plainCopy(source);
  strict(input, ["edges", "components", "removable", "retain", "budget"]);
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
    const nested = /^packages\/core\/src\/([a-z][a-z-]*)\/.+\.ts$/.exec(file);
    if (nested !== null) {
      return nested[1] ?? "";
    }
    const flat = /^packages\/core\/src\/([a-z][a-z-]*)\.ts$/.exec(file);
    return flat?.[1] ?? "";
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
  const facts = [...pairs.keys()].map((key) =>
    quoteFactExpr(["imports", ...key.split("/")])
  );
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
    program: [...program("plan-imports"), ...facts],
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
  readonly candidates: readonly {
    value: Scalar | Readonly<Record<string, Scalar>>;
    cost: number;
  }[];
  readonly cases: readonly { args: readonly Scalar[]; expected: Scalar }[];
  readonly expression: unknown;
}
// A finite portfolio of typed substitutions in a trusted Lion function. Evaluate each
// in a fresh session. A finite example contract proves only these input/output pairs.
export const parseTypedHoleLabel = (
  label: string
): { readonly name: string; readonly schema: string } | undefined => {
  const idx = label.indexOf(":");
  if (idx <= 0 || idx === label.length - 1) {
    return undefined;
  }
  return { name: label.slice(0, idx), schema: label.slice(idx + 1) };
};

export const planHole = (source: HoleProblem) => {
  const input = plainCopy(source);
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
  const rawHoles = extractHoles(expression as JsonExpr);
  const holes = rawHoles.map((h) => {
    const parsed = parseTypedHoleLabel(h.label);
    return { ...h, name: parsed?.name ?? "", schema: parsed?.schema ?? "" };
  });
  requireCondition(
    holes.length > 0 &&
      holes.every(
        (h) =>
          h.name.length > 0 &&
          ["boolean", "number", "string"].includes(h.schema)
      ),
    "Expected typed scalar holes"
  );
  const names = new Set(holes.map((h) => h.name));
  requireCondition(
    Array.isArray(expression) &&
      expression[0] === "fn" &&
      Array.isArray(expression[1]) &&
      cases.length > 0 &&
      candidates.length <= 256,
    "Expected a fn, nonempty contract and at most 256 candidates"
  );
  const scalar = (v: unknown) =>
    typeof v === "string" || typeof v === "boolean" || Number.isSafeInteger(v);
  requireCondition(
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
    const map = typeof value === "object" && value !== null ? value : undefined;
    requireCondition(
      map
        ? names.size === Object.keys(map).length && !Array.isArray(map)
        : names.size === 1,
      "Expected a complete substitution"
    );
    const filled = fillHoles(expression, (name, schema) => {
      if (map) {
        requireCondition(Object.hasOwn(map, name), "Missing named hole");
      }
      const literal = map ? map[name] : value;
      requireCondition(
        scalar(literal) && typeof literal === schema,
        "Wrong hole type"
      );
      return typeof literal === "string" ? ["quote", literal] : literal;
    });
    const passed = cases.every(
      (c) =>
        createFactorySession({
          limits: { maxSteps: 100_000, maxFacts: 1000, maxSlots: 100_000 },
        }).evalSync(
          [
            filled,
            ...c.args.map((a: Scalar) =>
              typeof a === "string" ? ["quote", a] : a
            ),
          ],
          {
            permissions: { readOnly: true },
          }
        ) === c.expected
    );
    return {
      filled,
      passed,
      action: { id: String(i), cost, edit: ["fact", ["choose", i]] as const },
    };
  });
  const evidence = choices.map((c, i) =>
    quoteFactExpr(["result", i, c.passed])
  );
  const problem: MakeTrueProblem = {
    revision: digest(input),
    program: [...program("plan-hole"), ...evidence],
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

export function fillHoles(
  expression: unknown,
  body: (name: string, schema: unknown) => unknown
) {
  const filled = structuredClone(expression);
  for (const hole of extractHoles(expression as JsonExpr)) {
    const parsed = parseTypedHoleLabel(hole.label);
    const name = parsed?.name ?? hole.label;
    const schema = parsed?.schema;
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
        Reflect.set(target, last, body(name, schema)),
      "Hole substitution failed"
    );
  }
  requireCondition(
    extractHoles(filled as JsonExpr).length === 0,
    "Remaining holes"
  );
  return filled;
}
