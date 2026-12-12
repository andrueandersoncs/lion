/**
 * Asks why of each answer a program's last query gives, for every surface that shows answers: the REPL, the docs examples, and anything else that runs Lion.
 */

import type { UiNode } from "./types.ts";

export interface WhyAnswer {
  readonly answer: Readonly<Record<string, unknown>>;
  readonly tree: unknown;
}

const LOGIC_FORMS = new Set<string>([
  "and",
  "or",
  "not",
  "exists",
  "=",
  "in",
  "find",
  "query",
  "why",
]);

const ANSWER = "__why_answer";

const MOST = 100;

/** True for a goal `why` can be asked of: one relation call, not a goal made of others. */
const isRelationCall = (goal: unknown): goal is readonly unknown[] =>
  Array.isArray(goal) &&
  typeof goal[0] === "string" &&
  !LOGIC_FORMS.has(goal[0] as string);

/** True for a term with a logic variable whose name starts with `_`: an answer does not give its value. */
const hidesVariable = (term: unknown): boolean => {
  if (typeof term === "string") {
    return term.startsWith("?_");
  }
  if (Array.isArray(term)) {
    return term.some((part: unknown) => hidesVariable(part));
  }
  if (typeof term === "object" && term !== null) {
    return Object.values(term as object).some((part: unknown) =>
      hidesVariable(part)
    );
  }
  return false;
};

/** A term with each logic variable in place of the answer's value for it, read from the answer record; quoted parts stay as they are. */
const answering = (term: unknown): unknown => {
  if (typeof term === "string" && term.startsWith("?")) {
    return ["object/get", ANSWER, ["quote", term.slice(1)]];
  }
  if (Array.isArray(term)) {
    return term[0] === "quote"
      ? term
      : term.map((part: unknown) => answering(part));
  }
  if (typeof term === "object" && term !== null) {
    return Object.fromEntries(
      Object.entries(term as object).map(
        (entry: readonly [string, unknown]) => [entry[0], answering(entry[1])]
      )
    );
  }
  return term;
};

/** The program that asks `why` of each answer of a program's last query, as `{answer, tree}` records, or undefined when its last expression, or the last of its `begin`, is not a query of one relation call whose variables its answers all give. Everything before the query runs as it did, so the answers are the ones the program gave, at most `MOST` of them. */
export const whyProgram = (program: unknown): unknown => {
  const inBegin =
    Array.isArray(program) && program[0] === "begin" && program.length > 1;
  const last = inBegin ? program.at(-1) : program;
  if (
    !(
      Array.isArray(last) &&
      (last[0] === "query" || last[0] === "why") &&
      last.length > 1
    )
  ) {
    return undefined;
  }
  const goal = last[1];
  if (!isRelationCall(goal) || hidesVariable(goal)) {
    return undefined;
  }
  const before = inBegin ? (program as readonly unknown[]).slice(1, -1) : [];
  if (
    last[0] === "why" ||
    (last.length === 2 &&
      goal
        .slice(1)
        .every(
          (x) =>
            !Array.isArray(x) &&
            typeof x !== "object" &&
            !(typeof x === "string" && x.startsWith("?"))
        ))
  ) {
    return [
      "begin",
      ...before,
      ["array/make", { answer: {}, tree: ["why", goal] }],
    ];
  }
  return [
    "begin",
    ...before,
    [
      "array/map",
      ["array/slice", last, 0, MOST],
      ["lambda", [ANSWER], { answer: ANSWER, tree: ["why", answering(goal)] }],
    ],
  ];
};

/** The answers and trees a program from `whyProgram` gave. */
export const whyAnswersOf = (value: unknown): readonly WhyAnswer[] =>
  Array.isArray(value)
    ? value.filter(
        (item: unknown) =>
          typeof item === "object" &&
          item !== null &&
          "answer" in (item as object) &&
          "tree" in (item as object)
      )
    : [];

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
  answers.map((item: WhyAnswer, at: number) => ({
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
  }));
