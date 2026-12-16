import {
  bind,
  gather,
  give,
  one,
  recheck,
  request,
  run,
  under,
} from "./kernel.mjs";
import { find, prove, question, rows, truth, why } from "./questions.mjs";

const changed = (world, [op, ...facts]) => {
  const after = new Map(world);
  if (op === "relation") {
    if (after.has(facts[0])) {
      throw new Error("Duplicate relation");
    }
    after.set(facts[0], { arity: facts[1].length, rows: new Map() });
    return after;
  }
  if (op !== "fact" && op !== "retract") {
    throw new Error("Unknown edit");
  }
  for (const [name, ...args] of facts) {
    const original = after.get(name);
    if (original?.arity !== args.length) {
      throw new Error("Bad row");
    }
    const table = new Map(original.rows);
    const key = JSON.stringify(args);
    if (op === "fact") {
      table.set(key, args);
    } else {
      table.delete(key);
    }
    after.set(name, { arity: args.length, rows: table });
  }
  return after;
};

const ground = (term, world) => {
  if (
    !Array.isArray(term) ||
    term.length !== world.get(term[0])?.arity + 1 ||
    term.slice(1).some((x) => typeof x === "string" && x.startsWith("?"))
  ) {
    throw new Error("Expected a ground atom");
  }
  return term;
};

export function interpret(program, settings = {}) {
  const names = new Map();
  let world = new Map();
  const q = (term) => question(term, settings.early);
  function expression(term) {
    if (typeof term === "string" && names.has(term)) {
      return give(names.get(term));
    }
    if (!term || typeof term !== "object") {
      return give(term);
    }
    if (!Array.isArray(term)) {
      const keys = Object.keys(term);
      return gather(
        keys.map((k) => expression(term[k])),
        (answers) => Object.fromEntries(keys.map((k, i) => [k, answers[i]]))
      );
    }
    const [op, ...args] = term;
    switch (op) {
      case "quote":
        return give(args[0]);
      case "assuming":
        return under(
          (w) => args.slice(0, -1).reduce(changed, w),
          expression(args.at(-1))
        );
      case "cond": {
        const branch = (i) => {
          if (i === args.length) {
            return give(null);
          }
          const [test, body] = args[i];
          return bind(
            recheck(test === "else" ? give(true) : expression(test)),
            (ok) => {
              if (typeof ok !== "boolean") {
                throw new Error("Expected a Boolean");
              }
              return ok ? expression(body) : branch(i + 1);
            }
          );
        };
        return branch(0);
      }
      case "query":
        return rows(q(args[0]));
      case "find":
        return find(q(args[1]), args[0]);
      case "why":
        return why(q(args[0]), ground(args[0], world));
      case "proof/prove":
        return prove(q(args[0]), ground(args[0], world));
      case "proof/valid?": {
        const inputs = gather(args.map(expression), (values) => values);
        return bind(inputs, ([certificate, claim]) => {
          const check = (basis) => {
            const atom = ground(claim, world);
            if (
              !(certificate?.proved && certificate.proof?.given) ||
              JSON.stringify(certificate.proof.fact) !== JSON.stringify(atom)
            ) {
              return false;
            }
            return one(run(truth(q(atom)), basis));
          };
          return settings.late
            ? request((w) => [check(w)])
            : (origin) => ({ now: check(origin) });
        });
      }
      case "number/divide":
        return gather(args.map(expression), ([a, b]) => {
          if (b === 0) {
            throw new RangeError("Division by zero");
          }
          if (!Number.isSafeInteger(a / b)) {
            throw new RangeError("Expected an integer quotient");
          }
          return a / b;
        });
      default:
        return truth(q(term));
    }
  }
  const sequence =
    Array.isArray(program) && program[0] === "begin"
      ? program.slice(1)
      : [program];
  let result = null;
  for (const term of sequence) {
    const op = Array.isArray(term) ? term[0] : null;
    if (op === "relation" || op === "fact" || op === "retract") {
      world = changed(world, term);
      result = null;
    } else if (op === "define") {
      result = one(run(expression(term[2]), world));
      names.set(term[1], result);
    } else {
      result = one(run(expression(term), world));
    }
  }
  return result;
}

if (import.meta.main) {
  console.log(JSON.stringify(interpret(JSON.parse(process.argv[2]))));
}
