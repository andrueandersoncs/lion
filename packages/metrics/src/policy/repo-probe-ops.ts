/**
 * Modular TypeScript-AST policy extension enforcing parity between canonical
 * `REPO_FILE_OPS` / `REPO_PATH_OPS` in `packages/history/src/repo.ts` and every
 * static probe-op consumer (`packages/history/src/cache.ts`,
 * `packages/metrics/src/at-risk.ts`, `packages/site-runtime/src/doc-probes.ts`).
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
  let cur = expr;
  while (
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isParenthesizedExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
};

const findVariableInitializer = (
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

const collectStringLiteralsFromArray = (
  arr: ts.ArrayLiteralExpression
): {
  readonly literals: readonly string[];
  readonly spreads: readonly string[];
} => {
  const literals: string[] = [];
  const spreads: string[] = [];
  for (const el of arr.elements) {
    const inner = unwrapExpression(el);
    if (
      ts.isStringLiteral(inner) ||
      ts.isNoSubstitutionTemplateLiteral(inner)
    ) {
      literals.push(inner.text);
    } else if (ts.isSpreadElement(inner)) {
      const target = unwrapExpression(inner.expression);
      if (ts.isIdentifier(target)) {
        spreads.push(target.text);
      }
    }
  }
  return { literals, spreads };
};

const extractArrayOrSetElements = (
  expr: ts.Expression | undefined
): {
  readonly literals: readonly string[];
  readonly spreads: readonly string[];
} => {
  if (expr === undefined) {
    return { literals: [], spreads: [] };
  }
  const inner = unwrapExpression(expr);
  if (ts.isArrayLiteralExpression(inner)) {
    return collectStringLiteralsFromArray(inner);
  }
  if (
    ts.isNewExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === "Set" &&
    inner.arguments !== undefined &&
    inner.arguments.length === 1
  ) {
    const arg = inner.arguments[0];
    if (arg !== undefined) {
      const unwrappedArg = unwrapExpression(arg);
      if (ts.isArrayLiteralExpression(unwrappedArg)) {
        return collectStringLiteralsFromArray(unwrappedArg);
      }
    }
  }
  return { literals: [], spreads: [] };
};

/**
 * Extracts sorted unique string literals declared inside `const <name> = [...]`
 * (or `new Set([...])`) via the TypeScript compiler AST (`ts.createSourceFile`).
 */
export const extractConstStringArray = (
  source: string,
  constName: string
): readonly string[] => {
  const sf = ts.createSourceFile(
    "probe-ops.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const init = findVariableInitializer(sf, constName);
  return [...new Set(extractArrayOrSetElements(init).literals)].sort();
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
  const fileInfo = extractArrayOrSetElements(
    findVariableInitializer(sf, "REPO_FILE_OPS")
  );
  const fileOps = [...new Set(fileInfo.literals)].sort();
  const pathInfo = extractArrayOrSetElements(
    findVariableInitializer(sf, "REPO_PATH_OPS")
  );
  const spreadsFileOps = pathInfo.spreads.includes("REPO_FILE_OPS");
  const pathOps = [
    ...new Set([...(spreadsFileOps ? fileOps : []), ...pathInfo.literals]),
  ].sort();
  return { fileOps, pathOps };
};

const importsRepoOpConstant = (
  sf: ts.SourceFile,
  symbol: "REPO_FILE_OPS" | "REPO_PATH_OPS"
): boolean => {
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text === "./repo.ts" &&
      stmt.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(stmt.importClause.namedBindings)
    ) {
      for (const el of stmt.importClause.namedBindings.elements) {
        if ((el.propertyName ?? el.name).text === symbol) {
          return true;
        }
      }
    }
  }
  return false;
};

const isSetFromCanonicalRepoOps = (
  init: ts.Expression | undefined,
  importsFileOps: boolean,
  importsPathOps: boolean
): boolean => {
  if (init === undefined) {
    return false;
  }
  const inner = unwrapExpression(init);
  if (
    !(
      ts.isNewExpression(inner) &&
      ts.isIdentifier(inner.expression) &&
      inner.expression.text === "Set" &&
      inner.arguments !== undefined &&
      inner.arguments.length === 1
    )
  ) {
    return false;
  }
  const arg = inner.arguments[0];
  if (arg === undefined) {
    return false;
  }
  const unwrappedArg = unwrapExpression(arg);
  if (
    importsFileOps &&
    ts.isIdentifier(unwrappedArg) &&
    unwrappedArg.text === "REPO_FILE_OPS"
  ) {
    return true;
  }
  return (
    importsPathOps &&
    ts.isCallExpression(unwrappedArg) &&
    ts.isPropertyAccessExpression(unwrappedArg.expression) &&
    ts.isIdentifier(unwrappedArg.expression.expression) &&
    unwrappedArg.expression.expression.text === "REPO_PATH_OPS" &&
    unwrappedArg.expression.name.text === "filter"
  );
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
  const importsFileOps = importsRepoOpConstant(sf, "REPO_FILE_OPS");
  const importsPathOps = importsRepoOpConstant(sf, "REPO_PATH_OPS");
  const init =
    findVariableInitializer(sf, "CACHE_READ_OPS") ??
    findVariableInitializer(sf, "READ_OPS");
  if (isSetFromCanonicalRepoOps(init, importsFileOps, importsPathOps)) {
    return canonicalFileOps;
  }
  return [...new Set(extractArrayOrSetElements(init).literals)].sort();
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
