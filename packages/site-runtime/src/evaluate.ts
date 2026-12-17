import {
  createKernel,
  type DatalogEngine,
  type Env,
  encodeWire,
  type IncompleteEvalReport,
  isDataVal,
  type JsonExpr,
  KernelState,
  type Outcome,
  type RuntimeVal,
  runEval,
  runIncomplete,
  valToJson,
} from "@lionlang/core";
import { makeUiKernelBindings } from "@lionlang/ui/bindings";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import {
  explainEvaluation,
  planSnapshot,
  whyAnswerNodes,
  writeJsonExact,
} from "@lionlang/ui/why-answers";
import { formatLionValue } from "@lionlang/ui/worker-rpc";
import { overflowCharCount, shouldTruncateOutput } from "./evaluate-kernel.ts";

export interface EvaluateRequest {
  readonly id: number;
  readonly incomplete?: boolean;
  readonly source: string;
}

export type EvaluateResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly value: string;
      readonly logs: readonly string[];
      readonly ms: number;
      readonly holeReport?: IncompleteEvalReport;
      /** Each answer of the program's last query, drawn as the ui/why view that opens its derivation. */
      readonly derivationsHtml?: string;
      readonly planProgram?: string;
      readonly planError?: string;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
      readonly logs: readonly string[];
      /** How long the program ran. A program that did not run has no time. */
      readonly ms?: number;
    };

const MAX_OUTPUT_LENGTH = 4000;

const COMPACT_LENGTH = 60;

const INLINE_WIDTH = 64;

const truncate = (text: string): string =>
  shouldTruncateOutput(text.length, MAX_OUTPUT_LENGTH)
    ? `${text.slice(0, MAX_OUTPUT_LENGTH)}\n… (${overflowCharCount(text.length, MAX_OUTPUT_LENGTH)} more characters)`
    : text;

export const formatValue = (value: unknown): string => {
  try {
    return formatLionValue(value, {
      compactLength: COMPACT_LENGTH,
      inlineWidth: INLINE_WIDTH,
      maxLength: MAX_OUTPUT_LENGTH,
    });
  } catch {
    return truncate(String(value));
  }
};

export const describeError = (error: unknown): string => {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
};

const describeOutcomeError = (
  outcome: Exclude<Outcome<RuntimeVal, string>, { readonly tag: "ok" }>
): string => {
  switch (outcome.tag) {
    case "err":
      return outcome.error;
    case "outOfFuel":
      return "Evaluation exceeded its fuel budget.";
    case "wait":
      return `Evaluation suspended: ${outcome.reason}`;
    case "blocked":
      return `Evaluation blocked on capability ${outcome.capability}`;
    default: {
      const _exhaustive: never = outcome;
      return String(_exhaustive);
    }
  }
};

const runtimeValToDisplay = (value: RuntimeVal): unknown => {
  if (isDataVal(value)) {
    return valToJson(value);
  }
  if (
    value.tag === "closure" ||
    value.tag === "prim" ||
    value.tag === "host" ||
    value.tag === "resume"
  ) {
    return () => undefined;
  }
  return `<${value.tag}>`;
};

const literalExpr = (val: unknown): JsonExpr =>
  val === null || typeof val === "number" || typeof val === "boolean"
    ? val
    : ["quote", val as JsonExpr];

const substituteScopeInExpr = (
  expr: JsonExpr,
  scope: Readonly<Record<string, unknown>>
): JsonExpr => {
  if (typeof expr === "string") {
    if (!expr.startsWith("?") && Object.hasOwn(scope, expr)) {
      return literalExpr(scope[expr]);
    }
    return expr;
  }
  if (Array.isArray(expr)) {
    if (expr.length === 0 || expr[0] === "quote") {
      return expr;
    }
    if (expr[0] === "let" && Array.isArray(expr[1]) && expr.length === 3) {
      const nextScope = { ...scope };
      const bindings = (expr[1] as readonly unknown[]).map((pair) => {
        if (
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === "string"
        ) {
          const rhs = substituteScopeInExpr(pair[1] as JsonExpr, nextScope);
          delete nextScope[pair[0]];
          return [pair[0], rhs];
        }
        return pair;
      });
      return [
        "let",
        bindings as JsonExpr,
        substituteScopeInExpr(expr[2] as JsonExpr, nextScope),
      ];
    }
    if (expr[0] === "fn" && Array.isArray(expr[1]) && expr.length === 3) {
      const nextScope = { ...scope };
      for (const p of expr[1]) {
        if (typeof p === "string") {
          delete nextScope[p];
        }
      }
      return [
        "fn",
        expr[1],
        substituteScopeInExpr(expr[2] as JsonExpr, nextScope),
      ];
    }
    return [
      expr[0],
      ...expr
        .slice(1)
        .map((arg) => substituteScopeInExpr(arg as JsonExpr, scope)),
    ];
  }
  if (typeof expr === "object" && expr !== null) {
    const out: Record<string, JsonExpr> = {};
    for (const [k, v] of Object.entries(expr)) {
      out[k] = substituteScopeInExpr(v as JsonExpr, scope);
    }
    return out;
  }
  return expr;
};

