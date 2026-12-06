// Generated from specs/metrics/policy-spec-unused-imports-constants.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unused imports (default, value, aliased, and type bindings) and unused private constants (`export: false`, excluding `exportNames` and leading-underscore bindings) across all `specs/**\/*.lion.json` files.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldFlagUnusedImportBinding flags iff binding has local name and is unreferenced (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedPrivateConstant never flags exported, re-exported, underscore-prefixed, or referenced constants (proved: true, proof/valid?: true)
 * - [prove] shouldAddImplicitOwnGet holds iff dynamicTypes is true and nodeLength >= 4 (proved: true, proof/valid?: true)
 * - [prove] extractDottedRootPrefix returns leading segment iff dot appears after index 0 (proved: true, proof/valid?: true)
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { collectSpecExprRefs, collectSpecParamListRefs, collectTypeStringIdents } from "../spec-expr-refs.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { extractDottedRootPrefix, typeDeclHeaderTail } from "../spec-unused-symbols-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecUnusedSymbolFinding {
  readonly detail: string;
  readonly kind: "import" | "private-constant";
  readonly name: string;
  readonly source?: string | undefined;
}

export interface SpecUnusedSymbolRecord {
  readonly detail: string;
  readonly kind: "import" | "private-constant";
  readonly specRef: string;
}

/** Formally verified predicate: flags an import binding iff it declares a local name and is not referenced anywhere in the spec. */
export const shouldFlagUnusedImportBinding = (hasLocalName: boolean, isReferenced: boolean): boolean =>
  hasLocalName && !(isReferenced);

/** Formally verified predicate: flags a constant iff it is explicitly private (`export: false`), not re-exported via `exportNames`, not underscore-prefixed, and not referenced elsewhere in the spec. */
export const shouldFlagUnusedPrivateConstant = (isPrivate: boolean, isInExportNames: boolean, startsWithUnderscore: boolean, isReferencedElsewhere: boolean): boolean =>
  isPrivate && !(isInExportNames) && !(startsWithUnderscore) && !(isReferencedElsewhere);

/** Formally verified predicate mirroring extract-ts-core: 3-argument `object/get` forms (`node.length >= 4`) under `dynamicTypes: true` lower to imported `ownGet`. */
export const shouldAddImplicitOwnGet = (dynamicTypes: boolean, nodeLength: number): boolean =>
  dynamicTypes && (nodeLength >= 4);

/** Extracts the local TypeScript identifier introduced by an import specifier such as `foo`, `orig as local`, `type Foo`, `type Foo as Bar`, or `* as ns`. */
export const parseImportLocalName = (rawSpec: string): string => {
  const trimmed = rawSpec.trim();
  const noType = trimmed.startsWith("type ") ? (trimmed.slice(5)).trim() : trimmed;
  const asIdx = noType.indexOf(" as ");
  if (asIdx >= 0) {
    return (noType.slice((asIdx + 4))).trim();
  }
  return noType;
};

const parseExportLocalName = (rawEntry: string): string => {
  const trimmed = rawEntry.trim();
  const asIdx = trimmed.indexOf(" as ");
  if (asIdx >= 0) {
    return (trimmed.slice(0, asIdx)).trim();
  }
  return trimmed;
};

