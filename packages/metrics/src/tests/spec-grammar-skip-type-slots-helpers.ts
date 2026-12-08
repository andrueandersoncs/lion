/**
 * Shared property generators, LionModuleSpec fixture builders, and diagnostic
 * formatters for `spec-grammar-skip-type-slots.test.ts`.
 */
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import type { ArityRange } from "../spec-grammar-rules.ts";

export type SimpleBindHead = "define" | "let";
export type DestrBindHead = "define-destr" | "let-destr";
export type PatKind = "object" | "tuple";
export type BareGlobal = "Array" | "JSON" | "Math" | "Object" | "Promise";
export type BareNullish = "undefined" | "null";
export type CollectionNewHead = "map/new" | "set/new" | "weakmap/new";
export type ExprTypeSlotHead = "map/from" | "set/from" | "instanceof";

type RuntimeFnSpec = LionModuleSpec["functions"][number];
type RuntimeFnParams = RuntimeFnSpec["params"];

export const SKIP_TYPE_SLOTS_OPTIONS = { arbitrary: { runs: 40 } };

export const simpleBindHeadArb = Arbitrary.schema(
  Schema.Literals(["define", "let"] as const)
);

export const destrBindHeadArb = Arbitrary.schema(
  Schema.Literals(["define-destr", "let-destr"] as const)
);

export const patKindArb = Arbitrary.schema(
  Schema.Literals(["object", "tuple"] as const)
);

export const bareGlobalArb = Arbitrary.schema(
  Schema.Literals(["Array", "JSON", "Math", "Object", "Promise"] as const)
);

export const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

export const collectionNewHeadArb = Arbitrary.schema(
  Schema.Literals(["map/new", "set/new", "weakmap/new"] as const)
);

export const exprTypeSlotHeadArb = Arbitrary.schema(
  Schema.Literals(["map/from", "set/from", "instanceof"] as const)
);

export const extraCollectionNewCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
);

export const exprTypeSlotArityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 0 }))
);

export const otherBareNullish = (literal: BareNullish): BareNullish =>
  literal === "undefined" ? "null" : "undefined";

export const makeSkipTypeSlotsBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "spec-grammar-rules skipped type-slot property test",
  functions: [],
  module: `skip-type-slots-${modSlug}`,
  target: `packages/metrics/src/skip-type-slots-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

export const makeRuntimeFn = (
  name: string,
  params: RuntimeFnParams,
  body: unknown
): RuntimeFnSpec => ({
  body,
  export: true,
  name,
  params,
  returns: "unknown",
  runtimeOnly: true,
});

export const expectedDottedLocalDiag = (
  fnName: string,
  dottedExpr: string,
  paramName: string,
  propSlug: string
): string =>
  `function ${fnName}: bare dotted string "${dottedExpr}" looks like property access on local "${paramName}" (use [".", "${paramName}", "${propSlug}"] or ["quote", "${dottedExpr}"] for a literal string)`;

export const expectedBareNullishDiag = (
  where: string,
  literal: BareNullish
): string =>
  `${where}: bare string "${literal}" compiles as a string literal (use ["${literal}"] or ["quote", "${literal}"])`;

export const expectedCollectionNewArityDiag = (
  fnName: string,
  collectionHead: CollectionNewHead,
  actualCount: number
): string => {
  const expectedDesc =
    collectionHead === "set/new"
      ? 'type-arg string (use ["set/new", "T"])'
      : `comma-separated type-args string (use ["${collectionHead}", "K, V"])`;
  return `function ${fnName}: "${collectionHead}" takes at most 1 ${expectedDesc}, got ${actualCount}`;
};

export const expectedExprTypeSlotArityDiag = (
  fnName: string,
  head: ExprTypeSlotHead,
  argCount: number
): string => {
  if (head === "instanceof") {
    return `function ${fnName}: "instanceof" takes exactly 2 arguments (value, Constructor), got ${argCount}`;
  }
  const expectedDesc =
    head === "set/from"
      ? 'iterable and optional type-arg string, e.g. ["set/from", items, "T"]'
      : 'entries and optional comma-separated type-args string, e.g. ["map/from", entries, "K, V"]';
  return `function ${fnName}: "${head}" takes 1..2 arguments (${expectedDesc}), got ${argCount}`;
};

export const buildSimpleBindSpecs = (input: {
  readonly bindHead: SimpleBindHead;
  readonly fnSlug: string;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly propSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly badInitSpec: LionModuleSpec;
  readonly dottedBadInit: string;
  readonly fnName: string;
  readonly okSpec: LionModuleSpec;
  readonly paramName: string;
} => {
  const { bindHead, fnSlug, localSlug, modSlug, propSlug, typeMemberSlug } =
    input;
  const fnName = `fn_${fnSlug}`;
  const paramName = `ns_${localSlug}`;
  const varName = `v_${localSlug}`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const dottedBadInit = `${paramName}.${propSlug}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);

  const okSpec: LionModuleSpec = {
    ...base,
    classes: [
      {
        export: true,
        methods: [
          {
            body: [
              "begin",
              [bindHead, varName, paramName, dottedType],
              [
                "for",
                ["let", `${varName}_i`, 0, dottedType],
                false,
                ["set!", `${varName}_i`, 1],
                ["break"],
              ],
              ["return", varName],
            ],
            name: `m_${fnSlug}`,
            params: [[paramName, "unknown"]],
            returns: "unknown",
          },
        ],
        name: `Cls_${fnSlug}`,
      },
    ],
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          [bindHead, varName, paramName, dottedType],
          ["return", varName],
        ]
      ),
    ],
    statements: [
      ["define", paramName, 1],
      [bindHead, varName, paramName, dottedType],
    ],
  };

  const badInitSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          [bindHead, varName, dottedBadInit, dottedType],
          ["return", varName],
        ]
      ),
    ],
  };

  return { badInitSpec, dottedBadInit, fnName, okSpec, paramName };
};

