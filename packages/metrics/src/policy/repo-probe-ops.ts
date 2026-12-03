/**
 * Modular policy extension enforcing parity between canonical `REPO_FILE_OPS` /
 * `REPO_PATH_OPS` in `packages/history/src/repo.ts` and every static probe-op
 * consumer (`packages/history/src/cache.ts`, `packages/metrics/src/at-risk.ts`,
 * `packages/site-runtime/src/doc-probes.ts`), parsed via the TypeScript
 * compiler AST (`ts.createSourceFile`) rather than regexes.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REPO_SRC_PATH = "packages/history/src/repo.ts";
const CACHE_SRC_PATH = "packages/history/src/cache.ts";
const AT_RISK_SRC_PATH = "packages/metrics/src/at-risk.ts";
const DOC_PROBES_SRC_PATH = "packages/site-runtime/src/doc-probes.ts";

const unwrapExpression = (expr: ts.Expression): ts.Expression => {
  if (
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isParenthesizedExpression(expr)
  ) {
    return unwrapExpression(expr.expression);
  }
  return expr;
};

const findConstInitializer = (
  sf: ts.SourceFile,
  constName: string
): ts.Expression | undefined => {
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue;
    }
    for (const decl of stmt.declarationList.declarations) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.name.text === constName &&
        decl.initializer !== undefined
      ) {
        return unwrapExpression(decl.initializer);
      }
    }
  }
  return undefined;
};

const extractArrayElements = (
  expr: ts.Expression
): { readonly literals: string[]; readonly spreads: string[] } => {
  const unwrapped = unwrapExpression(expr);
  if (ts.isArrayLiteralExpression(unwrapped)) {
    const literals: string[] = [];
    const spreads: string[] = [];
    for (const element of unwrapped.elements) {
      if (ts.isStringLiteralLike(element)) {
        literals.push(element.text);
      } else if (
        ts.isSpreadElement(element) &&
        ts.isIdentifier(element.expression)
      ) {
        spreads.push(element.expression.text);
      }
    }
    return { literals, spreads };
  }
  if (
    ts.isNewExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.expression.text === "Set" &&
    unwrapped.arguments?.[0] !== undefined
  ) {
    return extractArrayElements(unwrapped.arguments[0]);
  }
  return { literals: [], spreads: [] };
};

/**
 * Extracts quoted string literals declared inside `const <name> = [...]`
 * (or `new Set([...])`) in a TypeScript source file using `ts.createSourceFile`.
 */
export const extractConstStringArray = (
  source: string,
  constName: string
): readonly string[] => {
  const sf = ts.createSourceFile(
    "source.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const init = findConstInitializer(sf, constName);
  if (init === undefined) {
    return [];
  }
  const { literals } = extractArrayElements(init);
  return [...new Set(literals)].sort();
};

const readIfPresent = (
  repoRoot: string,
  relPath: string
): string | undefined => {
  const full = join(repoRoot, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : undefined;
};

const extractCanonicalOps = (
  repoSource: string
): {
  readonly fileOps: readonly string[];
  readonly pathOps: readonly string[];
} => {
  const sf = ts.createSourceFile(
    REPO_SRC_PATH,
    repoSource,
    ts.ScriptTarget.Latest,
    true
  );
  const fileInit = findConstInitializer(sf, "REPO_FILE_OPS");
  const pathInit = findConstInitializer(sf, "REPO_PATH_OPS");
  const fileOps =
    fileInit === undefined
      ? []
      : [...new Set(extractArrayElements(fileInit).literals)].sort();
  const pathParts =
    pathInit === undefined
      ? { literals: [], spreads: [] }
      : extractArrayElements(pathInit);
  const spreadsFileOps = pathParts.spreads.includes("REPO_FILE_OPS");
  const pathOps = [
    ...new Set([...(spreadsFileOps ? fileOps : []), ...pathParts.literals]),
  ].sort();
  return { fileOps, pathOps };
};

const importsRepoCanonicalOps = (sf: ts.SourceFile): boolean => {
  for (const stmt of sf.statements) {
    if (
      !(
        ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)
      ) ||
      stmt.moduleSpecifier.text !== "./repo.ts"
    ) {
      continue;
    }
    const bindings = stmt.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) {
      continue;
    }
    for (const spec of bindings.elements) {
      const imported = spec.propertyName?.text ?? spec.name.text;
      if (imported === "REPO_FILE_OPS" || imported === "REPO_PATH_OPS") {
        return true;
      }
    }
  }
  return false;
};

