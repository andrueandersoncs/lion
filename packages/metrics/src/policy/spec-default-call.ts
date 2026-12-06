// Generated from specs/metrics/policy-spec-default-call.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension banning bare stringified call defaults like "currentDayKey()" in Lion spec parameter tuples (specs/**\/*.lion.json). Prevents the silent bug class where a bare string default compiles to a string literal instead of a dynamic function call.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecDefaultCallFinding {
  readonly at: string;
  readonly defaultExpr: string;
  readonly paramName: string;
}

export interface SpecDefaultCallRecord {
  readonly detail: string;
  readonly specRef: string;
}

const CALL_LIKE_DEFAULT_RE: RegExp = /^[A-Za-z_$][A-Za-z0-9_$.]*\([^)]*\)$/;

const checkParamList = (params: unknown, pointer: string, findings: SpecDefaultCallFinding[]): void => {
  if (!(Array.isArray(params))) {
    return;
  }
  for (let i = 0; i < params.length; i += 1) {
    {
      const entry = params[i];
      if (Array.isArray(entry) && (entry.length === 3) && (typeof (entry[0]) === "string") && (entry[0] !== "destr")) {
        if ((typeof (entry[2]) === "string") && CALL_LIKE_DEFAULT_RE.test((entry[2] as string))) {
          (findings).push({ "at": `${pointer}/${i}`, "defaultExpr": (entry[2] as string), "paramName": (entry[0] as string) });
        } else {
          scanSpecNode(entry[2], `${pointer}/${i}/2`, findings);
        }
      }
    }
  }
};

const scanSpecNode = (node: unknown, pointer: string, findings: SpecDefaultCallFinding[]): void => {
  if (Array.isArray(node)) {
    if (node.length === 0) {
      return;
    }
    const head = node[0];
    if (head === "quote") {
      return;
    }
    if (((head === "lambda") || (head === "ts/async-lambda") || (head === "ts/fn") || (head === "ts/gen")) && (node.length >= 3)) {
      checkParamList(node[1], `${pointer}/1`, findings);
      for (let i = 2; i < node.length; i += 1) {
        scanSpecNode(node[i], `${pointer}/${i}`, findings);
      }
      return;
    }
    for (let i = 0; i < node.length; i += 1) {
      scanSpecNode(node[i], `${pointer}/${i}`, findings);
    }
    return;
  }
  if ((typeof (node) === "object" && (node) !== null && !Array.isArray(node)) && !(((node) === null))) {
    for (const entry of Object.entries((node as Record<string, unknown>))) {
      scanSpecNode(entry[1], `${pointer}/${entry[0]}`, findings);
    }
  }
};

/** Scans a parsed Lion spec JSON object for bare stringified call defaults like "currentDayKey()" in function, method, or lambda parameter tuples across functions, classes (fields and methods), constants, and top-level statements. */
export const findSpecStringifiedDefaultCalls = (spec: unknown): readonly SpecDefaultCallFinding[] => {
  const findings = [] as SpecDefaultCallFinding[];
  if (!((typeof (spec) === "object" && (spec) !== null && !Array.isArray(spec))) || ((spec) === null) || Array.isArray(spec)) {
    return findings;
  }
  const rec = spec as Record<string, unknown>;
  const fns = rec.functions;
  if (Array.isArray(fns)) {
    for (let i = 0; i < fns.length; i += 1) {
      {
        const fn = fns[i];
        if ((typeof (fn) === "object" && (fn) !== null && !Array.isArray(fn)) && !(((fn) === null))) {
          const fnRec = fn as Record<string, unknown>;
          const fnLabel = typeof (fnRec.name) === "string" ? (fnRec.name as string) : `#${i}`;
          checkParamList(fnRec.params, `functions/${fnLabel}/params`, findings);
          scanSpecNode(fnRec.body, `functions/${fnLabel}/body`, findings);
        }
      }
    }
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    for (let ci = 0; ci < classes.length; ci += 1) {
      {
        const cls = classes[ci];
        if ((typeof (cls) === "object" && (cls) !== null && !Array.isArray(cls)) && !(((cls) === null))) {
          const clsRec = cls as Record<string, unknown>;
          const fields = clsRec.fields;
          if (Array.isArray(fields)) {
            for (let fi = 0; fi < fields.length; fi += 1) {
              {
                const f = fields[fi];
                if ((typeof (f) === "object" && (f) !== null && !Array.isArray(f)) && !(((f) === null))) {
                  const fRec = f as Record<string, unknown>;
                  const fLabel = typeof (fRec.name) === "string" ? (fRec.name as string) : `#${fi}`;
                  if (Object.hasOwn(fRec, "init")) {
                    scanSpecNode(fRec.init, `classes/${ci}/fields/${fLabel}/init`, findings);
                  }
                }
              }
            }
          }
          const methods = clsRec.methods;
          if (Array.isArray(methods)) {
            for (let mi = 0; mi < methods.length; mi += 1) {
              {
                const m = methods[mi];
                if ((typeof (m) === "object" && (m) !== null && !Array.isArray(m)) && !(((m) === null))) {
                  const mRec = m as Record<string, unknown>;
                  const mLabel = typeof (mRec.name) === "string" ? (mRec.name as string) : `#${mi}`;
                  checkParamList(mRec.params, `classes/${ci}/${mLabel}/params`, findings);
                  scanSpecNode(mRec.body, `classes/${ci}/${mLabel}/body`, findings);
                }
              }
            }
          }
        }
      }
    }
  }
  const consts = rec.constants;
  if (Array.isArray(consts)) {
    for (let ki = 0; ki < consts.length; ki += 1) {
      {
        const c = consts[ki];
        if ((typeof (c) === "object" && (c) !== null && !Array.isArray(c)) && !(((c) === null))) {
          const cRec = c as Record<string, unknown>;
          const cLabel = typeof (cRec.name) === "string" ? (cRec.name as string) : `#${ki}`;
          scanSpecNode(cRec.value, `constants/${cLabel}`, findings);
        }
      }
    }
  }
  const stmts = rec.statements;
  if (Array.isArray(stmts)) {
    for (let si = 0; si < stmts.length; si += 1) {
      scanSpecNode(stmts[si], `statements/${si}`, findings);
    }
  }
  return findings.sort(((a, b) => a.at.localeCompare(b.at)));
};

/** Walks all specs/**\/*.lion.json under repoRoot via listSpecFilesRecursive and returns records for every bare stringified call default parameter found. */
export const collectSpecStringifiedDefaultCalls = (repoRoot: string): readonly SpecDefaultCallRecord[] => {
  const files = listSpecFilesRecursive(repoRoot);
  const records = [] as SpecDefaultCallRecord[];
  for (const absPath of files) {
    {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8"));
      } catch (_err) {
        continue;
      }
      const specRef = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const hits = findSpecStringifiedDefaultCalls(parsed);
      for (const hit of hits) {
        (records).push({ "detail": `${hit.at} param=${hit.paramName} default=${JSON.stringify(hit.defaultExpr)}`, specRef });
      }
    }
  }
  return records;
};

export const specDefaultCallExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectSpecStringifiedDefaultCalls(repoRoot)).map(((rec) => ["spec_default_call_string", ["quote", rec.specRef], ["quote", rec.detail]]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "spec-stringified-default-call" ? `replace bare stringified call default in ${violation.subject} (${violation.detail}) with a Lion call array like ["fn"] (or ["quote", "..."] if a literal string was truly intended)` : undefined), "name": "spec-default-call" };
