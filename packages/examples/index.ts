/**
 * Showcase CLI host exercising all five unified engines of `@lionlang/core`:
 * Lisp (exact Q rationals, closures, ADT pattern matching, host interop),
 * Datalog+- (`rel`/`fact`/`rule`/`query`/`why`/`assuming`), Proof Engine
 * (`prove` SAT/LIA + `verify`), and State Machine & TLA+ (`check-system`).
 */

import {
  createKernel,
  encodeWire,
  err,
  isDataVal,
  type JsonExpr,
  makeHostFn,
  ok,
  ratCmp,
  ratFromNumber,
  vRat,
} from "@lionlang/core";

interface Example {
  readonly expression: JsonExpr;
  readonly name: string;
}

const examples: readonly Example[] = [
  {
    name: "Exact rational arithmetic",
    expression: {
      exactDecimal: [
        "=",
        ["+", ["rat", "1/10"], ["rat", "2/10"]],
        ["rat", "3/10"],
      ],
      sum: ["+", 1, 2],
      thirdTimesThree: ["*", ["rat", "1/3"], 3],
    },
  },
  {
    name: "Sequential binding & closures",
    expression: [
      "let",
      [
        ["value", 10],
        ["double", ["fn", ["n"], ["*", "n", 2]]],
      ],
      ["double", "value"],
    ],
  },
  {
    name: "Branching & collection transform",
    expression: [
      "map",
      ["fn", ["item"], ["if", [">", "item", 1], ["*", "item", 2], "item"]],
      ["list", 1, 2, 3],
    ],
  },
  {
    name: "Structural ADT pattern matching",
    expression: [
      "match",
      ["adt", "User", ["quote", "Ada"], 3],
      [["adt", "User", "name", "tier"], { name: "name", tier: "tier" }],
      ["_", null],
    ],
  },
  {
    name: "Datalog+- transitive reachability & why provenance",
    expression: [
      "begin",
      ["rel", "edge", ["quote", ["str", "str"]]],
      ["rel", "reach", ["quote", ["str", "str"]]],
      ["fact", "edge", ["quote", "gateway"], ["quote", "auth"]],
      ["fact", "edge", ["quote", "auth"], ["quote", "ledger"]],
      ["rule", "r-base", ["reach", "?a", "?b"], ["edge", "?a", "?b"]],
      [
        "rule",
        "r-step",
        ["reach", "?a", "?c"],
        ["reach", "?a", "?b"],
        ["edge", "?b", "?c"],
      ],
      {
        reachable: ["query", ["reach", ["quote", "gateway"], "?dst"]],
        whyLedger: [
          "why",
          ["reach", ["quote", "gateway"], ["quote", "ledger"]],
        ],
      },
    ],
  },
  {
    name: "Proof Engine (CDCL SAT + exact Q LIA + kernel verify)",
    expression: [
      "let",
      [
        [
          "satProof",
          [
            "prove",
            { kind: ["quote", "sat"], cnf: ["quote", [[1], [-1, 2], [-2]]] },
          ],
        ],
        [
          "liaProof",
          [
            "prove",
            {
              kind: ["quote", "lia"],
              sys: [
                "quote",
                [
                  { coeffs: [2], rhs: 1 },
                  { coeffs: [-2], rhs: -1 },
                ],
              ],
            },
          ],
        ],
      ],
      {
        satStatus: ["get", "satProof", ["quote", "status"]],
        satVerified: [
          "get",
          ["verify", ["get", "satProof", ["quote", "certId"]]],
          ["quote", "ok"],
        ],
        liaStatus: ["get", "liaProof", ["quote", "status"]],
        liaVerified: [
          "get",
          ["verify", ["get", "liaProof", ["quote", "certId"]]],
          ["quote", "ok"],
        ],
      },
    ],
  },
  {
    name: "TLA+ safety & weak-fairness liveness",
    expression: [
      "let",
      [
        [
          "sys",
          [
            "quote",
            {
              states: ["idle", "work", "done"],
              init: ["idle"],
              step: {
                idle: ["idle", "work"],
                work: ["work", "done"],
                done: ["done"],
              },
            },
          ],
        ],
      ],
      {
        safety: [
          "check-system",
          {
            kind: ["quote", "safety"],
            sys: "sys",
            prop: ["quote", ["idle", "work", "done"]],
          },
        ],
        liveness: [
          "check-system",
          {
            kind: ["quote", "liveness"],
            sys: "sys",
            goal: ["quote", ["done"]],
            fairness: [
              "quote",
              [
                {
                  name: "progress",
                  kind: "WF",
                  act: { idle: ["work"], work: ["done"] },
                },
              ],
            ],
          },
        ],
      },
    ],
  },
];

const unwrapEval = (expr: JsonExpr, kernel = createKernel()): unknown => {
  const out = kernel.eval(expr);
  if (out.tag !== "ok") {
    throw new Error(
      out.tag === "err" ? out.error : `Evaluation halted (${out.tag})`
    );
  }
  return isDataVal(out.value) ? encodeWire(out.value) : `<${out.value.tag}>`;
};

const clampHostFn = makeHostFn("clamp", (args) => {
  const [lo, hi, value] = args;
  if (lo?.tag !== "rat" || hi?.tag !== "rat" || value?.tag !== "rat") {
    return err("clamp: expected 3 rational arguments (min, max, value)");
  }
  if (ratCmp(value.value, lo.value) < 0) {
    return ok(vRat(lo.value));
  }
  if (ratCmp(value.value, hi.value) > 0) {
    return ok(vRat(hi.value));
  }
  return ok(vRat(value.value));
});

const interopKernel = createKernel({
  bindings: {
    clamp: clampHostFn,
    reading: vRat(ratFromNumber(142)),
  },
});

const hostInterop = unwrapEval(["clamp", 0, 100, "reading"], interopKernel);
const results = examples.map(({ expression, name }) => ({
  name,
  result: unwrapEval(expression),
}));

process.stdout.write(
  `${JSON.stringify({ examples: results, hostInterop }, null, 2)}\n`
);
