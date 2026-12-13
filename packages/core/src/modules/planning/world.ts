import { certifySet } from "./coverage.ts";
import {
  equal,
  type Runtime,
  requireCondition,
  type Session,
  strict,
} from "./runtime.ts";
export type Atom = readonly [string, ...(boolean | string | number)[]];
export interface AllowedChange {
  readonly cost: number;
  readonly edit: readonly ["fact" | "retract", Atom];
  readonly id: string;
}
export type Goal =
  | Atom
  | readonly ["not", Goal]
  | readonly ["and" | "or", Goal, ...Goal[]]
  | readonly ["exists", readonly string[], Goal]
  | readonly ["forall", readonly string[], readonly ["implies", Goal, Goal]];
export interface MakeTrueProblem {
  readonly actions: readonly AllowedChange[];
  readonly budget: number;
  readonly goal: Goal;
  readonly observe?: readonly Atom[];
  readonly preserve: readonly {
    readonly atom: Goal;
    readonly holds: boolean;
  }[];
  readonly program: readonly unknown[];
  readonly protect?: readonly {
    readonly relation: string;
    readonly except: readonly Atom[];
  }[];
  readonly revision: string;
}
const reserved = "make_true_observation";
const literal = ([name, ...args]: Atom) => [
  name,
  ...args.map((x) => ["quote", x]),
];

export const validateProblem = (p: MakeTrueProblem) => {
  strict(p, [
    "revision",
    "program",
    "actions",
    "goal",
    "budget",
    "preserve",
    "observe",
    "protect",
  ]);
  requireCondition(
    typeof p.revision === "string" && p.revision.trim().length > 0,
    "Missing world revision"
  );
  requireCondition(
    Number.isSafeInteger(p.budget) && p.budget >= 0 && p.budget <= 2048,
    "Budget must be between 0 and 2048 prefixes"
  );
  requireCondition(
    Array.isArray(p.program) && p.program[0] === "begin",
    "Expected a Lion database program"
  );
  const declared = declarations(p);
  const atom = ground(declared);
  checkProtected(p, declared, atom);
  checkActions(p, atom);
  const goal = (g: Goal) => compileGoal(g, declared);
  goal(p.goal);
  requireCondition(
    Array.isArray(p.preserve) &&
      Array.isArray(p.actions) &&
      (p.observe === undefined || Array.isArray(p.observe)),
    "Expected arrays of conditions and actions"
  );
  for (const invariant of p.preserve) {
    strict(invariant, ["atom", "holds"]);
    requireCondition(
      typeof invariant.holds === "boolean",
      "Expected invariant polarity"
    );
    goal(invariant.atom);
  }
  for (const a of p.observe ?? []) {
    atom(a);
  }
};
const snapshotForms = new Set([
  "relation",
  "rule",
  "fact",
  "retract",
  "invariant",
  "schema",
  "define",
]);
const declarations = (p: MakeTrueProblem) => {
  const declared = new Map<string, number>();
  for (const form of p.program.slice(1)) {
    requireCondition(
      Array.isArray(form) && snapshotForms.has(form[0]),
      "Expected a database snapshot."
    );
    if (form[0] === "relation") {
      requireCondition(
        typeof form[1] === "string" &&
          form[1] !== reserved &&
          Array.isArray(form[2]),
        "Invalid relation declaration"
      );
      requireCondition(!declared.has(form[1]), "Duplicate relation");
      declared.set(form[1], form[2].length);
    } else if (
      form[0] === "rule" ||
      form[0] === "fact" ||
      form[0] === "retract"
    ) {
      const atoms = form[0] === "rule" ? [form[1]] : form.slice(1);
      requireCondition(
        atoms.length > 0 &&
          atoms.every(
            (a) =>
              Array.isArray(a) && typeof a[0] === "string" && a[0] !== reserved
          ),
        "Invalid or reserved relation head"
      );
    }
  }
  return declared;
};
const ground = (declared: Map<string, number>) => {
  return (a: Atom) =>
    requireCondition(
      Array.isArray(a) &&
        declared.get(a[0]) === a.length - 1 &&
        a
          .slice(1)
          .every(
            (x) =>
              typeof x === "boolean" ||
              Number.isSafeInteger(x) ||
              (typeof x === "string" && !x.startsWith("?"))
          ),
      "Expected a declared, ground atom with scalar arguments"
    );
};
const checkProtected = (
  p: MakeTrueProblem,
  declared: Map<string, number>,
  atom: (a: Atom) => void
) => {
  const locked = new Set<string>();
  requireCondition(
    p.protect === undefined || Array.isArray(p.protect),
    "Expected relation protections"
  );
  for (const guard of p.protect ?? []) {
    strict(guard, ["relation", "except"]);
    requireCondition(
      declared.has(guard.relation) &&
        !locked.has(guard.relation) &&
        Array.isArray(guard.except),
      "Invalid protected relation"
    );
    locked.add(guard.relation);
    for (const a of guard.except) {
      atom(a);
      requireCondition(
        a[0] === guard.relation,
        "Exception outside protected relation"
      );
    }
  }
};
const checkActions = (p: MakeTrueProblem, atom: (a: Atom) => void) => {
  requireCondition(
    Array.isArray(p.actions),
    "Expected arrays of conditions and actions"
  );
  requireCondition(p.actions.length <= 256, "At most 256 permitted actions");
  const ids = new Set<string>();
  let total = 0;
  for (const a of p.actions) {
    strict(a, ["id", "cost", "edit"]);
    requireCondition(
      typeof a.id === "string" && a.id.trim().length > 0 && !ids.has(a.id),
      "Expected unique action IDs"
    );
    ids.add(a.id);
    requireCondition(
      Number.isSafeInteger(a.cost) && a.cost > 0,
      "Costs must be positive safe integers"
    );
    total += a.cost;
    requireCondition(Number.isSafeInteger(total), "Cost overflow");
    requireCondition(
      Array.isArray(a.edit) &&
        a.edit.length === 2 &&
        (a.edit[0] === "fact" || a.edit[0] === "retract"),
      "Expected one permitted fact assertion or retraction"
    );
    atom(a.edit[1]);
  }
};
export const at = (p: MakeTrueProblem, i: number) => {
  requireCondition(p.actions[i], "Unknown action");
  return p.actions[i];
};

