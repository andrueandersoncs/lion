// Generated from specs/metrics/policy-verification-bug-model.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing FateDB/Spock-inspired mandatory negative bug-model counterexamples across all formal state-machine / TLA+ Lion specifications (.lion.json using proof/invariant, proof/liveness, or proof/refines).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface StateMachineBugModelRecord {
  readonly bmcModelCount: number;
  readonly negativeBugModelCount: number;
  readonly positiveModelCount: number;
  readonly specFile: string;
}

interface BugModelScanState {
  bmcModelCount: number;
  readonly bmcVars: Set<string>;
  inlineNegativeCount: number;
  readonly livenessVars: Set<string>;
  readonly negativeVars: Set<string>;
  positiveModelCount: number;
  readonly smtVars: Set<string>;
}

export const BUG_MODEL_SCAN_ROOTS: readonly string[] = ["packages", "examples"];

const walkFormalSpecPrograms = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    const name = ent.name;
    if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
      continue;
    }
    const full = join(dir, name);
    if (ent.isDirectory()) {
      walkFormalSpecPrograms(full, out);
    } else if (ent.isFile() && name.endsWith(".lion.json")) {
      (out).push(full);
    }
  }
};

const collectSpecDefinitionsPass = (node: unknown, state: BugModelScanState): void => {
  if (Array.isArray(node)) {
    const head = node[0];
    if ((head === "proof/invariant") || (head === "proof/liveness") || (head === "proof/refines")) {
      state.positiveModelCount = state.positiveModelCount + 1;
    }
    if (head === "proof/bmc") {
      state.bmcModelCount = state.bmcModelCount + 1;
    }
    if ((head === "define") && (typeof (node[1]) === "string") && Array.isArray(node[2])) {
      const defName = node[1] as string;
      const rhsHead = ((node[2] as unknown[]))[0];
      if (rhsHead === "proof/bmc") {
        state.bmcVars.add(defName);
      }
      if (rhsHead === "proof/smt") {
        state.smtVars.add(defName);
      }
      if (rhsHead === "proof/liveness") {
        state.livenessVars.add(defName);
      }
    }
    for (const item of node) {
      collectSpecDefinitionsPass(item, state);
    }
    return;
  }
  if ((typeof (node) === "object" && (node) !== null && !Array.isArray(node)) && !(((node) === null))) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectSpecDefinitionsPass(val, state);
    }
  }
};

const matchesStringKey = (node: unknown, field: string): boolean => {
  return (node === field) || (Array.isArray(node) && (node[0] === "quote") && (node[1] === field));
};

const extractObjectGetTarget = (node: unknown, field: string): string | undefined => {
  if (Array.isArray(node) && (node[0] === "object/get") && (typeof (node[1]) === "string") && matchesStringKey(node[2], field)) {
    return node[1] as string;
  }
  return undefined;
};

const isInlineBmcProvedGet = (node: unknown): boolean => {
  if (Array.isArray(node) && (node[0] === "object/get") && Array.isArray(node[1]) && (((node[1] as unknown[]))[0] === "proof/bmc") && matchesStringKey(node[2], "proved")) {
    return true;
  }
  return false;
};

const recordNegativeEqPair = (lhs: unknown, rhs: unknown, state: BugModelScanState): void => {
  if (rhs === false) {
    const provedVar = extractObjectGetTarget(lhs, "proved");
    if (provedVar !== undefined) {
      state.negativeVars.add(provedVar);
    }
    const holdsVar = extractObjectGetTarget(lhs, "holds");
    if (holdsVar !== undefined) {
      state.negativeVars.add(holdsVar);
    }
    if (isInlineBmcProvedGet(lhs)) {
      state.inlineNegativeCount = state.inlineNegativeCount + 1;
    }
  }
  if (rhs === true) {
    const satVar = extractObjectGetTarget(lhs, "satisfiable");
    if ((satVar !== undefined) && state.smtVars.has(satVar)) {
      state.negativeVars.add(satVar);
    }
  }
};

