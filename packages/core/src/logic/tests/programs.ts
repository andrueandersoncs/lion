/**
 * Generators of small logic programs for property tests, and helpers that run
 * them. Programs share a fixed set of relations so any generated fact, rule,
 * or invariant can be combined with any other.
 */

import { cpus, loadavg } from "node:os";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import type { LogicDatabase } from "@/logic/database";
import { isPlainObject, render } from "@/logic/terms";
import { stdlib } from "@/modules";
import { Exact, fromRational, ratio } from "@/numbers/exact";
import { asFraction, type Fraction, plus } from "@/numbers/tests/model";
import {
  computeSharedVitestConfig,
  MAX_LOAD_SCALE,
} from "../../../../../vitest.shared.ts";

/** Computes a load- and trace-scaled Vitest timeout for heavy core logic properties. */
export const scaledTestTimeoutMs = (baseMs: number): number => {
  const traceScale = Number(process.env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return computeSharedVitestConfig(
    loadavg()[0] ?? 0,
    cpus().length,
    baseMs,
    MAX_LOAD_SCALE,
    Number.isFinite(traceScale) && traceScale > 1 ? traceScale : 1
  ).testTimeout;
};

type Form = readonly unknown[];

/**
 * The exact sum of numbers, as Lion's numbers are exact: the model adds the
 * fractions their digits write, apart from Lion's own arithmetic.
 */
export const exactSum = (values: readonly unknown[]) => {
  const [n, d] = values.reduce<Fraction>(
    (total, value) => plus(total, asFraction(value)),
    [0n, 1n]
  );
  return fromRational(ratio(n, d));
};

const index = (count: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: count - 1 }))
  );

/** One of the given items. */
export const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(index(items.length), (at) => items[at] as A);

/** A value from one of the given generators. */
export const oneOf = <A>(
  ...choices: readonly Arbitrary.Arbitrary<A>[]
): Arbitrary.Arbitrary<A> =>
  Arbitrary.flatMap(
    index(choices.length),
    (at) => choices[at] as Arbitrary.Arbitrary<A>
  );

const LOWERCASE_NAME = /^[a-z]{1,6}$/;

/** A short lowercase name, such as a logic variable's name without its "?". */
export const name = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(LOWERCASE_NAME))
);

export const NODES = ["a", "b", "c", "d"] as const;

/** "d" is left out, so an edge to it ends at an unknown node. */
const KNOWN_NODES = ["a", "b", "c"];

export const DECLARATIONS: readonly Form[] = [
  ["relation", "edge", ["from", "to"]],
  ["relation", "path", ["from", "to"]],
  ["relation", "node", ["name"]],
  ["relation", "order", ["id", "status"], { key: "id" }],
  ["relation", "cancelled", ["id"]],
  ["relation", "degree", ["node", "count"]],
  ["fact", ...KNOWN_NODES.map((name) => ["node", name])],
];