import { invariantRejected } from "@/logic/invariant-rejection";
import {
  breach,
  changes,
  equalInventory,
  inventory,
  type World,
} from "./consequences.ts";

export interface Outcome {
  readonly conflict?: Atom;
  readonly failed: number;
  readonly rejection?: string;
  readonly state: "goal" | "open" | "blocked";
}
// Compile the finite relational fragment only. A universal claim must have a
// witness for its domain. Free variables, ignored operands and empty domains
// cannot silently stand in for successful ground claims.
const compileGoal = (
  raw: unknown,
  declared: Map<string, number>,
  variables: readonly string[] = []
): unknown[] => {
  requireCondition(
    Array.isArray(raw) && typeof raw[0] === "string",
    "Expected a goal"
  );
  const [op, ...args] = raw;
  const child = (g: unknown) => compileGoal(g, declared, variables);
  if (op === "not" || op === "and" || op === "or") {
    requireCondition(
      op === "not" ? args.length === 1 : args.length > 0,
      "Invalid logical goal arity"
    );
    return [op, ...args.map(child)];
  }
  if (op === "exists" || op === "forall") {
    return quantify(op, args, declared, variables);
  }
  requireCondition(
    declared.get(op) === args.length,
    "Goal requires a declared relation and matching arity"
  );
  return [
    op,
    ...args.map((x) => {
      if (typeof x === "string" && x.startsWith("?")) {
        requireCondition(variables.includes(x), "Unbound goal variable");
        return x;
      }
      requireCondition(
        typeof x === "boolean" ||
          typeof x === "string" ||
          Number.isSafeInteger(x),
        "Ground scalar required"
      );
      return ["quote", x];
    }),
  ];
};

const change = (a: AllowedChange) => [a.edit[0], literal(a.edit[1])];
const readOnly = { readOnly: true };
const ask = (s: Session, goal: unknown[]): boolean => {
  if (goal[0] === "and") {
    return goal.slice(1).every((g) => ask(s, g as unknown[]));
  }
  if (goal[0] === "or") {
    return goal.slice(1).some((g) => ask(s, g as unknown[]));
  }
  if (goal[0] === "not") {
    return !ask(s, goal[1] as unknown[]);
  }
  return (s.evalSync(["query", goal], readOnly) as unknown[]).length > 0;
};
// Factor ground alternatives into private rules before Lion distributes AND
// over OR. Never lift a term across a binder or leak helpers into snapshots.
function observations(claims: unknown[][], program: readonly unknown[]) {
  const helpers: unknown[][] = [];
  const occupied = new Set<string>();
  JSON.stringify(program, (_, value: unknown) => {
    if (typeof value === "string") {
      occupied.add(value);
    }
    return value;
  });
  let counter = 0;
  const freshName = () => {
    let name: string;
    do {
      name = `${reserved}_${counter++}`;
    } while (occupied.has(name));
    return name;
  };
  const probeName = occupied.has(reserved) ? freshName() : reserved;
  const factor = (g: unknown[]): unknown[] => {
    const op = g[0];
    if (op === "and" || op === "not") {
      return [op, ...g.slice(1).map((x) => factor(x as unknown[]))];
    }
    if (op !== "or") {
      return g;
    }
    const name = freshName();
    helpers.push(["relation", name, ["id"]]);
    for (const sub of g.slice(1)) {
      helpers.push(["rule", [name, 1], factor(sub as unknown[])]);
    }
    return [name, 1];
  };
  const probes = claims.map((g, i) => ["rule", [probeName, i], factor(g)]);
  return {
    probeName,
    definitions: [...helpers, ["relation", probeName, ["id"]], ...probes],
    factored: helpers.length > 0,
  };
}

