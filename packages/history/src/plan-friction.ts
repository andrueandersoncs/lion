// Generated from specs/history/plan-friction.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Topic friction ledger validation for bun run history plan <topic>. Validates policy/friction/<topic>.json atoms against policy violation kinds, peer friction ledgers, and plan probes.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isFrictionGateVerified } from "../../metrics/src/repo-helpers.ts";
import type { Probe } from "./probes.ts";

const FRICTION_SOURCES = new Set(["human", "agent"]);

const FRICTION_STATUSES = new Set(["open", "promoted", "wontfix"]);

const readPolicyViolationKinds = (policyFiles: readonly string[]): Set<string> => {
  const kinds = new Set<string>();
  for (const policyPath of policyFiles) {
    try {
      const program = JSON.parse(readFileSync(policyPath, "utf8")) as unknown;
      if (!(Array.isArray(program))) {
        continue;
      }
      for (const stmt of program.slice(1)) {
        if ((((Array.isArray(stmt) && (stmt[0] === "rule")) && Array.isArray(stmt[1])) && (stmt[1][0] === "policy_violation")) && ((typeof stmt[1][1]) === "string")) {
          kinds.add(stmt[1][1]);
        }
      }
    } catch (_err) {

    }
  }
  return kinds;
};

const extractFrictionIdsFromFile = (filePath: string): string[] => {
  try {
    const program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!(Array.isArray(program))) {
      return [];
    }
    const ids = [] as string[];
    for (const stmt of program.slice(1)) {
      if (!(Array.isArray(stmt)) || (stmt[0] !== "fact")) {
        continue;
      }
      for (const atom of stmt.slice(1)) {
        if ((Array.isArray(atom) && (atom[0] === "friction_lesson")) && ((typeof atom[1]) === "string")) {
          ids.push(atom[1]);
        }
      }
    }
    return ids;
  } catch (_err) {
    return [];
  }
};

const readPeerFrictionIds = (repository: string, excludePath: string): Set<string> => {
  const ids = new Set<string>();
  const candidates = [] as string[];
  const legacyPath = join(repository, "policy/friction.json");
  if (existsSync(legacyPath) && (legacyPath !== excludePath)) {
    candidates.push(legacyPath);
  }
  const dirPath = join(repository, "policy/friction");
  if (existsSync(dirPath)) {
    for (const entry of readdirSync(dirPath, { "withFileTypes": true })) {
      if (!((entry.isFile() && entry.name.endsWith(".json")))) {
        continue;
      }
      const fullPath = join(dirPath, entry.name);
      if (fullPath !== excludePath) {
        candidates.push(fullPath);
      }
    }
  }
  for (const candidate of candidates) {
    for (const id of extractFrictionIdsFromFile(candidate)) {
      ids.add(id);
    }
  }
  return ids;
};

const validateFrictionAtom = (atom: unknown, relPath: string, ctx: {
    readonly peerIds: ReadonlySet<string>;
    readonly policyKinds: ReadonlySet<string>;
    readonly probeIds: ReadonlySet<string>;
    readonly repository: string;
    readonly seenIds: Set<string>;
  }): string[] => {
  if ((!(Array.isArray(atom)) || (atom[0] !== "friction_lesson")) || (atom.length !== 7)) {
    return [`friction ledger ${relPath}: expected ["friction_lesson", id, source, category, status, surface, gate_ref], got ${JSON.stringify(atom)}`];
  }
  const __d6 = atom;
  const id = __d6[1];
  const source = __d6[2];
  const category = __d6[3];
  const status = __d6[4];
  const surface = __d6[5];
  const gateRef = __d6[6];
  if ((((((((typeof id) !== "string") || (id.length === 0)) || ((typeof source) !== "string")) || ((typeof category) !== "string")) || ((typeof status) !== "string")) || ((typeof surface) !== "string")) || ((typeof gateRef) !== "string")) {
    return [`friction ledger ${relPath}: friction_lesson fields must be strings with a non-empty id: ${JSON.stringify(atom)}`];
  }
  const errors = [] as string[];
  if (!(FRICTION_SOURCES.has(source))) {
    errors.push(`friction ledger ${relPath}: lesson "${id}" has invalid source "${source}" (expected "human" or "agent")`);
  }
  if (!(FRICTION_STATUSES.has(status))) {
    errors.push(`friction ledger ${relPath}: lesson "${id}" has invalid status "${status}" (expected "open", "promoted", or "wontfix")`);
  }
  if (ctx.seenIds.has(id) || ctx.peerIds.has(id)) {
    errors.push(`friction ledger ${relPath}: duplicate friction_lesson id "${id}"`);
  }
  ctx.seenIds.add(id);
  if ((status === "promoted") && !(isFrictionGateVerified(gateRef, ctx.repository, ctx.policyKinds, ctx.probeIds))) {
    errors.push(`friction ledger ${relPath}: promoted lesson "${id}" has unbacked gate "${gateRef}"`);
  }
  return errors;
};

export const validateTopicFrictionLedgerWithPolicyFiles = (repository: string, topic: string, probes: readonly Probe[], policyFiles: readonly string[]): readonly string[] => {
  const stem = topic.endsWith(".json") ? basename(topic, ".json") : basename(topic);
  const relPath = `policy/friction/${stem}.json`;
  const filePath = join(repository, relPath);
  if (!(existsSync(filePath))) {
    return [];
  }
  let program: unknown;
  try {
    program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [`friction ledger ${relPath} is not valid JSON: ${detail}`];
  }
  if (!(Array.isArray(program)) || (program[0] !== "begin")) {
    return [`friction ledger ${relPath} must be a Lion ["begin", ...] program`];
  }
  const probeIds = new Set<string>(probes.map(((probe) => "feature" in probe ? probe.feature : probe.case)));
  const ctx = { "peerIds": readPeerFrictionIds(repository, filePath), "policyKinds": readPolicyViolationKinds(policyFiles), probeIds, repository, "seenIds": new Set<string>() };
  const errors = [] as string[];
  for (const stmt of program.slice(1)) {
    if (!(Array.isArray(stmt)) || (stmt[0] !== "fact")) {
      errors.push(`friction ledger ${relPath}: expected ["fact", ...] statement, got ${JSON.stringify(stmt)}`);
      continue;
    }
    for (const atom of stmt.slice(1)) {
      errors.push(...(validateFrictionAtom(atom, relPath, ctx)));
    }
  }
  return errors;
};
