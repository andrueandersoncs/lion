/**
 * Asks `why` of each answer a program's last query gives, for every surface
 * that shows answers (`@lionlang/ui/why-answers`), built directly on
 * `@lionlang/core`'s `createKernel`, `DatalogEngine`, `why`, `saveDatabase`.
 */

import {
  createKernel,
  type DatalogEngine,
  encodeWire,
  isDataVal,
  isPlainObject,
  type JsonExpr,
  KernelState,
  makeHostFn,
  ok,
  type RuntimeVal,
  runEval,
  saveDatabase,
  type Val,
  valFromJson,
  valToJson,
} from "@lionlang/core";
import { whyExplanationToUiTree } from "./datalog-helpers.ts";
import type { UiNode } from "./types.ts";
import {
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  type Proposal,
  parseJsonExact,
  verifyChange,
  writeJsonExact,
} from "./why-planner.ts";

export {
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  type PlanAction,
  type PlanDelta,
  type PlanRequest,
  type PlanStep,
  type PlanWitness,
  type Proposal,
  type ProtectSpec,
  parseJsonExact,
  verifyChange,
  writeJsonExact,
} from "./why-planner.ts";

export interface WhyAnswer {
  readonly answer: Readonly<Record<string, unknown>>;
  readonly notice?: string;
  readonly tree: unknown;
}

const tail = (p: unknown): unknown =>
  Array.isArray(p) && p[0] === "begin" ? p.at(-1) : p;

const unavailable = (notice: string): WhyAnswer[] => [
  { answer: {}, notice, tree: null },
];

const isQueryForm = (q: unknown): q is readonly unknown[] =>
  Array.isArray(q) && (q[0] === "query" || q[0] === "why") && q.length > 1;

const hasLogicVar = (expr: unknown): boolean => {
  if (typeof expr === "string") {
    return expr.startsWith("?");
  }
  if (Array.isArray(expr)) {
    return expr[0] !== "quote" && expr.some(hasLogicVar);
  }
  return false;
};

const hasWildcard = (expr: unknown): boolean => {
  if (typeof expr === "string") {
    return expr === "?_" || expr.startsWith("?_");
  }
  if (Array.isArray(expr)) {
    return expr[0] !== "quote" && expr.some(hasWildcard);
  }
  return false;
};

const quoteData = (val: unknown): JsonExpr => [
  "quote",
  encodeWire(valFromJson(val ?? null)) as JsonExpr,
];

const substituteGoal = (
  goal: unknown,
  rowExpr: JsonExpr | null,
  rowObj?: Readonly<Record<string, unknown>>
): JsonExpr => {
  if (typeof goal === "string" && goal.startsWith("?")) {
    if (goal === "?_" || goal.startsWith("?_")) {
      return goal;
    }
    if (rowObj !== undefined) {
      const bound =
        goal in rowObj
          ? rowObj[goal]
          : goal.slice(1) in rowObj
            ? rowObj[goal.slice(1)]
            : undefined;
      return bound === undefined ? goal : quoteData(bound);
    }
    if (rowExpr !== null) {
      return ["get", rowExpr, ["quote", goal]];
    }
    return goal;
  }
  if (Array.isArray(goal)) {
    if (goal[0] === "quote") {
      return goal as JsonExpr;
    }
    return goal.map((item) => substituteGoal(item, rowExpr, rowObj));
  }
  return goal as JsonExpr;
};

const unwrapGoalAtom = (goal: unknown): unknown => {
  if (Array.isArray(goal)) {
    if (goal[0] === "quote") {
      return goal[1];
    }
    return goal.map(unwrapGoalAtom);
  }
  return goal;
};

/**
 * Transforms a canonical 5-in-1 Lion program ending in `query` or `why` into a
 * runnable Lion JSON program producing one explanation record per matching row.
 */
