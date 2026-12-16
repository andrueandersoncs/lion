// GF.DUAL. Closed value calls only. A stateful callback supplies a reply
// *per occurrence*, so equal inputs can receive different answers.
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { evalLionSync, safeStdlib } from "@lionlang/core";
import { questions } from "./derive.mjs";
import { ask } from "./law.mjs";

export const forms = ["and", "or", "array/some?", "array/every?", "array/find"];
const find = "array/find";
const bad = (name, item) =>
  name.startsWith("array/")
    ? `${name} needs its function to give true or false, but for ${JSON.stringify(item)} it gives 42.`
    : `${name} expects goals or booleans, but found 42.`;

function expression({ name, items, fallback, lambda }) {
  if (name === "and" || name === "or") {
    return [name, ...items.map((item) => ["read", ["quote", item]])];
  }
  return [
    name,
    ["quote", items],
    lambda ? ["lambda", ["item"], ["read", "item"]] : "read",
    ...(name === find && fallback !== "absent" ? [["fallback"]] : []),
  ];
}

function observe(spec, mode) {
  const { name, items, replies, fallback, value } = spec;
  const trace = [];
  let at = 0;
  const failed = new Error("callback failure");
  const unavailable = new Error("fallback failure");
  function read(item) {
    const i = at++;
    trace.push([i, item]);
    if (replies[i] === "throw") {
      throw failed;
    }
    return replies[i] === "bad" ? 42 : replies[i];
  }
  function supply() {
    trace.push("fallback");
    if (fallback === "throw") {
      throw unavailable;
    }
    return value;
  }
  try {
    if (mode === "lion") {
      const answer = evalLionSync(expression(spec), {
        environment: { ...safeStdlib, read, fallback: supply },
      });
      return { trace, answer };
    }
    // The optional argument is evaluated before any predicate calls,
    // including when the first item will be returned.
    const other = name === find && fallback !== "absent" ? supply() : undefined;
    const result = ask(
      questions[name],
      mode === "all",
      items,
      (item, index) => {
        if (index !== at) {
          throw new Error("wrong callback index");
        }
        return read(item);
      }
    );
    if (name !== find) {
      return { trace, answer: result.truth };
    }
    if (result.index !== -1) {
      return { trace, answer: items[result.index] };
    }
    if (fallback === "absent") {
      return {
        trace,
        error: "LogicError",
        message: "array/find found no matching item.",
      };
    }
    return { trace, answer: other };
  } catch (error) {
    if (error === failed) {
      return { trace, error: "callback" };
    }
    if (error === unavailable) {
      return { trace, error: "fallback" };
    }
    if (mode === "lion" && error._tag === "LogicError") {
      return { trace, error: error._tag, message: error.message };
    }
    // The fold reports a type failure. Rendering its Lion diagnostic is a
    // separate adapter obligation, charged here to the public operation.
    if (
      mode !== "lion" &&
      error instanceof TypeError &&
      replies[at - 1] === "bad"
    ) {
      return { trace, error: "LogicError", message: bad(name, items[at - 1]) };
    }
    throw error;
  }
}

export function compare(spec) {
  const lion = observe(spec, "lion");
  const derived = observe(spec, "first");
  const all = observe(spec, "all");
  return {
    lion,
    derived,
    all,
    match: isDeepStrictEqual(lion, derived),
    switched: !isDeepStrictEqual(lion, all),
  };
}

function* cases() {
  const alphabet = [false, true, "bad", "throw"];
  for (let length = 0; length <= 3; length++) {
    for (let code = 0; code < 4 ** length; code++) {
      const replies = Array.from(
        { length },
        (_, i) => alphabet[Math.floor(code / 4 ** i) % 4]
      );
      for (const name of forms) {
        for (const lambda of [false, true]) {
          if (lambda && !name.startsWith("array/")) {
            continue;
          }
          const items = (lambda ? [null, false, null] : [0, 1, 0]).slice(
            0,
            length
          );
          const modes =
            name === find ? ["absent", "given", "throw"] : ["absent"];
          for (const fallback of modes) {
            yield { name, items, replies, fallback, value: -7, lambda };
          }
        }
      }
    }
  }
}

export async function calls() {
  const outcomes = {},
    byForm = {},
    examples = {};
  let total = 0,
    matches = 0,
    negative = 0,
    empty = 0,
    switched = 0,
    lateErrors = 0,
    traceOnly = 0;
  for (const spec of cases()) {
    const { lion, derived, all, match, switched: diff } = compare(spec);
    const kind = lion.error ?? "value";
    outcomes[kind] = (outcomes[kind] ?? 0) + 1;
    byForm[spec.name] ??= { total: 0, matches: 0, switched: 0 };
    const row = byForm[spec.name];
    row.total++;
    total++;
    if (total % 128 === 0) {
      await setImmediate();
    }
    row.matches += Number(match);
    matches += Number(match);
    negative += Number(lion.error !== undefined);
    empty += Number(!spec.items.length);
    if (!match) {
      examples.mismatch ??= { spec, lion, derived };
    }
    if (diff) {
      switched++;
      row.switched++;
      if (all.error && !lion.error) {
        lateErrors++;
        examples.lateError ??= { spec, lion, all };
      } else if (
        !(all.error || lion.error) &&
        isDeepStrictEqual(all.answer, lion.answer)
      ) {
        traceOnly++;
        examples.traceOnly ??= { spec, lion, all };
      }
    }
  }
  return {
    total,
    matches,
    mismatches: total - matches,
    negative,
    empty,
    switched,
    lateErrors,
    traceOnly,
    outcomes,
    byForm,
    examples,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await calls(), null, 2));
}
