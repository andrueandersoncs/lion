// GF.REOPEN. The finite row engine is shared with GF.REQUEST. This evaluator
// has no dependency on production Lion or the package reconstruction.
import { force, one } from "../requests/kernel.mjs";
import {
  find,
  prove,
  question,
  rows,
  truth,
  why,
} from "../requests/questions.mjs";
import { plan } from "./role.mjs";
import roles from "./roles.json" with { type: "json" };

const ready = (now) => ({ now });
const later = (make) => ({ later: (basis) => [make(basis)] });
const at = (phase, basis) => one(force(phase, basis));

function change(world, [op, ...facts]) {
  const copy = new Map(world);
  if (op === "relation") {
    const [name, fields] = facts;
    if (copy.has(name)) {
      throw new Error("Duplicate relation");
    }
    copy.set(name, { arity: fields.length, rows: new Map() });
    return copy;
  }
  if (op !== "fact" && op !== "retract") {
    throw new Error("Unknown edit");
  }
  for (const [name, ...args] of facts) {
    const rel = copy.get(name);
    if (rel?.arity !== args.length) {
      throw new Error("Bad row");
    }
    const table = new Map(rel.rows),
      key = JSON.stringify(args);
    if (op === "fact") {
      table.set(key, args);
    } else {
      table.delete(key);
    }
    copy.set(name, { arity: rel.arity, rows: table });
  }
  return copy;
}
function ground(term, basis) {
  if (
    !Array.isArray(term) ||
    term.length !== basis.get(term[0])?.arity + 1 ||
    term.some((x) => typeof x === "string" && x.startsWith("?"))
  ) {
    throw new Error("Expected a ground atom");
  }
  return term;
}

// A term returns a phase. A selected leaf returns that phase unchanged,
// even when the leaf's own computation needs another world.
function read(term, basis, env, live) {
  if (typeof term === "string" && env.has(term)) {
    return ready(env.get(term));
  }
  if (!term || typeof term !== "object") {
    return ready(term);
  }
  const sub = (t) => read(t, basis, env, live);
  function scope(role, inputs, step, finish) {
    const operation = plan(role);
    const phases = [];
    for (const [i, input] of inputs.entries()) {
      const result = sub(input);
      if (!operation.reopen) {
        phases.push(result);
        continue;
      }
      if (result.later && !live) {
        return later((w) => at(read(term, w, env, true), w));
      }
      const leaf = step(operation.ask ? at(result, basis) : undefined, i);
      if (leaf !== undefined) {
        return leaf;
      }
    }
    if (operation.reopen) {
      return finish();
    }
    const close = (w) =>
      finish(
        phases.map((p) => at(p, w)),
        w
      );
    return phases.some((p) => p.later)
      ? later((w) => at(close(w), w))
      : close(basis);
  }
  if (!Array.isArray(term)) {
    const keys = Object.keys(term);
    return scope(roles.record, Object.values(term), undefined, (xs) =>
      ready(Object.fromEntries(keys.map((k, i) => [k, xs[i]])))
    );
  }
  const [op, ...args] = term;
  const first = args[0];
  switch (op) {
    case "quote":
      return ready(first);
    case "assuming": {
      const captured = read(args.at(-1), basis, env, false);
      return later((w) => at(captured, args.slice(0, -1).reduce(change, w)));
    }
    case "begin":
      return scope(
        roles.begin,
        args.slice(0, -1),
        () => undefined,
        () => (args.length ? sub(args.at(-1)) : ready([]))
      );
    case "cond":
      return scope(
        roles.cond,
        args.map(([test]) => (test === "else" ? true : test)),
        (value, i) => {
          if (typeof value !== "boolean") {
            throw new Error("Expected a Boolean");
          }
          return value ? sub(args[i][1]) : undefined;
        },
        () => ready(null)
      );
    case "match":
      return scope(roles.match, [first], (value) => {
        for (const arm of args.slice(1)) {
          const fallback = arm[0] === "lambda";
          if (!fallback && arm[0] !== value) {
            continue;
          }
          const [kind, params, body] = fallback ? arm : arm[1];
          if (kind !== "lambda" || params.length !== 1) {
            throw new Error("Expected one parameter");
          }
          return read(body, basis, new Map(env).set(params[0], value), live);
        }
        throw new Error("No matching case");
      });
    case "eval": {
      const code = sub(first);
      return code.later
        ? later((w) => at(read(at(code, w), w, env, true), w))
        : sub(code.now);
    }
    case "query":
      return rows(question(first))(basis);
    case "find":
      return find(question(args[1]), first)(basis);
    case "why":
      return why(question(first), ground(first, basis))(basis);
    case "proof/prove":
      return prove(question(first), ground(first, basis))(basis);
    case "proof/valid?":
      return scope(roles.call, args, undefined, ([certificate, claim], w) => {
        const atom = ground(claim, w);
        if (
          !(certificate?.proved && certificate.proof?.given) ||
          JSON.stringify(certificate.proof.fact) !== JSON.stringify(atom)
        ) {
          return ready(false);
        }
        return ready(at(truth(question(atom))(w), w));
      });
    case "number/divide":
      return scope(roles.call, args, undefined, ([a, b]) => {
        if (b === 0) {
          // A failing host operation during construction is a waiting call.
          // A sibling change may prevent this branch from being reached later.
          const fail = () => {
            const error = new RangeError(
              `number/divide: ${a} ÷ 0 has no finite result.`
            );
            error.name = "ArithmeticError";
            error._tag = error.name;
            throw error;
          };
          return live ? fail() : later(fail);
        }
        if (!Number.isSafeInteger(a / b)) {
          throw new RangeError("Expected integer quotient");
        }
        return ready(a / b);
      });
    default:
      return truth(question(term))(basis);
  }
}
export function interpret(program) {
  const env = new Map();
  let world = new Map();
  function top(term) {
    const op = Array.isArray(term) ? term[0] : undefined;
    switch (op) {
      case "begin": {
        let value = [];
        for (const entry of term.slice(1)) {
          value = top(entry);
        }
        return value;
      }
      case "relation":
      case "fact":
      case "retract":
        world = change(world, term);
        return null;
      case "define": {
        const value = at(read(term[2], world, env, true), world);
        env.set(term[1], value);
        return value;
      }
      default:
        return at(read(term, world, env, true), world);
    }
  }
  return top(program);
}

if (import.meta.main) {
  console.log(JSON.stringify(interpret(JSON.parse(process.argv[2]))));
}
