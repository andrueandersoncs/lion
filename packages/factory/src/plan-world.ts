/** Trusted Lion rule programs, isolated from the caller. Only ground data can enter the edit list. */

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createSession, type LionSession } from "@lionlang/core";

export type Atom = readonly [string, ...(boolean | string | number)[]];
export interface AllowedChange {
  readonly cost: number;
  readonly edit: readonly ["fact" | "retract", Atom];
  readonly id: string;
}
export interface MakeTrueProblem {
  readonly actions: readonly AllowedChange[];
  readonly budget: number;
  readonly goal: Atom;
  readonly observe?: readonly Atom[];
  readonly preserve: readonly {
    readonly atom: Atom;
    readonly holds: boolean;
  }[];
  readonly program: readonly unknown[];
  readonly revision: string;
}
export const digest = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const requireCondition: (
  condition: unknown,
  message: string
) => asserts condition = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};
export const plainCopy = <T>(input: T): T => {
  const value = JSON.parse(JSON.stringify(input)) as T;
  requireCondition(isDeepStrictEqual(input, value), "Expected JSON data");
  return value;
};
export const strict = (x: object, keys: string[]) =>
  requireCondition(
    x !== null &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      Object.keys(x).every((k) => keys.includes(k)),
    "Invalid planner field"
  );
const probeName = "make_true_observation";
const literal = ([name, ...args]: Atom) => [
  name,
  ...args.map((x) => ["quote", x]),
];
const limits = { maxSteps: 250_000, maxSlots: 250_000, maxFacts: 50_000 };
export const validateProblem = (p: MakeTrueProblem) => {
  strict(p, [
    "revision",
    "program",
    "actions",
    "goal",
    "budget",
    "preserve",
    "observe",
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
  const declared = new Map<string, number>();
  for (const form of p.program.slice(1)) {
    requireCondition(
      Array.isArray(form) && ["relation", "rule", "fact"].includes(form[0]),
      "Only relations, rules and facts belong in the base program. Declare invariants in preserve."
    );
    if (form[0] === "relation") {
      requireCondition(
        typeof form[1] === "string" &&
          form[1] !== probeName &&
          Array.isArray(form[2]),
        "Invalid relation declaration"
      );
      requireCondition(!declared.has(form[1]), "Duplicate relation");
      declared.set(form[1], form[2].length);
    } else {
      const atoms = form[0] === "fact" ? form.slice(1) : [form[1]];
      requireCondition(
        atoms.length > 0 &&
          atoms.every(
            (a) =>
              Array.isArray(a) && typeof a[0] === "string" && a[0] !== probeName
          ),
        "Invalid or reserved relation head"
      );
    }
  }
  const atom = (a: Atom) => {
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
  atom(p.goal);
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
    atom(invariant.atom);
  }
  for (const a of p.observe ?? []) {
    atom(a);
  }
  requireCondition(p.actions.length <= 48, "At most 48 permitted actions");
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
  // A zero search budget still requires a valid initial database.
  if (p.budget === 0) {
    checkPrefix(p, []);
  }
};
const definitions = (p: MakeTrueProblem) => {
  const claims = [
    { atom: p.goal, holds: true },
    ...p.preserve,
    ...(p.observe ?? []).map((atom) => ({ atom, holds: true })),
  ];
  return [
    ["relation", probeName, ["id"]],
    ...claims.map(({ atom, holds }, i) => [
      "rule",
      [probeName, i],
      holds ? literal(atom) : ["not", literal(atom)],
    ]),
  ];
};
const change = (a: AllowedChange) => [a.edit[0], literal(a.edit[1])];
const readOnly = { permissions: { readOnly: true } };
const query = ["find", "?id", [probeName, "?id"]];
const measure = (s: LionSession, p: MakeTrueProblem) => {
  const facts = new Set(s.evalSync(query, readOnly) as number[]);
  const failed = p.preserve.findIndex((_, i) => !facts.has(i + 1));
  const state = failed === -1 ? (facts.has(0) ? "goal" : "open") : "blocked";
  return {
    state,
    failed,
    observed: (p.observe ?? []).map((_, i) =>
      facts.has(i + p.preserve.length + 1)
    ),
  } as const;
};
export type Measurement = ReturnType<typeof measure>;
export const at = (p: MakeTrueProblem, i: number) => {
  const action = p.actions[i];
  requireCondition(action, "Unknown action");
  return action;
};
/** Every branch starts with fresh in-memory facts. Writes use Lion's actual key and retraction semantics. */
export const measurePath = (p: MakeTrueProblem, path: readonly number[]) => {
  const s = createSession({ limits });
  s.evalSync([
    ...p.program,
    ...definitions(p),
    ...path.map((i) => change(at(p, i))),
  ]);
  return measure(s, p);
};
// Validate every prefix with the public query interface, without the synthetic probe relation.
export const checkPrefix = (p: MakeTrueProblem, path: readonly number[]) => {
  const db = createSession({ limits });
  db.evalSync(p.program);
  for (const i of path) {
    const action = at(p, i);
    db.evalSync(change(action), {
      permissions: { writableRelations: [action.edit[1][0]] },
    });
  }
  const holds = (atom: Atom) =>
    (db.evalSync(["query", literal(atom)], readOnly) as unknown[]).length > 0;
  const failed = p.preserve.findIndex((v) => holds(v.atom) !== v.holds);
  requireCondition(
    path.length > 0 || failed === -1,
    "Initial conditions failed"
  );
  return {
    path,
    failed,
    state: failed >= 0 ? "blocked" : holds(p.goal) ? "goal" : "open",
  };
};
export const replay = (p: MakeTrueProblem, path: readonly number[]) => {
  const s = createSession({ limits });
  s.evalSync([...p.program, ...definitions(p)]);
  const plain = createSession({ limits });
  plain.evalSync(p.program);
  const checkPlain = (measured: Measurement) => {
    const holds = (a: Atom) =>
      (plain.evalSync(["query", literal(a)], readOnly) as unknown[]).length > 0;
    requireCondition(
      p.preserve.every((v) => holds(v.atom) === v.holds) &&
        holds(p.goal) === (measured.state === "goal") &&
        (p.observe ?? []).every((a, i) => holds(a) === measured.observed[i]),
      "Direct query disagrees with evidence"
    );
  };
  const initial = measure(s, p);
  checkPlain(initial);
  requireCondition(initial.state !== "blocked", "Initial invariant violation");
  const before = s.evalSync(["why", literal(p.goal)], readOnly);
  const witness = (id: number) => {
    const claim = [probeName, id];
    const result = s.evalSync(
      [
        "begin",
        ["define", "p", ["proof/prove", claim]],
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
  const initialProofs = guards();
  const steps = path.map((i) => {
    const a = at(p, i);
    s.evalSync(change(a), {
      permissions: { writableRelations: [a.edit[1][0]] },
    });
    plain.evalSync(change(a), {
      permissions: { writableRelations: [a.edit[1][0]] },
    });
    const measured = measure(s, p);
    checkPlain(measured);
    requireCondition(measured.state !== "blocked", "Unsafe intermediate state");
    return { action: a, observed: measured.observed, invariants: guards() };
  });
  requireCondition(measure(s, p).state === "goal", "Replay missed goal");
  const goal = witness(0);

  return {
    initial: initial.observed,
    initialProofs,
    before,
    steps,
    goal,
    snapshot: plain.snapshot() as ReturnType<LionSession["snapshot"]>,
  };
};
