import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { lion, specification, typescript } from "./census.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 12 }));

it.prop(
  "only adjacent same-operator links share a site, and prefix ! excludes non-null assertions",
  {
    count: size,
    link: Schema.Literals(["&&", "||", "??"]),
    op: Schema.Literals([
      "===",
      "!==",
      ">",
      "<",
      ">=",
      "<=",
      "instanceof",
      "in",
    ]),
  },
  ({ count, link, op }) => {
    const path = new Array(count).fill(`!(x! ${op} y)`).join(link);
    const text = `/* x === y */ function f(x=true){ x ??= 'x < z'; return (${path}) ${link} (${path}) ${link} x?.ok; }`;
    expect(typescript({ "example.ts": text })).toMatchObject({
      edges: count * 2,
      groups: 3,
      controls: 4,
      relations: count * 4,
      relation: { [op]: count * 2, "!": count * 2 },
      omitted: { "??=": 1, "default initializer": 1 },
    });
  },
  options
);

it.prop(
  "Lion counts non-else tests, groups and fallback choices once and skips quoted data and binders",
  {
    count: size,
    op: Schema.Literals(["and", "or"]),
    get: Schema.Literals(["object/get", "array/at", "array/find"]),
    fallback: Schema.Boolean,
  },
  ({ count, op, get, fallback }) => {
    const call = [get, "a", "b", ...(fallback ? [false] : [])];
    const clause = [
      ["not", ["=", call, false]],
      ["quote", call],
    ];
    const body = [
      "cond",
      ...new Array(count).fill(clause),
      ["else", [op, ...new Array(count).fill(true)]],
    ];
    const row = lion(["lambda", ["not", "and", "="], body]);
    expect(row).toMatchObject({
      controls: 1 + count * (1 + Number(fallback)),
      relations: count * 2,
      groups: 1,
      edges: count - 1,
    });
    expect(() => lion(body.slice(0, -1))).toThrow();
    expect(() => lion([...body, clause])).toThrow();
    expect(() => lion([get, "a"])).toThrow();
    expect(() => lion([get, "a", "b", true, false])).toThrow();
  },
  options
);

const path = "specs/contract-elision-kernel.lion.json";
const data = readFileSync(path, "utf8");
it.prop(
  "missing, extra and substituted sources fail, and the grammar rejects undeclared calls even with matching text",
  { tag: size, changed: Schema.Boolean },
  ({ tag, changed }) => {
    const key = `sample-${tag}.json`;
    const valid = { [key]: data };
    const fault = JSON.parse(data);
    fault.functions[0].body = [`undeclared${tag}`, changed];
    const invalid = { [key]: JSON.stringify(fault) };
    expect(specification(valid, valid).specs.total).toBe(3);
    for (const bad of [{}, { ...valid, [path]: data }, invalid]) {
      expect(() => specification(bad, valid)).toThrow();
    }
    expect(() => specification(invalid, invalid)).toThrow();
    fault.functions[0].body = ["shouldElideSite", changed];
    const wrongArity = { [key]: JSON.stringify(fault) };
    expect(() => specification(wrongArity, wrongArity)).toThrow(/accepts 2/);
  },
  options
);
