/**
 * Lion standard library `object/*` record manipulation, JSON parsing/stringifying, and object-store helpers.
 */

import { Effect, flow, Record, Schema } from "effect";
import {
  type ArithmeticError,
  asNamedString,
  atLeast,
  KeyNotFoundError,
  type LogicError,
  logicError,
  missingKeyMsg,
  takes,
} from "@/errors/evaluation";
import { readJson, stringifyLionJson } from "@/evaluation/reading";
import { show as written } from "@/logic/terms";
import { combining, over, overEffect } from "@/modules/lib/shared";
import { RecordKeySchema } from "@/schemas/lion-expression";

type ObjectModuleError =
  | IndexOutOfBoundsError
  | KeyNotFoundError
  | (Error & { readonly _tag: string; readonly [key: string]: unknown });

type Method = (...args: unknown[]) => unknown;

const methodPathMsg = (path: string, detail: string): string =>
  `Not a method at "${path}": ${detail}.`;

const show = (value: unknown) => {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

const failObjError = (
  tag: string,
  fields: Record<string, unknown>,
  message: string
): Effect.Effect<never, ObjectModuleError> =>
  Effect.fail(
    Object.assign(new Error(message), {
      _tag: tag,
      name: tag,
      ...fields,
    }) as ObjectModuleError
  );

const notAnObject = (actual: unknown) =>
  failObjError(
    "NotAnObjectError",
    { actual },
    `Expected an object, but found ${show(actual)}.`
  );

const nonString = (value: unknown): string =>
  asNamedString(value) ?? `${show(value)}.`;

const invalidKey = (key: unknown) =>
  failObjError(
    "InvalidKeyError",
    { key },
    `A key must be a string, but found ${nonString(key)}`
  );

const invalidPath = (path: unknown) =>
  failObjError(
    "InvalidPathError",
    { path },
    `A path must be a string such as "a.b.0", but found ${nonString(path)}`
  );

const pathTraversal = (path: string, key: string, current: unknown) =>
  failObjError(
    "PathTraversalError",
    { current, key, path },
    missingKeyMsg(key, `${" in "}${show(current)}${' (path "'}${path}${'")'}`)
  );

const isNumericKey = (key: string): boolean => NUMERIC_KEY_REGEX.test(key);

const getValueAtKey = (current: unknown, key: string): unknown => {
  if (Array.isArray(current) && isNumericKey(key)) {
    return current[Number.parseInt(key, 10)];
  }
  return (current as Record<string, unknown>)[key];
};

const validateKeyExists = (
  current: unknown,
  key: string
): Effect.Effect<void, ObjectModuleError> => {
  if (!Array.isArray(current) && isNumericKey(key)) {
    return failObjError(
      "NotAnArrayError",
      { actual: current },
      `A numeric path segment needs a list, but found ${show(current)}.`
    );
  }
  const index = isNumericKey(key) ? Number.parseInt(key, 10) : -1;
  if (Array.isArray(current) && index >= 0) {
    return index >= current.length
      ? Effect.fail(
          new IndexOutOfBoundsError({ index, length: current.length })
        )
      : Effect.void;
  }
  return key in (current as object)
    ? Effect.void
    : Effect.fail(new KeyNotFoundError({ key, record: current }));
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

/** Follows every key of a path but the last, through objects. The last key names a method, which can belong to any value but null. */
const traversePath = (obj: unknown, path: string, keys: readonly string[]) => {
  let current: unknown = obj;
  for (const key of keys.slice(0, -1)) {
    if (!(isObject(current) && key in current)) {
      return pathTraversal(path, key, current);
    }
    current = getValueAtKey(current, key);
  }
  return Effect.succeed(current);
};

/** Only null and undefined have no methods. */
const hasNoMethods = (value: unknown): value is null | undefined =>
  value === null || value === undefined;

/** The method under a key, with the value it belongs to. */
const methodOf = (obj: unknown, key: unknown) => {
  if (hasNoMethods(obj)) {
    return notAnObject(obj);
  }
  if (typeof key !== "string") {
    return invalidKey(key);
  }
  const method = (obj as Record<string, unknown>)[key];
  if (typeof method !== "function") {
    return failObjError(
      "NotAFunctionError",
      { actual: method, key: key as string },
      methodPathMsg(key as string, show(method))
    );
  }
  return Effect.succeed([method as Method, obj] as const);
};

/** The method at the end of a dot path, with the value it belongs to. */
const methodAt = (
  obj: unknown,
  path: unknown
): Effect.Effect<readonly [Method, unknown], ObjectModuleError> => {
  if (hasNoMethods(obj)) {
    return notAnObject(obj);
  }
  if (typeof path !== "string") {
    return invalidPath(path);
  }
  const keys = path.split(".");
  return Effect.flatMap(
    traversePath(obj, path, keys),
    (target): Effect.Effect<readonly [Method, unknown], ObjectModuleError> => {
      const methodKey = keys.at(-1) ?? "";
      if (methodKey === "") {
        return failObjError(
          "EmptyPathError",
          { path },
          methodPathMsg(path, "empty path")
        );
      }
      if (hasNoMethods(target)) {
        return notAnObject(target);
      }
      const method = (target as Record<string, unknown>)[methodKey];
      if (typeof method !== "function") {
        return failObjError(
          "MethodNotFoundError",
          { actual: method, methodKey, path },
          methodPathMsg(path, `${methodKey} is ${show(method)}`)
        );
      }
      return Effect.succeed([method as Method, target] as const);
    }
  );
};

const bound = ([method, target]: readonly [Method, unknown]) =>
  method.bind(target);

const applied =
  (args: readonly unknown[]) =>
  ([method, target]: readonly [Method, unknown]) =>
    method.apply(target, args as unknown[]);

export class IndexOutOfBoundsError extends Schema.TaggedError<IndexOutOfBoundsError>()(
  "IndexOutOfBoundsError",
  {
    index: Schema.Number,
    length: Schema.Number,
  }
) {
  override get message() {
    return `Index ${this.index} is outside a list of length ${this.length}.`;
  }
}

const Entries = Schema.Record(Schema.String, Schema.Unknown);

const NUMERIC_KEY_REGEX = /^\d+$/;

export const module = {
  symbol: Symbol("object"),
  get: takes(
    [2, 3],
    (
      obj: unknown,
      key: unknown,
      ...missing: unknown[]
    ): Effect.Effect<unknown, ObjectModuleError> => {
      if (!isObject(obj)) {
        return notAnObject(obj);
      }
      if (typeof key !== "string") {
        return invalidKey(key);
      }
      if (Object.hasOwn(obj, key)) {
        return Effect.succeed((obj as Record<string, unknown>)[key]);
      }
      return missing.length > 0
        ? Effect.succeed(missing[0])
        : Effect.fail(new KeyNotFoundError({ key, record: obj }));
    }
  ),
  "has?": over([Entries, Schema.String], Object.hasOwn),
  "get-path": takes(2, (obj: unknown, path: string) =>
    Effect.gen(function* () {
      if (!isObject(obj)) {
        return yield* notAnObject(obj);
      }
      if (typeof path !== "string") {
        return yield* invalidPath(path);
      }
      let current: unknown = obj;
      for (const key of path.split(".")) {
        if (!isObject(current)) {
          return yield* pathTraversal(path, String(key), current);
        }
        yield* validateKeyExists(current, key);
        current = getValueAtKey(current, key);
      }
      return current;
    })
  ),
  "json-stringify": takes(
    [1, 3],
    (
      value: unknown,
      replacer?: Parameters<typeof JSON.stringify>[1],
      space?: number
    ): Effect.Effect<string, ArithmeticError | LogicError> =>
      Effect.flatMap(stringifyLionJson(value, replacer, space), (text) =>
        typeof text === "string"
          ? Effect.succeed(text)
          : logicError(`${written(value)} has no JSON text.`)
      )
  ),
  "json-parse": overEffect([Schema.String], readJson),
  keys: over([Entries], Record.keys),
  values: over([Entries], Record.values),
  entries: over([Entries], Object.entries),
  fromEntries: over(
    [Schema.Array(Schema.Tuple([RecordKeySchema, Schema.Unknown]))],
    (pairs) => {
      const out: Record<string, unknown> = {};
      for (const [key, value] of pairs) {
        out[key] = value;
      }
      return out;
    }
  ),
  merge: combining(
    Entries,
    (records) => {
      const out: Record<string, unknown> = {};
      for (const record of records) {
        for (const [key, value] of Object.entries(record)) {
          if (key !== "__proto__") {
            out[key] = value;
          }
        }
      }
      return Effect.succeed(out);
    },
    atLeast(0)
  ),
  set: over([Entries, RecordKeySchema, Schema.Unknown], (record, key, value) =>
    Record.set(record, key, value)
  ),
  remove: over([Entries, RecordKeySchema], (record, key) =>
    Record.remove(record, key)
  ),
  "new": takes(atLeast(1), (classRef: unknown, ...args: unknown[]) =>
    typeof classRef === "function"
      ? Effect.succeed(
          new (classRef as new (...args: unknown[]) => unknown)(
            ...(args as unknown[])
          )
        )
      : failObjError(
          "NotAConstructorError",
          { actual: classRef },
          `Expected a class to construct, but found ${show(classRef)}.`
        )
  ),
  "get-method": takes(2, flow(methodOf, Effect.map(bound))),
  "call-method": takes(
    atLeast(2),
    (obj: unknown, key: unknown, ...args: unknown[]) =>
      Effect.map(methodOf(obj, key), applied(args))
  ),
  "get-method-path": takes(2, flow(methodAt, Effect.map(bound))),
  "call-method-path": takes(
    atLeast(2),
    (obj: unknown, path: unknown, ...args: unknown[]) =>
      Effect.map(methodAt(obj, path), applied(args))
  ),
};
