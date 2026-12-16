import { readFileSync } from "node:fs";

const declaration =
  (handler) =>
  (name, takes, examples, stem = name[0].toUpperCase() + name.slice(1)) => {
    const head = JSON.stringify(name);
    const uses = [examples]
      .flat()
      .map((parts) => (parts ? `[${head}, ${parts}]` : `[${head}]`));
    return {
      name,
      head,
      key: /^[a-z]+$/.test(name) ? name : head,
      shape: `${stem}FormSchema`,
      target: handler(stem),
      usage: `${name} takes ${takes}, as in ${uses.join(" or ")}.`,
    };
  };

const form = declaration((stem) => `compile${stem}`);
const database = declaration((stem) => `inEffect(evaluate${stem})`);

export const forms = [
  form("begin", "any number of expressions", '["define", "x", 1], "x"'),
  form("define", "a name and an expression", '"answer", 42'),
  form(
    "eval",
    "one expression, whose value it evaluates",
    '["quote", ["number/add", 1, 2]]'
  ),
  { ...form("quote", "one value", '["a", "b"]'), args: "form" },
  form(
    "lambda",
    "a list of parameters, each a name or a name and a schema, or one name for the list of all its arguments, and a body",
    [
      '["x", ["y", "value/number?"]], ["number/add", "x", "y"]',
      '"args", ["array/length", "args"]',
    ]
  ),
  form(
    "cond",
    "one or more cases, each a condition and a result",
    '[["number/greaterThan", "x", 0], "positive"], ["else", "other"]'
  ),
  form(
    "match",
    "a value, one or more cases of a schema and a function, and maybe a fallback function",
    '"x", ["value/number?", "value/identity"], ["lambda", ["v"], null]'
  ),
  database(
    "relation",
    "a name, a list of columns, and maybe options",
    '"edge", ["from", "to"]'
  ),
  database(
    "schema",
    "a name and a shape for each schema it declares",
    '"Order", {"id": "value/integer?"}'
  ),
  database(
    "rule",
    "a head and one or more goals",
    '["path", "?x", "?y"], ["edge", "?x", "?y"]'
  ),
  database("fact", "one or more goals", '["edge", "a", "b"]'),
  database("retract", "one or more goals", '["edge", "a", "b"]'),
  database("query", "a goal and maybe options", '["edge", "a", "?to"]'),
  database("find", "a template and a goal", '"?to", ["edge", "a", "?to"]'),
  database(
    "assuming",
    "one or more fact, retract, and rule forms, then an expression",
    '["fact", ["edge", "c", "d"]], ["find", "?t", ["edge", "c", "?t"]]'
  ),
  database(
    "exists",
    "a list of variables and a goal",
    '["?m"], ["mother", "ben", "?m"]'
  ),
  database(
    "forall",
    "a list of variables and a goal",
    '[["?x", "value/integer?"]], ["number/greaterThan", ["number/add", "?x", 1], "?x"]'
  ),
  database("some", "a variable and a goal", '"?m", ["mother", "ben", "?m"]'),
  database("why", "one goal", '["path", "a", "c"]'),
  form(
    "was",
    "one goal and reads it in the state before a change",
    '["epoch", "?k", "?old"]'
  ),
  form("not", "one goal", '["edge", "a", "b"]'),
  form(
    "and",
    "goals or booleans",
    '["edge", "?x", "?y"], ["edge", "?y", "?z"]'
  ),
  form("or", "goals or booleans", '["edge", "?x", "b"], ["edge", "b", "?x"]'),
  form(
    "implies",
    "a premise and a conclusion",
    '["number/greaterThan", "?x", 0], ["number/greaterThanOrEqualTo", "?x", 0]'
  ),
  form("=", "two terms", '"?x", 1', "Unify"),
  form("!=", "two terms", '"?x", 1', "NotEqual"),
  form("in", "an element and a list", '"?tag", ["array/make", "a", "b"]'),
  {
    ...database("snapshot", "nothing"),
    shape: 'form("snapshot")',
    args: "_, scope",
    input: "undefined, scope",
  },
  database(
    "invariant",
    "a goal and its options",
    '["broken", "?x"], {"assert": "none"}'
  ),
  form(
    "set!",
    "a name a scope binds and an expression",
    '"count", ["number/add", "count", 1]',
    "Set"
  ),
  form(
    "delay",
    "one expression, which value/force runs once",
    '["number/add", 1, 2]'
  ),
];

function render(file, sections) {
  const text = readFileSync(new URL(file, import.meta.url), "utf8");
  return text.replace(/\{\{(\w+)\}\}/g, (_, section) =>
    sections[section].join("\n")
  );
}

function diagnostic({ key, usage }) {
  const gap =
    key.length > 4 && key.length + usage.length + 7 > 80 ? "\n    " : " ";
  return `  ${key}:${gap}'${usage}',`;
}

function compile({ key, target, args = "form, scope", input = args }) {
  return `  ${key}: (${args}) => ${target}(${input}),`;
}

export function project(entries) {
  // The compiler lists the two final additions (set! and delay) after define.
  const ordered = entries.slice();
  ordered.splice(2, 0, ...ordered.splice(-2));
  return {
    "src/schemas/evaluation.ts": render("evaluation.txt", {
      names: entries.map(({ head }) => `  ${head},`),
      shapes: entries.map(({ key, shape }) => `  ${key}: shaped(${shape}),`),
      usage: entries.map(diagnostic),
    }),
    "src/evaluation/base-forms/array.ts": render("array.txt", {
      dispatch: ordered.map(compile),
    }),
  };
}

export function generate() {
  return project(forms);
}
