/**
 * The lint of a program read as data finds a list written as a bare array
 * where running the program finds it: it warns of a program exactly when
 * running it is refused with the note that the array is a call, and of no
 * other, whether the list stands in a find or a rule, in `in` or `=`, and
 * whether a goal before it binds its first variable but not the rest.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { factsOf, lint } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import {
  classifyEffectTier,
  LINEAR_EFFECT_OPS,
  MARKOV_EFFECT_OPS,
} from "@/logic/calm-kernel";
import { stdlib } from "@/modules";

const boolean = Arbitrary.schema(Schema.Boolean);
const width = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 3 }))
);
const NAMES = ["?a", "?b", "?c"];
const NOTE = "since an array is always a call";

describe("the lint of a list written as a call", () => {
  it.effect.prop(
    "warns of a program exactly when running it is refused with the note that the array is a call",
    {
      bare: boolean,
      bindAll: boolean,
      bindFirst: boolean,
      inRule: boolean,
      outside: boolean,
      useIn: boolean,
      wide: width,
    },
    ({ bare, bindAll, bindFirst, inRule, outside, useIn, wide }) =>
      Effect.gen(function* () {
        const names = NAMES.slice(0, wide);
        const pattern = bare ? names : ["array/make", ...names];
        const tuple = names.map((_, at) => at + 1);
        const goal = useIn
          ? ["in", pattern, ["quote", [tuple]]]
          : ["=", pattern, ["quote", tuple]];
        let bound: string[] = [];
        if (bindAll) {
          bound = names;
        } else if (bindFirst) {
          bound = names.slice(0, 1);
        }
        const goals = [...bound.map((name) => ["n", name]), goal];
        const declare = [
          ["relation", "n", ["x"]],
          ["fact", ["n", 1]],
        ];
        // Outside a rule, a find, or a query the array is plain code, a
        // call of a logic variable that waits, and no goal at all.
        const plain = [
          "begin",
          ...declare,
          ["define", "later", ["lambda", [], pattern]],
          1,
        ];
        const inLogic = inRule
          ? [
              "begin",
              ...declare,
              ["relation", "r", names.map((n) => n.slice(1))],
              ["rule", ["r", ...names], ...goals],
              ["find", ["array/make", ...names], ["r", ...names]],
            ]
          : [
              "begin",
              ...declare,
              ["find", ["array/make", ...names], ["and", ...goals]],
            ];
        const program = outside ? plain : inLogic;
        const linted = yield* lint(program);
        const failed = yield* run(program, stdlib).pipe(
          Effect.map(() => ""),
          Effect.catch((error) => Effect.succeed(String(error)))
        );
        expect(linted.length > 0).toBe(failed.includes(NOTE));
        // A list whose variables goals before it bind all is a call that
        // runs, which the lint leaves to plain code; one with a variable
        // left that nothing binds cannot run.
        expect(linted.length > 0).toBe(bare && !bindAll && !outside);
        for (const each of linted) {
          expect(each.warning).toContain(NOTE);
          expect(each.warning).toContain(
            `["array/make",${names.map((n) => JSON.stringify(n)).join(",")}]`
          );
        }
      })
  );

  it.prop(
    "reads a program as one term for each value it holds, each named by its JSON pointer once",
    {
      program: Arbitrary.schema(
        Schema.Array(
          Schema.Union([
            Schema.String,
            Schema.Number,
            Schema.Array(Schema.String),
          ])
        )
      ),
    },
    ({ program }) => {
      const terms = factsOf(program).filter(
        ([relation]) => relation === "term"
      );
      const count = (value: unknown): number =>
        Array.isArray(value) ? 1 + value.reduce((n, v) => n + count(v), 0) : 1;
      expect(terms.length).toBe(count(program));
      expect(new Set(terms.map(([, at]) => at)).size).toBe(terms.length);
    }
  );

  it.effect.prop(
    "does not falsely flag exists-quantified uninterpreted calls or quoted proof terms",
    {
      bindFn: boolean,
      quoted: boolean,
      wide: width,
    },
    ({ bindFn, quoted, wide }) =>
      Effect.gen(function* () {
        const args = ["?x", "?y"].slice(0, wide - 1);
        const call = ["?f", ...args];
        const quantified = bindFn ? ["?f", ...args] : args;
        const program = quoted
          ? ["begin", ["query", ["=", ["quote", call], ["quote", call]]]]
          : [
              "begin",
              [
                "query",
                [
                  "not",
                  [
                    "exists",
                    quantified,
                    ["and", ["=", "?x", 1], ["not", ["=", call, call]]],
                  ],
                ],
              ],
            ];
        const linted = yield* lint(program);
        const flagged = linted.some((item) => item.warning.includes(NOTE));
        expect(flagged).toBe(!(quoted || bindFn));
      })
  );

  it.effect.prop(
    "proxy-length-rule warns iff a rule filters on string/length >= 100 without a string content predicate",
    {
      hasContentCheck: boolean,
      threshold: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ hasContentCheck, threshold }) =>
      Effect.gen(function* () {
        const body: unknown[] = [
          ["rollout", "?r", "?txt"],
          ["number/greaterThan", ["string/length", "?txt"], threshold],
        ];
        if (hasContentCheck) {
          body.push(["string/includes", "?txt", "error"]);
        }
        const program = [
          "begin",
          ["relation", "rollout", ["id", "text"]],
          ["relation", "flagged", ["id"]],
          ["rule", ["flagged", "?r"], ...body],
        ];
        const linted = yield* lint(program);
        const hasProxy = linted.some((item) =>
          item.warning.includes("proxy-length-rule")
        );
        expect(hasProxy).toBe(threshold >= 100 && !hasContentCheck);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "strict-boolean-guard warns iff eager boolean/and or boolean/or wraps both a guard op and repo/read or repo/json",
    {
      comb: Arbitrary.schema(
        Schema.Literals(["boolean/and", "boolean/or", "and", "or"])
      ),
      guardOp: Arbitrary.schema(
        Schema.Literals([
          "repo/files",
          "array/length",
          "array/empty?",
          "array/includes?",
          "none",
        ])
      ),
      quoted: boolean,
      readOp: Arbitrary.schema(
        Schema.Literals(["repo/read", "repo/json", "none"])
      ),
    },
    ({ comb, guardOp, quoted, readOp }) =>
      Effect.gen(function* () {
        const guardExprMap: Record<typeof guardOp, unknown> = {
          "array/empty?": ["array/empty?", "xs"],
          "array/includes?": ["array/includes?", "xs", "a.ts"],
          "array/length": ["array/length", "xs"],
          none: ["=", 1, 1],
          "repo/files": ["repo/files", "a.ts"],
        };
        const guardExpr = guardExprMap[guardOp];
        const readExpr =
          readOp === "none"
            ? ["string/includes", "txt", "ok"]
            : ["string/includes", [readOp, "a.ts"], "ok"];
        const expr = [comb, guardExpr, readExpr];
        const program = quoted ? ["quote", expr] : expr;
        const linted = yield* lint(program);
        const flagged = linted.some((item) =>
          item.warning.includes("strict-boolean-guard")
        );
        const isEager = comb === "boolean/and" || comb === "boolean/or";
        expect(flagged).toBe(
          !quoted && isEager && guardOp !== "none" && readOp !== "none"
        );
      }),
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "markov-copy-risk and linear-drop-in-rule fire iff stochastic or side-channel ops from calm-kernel appear unquoted inside a Datalog rule",
    {
      inRule: Schema.Boolean,
      op: Schema.Literals([
        "number/add",
        "ask",
        "time/now",
        "jev/ask",
        "math/random",
        "set!",
        "console/log",
        "fact",
        "retract",
        "shared/write",
        "shared/update",
      ]),
      quoted: Schema.Boolean,
    },
    ({ inRule, op, quoted }) =>
      Effect.gen(function* () {
        let callExpr: unknown[];
        if (op === "number/add") {
          callExpr = ["number/add", "?x", 1];
        } else if (op === "set!") {
          callExpr = ["set!", "acc", "?x"];
        } else if (op === "fact" || op === "retract") {
          callExpr = [op, ["src", 1]];
        } else {
          callExpr = [op, "?x"];
        }
        const inner = quoted ? ["quote", callExpr] : callExpr;
        const program = inRule
          ? [
              "begin",
              ["relation", "src", ["x"]],
              ["relation", "out", ["y"]],
              ["rule", ["out", "?y"], ["src", "?x"], ["=", "?y", inner]],
            ]
          : ["begin", ["define", "acc", 0], inner];
        const linted = yield* lint(program);
        const hasMarkov = linted.some((item) =>
          item.warning.includes("markov-copy-risk")
        );
        const hasLinear = linted.some((item) =>
          item.warning.includes("linear-drop-in-rule")
        );
        const tier = classifyEffectTier(op);
        expect(MARKOV_EFFECT_OPS.includes(op)).toBe(tier === "markov");
        expect(LINEAR_EFFECT_OPS.includes(op)).toBe(tier === "linear");
        expect(hasMarkov).toBe(inRule && !quoted && tier === "markov");
        expect(hasLinear).toBe(inRule && !quoted && tier === "linear");
      }),
    { arbitrary: { runs: 60 } }
  );
});

describe("static lexical capability-escape, delay-capture, transition purity, and assume_safe linting", () => {
  it.effect.prop(
    "escaped-capability detects direct and transitive returned closures, lazy iterators, and delay thunks capturing scoped capabilities while honoring materialize, shadow, quote, and assume_safe waivers",
    {
      capKind: Schema.Literals([
        "open-file",
        "acquire-lock",
        "writer/make",
        "state/make",
        "mut-set",
      ]),
      escapeMode: Schema.Literals([
        "direct-lambda",
        "transitive-delay",
        "lazy-iterator",
        "record-return",
        "materialized",
        "local-only",
        "shadowed-param",
      ]),
      waiver: Schema.Literals(["none", "fact", "record", "option"]),
      quoted: Schema.Boolean,
    },
    ({ capKind, escapeMode, waiver, quoted }) =>
      Effect.gen(function* () {
        const capDecl =
          capKind === "mut-set"
            ? ["define", "cap", 0]
            : ["define", "cap", [capKind, "audit"]];
        const capUse =
          capKind === "mut-set"
            ? ["set!", "cap", ["number/add", "cap", 1]]
            : ["write", "cap", "x"];

        let bodyForms: unknown[];
        if (escapeMode === "direct-lambda") {
          bodyForms = [capDecl, ["lambda", ["x"], capUse]];
        } else if (escapeMode === "transitive-delay") {
          bodyForms = [
            capDecl,
            ["define", "inner", ["lambda", ["x"], capUse]],
            ["define", "exportThunk", ["delay", ["inner", 1]]],
            "exportThunk",
          ];
        } else if (escapeMode === "lazy-iterator") {
          bodyForms = [
            capDecl,
            ["lazy/map", ["lambda", ["x"], capUse], "orders"],
          ];
        } else if (escapeMode === "record-return") {
          bodyForms = [
            capDecl,
            ["define", "fn", ["lambda", ["x"], capUse]],
            { handler: "fn" },
          ];
        } else if (escapeMode === "materialized") {
          bodyForms = [
            capDecl,
            ["array/from", ["lazy/map", ["lambda", ["x"], capUse], "orders"]],
          ];
        } else if (escapeMode === "local-only") {
          bodyForms = [
            capDecl,
            ["array/map", ["lambda", ["x"], capUse], "orders"],
            "cap",
          ];
        } else {
          // shadowed-param: lambda binds its own `cap` parameter (for non-set! caps)
          bodyForms = [capDecl, ["lambda", ["cap"], ["write", "cap", 1]]];
        }

        const waiverForms: unknown[] = [];
        if (waiver === "fact") {
          waiverForms.push([
            "fact",
            ["assume_safe", ["quote", "cap"], ["quote", "audited"]],
          ]);
        } else if (waiver === "record") {
          waiverForms.push({ assume_safe: true, target: "cap" });
        }

        const rawProgram = ["begin", ...waiverForms, ...bodyForms];
        const program = quoted ? ["quote", rawProgram] : rawProgram;
        const linted = yield* lint(
          program,
          [],
          undefined,
          waiver === "option" ? { assumeSafe: ["cap"] } : undefined
        );
        const hasEscape = linted.some((item) =>
          item.warning.includes("escaped-capability")
        );
        const escapes =
          escapeMode === "direct-lambda" ||
          escapeMode === "transitive-delay" ||
          escapeMode === "lazy-iterator" ||
          escapeMode === "record-return";
        expect(hasEscape).toBe(!quoted && escapes && waiver === "none");
      }),
    { arbitrary: { runs: 48 } }
  );

  it.effect.prop(
    "delay-capture-escape fires iff an unquoted delay thunk directly or transitively captures a scoped effect op without an assume_safe waiver",
    {
      op: Schema.Literals([
        "set!",
        "func/shift",
        "writer/write",
        "state/set",
        "shared/write",
        "abort/fail",
        "number/add",
      ]),
      transitive: Schema.Boolean,
      waiver: Schema.Literals([
        "none",
        "fact-name",
        "enclosing-record",
        "option",
      ]),
      quoted: Schema.Boolean,
    },
    ({ op, transitive, waiver, quoted }) =>
      Effect.gen(function* () {
        let effectExpr: unknown[];
        if (op === "set!") {
          effectExpr = ["set!", "acc", 1];
        } else if (op === "func/shift") {
          effectExpr = ["func/shift", ["lambda", ["k"], ["k", 1]]];
        } else if (op === "number/add") {
          effectExpr = ["number/add", 1, 2];
        } else {
          effectExpr = [op, "cell", 1];
        }

        const delayNode = transitive
          ? ["delay", ["helper", 1]]
          : ["delay", effectExpr];
        const wrappedDelay =
          waiver === "enclosing-record"
            ? { assume_safe: true, thunk: delayNode }
            : delayNode;

        const forms: unknown[] = ["begin"];
        if (waiver === "fact-name") {
          forms.push(["fact", ["assume_safe", ["quote", "deferredTask"]]]);
        }
        if (transitive) {
          forms.push(["define", "helper", ["lambda", ["x"], effectExpr]]);
        }
        forms.push(["define", "deferredTask", wrappedDelay]);
        forms.push(1);

        const program = quoted ? ["quote", forms] : forms;
        const linted = yield* lint(
          program,
          [],
          undefined,
          waiver === "option" ? { assumeSafe: ["deferredTask"] } : undefined
        );
        const hasDelayEscape = linted.some((item) =>
          item.warning.includes("delay-capture-escape")
        );
        const isScopedEffect = op !== "number/add";
        expect(hasDelayEscape).toBe(
          !quoted && isScopedEffect && waiver === "none"
        );
      }),
    { arbitrary: { runs: 48 } }
  );

  it.effect.prop(
    "impure-transition-capture fires iff an explicit Transition lambda uses a non-deterministic Markov op or captures an outer scoped capability without assume_safe",
    {
      violationKind: Schema.Literals(["clean", "markov-clock", "captured-cap"]),
      formStyle: Schema.Literals([
        "define-suffix",
        "define-prefix",
        "record-field",
      ]),
      waived: Schema.Boolean,
    },
    ({ violationKind, formStyle, waived }) =>
      Effect.gen(function* () {
        let lamBody: unknown;
        if (violationKind === "clean") {
          lamBody = ["number/add", "state", "ev"];
        } else if (violationKind === "markov-clock") {
          lamBody = ["number/add", "state", ["time/now"]];
        } else {
          lamBody = ["write", "auditCap", "ev"];
        }
        const lam = ["lambda", ["state", "ev"], lamBody];

        const forms: unknown[] = [
          "begin",
          ["define", "auditCap", ["writer/make", "audit"]],
        ];
        if (formStyle === "define-suffix") {
          if (waived) {
            forms.push(["fact", ["assume_safe", ["quote", "applyTransition"]]]);
          }
          forms.push(["define", "applyTransition", lam]);
        } else if (formStyle === "define-prefix") {
          if (waived) {
            forms.push([
              "fact",
              ["assume_safe", ["quote", "transition/deposit"]],
            ]);
          }
          forms.push(["define", "transition/deposit", lam]);
        } else {
          forms.push(
            waived
              ? { assume_safe: true, transition: lam }
              : { transition: lam }
          );
        }
        forms.push(0);

        const linted = yield* lint(forms);
        const hasImpure = linted.some((item) =>
          item.warning.includes("impure-transition-capture")
        );
        expect(hasImpure).toBe(violationKind !== "clean" && !waived);
      }),
    { arbitrary: { runs: 36 } }
  );
});
