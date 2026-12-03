/**
 * Modular AST-backed policy extension enforcing Lion's anti-monolith policy
 * architecture:
 * 1. Every collector module in `packages/metrics/src/policy/*.ts` (other than
 *    `types.ts` and `extensions.ts`) must be imported and listed in
 *    `POLICY_EXTENSIONS` in `packages/metrics/src/policy/extensions.ts`.
 * 2. Monolithic `policy/repo-invariants.json` may not grow past its frozen
 *    `policy_violation` rule ceiling — new invariants must live in standalone
 *    `policy/invariants/<topic>.json` files.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const INFRA_POLICY_FILES = new Set(["extensions.ts", "types.ts"]);
const POLICY_EXT_DIR = "packages/metrics/src/policy";
const EXTENSIONS_REL = `${POLICY_EXT_DIR}/extensions.ts`;
const MONOLITHIC_INVARIANTS_REL = "policy/repo-invariants.json";

const recordImportClauseBindings = (
  clause: ts.ImportClause,
  targetFile: string,
  bindings: Map<string, string>
): void => {
  if (clause.name !== undefined) {
    bindings.set(clause.name.text, targetFile);
  }
  const named = clause.namedBindings;
  if (named === undefined || !ts.isNamedImports(named)) {
    return;
  }
  for (const el of named.elements) {
    if (!el.isTypeOnly) {
      bindings.set(el.name.text, targetFile);
    }
  }
};

const collectLocalImportBindings = (
  sf: ts.SourceFile
): ReadonlyMap<string, string> => {
  const bindings = new Map<string, string>();
  for (const stmt of sf.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      stmt.importClause === undefined ||
      stmt.importClause.isTypeOnly ||
      !ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      continue;
    }
    const spec = stmt.moduleSpecifier.text;
    if (spec.startsWith("./")) {
      recordImportClauseBindings(stmt.importClause, basename(spec), bindings);
    }
  }
  return bindings;
};

const unwrapExpr = (expr: ts.Expression): ts.Expression => {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
};

const findPolicyExtensionsArray = (
  sf: ts.SourceFile
): ts.ArrayLiteralExpression | undefined => {
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue;
    }
    for (const decl of stmt.declarationList.declarations) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.name.text === "POLICY_EXTENSIONS" &&
        decl.initializer !== undefined
      ) {
        const init = unwrapExpr(decl.initializer);
        if (ts.isArrayLiteralExpression(init)) {
          return init;
        }
      }
    }
  }
  return undefined;
};

/**
 * Parses a `packages/metrics/src/policy/extensions.ts` source via TypeScript
 * AST and returns the set of local `./<file>.ts` modules imported as values
 * and referenced in `POLICY_EXTENSIONS`.
 */
export const findRegisteredExtensionModules = (
  extensionsSource: string
): ReadonlySet<string> => {
  const sf = ts.createSourceFile(
    "extensions.ts",
    extensionsSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const bindings = collectLocalImportBindings(sf);
  const registered = new Set<string>();
  const arrayExpr = findPolicyExtensionsArray(sf);
  if (arrayExpr === undefined) {
    return registered;
  }
  for (const el of arrayExpr.elements) {
    const inner = unwrapExpr(el);
    if (ts.isIdentifier(inner)) {
      const target = bindings.get(inner.text);
      if (target !== undefined) {
        registered.add(target);
      }
    }
  }
  return registered;
};

/**
 * Lists all policy extension collector filenames under
 * `packages/metrics/src/policy/` excluding infrastructure files (`types.ts`,
 * `extensions.ts`).
 */
export const listPolicyExtensionFiles = (
  repoRoot: string
): readonly string[] => {
  const dir = join(repoRoot, POLICY_EXT_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !INFRA_POLICY_FILES.has(entry.name)
    )
    .map((entry) => entry.name)
    .sort();
};

/**
 * Counts declared `["rule", ["policy_violation", ...], ...]` forms in a parsed
 * Lion policy program (specifically monolithic `policy/repo-invariants.json`).
 */
export const countPolicyViolationRules = (program: unknown): number => {
  if (!Array.isArray(program)) {
    return 0;
  }
  let count = 0;
  for (const form of program) {
    if (
      Array.isArray(form) &&
      form[0] === "rule" &&
      Array.isArray(form[1]) &&
      form[1][0] === "policy_violation"
    ) {
      count += 1;
    }
  }
  return count;
};

export const policyModularityExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] => {
    const atoms: unknown[] = [];
    const extPath = join(repoRoot, EXTENSIONS_REL);
    const registered = existsSync(extPath)
      ? findRegisteredExtensionModules(readFileSync(extPath, "utf8"))
      : new Set<string>();
    for (const file of listPolicyExtensionFiles(repoRoot)) {
      atoms.push([
        "policy_extension_registration",
        ["quote", `${POLICY_EXT_DIR}/${file}`],
        registered.has(file),
      ]);
    }
    const monolithicPath = join(repoRoot, MONOLITHIC_INVARIANTS_REL);
    if (existsSync(monolithicPath)) {
      try {
        const parsed = JSON.parse(
          readFileSync(monolithicPath, "utf8")
        ) as unknown;
        atoms.push([
          "monolithic_policy_rule_count",
          countPolicyViolationRules(parsed),
        ]);
      } catch {
        // Parse errors are surfaced by loadPolicyProgram.
      }
    }
    return atoms;
  },
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "unregistered-policy-extension") {
      return `import and register ${violation.subject} in POLICY_EXTENSIONS inside packages/metrics/src/policy/extensions.ts`;
    }
    if (violation.kind === "monolithic-policy-growth") {
      return `move new policy rules out of monolithic policy/repo-invariants.json (${violation.detail}) into a standalone policy/invariants/<topic>.json file`;
    }
    return undefined;
  },
  name: "policy-modularity",
};
