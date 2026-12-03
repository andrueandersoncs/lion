/**
 * Modular AST-backed policy extension enforcing Lion's anti-monolith policy
 * architecture:
 * 1. `policy-monolith-ratchet` & `monolithic-policy-growth`: prevent monolithic
 *    `packages/metrics/src/policy.ts` and `policy/repo-invariants.json` from
 *    growing past their ratcheted line and rule ceilings.
 * 2. `orphan-policy-extension` & `unregistered-policy-extension`: ensure every
 *    plugin file under `packages/metrics/src/policy/*.ts` exports a valid
 *    `PolicyExtensionSpec` (for auto-discovery) or is registered in
 *    `POLICY_EXTENSIONS`.
 * 3. `malformed-policy-invariant-file`: ensure every `policy/invariants/*.json`
 *    file parses cleanly as a Lion `["begin", ...]` program.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const POLICY_MONOLITH_FILES = [
  "packages/metrics/src/policy.ts",
  "policy/repo-invariants.json",
] as const;

const EXCLUDED_EXTENSION_FILES = new Set(["extensions.ts", "types.ts"]);
const POLICY_EXT_DIR = "packages/metrics/src/policy";
const EXTENSIONS_REL = `${POLICY_EXT_DIR}/extensions.ts`;
const MONOLITHIC_INVARIANTS_REL = "policy/repo-invariants.json";

/** Counts newline-delimited lines in `text` (0 for empty string). */
export const countLines = (text: string): number =>
  text.length === 0 ? 0 : text.split("\n").length;

const hasExportModifier = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
    false);

const isSpecObjectLiteral = (expr: ts.Expression): boolean => {
  if (!ts.isObjectLiteralExpression(expr)) {
    return false;
  }
  const propNames = new Set<string>();
  for (const prop of expr.properties) {
    if (
      (ts.isPropertyAssignment(prop) ||
        ts.isShorthandPropertyAssignment(prop) ||
        ts.isMethodDeclaration(prop)) &&
      prop.name !== undefined &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
    ) {
      propNames.add(prop.name.text);
    }
  }
  return propNames.has("name") && propNames.has("collectAtoms");
};

/**
 * Statically checks via TypeScript AST whether a policy extension `.ts` source
 * exports at least one `PolicyExtensionSpec`-shaped value (`PolicyExtensionSpec`
 * type annotation or an exported object literal with `name` + `collectAtoms`).
 */
export const hasExportedPolicyExtensionSpec = (sourceText: string): boolean => {
  const sf = ts.createSourceFile(
    "extension.ts",
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  for (const stmt of sf.statements) {
    if (!(hasExportModifier(stmt) && ts.isVariableStatement(stmt))) {
      continue;
    }
    for (const decl of stmt.declarationList.declarations) {
      if (decl.type?.getText(sf).includes("PolicyExtensionSpec")) {
        return true;
      }
      if (
        decl.initializer !== undefined &&
        isSpecObjectLiteral(decl.initializer)
      ) {
        return true;
      }
    }
  }
  return false;
};

/** Returns `true` iff `text` parses as a valid Lion `["begin", ...]` JSON array. */
export const isValidLionBeginProgram = (text: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.length >= 1 && parsed[0] === "begin";
  } catch {
    return false;
  }
};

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
 * Parses a static `packages/metrics/src/policy/extensions.ts` source via
 * TypeScript AST and returns the set of local `./<file>.ts` modules imported
 * as values and referenced in `POLICY_EXTENSIONS`.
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
 * `extensions.ts`) and test/declaration files.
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
        !entry.name.endsWith(".d.ts") &&
        !EXCLUDED_EXTENSION_FILES.has(entry.name)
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

const q = (value: string): readonly ["quote", string] => ["quote", value];

export const collectPolicyModularityAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];

  for (const rel of POLICY_MONOLITH_FILES) {
    const full = join(repoRoot, rel);
    if (existsSync(full)) {
      atoms.push([
        "policy_monolith_lines",
        q(rel),
        countLines(readFileSync(full, "utf8")),
      ]);
    }
  }

  const extPath = join(repoRoot, EXTENSIONS_REL);
  const extSource = existsSync(extPath) ? readFileSync(extPath, "utf8") : "";
  const autoDiscovered = extSource.includes("loadPolicyExtensionsFromDir");
  const staticRegistered = autoDiscovered
    ? new Set<string>()
    : findRegisteredExtensionModules(extSource);

  const extDir = join(repoRoot, POLICY_EXT_DIR);
  for (const file of listPolicyExtensionFiles(repoRoot)) {
    const rel = `${POLICY_EXT_DIR}/${file}`;
    const valid = hasExportedPolicyExtensionSpec(
      readFileSync(join(extDir, file), "utf8")
    );
    atoms.push(["policy_extension_module", q(rel), valid]);
    atoms.push([
      "policy_extension_registration",
      q(rel),
      autoDiscovered ? valid : staticRegistered.has(file),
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

  const invDir = join(repoRoot, "policy/invariants");
  if (existsSync(invDir)) {
    const files = readdirSync(invDir)
      .filter((file) => file.endsWith(".json"))
      .sort();
    for (const file of files) {
      const rel = `policy/invariants/${file}`;
      const valid = isValidLionBeginProgram(
        readFileSync(join(invDir, file), "utf8")
      );
      atoms.push(["policy_invariant_file", q(rel), valid]);
    }
  }

  return atoms;
};

export const policyModularityExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectPolicyModularityAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "unregistered-policy-extension") {
      return `export a valid PolicyExtensionSpec from ${violation.subject} (or register it in POLICY_EXTENSIONS inside packages/metrics/src/policy/extensions.ts)`;
    }
    if (violation.kind === "monolithic-policy-growth") {
      return `move new policy rules out of monolithic policy/repo-invariants.json (${violation.detail}) into a standalone policy/invariants/<topic>.json file`;
    }
    return undefined;
  },
  name: "policy-modularity",
};