/** Rules over the declared relations: recursion, `or`, and an aggregate. */
export const RULES: readonly Form[] = [
  ["rule", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
  ["rule", ["path", "?x", "?z"], ["path", "?x", "?y"], ["edge", "?y", "?z"]],
  ["rule", ["degree", "?n", ["aggregate/count", "?to"]], ["edge", "?n", "?to"]],
  ["rule", ["path", "?y", "?x"], ["edge", "?x", "?y"]],
  ["rule", ["cancelled", "?id"], ["order", "?id", "shipped"]],
  [
    "rule",
    ["path", "?x", "?y"],
    ["or", ["edge", "?x", "?y"], ["edge", "?y", "?x"]],
  ],
  // Makes a relation that held only facts depend on another relation.
  ["rule", ["cancelled", "?id"], ["order", "?id", "?_"], ["edge", "?_", "d"]],
];

/**
 * Invariants over the declared relations, using recursion, negation, an
 * aggregate, a filter, known arguments, and a graph algorithm that fails on
 * a cycle.
 */
export const INVARIANTS: readonly Form[] = [
  ["invariant", ["path", "?x", "?x"], { assert: "none" }],
  [
    "invariant",
    ["and", ["edge", "?_", "?to"], ["not", ["node", "?to"]]],
    { assert: "none" },
  ],
  ["invariant", ["edge", "?x", "?x"], { assert: "none" }],
  ["invariant", ["edge", "a", "?_"], { assert: "some" }],
  [
    "invariant",
    ["and", ["degree", "?n", "?k"], ["number/greaterThan", "?k", 2]],
    { assert: "none" },
  ],
  [
    "invariant",
    ["and", ["order", "?id", "shipped"], ["cancelled", "?id"]],
    { assert: "none" },
  ],
  ["invariant", ["order", "?_", "open"], { assert: "some" }],
  ["invariant", ["path", "a", "d"], { assert: "none" }],
  // An answer the rules must go on giving, which taking a rule back breaks.
  ["invariant", ["path", "a", "?_"], { assert: "some" }],
  // Two alternatives, each a goal over facts.
  [
    "invariant",
    ["or", ["edge", "d", "?_"], ["cancelled", 3]],
    { assert: "none" },
  ],
  // A question inside an argument of a goal over facts.
  [
    "invariant",
    [
      "and",
      ["order", "?id", "?_"],
      ["edge", ["cond", [["cancelled", "?id"], "a"], ["else", "none"]], "?_"],
    ],
    { assert: "none" },
  ],
  // A question of what would hold after a change: no order whose next id,
  // given the same status, would be cancelled. The change it assumes is
  // not checked against the invariants, so asking does not ask again.
  [
    "invariant",
    [
      "and",
      ["order", "?id", "?status"],
      [
        "assuming",
        ["fact", ["order", ["number/add", "?id", 1], "?status"]],
        ["cancelled", ["number/add", "?id", 1]],
      ],
    ],
    { assert: "none" },
  ],
  // A filter that fails, instead of answering, on an edge from "c".
  [
    "invariant",
    ["and", ["edge", "c", "?to"], ["number/greaterThan", "?to", 0]],
    { assert: "none" },
  ],
  [
    "invariant",
    [
      "and",
      ["graph/topologicalOrder", "edge", "?n", "?p"],
      ["number/lessThan", "?p", 0],
    ],
    { assert: "none" },
  ],
];

const node = element(NODES);
const orderId = element([1, 2, 3]);

export const edgeFact = Arbitrary.map(
  Arbitrary.all([node, node]),
  ([from, to]): Form => ["edge", from, to]
);

export const fact: Arbitrary.Arbitrary<Form> = oneOf(
  edgeFact,
  edgeFact,
  Arbitrary.map(
    Arbitrary.all([orderId, element(["open", "shipped"])]),
    ([id, status]): Form => ["order", id, status]
  ),
  Arbitrary.map(orderId, (id): Form => ["cancelled", id]),
  // A node added or retracted changes what an invariant asks under "not".
  Arbitrary.map(node, (name): Form => ["node", name])
);

const facts = (form: "fact" | "retract", maxLength: number) =>
  Arbitrary.map(
    Arbitrary.array(fact, { minLength: 1, maxLength }),
    (items): Form => [form, ...items]
  );

/** A form that changes the database: facts added or retracted, or a rule. */
export const change: Arbitrary.Arbitrary<Form> = oneOf(
  facts("fact", 3),
  facts("fact", 3),
  facts("retract", 2),
  element(RULES)
);

export const invariant = element(INVARIANTS);

export interface Scenario {
  /** Facts and rules to start from, before any invariant. */
  readonly setup: readonly Form[];
  /** Invariants to add and changes to make, in order. */
  readonly steps: readonly Form[];
}

/**
 * A setup, then invariants and changes in any order. Retracts mostly name
 * facts the setup added, so they can break "some" invariants, and some take
 * back rules and invariants too.
 */
export const scenario: Arbitrary.Arbitrary<Scenario> = Arbitrary.flatMap(
  Arbitrary.all({
    facts: Arbitrary.array(fact, { maxLength: 8 }),
    rules: Arbitrary.array(element(RULES), { maxLength: 3 }),
  }),
  ({ facts: given, rules }) => {
    const present = given.length > 0 ? element(given) : fact;
    const named = (minLength: number) =>
      Arbitrary.array(oneOf(present, present, fact), {
        minLength,
        maxLength: 2,
      });
    // A retract takes back rules and invariants beside facts, in one change.
    const retract = oneOf(
      Arbitrary.map(named(1), (items): Form => ["retract", ...items]),
      Arbitrary.map(named(1), (items): Form => ["retract", ...items]),
      Arbitrary.map(
        Arbitrary.all([
          named(0),
          Arbitrary.array(oneOf(element(RULES), element(INVARIANTS)), {
            minLength: 1,
            maxLength: 2,
          }),
        ]),
        ([items, forms]): Form => ["retract", ...items, ...forms]
      )
    );
    const step = oneOf(
      invariant,
      invariant,
      facts("fact", 3),
      facts("fact", 3),
      retract,
      element(RULES)
    );
    return Arbitrary.map(
      Arbitrary.array(step, { minLength: 1, maxLength: 10 }),
      (steps): Scenario => ({
        setup: [...(given.length > 0 ? [["fact", ...given]] : []), ...rules],
        steps,
      })
    );
  }
);

export type Outcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string };

