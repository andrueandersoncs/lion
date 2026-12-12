import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { runPreExtractLint } from "../../extract.ts";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { REPOSITORY } from "../sources.ts";
import {
  BARE_GLOBAL_HINTS,
  INVALID_OPERATOR_HINTS,
  precheckSpecJsonText,
} from "../spec-grammar-rules.ts";

const IDENT_RE = /^[a-z][a-z0-9]{2,8}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);

const mTaskOperatorArb = Arbitrary.schema(
  Schema.Literals([
    "ts/as",
    "||",
    "|",
    "&&",
    "===",
    "!==",
    "?.call",
    "ts/index",
    "ts/mcall",
    "ts/null",
    "ts/undefined",
  ])
);

const bareGlobalNameArb = Arbitrary.schema(
  Schema.Literals([
    "JSON",
    "Object",
    "Array",
    "Math",
    "Buffer",
    "Promise",
    "URL",
    "Intl",
    "Reflect",
    "console",
    "process",
    "globalThis",
  ])
);

const callHeadWithTargetArb = Arbitrary.schema(
  Schema.Literals([
    ".call",
    ".",
    "?.",
    "ts/opt-mcall",
    "ts/call",
    "ts/opt-call",
    "ts/call-t",
  ])
);

const makeCompiledSpec = (
  fnName: string,
  body: unknown,
  extraParams: readonly (readonly [string, string])[] = []
): LionModuleSpec => ({
  description: "precheck lint property test",
  functions: [
    {
      body,
      export: true,
      name: fnName,
      params: [["x", "unknown"], ...extraParams],
      returns: "unknown",
      runtimeOnly: true,
    },
  ],
  module: `precheck-${fnName}`,
  target: `packages/metrics/src/tmp-${fnName}.ts`,
  theorems: [],
  tier: "compiled-module",
});

const buildBareGlobalExpr = (head: string, target: unknown): unknown => {
  if (head === "." || head === "?.") {
    return [head, target, "keys"];
  }
  if (head === "ts/call" || head === "ts/opt-call") {
    return [head, target, "x"];
  }
  if (head === "ts/call-t") {
    return [head, target, "string", "x"];
  }
  return [head, target, "keys", "x"];
};