/** Audits a parsed `.lion.json` module spec and returns deterministic findings for every unused import binding (default, value, aliased, or type) and every unused non-underscore private constant (`export: false`). */
export const findUnusedSpecImportsAndConstants = (spec: unknown): readonly SpecUnusedSymbolFinding[] => {
  const findings = [] as SpecUnusedSymbolFinding[];
  if (((typeof spec) !== "object") || (spec === null) || Array.isArray(spec)) {
    return findings;
  }
  const rec = spec as Record<string, unknown>;
  const dynamicTypes = rec.dynamicTypes === true;
  const nonConstRefs = new Set<string>();
  if (((typeof rec.interfaces) === "object") && (rec.interfaces !== null)) {
    for (const entry of Object.entries((rec.interfaces as Record<string, unknown>))) {
      {
        collectTypeStringIdents(typeDeclHeaderTail((entry[0] as string)), nonConstRefs);
        collectTypeStringIdents(entry[1], nonConstRefs);
      }
    }
  }
  if (((typeof rec.types) === "object") && (rec.types !== null)) {
    for (const entry of Object.entries((rec.types as Record<string, unknown>))) {
      {
        collectTypeStringIdents(typeDeclHeaderTail((entry[0] as string)), nonConstRefs);
        collectTypeStringIdents(entry[1], nonConstRefs);
      }
    }
  }
  if (((typeof rec.barrel) === "object") && (rec.barrel !== null)) {
    {
      const barrelRec = rec.barrel as Record<string, unknown>;
      if (Array.isArray(barrelRec.registries)) {
        for (const reg of barrelRec.registries as unknown[]) {
          if (((typeof reg) === "object") && (reg !== null)) {
            collectTypeStringIdents(((reg as Record<string, unknown>)).type, nonConstRefs);
          }
        }
      }
    }
  }
  if (Array.isArray(rec.functions)) {
    for (const fn of rec.functions as unknown[]) {
      if (((typeof fn) === "object") && (fn !== null)) {
        {
          const fnRec = fn as Record<string, unknown>;
          collectTypeStringIdents(fnRec.typeParams, nonConstRefs);
          collectTypeStringIdents(fnRec.returns, nonConstRefs);
          collectSpecParamListRefs(fnRec.params, nonConstRefs, nonConstRefs, dynamicTypes);
          collectSpecExprRefs(fnRec.body, nonConstRefs, nonConstRefs, dynamicTypes);
        }
      }
    }
  }
  if (Array.isArray(rec.classes)) {
    for (const cls of rec.classes as unknown[]) {
      if (((typeof cls) === "object") && (cls !== null)) {
        {
          const clsRec = cls as Record<string, unknown>;
          collectTypeStringIdents(clsRec.typeParams, nonConstRefs);
          collectTypeStringIdents(clsRec.extends, nonConstRefs);
          collectTypeStringIdents(clsRec.implements, nonConstRefs);
          if (Array.isArray(clsRec.fields)) {
            for (const fld of clsRec.fields as unknown[]) {
              if (((typeof fld) === "object") && (fld !== null)) {
                {
                  const fldRec = fld as Record<string, unknown>;
                  collectTypeStringIdents(fldRec.type, nonConstRefs);
                  if (fldRec.init !== undefined) {
                    collectSpecExprRefs(fldRec.init, nonConstRefs, nonConstRefs, dynamicTypes);
                  }
                }
              }
            }
          }
          if (Array.isArray(clsRec.methods)) {
            for (const m of clsRec.methods as unknown[]) {
              if (((typeof m) === "object") && (m !== null)) {
                {
                  const mRec = m as Record<string, unknown>;
                  collectTypeStringIdents(mRec.typeParams, nonConstRefs);
                  collectTypeStringIdents(mRec.returns, nonConstRefs);
                  collectSpecParamListRefs(mRec.params, nonConstRefs, nonConstRefs, dynamicTypes);
                  collectSpecExprRefs(mRec.body, nonConstRefs, nonConstRefs, dynamicTypes);
                }
              }
            }
          }
        }
      }
    }
  }
  if (Array.isArray(rec.statements)) {
    for (const stmt of rec.statements as unknown[]) {
      collectSpecExprRefs(stmt, nonConstRefs, nonConstRefs, dynamicTypes);
    }
  }
  if (Array.isArray(rec.theorems)) {
    for (const th of rec.theorems as unknown[]) {
      if (((typeof th) === "object") && (th !== null)) {
        {
          const thRec = th as Record<string, unknown>;
          collectSpecExprRefs(thRec.goal, nonConstRefs, nonConstRefs, dynamicTypes);
          collectSpecExprRefs(thRec.spec, nonConstRefs, nonConstRefs, dynamicTypes);
        }
      }
    }
  }
  const exportedNames = new Set<string>();
  if (Array.isArray(rec.exportNames)) {
    for (const ex of rec.exportNames as unknown[]) {
      if ((typeof ex) === "string") {
        {
          const local = parseExportLocalName((ex as string));
          exportedNames.add(local);
          nonConstRefs.add(local);
        }
      }
    }
  }
  const constsArr = Array.isArray(rec.constants) ? (rec.constants as unknown[]) : ([] as unknown[]);
  const constRefSets = [] as Set<string>[];
  const refsForImports = new Set<string>(nonConstRefs);
  for (let ci = 0; ci < constsArr.length; ci += 1) {
    {
      const cSet = new Set<string>();
      const cItem = constsArr[ci];
      if (((typeof cItem) === "object") && (cItem !== null)) {
        {
          const cRec = cItem as Record<string, unknown>;
          collectTypeStringIdents(cRec.type, cSet);
          if (Object.hasOwn(cRec, "value")) {
            collectSpecExprRefs(cRec.value, cSet, cSet, dynamicTypes);
          }
        }
      }
      constRefSets.push(cSet);
      for (const sym of cSet) {
        refsForImports.add(sym);
      }
    }
  }
  if (Array.isArray(rec.imports)) {
    for (const imp of rec.imports as unknown[]) {
      if (((typeof imp) === "object") && (imp !== null)) {
        {
          const impRec = imp as Record<string, unknown>;
          const fromMod = (typeof impRec.from) === "string" ? (impRec.from as string) : "<unknown>";
          if ((typeof impRec.defaultName) === "string") {
            {
              const localDef = parseImportLocalName((impRec.defaultName as string));
              if (shouldFlagUnusedImportBinding((localDef.length > 0), refsForImports.has(localDef))) {
                findings.push({ "detail": `unused default import \`${localDef}\` from \`${fromMod}\``, "kind": "import", "name": localDef, "source": fromMod });
              }
            }
          }
          if (Array.isArray(impRec.names)) {
            for (const rawName of impRec.names as unknown[]) {
              if ((typeof rawName) === "string") {
                {
                  const localName = parseImportLocalName((rawName as string));
                  if (shouldFlagUnusedImportBinding((localName.length > 0), refsForImports.has(localName))) {
                    findings.push({ "detail": `unused value import \`${localName}\` from \`${fromMod}\``, "kind": "import", "name": localName, "source": fromMod });
                  }
                }
              }
            }
          }
          if (Array.isArray(impRec.typeNames)) {
            for (const rawType of impRec.typeNames as unknown[]) {
              if ((typeof rawType) === "string") {
                {
                  const localType = parseImportLocalName((rawType as string));
                  if (shouldFlagUnusedImportBinding((localType.length > 0), refsForImports.has(localType))) {
                    findings.push({ "detail": `unused type import \`${localType}\` from \`${fromMod}\``, "kind": "import", "name": localType, "source": fromMod });
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  for (let ci = 0; ci < constsArr.length; ci += 1) {
    {
      const cItem = constsArr[ci];
      if (((typeof cItem) === "object") && (cItem !== null)) {
        {
          const cRec = cItem as Record<string, unknown>;
          if ((typeof cRec.name) === "string") {
            {
              const cName = cRec.name as string;
              let usedElsewhere = nonConstRefs.has(cName);
              if (!(usedElsewhere)) {
                for (let cj = 0; cj < constRefSets.length; cj += 1) {
                  {
                    const otherSet = constRefSets[cj];
                    if ((cj !== ci) && (otherSet !== undefined) && otherSet.has(cName)) {
                      {
                        usedElsewhere = true;
                        break;
                      }
                    }
                  }
                }
              }
              if (shouldFlagUnusedPrivateConstant((cRec.export === false), exportedNames.has(cName), cName.startsWith("_"), usedElsewhere)) {
                findings.push({ "detail": `unused private constant \`${cName}\``, "kind": "private-constant", "name": cName });
              }
            }
          }
        }
      }
    }
  }
  return findings;
};

/** Walks `specs/**\/*.lion.json` under `repoRoot` via `listSpecFilesRecursive` in deterministic sorted order and returns every unused import and unused private constant record. */
export const collectUnusedSpecImportsAndConstants = (repoRoot: string): readonly SpecUnusedSymbolRecord[] => {
  const files = listSpecFilesRecursive(repoRoot);
  const records = [] as SpecUnusedSymbolRecord[];
  for (const absPath of files) {
    {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8"));
      } catch (_err) {
        continue;
      }
      const specRel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      for (const hit of findUnusedSpecImportsAndConstants(parsed)) {
        records.push({ "detail": hit.detail, "kind": hit.kind, "specRef": specRel });
      }
    }
  }
  return records;
};

/** Emits `spec_unused_import` and `spec_unused_private_constant` Datalog atoms for all unused imports and private constants under `specs/**\/*.lion.json`. */
export const collectSpecUnusedImportsConstantsAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rec of collectUnusedSpecImportsAndConstants(repoRoot)) {
    {
      const relName = rec.kind === "import" ? "spec_unused_import" : "spec_unused_private_constant";
      atoms.push([relName, ["quote", rec.specRef], ["quote", rec.detail]]);
    }
  }
  return atoms;
};

const formatSpecUnusedImportsConstantsHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "spec-unused-import") {
    return `remove unused import from ${violation.subject} (${violation.detail}) and regenerate with \`bun run extract --changed\``;
  }
  if (violation.kind === "spec-unused-private-constant") {
    return `remove unused private constant from ${violation.subject} (${violation.detail}) (or move top-level side effects to \`statements\` / prefix \`_\`) and regenerate with \`bun run extract --changed\``;
  }
  return undefined;
};

export const specUnusedImportsConstantsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectSpecUnusedImportsConstantsAtoms(repoRoot)), "formatHint": formatSpecUnusedImportsConstantsHint, "name": "spec-unused-imports-constants" };

export { extractDottedRootPrefix };
