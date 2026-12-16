// Input is a validated MakeTrueProblem and its prepareWorld(...).symbolic()
// database. This compiles endpoint truth. Prefix safety and the work meter
// belong to the caller. Signed literals use the JavaScript 32-bit complement.
import {
  isPlainRule,
  questionPlans,
} from "../../../packages/core/src/logic/compile.ts";
import {
  Atom,
  LogicForm,
  LogicVariable,
} from "../../../packages/core/src/logic/terms.ts";
import { supported } from "../../../packages/core/src/modules/planning/families.ts";

const scalar = (x) =>
  typeof x === "boolean" || typeof x === "string" || Number.isSafeInteger(x);
const variable = (x) => x instanceof LogicVariable && !x.anonymous;
const term = (x) => scalar(x) || variable(x);
const key = (x) => JSON.stringify(x);

function snapshot([op, ...args]) {
  if (op === "relation") {
    return args.length === 2;
  }
  if (op === "fact") {
    return args.every(
      (atom) =>
        Array.isArray(atom) &&
        atom
          .slice(1)
          .every(
            (x) =>
              scalar(x) ||
              (Array.isArray(x) &&
                x.length === 2 &&
                x[0] === "quote" &&
                scalar(x[1]))
          )
    );
  }
  return op === "invariant" || op === "rule";
}

// Reject negative recursion even where no current tuple can start a cycle.
function check(db) {
  supported(!(db.schemas.size || db.definitions.size));
  const graph = new Map();
  for (const [name, r] of db.relations) {
    supported(!(r.key || r.merge || r.computed));
    graph.set(name, new Set());
  }
  const negative = [];
  function inspect(x, owner, underNot = false) {
    if (x instanceof Atom) {
      const name = x.relation.name;
      supported(graph.has(name) && !x.relation.computed && x.args.every(term));
      if (owner !== undefined) {
        graph.get(owner).add(name);
        if (underNot) {
          negative.push([owner, name]);
        }
      }
      return;
    }
    supported(x instanceof LogicForm && x.constructor === LogicForm);
    const { form, parts } = x;
    if (form === "=") {
      supported(parts.length === 2 && parts.every(term));
    } else if (form === "not") {
      inspect(parts[0], owner, true);
    } else if (form === "exists") {
      inspect(parts[1], owner, underNot);
    } else {
      supported(form === "and" || form === "or");
      for (const y of parts) {
        inspect(y, owner, underNot);
      }
    }
  }
  for (const { query, assert } of db.invariants) {
    supported(assert === "some" || assert === "none");
    for (const x of query.bodies.flat()) {
      inspect(x);
    }
  }
  for (const rule of db.rules) {
    supported(isPlainRule(rule) && rule.head instanceof Atom);
    inspect(rule.head);
    for (const x of rule.body) {
      inspect(x, rule.head.relation.name);
    }
  }
  for (const [owner, name] of negative) {
    const reachable = new Set([name]);
    for (const source of reachable) {
      supported(source !== owner);
      for (const target of graph.get(source)) {
        reachable.add(target);
      }
    }
  }
}

// Native variable order is first mention in the unfactored goal and
// preservation trees, then external action order. Ties keep the input order.
function order(p) {
  const mentions = new Map();
  function visit(node) {
    if (!Array.isArray(node)) {
      return;
    }
    const name = key(node);
    if (!mentions.has(name)) {
      mentions.set(name, mentions.size);
    }
    for (const child of node) {
      visit(child);
    }
  }
  visit(p.goal);
  for (const guard of p.preserve) {
    visit(guard.atom);
  }
  const ranks = p.actions.map(
    (a) => mentions.get(key(a.edit[1])) ?? mentions.size
  );
  const indices = Array.from(ranks.keys()).sort((a, b) => ranks[a] - ranks[b]);
  const bits = [];
  const costs = indices.map((id, bit) => {
    bits[id] = bit;
    return p.actions[id].cost;
  });
  return { bits, costs };
}

function value(x, env) {
  const v = variable(x) ? env.get(x.name) : x;
  supported(scalar(v));
  return v;
}

function unify(args, tuple, env) {
  const copy = new Map(env);
  for (const [i, x] of args.entries()) {
    if (variable(x) && !copy.has(x.name)) {
      copy.set(x.name, tuple[i]);
    } else if (value(x, copy) !== tuple[i]) {
      return;
    }
  }
  return copy;
}