const substituteScopeInGoal = (
  goal: JsonExpr,
  scope: Readonly<Record<string, unknown>>
): JsonExpr => {
  if (
    !Array.isArray(goal) ||
    goal.length === 0 ||
    typeof goal[0] !== "string"
  ) {
    return goal;
  }
  const head = goal[0];
  if (head === "not" && goal.length === 2) {
    return ["not", substituteScopeInGoal(goal[1] as JsonExpr, scope)];
  }
  if (head === "exists") {
    return [
      "exists",
      ...goal
        .slice(1)
        .map((sub) => substituteScopeInGoal(sub as JsonExpr, scope)),
    ];
  }
  if (head === "bind" && goal.length === 3) {
    return ["bind", goal[1], substituteScopeInExpr(goal[2] as JsonExpr, scope)];
  }
  return [
    head,
    ...goal
      .slice(1)
      .map((arg) => substituteScopeInExpr(arg as JsonExpr, scope)),
  ];
};

const extractTailQueryWithScope = (
  program: JsonExpr,
  baseEnv: Env,
  database: DatalogEngine
): {
  readonly scope: Record<string, unknown>;
  readonly tailProgram: JsonExpr;
} => {
  const scope: Record<string, unknown> = {};
  const curEnv = new Map(baseEnv);
  const specDb = database.clone();
  let node: JsonExpr = program;

  while (Array.isArray(node) && node.length > 1) {
    if (node[0] === "begin") {
      node = node.at(-1) as JsonExpr;
      continue;
    }
    if (node[0] === "let" && Array.isArray(node[1]) && node.length === 3) {
      const bindings = node[1] as readonly unknown[];
      for (const pair of bindings) {
        if (
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === "string"
        ) {
          const res = runEval(
            pair[1] as JsonExpr,
            curEnv,
            new KernelState({ db: specDb })
          );
          if (res.tag === "ok") {
            curEnv.set(pair[0], res.value);
            if (isDataVal(res.value)) {
              scope[pair[0]] = encodeWire(res.value);
            }
          }
        }
      }
      node = node[2] as JsonExpr;
      continue;
    }
    break;
  }

  const tailProgram: JsonExpr =
    Object.keys(scope).length > 0 &&
    Array.isArray(node) &&
    node.length > 1 &&
    (node[0] === "query" || node[0] === "why")
      ? [
          node[0],
          ...node
            .slice(1)
            .map((goal) => substituteScopeInGoal(goal as JsonExpr, scope)),
        ]
      : node;

  return { scope, tailProgram };
};

const explain = (
  program: JsonExpr,
  result: unknown,
  database: DatalogEngine,
  baseEnv: Env,
  skip?: string
) => {
  const { scope, tailProgram } = extractTailQueryWithScope(
    program,
    baseEnv,
    database
  );
  const answers = explainEvaluation(tailProgram, result, database, scope, skip);
  if (answers.length === 0) {
    return {};
  }
  const derivationsHtml = whyAnswerNodes(answers)
    .map((n) => renderUiToHtml(n))
    .join("");
  if (skip) {
    return { derivationsHtml };
  }
  try {
    return {
      derivationsHtml,
      planProgram: writeJsonExact(planSnapshot(database)),
    };
  } catch (error) {
    return { derivationsHtml, planError: String(error) };
  }
};

export const evaluateSourceSync = (
  request: EvaluateRequest
): EvaluateResponse => {
  const { id, incomplete, source } = request;
  const logs: string[] = [];
  let program: JsonExpr;
  try {
    program = JSON.parse(source) as JsonExpr;
  } catch (error) {
    return {
      id,
      ok: false,
      error: describeError(error),
      logs,
    };
  }

  const started = performance.now();
  const kernel = createKernel({ bindings: makeUiKernelBindings() });

  if (incomplete === true) {
    const incReport = runIncomplete(program, kernel.env, kernel.state);
    const incMs = performance.now() - started;
    if (incReport.outcome.tag === "ok") {
      const displayVal = runtimeValToDisplay(incReport.outcome.value);
      return {
        holeReport: incReport,
        ...explain(
          program,
          displayVal,
          kernel.state.db,
          kernel.env,
          incReport.complete
            ? undefined
            : "Complete the holes before requesting an explanation."
        ),
        id,
        logs,
        ms: incMs,
        ok: true,
        value: formatValue(displayVal),
      };
    }
    return {
      id,
      ok: false,
      error: describeOutcomeError(incReport.outcome),
      logs,
      ms: incMs,
    };
  }

  const outcome = kernel.eval(program);
  const ms = performance.now() - started;
  if (outcome.tag === "ok") {
    try {
      const displayVal = runtimeValToDisplay(outcome.value);
      return {
        id,
        ok: true,
        value: formatValue(displayVal),
        logs,
        ms,
        ...explain(program, displayVal, kernel.state.db, kernel.env),
      };
    } catch (error) {
      return { id, ok: false, error: describeError(error), logs, ms };
    }
  }
  return {
    id,
    ok: false,
    error: describeOutcomeError(outcome),
    logs,
    ms,
  };
};

export const evaluateSource = (
  request: EvaluateRequest
): Promise<EvaluateResponse> => Promise.resolve(evaluateSourceSync(request));
