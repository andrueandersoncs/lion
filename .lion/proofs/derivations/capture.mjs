// Source-only adapter. Capture the full positive model once, using native
// joins before explanation selection. No hook into incremental execution.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { safeStdlib } from "../../../packages/core/src/index.ts";
import { isPlainRule } from "../../../packages/core/src/logic/compile.ts";
import {
  LogicDatabase,
  reading,
} from "../../../packages/core/src/logic/database.ts";
import {
  complete,
  matches,
  plainTuple,
} from "../../../packages/core/src/logic/model.ts";
import {
  Atom,
  compareValues,
  LogicVariable,
  termVariables,
} from "../../../packages/core/src/logic/terms.ts";
import { LionEnvironmentService } from "../../../packages/core/src/services/evaluation.ts";

export const key = (x) => JSON.stringify(x);
export const present = (mask, i) => (mask & (2 ** i)) !== 0;
export function program(input, mask) {
  const facts = [
    ...input.fixed,
    ...input.optional.filter((_, i) => present(mask, i)),
  ];
  return [
    "begin",
    ...input.declarations,
    ...(facts.length ? [["fact", ...facts]] : []),
    ...input.rules,
  ];
}

const scalar = (x) =>
  typeof x === "string" || typeof x === "boolean" || Number.isSafeInteger(x);
const plain = (a) =>
  a instanceof Atom &&
  !a.relation.computed &&
  a.args.every((x) => x instanceof LogicVariable || scalar(x));
function template(rule) {
  ok(
    isPlainRule(rule) &&
      plain(rule.head) &&
      rule.body.length &&
      rule.body.every(plain)
  );
  const names = [...new Set(rule.body.flatMap(termVariables))];
  const term = (x) => {
    if (!(x instanceof LogicVariable)) {
      return x;
    }
    const slot = names.indexOf(x.name);
    ok(slot >= 0);
    return { slot };
  };
  const atoms = [rule.head, ...rule.body];
  return {
    names,
    atoms,
    pattern: atoms.map((a) => [a.relation.name, ...a.args.map(term)]),
  };
}
export function expand(pattern, values) {
  return pattern.map((a) =>
    a.map((x) => (typeof x === "object" ? values[x.slot] : x))
  );
}
// Reverse the encoding without a lookup, a join or the original binding map.
function recover(pattern, body) {
  const values = [];
  for (const [i, atom] of pattern.slice(1).entries()) {
    for (const [j, x] of atom.entries()) {
      if (typeof x === "object") {
        values[x.slot] = body[i][j];
      }
    }
  }
  return values;
}
export function capture(input) {
  const database = new LogicDatabase({ goalDirected: false });
  let env;
  ok(input.declarations.every((d) => d.length === 3 && d[0] === "relation"));
  Effect.runSync(
    run(program(input, 2 ** input.optional.length - 1), safeStdlib, {
      database,
      onTopEnvironment: (e) => {
        env = e;
      },
    })
  );
  const groups = {},
    templates = [],
    instances = [],
    direct = [];
  const work = reading(database, (model) =>
    Effect.gen(function* () {
      strictEqual(model.rules.length, input.rules.length);
      for (const [id, r] of model.rules.entries()) {
        const relation = r.head.relation.name;
        const group = model.strata.get(relation);
        ok(group && !group.wellFounded);
        groups[relation] = [...group.members].sort()[0];
        yield* complete(model, relation);
        const { names, atoms, pattern } = template(r);
        templates.push({ source: r.source, pattern });
        const answers = yield* matches(model, r.body);
        const rows = answers.map((vars) => {
          const values = names.map((n) => vars.get(n));
          ok(values.every(scalar));
          const actual = atoms.map((a) => [
            a.relation.name,
            ...plainTuple(a.args, vars),
          ]);
          deepStrictEqual(expand(pattern, values), actual);
          deepStrictEqual(recover(pattern, actual.slice(1)), values);
          direct.push(actual);
          return values;
        });
        for (const values of rows.sort(compareValues)) {
          instances.push([id, values]);
        }
      }
    })
  );
  Effect.runSync(work.pipe(Effect.provideService(LionEnvironmentService, env)));
  const encoded = JSON.parse(key({ groups, templates, instances }));
  strictEqual(new Set(instances.map(key)).size, instances.length);
  return { encoded, direct };
}
