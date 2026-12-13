/**
 * Asks why of each answer a program's last query gives, for every surface that shows answers: the REPL, the docs examples, and anything else that runs Lion.
 */

import {
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  readJson,
  verifyChange,
  writeJson,
} from "@lionlang/core";
import { run } from "@lionlang/core/evaluation";
import {
  copyOf,
  isPlainObject,
  type LogicDatabase,
  saveDatabase,
} from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import type { UiNode } from "./types.ts";

export interface WhyAnswer {
  readonly answer: Readonly<Record<string, unknown>>;
  readonly notice?: string;
  readonly tree: unknown;
}

const logicHeads = new Set([
  "and",
  "or",
  "not",
  "exists",
  "forall",
  "implies",
  "=",
  "in",
  "schema/fits?",
]);
const visit = (term: unknown, f: (name: string) => unknown): unknown => {
  if (typeof term === "string") {
    return f(term);
  }
  if (Array.isArray(term)) {
    return term[0] === "quote" ? term : term.map((v) => visit(v, f));
  }
  if (isPlainObject(term)) {
    return Object.fromEntries(
      Object.entries(term).map(([k, v]) => [k, visit(v, f)])
    );
  }
  return term;
};
const tail = (p: unknown) =>
  Array.isArray(p) && p[0] === "begin" ? p.at(-1) : p;
const unavailable = (notice: string): WhyAnswer[] => [
  { answer: {}, tree: null, notice },
];
const pageOf = (options: unknown) =>
  isPlainObject(options) &&
  (options.limit !== undefined || options.offset !== undefined);
const isQuery = (q: unknown): q is readonly unknown[] =>
  Array.isArray(q) && (q[0] === "query" || q[0] === "why") && q.length > 1;

/** Build one Lion explanation per actual row. For compound goals a private rule gives
 * why a concrete relation head without changing the source database. */
export const whyProgram = (
  program: unknown,
  evaluated?: { readonly value: unknown }
): unknown => {
  const last = tail(program);
  if (!isQuery(last)) {
    return undefined;
  }
  const goal = last[1];
  if (!(Array.isArray(goal) && typeof goal[0] === "string")) {
    return undefined;
  }
  const before =
    !evaluated && Array.isArray(program) && program[0] === "begin"
      ? program.slice(1, -1)
      : [];
  if (last[0] === "why") {
    return [
      "begin",
      ...before,
      [
        "array/make",
        { answer: {}, tree: evaluated ? ["quote", evaluated.value] : last },
      ],
    ];
  }
  const names = new Set<string>();
  visit(program, (name) => names.add(name));
  const fresh = (base: string) => {
    let name = base;
    while (names.has(name)) {
      name += "_";
    }
    return name;
  };
  const row = fresh("__why_answer"),
    found = fresh("__why_rows"),
    helper = fresh("__why_match");
  let hidden = false,
    variables = false;
  const bound = visit(goal, (name) => {
    if (!name.startsWith("?")) {
      return name;
    }
    variables = true;
    if (name.startsWith("?_")) {
      hidden = true;
      return name;
    }
    return ["object/get", row, ["quote", name.slice(1)], ["quote", name]];
  });
  const indirect = logicHeads.has(goal[0]) || hidden;
  const ask = (target: unknown, synthetic: boolean) =>
    synthetic
      ? {
          goal: ["quote", goal],
          tree: [
            "assuming",
            ["rule", [helper, true], target],
            ["why", [helper, true]],
          ],
        }
      : { tree: ["why", target] };
  const none = pageOf(last[2])
    ? {
        tree: null,
        notice:
          "The query options returned no rows. Remove any limit or offset to check the underlying goal.",
      }
    : ask(goal, variables || indirect);
  return [
    "begin",
    ...before,
    ...(indirect || variables ? [["relation", helper, ["matched"]]] : []),
    [
      "define",
      found,
      isPlainObject(last[2]) && last[2].stats === true
        ? [
            "object/get",
            evaluated ? ["quote", evaluated.value] : last,
            ["quote", "rows"],
          ]
        : evaluated
          ? ["quote", evaluated.value]
          : last,
    ],
    [
      "cond",
      [
        ["=", found, ["quote", []]],
        ["array/make", { answer: {}, ...none }],
      ],
      [
        "else",
        [
          "array/map",
          found,
          ["lambda", [row], { answer: row, ...ask(bound, indirect) }],
        ],
      ],
    ],
  ];
};

/** Erase the private relation from the display. Its premises remain the actual
 * rule matches returned by the evaluator. */
