// Ordered finite questions over ground scalar tuples. No ambient Lion dependency.
import { bind, collect, give, map, offer, request } from "./kernel.mjs";

const key = (b) =>
  JSON.stringify(
    Object.entries(b).sort(([a], [c]) => (a < c ? -1 : Number(a > c)))
  );
const publicPart = (b) =>
  Object.fromEntries(
    Object.entries(b)
      .filter(([name]) => name.startsWith("?"))
      .map(([name, value]) => [name.slice(1), value])
  );
const unique = (rows, identity) => [
  ...new Map(rows.map((row) => [identity(row), row])).values(),
];
const compare = (a, b) => (a < b ? -1 : Number(a > b));
const variable = (x) => typeof x === "string" && x.startsWith("?");
const extend = (row, terms, slots, vars) => {
  const out = { ...vars };
  for (const [i, t] of terms.entries()) {
    if (!variable(t)) {
      if (row[i] !== t) {
        return;
      }
      continue;
    }
    const name = slots.get(t) ?? t;
    if (Object.hasOwn(out, name) && out[name] !== row[i]) {
      return;
    }
    out[name] = row[i];
  }
  return out;
};
export function question(code, early = false) {
  let fresh = 0;
  // Allocate slots when the binder is opened, independently of the number of
  // answers flowing through it. Conjunction supplies the next input bindings.
  function plan(term, slots) {
    if (typeof term === "boolean") {
      return (row) => (term ? give(row) : offer([]));
    }
    const [op, ...args] = term;
    if (op === "exists") {
      const inner = new Map(slots);
      for (const name of args[0]) {
        inner.set(name, String(++fresh));
      }
      return plan(args[1], inner);
    }
    if (op === "and" || op === "or") {
      const children = args.map((a) => plan(a, slots));
      return op === "and"
        ? (row) => children.reduce(bind, give(row))
        : (row) => offer(children.map((child) => child(row)));
    }
    if (op === "not") {
      const child = plan(args[0], slots);
      return (row) =>
        bind(
          collect(child(row), (xs) => xs.length === 0),
          (ok) => (ok ? give(row) : offer([]))
        );
    }
    return (row) =>
      request((world) => {
        const relation = world.get(op);
        if (relation?.arity !== args.length) {
          throw new Error(`Unknown goal or arity ${op}`);
        }
        const replies = [];
        for (const tuple of relation.rows.values()) {
          const vars = extend(tuple, args, slots, row.vars);
          if (vars) {
            replies.push({ vars, path: [...row.path, [op, ...tuple]] });
          }
        }
        return replies;
      });
  }
  const all = plan(code, new Map())({ vars: {}, path: [] });
  return collect(all, (replies) =>
    unique(replies, ({ vars }) => key(early ? publicPart(vars) : vars))
  );
}
export const truth = (q) => map(q, (paths) => paths.length > 0);
export const rows = (q) =>
  map(q, (paths) =>
    unique(
      paths.map(({ vars }) => publicPart(vars)),
      key
    )
  );
export const find = (q, template) =>
  map(q, (paths) =>
    paths
      .map(({ vars }) => {
        if (!variable(template)) {
          return template;
        }
        if (!Object.hasOwn(vars, template)) {
          throw new Error("Unbound template");
        }
        return vars[template];
      })
      .sort(compare)
  );
export const why = (q, claim) =>
  map(q, (paths) =>
    paths.length
      ? { fact: paths[0].path[0], given: true }
      : { absent: claim, because: [], closedWorld: true }
  );
export const prove = (q, claim) =>
  map(why(q, claim), (e) =>
    e.given
      ? { proved: true, proof: e, facts: [e.fact] }
      : { proved: false, reason: e, assumptions: [e.absent] }
  );
