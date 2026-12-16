import { direct } from "../sharing/direct.mjs";

// A rule has one test and one exit. Each row supplies a fresh set of
// unevaluated inputs. Only a negative reply enters the remaining rows.
const tests = {
  truth: "$0",
  "!": "!$0",
  "===": "$0 === $1",
  "!==": "$0 !== $1",
  ">": "$0 > $1",
  "<": "$0 < $1",
  ">=": "$0 >= $1",
  "<=": "$0 <= $1",
};
const exits = {
  undefined: "return undefined",
  null: "return null",
  true: "return true",
  false: "return false",
  "[]": "return []",
  void: "return",
  throw: "throw $",
  return: "return $",
  break: "break",
  continue: "continue",
};
export function fold(rule, count, step, done) {
  if (
    !(
      typeof rule.test === "string" &&
      typeof rule.exit === "string" &&
      Object.hasOwn(tests, rule.test) &&
      Object.hasOwn(exits, rule.exit)
    )
  ) {
    throw new RangeError("Unknown rule");
  }
  const test = tests[rule.test],
    exit = exits[rule.exit];
  const width = test.includes("$1") ? 2 : 1,
    stride = width + Number(exit.endsWith("$"));
  if (!Number.isSafeInteger(count) || count < 0 || count % stride) {
    throw new RangeError("Incomplete row");
  }
  function at(i) {
    return i === count
      ? done()
      : step(test, exit, i, i + width, () => at(i + stride));
  }
  return at(0);
}

const evaluate = Object.fromEntries(
  Object.entries(tests).map(([key, source]) => [key, direct(source)])
);
export function commit(rule, read, count, next) {
  return fold(
    rule,
    count,
    (_, exit, i, j, miss) => {
      if (!evaluate[rule.test]((offset) => read(i + offset))) {
        return miss();
      }
      const [kind, source] = exit.split(" ");
      const value =
        source === "$"
          ? read(j)
          : source === undefined || source === "undefined"
            ? undefined
            : JSON.parse(source);
      return { kind, value };
    },
    next
  );
}

export function render(rule, args, indent = "") {
  const rows = [];
  return fold(
    rule,
    args.length,
    (pattern, exit, i, j, rest) => {
      const guard = pattern.replace(
        /\$(\d)/g,
        (_, slot) => args[i + Number(slot)]
      );
      const body = exit.replace("$", () => args[j]);
      rows.push(`if (${guard}) {\n${indent}  ${body};\n${indent}}`);
      return rest();
    },
    () => rows.join(`\n${indent}`)
  );
}
