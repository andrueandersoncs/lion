import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { evalLionSync } from "../../../packages/core/dist/index.mjs";
import { SPECIAL_FORM_NAMES } from "../../../packages/core/dist/schemas/index.mjs";
import { compare } from "./build.mjs";
import { forms, generate, project } from "./forms/generate.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const integer = (minimum, maximum) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const value = integer(-1000, 1000);
const name = Schema.Literals(SPECIAL_FORM_NAMES);
const schema = "src/schemas/evaluation.ts";
const array = "src/evaluation/base-forms/array.ts";
const reference = new Map(
  [schema, array].map((path) => [path, readFileSync(`packages/core/${path}`)])
);
const candidate = new Map(
  Object.entries(generate()).map(([path, code]) => [path, Buffer.from(code)])
);

// Tag every field once so a constant table or a cross-wired lookup fails.
const tagged = project(
  forms.map((entry, i) => ({
    ...entry,
    head: `"name${i}"`,
    key: `key${i}`,
    shape: `shape${i}`,
    target: `handler${i}`,
    usage: `help${i}`,
  }))
);

it.prop(
  "the same declaration supplies the name, shape, diagnostic and compiler",
  { name },
  ({ name: head }) => {
    expect(forms.map((f) => f.name)).toEqual(SPECIAL_FORM_NAMES);
    const i = SPECIAL_FORM_NAMES.indexOf(head);
    expect(tagged[schema]).toContain(`  "name${i}",`);
    expect(tagged[schema]).toContain(`  key${i}: shaped(shape${i}),`);
    expect(tagged[schema]).toContain(`  key${i}: 'help${i}',`);
    expect(tagged[array]).toContain(
      `  key${i}: (${forms[i].args ?? "form, scope"}) => handler${i}(`
    );
  },
  options
);

it.prop(
  "exact comparison rejects changed bytes, altered paths and empty trees",
  { path: Schema.Literals([schema, array]), offset: integer(0, 65_535) },
  ({ path, offset }) => {
    const bytes = candidate.get(path);
    const index = offset % bytes.length;
    const changed = Buffer.from(bytes);
    changed[index] = (changed[index] + 1) % 256;
    const damaged = (data) => new Map(candidate).set(path, data);
    const missing = new Map(candidate);
    missing.delete(path);
    const extra = `${path}.copy`;
    for (const data of [
      changed,
      bytes.subarray(0, index),
      candidate.get(path === schema ? array : schema),
    ]) {
      expect(() => compare(reference, damaged(data))).toThrow(
        `different bytes in ${path}`
      );
    }
    for (const tree of [
      new Map(candidate).set(extra, bytes),
      missing,
      new Map(missing).set(extra, bytes),
      new Map(),
    ]) {
      expect(() => compare(reference, tree)).toThrow("different file sets");
    }
    expect(() => compare(new Map(), new Map())).toThrow("empty reference");
    expect(compare(reference, new Map([...candidate].reverse()))).toEqual(
      compare(reference, reference)
    );
  },
  options
);

const nullary = new Map([
  ["begin", []],
  ["and", true],
  ["or", false],
  ["snapshot", ["begin"]],
]);
it.prop(
  "lexical shadowing precedes shape checks and leaves outer dispatch intact",
  { name, value },
  ({ name: head, value: n }) => {
    const call = [
      ["lambda", [head], [head]],
      ["lambda", [], n],
    ];
    expect(evalLionSync(call)).toBe(n);
    const outer = ["array/make", call, [head]];
    if (nullary.has(head)) {
      expect(evalLionSync(outer)).toEqual([n, nullary.get(head)]);
    } else {
      expect(() => evalLionSync(outer)).toThrow(
        expect.objectContaining({
          _tag: "MalformedFormError",
          form: head,
          expression: [head],
          usage: forms.find((f) => f.name === head).usage,
        })
      );
    }
  },
  options
);

it.prop(
  "Boolean short circuiting skips exactly the unneeded write",
  {
    op: Schema.Literals(["and", "or", "implies"]),
    value,
    result: Schema.Boolean,
  },
  ({ op, value: n, result }) => {
    const stop = op === "or";
    const run = (first) =>
      evalLionSync([
        "begin",
        ["define", "x", n],
        [
          "array/make",
          [op, first, ["begin", ["set!", "x", ["number/add", "x", 1]], result]],
          "x",
        ],
      ]);
    expect(run(stop)).toEqual([op !== "and", n]);
    expect(run(!stop)).toEqual([result, n + 1]);
  },
  options
);

it.prop(
  "the budget counts each snapshot, true query and identity call, skipping unreachable queries",
  {
    steps: Arbitrary.array(
      Arbitrary.schema(
        Schema.Literals(["snapshot", "query", "value/identity"])
      ),
      { minLength: 1, maxLength: 8 }
    ),
    value,
  },
  ({ steps, value: n }) => {
    const actions = steps.map((op) => (op === "snapshot" ? [op] : [op, true]));
    const program = ["begin", ["and", false, ["query", true]], ...actions, n];
    const run = (maxSteps) => evalLionSync(program, { limits: { maxSteps } });
    expect(run(steps.length)).toBe(n);
    expect(() => run(steps.length - 1)).toThrow(
      expect.objectContaining({
        _tag: "ResourceLimitError",
        actual: steps.length,
        limit: "steps",
        limitValue: steps.length - 1,
      })
    );
  },
  options
);
