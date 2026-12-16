import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compiler } from "./lower.mjs";
import { execute, modes, pairs, ready, schedule } from "./modes.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const settings = { arbitrary: { runs } };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }));
const flags = Schema.Tuple([Schema.Boolean, Schema.Boolean]);
it.prop(
  "actual callback interruption precedes exactly the probes predicted by the ordered mode",
  { i: index, known: flags, free: flags, allow: Schema.Boolean, step: index },
  ({ i, known, free, allow, step }) => {
    const rule = modes[i];
    const inputs = { known: (j) => known[j], free: (j) => free[j], allow };
    const effects = [];
    const act = (fault) => ({
      known: (j) => {
        effects.push(["known", j]);
        if (fault && step === effects.length - 1) {
          throw fault;
        }
        return known[j];
      },
      free: (j, p) => {
        effects.push(["free", j, p]);
        if (fault && step === effects.length - 1) {
          throw fault;
        }
        return free[j];
      },
      allow,
    });
    const plan = schedule(rule);
    expect(execute(plan, act())).toBe(ready(rule, inputs));
    const history = effects.splice(0);
    const fault = new Error("probe");
    if (step < history.length) {
      expect(() => execute(plan, act(fault))).toThrow(fault);
      expect(effects).toEqual(history.slice(0, step + 1));
    } else {
      expect(execute(plan, act(fault))).toBe(ready(rule, inputs));
      expect(effects).toEqual(history);
    }
  },
  settings
);
it.prop(
  "every advertised binding direction has a distinguishing assignment",
  { index, side: Schema.Boolean },
  ({ index: i, side }) => {
    const rule = modes[i];
    const [target, source] = pairs(rule).at(side ? 0 : -1);
    const row = {
      known: (j) => j === source,
      free: (j) => j === target,
      allow: true,
    };
    const changed = rule.slice();
    changed[1 + target] = null;
    expect(ready(rule, row)).toBe(true);
    expect(ready(changed, row)).toBe(false);
    const bad = structuredClone(modes);
    bad[i] = changed;
    expect(() => compiler(bad)).toThrow();
  },
  settings
);
it.prop(
  "registered names agree in the binder set, mode role, producer table and check handler",
  { i: index, suffix: Schema.String },
  ({ i, suffix }) => {
    const table = structuredClone(modes);
    const name = `test/${suffix.replaceAll("$", "_")}`;
    table[i][0] = name;
    const role = table[i][1],
      key = JSON.stringify(name);
    const text = `  return $directions(literal);\n$binds(value)\n$role(${role})\n$handler(${i})`;
    const render = compiler(table);
    const value = render(text);
    expect(value).toContain(`isForm(literal, ${key})`);
    expect(value).toContain(
      `isForm(value, ${table.map(([k]) => JSON.stringify(k)).join(", ")})`
    );
    expect(value.endsWith(`${key}\n${key}: holdsBindingForm,`)).toBe(true);
    table[i][0] = table[(i + 1) % 3][0];
    expect(() => compiler(table)).toThrow();
    expect(render(text)).toBe(value);
  },
  settings
);
