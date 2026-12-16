import { readFileSync } from "node:fs";
import { evalLionSync, stdlib } from "@lionlang/core";
import { Effect } from "effect";
import { definitionsForSpec } from "../../../packages/metrics/src/extract-ts-barrel.ts";

// Only for the trusted, pinned local corpus. Load the same source dependencies
// as extraction, then bind local function names to the actual module exports.
function imports(spec, seen) {
  const result = [];
  for (const { lionAliases, fromSpec } of spec.imports ?? []) {
    for (const [key, value] of Object.entries(lionAliases ?? {})) {
      result.push(["define", key, value]);
    }
    if (fromSpec && !seen.has(fromSpec)) {
      seen.add(fromSpec);
      const dep = JSON.parse(readFileSync(fromSpec, "utf8"));
      result.push(...imports(dep, seen), ...definitionsForSpec(dep));
    }
  }
  return result;
}
// Exact conversion for the concrete numeric interfaces in this corpus.
// Refuse loss of precision at either boundary.
function integer(n) {
  if (typeof n === "bigint") {
    return n;
  }
  if (!Number.isSafeInteger(n)) {
    throw new RangeError("Inexact argument");
  }
  return BigInt(n);
}
function pack(type, x) {
  if (type === "bigint") {
    return integer(x);
  }
  if (type === "Rational") {
    return { n: integer(x.n), d: integer(x.d) };
  }
  return x;
}
function unpack(value) {
  if (typeof value === "bigint") {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) {
      throw new RangeError("Inexact result");
    }
    return n;
  }
  if (
    value &&
    typeof value === "object" &&
    Object.values(value).some((v) => typeof v === "bigint")
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, unpack(v)])
    );
  }
  return value;
}
// These switches reproduce the original attempt and isolate each repair.
// Bit 1 selects the declared null convention, bit 2 the synchronous
// Boolean callback interface used by the generated certificate checks.
export function ask(spec, goal, functions, mode = 3) {
  const calls = [],
    environment = { ...stdlib };
  const inputs = definitionsForSpec(spec);
  const missing = [],
    setup = [];
  let started = false;
  environment["emitted/start"] = () => {
    started = true;
    return true;
  };
  const declarations = new Map(
    spec.functions.filter((f) => !f.runtimeOnly).map((f) => [f.name, f])
  );
  for (const d of inputs) {
    const name = d[1];
    if (!(functions && declarations.has(name)) || d[2]?.[0] !== "lambda") {
      continue;
    }
    if (
      !Object.hasOwn(functions, name) ||
      typeof functions[name] !== "function"
    ) {
      missing.push(name);
      continue;
    }
    const fn = functions[name],
      key = `emitted/${name}`;
    if (Object.hasOwn(environment, key)) {
      throw new Error("Duplicate binding");
    }
    environment[key] = (...args) => {
      const { params, nullAsUndefined } = declarations.get(name);
      const optional = Boolean(mode & 1 && nullAsUndefined);
      const mapped = args.map((v, i) => {
        const type = params[i]?.[1];
        if (optional && v === null) {
          return undefined;
        }
        if (
          mode & 2 &&
          typeof v === "function" &&
          type?.includes("=> boolean")
        ) {
          return (...xs) => {
            const reply = v(...xs);
            const value = Effect.isEffect(reply)
              ? Effect.runSync(reply)
              : reply;
            if (typeof value !== "boolean") {
              throw new TypeError("Expected a Boolean reply");
            }
            return value;
          };
        }
        return pack(type, v);
      });
      const answer = fn(...mapped);
      const value = optional && answer === undefined ? null : unpack(answer);
      (started ? calls : setup).push(name);
      return value;
    };
    d[2] = key;
  }
  const program = [
    "begin",
    ...imports(spec, new Set()),
    ...inputs,
    ["emitted/start"],
    goal,
  ];
  try {
    const value = evalLionSync(program, { environment });
    return {
      result: typeof value === "boolean" ? String(value) : "other",
      calls,
      setup,
      missing,
    };
  } catch (error) {
    return { result: "error", calls, setup, missing, reason: error.name };
  }
}