export const prepareWorld = (runtime: Runtime, p: MakeTrueProblem) => {
  const initial = runtime.session();
  initial.evalSync(p.program);
  const declared = new Map(
    [...initial.database.relations].map(([key, info]) => [
      key,
      info.columns.length,
    ])
  );
  const names = [...declared.keys()].sort();
  const protectedNames = (p.protect ?? []).map((v) => v.relation);
  const goal = compileGoal(p.goal, declared);
  const conditions = p.preserve.map((c) => ({
    goal: compileGoal(c.atom, declared),
    holds: c.holds,
  }));
  const claims = [
    goal,
    ...conditions.map((c) => (c.holds ? c.goal : ["not", c.goal])),
    ...(p.observe ?? []).map(literal),
  ];
  const { definitions, factored, probeName } = observations(claims, p.program);
  const root = inventory(initial, protectedNames);
  const reference = inventory(initial, protectedNames, true);
  requireCondition(equalInventory(root, reference), "Inconsistent baseline");
  const direct = (s: Session): Outcome => {
    const failed = conditions.findIndex((c) => ask(s, c.goal) !== c.holds);
    if (failed >= 0) {
      return { state: "blocked", failed };
    }
    const unsafe = breach(p, reference, inventory(s, protectedNames, true));
    if (unsafe) {
      return { state: "blocked", ...unsafe };
    }
    return { state: ask(s, goal) ? "goal" : "open", failed: -1 };
  };
  requireCondition(
    direct(initial).state !== "blocked",
    "Initial conditions failed"
  );
  const measure = (s: Session): Outcome => {
    const truth = new Set(
      s.evalSync(["find", "?id", [probeName, "?id"]], readOnly) as number[]
    );
    const failed = conditions.findIndex((_, i) => !truth.has(i + 1));
    if (failed >= 0) {
      return { state: "blocked", failed };
    }
    const unsafe = breach(p, root, inventory(s, protectedNames));
    if (unsafe) {
      return { state: "blocked", ...unsafe };
    }
    return { state: truth.has(0) ? "goal" : "open", failed: -1 };
  };
  const fresh = (instrument: boolean) => {
    const db = runtime.session();
    db.evalSync(instrument ? [...p.program, ...definitions] : p.program);
    return db;
  };
  const write = (s: Session, a: AllowedChange) =>
    s.evalSync(change(a), { writableRelations: [a.edit[1][0]] });
  const evaluate = (path: readonly number[], instrument: boolean): Outcome => {
    const s = fresh(instrument);
    try {
      for (const i of path) {
        write(s, at(p, i));
      }
    } catch (e) {
      if (!invariantRejected(e)) {
        throw e;
      }
      return {
        failed: p.preserve.length + protectedNames.length,
        state: "blocked",
        rejection: String(e),
      };
    }
    return instrument ? measure(s) : direct(s);
  };
  const replay = (path: readonly number[]) => {
    const s = fresh(true);
    const plain = fresh(false);
    const verify = () => {
      const state = measure(s);
      requireCondition(
        state.state !== "blocked" && equal(state, direct(plain)),
        "Unsafe or inconsistent replay"
      );
      const view = inventory(plain, names, true);
      const independent = inventory(s, names);
      requireCondition(
        equalInventory(view, independent),
        "Consequence enumeration mismatch"
      );
      return { view, independent };
    };
    // Every observed atom is ground and scalar. Query and find have
    // independently enumerated every row of this same revision above.
    const keys = (p.observe ?? []).map((a) => JSON.stringify(a));
    const observed = (view: World) => keys.map((k) => view.has(k));
    const witness = (id: number) => {
      const result = s.evalSync(
        [
          "begin",
          ["define", "p", ["proof/prove", [probeName, id]]],
          {
            valid: [
              "and",
              ["object/get", "p", "proved", false],
              ["not", ["object/get", "p", "vacuous", false]],
              ["object/has?", "p", "proof"],
              ["proof/valid?", ["object/get", "p", "proof"]],
            ],
            proof: ["object/get", "p", "proof", null],
          },
        ],
        readOnly
      ) as { valid: boolean; proof: unknown };
      requireCondition(result.valid === true, "Unverified replay claim");
      return result.proof;
    };
    const guards = () => p.preserve.map((_, i) => witness(i + 1));
    const { view: start, independent: independentStart } = verify();
    // Compare signed deltas from the published steps to an independently read
    // before/after universe, including relations with no tuples and no changes.
    const scope = [
      "root",
      ...names.map((n) => JSON.stringify(["relation", n])),
    ];
    const reported = [
      "root",
      ...[...plain.database.relations.keys()].map((n) =>
        JSON.stringify(["relation", n])
      ),
    ];
    let last = independentStart;
    const account = (
      i: number,
      delta: ReturnType<typeof changes>,
      current: World
    ) => {
      for (const [k] of current) {
        if (!last.has(k)) {
          scope.push(`${i}+${k}`);
        }
      }
      for (const [k] of last) {
        if (!current.has(k)) {
          scope.push(`${i}-${k}`);
        }
      }
      for (const row of delta.added) {
        reported.push(`${i}+${JSON.stringify(row)}`);
      }
      for (const row of delta.removed) {
        reported.push(`${i}-${JSON.stringify(row)}`);
      }
      last = current;
    };
    const before =
      factored && !declared.has(p.goal[0])
        ? s.evalSync(["proof/prove", [probeName, 0]], readOnly)
        : plain.evalSync(
            declared.has(p.goal[0]) ? ["why", goal] : ["proof/prove", goal],
            readOnly
          );
    const initialProofs = guards();
    const initialObservations = observed(start);
    let prior = start;
    const steps = path.map((i, index) => {
      const action = at(p, i);
      write(s, action);
      write(plain, action);
      const { view: next, independent } = verify();
      const delta = changes(prior, next);
      account(index, delta, independent);
      prior = next;
      return { action, delta, observed: observed(next), invariants: guards() };
    });
    requireCondition(direct(plain).state === "goal", "Replay missed goal");
    const snapshot = plain.snapshot();
    const checked = runtime.session();
    checked.evalSync(snapshot);
    requireCondition(
      equalInventory(prior, inventory(checked, names, true)) &&
        direct(checked).state === "goal",
      "Snapshot changed result"
    );
    const final = last;
    last = independentStart;
    const delta = changes(start, prior);
    account(steps.length, delta, final);
    return {
      consequences: certifySet(runtime, scope, reported),
      initial: initialObservations,
      initialProofs,
      before,
      steps,
      goal: witness(0),
      snapshot,
      relations: names,
      delta,
    };
  };
  return {
    symbolic: () => ({ database: fresh(true).database, probeName }),
    measurePath: (path: readonly number[]) => evaluate(path, true),
    checkPrefix: (path: readonly number[]) => evaluate(path, false),
    replay,
  };
};

