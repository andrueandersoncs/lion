/**
 * Source-to-semantic-graph projection and BM25+fuzzy search for @lionlang/repl,
 * built directly on @lionlang/core's analyze, flattenAnalysis, and pathToPointer.
 */

import {
  analyze,
  type Diagnostic,
  flattenAnalysis,
  type JsonExpr,
} from "@lionlang/core";
import { LexicalIndex } from "@lionlang/ui/search";
import {
  getNodeValue,
  type ParseError,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
import { analysisGlobalNames } from "./environment";
import { diagnosticRangeEnd } from "./parse-kernel";
import {
  isPlainObj,
  nodeId,
  rangeForPath,
  type WalkState,
  walkNode,
} from "./parse-walk";
import type {
  DocumentProjection,
  EditorBinding,
  EditorDiagnostic,
  IndexedSemanticNode,
  SearchMatch,
} from "./types";

export { rangeForPath } from "./parse-walk";

const hasForbiddenKey = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(hasForbiddenKey);
  }
  if (isPlainObj(value)) {
    for (const k of Object.keys(value)) {
      if (k === "" || k === "__proto__" || hasForbiddenKey(value[k])) {
        return true;
      }
    }
  }
  return false;
};

const makeGlobalScope = (
  globals: readonly string[],
  extraBindings: readonly string[]
): Map<string, EditorBinding> => {
  const scope = new Map<string, EditorBinding>();
  for (const name of globals) {
    scope.set(name, { id: `global:${name}`, kind: "global", name });
  }
  for (const name of extraBindings) {
    if (!scope.has(name)) {
      scope.set(name, { id: `rel-ext:${name}`, kind: "relation", name });
    }
  }
  return scope;
};

const jsonDiagnostics = (errors: readonly ParseError[]): EditorDiagnostic[] =>
  errors.map((error) => ({
    category: "json-syntax",
    message: printParseErrorCode(error.error),
    from: error.offset,
    to: diagnosticRangeEnd(error.offset, error.length),
  }));

export const analyzeSource = (
  sourceText: string,
  revision: number,
  extraBindings: readonly string[] = []
): DocumentProjection => {
  const errors: ParseError[] = [];
  const tree = parseTree(sourceText, errors, {
    allowEmptyContent: false,
    allowTrailingComma: false,
    disallowComments: true,
  });
  if (!tree || errors.length > 0) {
    return {
      revision,
      status: "invalid-json",
      rootId: null,
      nodes: [],
      diagnostics: jsonDiagnostics(errors),
      analyzedAt: performance.now(),
    };
  }
  const value = getNodeValue(tree);
  if (hasForbiddenKey(value)) {
    return {
      revision,
      status: "invalid-lion",
      rootId: null,
      nodes: [],
      diagnostics: [
        {
          category: "lion-schema",
          message:
            "JSON is valid, but it contains an empty or forbidden object key.",
          from: tree.offset,
          to: tree.offset + tree.length,
        },
      ],
      analyzedAt: performance.now(),
    };
  }
  const globals = analysisGlobalNames(value);
  const report = analyze(value as JsonExpr, {
    extraGlobals: [...globals, ...extraBindings],
  });
  // Ensure core semantic tree flattens cleanly alongside full structural projection.
  flattenAnalysis(report.root);

  const diagByPointer = new Map<string, Diagnostic>();
  for (const d of report.diagnostics) {
    if (!diagByPointer.has(d.pointer)) {
      diagByPointer.set(d.pointer, d);
    }
  }
  const state: WalkState = {
    diagByPointer,
    extraSet: new Set(extraBindings),
    nodes: [],
    tree,
  };
  const scope = makeGlobalScope(globals, extraBindings);
  walkNode(value, [], null, "root", 0, scope, state);

  const structuralDiags = report.diagnostics.filter(
    (d) => d.code !== "unbound-symbol"
  );
  if (structuralDiags.length > 0) {
    return {
      revision,
      status: "invalid-lion",
      rootId: nodeId([]),
      nodes: state.nodes,
      diagnostics: structuralDiags.map((d) => ({
        category: "lion-structure",
        message: d.message,
        ...(rangeForPath(tree, d.path) ?? {
          from: tree.offset,
          to: tree.offset + tree.length,
        }),
      })),
      analyzedAt: performance.now(),
    };
  }
  return {
    revision,
    status: "valid",
    rootId: nodeId([]),
    nodes: state.nodes,
    diagnostics: [],
    analyzedAt: performance.now(),
  };
};

export const searchProjection = (
  projection: DocumentProjection,
  query: string
): readonly SearchMatch[] => {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) {
    return [];
  }
  const { nodes } = projection;
  if (nodes.length === 0) {
    return [];
  }
  const index = new LexicalIndex({ kind: "identifier", version: 1 });
  const byId = new Map<string, IndexedSemanticNode>();
  for (const node of nodes) {
    byId.set(node.id, node);
    index.addDocument(node.id, node.searchText);
  }
  const bm25Hits = index.searchBm25(normalized, { limit: nodes.length });
  const rankedHits =
    bm25Hits.length > 0
      ? bm25Hits
      : index.searchFuzzy(normalized, { fuzziness: 1, limit: nodes.length });
  const seen = new Set<string>();
  const out: SearchMatch[] = [];
  for (const hit of rankedHits) {
    const hid = String(hit.id);
    const node = byId.get(hid);
    if (node !== undefined && !seen.has(hid)) {
      seen.add(hid);
      out.push({
        id: node.id,
        label: node.label,
        pointer: node.pointer,
        range: node.range,
      });
    }
  }
  for (const node of nodes) {
    if (!seen.has(node.id) && node.searchText.includes(normalized)) {
      seen.add(node.id);
      out.push({
        id: node.id,
        label: node.label,
        pointer: node.pointer,
        range: node.range,
      });
    }
  }
  return out;
};
