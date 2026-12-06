// Generated from specs/metrics/policy-spec-unused-private-types.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unused `private:` type aliases and `private:` interfaces across all `specs/**\/*.lion.json` files using the formally verified `spec-unused-private-types-kernel`, strict type-position scanning, and a joint value/type private liveness fixpoint.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { collectSpecExprRefs, collectSpecParamListRefs, collectTypeStringIdents } from "../spec-expr-refs.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { extractExportNameLocalBinding, extractPrivateDeclHeaderSuffix, extractPrivateDeclName, isPrivateTypeDeclKey, shouldFlagUnusedPrivateTypeDecl } from "../spec-unused-private-types-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecUnusedPrivateTypeFinding {
  readonly detail: string;
  readonly key: string;
  readonly kind: "private-interface" | "private-type";
  readonly name: string;
}

export interface SpecUnusedPrivateTypeRecord {
  readonly detail: string;
  readonly kind: "private-interface" | "private-type";
  readonly specRef: string;
}

interface PrivateTypeEntry {
  readonly key: string;
  readonly kind: "private-interface" | "private-type";
  readonly name: string;
  readonly typeDeps: Set<string>;
}

interface PrivateValueDeps {
  readonly typeDeps: Set<string>;
  readonly valDeps: Set<string>;
}

const collectFunctionRefs = (fnRec: Record<string, unknown>, valOut: Set<string>, typeOut: Set<string>): void => {
  collectTypeStringIdents(fnRec.typeParams, typeOut);
  collectTypeStringIdents(fnRec.returns, typeOut);
  collectSpecParamListRefs(fnRec.params, valOut, typeOut);
  collectSpecExprRefs(fnRec.body, valOut, typeOut);
};

const collectClassRefs = (clsRec: Record<string, unknown>, valOut: Set<string>, typeOut: Set<string>): void => {
  collectTypeStringIdents(clsRec.typeParams, typeOut);
  collectTypeStringIdents(clsRec.extends, typeOut);
  collectTypeStringIdents(clsRec.extends, valOut);
  collectTypeStringIdents(clsRec.implements, typeOut);
  const fields = clsRec.fields;
  if (Array.isArray(fields)) {
    for (const fld of fields) {
      if (typeof (fld) === "object" && (fld) !== null && !Array.isArray(fld)) {
        {
          const fldRec = fld as Record<string, unknown>;
          collectTypeStringIdents(fldRec.type, typeOut);
          if (Object.hasOwn(fldRec, "init")) {
            collectSpecExprRefs(fldRec.init, valOut, typeOut);
          }
        }
      }
    }
  }
  const methods = clsRec.methods;
  if (Array.isArray(methods)) {
    for (const m of methods) {
      if (typeof (m) === "object" && (m) !== null && !Array.isArray(m)) {
        collectFunctionRefs((m as Record<string, unknown>), valOut, typeOut);
      }
    }
  }
};

const mergePrivateValueDeps = (privValues: Map<string, PrivateValueDeps>, name: string, valDeps: Set<string>, typeDeps: Set<string>): void => {
  if (name === "") {
    return;
  }
  const existing = privValues.get(name);
  if (existing === undefined) {
    {
      privValues.set(name, { typeDeps, valDeps });
      return;
    }
  }
  for (const d of valDeps) {
    existing.valDeps.add(d);
  }
  for (const d of typeDeps) {
    existing.typeDeps.add(d);
  }
};

const registerTypeMapSection = (raw: unknown, kind: "private-interface" | "private-type", privTypes: PrivateTypeEntry[], liveTypes: Set<string>): void => {
  if (!((typeof (raw) === "object" && (raw) !== null && !Array.isArray(raw)))) {
    return;
  }
  for (const entry of Object.entries((raw as Record<string, unknown>))) {
    {
      const rawKey = entry[0];
      const rawBody = entry[1];
      if (isPrivateTypeDeclKey(rawKey)) {
        {
          const declName = extractPrivateDeclName(rawKey);
          const headerSuffix = extractPrivateDeclHeaderSuffix(rawKey);
          const typeDeps = new Set<string>();
          collectTypeStringIdents(headerSuffix, typeDeps);
          collectTypeStringIdents(rawBody, typeDeps);
          typeDeps.delete(declName);
          (privTypes).push({ "key": rawKey, kind, "name": declName, typeDeps });
        }
      } else {
        {
          collectTypeStringIdents(rawKey, liveTypes);
          collectTypeStringIdents(rawBody, liveTypes);
        }
      }
    }
  }
};

const compareFindings = (a: SpecUnusedPrivateTypeFinding, b: SpecUnusedPrivateTypeFinding): number => {
  const kindCmp = a.kind.localeCompare(b.kind);
  if (kindCmp !== 0) {
    return kindCmp;
  }
  return a.name.localeCompare(b.name);
};

