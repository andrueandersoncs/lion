import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { scaffoldVerifiedKernel } from "../../extract.ts";
import { COMPILER_FILES } from "../extract-batch.ts";
import {
  validateSpecExpressions,
  verifyAndExtractSpec,
} from "../extract-ts.ts";
import {
  type LionModuleSpec,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import { load } from "../lion.ts";
import { isSpecExtractTriggerPath } from "../merge-main.ts";
import { collectWorkspaceRuntimeImports } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  isValidKernelSpecSlug,
  SPEC_DSL_CHEATSHEET,
  specTheoremFailureHint,
} from "../spec-dsl-hints.ts";
import {
  INVALID_OPERATOR_HINTS,
  JS_RESERVED_KEYWORD_HINTS,
  operatorsInNamespace,
  VALID_SYMBOLIC_SPEC_HEADS,
  validateSpecSchema,
} from "../spec-grammar-rules.ts";
import { buildSpecTargetManifest } from "../spec-manifest.ts";

const HINT_FORM_RE = /\["([^"]+)"/g;
const IDENT_RE = /^[a-z]{3,8}$/;
const CORE_HINT_FORMS = new Set([
  ...STATEMENT_ONLY_FORMS,
  "!=",
  ".call",
  "=",
  "and",
  "global",
  "in-op",
  "index",
  "instanceof",
  "new",
  "not",
  "or",
  "spread",
  "template",
  "typeof",
  "undefined",
]);
const SUPPORTED_OP_SET = new Set<string>(SUPPORTED_SPEC_OPERATORS);
const ECMA_RESERVED_KEYWORDS = [
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
] as const;
const SUPPORTED_SPEC_KEYWORD_HEADS = new Set<string>([
  "break",
  "continue",
  "for",
  "if",
  "instanceof",
  "let",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "throw",
  "try",
  "typeof",
  "while",
  "yield",
]);

const NAME_RE = /^[a-z][a-z0-9-]{1,10}$/;
const pkgArb = Arbitrary.schema(
  Schema.Literals(["agent", "cli", "history", "metrics", "repl", "ui"])
);
const nameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(NAME_RE))
);

const liveExtractCompilerClosure = (): readonly string[] => {
  const edges = collectWorkspaceRuntimeImports(REPOSITORY);
  const byFrom = new Map<string, string[]>();
  for (const edge of edges) {
    const list = byFrom.get(edge.from) ?? [];
    list.push(edge.to);
    byFrom.set(edge.from, list);
  }
  const targetToSpec = new Map<string, string>(
    buildSpecTargetManifest(REPOSITORY).entries.map((entry) => [
      entry.target,
      entry.spec,
    ])
  );
  const closure = new Set<string>(["packages/metrics/src/extract-ts.ts"]);
  const queue: string[] = ["packages/metrics/src/extract-ts.ts"];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      continue;
    }
    for (const next of byFrom.get(current) ?? []) {
      if (next.startsWith("packages/metrics/src/") && !closure.has(next)) {
        closure.add(next);
        queue.push(next);
      }
    }
  }
  const required = new Set<string>(closure);
  for (const file of closure) {
    const spec = targetToSpec.get(file);
    if (spec !== undefined) {
      required.add(spec);
    }
  }
  return [...required].sort();
};

const LIVE_COMPILER_CLOSURE = liveExtractCompilerClosure();

