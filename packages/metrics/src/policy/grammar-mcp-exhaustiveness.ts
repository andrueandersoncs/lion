/**
 * Modular policy extension enforcing single-source core JSON Schema grammar exhaustiveness (zero dangling $defs refs, full SPECIAL_FORM_NAMES and FORM_OPTIONS coverage, calm-kernel lint purity derivation) and MCP tool/handler argument exhaustiveness across packages/cli and packages/server.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FORM_OPTIONS,
  type JsonSchema,
  lionProgramJsonSchema,
} from "@lionlang/core/logic";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isCaseClause,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralExpression,
  ScriptKind,
  ScriptTarget,
} from "typescript";
import {
  isDanglingDefsRef,
  isSchemaSurfaceMissing,
  isUndeclaredHandlerArg,
} from "../grammar-mcp-exhaustiveness-kernel.ts";
import { propNameText } from "../policy-ast-helpers.ts";
import type { PolicyExtensionSpec } from "./types.ts";

const PROGRAM_MODES: readonly ("full" | "mutation" | "query")[] = [
  "full",
  "query",
  "mutation",
];

/** Collects every $ref string appearing anywhere inside a JSON Schema tree. */
export const collectSchemaRefs = (schema: unknown): ReadonlySet<string> => {
  const refs = new Set<string>();
  const stack = [schema] as unknown[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== "object") {
      continue;
    }
    if (Array.isArray(cur)) {
      for (const item of cur) {
        stack.push(item);
      }
      continue;
    }
    const rec = cur as Record<string, unknown>;
    if (typeof rec.$ref === "string") {
      refs.add(rec.$ref as string);
    }
    for (const val of Object.values(rec)) {
      stack.push(val);
    }
  }
  return refs;
};

/** Returns sorted unresolved #/$defs/ references in a compiled JSON Schema using isDanglingDefsRef. */
export const findDanglingSchemaRefs = (
  schema: JsonSchema
): readonly string[] => {
  const rawDefs = schema.$defs;
  const defKeys = new Set<string>(
    rawDefs !== null && typeof rawDefs === "object"
      ? Object.keys(rawDefs as Record<string, unknown>)
      : []
  );
  const dangling = [] as string[];
  for (const ref of collectSchemaRefs(schema)) {
    const defName = ref.slice(8);
    if (isDanglingDefsRef(ref, defKeys.has(defName))) {
      dangling.push(ref);
    }
  }
  return dangling.sort();
};

const extractConstStrings = (node: unknown): Set<string> => {
  const out = new Set<string>();
  const stack = [node] as unknown[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== "object") {
      continue;
    }
    if (Array.isArray(cur)) {
      for (const item of cur) {
        stack.push(item);
      }
      continue;
    }
    const rec = cur as Record<string, unknown>;
    if (typeof rec.const === "string") {
      out.add(rec.const as string);
    }
    for (const val of Object.values(rec)) {
      stack.push(val);
    }
  }
  return out;
};

const extractObjectPropertyNames = (defNode: unknown): ReadonlySet<string> => {
  const names = new Set<string>();
  const stack = [defNode] as unknown[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== "object") {
      continue;
    }
    if (Array.isArray(cur)) {
      for (const item of cur) {
        stack.push(item);
      }
      continue;
    }
    const rec = cur as Record<string, unknown>;
    const props = rec.properties;
    if (props !== null && typeof props === "object") {
      for (const key of Object.keys(props as Record<string, unknown>)) {
        names.add(key);
      }
    }
    for (const val of Object.values(rec)) {
      stack.push(val);
    }
  }
  return names;
};

