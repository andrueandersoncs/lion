// Generated from specs/metrics/wal-schema-evolution.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Runtime SQLite WAL relation-arity schema-evolution guard and static WAL ontology arity scanner (policy/repo-invariants.json, policy/invariants/*.json, policy/work-queue.json, policy/project-db.json, packages/agent/src/board-ontology.json, packages/metrics/src/message-rules.json, and inline SESSION_MEMORY_PROGRAM / LEGACY_SUMMARY_SCHEMA in packages/metrics/src/mcp-repo.ts) backed by wal-schema-evolution-kernel. Prevents LogicError arity mismatches when existing WAL relations mutate arity while preserving live work/* and session_* WAL commits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSourceFile, type Expression, isArrayLiteralExpression, isIdentifier, isNoSubstitutionTemplateLiteral, isNumericLiteral, isObjectLiteralExpression, isPrefixUnaryExpression, isPropertyAssignment, isStringLiteral, isVariableStatement, ScriptKind, ScriptTarget, SyntaxKind } from "typescript";
import { propNameText, unwrapExpr } from "./policy-ast-helpers.ts";
import { classifyRelationEvolution, isCompatibleArity, shouldAcceptFactAtom, shouldAcceptSchemaForm, UNKNOWN_PERSISTED_ARITY } from "./wal-schema-evolution-kernel.ts";

export interface SchemaArityMismatch {
  readonly declaredArity: number;
  readonly existingArity: number;
  readonly name: string;
}

export interface PolicyRelationArityEntry {
  readonly arity: number;
  readonly file: string;
  readonly name: string;
}

export interface PolicyRelationArityIssue {
  readonly detail: string;
  readonly subject: string;
}

export const WAL_LOCKED_ONTOLOGY_FILES: readonly string[] = ["policy/work-queue.json", "policy/project-db.json", "packages/agent/src/board-ontology.json", "packages/metrics/src/message-rules.json"];

export const WAL_INLINE_MCP_REPO_FILE: string = "packages/metrics/src/mcp-repo.ts";

export const WAL_INLINE_MCP_REPO_SCHEMAS: readonly string[] = ["SESSION_MEMORY_PROGRAM", "LEGACY_SUMMARY_SCHEMA"];

/** Extracts a relation-name -> arity map from a LogicDatabase relations Map (using info.columns.length) or a ReadonlySet<string> (recording UNKNOWN_PERSISTED_ARITY = -1). */
export const extractExistingRelationArities = (existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>): ReadonlyMap<string, number> => {
  const arities = new Map<string, number>();
  if (existingRelations instanceof Map) {
    {
      for (const entry of existingRelations.entries()) {
        {
          const name = entry[0];
          const info = entry[1];
          const cols = (info !== null) && ((typeof info) === "object") ? ((info as { readonly columns?: unknown })).columns : undefined;
          const arity = Array.isArray(cols) ? cols.length : UNKNOWN_PERSISTED_ARITY;
          arities.set(name, arity);
        }
      }
      return arities;
    }
  }
  for (const name of existingRelations.keys()) {
    arities.set((name as string), UNKNOWN_PERSISTED_ARITY);
  }
  return arities;
};

const collectMismatchesRecursive = (existingArities: ReadonlyMap<string, number>, node: unknown, out: Map<string, SchemaArityMismatch>): void => {
  if (!(Array.isArray(node)) || (node.length === 0)) {
    return;
  }
  const head = node[0];
  if (head === "begin") {
    {
      for (let i = 1; i < node.length; i += 1) {
        collectMismatchesRecursive(existingArities, node[i], out);
      }
      return;
    }
  }
  if ((head === "relation") && ((typeof node[1]) === "string") && Array.isArray(node[2])) {
    {
      const name = node[1] as string;
      const declaredArity = ((node[2] as readonly unknown[])).length;
      const existsInWal = existingArities.has(name);
      const existingArity = existingArities.get(name) ?? UNKNOWN_PERSISTED_ARITY;
      if (classifyRelationEvolution(existsInWal, existingArity, declaredArity) === "guard_arity_mismatch") {
        out.set(name, { declaredArity, existingArity, name });
      }
    }
  }
};

