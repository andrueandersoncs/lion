/**
 * Topic friction-ledger validation and unclaimed feat/fix commit checks extracted from history/plan.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isFrictionGateVerified } from "../../metrics/src/repo-helpers.ts";
import { ownEnvironment } from "./git.ts";
import { planProbeKey } from "./plan-at-risk.ts";
import type { Probe } from "./probes.ts";
import { type Notes, noteCommitPrefixes } from "./record.ts";

export interface CommitSummary {
  readonly hash: string;
  readonly subject: string;
}

const CONVENTIONAL_FEAT_FIX_RE = /^(feat|fix)(?:\([^)]+\))?!?:/;

const FRICTION_SOURCES = new Set(["human", "agent"]);

const FRICTION_STATUSES = new Set(["open", "promoted", "wontfix"]);

const STRING_ARG_OPS = new Set([
  "repo/includes-normalized?",
  "repo/includes-tokens?",
  "string/endsWith",
  "string/includes",
  "string/indexOf",
  "string/matches?",
  "string/replace",
  "string/replaceAll",
  "string/split",
  "string/startsWith",
]);

export const findUnclaimedCommits = (
  commits: readonly CommitSummary[],
  claimedPrefixes: ReadonlySet<string>,
  noteTouchedCommits: ReadonlySet<string>
): readonly CommitSummary[] => {
  const prefixes = [...claimedPrefixes].filter((p) => p.length > 0);
  return commits.filter((commit) => {
    if (!CONVENTIONAL_FEAT_FIX_RE.test(commit.subject)) {
      return false;
    }
    if (noteTouchedCommits.has(commit.hash)) {
      return false;
    }
    return !prefixes.some((prefix) => commit.hash.startsWith(prefix));
  });
};

export const formatClaimScaffold = (commit: CommitSummary): string => {
  const shortHash = commit.hash.slice(0, 7);
  const template = {
    commits: [shortHash],
    quote: "<copy exact sentence from note prose>",
    says: {
      area: "<Area>",
      behavior: `<behavior-case-for-${shortHash}>`,
      is: "fixed",
    },
  };
  return `${shortHash} ${commit.subject}\n${JSON.stringify(template, null, 2)}`;
};

const collectClaimedCommitPrefixes = (repository: string): Set<string> => {
  const notesDir = join(repository, "history", "notes");
  const prefixes = new Set<string>();
  if (!existsSync(notesDir)) {
    return prefixes;
  }
  for (const file of readdirSync(notesDir)) {
    if (!file.endsWith(".json")) {
      continue;
    }
    try {
      const parsed = JSON.parse(
        readFileSync(join(notesDir, file), "utf8")
      ) as Partial<Notes>;
      for (const prefix of noteCommitPrefixes(parsed)) {
        prefixes.add(prefix);
      }
    } catch (_err) {}
  }
  return prefixes;
};

export const checkUnclaimedCommits = (
  repository: string,
  baseRef: unknown = "main"
): { readonly ok: boolean; readonly text: string } => {
  const range = `${baseRef}..HEAD`;
  const logRes = spawnSync(
    "git",
    ["log", "--no-merges", "--format=%H\t%s", range],
    { cwd: repository, encoding: "utf8", env: ownEnvironment() }
  );
  if (logRes.status !== 0) {
    return {
      ok: false,
      text: `Could not inspect commits in ${range}: ${logRes.stderr.trim()}`,
    };
  }
  const commits = logRes.stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const tab = line.indexOf("\t");
      return {
        hash: tab === -1 ? line : line.slice(0, tab),
        subject: tab === -1 ? "" : line.slice(tab + 1),
      };
    });
  const noteLogRes = spawnSync(
    "git",
    ["log", "--no-merges", "--format=%H", range, "--", "history/notes/"],
    { cwd: repository, encoding: "utf8", env: ownEnvironment() }
  );
  const noteTouched = new Set(
    noteLogRes.status === 0
      ? noteLogRes.stdout.split("\n").filter((line) => line.length > 0)
      : []
  );
  const claimedPrefixes = collectClaimedCommitPrefixes(repository);
  const unclaimed = findUnclaimedCommits(commits, claimedPrefixes, noteTouched);
  if (unclaimed.length === 0) {
    return {
      ok: true,
      text: `0 unclaimed feat/fix commits in ${range} (${commits.length} non-merge commits checked).`,
    };
  }
  const lines = [
    `Found ${unclaimed.length} unclaimed feat/fix commit(s) in ${range}. Add a grounded claim (with matching executable probe) to history/notes/:`,
    "",
    ...unclaimed.map(formatClaimScaffold),
  ];
  return { ok: false, text: lines.join("\n") };
};

const collectPolicyFiles = (repository: string): string[] => {
  const files = [] as string[];
  const legacyPath = join(repository, "policy/repo-invariants.json");
  if (existsSync(legacyPath)) {
    files.push(legacyPath);
  }
  const dirPath = join(repository, "policy/invariants");
  if (existsSync(dirPath)) {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        files.push(join(dirPath, entry.name));
      }
    }
  }
  return files;
};

const readPolicyViolationKinds = (repository: string): Set<string> => {
  const kinds = new Set<string>();
  for (const policyPath of collectPolicyFiles(repository)) {
    try {
      const program = JSON.parse(readFileSync(policyPath, "utf8")) as unknown;
      if (!Array.isArray(program)) {
        continue;
      }
      for (const stmt of program.slice(1)) {
        if (
          Array.isArray(stmt) &&
          stmt[0] === "rule" &&
          Array.isArray(stmt[1]) &&
          stmt[1][0] === "policy_violation" &&
          typeof stmt[1][1] === "string"
        ) {
          kinds.add(stmt[1][1]);
        }
      }
    } catch (_err) {}
  }
  return kinds;
};

const extractFrictionIdsFromFile = (filePath: string): string[] => {
  try {
    const program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(program)) {
      return [];
    }
    const ids = [] as string[];
    for (const stmt of program.slice(1)) {
      if (!Array.isArray(stmt) || stmt[0] !== "fact") {
        continue;
      }
      for (const atom of stmt.slice(1)) {
        if (
          Array.isArray(atom) &&
          atom[0] === "friction_lesson" &&
          typeof atom[1] === "string"
        ) {
          ids.push(atom[1]);
        }
      }
    }
    return ids;
  } catch (_err) {
    return [];
  }
};

const readPeerFrictionIds = (
  repository: string,
  excludePath: string
): Set<string> => {
  const ids = new Set<string>();
  const candidates = [] as string[];
  const legacyPath = join(repository, "policy/friction.json");
  if (existsSync(legacyPath) && legacyPath !== excludePath) {
    candidates.push(legacyPath);
  }
  const dirPath = join(repository, "policy/friction");
  if (existsSync(dirPath)) {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (!(entry.isFile() && entry.name.endsWith(".json"))) {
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

const validateFrictionAtom = (
  atom: unknown,
  relPath: string,
  ctx: {
    readonly peerIds: ReadonlySet<string>;
    readonly policyKinds: ReadonlySet<string>;
    readonly probeIds: ReadonlySet<string>;
    readonly repository: string;
    readonly seenIds: Set<string>;
  }
): string[] => {
  if (
    !Array.isArray(atom) ||
    atom[0] !== "friction_lesson" ||
    atom.length !== 7
  ) {
    return [
      `friction ledger ${relPath}: expected ["friction_lesson", id, source, category, status, surface, gate_ref], got ${JSON.stringify(atom)}`,
    ];
  }
  const __d6 = atom;
  const id = __d6[1];
  const source = __d6[2];
  const category = __d6[3];
  const status = __d6[4];
  const surface = __d6[5];
  const gateRef = __d6[6];
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof source !== "string" ||
    typeof category !== "string" ||
    typeof status !== "string" ||
    typeof surface !== "string" ||
    typeof gateRef !== "string"
  ) {
    return [
      `friction ledger ${relPath}: friction_lesson fields must be strings with a non-empty id: ${JSON.stringify(atom)}`,
    ];
  }
  const errors = [] as string[];
  if (!FRICTION_SOURCES.has(source)) {
    errors.push(
      `friction ledger ${relPath}: lesson "${id}" has invalid source "${source}" (expected "human" or "agent")`
    );
  }
  if (!FRICTION_STATUSES.has(status)) {
    errors.push(
      `friction ledger ${relPath}: lesson "${id}" has invalid status "${status}" (expected "open", "promoted", or "wontfix")`
    );
  }
  if (ctx.seenIds.has(id) || ctx.peerIds.has(id)) {
    errors.push(
      `friction ledger ${relPath}: duplicate friction_lesson id "${id}"`
    );
  }
  ctx.seenIds.add(id);
  if (
    status === "promoted" &&
    !isFrictionGateVerified(
      gateRef,
      ctx.repository,
      ctx.policyKinds,
      ctx.probeIds
    )
  ) {
    errors.push(
      `friction ledger ${relPath}: promoted lesson "${id}" has unbacked gate "${gateRef}"`
    );
  }
  return errors;
};

export const validateTopicFrictionLedger = (
  repository: string,
  topic: string,
  probes: readonly Probe[]
): readonly string[] => {
  const stem = topic.endsWith(".json")
    ? basename(topic, ".json")
    : basename(topic);
  const relPath = `policy/friction/${stem}.json`;
  const filePath = join(repository, relPath);
  if (!existsSync(filePath)) {
    return [];
  }
  let program: unknown;
  try {
    program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [`friction ledger ${relPath} is not valid JSON: ${detail}`];
  }
  if (!Array.isArray(program) || program[0] !== "begin") {
    return [`friction ledger ${relPath} must be a Lion ["begin", ...] program`];
  }
  const probeIds = new Set<string>(
    probes.map((probe) => ("feature" in probe ? probe.feature : probe.case))
  );
  const ctx = {
    peerIds: readPeerFrictionIds(repository, filePath),
    policyKinds: readPolicyViolationKinds(repository),
    probeIds,
    repository,
    seenIds: new Set<string>(),
  };
  const errors = [] as string[];
  for (const stmt of program.slice(1)) {
    if (!Array.isArray(stmt) || stmt[0] !== "fact") {
      errors.push(
        `friction ledger ${relPath}: expected ["fact", ...] statement, got ${JSON.stringify(stmt)}`
      );
      continue;
    }
    for (const atom of stmt.slice(1)) {
      errors.push(...validateFrictionAtom(atom, relPath, ctx));
    }
  }
  return errors;
};

const extractParamNames = (params: unknown): readonly string[] =>
  Array.isArray(params)
    ? params.filter((item) => typeof item === "string")
    : [];

const scanBindingList = (
  bindings: unknown,
  locals: ReadonlySet<string>,
  env: Readonly<Record<string, unknown>>,
  subject: string,
  errors: string[]
): Set<string> => {
  const nextLocals = new Set(locals);
  if (!Array.isArray(bindings)) {
    return nextLocals;
  }
  for (const pair of bindings) {
    if (Array.isArray(pair) && typeof pair[0] === "string") {
      scanUnquotedBindings(pair[1], nextLocals, env, subject, errors);
      nextLocals.add(pair[0]);
    }
  }
  return nextLocals;
};

const scanBeginForm = (
  stmts: readonly unknown[],
  locals: ReadonlySet<string>,
  env: Readonly<Record<string, unknown>>,
  subject: string,
  errors: string[]
): void => {
  const seqLocals = new Set(locals);
  for (const stmt of stmts) {
    if (
      Array.isArray(stmt) &&
      stmt[0] === "define" &&
      typeof stmt[1] === "string"
    ) {
      scanUnquotedBindings(stmt[2], seqLocals, env, subject, errors);
      seqLocals.add(stmt[1]);
    } else {
      scanUnquotedBindings(stmt, seqLocals, env, subject, errors);
    }
  }
};

const scanCallArgs = (
  op: unknown,
  args: readonly unknown[],
  locals: ReadonlySet<string>,
  env: Readonly<Record<string, unknown>>,
  subject: string,
  errors: string[]
): void => {
  const checkArgs = typeof op === "string" && STRING_ARG_OPS.has(op);
  for (const arg of args) {
    if (
      checkArgs &&
      typeof arg === "string" &&
      !locals.has(arg) &&
      Object.hasOwn(env, arg) &&
      typeof env[arg] !== "string"
    ) {
      errors.push(
        `probe ${subject}: unquoted argument "${arg}" in ${op} resolves to a ${typeof env[arg]} binding in probeEnvironment; wrap it in ["quote", "${arg}"]`
      );
    } else {
      scanUnquotedBindings(arg, locals, env, subject, errors);
    }
  }
};

const scanCondClauses = (
  clauses: readonly unknown[],
  locals: ReadonlySet<string>,
  env: Readonly<Record<string, unknown>>,
  subject: string,
  errors: string[]
): void => {
  for (const clause of clauses) {
    if (!Array.isArray(clause)) {
      continue;
    }
    for (const part of clause) {
      scanUnquotedBindings(part, locals, env, subject, errors);
    }
  }
};

const scanUnquotedBindings = (
  expr: unknown,
  locals: ReadonlySet<string>,
  env: Readonly<Record<string, unknown>>,
  subject: string,
  errors: string[]
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  const op = expr[0];
  if (op === "quote") {
    return;
  }
  if (op === "begin") {
    scanBeginForm(expr.slice(1), locals, env, subject, errors);
    return;
  }
  if (op === "let") {
    const bodyLocals = scanBindingList(expr[1], locals, env, subject, errors);
    for (const form of expr.slice(2)) {
      scanUnquotedBindings(form, bodyLocals, env, subject, errors);
    }
    return;
  }
  if (op === "cond") {
    scanCondClauses(expr.slice(1), locals, env, subject, errors);
    return;
  }
  if (op === "lambda") {
    const bodyLocals = new Set([...locals, ...extractParamNames(expr[1])]);
    for (const form of expr.slice(2)) {
      scanUnquotedBindings(form, bodyLocals, env, subject, errors);
    }
    return;
  }
  if (Array.isArray(op)) {
    scanUnquotedBindings(op, locals, env, subject, errors);
  }
  scanCallArgs(op, expr.slice(1), locals, env, subject, errors);
};

export const findUnquotedProbeBindingErrors = (
  probes: readonly Probe[],
  env: Readonly<Record<string, unknown>>
): readonly string[] => {
  const errors = [] as string[];
  for (const probe of probes) {
    scanUnquotedBindings(
      probe.program,
      new Set(),
      env,
      planProbeKey(probe),
      errors
    );
  }
  return errors;
};
