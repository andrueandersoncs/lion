import { run } from "@lionlang/core/evaluation/evaluate";
import {
  type IncompleteEvalReport,
  runIncomplete,
} from "@lionlang/core/evaluation/incomplete";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { NotJson } from "@lionlang/core/numbers/exact";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import {
  whyAnswerNodes,
  whyAnswersOf,
  whyProgram,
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

/** The derivation view of each answer of the program's last query, as HTML: the same ui/why view the REPL and Mission Control show. Empty when the program does not end in a query `why` can be asked about. */
const explainAnswersHtml = async (program: unknown): Promise<string> => {
  const asking = whyProgram(program);
  if (asking === undefined) {
    return "";
  }
  const exit = await Effect.runPromiseExit(
    run(asking, stdlib).pipe(
      Effect.provideService(Console.Console, makeConsole([] as string[])),
      Effect.provideService(Scheduler.PreventSchedulerYield, true)
    )
  );
  return Exit.isSuccess(exit)
    ? whyAnswerNodes(whyAnswersOf(exit.value))
        .map((node) => renderUiToHtml(node))
        .join("")
    : "";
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
  if (__p0.incomplete === true) {
    const incReport = await Effect.runPromise(
      runIncomplete(program, stdlib).pipe(
        Effect.provideService(Console.Console, makeConsole(logs)),
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    );
    const incMs = performance.now() - started;
    return {
      holeReport: incReport,
      id,
      logs,
      ms: incMs,
      ok: true,
      value: formatValue(incReport.partialResult),
    };
  }
  const exit = await Effect.runPromiseExit(
    run(program, stdlib).pipe(
      Effect.provideService(Console.Console, makeConsole(logs)),
      Effect.provideService(Scheduler.PreventSchedulerYield, true)
    )
  );
  const ms = performance.now() - started;
  if (Exit.isSuccess(exit)) {
    const derivationsHtml = await explainAnswersHtml(program);
    try {
      return {
        id,
        ok: true,
        value: formatValue(exit.value),
        logs,
        ms,
        ...(derivationsHtml === "" ? {} : { derivationsHtml }),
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