export const buildDestrBindSpecs = (input: {
  readonly destrHead: DestrBindHead;
  readonly fnSlug: string;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly patKind: PatKind;
  readonly propSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly badInitSpec: LionModuleSpec;
  readonly dottedBadInit: string;
  readonly fnName: string;
  readonly okSpec: LionModuleSpec;
  readonly paramName: string;
} => {
  const {
    destrHead,
    fnSlug,
    localSlug,
    modSlug,
    patKind,
    propSlug,
    typeMemberSlug,
  } = input;
  const fnName = `fn_${fnSlug}`;
  const paramName = `ns_${localSlug}`;
  const boundName = `b_${localSlug}`;
  const pat = patKind === "object" ? `{ ${boundName} }` : `[${boundName}]`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const dottedBadInit = `${paramName}.${propSlug}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);

  const okSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          [destrHead, pat, [boundName], paramName, dottedType],
          ["return", boundName],
        ]
      ),
    ],
    statements: [
      ["define", paramName, 1],
      [destrHead, pat, [boundName], paramName, dottedType],
    ],
  };

  const badInitSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          [destrHead, pat, [boundName], dottedBadInit, dottedType],
          ["return", boundName],
        ]
      ),
    ],
  };

  return { badInitSpec, dottedBadInit, fnName, okSpec, paramName };
};

export const buildTsCallAndInstSpecs = (input: {
  readonly argSlug: string;
  readonly bareGlobal: BareGlobal;
  readonly calleeSlug: string;
  readonly fnSlug: string;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly arities: Map<string, ArityRange>;
  readonly badCallTSpec: LionModuleSpec;
  readonly badInstSpec: LionModuleSpec;
  readonly dottedBadExpr: string;
  readonly dottedType: string;
  readonly helperName: string;
  readonly okSpec: LionModuleSpec;
  readonly truncatedSpec: LionModuleSpec;
} => {
  const {
    argSlug,
    bareGlobal,
    calleeSlug,
    fnSlug,
    localSlug,
    modSlug,
    typeMemberSlug,
  } = input;
  const fnName = `fn_${fnSlug}`;
  const helperName = `helper_${calleeSlug}`;
  const paramName = `ns_${localSlug}`;
  const argProp = `p_${argSlug}`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const dottedBadExpr = `${paramName}.${argProp}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);
  const arities = new Map<string, ArityRange>([[helperName, [1, 2]]]);
  const helperFn = makeRuntimeFn(
    helperName,
    [
      ["x", "unknown"],
      ["y?", "unknown"],
    ],
    ["return", "x"]
  );

  const okSpec: LionModuleSpec = {
    ...base,
    constants: [
      {
        afterFunctions: true,
        export: true,
        name: `INST_${fnSlug}`,
        runtimeOnly: true,
        value: ["ts/inst", helperName, dottedType],
      },
      {
        afterFunctions: true,
        export: true,
        name: `CALLT_${fnSlug}`,
        runtimeOnly: true,
        value: ["ts/call-t", helperName, dottedType, 1],
      },
    ],
    functions: [
      helperFn,
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "res", ["ts/call-t", helperName, dottedType, paramName]],
          ["define", "inst", ["ts/inst", helperName, dottedType]],
          ["return", ["array/make", "res", "inst"]],
        ]
      ),
    ],
  };

  const badCallTSpec: LionModuleSpec = {
    ...base,
    functions: [
      helperFn,
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "a", ["ts/call-t", dottedBadExpr, dottedType, 1]],
          ["define", "b", ["ts/call-t", helperName, dottedType, dottedBadExpr]],
          ["define", "c", ["ts/call-t", helperName, dottedType]],
          ["define", "d", ["ts/call-t", bareGlobal, dottedType, 1]],
          ["return", ["array/make", "a", "b", "c", "d"]],
        ]
      ),
    ],
  };

  const badInstSpec: LionModuleSpec = {
    ...base,
    functions: [
      helperFn,
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "a", ["ts/inst", dottedBadExpr, dottedType]],
          ["define", "b", ["ts/inst", bareGlobal, dottedType]],
          ["define", "c", ["ts/inst", helperName, dottedType]],
          ["return", ["array/make", "a", "b", "c"]],
        ]
      ),
    ],
  };

  const truncatedSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "a", ["ts/call-t"]],
          ["define", "b", ["ts/inst"]],
          ["define", "c", ["ts/inst", paramName]],
          ["return", ["array/make", "a", "b", "c"]],
        ]
      ),
    ],
  };

  return {
    arities,
    badCallTSpec,
    badInstSpec,
    dottedBadExpr,
    dottedType,
    helperName,
    okSpec,
    truncatedSpec,
  };
};

