// Generated from specs/metrics/policy-spec-unused-private-types.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unused `private:` type aliases and `private:` interfaces across all `specs/**\/*.lion.json` files using the formally verified `spec-unused-private-types-kernel`, strict type-position scanning, and a joint value/type private liveness fixpoint.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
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

const IDENT_TOKEN_RE: RegExp = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const collectTypeIdents = (raw: unknown, out: Set<string>): void => {
  if ((typeof raw) === "string") {
    {
      const matches = ((raw as string)).match(IDENT_TOKEN_RE);
      if (matches !== null) {
        for (const tok of matches) {
          out.add(tok);
        }
      }
      return;
    }
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      collectTypeIdents(item, out);
    }
  }
};

const collectValueIdent = (raw: string, out: Set<string>): void => {
  out.add(raw);
  const dotIdx = raw.indexOf(".");
  if (dotIdx > 0) {
    out.add(raw.slice(0, dotIdx));
  }
};

const collectParamListRefs = (params: unknown, valOut: Set<string>, typeOut: Set<string>): void => {
  if (!(Array.isArray(params))) {
    return;
  }
  for (const entry of params) {
    if (Array.isArray(entry) && (entry[0] !== "destr")) {
      {
        if (entry.length >= 2) {
          collectTypeIdents(entry[1], typeOut);
        }
        if (entry.length >= 3) {
          collectExprRefs(entry[2], valOut, typeOut);
        }
      }
    }
  }
};

const collectObjectSpreadEntries = (entries: readonly unknown[], valOut: Set<string>, typeOut: Set<string>): void => {
  for (const entry of entries) {
    if (Array.isArray(entry) && (entry.length >= 2) && ((typeof entry[0]) === "string")) {
      {
        const tag = entry[0] as string;
        if ((tag === "kv") || (tag === "prop") || (tag === "getter")) {
          {
            if (entry.length >= 3) {
              collectExprRefs(entry[2], valOut, typeOut);
            }
            continue;
          }
        }
        if ((tag === "when") || (tag === "unless")) {
          {
            collectExprRefs(entry[1], valOut, typeOut);
            if (entry.length >= 4) {
              collectExprRefs(entry[3], valOut, typeOut);
            }
            continue;
          }
        }
        if (tag === "computed") {
          {
            collectExprRefs(entry[1], valOut, typeOut);
            if (entry.length >= 3) {
              collectExprRefs(entry[2], valOut, typeOut);
            }
            continue;
          }
        }
        if (tag === "...") {
          {
            collectExprRefs(entry[1], valOut, typeOut);
            continue;
          }
        }
        collectExprRefs(entry, valOut, typeOut);
      }
    } else {
      collectExprRefs(entry, valOut, typeOut);
    }
  }
};