const isCanonicalSetArg = (arg: ts.Expression): boolean => {
  const unwrapped = unwrapExpression(arg);
  if (ts.isIdentifier(unwrapped) && unwrapped.text === "REPO_FILE_OPS") {
    return true;
  }
  return (
    ts.isCallExpression(unwrapped) &&
    ts.isPropertyAccessExpression(unwrapped.expression) &&
    ts.isIdentifier(unwrapped.expression.expression) &&
    unwrapped.expression.expression.text === "REPO_PATH_OPS" &&
    unwrapped.expression.name.text === "filter"
  );
};

const constructsSetFromCanonicalOps = (sf: ts.SourceFile): boolean => {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Set" &&
      node.arguments?.[0] !== undefined &&
      isCanonicalSetArg(node.arguments[0])
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
};

const extractCacheOps = (
  cacheSource: string,
  canonicalFileOps: readonly string[]
): readonly string[] => {
  const sf = ts.createSourceFile(
    CACHE_SRC_PATH,
    cacheSource,
    ts.ScriptTarget.Latest,
    true
  );
  if (importsRepoCanonicalOps(sf) && constructsSetFromCanonicalOps(sf)) {
    return canonicalFileOps;
  }
  return extractConstStringArray(cacheSource, "READ_OPS");
};

/** Collects `canonical_repo_probe_op`, `repo_probe_op_consumer`, and `consumer_repo_probe_op` atoms. */
export const collectRepoProbeOpAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const repoSource = readIfPresent(repoRoot, REPO_SRC_PATH);
  if (repoSource === undefined) {
    return [];
  }
  const { fileOps, pathOps } = extractCanonicalOps(repoSource);
  if (fileOps.length === 0 && pathOps.length === 0) {
    return [];
  }

  const atoms: unknown[] = [];
  for (const op of fileOps) {
    atoms.push(["canonical_repo_probe_op", ["quote", "file"], ["quote", op]]);
  }
  for (const op of pathOps) {
    atoms.push(["canonical_repo_probe_op", ["quote", "path"], ["quote", op]]);
  }

  const addConsumer = (
    consumer: string,
    kind: "file" | "path",
    ops: readonly string[]
  ): void => {
    atoms.push([
      "repo_probe_op_consumer",
      ["quote", consumer],
      ["quote", kind],
    ]);
    for (const op of ops) {
      atoms.push([
        "consumer_repo_probe_op",
        ["quote", consumer],
        ["quote", kind],
        ["quote", op],
      ]);
    }
  };

  const cacheSource = readIfPresent(repoRoot, CACHE_SRC_PATH);
  if (cacheSource !== undefined) {
    addConsumer(CACHE_SRC_PATH, "file", extractCacheOps(cacheSource, fileOps));
  }

  const atRiskSource = readIfPresent(repoRoot, AT_RISK_SRC_PATH);
  if (atRiskSource !== undefined) {
    const ops = extractConstStringArray(atRiskSource, "AT_RISK_READ_OPS");
    addConsumer(
      AT_RISK_SRC_PATH,
      "path",
      ops.length > 0 ? ops : extractConstStringArray(atRiskSource, "READS")
    );
  }

  const docProbesSource = readIfPresent(repoRoot, DOC_PROBES_SRC_PATH);
  if (docProbesSource !== undefined) {
    const ops = extractConstStringArray(docProbesSource, "DOC_PROBE_FILE_OPS");
    addConsumer(
      DOC_PROBES_SRC_PATH,
      "file",
      ops.length > 0
        ? ops
        : extractConstStringArray(docProbesSource, "REPO_FILE_CALLS")
    );
  }

  return atoms;
};

export const repoProbeOpsParityExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectRepoProbeOpAtoms(repoRoot),
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "repo-probe-op-drift"
      ? `add ${violation.detail} to ${violation.subject} (or import REPO_FILE_OPS / REPO_PATH_OPS from packages/history/src/repo.ts) so all probe consumers stay in parity`
      : undefined,
  name: "repo-probe-ops-parity",
};