/** Detects every relation declared in schemaForms whose column count conflicts with an existing persisted relation in existingRelations. */
export const detectSchemaArityMismatches = (existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>, schemaForms: readonly unknown[]): readonly SchemaArityMismatch[] => {
  const existingArities = extractExistingRelationArities(existingRelations);
  const found = new Map<string, SchemaArityMismatch>();
  for (const form of schemaForms) {
    collectMismatchesRecursive(existingArities, form, found);
  }
  return (Array.from(found.values())).sort(((a, b) => a.name.localeCompare(b.name)));
};

/** Returns true iff node contains any non-quoted call [relName, ...args] whose predicate is persisted in existingArities with a different arity. */
export const hasIncompatibleRelationCall = (existingArities: ReadonlyMap<string, number>, node: unknown): boolean => {
  if (!(Array.isArray(node)) || (node.length === 0)) {
    return false;
  }
  const head = node[0];
  if (head === "quote") {
    return false;
  }
  if ((typeof head) === "string") {
    {
      const existingArity = existingArities.get(head);
      if ((existingArity !== undefined) && !(isCompatibleArity(existingArity, (node.length - 1)))) {
        return true;
      }
    }
  }
  for (let i = 0; i < node.length; i += 1) {
    {
      if ((i === 0) && ((typeof head) === "string")) {
        continue;
      }
      if (hasIncompatibleRelationCall(existingArities, node[i])) {
        return true;
      }
    }
  }
  return false;
};

const filterAtomsWithArities = (existingArities: ReadonlyMap<string, number>, atoms: readonly unknown[]): unknown[] => {
  const kept = [] as unknown[];
  for (const atom of atoms) {
    {
      if (Array.isArray(atom) && (atom.length >= 1) && ((typeof atom[0]) === "string")) {
        {
          const pred = atom[0] as string;
          const existingArity = existingArities.get(pred);
          if ((existingArity !== undefined) && !(shouldAcceptFactAtom(existingArity, (atom.length - 1)))) {
            continue;
          }
        }
      }
      kept.push(atom);
    }
  }
  return kept;
};

/** Filters candidate fact atoms so any atom whose predicate is already persisted in existingRelations with a different arity is skipped instead of crashing WAL commits with LogicError. */
export const filterCompatibleFactAtoms = (existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>, atoms: readonly unknown[]): unknown[] =>
  filterAtomsWithArities(extractExistingRelationArities(existingRelations), atoms);

const stripFormWithArities = (existingArities: ReadonlyMap<string, number>, form: unknown): unknown | undefined => {
  if (!(Array.isArray(form)) || (form.length === 0)) {
    return form;
  }
  const head = form[0];
  if ((head === "relation") && ((typeof form[1]) === "string") && existingArities.has((form[1] as string))) {
    return undefined;
  }
  if (head === "begin") {
    {
      const kept = [] as unknown[];
      for (const item of form.slice(1)) {
        {
          const sub = stripFormWithArities(existingArities, item);
          if (sub !== undefined) {
            kept.push(sub);
          }
        }
      }
      if (kept.length === 0) {
        return undefined;
      }
      return ["begin", ...(kept)];
    }
  }
  if (head === "fact") {
    {
      const keptAtoms = filterAtomsWithArities(existingArities, form.slice(1));
      if (keptAtoms.length === 0) {
        return undefined;
      }
      return ["fact", ...(keptAtoms)];
    }
  }
  const badCount = hasIncompatibleRelationCall(existingArities, form) ? 1 : 0;
  if (!(shouldAcceptSchemaForm(badCount))) {
    return undefined;
  }
  return form;
};

/** Recursively strips already-declared (relation ...) forms and any rule, invariant, or fact atom whose arity conflicts with existingRelations while preserving brand-new relations and compatible rules/facts. */
export const stripDeclaredAndIncompatibleForms = (existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>, form: unknown): unknown | undefined =>
  stripFormWithArities(extractExistingRelationArities(existingRelations), form);