export const whyProgram = (
  program: unknown,
  evaluated?: { readonly value: unknown }
): JsonExpr | undefined => {
  const last = tail(program);
  if (!isQueryForm(last)) {
    return undefined;
  }
  const goals = last.slice(1);
  const firstGoal = goals[0];
  if (!Array.isArray(firstGoal) || typeof firstGoal[0] !== "string") {
    return undefined;
  }
  const before: JsonExpr[] =
    !evaluated && Array.isArray(program) && program[0] === "begin"
      ? (program.slice(1, -1) as JsonExpr[])
      : [];

  if (last[0] === "why") {
    return [
      "begin",
      ...before,
      [
        "list",
        {
          answer: {},
          goal: ["quote", unwrapGoalAtom(firstGoal) as JsonExpr],
          tree: evaluated ? quoteData(evaluated.value) : (last as JsonExpr),
        },
      ],
    ];
  }

  const isMultiGoal = goals.length > 1;
  const isCompound =
    isMultiGoal ||
    hasWildcard(firstGoal) ||
    firstGoal[0] === "not" ||
    firstGoal[0] === "=" ||
    firstGoal[0] === "when" ||
    firstGoal[0] === "bind";

  const goalLabel: JsonExpr = isMultiGoal
    ? (["and", ...goals.map(unwrapGoalAtom)] as JsonExpr)
    : (unwrapGoalAtom(firstGoal) as JsonExpr);

  const rowsExpr: JsonExpr = evaluated
    ? quoteData(evaluated.value)
    : (last as JsonExpr);

  const askRow = (rowVar: string): JsonExpr => {
    if (!isCompound) {
      const boundGoal = substituteGoal(firstGoal, rowVar);
      return {
        answer: rowVar,
        goal: ["quote", goalLabel],
        tree: ["why", boundGoal],
      };
    }
    const boundGoals = goals.map((g) => substituteGoal(g, rowVar));
    return {
      answer: rowVar,
      goal: ["quote", goalLabel],
      tree: [
        "assuming",
        [],
        [
          "begin",
          ["rel", "__why_match", ["quote", ["int"]]],
          ["rule", "__why_r", ["__why_match", 1], ...boundGoals],
          ["why", ["__why_match", 1]],
        ],
      ],
    };
  };

  const emptyTree: JsonExpr =
    isCompound || hasLogicVar(firstGoal)
      ? {
          kind: ["quote", "absent"],
          reason: ["quote", "No matching derivation"],
        }
      : ["why", firstGoal as JsonExpr];

  return [
    "begin",
    ...before,
    [
      "let",
      [["__why_rows", rowsExpr]],
      [
        "if",
        ["=", ["len", "__why_rows"], 0],
        [
          "list",
          {
            answer: {},
            goal: ["quote", goalLabel],
            tree: emptyTree,
          },
        ],
        ["map", ["fn", ["__why_row"], askRow("__why_row")], "__why_rows"],
      ],
    ],
  ];
};

const substituteAtomWithAnswer = (
  atom: unknown,
  answer: Readonly<Record<string, unknown>>
): unknown => {
  if (typeof atom === "string" && atom.startsWith("?")) {
    if (atom in answer) {
      return answer[atom];
    }
    if (atom.slice(1) in answer) {
      return answer[atom.slice(1)];
    }
    return atom;
  }
  if (Array.isArray(atom)) {
    return atom.map((item) => substituteAtomWithAnswer(item, answer));
  }
  return atom;
};

/** Normalizes `@lionlang/core` `["why", ...]` JSON records into `lowerWhyTree`-compatible trees. */
const normalizeWhyTree = (tree: unknown, fallbackAtom?: unknown): unknown => {
  if (!isPlainObject(tree)) {
    return tree;
  }
  if ("fact" in tree || "absent" in tree || "undecided" in tree) {
    return tree;
  }
  const kind = tree.kind;
  if (
    kind === "base" &&
    typeof tree.rel === "string" &&
    Array.isArray(tree.args)
  ) {
    return { fact: [tree.rel, ...tree.args], given: true };
  }
  if (kind === "derived") {
    const premises = Array.isArray(tree.premises)
      ? tree.premises.map((p) => normalizeWhyTree(p))
      : [];
    const ruleId = typeof tree.ruleId === "string" ? tree.ruleId : "rule";
    return {
      because: premises,
      fact: fallbackAtom ?? [ruleId],
      rule: ruleId,
    };
  }
  if (kind === "absent") {
    return {
      absent: fallbackAtom ?? [],
      ...(typeof tree.reason === "string" ? { reason: tree.reason } : {}),
    };
  }
  if (kind === "undecided") {
    return {
      ...(typeof tree.reason === "string" ? { reason: tree.reason } : {}),
      undecided: fallbackAtom ?? [],
    };
  }
  return tree;
};

