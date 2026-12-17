/**
 * SSRF-safe, symlink-contained local `$ref` resolution, JSON Pointer
 * navigation, and contract diagnostic finding collection (`$ref` + `x-*`).
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isPlainObject } from "@lionlang/core";
import {
  classifyRefDiagnostic,
  isPathContainedInRoot,
  shouldEmitRefFinding,
} from "./contract-ingest-kernel.ts";
import { parseContractSourceText } from "./yaml-parser.ts";

export interface ContractIngestFinding {
  readonly detail: string;
  readonly kind:
    | "external_ref_blocked"
    | "unresolved_local_ref"
    | "vendor_extension_preserved"
    | "unsupported_spec";
  readonly path: string;
  readonly sourceUri: string;
}

/** Navigates a JSON Pointer fragment (`#/a/b`) inside a parsed contract document. */
const resolveJsonPointerSegment = (doc: unknown, pointer: string): unknown => {
  if (pointer === "") {
    return doc;
  }
  const clean = pointer.startsWith("/") ? pointer.slice(1) : pointer;
  let cur: unknown = doc;
  for (const seg of clean.split("/")) {
    const unesc = seg.replaceAll("~1", "/").replaceAll("~0", "~");
    if (
      !((Array.isArray(cur) || isPlainObject(cur)) && Object.hasOwn(cur, unesc))
    ) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[unesc];
  }
  return cur;
};

/** Scans a contract specification for `$ref` paths (enforcing SSRF-safe local path guards) and vendor `x-*` extensions, recording queryable `ingest_finding` rows without aborting. */
export const collectContractFindings = (
  doc: unknown,
  sourceUri: string
): readonly ContractIngestFinding[] => {
  const findings: ContractIngestFinding[] = [];
  const stack: { readonly node: unknown; readonly path: string }[] = [
    { node: doc, path: "$" },
  ];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) {
      continue;
    }
    const { node, path: p } = cur;
    if (Array.isArray(node)) {
      let idx = 0;
      for (const item of node) {
        stack.push({ node: item, path: `${p}[${idx}]` });
        idx += 1;
      }
    } else if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        const childPath = `${p}.${k}`;
        if (k === "$ref" && typeof v === "string") {
          const diag = classifyRefDiagnostic(v);
          const missing =
            v.startsWith("#/") &&
            resolveJsonPointerSegment(doc, v.slice(1)) === undefined;
          if (missing || shouldEmitRefFinding(diag)) {
            findings.push({
              detail: `Unresolved $ref (${diag}): ${v}`,
              kind:
                missing || diag === "local_file"
                  ? "unresolved_local_ref"
                  : "external_ref_blocked",
              path: childPath,
              sourceUri,
            });
          }
        }
        if (k.startsWith("x-")) {
          findings.push({
            detail: `Preserved vendor extension ${k}`,
            kind: "vendor_extension_preserved",
            path: childPath,
            sourceUri,
          });
        }
        stack.push({ node: v, path: childPath });
      }
    }
  }
  return findings;
};

/** Resolves relative local-file `$ref` pointers strictly within `rootDir` using symlink-safe `realpathSync` containment and cycle/depth guards, leaving remote URLs blocked and emitting queryable findings. */
export const resolveLocalRefsWithinRoot = (
  node: unknown,
  currentFile: string,
  rootDir: string,
  findings: ContractIngestFinding[],
  visited: ReadonlySet<string> = new Set(),
  depth = 0
): unknown => {
  if (depth > 16) {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) =>
      resolveLocalRefsWithinRoot(
        item,
        currentFile,
        rootDir,
        findings,
        visited,
        depth + 1
      )
    );
  }
  if (!isPlainObject(node)) {
    return node;
  }
  const rawRef = node.$ref;
  if (typeof rawRef === "string") {
    const diag = classifyRefDiagnostic(rawRef);
    if (diag === "local_file") {
      const hashIdx = rawRef.indexOf("#");
      const filePart = hashIdx >= 0 ? rawRef.slice(0, hashIdx) : rawRef;
      const ptrPart = hashIdx >= 0 ? rawRef.slice(hashIdx + 1) : "";
      const candPath = resolve(dirname(currentFile), filePart);
      if (!existsSync(candPath)) {
        findings.push({
          detail: `Missing local $ref target: ${rawRef}`,
          kind: "unresolved_local_ref",
          path: "$ref",
          sourceUri: currentFile,
        });
        return node;
      }
      const realRoot = realpathSync(resolve(rootDir)).replaceAll("\\", "/");
      const realCand = realpathSync(candPath).replaceAll("\\", "/");
      if (!isPathContainedInRoot(realRoot, realCand)) {
        findings.push({
          detail: `Blocked symlink/root-escape local $ref: ${rawRef}`,
          kind: "external_ref_blocked",
          path: "$ref",
          sourceUri: currentFile,
        });
        return node;
      }
      const visitKey = `${realCand}#${ptrPart}`;
      if (visited.has(visitKey)) {
        findings.push({
          detail: `Cyclic local $ref stopped: ${rawRef}`,
          kind: "unresolved_local_ref",
          path: "$ref",
          sourceUri: currentFile,
        });
        return node;
      }
      const nextVisited = new Set<string>(visited);
      nextVisited.add(visitKey);
      const targetText = readFileSync(realCand, "utf8");
      const targetDoc = parseContractSourceText(targetText);
      const resolvedSub = resolveJsonPointerSegment(targetDoc, ptrPart);
      if (resolvedSub === undefined) {
        findings.push({
          detail: `Unresolved JSON pointer in local $ref: ${rawRef}`,
          kind: "unresolved_local_ref",
          path: "$ref",
          sourceUri: currentFile,
        });
        return node;
      }
      return resolveLocalRefsWithinRoot(
        resolvedSub,
        realCand,
        rootDir,
        findings,
        nextVisited,
        depth + 1
      );
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = resolveLocalRefsWithinRoot(
      v,
      currentFile,
      rootDir,
      findings,
      visited,
      depth + 1
    );
  }
  return out;
};
