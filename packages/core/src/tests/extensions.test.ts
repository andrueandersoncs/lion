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
  type JsonExpr,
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

  it.prop(
    "formatLionProgram formats S-expressions head-inline, hugs closing brackets, preserves key order, and is idempotent",
    [intRange(1, 50), intRange(1, 50)],
    ([a, b]) => {
      const prog: JsonExpr = [
        "let",
        [
          [
            "expr",
            [
              "concat",
              ["quote", ["+"]],
              ["list", ["rat", a, 10], ["rat", b, 10]],
            ],
          ],
          [
            "check",
            [
              "fn",
              ["n"],
              ["if", [">", "n", 0], ["and", true, ["=", "n", a]], false],
            ],
          ],
        ],
        {
          exactSum: ["eval", "expr"],
          equalsExpected: ["=", ["eval", "expr"], ["rat", a + b, 10]],
          canonicalKeys: ["keys", { z: a, a: b }],
          nestedMatrix: [
            [a, b, a + b],
            [a * 2, b * 2, (a + b) * 2],
            [a * 3, b * 3, (a + b) * 3],
            [a * 4, b * 4, (a + b) * 4],
          ],
        },
      ];
      const formatted = formatLionProgram(prog);
      // 1. Exact JSON roundtrip including unsorted object key order (`z` before `a`, `exactSum` before `canonicalKeys`)
      expect(JSON.stringify(JSON.parse(formatted))).toBe(JSON.stringify(prog));
      // 2. Strict idempotence
      expect(formatLionProgram(JSON.parse(formatted) as JsonExpr)).toBe(
        formatted
      );
      // 3. S-expression layout: opens directly with `["let",` (never `[\n  "let"`),
      //    keeps readable `, ` inline spacing, and hugs closing brackets (`}]`)
      expect(formatted.startsWith('["let",\n')).toBe(true);
      expect(formatted).not.toMatch(/\[\n\s+"(?:let|fn|if|concat|rat)"/);
      expect(formatted).toContain(`["rat", ${a}, 10]`);
      expect(formatted).toContain(`{"z": ${a}, "a": ${b}}`);
      expect(formatted.endsWith("}]\n")).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "analyze matches eval for recursive let-bound fn while rejecting non-fn self-reference and shadowed fn",
    [intRange(0, 15)],
    ([n]) => {
      const recProg: JsonExpr = [
        "let",
        [
          [
            "sumDown",
            [
              "fn",
              ["k", "acc"],
              [
                "if",
                ["<=", "k", 0],
                "acc",
                ["sumDown", ["-", "k", 1], ["+", "acc", "k"]],
              ],
            ],
          ],
        ],
        ["sumDown", n, 0],
      ];
      expect(analyze(recProg).diagnostics).toEqual([]);
      const out = createKernel().eval(recProg);
      expect(out.tag).toBe("ok");
      if (out.tag === "ok") {
        const expected = BigInt((n * (n + 1)) / 2);
        expect(valEq(out.value as never, vRat(rat(expected)))).toBe(true);
      }

      // Non-fn self-reference must still report unbound-symbol
      const badSelf: JsonExpr = ["let", [["self", "self"]], "self"];
      expect(
        analyze(badSelf).diagnostics.some(
          (d) => d.code === "unbound-symbol" && d.message.includes('"self"')
        )
      ).toBe(true);

      // Shadowed "fn" disables recursive fn binding, matching eval.ts
      const shadowedFn: JsonExpr = [
        "let",
        [
          ["fn", 1],
          ["g", ["fn", ["x"], ["g", "x"]]],
        ],
        "g",
      ];
      expect(
        analyze(shadowedFn).diagnostics.some(
          (d) => d.code === "unbound-symbol" && d.message.includes('"g"')
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "analyze tracks match/catch/handle binders, walks logic forms, and classifies effectful forms accurately",
    [intRange(1, 50)],
    ([n]) => {
      const boundProg: JsonExpr = [
        "begin",
        [
          "match",
          ["adt", "Some", n],
          [
            ["adt", "Some", "v"],
            ["+", "v", 1],
          ],
          ["_", 0],
        ],
        ["catch", ["raise", ["quote", "boom"]], "errVal", "errVal"],
        [
          "handle",
          ["perform", "ask", n],
          [["ask", "arg", "k", ["k", ["+", "arg", 1]]]],
        ],
      ];
      const boundRep = analyze(boundProg);
      expect(boundRep.diagnostics).toEqual([]);
      expect(boundRep.root.effectTier).toBe("effect");

      for (const effectForm of [
        ["eval", ["quote", n]],
        ["delay", n],
        ["force", ["delay", n]],
        ["catch", n, "e", "e"],
        ["handle", n, []],
      ] as readonly JsonExpr[]) {
        expect(analyze(effectForm).root.effectTier).toBe("effect");
      }

      const logicWithHoleAndUnbound: JsonExpr = [
        "begin",
        [
          "assuming",
          [["p", "missingAssumed", ["hole", "h1"]]],
          ["truth", ["p", "missingTruth"]],
        ],
        [
          "rule",
          "r_chk",
          ["q", "?x"],
          ["p", "?x"],
          ["when", ["=", "?x", "missingWhen"]],
          ["bind", "?y", ["+", "?x", "missingBind"]],
        ],
        ["query", ["p", "missingQuery", "?x"]],
      ];
      const logicRep = analyze(logicWithHoleAndUnbound);
      const msgs = logicRep.diagnostics.map((d) => d.message);
      expect(msgs.some((m) => m.includes('"missingAssumed"'))).toBe(true);
      expect(msgs.some((m) => m.includes('"missingTruth"'))).toBe(true);
      expect(msgs.some((m) => m.includes('"missingWhen"'))).toBe(true);
      expect(msgs.some((m) => m.includes('"missingBind"'))).toBe(true);
      expect(msgs.some((m) => m.includes('"missingQuery"'))).toBe(true);
      expect(logicRep.holes.map((h) => h.label)).toEqual(["h1"]);

      // Batch B: letrec mutual binders, handle return binder, and richer match patterns/guards
      const batchBProg: JsonExpr = [
        "letrec",
        [
          [
            "even",
            ["fn", ["k"], ["if", ["=", "k", 0], true, ["odd", ["-", "k", 1]]]],
          ],
          [
            "odd",
            [
              "fn",
              ["k"],
              ["if", ["=", "k", 0], false, ["even", ["-", "k", 1]]],
            ],
          ],
        ],
        [
          "handle",
          [
            "match",
            { a: n },
            [["obj", { a: "v" }], ["when", ["even", "v"]], "v"],
            [
              ["as", "w", ["or", ["adt", "X", "y"], ["adt", "Y", "y"]]],
              ["list", "w", "y"],
            ],
            ["_", 0],
          ],
          [["op", "arg", "k", ["k", "arg"]]],
          ["ret", ["+", "ret", 1]],
        ],
      ];
      expect(analyze(batchBProg).diagnostics).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );
});