const auditFormOptionsCoverage = (
  defs: Record<string, unknown>,
  atoms: unknown[]
): void => {
  const pairs = [
    ["query", "QueryOptions", FORM_OPTIONS.query.names],
    ["relation", "RelationOptions", FORM_OPTIONS.relation.names],
    ["define", "FormDefine", FORM_OPTIONS.define.names],
    ["invariant", "FormInvariant", FORM_OPTIONS.invariant.names],
  ] as readonly (readonly [string, string, readonly string[]])[];
  for (const pair of pairs) {
    const formName = pair[0];
    const defName = pair[1];
    const expectedOpts = pair[2];
    const presentProps = extractObjectPropertyNames(defs[defName]);
    for (const opt of expectedOpts) {
      if (isSchemaSurfaceMissing(true, presentProps.has(opt))) {
        atoms.push([
          "grammar_missing_form_option",
          ["quote", formName],
          ["quote", opt],
        ]);
      }
    }
  }
};

/** Audits compiled core JSON Schemas across all modes for dangling $defs refs, special-form exhaustiveness, form-option exhaustiveness, and calm-kernel lint derivation. */
export const auditCoreGrammarAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const mode of PROGRAM_MODES) {
    const schema = lionProgramJsonSchema({ mode });
    for (const ref of findDanglingSchemaRefs(schema)) {
      atoms.push(["grammar_dangling_ref", ["quote", mode], ["quote", ref]]);
    }
    if (mode === "full") {
      const defs = (schema.$defs ?? {}) as Record<string, unknown>;
      const coveredHeads = extractConstStrings(defs);
      for (const form of SPECIAL_FORM_NAMES) {
        if (isSchemaSurfaceMissing(true, coveredHeads.has(form))) {
          atoms.push(["grammar_missing_special_form", ["quote", form]]);
        }
      }
      auditFormOptionsCoverage(defs, atoms);
    }
  }
  const lintPath = join(repoRoot, "packages/core/src/analysis/lint.ts");
  if (existsSync(lintPath)) {
    const lintSrc = readFileSync(lintPath, "utf8");
    const usesCalm = lintSrc.includes("calm-kernel");
    atoms.push([
      "grammar_purity_table_single_source",
      ["quote", "packages/core/src/analysis/lint.ts"],
      usesCalm,
    ]);
  }
  return atoms;
};

const extractObjectLiteralProperty = (
  obj: ObjectLiteralExpression,
  key: string
): Node | undefined => {
  for (const prop of obj.properties) {
    if (isPropertyAssignment(prop) && propNameText(prop.name) === key) {
      return prop.initializer;
    }
  }
  return undefined;
};

/** Extracts MCP tool names and inputSchema.properties keys from inline TypeScript object literals (e.g. mcp-protocol.ts or citation-ingest.ts). */
export const extractInlineMcpToolSchemas = (
  fileName: string,
  sourceText: string
): ReadonlyMap<string, ReadonlySet<string>> => {
  const sf = createSourceFile(
    fileName,
    sourceText,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const schemas = new Map<string, ReadonlySet<string>>();
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    if (isObjectLiteralExpression(node)) {
      const nameInit = extractObjectLiteralProperty(node, "name");
      const inputInit = extractObjectLiteralProperty(node, "inputSchema");
      if (
        nameInit !== undefined &&
        isStringLiteral(nameInit) &&
        nameInit.text.startsWith("lion_") &&
        inputInit !== undefined &&
        isObjectLiteralExpression(inputInit)
      ) {
        const propsInit = extractObjectLiteralProperty(inputInit, "properties");
        const propSet = new Set<string>();
        if (propsInit !== undefined && isObjectLiteralExpression(propsInit)) {
          for (const prop of propsInit.properties) {
            if (!isPropertyAssignment(prop)) {
              continue;
            }
            const pName = propNameText(prop.name);
            if (pName !== undefined) {
              propSet.add(pName);
            }
          }
        }
        schemas.set(nameInit.text, propSet);
      }
    }
    forEachChild(node, (child: Node) => {
      stack.push(child);
    });
  }
  return schemas;
};

