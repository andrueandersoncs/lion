import { modes, pairs, schedule } from "./modes.mjs";

const args = ["first", "second"];
const quote = (x) => JSON.stringify(x);
function table(rule) {
  const rows = pairs(rule).map(([t, s, p]) => `[${args[t]}, ${args[s]}, ${p}]`);
  const value =
    rows.length === 1
      ? `[${rows[0]}]`
      : `[\n      ${rows.join(",\n      ")},\n    ]`;
  return `  if (isForm(literal, ${quote(rule[0])})) {\n    return ${value};\n  }`;
}
export function compiler(rules = modes) {
  const names = rules.map(([name]) => name);
  if (
    new Set(names).size !== 3 ||
    names.length !== 3 ||
    names.some((x) => typeof x !== "string" || !x || x.includes("$"))
  ) {
    throw new TypeError("Ambiguous binding form");
  }
  // The scheduling and matching implementations below require exactly these
  // kinds of producer. Refuse to synthesize a runtime for a novel signature.
  const roles = new Map();
  for (const row of rules) {
    if (row.length !== 3) {
      throw new TypeError("Malformed mode");
    }
    const [name, ...types] = row;
    for (const t of new Set(types)) {
      if (t !== null) {
        if (roles.has(t)) {
          throw new TypeError("Conflicting producer");
        }
        roles.set(t, name);
      }
    }
  }
  function role(r) {
    if (!roles.has(r)) {
      throw new TypeError("Missing producer");
    }
    return roles.get(r);
  }
  if (
    !rules.every(
      ([, x, y]) =>
        (x === "match" && y === "match") ||
        (x === "each" && y === null) ||
        (x === "list" && y === "pattern")
    )
  ) {
    throw new TypeError("Unknown producer");
  }
  const fields = lower(rules);
  const keys = names.map(quote).join(", ");
  const handlers = rules.map(
    ([name]) =>
      `${/^[a-z]+$/.test(name) ? name : quote(name)}: holdsBindingForm,`
  );
  const directions = rules.map(table).join("\n");
  return (s) =>
    s
      .replace("return $probe(both)", () => fields.both)
      .replace(/\$probe\((\w+)\)/g, (_, k) => fields[k])
      .replaceAll("  return $directions(literal);", () => directions)
      .replace(/\$binds\(([a-z]+)\)/g, (_, x) => `isForm(${x}, ${keys})`)
      .replace(/\$role\((\w+)\)/g, (_, r) => quote(role(r)))
      .replace(/\$handler\(([0-2])\)/g, (_, i) => handlers[i]);
}

function expression(x) {
  if (typeof x === "string") {
    return x;
  }
  const [op, a, b] = x;
  if (op === "known" || op === "free") {
    return `${op}(${args[a]}${b ? ", true" : ""})`;
  }
  return x
    .slice(1)
    .map((t) => {
      const term = expression(t);
      return op === "and" && t[0] === "or" ? `(${term})` : term;
    })
    .join(op === "and" ? " && " : " || ");
}
function lower(rules) {
  const fields = {};
  for (const rule of rules) {
    const x = schedule(rule);
    const [op, a, b, c] = x;
    if (op === "let") {
      fields.both = `const [left, right] = [${expression(a)}, ${expression(b)}];\n    return ${expression(c)}`;
    } else if (op === "if") {
      fields.test = expression(a);
      fields.value = expression(b);
      fields.list = c.slice(1, -1).map(expression).join(" &&\n    ");
    } else {
      fields.one = expression(x);
    }
  }
  return fields;
}