/** Converts evaluated `whyProgram` rows into display-ready `WhyAnswer[]`. */
export const whyAnswersOf = (value: unknown): readonly WhyAnswer[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: WhyAnswer[] = [];
  for (const rec of value) {
    if (!(isPlainObject(rec) && isPlainObject(rec.answer) && "tree" in rec)) {
      continue;
    }
    const answer = rec.answer;
    const goalAtom =
      rec.goal === undefined
        ? undefined
        : substituteAtomWithAnswer(rec.goal, answer);
    out.push({
      answer,
      ...(typeof rec.notice === "string" ? { notice: rec.notice } : {}),
      tree: normalizeWhyTree(rec.tree, goalAtom),
    });
  }
  return out;
};

const liftEnvBindings = (
  environment: Readonly<Record<string, unknown>>
): Record<string, RuntimeVal> => {
  const out: Record<string, RuntimeVal> = {};
  for (const [k, value] of Object.entries(environment)) {
    if (typeof value === "function") {
      out[k] = makeHostFn(k, (args) => {
        const jsArgs = args.map((a) => (isDataVal(a) ? valToJson(a) : null));
        return ok(
          valFromJson((value as (...a: unknown[]) => unknown)(...jsArgs))
        );
      });
    } else if (
      typeof value === "object" &&
      value !== null &&
      "tag" in value &&
      ((value as { tag: unknown }).tag === "host" ||
        (value as { tag: unknown }).tag === "closure" ||
        (value as { tag: unknown }).tag === "prim")
    ) {
      out[k] = value as RuntimeVal;
    } else {
      out[k] = valFromJson(value ?? null);
    }
  }
  return out;
};

/**
 * Explains the answers of a program's last query against a cloned `DatalogEngine`
 * without re-running earlier writes or host side effects.
 */