/** Parses packages/cli/src/mcp-tools.json into a map of tool name to declared inputSchema.properties keys. */
export const parseMcpToolsJsonSchemas = (
  jsonText: string
): ReadonlyMap<string, ReadonlySet<string>> => {
  const schemas = new Map<string, ReadonlySet<string>>();
  const parsed = JSON.parse(jsonText) as readonly {
    readonly name?: string;
    readonly inputSchema?: { readonly properties?: Record<string, unknown> };
  }[];
  for (const tool of parsed) {
    if (typeof tool.name === "string") {
      const inputSchema = tool.inputSchema;
      const props =
        inputSchema === undefined ? {} : (inputSchema.properties ?? {});
      schemas.set(tool.name, new Set<string>(Object.keys(props)));
    }
  }
  return schemas;
};

const collectArgsReadsInNode = (
  root: Node
): { readonly args: Set<string>; readonly callees: Set<string> } => {
  const args = new Set<string>();
  const callees = new Set<string>();
  const stack = [root] as Node[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) {
      continue;
    }
    if (
      isPropertyAccessExpression(cur) &&
      isIdentifier(cur.expression) &&
      cur.expression.text === "args"
    ) {
      args.add(cur.name.text);
    }
    if (isCallExpression(cur) && isIdentifier(cur.expression)) {
      callees.add(cur.expression.text);
    }
    forEachChild(cur, (child: Node) => {
      stack.push(child);
    });
  }
  return { args, callees };
};

/** Parses packages/cli/src/mcp.ts AST to map every dispatched case "lion_..." tool name to all args.<prop> fields read directly or via dispatch*Tool helpers. */
export const extractMcpHandlerArgRequirements = (
  fileName: string,
  sourceText: string
): ReadonlyMap<string, ReadonlySet<string>> => {
  const sf = createSourceFile(
    fileName,
    sourceText,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const helpers = new Map<string, ReadonlySet<string>>();
  const cases = new Map<
    string,
    { readonly args: Set<string>; readonly callees: Set<string> }
  >();
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    if (
      isVariableDeclaration(node) &&
      isIdentifier(node.name) &&
      node.name.text.startsWith("dispatch") &&
      node.initializer !== undefined
    ) {
      helpers.set(
        node.name.text,
        collectArgsReadsInNode(node.initializer).args
      );
    }
    if (
      isCaseClause(node) &&
      isStringLiteral(node.expression) &&
      node.expression.text.startsWith("lion_")
    ) {
      cases.set(node.expression.text, collectArgsReadsInNode(node));
    }
    forEachChild(node, (child: Node) => {
      stack.push(child);
    });
  }
  const result = new Map<string, ReadonlySet<string>>();
  for (const entry of cases.entries()) {
    const toolName = entry[0];
    const info = entry[1];
    const merged = new Set<string>(info.args);
    for (const callee of info.callees) {
      const helperArgs = helpers.get(callee);
      if (helperArgs !== undefined) {
        for (const prop of helperArgs) {
          merged.add(prop);
        }
      }
    }
    result.set(toolName, merged);
  }
  return result;
};

const auditDualRegistryParity = (
  jsonSchemas: ReadonlyMap<string, ReadonlySet<string>>,
  protoSchemas: ReadonlyMap<string, ReadonlySet<string>>,
  atoms: unknown[]
): void => {
  for (const entry of protoSchemas.entries()) {
    const toolName = entry[0];
    const protoProps = entry[1];
    const jsonProps = jsonSchemas.get(toolName);
    if (jsonProps === undefined) {
      continue;
    }
    for (const prop of protoProps) {
      if (!jsonProps.has(prop)) {
        atoms.push([
          "mcp_dual_registry_drift",
          ["quote", toolName],
          ["quote", prop],
        ]);
      }
    }
    for (const prop of jsonProps) {
      if (!protoProps.has(prop)) {
        atoms.push([
          "mcp_dual_registry_drift",
          ["quote", toolName],
          ["quote", prop],
        ]);
      }
    }
  }
};

