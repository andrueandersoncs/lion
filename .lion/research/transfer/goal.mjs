import { constants } from "../orbits/language.mjs";

const names = new Map(
  Object.entries({
    "number/lessThan": "lt",
    "number/lessThanOrEqualTo": "le",
    "number/greaterThan": "gt",
    "number/greaterThanOrEqualTo": "ge",
    "number/min": "min",
    "number/max": "max",
    "=": "eq",
    "!=": "ne",
    "value/equals?": "eq",
    and: "and",
    or: "or",
    not: "not",
  })
);
const types = new Map([
  ["value/integer?", "number"],
  ["value/boolean?", "boolean"],
]);
const variable = (x) => typeof x === "string" && /^\?[a-zA-Z_]\w*$/.test(x);
function requireForm(ok, why = "syntax") {
  if (!ok) {
    throw new RangeError(why);
  }
}
function admission(test) {
  const [op, name, type, ...extra] = Array.isArray(test) ? test : [];
  if (extra.length || !variable(name)) {
    return null;
  }
  if (op === "schema/fits?" && types.has(type)) {
    return [name, types.get(type)];
  }
  if (
    op === "in" &&
    ['["quote",[true,false]]', '["quote",[false,true]]'].includes(
      JSON.stringify(type)
    )
  ) {
    return [name, "boolean"];
  }
  return null;
}
function scope(goal) {
  if (goal[0] === "forall") {
    requireForm(
      goal.length === 3 && Array.isArray(goal[1]) && goal[1].length > 0,
      "domain"
    );
    return {
      params: goal[1].map((pair) => {
        requireForm(
          Array.isArray(pair) && pair.length === 2 && types.has(pair[1]),
          "domain"
        );
        return [pair[0], types.get(pair[1])];
      }),
      body: goal[2],
    };
  }
  if (goal[0] === "not" && goal[1]?.[0] === "exists") {
    requireForm(goal.length === 2 && goal[1].length === 3);
    const [, vars, matrix] = goal[1];
    requireForm(
      Array.isArray(vars) &&
        vars.length > 0 &&
        Array.isArray(matrix) &&
        matrix[0] === "and",
      "domain"
    );
    const declared = new Map(),
      body = [];
    for (const test of matrix.slice(1)) {
      const pair = admission(test);
      if (!pair) {
        body.push(test);
        continue;
      }
      requireForm(!declared.has(pair[0]), "domain");
      declared.set(...pair);
    }
    requireForm(
      body.length > 0 &&
        declared.size === vars.length &&
        vars.every((v) => declared.has(v)),
      "domain"
    );
    return {
      params: vars.map((v) => [v, declared.get(v)]),
      body: ["not", ["and", ...body]],
    };
  }
  return { params: [], body: goal };
}
function instantiate(x, terms) {
  if (!Array.isArray(x)) {
    return x;
  }
  if (x[0] === "var") {
    return terms[x[1]];
  }
  return [x[0], ...x.slice(1).map((y) => instantiate(y, terms))];
}

export function compile(goal, bindings) {
  const env = new Map(bindings.map((f) => [f.name, f]));
  requireForm(env.size === bindings.length, "duplicate");
  function clause(g) {
    requireForm(Array.isArray(g));
    const { params, body } = scope(g);
    const vars = params.map(([name]) => name);
    requireForm(
      vars.every(variable) && new Set(vars).size === vars.length,
      "domain"
    );
    const literals = new Set(),
      seen = new Set(),
      calls = new Set();
    function term(x, side) {
      if (
        typeof x === "boolean" ||
        (Number.isSafeInteger(x) && !Object.is(x, -0))
      ) {
        if (typeof x === "number") {
          literals.add(x);
        }
        return x;
      }
      if (variable(x)) {
        requireForm(vars.includes(x), "unbound");
        seen.add(x);
        return ["var", vars.indexOf(x)];
      }
      requireForm(Array.isArray(x) && x.length > 0);
      const [name, ...args] = x;
      if (name === "implies") {
        requireForm(args.length === 2);
        return term(["or", ["not", args[0]], args[1]], side);
      }
      const xs = args.map((a) => term(a, side));
      if (names.has(name)) {
        return [names.get(name), ...xs];
      }
      requireForm(env.has(name), "operation");
      const f = env.get(name)[side];
      requireForm(
        f.params.length === xs.length && constants(f) !== null,
        "arity"
      );
      for (const [i, [, returns]] of f.params.entries()) {
        requireForm(
          constants({ expr: xs[i], params, returns }) !== null,
          "argument"
        );
      }
      for (const literal of constants(f)) {
        literals.add(literal);
      }
      calls.add(name);
      return instantiate(f.expr, xs);
    }
    const translate = (side) => {
      const t = { params, returns: "boolean", expr: term(body, side) };
      requireForm(constants(t) !== null, "type");
      return t;
    };
    const left = translate("left"),
      right = translate("right");
    requireForm(seen.size === vars.length, "unused");
    const ground = (values) => {
      requireForm(values.length === params.length, "arity");
      function at(x) {
        if (variable(x)) {
          return values[vars.indexOf(x)];
        }
        if (!Array.isArray(x)) {
          return x;
        }
        const [op, ...xs] = x,
          a = xs.map(at);
        if (op === "implies") {
          return ["or", ["not", a[0]], a[1]];
        }
        if (op === "!=") {
          return ["not", ["=", ...a]];
        }
        return [op, ...a];
      }
      return at(body);
    };
    return { left, right, ground, calls: [...calls], literals: [...literals] };
  }
  function split(g) {
    if (Array.isArray(g) && g[0] === "and") {
      requireForm(g.length > 1);
      return g.slice(1).flatMap(split);
    }
    return [clause(g)];
  }
  const all = split(goal);
  requireForm(
    all.some((c) => c.calls.length > 0),
    "no call"
  );
  return all;
}
