import { runInThisContext } from "node:vm";

const stop = {
  __proto__: null,
  "&&": (x) => !x,
  "||": (x) => !!x,
  "??": (x) => x !== null && x !== undefined,
};
const compare = {
  __proto__: null,
  "===": (a, b) => a === b,
  "!==": (a, b) => a !== b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  in: (a, b) => a in b,
  instanceof: (a, b) => a instanceof b,
};

// Take a private snapshot before observing any replies. Only closed
// operator names and numeric ordinals can enter the generated expression.
function checked(term, active = new Set()) {
  if (Number.isSafeInteger(term) && term >= 0) {
    return term;
  }
  if (!Array.isArray(term) || active.has(term)) {
    throw new TypeError("Invalid term");
  }
  const [op, ...args] = term;
  if (
    typeof op !== "string" ||
    !(Object.hasOwn(stop, op)
      ? args.length >= 2
      : Object.hasOwn(compare, op) && args.length === 2)
  ) {
    throw new TypeError("Invalid decision");
  }
  active.add(term);
  const node = [op, ...args.map((arg) => checked(arg, active))];
  active.delete(term);
  return node;
}

export function direct(term, read) {
  function run(node) {
    if (typeof node === "number") {
      return read(node);
    }
    const op = node[0];
    const left = run(node[1]);
    const done = stop[op];
    if (!done) {
      return compare[op](left, run(node[2]));
    }
    let reply = left;
    for (let i = 2; i < node.length && !done(reply); i++) {
      reply = run(node[i]);
    }
    return reply;
  }
  return run(checked(term));
}
export function special(term) {
  function emit(node) {
    if (typeof node === "number") {
      return `read(${Object.is(node, -0) ? "-0" : node})`;
    }
    const [op, ...args] = node;
    return `(${args.map(emit).join(` ${op} `)})`;
  }
  return runInThisContext(`(read)=>${emit(checked(term))}`);
}
