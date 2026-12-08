/**
 * Bootstrap-safe CLI helpers for `extract --forms`, `--scaffold-module`, and
 * `--scaffold-kernel` (extracted from `../extract.ts`).
 *
 * Intentionally avoids any static runtime imports of spec-generated targets or
 * Stage-1 extractor modules so Stage-0 bootstrap recovery always boots.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "./extract-ts-core.ts";

export interface SpecDslHintsProvider {
  readonly isValidKernelSpecSlug: (pkg: string, name: string) => boolean;
  readonly kernelSpecPathFor: (pkg: string, name: string) => string;
  readonly kernelTargetPathFor: (pkg: string, name: string) => string;
  readonly SPEC_DSL_CHEATSHEET: string;
}

export interface ScaffoldSpecResult {
  readonly message: string;
  readonly ok: boolean;
  readonly specPath?: string;
}

export const formatSpecFormsReference = (prefix?: string): string => {
  const filter = prefix?.trim() ?? "";
  const matches = (name: string): boolean =>
    filter.length === 0 || name.startsWith(filter);
  const stmts = [...STATEMENT_ONLY_FORMS].sort().filter(matches);
  const byNs = new Map<string, string[]>();
  for (const op of SUPPORTED_SPEC_OPERATORS) {
    if (!matches(op)) {
      continue;
    }
    const slash = op.indexOf("/");
    const ns = slash > 0 ? op.slice(0, slash) : "core";
    const list = byNs.get(ns) ?? [];
    list.push(op);
    byNs.set(ns, list);
  }
  const lines: string[] = [
    `Lion Spec Canonical Forms${filter.length > 0 ? ` (prefix: "${filter}")` : ""}:`,
    "",
    `Statement-only forms (${stmts.length}):`,
    `  ${stmts.length > 0 ? stmts.join(", ") : "(none matching prefix)"}`,
    "",
    "Special expression / data forms:",
    "  begin, cond, else, lambda, quote, regex, template, global, new, ., ?., .call, ?.call, index, as, typeof, instanceof, in-op, spread, ..., ??, ?, and, or, not, kv, prop, ts/call, ts/call-t, ts/fn, ts/gen, ts/async-lambda, ts/await, ts/opt-call, ts/opt-index, ts/opt-mcall, ts/satisfies, undefined, null",
    "",
    `Operators by namespace (${SUPPORTED_SPEC_OPERATORS.length} total):`,
  ];
  for (const [ns, ops] of [...byNs.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    lines.push(`  ${ns}/* (${ops.length}): ${ops.join(", ")}`);
  }
  if (byNs.size === 0) {
    lines.push("  (no operators matching prefix)");
  }
  lines.push(
    "",
    "Common authoring rules:",
    '  - Mutable local: ["let", name, init] (not define-mut); immutable local: ["define", name, init]',
    "  - Statement begin works uniformly inside if/try/while/for/for-of/for-range/switch/block (no IIFE)",
    '  - JS globals: ["ts/call", ["global", "String"], x] or [".call", ["global", "Object"], "keys", obj]',
    '  - Static JSON arrays/objects in constants: wrap in ["quote", ...] or build with ["array/make", ...]',
    '  - Array spread: ["array/make", ["spread", xs]] (not array/spread)'
  );
  return lines.join("\n");
};

export const scaffoldCompiledModuleWithHints = (
  repoRoot: string,
  rawSlug: string,
  hints: SpecDslHintsProvider
): ScaffoldSpecResult => {
  const { isValidKernelSpecSlug, SPEC_DSL_CHEATSHEET } = hints;
  const slashIdx = rawSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx !== rawSlug.lastIndexOf("/")) {
    return {
      message: `Expected <pkg>/<name> for --scaffold-module (got "${rawSlug}").`,
      ok: false,
    };
  }
  const pkg = rawSlug.slice(0, slashIdx).trim();
  const name = rawSlug.slice(slashIdx + 1).trim();
  if (!isValidKernelSpecSlug(pkg, `${name}-kernel`)) {
    return {
      message: `Invalid --scaffold-module slug "${rawSlug}".`,
      ok: false,
    };
  }
  const specPath = `specs/${pkg}/${name}.lion.json`;
  const targetPath = `packages/${pkg}/src/${name}.ts`;
  const absSpec = join(repoRoot, specPath);
  if (existsSync(absSpec)) {
    return {
      message: `Spec already exists at ${specPath} (refusing to overwrite).`,
      ok: false,
      specPath,
    };
  }
  const starter = {
    constants: [],
    description: `Pure functional-core module for @lionlang/${pkg} (${name}).`,
    functions: [
      {
        body: ["begin", ["return", "value"]],
        doc: "Replace with pure functional-core helpers.",
        export: true,
        name: "identityValue",
        params: [["value", "string"]],
        returns: "string",
        runtimeOnly: true,
      },
    ],
    module: `${pkg}-${name}`,
    target: targetPath,
    theorems: [],
    tier: "compiled-module",
  };
  mkdirSync(dirname(absSpec), { recursive: true });
  writeFileSync(absSpec, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
  return {
    message: `Created ${specPath} -> ${targetPath}\nNext: bun run extract --spec ${specPath}\n\n${SPEC_DSL_CHEATSHEET}`,
    ok: true,
    specPath,
  };
};

export const scaffoldVerifiedKernelWithHints = (
  repoRoot: string,
  rawSlug: string,
  hints: SpecDslHintsProvider
): ScaffoldSpecResult => {
  const {
    isValidKernelSpecSlug,
    kernelSpecPathFor,
    kernelTargetPathFor,
    SPEC_DSL_CHEATSHEET,
  } = hints;
  const slashIdx = rawSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx !== rawSlug.lastIndexOf("/")) {
    return {
      message: `Expected <pkg>/<name> for --scaffold-kernel (got "${rawSlug}").`,
      ok: false,
    };
  }
  const pkg = rawSlug.slice(0, slashIdx).trim();
  const name = rawSlug.slice(slashIdx + 1).trim();
  if (!isValidKernelSpecSlug(pkg, name)) {
    return {
      message: `Invalid --scaffold-kernel slug "${rawSlug}".`,
      ok: false,
    };
  }
  const specPath = kernelSpecPathFor(pkg, name);
  const targetPath = kernelTargetPathFor(pkg, name);
  const absSpec = join(repoRoot, specPath);
  if (existsSync(absSpec)) {
    return {
      message: `Spec already exists at ${specPath} (refusing to overwrite).`,
      ok: false,
      specPath,
    };
  }
  const starter = {
    description: `Verified functional-core kernel for @lionlang/${pkg} (${name}).`,
    functions: [
      {
        body: ["number/greaterThanOrEqualTo", "value", "minValue"],
        doc: "Example predicate: returns true iff value >= minValue.",
        name: "meetsMinimum",
        params: [
          ["value", "number"],
          ["minValue", "number"],
        ],
        returns: "boolean",
      },
    ],
    module: `${pkg}-${name}`,
    target: targetPath,
    theorems: [
      {
        goal: [
          "not",
          [
            "exists",
            ["?v", "?m"],
            [
              "and",
              ["schema/fits?", "?v", "value/integer?"],
              ["schema/fits?", "?m", "value/integer?"],
              ["number/lessThan", "?v", "?m"],
              ["=", ["meetsMinimum", "?v", "?m"], true],
            ],
          ],
        ],
        name: "meetsMinimum rejects any value strictly below minValue",
      },
    ],
    tier: "verified-kernel",
  };
  mkdirSync(dirname(absSpec), { recursive: true });
  writeFileSync(absSpec, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
  return {
    message: `Created ${specPath} -> ${targetPath}\nNext: bun run extract --spec ${specPath}\n${SPEC_DSL_CHEATSHEET}`,
    ok: true,
    specPath,
  };
};