const collectFileRelationDecls = (node: unknown, relPath: string, out: PolicyRelationArityEntry[]): void => {
  if (!(Array.isArray(node)) || (node.length === 0)) {
    return;
  }
  const head = node[0];
  if (head === "begin") {
    {
      for (let i = 1; i < node.length; i += 1) {
        collectFileRelationDecls(node[i], relPath, out);
      }
      return;
    }
  }
  if ((head === "relation") && ((typeof node[1]) === "string") && Array.isArray(node[2])) {
    out.push({ "arity": ((node[2] as readonly unknown[])).length, "file": relPath, "name": (node[1] as string) });
  }
};

const collectInternalArityIssues = (node: unknown, relPath: string, declaredArities: ReadonlyMap<string, number>, out: PolicyRelationArityIssue[]): void => {
  if (!(Array.isArray(node)) || (node.length === 0)) {
    return;
  }
  const head = node[0];
  if (head === "begin") {
    {
      for (let i = 1; i < node.length; i += 1) {
        collectInternalArityIssues(node[i], relPath, declaredArities, out);
      }
      return;
    }
  }
  if (head === "relation") {
    return;
  }
  if (head === "fact") {
    {
      for (let i = 1; i < node.length; i += 1) {
        {
          const atom = node[i];
          if (Array.isArray(atom) && (atom.length >= 1) && ((typeof atom[0]) === "string")) {
            {
              const pred = atom[0] as string;
              const expected = declaredArities.get(pred);
              const got = atom.length - 1;
              if ((expected !== undefined) && !(shouldAcceptFactAtom(expected, got))) {
                out.push({ "detail": `fact atom ${pred} has arity ${String(got)} but declared arity is ${String(expected)}`, "subject": relPath });
              }
            }
          }
        }
      }
      return;
    }
  }
  if (hasIncompatibleRelationCall(declaredArities, node)) {
    out.push({ "detail": `${String(head)} form calls a WAL relation with mismatched arity`, "subject": relPath });
  }
};

const evalStaticLionAst = (expr: Expression): { readonly ok: boolean; readonly value: unknown } => {
  const cur = unwrapExpr(expr);
  if (isStringLiteral(cur) || isNoSubstitutionTemplateLiteral(cur)) {
    return { "ok": true, "value": cur.text };
  }
  if (isNumericLiteral(cur)) {
    return { "ok": true, "value": Number(cur.text) };
  }
  if (isPrefixUnaryExpression(cur) && (cur.operator === SyntaxKind.MinusToken) && isNumericLiteral(cur.operand)) {
    return { "ok": true, "value": (0 - Number(cur.operand.text)) };
  }
  if (cur.kind === SyntaxKind.TrueKeyword) {
    return { "ok": true, "value": true };
  }
  if (cur.kind === SyntaxKind.FalseKeyword) {
    return { "ok": true, "value": false };
  }
  if (cur.kind === SyntaxKind.NullKeyword) {
    return { "ok": true, "value": null };
  }
  if (isArrayLiteralExpression(cur)) {
    {
      const items = [] as unknown[];
      for (const el of cur.elements) {
        {
          const sub = evalStaticLionAst(el);
          if (!(sub.ok)) {
            return { "ok": false, "value": undefined };
          }
          items.push(sub.value);
        }
      }
      return { "ok": true, "value": items };
    }
  }
  if (isObjectLiteralExpression(cur)) {
    {
      const pairs = [] as [string, unknown][];
      for (const prop of cur.properties) {
        {
          if (!(isPropertyAssignment(prop))) {
            return { "ok": false, "value": undefined };
          }
          const key = isNumericLiteral(prop.name) ? prop.name.text : propNameText(prop.name);
          if (key === undefined) {
            return { "ok": false, "value": undefined };
          }
          const sub = evalStaticLionAst(prop.initializer);
          if (!(sub.ok)) {
            return { "ok": false, "value": undefined };
          }
          pairs.push([key, sub.value]);
        }
      }
      return { "ok": true, "value": Object.fromEntries(pairs) };
    }
  }
  return { "ok": false, "value": undefined };
};

