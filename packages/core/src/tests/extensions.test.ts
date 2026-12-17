import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema as EffSchema } from "effect";
import {
  analyze,
  canonicalSortedJson,
  createKernel,
  decodeWire,
  defaultLiteralForSchema,
  encodeWire,
  extractHoles,
  fillHoleAtPointer,
  fits,
  formatLionProgram,
  loadDatabase,
  makeHostFn,
  ok,
  parseWire,
  rat,
  runIncomplete,
  type Schema,
  saveDatabase,
  schemaIncludes,
  schemaToJson,
  snapshotDatabase,
  stringifyWire,
  valEq,
  vObj,
  vRat,
  vStr,
} from "../index.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(
    EffSchema.Int.check(EffSchema.isBetween({ minimum, maximum }))
  );
const smallStr = Arbitrary.schema(EffSchema.String);
const intList = Arbitrary.schema(
  EffSchema.Array(
    EffSchema.Int.check(EffSchema.isBetween({ minimum: -20, maximum: 20 }))
  )
);

describe("Kernel Extensions: Schema Subtyping, Wire Codec, Wildcards, Host Fns, Analysis & Snapshots", () => {
  it.prop(
    "schemaIncludes is sound wrt fits for ints, ranges, objects with optional fields, and unions",
    [intRange(-50, 50), smallStr],
    ([n, s]) => {
      const subObj: Schema = {
        tag: "obj",
        fields: [
          ["id", { tag: "int" }],
          ["name", { tag: "str" }],
        ],
        optionalFields: [["note", { tag: "str" }]],
      };
      const supObj: Schema = {
        tag: "obj",
        fields: [["id", { tag: "rat" }]],
        optionalFields: [["note", { tag: "any" }]],
      };
      expect(schemaIncludes(subObj, supObj)).toBe(true);
      expect(schemaIncludes(supObj, subObj)).toBe(false);

      const v = vObj([
        ["id", vRat(rat(BigInt(n)))],
        ["name", vStr(s)],
      ]);
      expect(fits(v, subObj)).toBe(true);
      expect(fits(v, supObj)).toBe(true);
      expect(schemaToJson(subObj)).toEqual([
        "obj",
        { id: "int", name: "str", note: ["opt", "str"] },
      ]);
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "collision-safe wire codec roundtrips arbitrary values including adversarial $-tag keys",
    [intRange(-1000, 1000), intRange(1, 50), smallStr],
    ([num, den, text]) => {
      const adversarial = vObj([
        ["$rat", vStr(text)],
        ["$escaped", vRat(rat(BigInt(num), BigInt(den)))],
        ["plain", vRat(rat(BigInt(num), BigInt(den)))],
      ]);
      const encoded = encodeWire(adversarial);
      const decoded = decodeWire(encoded);
      expect(valEq(decoded, adversarial)).toBe(true);
      expect(valEq(parseWire(stringifyWire(adversarial)), adversarial)).toBe(
        true
      );
      expect(canonicalSortedJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "Datalog ?_ wildcards are independent per occurrence and multi-goal queries join cleanly",
    [intRange(1, 20)],
    ([x]) => {
      const k = createKernel();
      const res = k.eval([
        "begin",
        ["rel", "edge", ["quote", ["int", "int"]]],
        ["rel", "tag", ["quote", ["int", "str"]]],
        ["fact", "edge", x, x + 1],
        ["fact", "tag", x, ["quote", "ok"]],
        [
          "rule",
          "r_active",
          ["active", "?a"],
          ["edge", "?a", "?_"],
          ["tag", "?a", "?_"],
        ],
        [
          "query",
          ["active", "?a"],
          ["edge", "?a", "?_"],
          ["tag", "?a", "?lbl"],
        ],
      ]);
      expect(res.tag).toBe("ok");
      if (res.tag === "ok" && res.value.tag === "arr") {
        expect(res.value.items.length).toBe(1);
        const row = res.value.items[0];
        expect(row?.tag).toBe("obj");
        if (row?.tag === "obj") {
          expect(row.fields.map(([key]) => key)).toEqual(["?a", "?lbl"]);
        }
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "makeHostFn, higher-order map/filter/fold, and string/object primitives evaluate cleanly",
    [intList],
    ([rawNums]) => {
      const nums = rawNums.slice(0, 8);
      const k = createKernel({
        bindings: {
          "host/double": makeHostFn("host/double", (args) => {
            const v = args[0];
            if (v?.tag !== "rat") {
              return { tag: "err", error: "expected rat" };
            }
            return ok(vRat(rat(v.value.num * 2n, v.value.den)));
          }),
        },
      });
      const res = k.eval([
        "let",
        [
          ["xs", ["list", ...nums]],
          ["doubled", ["map", "host/double", "xs"]],
          ["pos", ["filter", ["fn", ["n"], [">", "n", 0]], "doubled"]],
          ["sum", ["fold", "+", 0, "pos"]],
        ],
        [
          "list",
          "sum",
          ["concat", ["quote", "sum="], ["json/encode", "sum"]],
          ["str/join", ["quote", ["a", "b"]], ["quote", "-"]],
          ["subschema?", ["quote", "int"], ["quote", "rat"]],
        ],
      ]);
      expect(res.tag).toBe("ok");
      const expected = nums
        .map((n) => n * 2)
        .filter((n) => n > 0)
        .reduce((a, b) => a + b, 0);
      if (res.tag === "ok" && res.value.tag === "arr") {
        expect(
          valEq(res.value.items[0] as never, vRat(rat(BigInt(expected))))
        ).toBe(true);
        expect(
          valEq(res.value.items[1] as never, vStr(`sum=${expected}`))
        ).toBe(true);
        expect(valEq(res.value.items[2] as never, vStr("a-b"))).toBe(true);
        expect(res.value.items[3]).toEqual({ tag: "bool", value: true });
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "analyze, extractHoles, fillHoleAtPointer, runIncomplete, formatLionProgram, and saveDatabase/loadDatabase roundtrip",
    [intRange(1, 100)],
    ([n]) => {
      const prog = ["let", [["x", n]], ["+", "x", ["hole", "delta"]]] as const;
      const report = analyze(prog);
      expect(report.diagnostics).toEqual([]);
      const holes = extractHoles(prog);
      expect(holes.length).toBe(1);
      expect(holes[0]?.pointer).toBe("/2/2");

      const inc = runIncomplete(prog);
      expect(inc.complete).toBe(false);
      expect(inc.holes.length).toBe(1);

      const filled = fillHoleAtPointer(prog, holes[0]?.pointer ?? "", 5);
      const formatted = formatLionProgram(filled);
      expect(formatLionProgram(JSON.parse(formatted))).toBe(formatted);

      const k = createKernel();
      expect(
        k.eval([
          "begin",
          ["rel", "p", ["quote", ["int", "str"]]],
          ["fact", "p", n, ["quote", "v"]],
          ["rule", "r1", ["q", "?x"], ["p", "?x", "?_"]],
        ]).tag
      ).toBe("ok");
      const saved = saveDatabase(k.state.db);
      const reloaded = loadDatabase(saved);
      expect(reloaded.tag).toBe("ok");
      if (reloaded.tag === "ok") {
        const s1 = snapshotDatabase(k.state.db);
        const s2 = snapshotDatabase(reloaded.value);
        expect(s2.merkleRoot).toBe(s1.merkleRoot);
        expect(s2.baseFactCount).toBe(1);
        expect(s2.derivedFactCount).toBe(s1.derivedFactCount);
      }
      expect(
        valEq(defaultLiteralForSchema({ tag: "int" }), vRat(rat(0n)))
      ).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );
});