const auditHandlerArgsAgainstSchemas = (
  surface: "cli" | "server",
  handlerRelPath: string,
  handlerAbsPath: string,
  activeSchemas: ReadonlyMap<string, ReadonlySet<string>>,
  atoms: unknown[]
): void => {
  const handlerReqs = extractMcpHandlerArgRequirements(
    handlerRelPath,
    readFileSync(handlerAbsPath, "utf8")
  );
  for (const entry of handlerReqs.entries()) {
    const toolName = entry[0];
    const qualifiedTool = `${surface}:${toolName}`;
    const readArgs = entry[1];
    const declaredProps = activeSchemas.get(toolName);
    atoms.push([
      "mcp_handler_tool_declared",
      ["quote", qualifiedTool],
      declaredProps !== undefined,
    ]);
    if (declaredProps === undefined) {
      continue;
    }
    for (const arg of readArgs) {
      if (isUndeclaredHandlerArg(true, declaredProps.has(arg))) {
        atoms.push([
          "mcp_handler_undeclared_arg",
          ["quote", qualifiedTool],
          ["quote", arg],
        ]);
      }
    }
  }
};

/** Audits MCP tool definitions against packages/cli/src/mcp.ts and packages/server/src/session.ts dispatch cases and handler arg accesses, plus dual-registry parity while mcp-tools.json exists. */
export const auditMcpExhaustivenessAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms = [] as unknown[];
  const mcpPath = join(repoRoot, "packages/cli/src/mcp.ts");
  if (existsSync(mcpPath)) {
    const jsonPath = join(repoRoot, "packages/cli/src/mcp-tools.json");
    const protoPath = join(repoRoot, "packages/cli/src/mcp-protocol.ts");
    const citationPath = join(repoRoot, "packages/cli/src/citation-ingest.ts");
    const hasJson = existsSync(jsonPath);
    const hasProto = existsSync(protoPath);
    const jsonSchemas = hasJson
      ? parseMcpToolsJsonSchemas(readFileSync(jsonPath, "utf8"))
      : new Map<string, ReadonlySet<string>>();
    const protoSchemas = hasProto
      ? extractInlineMcpToolSchemas(
          "packages/cli/src/mcp-protocol.ts",
          readFileSync(protoPath, "utf8")
        )
      : new Map<string, ReadonlySet<string>>();
    const activeSchemas = new Map<string, ReadonlySet<string>>();
    for (const entry of (hasJson ? jsonSchemas : protoSchemas).entries()) {
      activeSchemas.set(entry[0], entry[1]);
    }
    if (existsSync(citationPath)) {
      for (const entry of extractInlineMcpToolSchemas(
        "packages/cli/src/citation-ingest.ts",
        readFileSync(citationPath, "utf8")
      ).entries()) {
        activeSchemas.set(entry[0], entry[1]);
      }
    }
    auditHandlerArgsAgainstSchemas(
      "cli",
      "packages/cli/src/mcp.ts",
      mcpPath,
      activeSchemas,
      atoms
    );
    auditDualRegistryParity(jsonSchemas, protoSchemas, atoms);
  }
  const serverSessionPath = join(repoRoot, "packages/server/src/session.ts");
  const serverProtoPath = join(repoRoot, "packages/server/src/mcp-protocol.ts");
  if (existsSync(serverSessionPath) && existsSync(serverProtoPath)) {
    const serverSchemas = extractInlineMcpToolSchemas(
      "packages/server/src/mcp-protocol.ts",
      readFileSync(serverProtoPath, "utf8")
    );
    auditHandlerArgsAgainstSchemas(
      "server",
      "packages/server/src/session.ts",
      serverSessionPath,
      serverSchemas,
      atoms
    );
  }
  return atoms;
};

/** Collects all core grammar JSON Schema and MCP tool/handler exhaustiveness Datalog atoms. */
export const collectGrammarMcpExhaustivenessAtoms = (
  repoRoot: string
): readonly unknown[] => [
  ...auditCoreGrammarAtoms(repoRoot),
  ...auditMcpExhaustivenessAtoms(repoRoot),
];

export const grammarMcpExhaustivenessExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string) =>
    collectGrammarMcpExhaustivenessAtoms(repoRoot),
  name: "grammar-mcp-exhaustiveness",
};