const collectInlineMcpRepoSchemas = (repoRoot: string, parsedFiles: { readonly parsed: unknown; readonly relPath: string }[], entries: PolicyRelationArityEntry[], internalIssues: PolicyRelationArityIssue[]): void => {
  const fullPath = join(repoRoot, WAL_INLINE_MCP_REPO_FILE);
  if (!(existsSync(fullPath))) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  const sf = createSourceFile(WAL_INLINE_MCP_REPO_FILE, text, ScriptTarget.Latest, true, ScriptKind.TS);
  for (const stmt of sf.statements) {
    {
      if (!(isVariableStatement(stmt))) {
        continue;
      }
      for (const decl of stmt.declarationList.declarations) {
        {
          if (!(isIdentifier(decl.name))) {
            continue;
          }
          const varName = decl.name.text;
          if (!(WAL_INLINE_MCP_REPO_SCHEMAS.includes(varName))) {
            continue;
          }
          if (decl.initializer === undefined) {
            {
              internalIssues.push({ "detail": `inline WAL schema ${varName} is missing a static initializer`, "subject": WAL_INLINE_MCP_REPO_FILE });
              continue;
            }
          }
          const parsed = evalStaticLionAst(decl.initializer);
          if (!(parsed.ok) || !(Array.isArray(parsed.value))) {
            {
              internalIssues.push({ "detail": `inline WAL schema ${varName} must be a static Lion array literal`, "subject": WAL_INLINE_MCP_REPO_FILE });
              continue;
            }
          }
          const arr = parsed.value as readonly unknown[];
          const normalized = (arr.length > 0) && Array.isArray(arr[0]) ? ["begin", ...(arr)] : arr;
          parsedFiles.push({ "parsed": normalized, "relPath": WAL_INLINE_MCP_REPO_FILE });
          collectFileRelationDecls(normalized, WAL_INLINE_MCP_REPO_FILE, entries);
        }
      }
    }
  }
};

/** Scans policy/repo-invariants.json, policy/invariants/*.json, policy/work-queue.json, policy/project-db.json, packages/agent/src/board-ontology.json, packages/metrics/src/message-rules.json, and inline SESSION_MEMORY_PROGRAM / LEGACY_SUMMARY_SCHEMA in packages/metrics/src/mcp-repo.ts, returning every declared relation arity plus any internal rule/fact/invariant arity mismatches. */
export const scanPolicyInvariantRelationArities = (repoRoot: string): { readonly entries: readonly PolicyRelationArityEntry[]; readonly internalIssues: readonly PolicyRelationArityIssue[] } => {
  const relFiles = [] as string[];
  if (existsSync(join(repoRoot, "policy/repo-invariants.json"))) {
    relFiles.push("policy/repo-invariants.json");
  }
  const invDir = join(repoRoot, "policy/invariants");
  if (existsSync(invDir)) {
    {
      const names = ((readdirSync(invDir)).filter(((f) => f.endsWith(".json")))).sort();
      for (const name of names) {
        relFiles.push(`policy/invariants/${name}`);
      }
    }
  }
  for (const extraRel of WAL_LOCKED_ONTOLOGY_FILES) {
    if (existsSync(join(repoRoot, extraRel))) {
      relFiles.push(extraRel);
    }
  }
  const parsedFiles = [] as { readonly parsed: unknown; readonly relPath: string }[];
  const entries = [] as PolicyRelationArityEntry[];
  const internalIssues = [] as PolicyRelationArityIssue[];
  for (const relPath of relFiles) {
    try {
      {
        const parsed = JSON.parse(readFileSync(join(repoRoot, relPath), "utf8"));
        parsedFiles.push({ parsed, relPath });
        collectFileRelationDecls(parsed, relPath, entries);
      }
    } catch (_err) {
      undefined;
    }
  }
  collectInlineMcpRepoSchemas(repoRoot, parsedFiles, entries, internalIssues);
  const aritiesByName = new Map<string, number>();
  const conflictingNames = new Set<string>();
  for (const entry of entries) {
    {
      const prev = aritiesByName.get(entry.name);
      if (prev === undefined) {
        aritiesByName.set(entry.name, entry.arity);
      } else if (prev !== entry.arity) {
        conflictingNames.add(entry.name);
      }
    }
  }
  for (const conflictName of conflictingNames) {
    aritiesByName.delete(conflictName);
  }
  for (const item of parsedFiles) {
    collectInternalArityIssues(item.parsed, item.relPath, aritiesByName, internalIssues);
  }
  return { entries, internalIssues };
};