describe("fast pre-extract JSON/DSL lint hints for common M-task spec operator typos", () => {
  it.prop(
    "precheckSpecJsonText and validateSpecExpressions catch ts/as, ||, ?.call, and related M-task operator typos with actionable hints while ignoring quoted data",
    {
      fnName: identArb,
      op: mTaskOperatorArb,
    },
    ({ fnName, op }) => {
      const expectedHint = INVALID_OPERATOR_HINTS[op] ?? "";
      expect(expectedHint.length).toBeGreaterThan(0);

      const badSpec = makeCompiledSpec(fnName, ["return", [op, "x", "x"]]);
      const specPath = `specs/metrics/tmp-${fnName}.lion.json`;
      const precheckErrs = precheckSpecJsonText(
        JSON.stringify(badSpec),
        specPath
      );
      expect(precheckErrs.length).toBeGreaterThan(0);
      expect(
        precheckErrs.some(
          (e) =>
            e.startsWith(`${specPath}:`) &&
            e.includes(`"${op}"`) &&
            e.includes(expectedHint)
        )
      ).toBe(true);

      const quotedSpec = makeCompiledSpec(fnName, [
        "return",
        ["quote", [op, "x", "x"]],
      ]);
      expect(
        precheckSpecJsonText(JSON.stringify(quotedSpec), specPath)
      ).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    'precheckSpecJsonText catches bare JS/Node globals in .call, ., ?., ts/opt-mcall, ts/call, ts/opt-call, and ts/call-t while allowing ["global", ...] and shadowed params',
    {
      fnName: identArb,
      globalName: bareGlobalNameArb,
      head: callHeadWithTargetArb,
    },
    ({ fnName, globalName, head }) => {
      expect(Object.hasOwn(BARE_GLOBAL_HINTS, globalName)).toBe(true);
      const specPath = `specs/metrics/tmp-${fnName}.lion.json`;

      const badExpr = buildBareGlobalExpr(head, globalName);
      const badSpec = makeCompiledSpec(fnName, ["return", badExpr]);
      const errs = precheckSpecJsonText(JSON.stringify(badSpec), specPath);
      expect(
        errs.some(
          (e) =>
            e.startsWith(`${specPath}:`) &&
            e.includes(`bare global "${globalName}" in "${head}"`) &&
            e.includes(`["global", "${globalName}"]`)
        )
      ).toBe(true);

      const wrappedExpr = buildBareGlobalExpr(head, ["global", globalName]);
      const wrappedSpec = makeCompiledSpec(fnName, ["return", wrappedExpr]);
      expect(
        precheckSpecJsonText(JSON.stringify(wrappedSpec), specPath)
      ).toEqual([]);

      const shadowedSpec = makeCompiledSpec(
        fnName,
        ["return", badExpr],
        [[globalName, "unknown"]]
      );
      expect(
        precheckSpecJsonText(JSON.stringify(shadowedSpec), specPath)
      ).toEqual([]);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "precheckSpecJsonText and validateSpecExpressions catch operator typos and bare globals inside verified-kernel theorem goals before Lion prover runs",
    {
      fnName: identArb,
      globalName: bareGlobalNameArb,
      thmTypo: Arbitrary.schema(
        Schema.Literals([
          "ts/as",
          "||",
          "&&",
          "===",
          "!==",
          "number/greaterThanOrEqual",
          "number/lessThanOrEqual",
        ])
      ),
    },
    ({ fnName, globalName, thmTypo }) => {
      const specPath = `specs/metrics/tmp-${fnName}-kernel.lion.json`;
      const badThmSpec: LionModuleSpec = {
        description: "theorem typo precheck test",
        functions: [
          {
            body: ["number/add", "n", 1],
            export: true,
            name: fnName,
            params: [["n", "number"]],
            returns: "number",
          },
        ],
        module: `thm-${fnName}`,
        target: `packages/metrics/src/tmp-${fnName}.ts`,
        theorems: [
          {
            goal: [thmTypo, [fnName, 1], 1],
            name: "op typo in theorem",
          },
          {
            goal: ["=", [".call", globalName, "keys", 1], 1],
            name: "bare global in theorem .call",
          },
        ],
        tier: "verified-kernel",
      };
      const errs = validateSpecExpressions(badThmSpec);
      expect(
        errs.some(
          (e) => e.includes("theorem op typo in theorem") && e.includes(thmTypo)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.includes("theorem bare global in theorem .call") &&
            e.includes(`bare global "${globalName}" in ".call"`)
        )
      ).toBe(true);

      const precheckErrs = precheckSpecJsonText(
        JSON.stringify(badThmSpec),
        specPath
      );
      expect(precheckErrs.length).toBeGreaterThanOrEqual(2);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "precheckSpecJsonText fails closed on invalid JSON syntax and non-object roots with spec path context",
    {
      badInput: Arbitrary.schema(
        Schema.Literals([
          "{ broken json",
          '{"module": "a",}',
          "[1, 2, 3]",
          "null",
          '"just-a-string"',
          "42",
        ])
      ),
      slug: identArb,
    },
    ({ badInput, slug }) => {
      const specPath = `specs/metrics/${slug}.lion.json`;
      const errs = precheckSpecJsonText(badInput, specPath);
      expect(errs.length).toBe(1);
      expect(errs[0]).toContain(specPath);
      expect(
        errs[0]?.includes("invalid JSON") ||
          errs[0]?.includes("spec root must be a JSON object")
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it("runPreExtractLint and extract CLI (--lint and pre-extract fail-fast) report ts/as, ||, and bare global .call hints before full extraction", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-precheck-lint-"));
    try {
      const goodPath = join(dir, "good.lion.json");
      const badPath = join(dir, "bad.lion.json");
      const malformedPath = join(dir, "malformed.lion.json");

      writeFileSync(
        goodPath,
        JSON.stringify(
          makeCompiledSpec("okFn", [
            "return",
            ["as", [".call", ["global", "JSON"], "stringify", "x"], "string"],
          ])
        ),
        "utf8"
      );
      writeFileSync(
        badPath,
        JSON.stringify(
          makeCompiledSpec("badFn", [
            "begin",
            ["define", "a", ["ts/as", "x", "string"]],
            ["define", "b", ["||", "a", ["quote", "fallback"]]],
            ["return", [".call", "Object", "keys", "b"]],
          ])
        ),
        "utf8"
      );
      writeFileSync(malformedPath, "{ not valid json", "utf8");

      const lintRes = runPreExtractLint(dir, [
        goodPath,
        badPath,
        malformedPath,
      ]);
      expect(lintRes.ok).toBe(false);
      expect(lintRes.specCount).toBe(3);
      expect(lintRes.issues.length).toBe(2);

      const badIssue = lintRes.issues.find((i) =>
        i.specPath.endsWith("bad.lion.json")
      );
      expect(badIssue).toBeDefined();
      const joined = (badIssue?.diagnostics ?? []).join("\n");
      expect(joined).toContain('use ["as", expr, "Type"]');
      expect(joined).toContain('use ["or", ...]');
      expect(joined).toContain('["global", "Object"]');

      const malformedIssue = lintRes.issues.find((i) =>
        i.specPath.endsWith("malformed.lion.json")
      );
      expect(malformedIssue?.diagnostics[0]).toContain("invalid JSON");

      const cliLint = spawnSync(
        "bun",
        ["run", "packages/metrics/extract.ts", "--lint", "--spec", badPath],
        { cwd: REPOSITORY, encoding: "utf8" }
      );
      expect(cliLint.status).toBe(1);
      expect(cliLint.stderr).toContain("[PRECHECK FAILED]");
      expect(cliLint.stderr).toContain('use ["as", expr, "Type"]');
      expect(cliLint.stderr).toContain('use ["or", ...]');
      expect(cliLint.stderr).toContain('["global", "Object"]');

      const cliPrecheckBeforeExtract = spawnSync(
        "bun",
        ["run", "packages/metrics/extract.ts", "--check", "--spec", badPath],
        { cwd: REPOSITORY, encoding: "utf8" }
      );
      expect(cliPrecheckBeforeExtract.status).toBe(1);
      expect(cliPrecheckBeforeExtract.stderr).toContain(
        "skipped full extraction"
      );

      const cliGoodLint = spawnSync(
        "bun",
        ["run", "packages/metrics/extract.ts", "--lint", "--spec", goodPath],
        { cwd: REPOSITORY, encoding: "utf8" }
      );
      expect(cliGoodLint.status).toBe(0);
      expect(cliGoodLint.stdout).toContain("PASSED");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
