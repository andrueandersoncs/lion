import { writeJson } from "@lionlang/core";
import {
  type IncompleteEvalOptions,
  type IncompleteEvalReport,
  readJson,
  run,
  runIncomplete,
} from "@lionlang/core/evaluation";
import { LogicDatabase } from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { NotJson } from "@lionlang/core/numbers";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import {
  explainEvaluation,
  planSnapshot,
  whyAnswerNodes,
} from "@lionlang/ui/why-answers";
import { formatLionValue } from "@lionlang/ui/worker-rpc";
import { Cause, Console, Effect, Exit, Scheduler } from "effect";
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

const MAX_LOG_LINES = 50;

const COMPACT_LENGTH = 60;

const INLINE_WIDTH = 64;

const FUNCTION_MARKER = "\u0000function\u0000";

const truncate = (text: string) =>
  shouldTruncateOutput(text.length, MAX_OUTPUT_LENGTH)
    ? `${text.slice(0, MAX_OUTPUT_LENGTH)}\n… (${overflowCharCount(text.length, MAX_OUTPUT_LENGTH)} more characters)`
    : text;

const replacer = (_key: string, value: unknown) => {
  if (typeof value === "function") {
    return FUNCTION_MARKER;
  }
  return value === undefined ? null : value;
};

const showFunctions = (json: string) =>
  json.replaceAll(JSON.stringify(FUNCTION_MARKER), "<function>");

const stringify = (value: unknown) => {
  const json = JSON.stringify(value, replacer);
  return json === undefined ? undefined : showFunctions(json);
};

export const formatValue = (value: unknown): string => {
  try {
    return formatLionValue(value, {
      compactLength: COMPACT_LENGTH,
      inlineWidth: INLINE_WIDTH,
      maxLength: MAX_OUTPUT_LENGTH,
    });
  } catch (error) {
    if (error instanceof NotJson) {
      throw error;
    }
    return truncate(String(value));
  }
};

const hasTag = (
  error: unknown,
  tag: string
): error is Record<string, unknown> =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  error._tag === tag;

export const describeError = (error: unknown): string => {
  if (hasTag(error, "InvalidFunctionCallError")) {
    return `InvalidFunctionCallError: ${stringify(error.expression)} is not a valid call. The first element must be a special form or evaluate to a function.`;
  }
  if (error instanceof Error) {
    const name = hasTag(error, "SchemaError") ? "SchemaError" : error.name;
    return `${name}: ${error.message}`;
  }
  return String(error);
};

const makeConsole = (logs: string[]): Console.Console => {
  const write = (...args: readonly unknown[]) => {
    if (logs.length < MAX_LOG_LINES) {
      logs.push(
        args
          .map((arg) => (typeof arg === "string" ? arg : formatValue(arg)))
          .join(" ")
      );
    }
  };
  const ignore = () => undefined;
  return {
    assert: (condition, args) => {
      if (!condition) {
        write(...args);
      }
    },
    clear: ignore,
    count: ignore,
    countReset: ignore,
    debug: write,
    dir: write,
    dirxml: write,
    error: write,
    group: write,
    groupCollapsed: write,
    groupEnd: ignore,
    info: write,
    log: write,
    table: write,
    time: ignore,
    timeEnd: ignore,
    timeLog: ignore,
    trace: write,
    warn: write,
  };
};

const explain = async (
  program: unknown,
  result: unknown,
  database: LogicDatabase,
  scope: Record<string, unknown>,
  skip?: string
) => {
  const answers = await Effect.runPromise(
    explainEvaluation(program, result, database, scope, skip)
  );
  if (!answers.length) {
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
      planProgram: Effect.runSync(writeJson(planSnapshot(database))),
    };
  } catch (e) {
    return { derivationsHtml, planError: String(e) };
  }
};

export const evaluateSource = async (
  __p0: EvaluateRequest
): Promise<EvaluateResponse> => {
  const id = __p0.id;
  const source = __p0.source;
  const logs = [] as string[];
  const started = performance.now();
  const read = await Effect.runPromiseExit(readJson(source));
  if (Exit.isFailure(read)) {
    return {
      id,
      ok: false,
      error: describeError(Cause.squash(read.cause)),
      logs,
    };
  }
  const program = read.value;
  const database = new LogicDatabase();
  let scope: Record<string, unknown> = stdlib;
  const onTopEnvironment: NonNullable<
    IncompleteEvalOptions["onTopEnvironment"]
  > = (top) => {
    scope = Object.fromEntries(top.bindings);
  };
  const capture = { database, onTopEnvironment };
  if (__p0.incomplete === true) {
    const incReport = await Effect.runPromise(
      runIncomplete(program, stdlib, capture).pipe(
        Effect.provideService(Console.Console, makeConsole(logs)),
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    );
    const incMs = performance.now() - started;
    return {
      holeReport: incReport,
      ...(await explain(
        program,
        incReport.partialResult,
        database,
        scope,
        incReport.complete
          ? undefined
          : "Complete the holes before requesting an explanation."
      )),
      id,
      logs,
      ms: incMs,
      ok: true,
      value: formatValue(incReport.partialResult),
    };
  }
  const exit = await Effect.runPromiseExit(
    run(program, stdlib, capture).pipe(
      Effect.provideService(Console.Console, makeConsole(logs)),
      Effect.provideService(Scheduler.PreventSchedulerYield, true)
    )
  );
  const ms = performance.now() - started;
  if (Exit.isSuccess(exit)) {
    try {
      return {
        id,
        ok: true,
        value: formatValue(exit.value),
        logs,
        ms,
        ...(await explain(program, exit.value, database, scope)),
      };
    } catch (error) {
      return { id, ok: false, error: describeError(error), logs, ms };
    }
  }
  return {
    id,
    ok: false,
    error: describeError(Cause.squash(exit.cause)),
    logs,
    ms,
  };
};
