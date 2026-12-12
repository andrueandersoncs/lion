/** Boolean provenance for a closed set-valued fragment of Lion's compiled rules.
 * At any assignment join = intersection and alternatives = union. A stratum
 * reaches its least fixed point before any negative consumer can observe it. */
import { type CompiledRule, isPlainRule, questionPlans } from "@/logic/compile";
import type { LogicDatabase } from "@/logic/database";
import { Atom, LogicForm, LogicVariable } from "@/logic/terms";
import { Families, supported } from "./families.ts";
import type { Runtime } from "./runtime.ts";
import type { Goal, MakeTrueProblem } from "./world.ts";

type Scalar = string | boolean | number;
type Vars = Map<string, Scalar>;
interface Row {
  tuple: readonly Scalar[];
  when: number;
}
interface Match {
  env: Vars;
  when: number;
}
type Relation = Map<string, Row>;
type Tables = Map<string, Relation>;
interface Read {
  name: string;
  negative: boolean;
}
const scalar = (x: unknown): x is Scalar =>
  typeof x === "string" || typeof x === "boolean" || Number.isSafeInteger(x);
const table = (tables: Tables, name: string) => {
  const t = tables.get(name);
  supported(t);
  return t;
};
const resolve = (x: unknown, env: Vars) => {
  const value = x instanceof LogicVariable ? env.get(x.name) : x;
  supported(scalar(value));
  return value;
};
function bind(args: readonly unknown[], tuple: readonly Scalar[], env: Vars) {
  const next = new Map(env);
  for (const [i, x] of args.entries()) {
    const value = tuple[i];
    supported(value !== undefined);
    if (x instanceof LogicVariable && !next.has(x.name)) {
      next.set(x.name, value);
    } else if (resolve(x, next) !== value) {
      return;
    }
  }
  return next;
}
function inspect(x: unknown, negative = false): Read[] {
  if (x instanceof Atom) {
    supported(
      !x.relation.computed &&
        x.args.every(
          (a) => scalar(a) || (a instanceof LogicVariable && !a.anonymous)
        )
    );
    return [{ name: x.relation.name, negative }];
  }
  supported(x instanceof LogicForm);
  const { form, parts } = x;
  if (form === "=") {
    supported(
      parts.length === 2 &&
        parts.every((a) => scalar(a) || a instanceof LogicVariable)
    );
    return [];
  }
  if (form === "not") {
    return inspect(parts[0], true);
  }
  if (form === "exists") {
    return inspect(parts[1], negative);
  }
  supported((form === "and" || form === "or") && x.constructor === LogicForm);
  return parts.flatMap((y) => inspect(y, negative));
}
function bodyEngine(d: Families, tables: Tables) {
  function join(body: readonly unknown[], start: Match) {
    let rows = [start];
    for (const x of body) {
      const next: Match[] = [];
      for (const row of rows) {
        for (const result of match(x, row)) {
          supported(next.length < 50_000);
          next.push(result);
        }
      }
      rows = next;
    }
    return rows;
  }
  function truth(body: readonly unknown[], env: Vars) {
    return join(body, { env, when: 1 }).reduce(
      (f, row) => d.or(f, row.when),
      0
    );
  }
  function predicate(x: LogicForm, env: Vars): number {
    const [a, b] = x.parts;
    if (x.form === "not") {
      // Ask Lion for the same plans it uses when evaluating the nested
      // question. This preserves existential scope and bindings across AND/OR.
      supported(a instanceof LogicForm || a instanceof Atom);
      const plans = questionPlans(a, (name) => env.has(name));
      return d.not(
        plans.reduce((answer, plan) => d.or(answer, truth(plan.body, env)), 0)
      );
    }
    supported(x.form === "=");
    return Number(resolve(a, env) === resolve(b, env));
  }
  function match(x: unknown, { env, when }: Match): Match[] {
    d.tick();
    if (x instanceof LogicForm) {
      const holds = d.and(when, predicate(x, env));
      return holds ? [{ env, when: holds }] : [];
    }
    supported(x instanceof Atom);
    const results: Match[] = [];
    for (const row of table(tables, x.relation.name).values()) {
      d.tick();
      const next = bind(x.args, row.tuple, env);
      if (!next) {
        continue;
      }
      const test = d.and(when, row.when);
      if (test) {
        results.push({ env: next, when: test });
      }
    }
    return results;
  }
  return { join, truth };
}
function sources(p: MakeTrueProblem, db: LogicDatabase, d: Families) {
  const tables: Tables = new Map();
  for (const [name, r] of db.relations) {
    supported(!(r.key || r.merge || r.computed));
    const t: Relation = new Map();
    tables.set(name, t);
    for (const tuple of db.facts.get(name)?.values() ?? []) {
      d.tick();
      supported(tuple.every(scalar));
      t.set(JSON.stringify(tuple), { tuple, when: 1 });
    }
  }
  // Equal edits are interchangeable, even at different costs. Keep their
  // separate bits for pricing and deterministic ties. Opposite effects on
  // the same tuple depend on order and require the general planner.
  const polarity = new Map<string, string>();
  for (const [
    i,
    {
      edit: [op, atom],
    },
  ] of p.actions.entries()) {
    const key = JSON.stringify(atom);
    supported(!polarity.has(key) || polarity.get(key) === op);
    polarity.set(key, op);
    const [name, ...tuple] = atom;
    const t = table(tables, name);
    const id = JSON.stringify(tuple);
    const old = t.get(id)?.when ?? 0;
    const choice = d.branch(i, 0, 1);
    const when = op === "fact" ? d.or(old, choice) : d.and(old, d.not(choice));
    t.set(id, { tuple, when });
  }
  return tables;
}
function stratify(db: LogicDatabase, d: Families) {
  const rules = db.rules.map((rule) => {
    supported(isPlainRule(rule));
    inspect(rule.head);
    return {
      rule,
      name: rule.head.relation.name,
      reads: rule.body.flatMap((x) => inspect(x)),
    };
  });
  const ranks = new Map<string, number>();
  const rank = (n: string) => ranks.get(n) ?? 0;
  for (let i = 0; i <= rules.length; i++) {
    let stable = true;
    for (const { name, reads } of rules) {
      for (const read of reads) {
        d.tick();
        const need = rank(read.name) + Number(read.negative);
        if (need > rank(name)) {
          stable = false;
          ranks.set(name, need);
        }
      }
    }
    if (stable) {
      return rules.map((r) => ({ ...r, rank: rank(r.name) }));
    }
  }
  supported(false);
}
function materialize(d: Families, tables: Tables, db: LogicDatabase) {
  const { join, truth } = bodyEngine(d, tables);
  function derive(rule: CompiledRule) {
    const t = table(tables, rule.head.relation.name);
    let changed = false;
    for (const { env, when } of join(rule.body, { env: new Map(), when: 1 })) {
      const tuple = rule.head.args.map((x) => resolve(x, env));
      const id = JSON.stringify(tuple);
      const old = t.get(id)?.when ?? 0;
      const next = d.or(old, when);
      if (old !== next) {
        t.set(id, { tuple, when: next });
        changed = true;
      }
    }
    return changed;
  }
  const rules = stratify(db, d);
  for (const rank of [...new Set(rules.map((r) => r.rank))].sort(
    (a, b) => a - b
  )) {
    const layer = rules.filter((r) => r.rank === rank);
    let affected = layer;
    while (affected.length) {
      const delta = new Set<string>();
      for (const r of affected) {
        if (derive(r.rule)) {
          delta.add(r.name);
        }
      }
      affected = layer.filter((r) => r.reads.some((x) => delta.has(x.name)));
    }
  }
  let safe = 1;
  for (const { assert, query } of db.invariants) {
    let matches = 0;
    for (const body of query.bodies) {
      for (const x of body) {
        inspect(x);
      }
      matches = d.or(matches, truth(body, new Map()));
    }
    safe = d.and(safe, assert === "none" ? d.not(matches) : matches);
  }
  return safe;
}
function plain(form: unknown) {
  if (!Array.isArray(form)) {
    return false;
  }
  const [op, ...parts] = form;
  if (op === "relation") {
    return parts.length === 2;
  }
  if (op === "fact") {
    return parts.every(
      (a) =>
        Array.isArray(a) &&
        a
          .slice(1)
          .every(
            (x) =>
              scalar(x) ||
              (Array.isArray(x) && x[0] === "quote" && scalar(x[1]))
          )
    );
  }
  return op === "rule" || op === "invariant";
}
// A fixed order is necessary for reduction, but need not be the tie order.
// Keep inputs of neighboring ground clauses close even in shuffled requests.
function ordering(p: MakeTrueProblem) {
  const byAtom = new Map<string, number[]>();
  for (const [i, a] of p.actions.entries()) {
    const key = JSON.stringify(a.edit[1]);
    byAtom.set(key, [...(byAtom.get(key) ?? []), i]);
  }
  const order = new Set<number>();
  function walk(goal: Goal) {
    for (const i of byAtom.get(JSON.stringify(goal)) ?? []) {
      order.add(i);
    }
    for (const child of goal) {
      if (Array.isArray(child)) {
        walk(child as unknown as Goal);
      }
    }
  }
  walk(p.goal);
  for (const guard of p.preserve) {
    walk(guard.atom);
  }
  for (const i of p.actions.keys()) {
    order.add(i);
  }
  const indices = [...order];
  return {
    bits: p.actions.map((_, i) => indices.indexOf(i)),
    actions: indices.map(
      (i) => p.actions[i] as MakeTrueProblem["actions"][number]
    ),
  };
}
export function lineage(
  runtime: Runtime,
  p: MakeTrueProblem,
  db: LogicDatabase,
  probe: string
) {
  supported(
    p.program.slice(1).every(plain) && !db.schemas.size && !db.definitions.size
  );
  const d = new Families(runtime.charge);
  const { actions, bits } = ordering(p);
  const tables = sources({ ...p, actions }, db, d);
  let safe = materialize(d, tables, db);
  const claim = (i: number) =>
    table(tables, probe).get(JSON.stringify([i]))?.when ?? 0;
  for (const i of p.preserve.keys()) {
    safe = d.and(safe, claim(i + 1));
  }
  for (const lock of p.protect ?? []) {
    const except = new Set(lock.except.map((a) => JSON.stringify(a.slice(1))));
    for (const [key, { when }] of table(tables, lock.relation)) {
      if (!except.has(key)) {
        safe = d.and(safe, d.contains(when, new Set()) ? when : d.not(when));
      }
    }
  }
  supported(d.contains(safe, new Set()));
  return { d, safe, goal: claim(0), bits, costs: actions.map((a) => a.cost) };
}
export type Domain = ReturnType<typeof lineage>;