/**
 * A value as data that tests compare: JSON data as it is, a logic value as
 * the expression that evaluates to it, and a function, wherever it stands,
 * as Lion writes it: by its name when it has one, such as a relation's or a
 * schema's, and otherwise as the form that makes it, such as its lambda.
 */
export const reported = (value: unknown): unknown => {
  // A number keeps its one form, so outcomes compare as Lion compares them;
  // a function is written as Lion writes it.
  const MARK = "\u0000exact:";
  const marked = (item: unknown): unknown => {
    if (item instanceof Exact) {
      return `${MARK}${item.n}/${item.d}`;
    }
    if (typeof item === "function") {
      return render(item);
    }
    if (Array.isArray(item)) {
      return item.map(marked);
    }
    return isPlainObject(item)
      ? Object.fromEntries(
          Object.entries(item).map(([key, inner]) => [key, marked(inner)])
        )
      : item;
  };
  const restored = (item: unknown): unknown => {
    if (typeof item === "string" && item.startsWith(MARK)) {
      const [n = "", d = ""] = item.slice(MARK.length).split("/");
      return Exact.of(ratio(BigInt(n), BigInt(d)));
    }
    if (Array.isArray(item)) {
      return item.map(restored);
    }
    return isPlainObject(item)
      ? Object.fromEntries(
          Object.entries(item).map(([key, inner]) => [key, restored(inner)])
        )
      : item;
  };
  return restored(JSON.parse(JSON.stringify(marked(value))));
};

/** The value of a run as data, or the message of its error. */
export const outcome = (
  effect: Effect.Effect<unknown, unknown>
): Effect.Effect<Outcome> =>
  effect.pipe(
    Effect.map((value): Outcome => ({ ok: true, value: reported(value) })),
    Effect.catch((error) =>
      Effect.succeed<Outcome>({
        ok: false,
        message: String((error as { message?: unknown }).message),
      })
    )
  );

/**
 * Runs a program against a database and reports its value or error. The
 * environment is the standard library unless another is given.
 */
export const attempt = (
  program: unknown,
  database: LogicDatabase,
  environment: Record<string, unknown> = stdlib
): Effect.Effect<Outcome> => outcome(run(program, environment, { database }));

/** Declares the shared relations, then adds the scenario's setup. */
export const start = (database: LogicDatabase, { setup }: Scenario) =>
  run(["begin", ...DECLARATIONS, ...setup], stdlib, { database });
