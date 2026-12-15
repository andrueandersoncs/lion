// Symbolic reachability of cited input facts. A failed search exposes the
// successful premises of every stopped route, then explains the missing goal.
// Read the literal plans from the fixed declarations, including dead rules.
import { ok } from "node:assert/strict";
import { createSession } from "../../../packages/core/src/index.ts";
import { planLiterals } from "../../../packages/core/src/logic/compile.ts";
import { LogicVariable } from "../../../packages/core/src/logic/terms.ts";
import { key } from "../derivations/capture.mjs";

function bind(pattern, args, prior) {
  const env = new Map(prior);
  for (const [i, x] of pattern.entries()) {
    const v = args[i];
    if (v === null) {
      continue;
    }
    if (x instanceof LogicVariable) {
      if (env.has(x.name) && env.get(x.name) !== v) {
        return;
      }
      env.set(x.name, v);
    } else if (x !== v) {
      return;
    }
  }
  return env;
}
export function prefix(input, m) {
  const db = createSession();
  db.evalSync(["begin", ...input.declarations, ...input.rules]);
  const rules = db.database.rules;
  const { atoms, truth, d, apps, won } = m;
  // The fixed fragment has no values other than scalars. Null represents
  // an unbound position, with distinct variables for separate positions.
  function partial(literal, env) {
    const free = new Set();
    return [
      literal.relation.name,
      ...literal.args.map((x) => {
        if (!(x instanceof LogicVariable)) {
          return x;
        }
        if (env.has(x.name)) {
          return env.get(x.name);
        }
        ok(!free.has(x.name), "repeated open position");
        free.add(x.name);
        return null;
      }),
    ];
  }
  function propagate(initial) {
    const reached = [...initial];
    for (let step = 0; step <= atoms.length; step++) {
      let changed = false;
      for (const [i, { head, body }] of apps.entries()) {
        const chosen = d.and(reached[head], won[i]);
        if (chosen === 0) {
          continue;
        }
        for (const child of body) {
          const next = d.or(reached[child], chosen);
          if (next !== reached[child]) {
            changed = true;
          }
          reached[child] = next;
        }
      }
      if (!changed) {
        return reached.slice(0, input.optional.length);
      }
    }
    throw new Error("proof propagation did not settle");
  }
  return (root) => {
    const reached = atoms.map(() => 0);
    reached[root] = truth[root];
    const success = propagate(reached);
    const told = new Map(),
      pending = [];
    function missing(goal, condition) {
      if (condition === 0) {
        return;
      }
      const id = key(goal);
      const known = told.get(id) ?? 0;
      const fresh = d.and(condition, d.not(known));
      if (fresh === 0) {
        return;
      }
      told.set(id, d.or(known, fresh));
      pending.push({ goal, fresh });
    }
    missing(atoms[root], d.not(truth[root]));
    while (pending.length) {
      const { goal, fresh } = pending.pop();
      for (const rule of rules) {
        if (rule.head.relation.name !== goal[0]) {
          continue;
        }
        const start = bind(rule.head.args, goal.slice(1), []);
        if (!start) {
          continue;
        }
        const body = planLiterals(rule.body, start.keys());
        let rows = [{ env: start, condition: fresh }];
        for (const literal of body) {
          const next = [];
          for (const { env, condition } of rows) {
            let any = 0;
            for (const [j, atom] of atoms.entries()) {
              if (atom[0] !== literal.relation.name) {
                continue;
              }
              const extended = bind(literal.args, atom.slice(1), env);
              if (!extended) {
                continue;
              }
              const pass = d.and(condition, truth[j]);
              if (pass === 0) {
                continue;
              }
              reached[j] = d.or(reached[j], pass);
              any = d.or(any, pass);
              next.push({ env: extended, condition: pass });
            }
            const fail = d.and(condition, d.not(any));
            if (fail) {
              missing(partial(literal, env), fail);
            }
          }
          rows = next;
        }
        ok(rows.length === 0, "a missing call produced a complete match");
      }
    }
    return { success, full: propagate(reached), missing: told.size };
  };
}
