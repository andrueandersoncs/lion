// A closed interpreter for the terms in the compiler definition. It assumes
// trusted input and the same primitive host operations as its generated code.
const equal = (a, b) => a === b;
const length = (a) => a.length;
const slice = (a, i, j) => a.slice(i, j);
const less = (a, b) => a < b;
const includes = (a, b) => a.includes(b);
const ops = {
  "=": equal,
  "value/equals?": equal,
  "value/array?": Array.isArray,
  "value/boolean?": (a) => typeof a === "boolean",
  "value/string?": (a) => typeof a === "string",
  "value/integer?": Number.isInteger,
  "value/number?": (a) => typeof a === "number",
  "value/object?": (a) =>
    typeof a === "object" && a !== null && !Array.isArray(a),
  "value/null?": (a) => a === null,
  "value/undefined?": (a) => a === undefined,
  not: (a) => !a,
  "number/absolute": Math.abs,
  "number/fromString": Number,
  "number/toString": String,
  "number/add": (a, b) => a + b,
  "number/subtract": (a, b) => a - b,
  "number/greaterThan": (a, b) => a > b,
  "number/greaterThanOrEqualTo": (a, b) => a >= b,
  "number/lessThan": less,
  "number/lessThanOrEqualTo": (a, b) => a <= b,
  "string/lessThan": less,
  "string/chars": (s) => Array.from(s),
  "string/concat": (...xs) => xs.map(String).join(""),
  "string/join": (xs, s) => xs.join(s),
  "string/length": length,
  "string/slice": slice,
  "string/includes": includes,
  "string/indexOf": (s, b) => s.indexOf(b),
  "string/startsWith": (s, b) => s.startsWith(b),
  "string/endsWith": (s, b) => s.endsWith(b),
  "string/toLowerCase": (s) => s.toLowerCase(),
  "string/toUpperCase": (s) => s.toUpperCase(),
  "string/replaceAll": (s, a, b) => s.replaceAll(a, b),
  "object/json-stringify": (x) => JSON.stringify(x),
  "object/get": (x, k, d) => (Object.hasOwn(x, k) ? x[k] : d),
  "object/set": (x, k, v) => ({ ...x, [k]: v }),
  "object/remove": (x, k) => {
    const y = { ...x };
    delete y[k];
    return y;
  },
  "object/has?": Object.hasOwn,
  "object/entries": Object.entries,
  "object/values": Object.values,
  "array/at": (x, i, ...d) => (d.length ? (x.at(i) ?? d[0]) : x.at(i)),
  "array/length": length,
  "array/slice": slice,
  "array/includes?": includes,
  "array/make": (...xs) => xs,
  "array/concat": (...xs) => xs.flat(),
  "array/map": (x, f) => x.map(f),
  "array/flat-map": (x, f) => x.flatMap(f),
  "array/reduce": (x, z, f) => x.reduce(f, z),
  "array/filter": (x, f) => x.filter(f),
  "array/some?": (x, f) => x.some(f),
  "array/every?": (x, f) => x.every(f),
  "array/sort": (x, f) =>
    x.toSorted((a, b) => (f(a, b) ? -1 : f(b, a) ? 1 : 0)),
  "func/raise": (x) => {
    throw new Error(x);
  },
};
export const primitives = Object.keys(ops);
export function interpret(spec) {
  const definitions = Object.create(null),
    globals = Object.create(null);
  for (const { name, value } of spec.constants ?? []) {
    globals[name] = value;
  }
  function evaluate(term, frame, empty) {
    let nil = empty;
    let t = term,
      env = frame;
    const read = (x) => evaluate(x, env, nil);
    for (;;) {
      if (!Array.isArray(t)) {
        if (t === null) {
          return nil;
        }
        if (typeof t === "string" && t in env) {
          return env[t];
        }
        if (t && typeof t === "object") {
          return Object.fromEntries(
            Object.entries(t).map(([k, v]) => [k, read(v)])
          );
        }
        return t;
      }
      const [op, ...args] = t;
      switch (op) {
        case "quote":
          return args[0];
        case "lambda": {
          const scope = env,
            literal = nil;
          return (...xs) =>
            evaluate(args[1], bind(scope, args[0], xs), literal);
        }
        case "and":
          return args.every(read);
        case "or":
          return args.some(read);
        case "begin": {
          env = Object.create(env);
          for (const [head, key, init] of args.slice(0, -1)) {
            if (head !== "define") {
              throw new Error(head);
            }
            env[key] = read(init);
          }
          t = args.at(-1);
          break;
        }
        case "cond": {
          const clause = args.find(([test]) => test === "else" || read(test));
          if (!clause) {
            throw new Error("No branch");
          }
          t = clause[1];
          break;
        }
        default: {
          const values = args.map(read);
          if (Object.hasOwn(ops, op)) {
            return ops[op](...values);
          }
          const f = definitions[op];
          if (!f) {
            throw new Error(`Unknown operation ${op}`);
          }
          env = bind(globals, f.parameters, values);
          nil = f.nil;
          t = f.body;
        }
      }
    }
  }
  function bind(outer, keys, values) {
    const result = Object.create(outer);
    keys.forEach((k, i) => {
      result[k] = values[i];
    });
    return result;
  }
  const exported = Object.create(null);
  for (const { name, params, body, nullAsUndefined } of spec.functions) {
    const parameters = params.map(([k]) => k);
    const nil = nullAsUndefined ? undefined : null;
    definitions[name] = { parameters, body, nil };
    exported[name] = (...values) =>
      evaluate(body, bind(globals, parameters, values), nil);
  }
  return exported;
}
