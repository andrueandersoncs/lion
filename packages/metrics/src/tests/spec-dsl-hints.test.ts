import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { scaffoldVerifiedKernel } from "../../extract.ts";
import {
  validateSpecExpressions,
  verifyAndExtractSpec,
} from "../extract-ts.ts";
import {
  type LionModuleSpec,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import { load } from "../lion.ts";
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
} from "../spec-grammar-rules.ts";

const HINT_FORM_RE = /\["([^"]+)"/g;
const CORE_HINT_FORMS = new Set(["=", "and", "index", "not", "or", "spread"]);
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
});