const collectExprRefs = (node: unknown, valOut: Set<string>, typeOut: Set<string>): void => {
  if ((typeof node) === "string") {
    {
      collectValueIdent((node as string), valOut);
      return;
    }
  }
  if (Array.isArray(node)) {
    {
      if (node.length === 0) {
        return;
      }
      const head = node[0];
      if ((head === "quote") || (head === "regex")) {
        return;
      }
      if ((typeof head) === "string") {
        {
          const headStr = head as string;
          if (headStr.indexOf("<") > 0) {
            {
              collectTypeIdents(headStr, typeOut);
              collectTypeIdents(headStr, valOut);
            }
          } else {
            collectValueIdent(headStr, valOut);
          }
          if ((headStr === "ts/raw") || (headStr === "ts/type") || (headStr === "ts/expr") || (headStr === "ts/stmt")) {
            {
              for (let i = 1; i < node.length; i += 1) {
                if ((typeof node[i]) === "string") {
                  {
                    collectTypeIdents(node[i], typeOut);
                    collectTypeIdents(node[i], valOut);
                  }
                } else {
                  collectExprRefs(node[i], valOut, typeOut);
                }
              }
              return;
            }
          }
          if ((headStr === "as") || (headStr === "ts/satisfies")) {
            {
              collectExprRefs(node[1], valOut, typeOut);
              collectTypeIdents(node[2], typeOut);
              return;
            }
          }
          if ((headStr === "ts/call-t") || (headStr === "ts/inst")) {
            {
              collectExprRefs(node[1], valOut, typeOut);
              collectTypeIdents(node[2], typeOut);
              for (let i = 3; i < node.length; i += 1) {
                collectExprRefs(node[i], valOut, typeOut);
              }
              return;
            }
          }
          if ((headStr === "ts/call") || (headStr === "ts/opt-call")) {
            const calleeNode = node[1];
            if (typeof (calleeNode) === "string") {
              const calleeStr = calleeNode as string;
              const ltIdx = (calleeStr).indexOf("<");
              if (ltIdx >= 0) {
                const calleePrefix = ((calleeStr).slice(0, ltIdx)).trim();
                if (calleePrefix.length > 0) {
                  collectValueIdent(calleePrefix, valOut);
                }
                collectTypeIdents((calleeStr).slice(ltIdx), typeOut);
              } else {
                collectValueIdent(calleeStr, valOut);
              }
            } else {
              collectExprRefs(calleeNode, valOut, typeOut);
            }
            for (let i = 2; i < node.length; i += 1) {
              collectExprRefs(node[i], valOut, typeOut);
            }
            return;
          }
          if ((headStr === "new") || (headStr === "global") || (headStr === "map/new") || (headStr === "set/new") || (headStr === "weakmap/new")) {
            {
              collectTypeIdents(node[1], typeOut);
              collectTypeIdents(node[1], valOut);
              for (let i = 2; i < node.length; i += 1) {
                collectExprRefs(node[i], valOut, typeOut);
              }
              return;
            }
          }
          if ((headStr === "map/from") || (headStr === "set/from")) {
            {
              collectExprRefs(node[1], valOut, typeOut);
              if (node.length >= 3) {
                collectTypeIdents(node[2], typeOut);
              }
              return;
            }
          }
          if (headStr === "instanceof") {
            {
              collectExprRefs(node[1], valOut, typeOut);
              collectTypeIdents(node[2], valOut);
              return;
            }
          }
          if ((headStr === ".") || (headStr === "?.")) {
            {
              collectExprRefs(node[1], valOut, typeOut);
              return;
            }
          }
          if ((headStr === ".call") || (headStr === "ts/opt-mcall")) {
            {
              collectExprRefs(node[1], valOut, typeOut);
              if (((typeof node[2]) === "string") && ((node[2] as string)).includes("<")) {
                collectTypeIdents(node[2], typeOut);
              }
              for (let i = 3; i < node.length; i += 1) {
                collectExprRefs(node[i], valOut, typeOut);
              }
              return;
            }
          }
          if (headStr === "set-prop!") {
            {
              collectExprRefs(node[1], valOut, typeOut);
              collectExprRefs(node[3], valOut, typeOut);
              return;
            }
          }
          if (headStr === "object/spread") {
            {
              collectObjectSpreadEntries(node.slice(1), valOut, typeOut);
              return;
            }
          }
          if (headStr === "let-decl") {
            {
              collectTypeIdents(node[2], typeOut);
              return;
            }
          }
          if ((headStr === "define") || (headStr === "let")) {
            {
              collectExprRefs(node[2], valOut, typeOut);
              if (node.length >= 4) {
                collectTypeIdents(node[3], typeOut);
              }
              return;
            }
          }
          if ((headStr === "define-destr") || (headStr === "let-destr")) {
            {
              collectExprRefs(node[3], valOut, typeOut);
              if (node.length >= 5) {
                collectTypeIdents(node[4], typeOut);
              }
              return;
            }
          }
          if ((headStr === "lambda") || (headStr === "ts/async-lambda") || (headStr === "ts/fn") || (headStr === "ts/gen")) {
            {
              collectParamListRefs(node[1], valOut, typeOut);
              collectExprRefs(node[2], valOut, typeOut);
              if (node.length >= 4) {
                collectTypeIdents(node[3], typeOut);
              }
              if (node.length >= 6) {
                collectTypeIdents(node[5], typeOut);
              }
              return;
            }
          }
          if ((headStr === "for-of") || (headStr === "for-await") || (headStr === "for-range")) {
            {
              for (let i = 2; i < node.length; i += 1) {
                collectExprRefs(node[i], valOut, typeOut);
              }
              return;
            }
          }
          if (headStr === "try") {
            {
              collectExprRefs(node[1], valOut, typeOut);
              for (let i = 3; i < node.length; i += 1) {
                collectExprRefs(node[i], valOut, typeOut);
              }
              return;
            }
          }
          for (let i = 1; i < node.length; i += 1) {
            collectExprRefs(node[i], valOut, typeOut);
          }
          return;
        }
      }
      for (let i = 0; i < node.length; i += 1) {
        collectExprRefs(node[i], valOut, typeOut);
      }
      return;
    }
  }
  if (typeof (node) === "object" && (node) !== null && !Array.isArray(node)) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectExprRefs(val, valOut, typeOut);
    }
  }
};

const collectFunctionRefs = (fnRec: Record<string, unknown>, valOut: Set<string>, typeOut: Set<string>): void => {
  collectTypeIdents(fnRec.typeParams, typeOut);
  collectTypeIdents(fnRec.returns, typeOut);
  collectParamListRefs(fnRec.params, valOut, typeOut);
  collectExprRefs(fnRec.body, valOut, typeOut);
};

const collectClassRefs = (clsRec: Record<string, unknown>, valOut: Set<string>, typeOut: Set<string>): void => {
  collectTypeIdents(clsRec.typeParams, typeOut);
  collectTypeIdents(clsRec.extends, typeOut);
  collectTypeIdents(clsRec.extends, valOut);
  collectTypeIdents(clsRec.implements, typeOut);
  const fields = clsRec.fields;
  if (Array.isArray(fields)) {
    for (const fld of fields) {
      if (typeof (fld) === "object" && (fld) !== null && !Array.isArray(fld)) {
        {
          const fldRec = fld as Record<string, unknown>;
          collectTypeIdents(fldRec.type, typeOut);
          if (Object.hasOwn(fldRec, "init")) {
            collectExprRefs(fldRec.init, valOut, typeOut);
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
          collectTypeIdents(headerSuffix, typeDeps);
          collectTypeIdents(rawBody, typeDeps);
          typeDeps.delete(declName);
          (privTypes).push({ "key": rawKey, kind, "name": declName, typeDeps });
        }
      } else {
        {
          collectTypeIdents(rawKey, liveTypes);
          collectTypeIdents(rawBody, liveTypes);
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
            collectTypeIdents(((reg as Record<string, unknown>)).type, liveTypes);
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
          collectTypeIdents(cRec.type, typeDeps);
          if (Object.hasOwn(cRec, "value")) {
            collectExprRefs(cRec.value, valDeps, typeDeps);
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
      collectExprRefs(st, liveVals, liveTypes);
    }
  }
  const theorems = rec.theorems;
  if (Array.isArray(theorems)) {
    for (const thm of theorems) {
      if (typeof (thm) === "object" && (thm) !== null && !Array.isArray(thm)) {
        {
          const thmRec = thm as Record<string, unknown>;
          collectExprRefs(thmRec.goal, liveVals, liveTypes);
          collectExprRefs(thmRec.spec, liveVals, liveTypes);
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