const collectNegativeBugModelPass = (node: unknown, state: BugModelScanState): void => {
  if (Array.isArray(node)) {
    const head = node[0];
    if ((head === "=") && (node.length === 3)) {
      recordNegativeEqPair(node[1], node[2], state);
      recordNegativeEqPair(node[2], node[1], state);
    }
    if (((head === "not") || (head === "boolean/not")) && (node.length === 2)) {
      const arg = node[1];
      const provedVar = extractObjectGetTarget(arg, "proved");
      if (provedVar !== undefined) {
        state.negativeVars.add(provedVar);
      }
      const holdsVar = extractObjectGetTarget(arg, "holds");
      if (holdsVar !== undefined) {
        state.negativeVars.add(holdsVar);
      }
      if (isInlineBmcProvedGet(arg)) {
        state.inlineNegativeCount = state.inlineNegativeCount + 1;
      }
    }
    if ((head === "object/get") && (typeof (node[1]) === "string") && matchesStringKey(node[2], "trace")) {
      const traceVar = node[1] as string;
      if (state.bmcVars.has(traceVar)) {
        state.negativeVars.add(traceVar);
      }
    }
    if ((head === "object/has?") && (typeof (node[1]) === "string") && matchesStringKey(node[2], "cycle")) {
      const cycleVar = node[1] as string;
      if (state.livenessVars.has(cycleVar)) {
        state.negativeVars.add(cycleVar);
      }
    }
    for (const item of node) {
      collectNegativeBugModelPass(item, state);
    }
    return;
  }
  if ((typeof (node) === "object" && (node) !== null && !Array.isArray(node)) && !(((node) === null))) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectNegativeBugModelPass(val, state);
    }
  }
};

/** Audits a parsed Lion program AST for state-machine safety/liveness checks and mandatory failing negative bug-model counterexamples. */
export const auditStateMachineBugModel = (specFile: string, parsed: unknown): StateMachineBugModelRecord | undefined => {
  if (!(Array.isArray(parsed)) || (parsed[0] !== "begin")) {
    return undefined;
  }
  const state = { "bmcModelCount": 0, "bmcVars": new Set(), "inlineNegativeCount": 0, "livenessVars": new Set(), "negativeVars": new Set(), "positiveModelCount": 0, "smtVars": new Set() } as BugModelScanState;
  collectSpecDefinitionsPass(parsed, state);
  if (state.positiveModelCount === 0) {
    return undefined;
  }
  collectNegativeBugModelPass(parsed, state);
  return { "bmcModelCount": state.bmcModelCount, "negativeBugModelCount": (state.negativeVars.size + state.inlineNegativeCount), "positiveModelCount": state.positiveModelCount, specFile };
};

/** Walks formal state-machine .lion.json specifications under packages/ and examples/ and emits state_machine_bug_model_audit Datalog atoms. */
export const collectVerificationBugModelAtoms = (repoRoot: string): readonly unknown[] => {
  const files = [] as string[];
  for (const rootRel of BUG_MODEL_SCAN_ROOTS) {
    walkFormalSpecPrograms(join(repoRoot, rootRel), files);
  }
  files.sort();
  const atoms = [] as unknown[];
  for (const absPath of files) {
    const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
    try {
      const parsed = JSON.parse(readFileSync(absPath, "utf8"));
      const record = auditStateMachineBugModel(relPath, parsed);
      if (record !== undefined) {
        (atoms).push(["state_machine_bug_model_audit", ["quote", record.specFile], record.positiveModelCount, record.bmcModelCount, record.negativeBugModelCount]);
      }
    } catch (_parseErr) {
      continue;
    }
  }
  return atoms;
};

export const formatVerificationBugModelHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "state-machine-missing-bug-model") {
    return `add at least one failing negative bug-model counterexample (e.g. proof/bmc asserting proved = false / non-empty trace) to \`${violation.subject}\` (${violation.detail})`;
  }
  return undefined;
};

export const verificationBugModelExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectVerificationBugModelAtoms(repoRoot)), "formatHint": formatVerificationBugModelHint, "name": "verification-bug-model" };
