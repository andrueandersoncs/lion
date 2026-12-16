import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import ts from "typescript";
import { beforeAll } from "vitest";
import { inventory } from "../implicit/inventory.mjs";
import { census, checkTarget, rowsFor } from "./catalog.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };

beforeAll(() => {
  // Reverse direction. Follow the output headers via the earlier inventory,
  // and count *only* names in syntactic head position in theorem expressions.
  const { rows, counts, totals } = census();
  const { specs } = inventory();
  expect(counts.map((x) => x.path)).toEqual(Object.keys(specs).sort());
  expect(counts.flatMap((x) => x.extras)).toEqual(["__get"]);
  expect(totals).toMatchObject({
    theorems: 328,
    defaultProve: 189,
    prove: 324,
    invariant: 4,
    calc: 0,
    local: 488,
    private: 193,
    exported: 295,
    explicit: 8,
    mentionedExports: 288,
    privateOnly: 4,
    mixed: 4,
  });
  const seed = JSON.parse(
    readFileSync(new URL("../seed/coverage.json", import.meta.url), "utf8")
  );
  expect(counts.map((x) => x.path)).toEqual(
    seed.rows
      .filter((x) => ["generatedCore", "generatedTool"].includes(x[3]))
      .map((x) => x[2])
      .sort()
  );
  for (const row of rows) {
    const { functions, theorems } = JSON.parse(specs[row.path]);
    const theorem = theorems[row.index];
    expect(row.name).toBe(theorem.name);
    const heads = new Set();
    const queue = [theorem.goal ?? theorem.spec];
    while (queue.length) {
      const v = queue.pop();
      if (v === null || typeof v !== "object") {
        continue;
      }
      if (Array.isArray(v)) {
        if (v[0] === "quote") {
          continue;
        }
        heads.add(v[0]);
      }
      queue.push(...Object.values(v));
    }
    expect(row.mentioned).toEqual(
      functions.filter((f) => heads.has(f.name)).map((f) => f.name)
    );
  }
});

const flag = Schema.Literals(["default", "explicit", "private", "runtime"]);
const params = Arbitrary.array(Arbitrary.schema(flag), {
  minLength: 1,
  maxLength: 12,
});
it.prop(
  "defaults, hidden declarations and quotations survive isolated changes to the referenced names",
  {
    params,
    mode: Schema.Literals(["default", "prove", "calc", "invariant"]),
    selection: Schema.Int,
  },
  ({ params, mode, selection }) => {
    const functions = params.map((v, i) => {
      const name = `f${i}`;
      if (v === "default") {
        return { name };
      }
      if (v === "runtime") {
        return { name, runtimeOnly: true, export: true };
      }
      return { name, export: v === "explicit" };
    });
    const active = params.flatMap((v, i) => (v === "runtime" ? [] : [i]));
    const selected = active.filter((i) => ((selection >> i) & 1) === 1);
    const asName = (i) => `f${i}`;
    const expr = [
      "and",
      ...functions.map(({ name }, i) =>
        selected.includes(i) ? [name] : ["quote", [name]]
      ),
      { f0: ["quote", { nested: ["f0"] }] },
      ["lambda", ["f0"], true],
      ["define", "f0", true],
    ];
    const kind = mode === "default" ? "prove" : mode;
    const claim = {
      name: "example",
      ...(mode === "default" ? {} : { kind }),
      [kind === "prove" ? "goal" : "spec"]: expr,
    };
    const [row] = rowsFor("example", { functions, theorems: [claim] });
    expect(row.local).toEqual(active.map(asName));
    expect(row.exported).toEqual(
      active.filter((i) => params[i] !== "private").map(asName)
    );
    expect(row.mentioned).toEqual(selected.map(asName));
    expect(row.kind).toBe(kind);
    expect(() =>
      rowsFor("example", {
        functions,
        theorems: [{ ...claim, kind: "unknown" }],
      })
    ).toThrow();
  },
  options
);

it.prop(
  "altered visibility, missing declarations and stale headers reject even a well-formed target",
  { i: Schema.Int, decl: Schema.Boolean, visible: Schema.Boolean },
  ({ i, decl, visible }) => {
    const name = `f${Math.abs(i)}`;
    const rows = rowsFor("example", {
      functions: [{ name, export: visible }],
      theorems: [{ name: "claim", goal: [name] }],
    });
    const show = (pub, code, claim = "claim") =>
      ts.createSourceFile(
        "unit.ts",
        [
          "// Generated from example by test",
          "/**",
          ` * - [prove] ${claim} (proved: true, proof/valid?: true)`,
          " */",
          (pub ? "export " : "") + code,
        ].join("\n"),
        ts.ScriptTarget.Latest
      );
    const code = decl
      ? `function ${name}(){return true}`
      : `const ${name}=()=>true`;
    expect(checkTarget(show(visible, code), rows)).toEqual([]);
    expect(() => checkTarget(show(!visible, code), rows)).toThrow();
    expect(() => checkTarget(show(false, ""), rows)).toThrow();
    expect(() => checkTarget(show(visible, code, "other"), rows)).toThrow();
  },
  options
);