function quantify(
  op: string,
  args: unknown[],
  declared: Map<string, number>,
  variables: readonly string[]
): unknown[] {
  const [names, body] = args;
  requireCondition(
    args.length === 2 &&
      Array.isArray(names) &&
      names.length > 0 &&
      names.every(
        (x) =>
          typeof x === "string" &&
          /^\?[a-zA-Z][\w-]*$/.test(x) &&
          !variables.includes(x)
      ) &&
      new Set(names).size === names.length,
    "Invalid quantifier variables"
  );
  const bound = [...variables, ...names];
  const domainBody =
    op === "exists" ? body : Array.isArray(body) ? body[1] : undefined;
  requireCondition(
    names.every((name) => binds(domainBody, name)),
    "Quantified variables need positive domain bindings"
  );
  if (op === "exists") {
    return [op, names, compileGoal(body, declared, bound)];
  }
  requireCondition(
    Array.isArray(body) && body.length === 3 && body[0] === "implies",
    "A universal goal needs a finite domain"
  );
  const domain = compileGoal(body[1], declared, bound);
  const holds = compileGoal(body[2], declared, bound);
  return [
    "and",
    ["exists", names, domain],
    ["not", ["exists", names, ["and", domain, ["not", holds]]]],
  ];
}

// Negation cannot introduce a binding. Every disjunction branch must supply it.
function binds(g: unknown, name: string): boolean {
  if (!Array.isArray(g)) {
    return false;
  }
  const [op, ...args] = g;
  if (op === "and") {
    return args.some((x) => binds(x, name));
  }
  if (op === "or") {
    return args.every((x) => binds(x, name));
  }
  return !["not", "exists", "forall"].includes(op) && args.includes(name);
}