export const explainEvaluation = (
  program: unknown,
  value: unknown,
  db: DatalogEngine,
  environment: Readonly<Record<string, unknown>> = {},
  skip?: string
): readonly WhyAnswer[] => {
  const question = tail(program);
  if (!isQueryForm(question)) {
    return [];
  }
  if (skip) {
    return unavailable(skip);
  }
  const goals = question.slice(1);
  const firstGoal = goals[0];
  if (!Array.isArray(firstGoal) || typeof firstGoal[0] !== "string") {
    return unavailable("This query has no supported explanation.");
  }

  const baseDb = db.clone();
  const snap = baseDb.evaluateWFS();
  const kernel = createKernel({ bindings: liftEnvBindings(environment) });

  if (question[0] === "why") {
    const rel = firstGoal[0];
    const evalArgs: Val[] = [];
    for (const argExpr of firstGoal.slice(1)) {
      const res = runEval(
        argExpr as JsonExpr,
        kernel.env,
        new KernelState({ db: baseDb })
      );
      if (res.tag !== "ok" || !isDataVal(res.value)) {
        return unavailable(
          `Explanation failed. ${res.tag === "err" ? res.error : res.tag}`
        );
      }
      evalArgs.push(res.value);
    }
    return [
      {
        answer: {},
        tree: whyExplanationToUiTree(baseDb.why(rel, evalArgs, snap)),
      },
    ];
  }

  const rows: Readonly<Record<string, unknown>>[] = Array.isArray(value)
    ? value.filter(isPlainObject)
    : [];

  const isMultiGoal = goals.length > 1;
  const isCompound =
    isMultiGoal ||
    hasWildcard(firstGoal) ||
    firstGoal[0] === "not" ||
    firstGoal[0] === "=" ||
    firstGoal[0] === "when" ||
    firstGoal[0] === "bind";

  const goalDisplay = isMultiGoal
    ? ["and", ...goals.map(unwrapGoalAtom)]
    : unwrapGoalAtom(firstGoal);

  if (rows.length === 0) {
    if (!(isCompound || hasLogicVar(firstGoal))) {
      const rel = firstGoal[0];
      const evalArgs: Val[] = [];
      for (const argExpr of firstGoal.slice(1)) {
        const res = runEval(
          argExpr as JsonExpr,
          kernel.env,
          new KernelState({ db: baseDb })
        );
        if (res.tag !== "ok" || !isDataVal(res.value)) {
          return unavailable(
            `Explanation failed. ${res.tag === "err" ? res.error : res.tag}`
          );
        }
        evalArgs.push(res.value);
      }
      return [
        {
          answer: {},
          tree: whyExplanationToUiTree(baseDb.why(rel, evalArgs, snap)),
        },
      ];
    }
    return [
      {
        answer: {},
        tree: { absent: goalDisplay, reason: "No matching derivation" },
      },
    ];
  }

  const answers: WhyAnswer[] = [];
  for (const row of rows) {
    if (isCompound) {
      const specDb = baseDb.clone();
      const specState = new KernelState({ db: specDb });
      const boundGoals = goals.map((g) => substituteGoal(g, null, row));
      const setup = runEval(
        [
          "begin",
          ["rel", "__why_match", ["quote", ["int"]]],
          ["rule", "__why_r", ["__why_match", 1], ...boundGoals],
        ],
        kernel.env,
        specState
      );
      if (setup.tag !== "ok") {
        return unavailable(
          `Explanation failed. ${setup.tag === "err" ? setup.error : setup.tag}`
        );
      }
      const w = specDb.why("__why_match", [valFromJson(1)]);
      const rawTree = whyExplanationToUiTree(w);
      const atom = substituteAtomWithAnswer(goalDisplay, row);
      const tree =
        "fact" in rawTree
          ? { ...rawTree, fact: atom }
          : "absent" in rawTree
            ? { ...rawTree, absent: atom }
            : { ...rawTree, undecided: atom };
      answers.push({ answer: row, tree });
    } else {
      const rel = firstGoal[0];
      const substituted = substituteGoal(firstGoal, null, row) as JsonExpr[];
      const evalArgs: Val[] = [];
      for (const argExpr of substituted.slice(1)) {
        const res = runEval(
          argExpr,
          kernel.env,
          new KernelState({ db: baseDb })
        );
        if (res.tag !== "ok" || !isDataVal(res.value)) {
          return unavailable(
            `Explanation failed. ${res.tag === "err" ? res.error : res.tag}`
          );
        }
        evalArgs.push(res.value);
      }
      answers.push({
        answer: row,
        tree: whyExplanationToUiTree(baseDb.why(rel, evalArgs, snap)),
      });
    }
  }
  return answers;
};

/** An answer as `name = value` pairs, or `holds` for a query with no variables. */
export const answerLabel = (
  answer: Readonly<Record<string, unknown>>
): string => {
  const pairs = Object.entries(answer).map(
    ([k, v]) => `${k} = ${JSON.stringify(v)}`
  );
  return pairs.length === 0 ? "holds" : pairs.join(", ");
};

/** One `ui/why` node for each answer. */
export const whyAnswerNodes = (
  answers: readonly WhyAnswer[]
): readonly UiNode[] =>
  answers.map((item, at) =>
    item.notice
      ? {
          $ui: "text",
          children: [item.notice],
          props: { id: `why-notice-${at}` },
        }
      : {
          $ui: "why",
          children: [
            {
              $ui: "badge",
              children: [
                typeof item.tree === "object" &&
                item.tree !== null &&
                "absent" in item.tree
                  ? "absent"
                  : answerLabel(item.answer),
              ],
              props: { id: `why-answer-label-${at}`, tone: "muted" },
            },
          ],
          props: { data: item.tree, id: `why-answer-${at}` },
        }
  );

export const planSnapshot = (database: DatalogEngine): JsonExpr =>
  saveDatabase(database);

export const solvePlan = (
  problem: MakeTrueProblem,
  approved?: Proposal
): Proposal | JsonExpr => {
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
export const runPlanTask = (message: string): string => {
  try {
    const input = parseJsonExact<{
      problem: MakeTrueProblem;
      approved?: Proposal;
    }>(message);
    return writeJsonExact({
      result: solvePlan(input.problem, input.approved),
    });
  } catch (error) {
    return writeJsonExact({ error: String(error) });
  }
};
