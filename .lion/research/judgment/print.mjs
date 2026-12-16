import { judgment } from "./relation.mjs";

function expression(n) {
  if (typeof n === "string") {
    return n;
  }
  const [op, a, b, c] = n,
    show = expression;
  switch (op) {
    case "group":
      return `(${show(a)})`;
    case "!":
      return `!${show(a)}`;
    case "typeof":
      return `typeof ${show(a)}`;
    case "===":
    case ">":
    case "in":
    case "&&":
    case "||":
      return `${show(a)} ${op} ${show(b)}`;
    case "at":
      return `${show(a)}[${show(b)}]`;
    case "?":
      return `${show(a)} ? ${show(b)} : ${show(c)}`;
    case "someKey":
      return `[${n
        .slice(1)
        .map((k) => JSON.stringify(k))
        .join(", ")}].some((key) => key in proof)`;
    default:
      return `${op}(${n.slice(1).map(show).join(", ")})`;
  }
}
export function render(rules, indent = "  ") {
  return rules
    .map((line) => {
      const [op, a, b] = line;
      if (op === "return") {
        return `${indent}return ${expression(a)};`;
      }
      if (op === "let") {
        return `${indent}const ${a} = ${expression(b)};`;
      }
      if (op !== "if") {
        throw new SyntaxError("Unknown command");
      }
      return `${indent}if (${expression(a)}) {\n${render(line.slice(2), `${indent}  `)}\n${indent}}`;
    })
    .join("\n");
}
// Whitespace only. An entry specifies a line break before the character
// at the given non-space ordinal and the indentation after the break.
export function layout(source, breaks) {
  const lines = new Map(breaks);
  let ordinal = 0;
  const out = source.replace(/(\s*)(\S)/g, (_, space, token) => {
    const indent = lines.get(ordinal++);
    if (indent === undefined) {
      return `${space}${token}`;
    }
    if (!Number.isSafeInteger(indent) || indent < 0) {
      throw new SyntaxError("Bad indentation");
    }
    lines.delete(ordinal - 1);
    return `\n${" ".repeat(indent)}${token}`;
  });
  if (lines.size || breaks.length !== new Map(breaks).size) {
    throw new SyntaxError("Bad line break");
  }
  return out;
}
export function specialize(source, breaks) {
  return source.replace(/^ {2}\$judgment\((local|current)\);$/gm, (_, field) =>
    layout(render(judgment(field === "current")), breaks[field])
  );
}