/** Formats a single unused `private:` type alias or interface finding into an actionable diagnostic message. */
export const formatUnusedPrivateTypeDiagnostic = (finding: SpecUnusedPrivateTypeFinding): string =>
  finding.kind === "private-interface" ? `unused private interface "${finding.key}" (remove it from interfaces or promote to an exported interface)` : `unused private type alias "${finding.key}" (remove it from types or promote to an exported type)`;

/** Scans a parsed LionModuleSpec JSON object for unused `private:` type aliases and `private:` interfaces using strict type-position reference scanning and a joint value/type private liveness fixpoint. */
export const findUnusedPrivateSpecTypes = (spec: unknown): readonly SpecUnusedPrivateTypeFinding[] => {
  const findings = [] as SpecUnusedPrivateTypeFinding[];
  if (!((typeof (spec) === "object" && (spec) !== null && !Array.isArray(spec)))) {
    return findings;
  }
  const rec = spec as Record<string, unknown>;
  const privTypes = [] as PrivateTypeEntry[];
  const privValues = new Map<string, PrivateValueDeps>();
  const liveVals = new Set<string>();
  const liveTypes = new Set<string>();
  const exportNameSet = new Set<string>();
  registerTypeMapSection(rec.interfaces, "private-interface", privTypes, liveTypes);
  registerTypeMapSection(rec.types, "private-type", privTypes, liveTypes);
  if (privTypes.length === 0) {
    return findings;
  }
  const exportNames = rec.exportNames;
  if (Array.isArray(exportNames)) {
    for (const entry of exportNames) {
      if ((typeof entry) === "string") {
        {
          const localName = extractExportNameLocalBinding((entry as string));
          if (localName.length > 0) {
            {
              exportNameSet.add(localName);
              liveVals.add(localName);
              liveTypes.add(localName);
            }
          }
        }
      }
    }
  }
  const barrel = rec.barrel;
  if (typeof (barrel) === "object" && (barrel) !== null && !Array.isArray(barrel)) {
    {
      const regs = ((barrel as Record<string, unknown>)).registries;
      if (Array.isArray(regs)) {
        for (const reg of regs) {
          if (typeof (reg) === "object" && (reg) !== null && !Array.isArray(reg)) {
            collectTypeStringIdents(((reg as Record<string, unknown>)).type, liveTypes);
          }
        }
      }
    }
  }
  const constants = rec.constants;
  if (Array.isArray(constants)) {
    for (const c of constants) {
      if (typeof (c) === "object" && (c) !== null && !Array.isArray(c)) {
        {
          const cRec = c as Record<string, unknown>;
          const cName = (typeof cRec.name) === "string" ? (cRec.name as string) : "";
          const isRoot = (cRec.export !== false) || cName.startsWith("_");
          const valDeps = new Set<string>();
          const typeDeps = new Set<string>();
          collectTypeStringIdents(cRec.type, typeDeps);
          if (Object.hasOwn(cRec, "value")) {
            collectSpecExprRefs(cRec.value, valDeps, typeDeps);
          }
          valDeps.delete(cName);
          if (isRoot) {
            {
              for (const d of valDeps) {
                liveVals.add(d);
              }
              for (const d of typeDeps) {
                liveTypes.add(d);
              }
            }
          } else {
            mergePrivateValueDeps(privValues, cName, valDeps, typeDeps);
          }
        }
      }
    }
  }
  const fns = rec.functions;
  if (Array.isArray(fns)) {
    for (const fn of fns) {
      if (typeof (fn) === "object" && (fn) !== null && !Array.isArray(fn)) {
        {
          const fnRec = fn as Record<string, unknown>;
          const fnName = (typeof fnRec.name) === "string" ? (fnRec.name as string) : "";
          const valDeps = new Set<string>();
          const typeDeps = new Set<string>();
          collectFunctionRefs(fnRec, valDeps, typeDeps);
          valDeps.delete(fnName);
          if (fnRec.export !== false) {
            {
              for (const d of valDeps) {
                liveVals.add(d);
              }
              for (const d of typeDeps) {
                liveTypes.add(d);
              }
            }
          } else {
            mergePrivateValueDeps(privValues, fnName, valDeps, typeDeps);
          }
        }
      }
    }
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    for (const cls of classes) {
      if (typeof (cls) === "object" && (cls) !== null && !Array.isArray(cls)) {
        {
          const clsRec = cls as Record<string, unknown>;
          const clsName = (typeof clsRec.name) === "string" ? (clsRec.name as string) : "";
          const valDeps = new Set<string>();
          const typeDeps = new Set<string>();
          collectClassRefs(clsRec, valDeps, typeDeps);
          valDeps.delete(clsName);
          if (clsRec.export !== false) {
            {
              for (const d of valDeps) {
                liveVals.add(d);
              }
              for (const d of typeDeps) {
                liveTypes.add(d);
              }
            }
          } else {
            mergePrivateValueDeps(privValues, clsName, valDeps, typeDeps);
          }
        }
      }
    }
  }
  const stmts = rec.statements;
  if (Array.isArray(stmts)) {
    for (const st of stmts) {
      collectSpecExprRefs(st, liveVals, liveTypes);
    }
  }
  const theorems = rec.theorems;
  if (Array.isArray(theorems)) {
    for (const thm of theorems) {
      if (typeof (thm) === "object" && (thm) !== null && !Array.isArray(thm)) {
        {
          const thmRec = thm as Record<string, unknown>;
          collectSpecExprRefs(thmRec.goal, liveVals, liveTypes);
          collectSpecExprRefs(thmRec.spec, liveVals, liveTypes);
        }
      }
    }
  }
  const expandedValues = new Set<string>();
  const expandedTypes = new Set<string>();
  let changed = true;
  while (changed) {
    {
      changed = false;
      for (const entry of [...(privValues).entries()]) {
        {
          const symName = entry[0];
          const deps = entry[1];
          if ((liveVals.has(symName) || liveTypes.has(symName)) && !(expandedValues.has(symName))) {
            {
              expandedValues.add(symName);
              for (const d of deps.valDeps) {
                liveVals.add(d);
              }
              for (const d of deps.typeDeps) {
                liveTypes.add(d);
              }
              changed = true;
            }
          }
        }
      }
      for (const tEntry of privTypes) {
        {
          const tName = tEntry.name;
          const tKey = `${tEntry.kind}\u0000${tEntry.key}`;
          if (liveTypes.has(tName) && !(expandedTypes.has(tKey))) {
            {
              expandedTypes.add(tKey);
              for (const d of tEntry.typeDeps) {
                liveTypes.add(d);
              }
              changed = true;
            }
          }
        }
      }
    }
  }
  for (const tEntry of privTypes) {
    if (shouldFlagUnusedPrivateTypeDecl(tEntry.key, exportNameSet.has(tEntry.name), liveTypes.has(tEntry.name))) {
      {
        const finding = { "detail": "", "key": tEntry.key, "kind": tEntry.kind, "name": tEntry.name };
        (findings).push({ "detail": formatUnusedPrivateTypeDiagnostic(finding), "key": tEntry.key, "kind": tEntry.kind, "name": tEntry.name });
      }
    }
  }
  return findings.sort(compareFindings);
};