export const whyAnswersOf = (
  value: unknown,
  scope: Record<string, unknown> = {}
): readonly WhyAnswer[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: WhyAnswer[] = [];
  for (const rec of value) {
    if (!(isPlainObject(rec) && isPlainObject(rec.answer) && "tree" in rec)) {
      continue;
    }
    if (rec.goal && isPlainObject(rec.tree)) {
      const { answer, tree } = rec;
      const goal = visit(rec.goal, (k) =>
        k.startsWith("?") && Object.hasOwn(answer, k.slice(1))
          ? answer[k.slice(1)]
          : Object.hasOwn(scope, k) && typeof scope[k] !== "function"
            ? scope[k]
            : k
      );
      if ("absent" in tree) {
        const ways = Array.isArray(tree.because)
          ? tree.because.map((w) =>
              isPlainObject(w) ? { ...w, rule: goal } : w
            )
          : [];
        out.push({ answer, tree: { absent: goal, because: ways } });
      } else if ("fact" in tree) {
        out.push({ answer, tree: { fact: goal, because: tree.because } });
      } else {
        out.push({ answer, tree: { undecided: goal } });
      }
    } else {
      out.push({
        answer: rec.answer,
        tree: rec.tree,
        ...(typeof rec.notice === "string" ? { notice: rec.notice } : {}),
      });
    }
  }
  return out;
};

/** Renders an explanation against the original evaluation. Never run the writes,
 * effects or query options that preceded the result a second time. */
export const explainEvaluation = (
  program: unknown,
  value: unknown,
  db: LogicDatabase,
  environment: Record<string, unknown>,
  skip?: string
) =>
  Effect.gen(function* () {
    const question = tail(program);
    if (Array.isArray(question) && question[0] === "find") {
      return unavailable(
        "This projection does not retain the query bindings. End with query to inspect the matching rows."
      );
    }
    if (!isQuery(question)) {
      return [];
    }
    if (skip) {
      return unavailable(skip);
    }
    if (isPlainObject(question[2]) && question[2].explain === true) {
      return unavailable(
        "This query requested an execution plan. Remove the explain option to see matching rows."
      );
    }
    const asking = whyProgram(program, { value });
    if (!asking) {
      return unavailable("This query has no supported explanation.");
    }
    const exit = yield* Effect.exit(
      run(asking, environment, { database: copyOf(db, [], "clone") })
    );
    if (Exit.isFailure(exit)) {
      return unavailable(
        `Explanation failed. ${String(Cause.squash(exit.cause))}`
      );
    }
    const answers = whyAnswersOf(exit.value, environment);
    if (!answers.length) {
      return unavailable("The query returned no explainable rows.");
    }
    if (pageOf(question[2]) && !answers[0]?.notice) {
      return [
        ...answers,
        ...unavailable(
          "Only the requested page is shown. Remove limit and offset to inspect all matches."
        ),
      ];
    }
    return answers;
  });

/** An answer as `name = value` pairs, or `holds` for a query with no variables. */
export const answerLabel = (
  answer: Readonly<Record<string, unknown>>
): string => {
  const pairs = Object.entries(answer).map(
    (entry: readonly [string, unknown]) =>
      `${entry[0]} = ${JSON.stringify(entry[1])}`
  );
  return pairs.length === 0 ? "holds" : pairs.join(", ");
};

/** One `ui/why` node for each answer: the answer is the value shown, and activating it opens its derivation. */
export const whyAnswerNodes = (
  answers: readonly WhyAnswer[]
): readonly UiNode[] =>
  answers.map((item: WhyAnswer, at: number) =>
    item.notice
      ? {
          $ui: "text",
          props: { id: `why-notice-${at}` },
          children: [item.notice],
        }
      : {
          $ui: "why",
          props: { id: `why-answer-${at}`, data: item.tree },
          children: [
            {
              $ui: "badge",
              props: { tone: "muted", id: `why-answer-label-${at}` },
              children: [
                typeof item.tree === "object" &&
                item.tree !== null &&
                "absent" in item.tree
                  ? "absent"
                  : answerLabel(item.answer),
              ],
            },
          ],
        }
  );

export const planSnapshot = (database: LogicDatabase) =>
  Effect.runSync(
    saveDatabase(database, {
      preserveHistory: true,
      isBound: (name) => Object.hasOwn(stdlib, name),
    })
  );
export type Proposal = ReturnType<typeof makeTrue>;
export const solvePlan = (problem: MakeTrueProblem, approved?: Proposal) => {
  if (approved) {
    return approveChange(problem, approved, approved.digest);
  }
  const proposal = makeTrue(problem);
  if (!verifyChange(problem, proposal)) {
    throw new Error("The independent check failed.");
  }
  return proposal;
};
/** Worker transport keeps exact Lion numbers intact. */
export const runPlanTask = (message: string) => {
  try {
    const input = Effect.runSync(readJson(message)) as {
      problem: MakeTrueProblem;
      approved?: Proposal;
    };
    return Effect.runSync(
      writeJson({ result: solvePlan(input.problem, input.approved) })
    );
  } catch (error) {
    return Effect.runSync(writeJson({ error: String(error) }));
  }
};