describe("extract --scaffold-kernel and verified Spec DSL hints", () => {
  it.prop(
    "specTheoremFailureHint returns targeted hints for all common Lion Spec DSL mistakes",
    {
      noise: nameArb,
    },
    ({ noise }) => {
      expect(SPEC_DSL_CHEATSHEET).toContain("cond");
      expect(SPEC_DSL_CHEATSHEET).toContain("number/greaterThanOrEqualTo");
      expect(
        specTheoremFailureHint(`["if","${noise}",1,2] is not a call`)
      ).toContain("cond");
      expect(
        specTheoremFailureHint(
          'Nothing is bound to "number/greaterThanOrEqual".'
        )
      ).toContain("number/greaterThanOrEqualTo");
      expect(
        specTheoremFailureHint('Nothing is bound to "number/lessThanOrEqual".')
      ).toContain("number/lessThanOrEqualTo");
      expect(specTheoremFailureHint("Expected number")).toContain("goal");
      expect(
        specTheoremFailureHint('"string/includes" takes a string as argument 2')
      ).toContain("quote");
      expect(specTheoremFailureHint(`unrelated-${noise}`)).toBe("");
      expect(isValidKernelSpecSlug("ui", `${noise}-kernel`)).toBe(true);
      expect(isValidKernelSpecSlug("../ui", `${noise}-kernel`)).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "scaffoldVerifiedKernel creates a starter verified-kernel spec that verifies with proof/valid?=true and refuses to overwrite",
    {
      name: nameArb,
      pkg: pkgArb,
    },
    ({ name, pkg }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-scaffold-kernel-"));
        try {
          const slug = `${pkg}/${name}-kernel`;
          const created = scaffoldVerifiedKernel(root, slug);
          expect(created.ok).toBe(true);
          expect(created.specPath).toBe(
            `specs/${pkg}/${name}-kernel.lion.json`
          );

          const second = scaffoldVerifiedKernel(root, slug);
          expect(second.ok).toBe(false);
          expect(second.message).toContain("refusing to overwrite");

          const specPath = created.specPath ?? "";
          const spec = JSON.parse(
            readFileSync(join(root, specPath), "utf8")
          ) as LionModuleSpec;
          const lion = yield* load(join(REPOSITORY, CORE));
          const res = yield* verifyAndExtractSpec(lion, spec, specPath, root);
          expect(res.ok).toBe(true);
          expect(res.theorems.length).toBeGreaterThanOrEqual(1);
          expect(res.theorems.every((t) => t.proved && t.proofValid)).toBe(
            true
          );
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "INVALID_OPERATOR_HINTS is strictly disjoint from SUPPORTED_SPEC_OPERATORS, only suggests valid forms, and unknown namespace operators list live namespace operators",
    {
      alias: Arbitrary.schema(
        Schema.Literals(
          Object.keys(INVALID_OPERATOR_HINTS) as [string, ...string[]]
        )
      ),
      ns: Arbitrary.schema(
        Schema.Literals([
          "array",
          "bit",
          "boolean",
          "effect",
          "map",
          "number",
          "object",
          "set",
          "string",
          "ts",
          "value",
        ])
      ),
    },
    ({ alias, ns }) => {
      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "operator diagnostic test",
        functions: [
          {
            body,
            export: true,
            name: "f",
            params: [["x", "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "test-op-hints",
        target: "packages/metrics/src/tmp-op-hints.ts",
        theorems: [],
        tier: "compiled-module",
      });

      expect(SUPPORTED_OP_SET.has(alias)).toBe(false);
      const hint = INVALID_OPERATOR_HINTS[alias] ?? "";
      const suggestedOps = [...hint.matchAll(HINT_FORM_RE)].map((m) => m[1]);
      expect(suggestedOps.length).toBeGreaterThanOrEqual(1);
      for (const suggested of suggestedOps) {
        expect(
          suggested !== undefined &&
            (SUPPORTED_OP_SET.has(suggested) || CORE_HINT_FORMS.has(suggested))
        ).toBe(true);
      }

      const aliasErrors = validateSpecExpressions(
        makeSpec(["return", [alias, "x", "x"]])
      );
      expect(
        aliasErrors.some(
          (e) => e.includes("invalid Lion spec operator") && e.includes(hint)
        )
      ).toBe(true);

      const expectedInNs = operatorsInNamespace(`${ns}/x`);
      expect(expectedInNs.length).toBeGreaterThanOrEqual(1);
      const nsErrors = validateSpecExpressions(
        makeSpec(["return", [`${ns}/totallyUnknownXyzOp`, "x"]])
      );
      expect(
        nsErrors.some(
          (e) =>
            e.includes(`available ${ns}/* operators:`) &&
            e.includes(expectedInNs.join(", "))
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "every ECMA-262 reserved keyword is either a supported Lion spec call head or guarded pre-emit by JS_RESERVED_KEYWORD_HINTS",
    {
      keyword: Arbitrary.schema(Schema.Literals([...ECMA_RESERVED_KEYWORDS])),
    },
    ({ keyword }) => {
      const isSupported = SUPPORTED_SPEC_KEYWORD_HEADS.has(keyword);
      const hasHint = Object.hasOwn(JS_RESERVED_KEYWORD_HINTS, keyword);
      expect(isSupported !== hasHint).toBe(true);
      if (hasHint) {
        const hint = JS_RESERVED_KEYWORD_HINTS[keyword] ?? "";
        expect(hint.length).toBeGreaterThan(0);
        const errors = validateSpecExpressions({
          description: "ecma reserved keyword test",
          functions: [
            {
              body: ["return", [keyword, "x"]],
              export: true,
              name: "f",
              params: [["x", "unknown"]],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
          module: "test-ecma-kw",
          target: "packages/metrics/src/tmp-ecma-kw.ts",
          theorems: [],
          tier: "compiled-module",
        });
        expect(
          errors.some(
            (e) => e.includes("JS reserved keyword") && e.includes(hint)
          )
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "COMPILER_FILES and merge-main isSpecExtractTriggerPath cover every transitive runtime dependency of extract-ts.ts and its source Lion specs",
    {
      closureFile: Arbitrary.schema(
        Schema.Literals(LIVE_COMPILER_CLOSURE as [string, ...string[]])
      ),
      compilerEntry: Arbitrary.schema(
        Schema.Literals([...COMPILER_FILES] as [string, ...string[]])
      ),
    },
    ({ closureFile, compilerEntry }) => {
      expect(COMPILER_FILES.has(closureFile)).toBe(true);
      expect(isSpecExtractTriggerPath(closureFile)).toBe(true);
      expect(isSpecExtractTriggerPath(compilerEntry)).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "validateSpecExpressions rejects object-literal spread keys and bare for-loop variable headers with actionable hints while accepting object/spread, for-range, and C-style for",
    {
      fnName: Arbitrary.schema(Schema.String.check(Schema.isPattern(IDENT_RE))),
      limit: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
      ),
      varName: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(IDENT_RE))
      ),
    },
    ({ fnName, limit, varName }) => {
      const fn = `fn_${fnName}`;
      const v = `v_${varName}`;
      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "spread and for-loop guard test",
        functions: [
          {
            body,
            export: true,
            name: "f",
            params: [[fn, "() => Record<string, unknown>"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "test-spread-for-guards",
        target: "packages/metrics/src/tmp-spread-for-guards.ts",
        theorems: [],
        tier: "compiled-module",
      });

      const spreadErrs = validateSpecExpressions(
        makeSpec(["return", { spread: [fn] }])
      );
      expect(spreadErrs.some((e) => e.includes("object/spread"))).toBe(true);

      const validSpreadErrs = validateSpecExpressions(
        makeSpec(["return", ["object/spread", ["...", [fn]]]])
      );
      expect(validSpreadErrs).toEqual([]);

      const bareForErrs = validateSpecExpressions(
        makeSpec(["for", v, 0, limit, ["return", v]])
      );
      expect(bareForErrs.some((e) => e.includes("for-range"))).toBe(true);

      const validForRangeErrs = validateSpecExpressions(
        makeSpec(["for-range", v, 0, limit, ["return", v]])
      );
      expect(validForRangeErrs).toEqual([]);

      const validCForErrs = validateSpecExpressions(
        makeSpec([
          "for",
          ["let", v, 0],
          ["number/lessThan", v, limit],
          ["assign", v, "+=", 1],
          ["return", v],
        ])
      );
      expect(validCForErrs).toEqual([]);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "validateSpecExpressions rejects arbitrary non-identifier symbolic call heads pre-emit while accepting VALID_SYMBOLIC_SPEC_HEADS",
    {
      badSymbol: Arbitrary.schema(
        Schema.Literals([
          "+=",
          "-=",
          "*=",
          "<>",
          ":=",
          "|>",
          "=>",
          "#",
          "@",
          "??=",
          "...",
          ">",
          "<",
          ">=",
          "<=",
          "+",
          "-",
          "*",
          "/",
          "%",
          "**",
        ])
      ),
      wrongTheoremKey: Arbitrary.schema(
        Schema.Literals([
          "assert",
          "claim",
          "expr",
          "formula",
          "prop",
          "property",
          "quantified",
          "statement",
        ])
      ),
    },
    ({ badSymbol, wrongTheoremKey }) => {
      expect(VALID_SYMBOLIC_SPEC_HEADS.has(badSymbol)).toBe(false);
      const exprErrors = validateSpecExpressions({
        description: "symbolic head guard test",
        functions: [
          {
            body: ["return", [badSymbol, "x", "x"]],
            export: true,
            name: "f",
            params: [["x", "number"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "test-sym-guard",
        target: "packages/metrics/src/tmp-sym-guard.ts",
        theorems: [],
        tier: "compiled-module",
      });
      expect(exprErrors.length).toBeGreaterThanOrEqual(1);
      expect(
        exprErrors.some(
          (e) =>
            e.includes("invalid Lion spec operator") ||
            e.includes("invalid symbolic Lion spec call head")
        )
      ).toBe(true);

      const schemaErrors = validateSpecSchema({
        description: "theorem key guard test",
        functions: [],
        module: "test-thm-key",
        target: "packages/metrics/src/tmp-thm-key.ts",
        theorems: [
          {
            name: "bad theorem",
            [wrongTheoremKey]: ["=", 1, 1],
          },
        ],
        tier: "verified-kernel",
      });
      expect(
        schemaErrors.some(
          (e) => e.includes(`"${wrongTheoremKey}"`) && e.includes('"goal"')
        )
      ).toBe(true);
      expect(
        schemaErrors.some((e) =>
          e.includes('prove theorem requires a non-empty array "goal"')
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );
});