/** Walks all `specs/**\/*.lion.json` under repoRoot and returns records for every unused `private:` type alias or `private:` interface. */
export const collectUnusedPrivateSpecTypes = (repoRoot: string): readonly SpecUnusedPrivateTypeRecord[] => {
  const files = listSpecFilesRecursive(repoRoot);
  const records = [] as SpecUnusedPrivateTypeRecord[];
  for (const absPath of files) {
    {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8"));
      } catch (_err) {
        continue;
      }
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const hits = findUnusedPrivateSpecTypes(parsed);
      for (const hit of hits) {
        (records).push({ "detail": hit.detail, "kind": hit.kind, "specRef": relPath });
      }
    }
  }
  return records;
};

/** Projects unused `private:` type aliases and interfaces into Lion Datalog `spec_unused_private_type` and `spec_unused_private_interface` facts. */
export const collectSpecUnusedPrivateTypesAtoms = (repoRoot: string): readonly unknown[] =>
  (collectUnusedPrivateSpecTypes(repoRoot)).map(((rec) => [(rec.kind === "private-interface" ? "spec_unused_private_interface" : "spec_unused_private_type"), ["quote", rec.specRef], ["quote", rec.detail]]));

/** Formats actionable remediation hints for `spec-unused-private-type` and `spec-unused-private-interface` policy violations. */
export const formatSpecUnusedPrivateTypesHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "spec-unused-private-type") {
    return `remove unused private: type alias from ${violation.subject} (${violation.detail}) and regenerate with \`bun run extract --changed\``;
  }
  if (violation.kind === "spec-unused-private-interface") {
    return `remove unused private: interface from ${violation.subject} (${violation.detail}) and regenerate with \`bun run extract --changed\``;
  }
  return undefined;
};

export const specUnusedPrivateTypesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectSpecUnusedPrivateTypesAtoms(repoRoot)), "formatHint": formatSpecUnusedPrivateTypesHint, "name": "spec-unused-private-types" };