export const buildLetDeclSpecs = (input: {
  readonly bareNullish: BareNullish;
  readonly fnSlug: string;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly propSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly badAfterSpec: LionModuleSpec;
  readonly dottedBadExpr: string;
  readonly exprPosSpec: LionModuleSpec;
  readonly fnName: string;
  readonly okSpec: LionModuleSpec;
  readonly paramName: string;
  readonly truncatedSpec: LionModuleSpec;
} => {
  const { bareNullish, fnSlug, localSlug, modSlug, propSlug, typeMemberSlug } =
    input;
  const fnName = `fn_${fnSlug}`;
  const paramName = `ns_${localSlug}`;
  const varName = `v_${localSlug}`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const dottedBadExpr = `${paramName}.${propSlug}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);
  const okBody = [
    "begin",
    ["let-decl", varName, dottedType],
    ["let-decl", `${varName}_n`, bareNullish],
    ["set!", varName, paramName],
    ["set!", `${varName}_n`, [bareNullish]],
    ["return", varName],
  ];

  const okSpec: LionModuleSpec = {
    ...base,
    classes: [
      {
        export: true,
        methods: [
          {
            body: okBody,
            name: `m_${fnSlug}`,
            params: [[paramName, "unknown"]],
            returns: "unknown",
          },
        ],
        name: `Cls_${fnSlug}`,
      },
    ],
    functions: [makeRuntimeFn(fnName, [[paramName, "unknown"]], okBody)],
    statements: [
      ["define", paramName, 1],
      ["let-decl", varName, dottedType],
      ["let-decl", `${varName}_n`, bareNullish],
      ["set!", varName, paramName],
      ["set!", `${varName}_n`, [bareNullish]],
    ],
  };

  const badAfterSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["let-decl", varName, dottedType],
          ["set!", varName, dottedBadExpr],
          ["return", varName],
        ]
      ),
    ],
  };

  const exprPosSpec: LionModuleSpec = {
    ...base,
    constants: [
      {
        export: true,
        name: `C_${fnSlug}`,
        runtimeOnly: true,
        value: ["let-decl", varName, dottedType],
      },
    ],
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "x", ["let-decl", varName, dottedType]],
          ["return", ["let-decl", `${varName}_r`, dottedType]],
        ]
      ),
    ],
  };

  const truncatedSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        ["begin", ["let-decl"], ["let-decl", varName], ["return", paramName]]
      ),
    ],
  };

  return {
    badAfterSpec,
    dottedBadExpr,
    exprPosSpec,
    fnName,
    okSpec,
    paramName,
    truncatedSpec,
  };
};

export const buildCollectionNewSpecs = (input: {
  readonly collectionHead: CollectionNewHead;
  readonly extraArgCount: number;
  readonly fnSlug: string;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly badAritySpec: LionModuleSpec;
  readonly fnName: string;
  readonly okSpec: LionModuleSpec;
} => {
  const {
    collectionHead,
    extraArgCount,
    fnSlug,
    localSlug,
    modSlug,
    typeMemberSlug,
  } = input;
  const fnName = `fn_${fnSlug}`;
  const paramName = `ns_${localSlug}`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);

  const okSpec: LionModuleSpec = {
    ...base,
    constants: [
      {
        export: true,
        name: `CONST_${fnSlug}`,
        runtimeOnly: true,
        value: [collectionHead, dottedType],
      },
    ],
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "a", [collectionHead]],
          ["define", "b", [collectionHead, dottedType]],
          ["return", ["array/make", paramName, "a", "b"]],
        ]
      ),
    ],
    statements: [
      ["define", paramName, 1],
      ["define", `top_${localSlug}`, [collectionHead, dottedType]],
    ],
  };

  const tooManyArgs = Array.from(
    { length: extraArgCount },
    (_, i) => `${paramName}.${typeMemberSlug}_${i}`
  );
  const badAritySpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        [
          "begin",
          ["define", "bad", [collectionHead, ...tooManyArgs]],
          ["return", ["array/make", paramName, "bad"]],
        ]
      ),
    ],
  };

  return { badAritySpec, fnName, okSpec };
};

export const buildExprTypeSlotSpecs = (input: {
  readonly argCount: number;
  readonly fnSlug: string;
  readonly head: ExprTypeSlotHead;
  readonly localSlug: string;
  readonly modSlug: string;
  readonly propSlug: string;
  readonly typeMemberSlug: string;
}): {
  readonly aritySpec: LionModuleSpec;
  readonly arityValid: boolean;
  readonly badArityAndValueSpec: LionModuleSpec | undefined;
  readonly badValueSpec: LionModuleSpec;
  readonly dottedBadExpr: string;
  readonly fnName: string;
  readonly okSpec: LionModuleSpec;
  readonly paramName: string;
} => {
  const {
    argCount,
    fnSlug,
    head,
    localSlug,
    modSlug,
    propSlug,
    typeMemberSlug,
  } = input;
  const fnName = `fn_${fnSlug}`;
  const paramName = `ns_${localSlug}`;
  const dottedType = `${paramName}.${typeMemberSlug}`;
  const dottedBadExpr = `${paramName}.${propSlug}`;
  const base = makeSkipTypeSlotsBaseSpec(modSlug);

  const validExprs: unknown[] = [[head, paramName, dottedType]];
  if (head !== "instanceof") {
    validExprs.push([head, paramName]);
  }
  const okSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        ["return", ["array/make", ...validExprs]]
      ),
    ],
  };

  const badValueSpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        ["return", [head, dottedBadExpr, dottedType]]
      ),
    ],
  };

  const probeArgs: unknown[] = [];
  for (let i = 0; i < argCount; i += 1) {
    probeArgs.push(i === 0 ? paramName : `${paramName}.${typeMemberSlug}_${i}`);
  }
  const aritySpec: LionModuleSpec = {
    ...base,
    functions: [
      makeRuntimeFn(
        fnName,
        [[paramName, "unknown"]],
        ["return", [head, ...probeArgs]]
      ),
    ],
  };

  const arityValid =
    head === "instanceof" ? argCount === 2 : argCount >= 1 && argCount <= 2;

  const badArityAndValueSpec: LionModuleSpec | undefined =
    !arityValid && argCount >= 1
      ? {
          ...base,
          functions: [
            makeRuntimeFn(
              fnName,
              [[paramName, "unknown"]],
              ["return", [head, dottedBadExpr, ...probeArgs.slice(1)]]
            ),
          ],
        }
      : undefined;

  return {
    aritySpec,
    arityValid,
    badArityAndValueSpec,
    badValueSpec,
    dottedBadExpr,
    fnName,
    okSpec,
    paramName,
  };
};
