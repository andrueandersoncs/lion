import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compile } from "./language.mjs";
import { migrate } from "./migrate.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const name = Schema.Literals([
  "m",
  "world",
  "model",
  "__proto__",
  "$old",
  "alpha",
]);
const size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }));
it.prop(
  "nested calls and repeated roles survive a fresh renaming with every explicit operand in order",
  { name, n: size, change: Schema.Boolean, multi: Schema.Boolean },
  ({ name, n, change, multi }) => {
    const sep = multi ? ",\n   " : ", ";
    const prefix = multi ? "\n   " : "";
    const parameters = Array.from({ length: n }, (_, i) => `k${i}: World`);
    const values = parameters.map(() => name);
    const top = (args) => `apply(${prefix}${args.join(sep)})`;
    const body = (wrapper) =>
      `function apply(a: World, b: Int, ${parameters.join(", ")}, last: Int){return b} function run(${name}: World){return ${wrapper}}`;
    const explicit = (x) => top([name, x, ...values, "tick(2)"]);
    const implicit = (x) => top([x, "tick(2)"]);
    const raw = body(explicit(explicit("tick(1)")));
    const reduced = body(implicit(implicit("tick(1)")));
    const migrated = migrate(raw);
    expect(migrated.counts.removed).toBe(2 * (n + 1));
    expect(migrated.source).toBe(reduced);
    expect(compile(reduced)).toBe(raw);
    const different = body(
      top([change ? "old" : name, "tick(3)", ...values, "tick(4)"])
    );
    expect(compile(different)).toBe(different);
    expect(migrate(different).counts.calls).toBe(change ? 0 : 1);
  },
  options
);
it.prop(
  "ambiguity, shadowing and missing arguments stay distinct from a full override",
  { name, n: size, trail: Schema.Boolean },
  ({ name, n, trail }) => {
    const f = `const get=(x: Int,w: World)=>w; function host(${name}: World){`;
    const alt = `x${n}`;
    const call = `get(${n}${trail ? "," : ""})`;
    const full = `get(${n}, ${name}${trail ? "," : ""})`;
    const inn = (s) => `${f}return ${s}}`;
    expect(compile(inn(call))).toBe(inn(full));
    expect(() => compile(inn(`((${alt}:World)=>${call})(0)`))).toThrow(
      "Incomplete application"
    );
    expect(() => compile(`${f}{let ${name}=0; return ${call}}}`)).toThrow(
      "Incomplete application"
    );
    expect(() => compile(inn("get()"))).toThrow("Incomplete application");
    const explicit = inn(`((${alt}:World)=>${full})(0)`);
    expect(compile(explicit)).toBe(explicit);
    expect(
      compile(inn(call.replace("(", "(\n/*once*/"))).split("/*once*/")
    ).toHaveLength(2);
  },
  options
);
