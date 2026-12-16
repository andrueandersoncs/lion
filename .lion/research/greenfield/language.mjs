// Finite experiments only. All domain operations live in JSON, including the interpreter for plans.
import { readFileSync } from "node:fs";

const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
export const library = read("./library.json");
const requireThat = (condition, message) => {
  if (!condition) {
    throw new TypeError(message);
  }
};
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const name = (x) => typeof x === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(x);
const list = (xs) => {
  requireThat(Array.isArray(xs), "Expected list");
  return xs;
};
const integer = (n) => {
  requireThat(Number.isSafeInteger(n), "Expected safe integer");
  return n;
};
const bool = (x) => {
  requireThat(typeof x === "boolean", "Expected Boolean");
  return x;
};
const keys = (x) => {
  requireThat(record(x), "Expected record");
  return Object.keys(x).sort();
};
const get = (x, k) => {
  requireThat(
    (Array.isArray(x)
      ? Number.isSafeInteger(k)
      : record(x) && typeof k === "string") && Object.hasOwn(x, k),
    `Missing or invalid key ${String(k)}`
  );
  return x[k];
};

// Canonicalize only at a data boundary. In particular a function is never a comparable datum.
function data(x) {
  if (Array.isArray(x)) {
    return x.map(data);
  }
  if (record(x)) {
    return Object.fromEntries(keys(x).map((k) => [k, data(x[k])]));
  }
  return x === null || typeof x === "boolean" || typeof x === "string"
    ? x
    : integer(x);
}
function apply(f, args) {
  requireThat(typeof f === "function", "Expected function");
  return f(...args);
}
const operations = {
  "=": (x, y) => JSON.stringify(data(x)) === JSON.stringify(data(y)),
  "+": (x, y) => integer(integer(x) + integer(y)),
  "<": (x, y) =>
    typeof x === "string" && typeof y === "string"
      ? x < y
      : integer(x) < integer(y),
  keys,
  get,
  list: (...xs) => xs,
  concat: (xs, ys) => list(xs).concat(list(ys)),
  range: (n) => {
    requireThat(integer(n) >= 0, "Expected natural number");
    return Array.from(new Array(n), (_, i) => i);
  },
  fold: (xs, z, f) => {
    requireThat(typeof f === "function", "Expected function");
    return list(xs).reduce((a, x) => apply(f, [a, x]), z);
  },
};

// Two surface conveniences. Expose the expanded program for measurement and replay.
export function expand(x) {
  if (record(x)) {
    return Object.fromEntries(
      Object.entries(x).map(([k, v]) => [k, expand(v)])
    );
  }
  if (typeof x === "string" && x.startsWith("$") && !x.startsWith("$$")) {
    const [root, ...path] = x.split(".");
    requireThat(name(root.slice(1)) && path.every(name), "Invalid reference");
    return path.reduce((v, k) => ["get", v, k], root);
  }
  if (!Array.isArray(x)) {
    return x;
  }
  const [op, ...args] = x;
  if (op === "let") {
    requireThat(args.length >= 2, "Missing binding or body");
    return args.slice(0, -1).reduceRight(
      (body, b) => {
        requireThat(list(b).length === 2 && name(b[0]), "Invalid binding");
        return [["fn", [b[0]], body], expand(b[1])];
      },
      expand(args.at(-1))
    );
  }
  if (op === "fn") {
    const [params, body] = args;
    requireThat(
      args.length === 2 &&
        list(params).every(name) &&
        new Set(params).size === params.length,
      "Invalid parameters"
    );
    return [op, params, expand(body)];
  }
  requireThat(x.length > 0, "Empty expression");
  return x.map(expand);
}

export function evaluate(
  expression,
  inputs = {},
  { bindings = library, budget = Number.POSITIVE_INFINITY } = {}
) {
  requireThat(
    record(inputs) && Object.keys(inputs).every(name),
    "Expected named inputs"
  );
  requireThat(
    budget === Number.POSITIVE_INFINITY || integer(budget) >= 0,
    "Invalid work allowance"
  );
  const program = expand(
    bindings.length ? ["let", ...bindings, expression] : expression
  );
  let work = 0;
  const stopped = Symbol("Work allowance exhausted");
  function ev(x, env) {
    if (work === budget) {
      throw stopped;
    }
    work++;
    if (typeof x === "string" && x.startsWith("$")) {
      if (x.startsWith("$$")) {
        return x.slice(1);
      }
      const k = x.slice(1);
      requireThat(env.has(k), `Unbound ${k}`);
      return env.get(k);
    }
    if (record(x)) {
      return Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, ev(v, env)])
      );
    }
    if (!Array.isArray(x)) {
      return typeof x === "number" ? integer(x) : x;
    }
    const [op, ...args] = x;
    if (op === "fn") {
      return (...values) => {
        const [params, body] = args;
        requireThat(params.length === values.length, "Wrong argument count");
        const local = new Map(env);
        params.forEach((k, i) => {
          local.set(k, values[i]);
        });
        return ev(body, local);
      };
    }
    if (op === "if") {
      requireThat(args.length === 3, "Expected three operands");
      return ev(args[bool(ev(args[0], env)) ? 1 : 2], env);
    }
    let f;
    if (typeof op === "string" && Object.hasOwn(operations, op)) {
      f = operations[op];
      requireThat(
        op === "list" || f.length === args.length,
        `Wrong argument count for ${op}`
      );
    } else {
      f = ev(op, env);
    }
    return apply(
      f,
      args.map((v) => ev(v, env))
    );
  }
  try {
    const value = data(ev(program, new Map(Object.entries(data(inputs)))));
    return { status: "complete", value, work };
  } catch (e) {
    if (e === stopped) {
      return { status: "open", work };
    }
    throw e;
  }
}

const loaded = new Map();
export function program(name) {
  requireThat(/^[a-z]+$/.test(name), "Invalid program name");
  if (!loaded.has(name)) {
    loaded.set(name, read(`./programs/${name}.json`));
  }
  return loaded.get(name);
}
export const run = (name, inputs) => evaluate(program(name), inputs).value;

if (import.meta.main) {
  const [path, input, limit] = Bun.argv.slice(2);
  const json = (p) => JSON.parse(readFileSync(p, "utf8"));
  console.log(
    JSON.stringify(
      evaluate(json(path), input ? json(input) : {}, {
        budget: limit === undefined ? Number.POSITIVE_INFINITY : Number(limit),
      }),
      null,
      2
    )
  );
}