export function ground(p, db, probe) {
  supported(p.program.slice(1).every(snapshot));
  check(db);
  const { bits, costs } = order(p);
  let atoms = bits.length;
  function fresh() {
    supported(atoms < 2 ** 31);
    return atoms++;
  }
  const rules = [],
    initial = [];
  const tables = new Map();
  const table = (name) => {
    supported(tables.has(name));
    return tables.get(name);
  };
  function row(name, tuple) {
    const t = table(name);
    const k = key(tuple);
    if (!t.has(k)) {
      t.set(k, { tuple, id: fresh() });
    }
    return t.get(k).id;
  }
  // Retractions disable just the extensional support. A rule can still
  // derive that row. Equal edits retain independent choice and price.
  const facts = new Set();
  for (const name of db.relations.keys()) {
    tables.set(name, new Map());
    for (const tuple of db.facts.get(name)?.values() ?? []) {
      supported(tuple.every(scalar));
      facts.add(row(name, tuple));
    }
  }
  const edits = new Map();
  for (const [
    i,
    {
      edit: [op, [name, ...tuple]],
    },
  ] of p.actions.entries()) {
    const id = row(name, tuple);
    if (!edits.has(id)) {
      edits.set(id, { op, choices: [] });
    }
    const e = edits.get(id);
    supported(e.op === op);
    e.choices.push(bits[i]);
  }
  for (const id of facts) {
    const edit = edits.get(id);
    if (edit?.op === "retract") {
      rules.push([id, ...edit.choices.map((i) => ~i)]);
    } else {
      initial.push(id);
    }
  }
  for (const [id, { op, choices }] of edits) {
    if (op === "fact") {
      for (const bit of choices) {
        rules.push([id, bit]);
      }
    }
  }

  // Close the possible *tuple domain* with negative filters erased. This
  // may include impossible combinations, but every actual derivation starts
  // from a fact or edit and each positive join preserves this inclusion.
  // Only after this domain stabilizes do we ground correlated negations.
  function join(body, outer, emit) {
    let rows = [{ env: outer, lits: [] }];
    for (const x of body) {
      const next = [];
      for (const { env, lits } of rows) {
        if (x instanceof Atom) {
          for (const { id, tuple } of table(x.relation.name).values()) {
            const match = unify(x.args, tuple, env);
            if (match) {
              next.push({ env: match, lits: emit ? [...lits, id] : lits });
            }
          }
        } else if (x.form === "=") {
          if (value(x.parts[0], env) === value(x.parts[1], env)) {
            next.push({ env, lits });
          }
        } else {
          supported(x.form === "not");
          if (emit) {
            const plans = questionPlans(x.parts[0], (name) => env.has(name));
            const id = some(
              plans.map((plan) => plan.body),
              env
            );
            next.push({ env, lits: [...lits, ~id] });
          } else {
            next.push({ env, lits });
          }
        }
      }
      rows = next;
    }
    return rows;
  }
  function some(bodies, env) {
    const id = fresh();
    for (const body of bodies) {
      for (const { lits } of join(body, env, true)) {
        rules.push([id, ...lits]);
      }
    }
    return id;
  }
  function pass(emit) {
    for (const { head, body } of db.rules) {
      for (const { env, lits } of join(body, new Map(), emit)) {
        const id = row(
          head.relation.name,
          head.args.map((x) => value(x, env))
        );
        if (emit) {
          rules.push([id, ...lits]);
        }
      }
    }
  }
  let before;
  do {
    before = atoms;
    pass(false);
  } while (before !== atoms);
  pass(true);
  const guards = db.invariants.map(({ query, assert }) => {
    const id = some(query.bodies, new Map());
    return assert === "none" ? ~id : id;
  });
  // Observation-only probes impose no constraints. A missing goal receives
  // an atom without producers, which is false under closed-world evaluation.
  const goals = Array.from({ length: p.preserve.length + 1 }, (_, i) =>
    row(probe, [i])
  );
  const protectedRows = [];
  for (const { relation, except } of p.protect ?? []) {
    const skip = new Set(except.map((atom) => key(atom.slice(1))));
    for (const [k, { id }] of table(relation)) {
      if (!skip.has(k)) {
        protectedRows.push(id);
      }
    }
  }
  return { atoms, rules, initial, goals, guards, protectedRows, bits, costs };
}
