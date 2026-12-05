// Generated from specs/site-runtime/evaluate.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/site-runtime/src/evaluate.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { NotJson } from "@lionlang/core/numbers/exact";
import { Cause, Console, Effect, Exit, Scheduler } from "effect";
import { overflowCharCount, shouldRenderInline, shouldTruncateOutput } from "./evaluate-kernel.ts";

export interface EvaluateRequest {
  readonly id: number;
  readonly source: string;
}

export type EvaluateResponse = | {
      readonly id: number;
      readonly ok: true;
      readonly value: string;
      readonly logs: readonly string[];
      readonly ms: number;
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

const raw = JSON as {
  readonly isRawJSON?: (value: unknown) => boolean;
  readonly rawJSON?: (text: string) => unknown;
};

const truncate = (text: string) =>
  shouldTruncateOutput(text.length, MAX_OUTPUT_LENGTH) ? `${text.slice(0, MAX_OUTPUT_LENGTH)}\n… (${overflowCharCount(text.length, MAX_OUTPUT_LENGTH)} more characters)` : text;

const replacer = (_key: string, value: unknown) => {
  if ((typeof value) === "function") {
    {
      return FUNCTION_MARKER;
    }
  }
  return value === undefined ? null : value;
};

const showFunctions = (json: string) =>
  json.replaceAll(JSON.stringify(FUNCTION_MARKER), "<function>");

const stringify = (value: unknown) => {
  const json = JSON.stringify(value, replacer);
  return json === undefined ? undefined : showFunctions(json);
};

const digits = (_key: string, value: unknown, context?: { source?: string }) =>
  (((typeof value) === "number") && (context?.source !== undefined)) && (raw.rawJSON !== undefined) ? raw.rawJSON(context.source) : value;

const pretty = (value: unknown, indent: string = "\"\""): string => {
  const compact = JSON.stringify(value);
  if ((((value === null) || ((typeof value) !== "object")) || ((raw.isRawJSON !== undefined) && (raw.isRawJSON(value) === true))) || shouldRenderInline(indent.length, compact.length, INLINE_WIDTH)) {
    {
      return compact;
    }
  }
  const inner = `${indent}  `;
  const lines = Array.isArray(value) ? value.map(((item) => inner + pretty(item, inner))) : (Object.entries(value)).map(((__p0) => {
  const key = __p0[0];
  const item = __p0[1];
  return `${inner}${JSON.stringify(key)}: ${pretty(item, inner)}`;
}));
  const __d0 = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  const open = __d0[0];
  const close = __d0[1];
  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
};

export const formatValue = (value: unknown): string => {
  if ((typeof value) === "function") {
    {
      return "<function>";
    }
  }
  if (value === undefined) {
    {
      return "undefined";
    }
  }
  try {
    {
      const json = JSON.stringify(value, replacer);
      if (json === undefined) {
        {
          return String(value);
        }
      }
      return truncate(showFunctions((json.length <= COMPACT_LENGTH ? json : pretty(JSON.parse(json, (digits as Parameters<typeof JSON.parse>[1]))))));
    }
  } catch (error) {
    {
      if (error instanceof NotJson) {
        {
          throw error;
        }
      }
      return truncate(String(value));
    }
  }
};

const hasTag = (error: unknown, tag: string): error is Record<string, unknown> =>
  ((((typeof error) === "object") && (error !== null)) && ("_tag" in error)) && (error._tag === tag);

export const describeError = (error: unknown): string => {
  if (hasTag(error, "InvalidFunctionCallError")) {
    {
      return `InvalidFunctionCallError: ${stringify(error.expression)} is not a valid call. The first element must be a special form or evaluate to a function.`;
    }
  }
  if (error instanceof Error) {
    {
      const name = hasTag(error, "SchemaError") ? "SchemaError" : error.name;
      return `${name}: ${error.message}`;
    }
  }
  return String(error);
};

const makeConsole = (logs: string[]): Console.Console => {
  const write = (...args: readonly unknown[]) => {
  if (logs.length < MAX_LOG_LINES) {
    {
      logs.push((args.map(((arg) => (typeof arg) === "string" ? arg : formatValue(arg)))).join(" "));
    }
  }
};
  const ignore = () => undefined;
  return { "assert": ((condition, args) => {
  if (!(condition)) {
    {
      write(...(args));
    }
  }
}), "clear": ignore, "count": ignore, "countReset": ignore, "debug": write, "dir": write, "dirxml": write, "error": write, "group": write, "groupCollapsed": write, "groupEnd": ignore, "info": write, "log": write, "table": write, "time": ignore, "timeEnd": ignore, "timeLog": ignore, "trace": write, "warn": write };
};

export const evaluateSource = async (__p0: EvaluateRequest): Promise<EvaluateResponse> => {
  const id = __p0.id;
  const source = __p0.source;
  const logs = [] as string[];
  const started = performance.now();
  const read = await Effect.runPromiseExit(readJson(source));
  if (Exit.isFailure(read)) {
    {
      return { id, "ok": false, "error": describeError(Cause.squash(read.cause)), logs };
    }
  }
  const program = read.value;
  const exit = await Effect.runPromiseExit((run(program, stdlib)).pipe(Effect.provideService(Console.Console, makeConsole(logs)), Effect.provideService(Scheduler.PreventSchedulerYield, true)));
  const ms = performance.now() - started;
  if (Exit.isSuccess(exit)) {
    {
      try {
        {
          return { id, "ok": true, "value": formatValue(exit.value), logs, ms };
        }
      } catch (error) {
        {
          return { id, "ok": false, "error": describeError(error), logs, ms };
        }
      }
    }
  }
  return { id, "ok": false, "error": describeError(Cause.squash(exit.cause)), logs, ms };
};
