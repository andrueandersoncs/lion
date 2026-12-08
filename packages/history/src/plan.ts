// Generated from specs/history/plan.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Evaluates a plan reified as a Lion decision note (`history/notes/<topic>.json`) and its executable probes (`history/research/probes/*.json`). A plan's claims declare expected behaviors, features, and rule predictions. Running `bun run history plan <topic>` validates every claim and referenced probe against `history/research/steps/01-frame.src.json` (`Says`, `Area`, `FeatureKind`), evaluates only the probes referenced by that plan, loads expected vs observed facts into a Lion `LogicDatabase` with `plan-rules.json`, and derives `satisfied`, `pending`, `unprobed`, and `plan_complete`. When `plan_complete` holds, the work is verified complete and the exact same file already serves as the decision record & changelog.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { isPlainObject as isRecord } from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { ownEnvironment } from "./git.ts";
import { type AtRiskMode as PlanAtRiskMode, checkAtRiskProbesWith, evaluateLocatedAtRiskProbes, extractAssertions as extractAssertionsImpl, findAtRiskProbesWith, findDirectAtRiskProbesWith, formatAtRiskMismatch, gitChangedForMode, type LocatedProbe as PlanLocatedProbe, parseAtRiskArgs as parseAtRiskArgsImpl, type PlanAssertion as PlanAssertionImpl, planProbeKey, readLocatedProbes, resolveActiveProbeExpectations as resolveActiveProbeExpectationsImpl } from "./plan-at-risk.ts";
import { buildStandingConstraints, collectStandingConstraintsByProbeKey as collectStandingConstraintsFromNotes, collectTargetPathsFromProbes, finalizePlanReport, formatPlanReportText, type StandingConstraint as PlanStandingConstraint } from "./plan-constraints.ts";
import { validateTopicFrictionLedgerWithPolicyFiles } from "./plan-friction.ts";
import { isPlanReportComplete } from "./plan-kernel.ts";
import { writePlanScaffoldFiles } from "./plan-scaffold-io.ts";
import { PROBE_ALIAS_SUGGESTIONS as PROBE_ALIAS_SUGGESTIONS_IMPL, PROBE_BUILTIN_CHEATSHEET as PROBE_BUILTIN_CHEATSHEET_IMPL, probeFailureHint as probeFailureHintImpl } from "./probe-hints.ts";
import { AREA_ALIAS_HINTS as AREA_ALIAS_HINTS_IMPL, observe, type Probe, probeEnvironment, readProbes, suggestPlanArea as suggestPlanAreaImpl } from "./probes.ts";
import { claimsOf, formsOf, noteCommitPrefixes, type Notes, notesText, preludeOf, stemOf } from "./record.ts";
import { extractStaticRepoCalls, globBaseDir, resolveLocalTsClosure } from "./repo.ts";
import { RESEARCH } from "./research.ts";

export interface PendingAssertion {
  readonly actual: string;
  readonly expected: boolean | string;
  readonly hint?: string | undefined;
  readonly kind: "behavior" | "feature";
  readonly subject: string;
}

export interface PlanReport {
  readonly atRiskErrors?: readonly string[] | undefined;
  readonly complete: boolean;
  readonly pending: readonly PendingAssertion[];
  readonly quoteErrors: readonly string[];
  readonly satisfied: readonly PlanAssertion[];
  readonly schemaErrors: readonly string[];
  readonly standingConstraints?: readonly StandingConstraint[] | undefined;
  readonly unprobed: readonly {
    readonly kind: "behavior" | "feature";
    readonly subject: string;
  }[];
}

export interface PlanEvaluationOptions {
  readonly knownRecordIds?: ReadonlySet<string> | undefined;
  readonly notePath?: string | undefined;
}

export interface CommitSummary {
  readonly hash: string;
  readonly subject: string;
}

export interface PlanScaffoldOptions {
  readonly area?: string | undefined;
  readonly behavior?: string | undefined;
  readonly friction?: boolean | undefined;
  readonly title?: string | undefined;
  readonly topic: string;
}

export interface PlanScaffold {
  readonly area: string;
  readonly behavior: string;
  readonly friction?: readonly unknown[] | undefined;
  readonly note: Notes;
  readonly probes: readonly Probe[];
  readonly topic: string;
}

export type StandingConstraint = PlanStandingConstraint;

type NewNoteFlag = (typeof NEW_NOTE_FLAGS)[number];

export type PlanAssertion = PlanAssertionImpl;

export type LocatedProbe = PlanLocatedProbe;

export type AtRiskMode = PlanAtRiskMode;

export const collectStandingConstraintsByProbeKey = collectStandingConstraintsFromNotes;

const RULES_PATH = join(import.meta.dirname, "plan-rules.json");

const FRAME_PATH = join(import.meta.dirname, "../../../history/research/steps/01-frame.src.json");

const RECORD_CORE_PATH = join(import.meta.dirname, "../../../history/core.json");

let cachedFrameSchemaForms: readonly unknown[] | undefined;

let cachedRecordSchemaForms: readonly unknown[] | undefined;

let cachedRecordCoreForms: readonly unknown[] | undefined;

let cachedRecordCoreDatabase: LogicDatabase | undefined;

export const PROBE_BUILTIN_CHEATSHEET = PROBE_BUILTIN_CHEATSHEET_IMPL;

export const PROBE_ALIAS_SUGGESTIONS = PROBE_ALIAS_SUGGESTIONS_IMPL;

export const probeFailureHint = probeFailureHintImpl;

export const AREA_ALIAS_HINTS = AREA_ALIAS_HINTS_IMPL;

export const suggestPlanArea = suggestPlanAreaImpl;

const STRING_ARG_OPS = new Set(["repo/includes-normalized?", "repo/includes-tokens?", "string/endsWith", "string/includes", "string/indexOf", "string/matches?", "string/replace", "string/replaceAll", "string/split", "string/startsWith"]);

const CONVENTIONAL_FEAT_FIX_RE = /^(feat|fix)(?:\([^)]+\))?!?:/;

const TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

const WORD_RE = /^[A-Za-z0-9_-]+$/;

const NEW_NOTE_FLAGS = ["area", "behavior", "title"] as const;

export const extractAssertions = extractAssertionsImpl;

export const resolveActiveProbeExpectations = resolveActiveProbeExpectationsImpl;

export const parseAtRiskArgs = parseAtRiskArgsImpl;

const schemaAndDefineFormsFrom = (filePath: string): readonly unknown[] => {
  const forms = ((JSON.parse(readFileSync(filePath, "utf8")) as unknown[])).slice(1);
  return forms.filter(((form) => Array.isArray(form) && ((form[0] === "define") || (form[0] === "schema"))));
};

const frameSchemaForms = (): readonly unknown[] => {
  if (cachedFrameSchemaForms === undefined) {
    cachedFrameSchemaForms = schemaAndDefineFormsFrom(FRAME_PATH);
  }
  return cachedFrameSchemaForms;
};

const recordSchemaForms = (): readonly unknown[] => {
  if (cachedRecordSchemaForms === undefined) {
    cachedRecordSchemaForms = schemaAndDefineFormsFrom(RECORD_CORE_PATH);
  }
  return cachedRecordSchemaForms;
};

const recordCoreForms = (): readonly unknown[] => {
  if (cachedRecordCoreForms === undefined) {
    cachedRecordCoreForms = formsOf((JSON.parse(readFileSync(RECORD_CORE_PATH, "utf8")) as unknown));
  }
  return cachedRecordCoreForms;
};

const withoutInvariants = (forms: readonly unknown[]): readonly unknown[] =>
  forms.filter(((form) => !((Array.isArray(form) && (form[0] === "invariant")))));

const getRecordCoreDatabase = (): Effect.Effect<LogicDatabase, unknown> =>
  Effect.gen(function* () {
  if (cachedRecordCoreDatabase !== undefined) {
    return cachedRecordCoreDatabase;
  }
  const db = new LogicDatabase();
  const program = ["begin", ...(withoutInvariants(preludeOf())), ...(withoutInvariants(recordCoreForms()))];
  yield* run((program as never), stdlib, { "database": db });
  cachedRecordCoreDatabase = db;
  return db;
});

const recordNotesKeys = (): readonly string[] => {
  for (const form of recordSchemaForms()) {
    if (!(Array.isArray(form)) || (form[0] !== "schema")) {
      continue;
    }
    for (let i = 1; (i + 1) < form.length; i += 2) {
      if ((form[i] === "Notes") && isRecord(form[(i + 1)])) {
        return Object.keys((form[(i + 1)] as Record<string, unknown>));
      }
    }
  }
  return [];
};

export const formatNotesSchemaError = (notes: unknown): string => {
  const allowed = recordNotesKeys();
  const allowedSet = new Set(allowed);
  const unexpected = isRecord(notes) ? (Object.keys(notes)).filter(((key) => !(allowedSet.has(key)))) : [];
  const extraDetail = unexpected.length > 0 ? `unexpected field(s): ${(unexpected.map(((k) => JSON.stringify(k)))).join(", ")}; ` : "";
  return `note does not fit Notes schema in history/core.json (${extraDetail}allowed Notes fields: ${allowed.join(", ")}; scaffold a valid note with \`bun run history new-note <topic>\`)`;
};

const quoted = (value: unknown) =>
  ["quote", value];

const frameEnumValues = (schemaName: "Area" | "FeatureKind"): string[] => {
  for (const form of frameSchemaForms()) {
    if (!(Array.isArray(form)) || (form[0] !== "schema")) {
      continue;
    }
    for (let i = 1; (i + 1) < form.length; i += 2) {
      if ((form[i] === schemaName) && Array.isArray(form[(i + 1)])) {
        const union = form[(i + 1)] as unknown[];
        return ((union.slice(1)).filter(((item) => (Array.isArray(item) && (item[0] === "quote")) && ((typeof item[1]) === "string")))).map(((item) => ((item as readonly [string, string]))[1]));
      }
    }
  }
  return [];
};

export const formatSaysSchemaHint = (says: unknown): string => {
  if (isRecord(says)) {
    if ("rule" in says) {
      return "expected shape: {\"rule\": \"<word>\", \"holds\": true, \"statement\": \"<text>\", \"area\": \"<Area>\", \"predicts\": [{\"behavior\": \"<word>\", \"is\": \"<word>\"}]}";
    }
    if ("behavior" in says) {
      return "expected shape: {\"behavior\": \"<word>\", \"is\": \"<word>\", \"area\": \"<Area>\"}";
    }
    if ("feature" in says) {
      return "expected shape: {\"feature\": \"<word>\", \"kind\": \"<FeatureKind>\", \"present\": true}";
    }
    if ("decision" in says) {
      return "expected shape: {\"decision\": \"<word>\", \"chose\": \"<word>\", \"area\": \"<Area>\", \"over\": [\"<word>\"], \"because\": \"<text>\"}";
    }
    if ("measured" in says) {
      return "expected shape: {\"measured\": \"<word>\", \"after\": 0, \"area\": \"<Area>\", \"before\": 0}";
    }
  }
  return "expected shape: one of {\"rule\", \"holds\", \"statement\", \"area\"} | {\"behavior\", \"is\", \"area\"} | {\"feature\", \"kind\", \"present\"} | {\"decision\", \"chose\", \"area\"} | {\"measured\", \"after\", \"area\"}";
};

export const checkNoteQuotes = (notes: Notes): readonly string[] => {
  const text = notesText(notes);
  const errors = [] as string[];
  for (const claim of notes.claims) {
    if (claim.source !== undefined) {
      continue;
    }
    if (((typeof claim.quote) !== "string") || ((claim.quote.trim()).length === 0)) {
      errors.push("<missing or non-string claim.quote>");
      continue;
    }
    if ((text.length > 0) && !(text.includes(claim.quote))) {
      errors.push(claim.quote);
    }
  }
  return errors;
};

const expectedFactsOf = (assertions: readonly PlanAssertion[]): unknown[] =>
  assertions.map(((a) => a.kind === "behavior" ? ["expected_behavior", quoted(a.subject), quoted(a.expected)] : ["expected_feature", quoted(a.subject), a.expected]));

const factsForObservation = (probe: Probe, obs: { readonly is: string; readonly says?: unknown }): unknown[] => {
  if ("feature" in probe) {
    const actual = isRecord(obs.says) && ("present" in obs.says) ? obs.says.present : obs.is;
    return [["has_probe", quoted("feature"), quoted(probe.feature)], ["observed_feature", quoted(probe.feature), ((typeof actual) === "boolean" ? actual : quoted(actual))]];
  }
  return [["has_probe", quoted("behavior"), quoted(probe.case)], ["observed_behavior", quoted(probe.case), quoted(obs.is)]];
};

const observeNeededProbes = (neededKeys: ReadonlySet<string>, probeMap: ReadonlyMap<string, Probe>, environment: Record<string, unknown>): Effect.Effect<{
  readonly facts: readonly unknown[];
  readonly linesByKey: ReadonlyMap<string, string>;
}> =>
  Effect.gen(function* () {
  const facts = [] as unknown[];
  const linesByKey = new Map<string, string>();
  for (const key of neededKeys) {
    const probe = probeMap.get(key);
    if (probe === undefined) {
      continue;
    }
    const obs = yield* observe(probe, environment);
    linesByKey.set(key, obs.line);
    facts.push(...(factsForObservation(probe, obs)));
  }
  return { facts, linesByKey };
});

const formatProbeSchemaError = (probe: Probe, allowedAreas: readonly string[], allowedKinds: readonly string[]): string => {
  if ("feature" in probe) {
    return `feature probe "${probe.feature}" has invalid kind "${probe.kind}" (valid FeatureKind: ${allowedKinds.join(", ")})`;
  }
  const hint = suggestPlanArea(probe.area, allowedAreas);
  const hintText = hint === undefined ? "" : `did you mean "${hint}"? `;
  return `behavior probe "${probe.case}" has invalid area "${probe.area}" (${hintText}valid Area: ${allowedAreas.join(", ")})`;
};

const normalizeNotePath = (notePath?: string): string => {
  if (notePath?.startsWith("history/notes/") && notePath.endsWith(".json")) {
    return notePath;
  }
  const stem = notePath === undefined ? "plan" : (basename(notePath, ".json") || "plan");
  return `history/notes/${stem}.json`;
};

const pushKnownRecordFacts = (facts: unknown[], currentStem: string, knownRecordIds?: ReadonlySet<string>): void => {
  if (knownRecordIds === undefined) {
    return;
  }
  for (const id of knownRecordIds) {
    if (id !== currentStem) {
      facts.push(["record", quoted(id), quoted(`history/notes/${id}.json`), quoted(id)]);
    }
  }
};

const buildRecordInvariantFacts = (notes: Notes, notePath: string, knownRecordIds?: ReadonlySet<string>): {
  readonly duplicateIds: readonly string[];
  readonly facts: readonly unknown[];
} => {
  const facts = [["notes", quoted(notePath), quoted(notes)]] as unknown[];
  pushKnownRecordFacts(facts, stemOf(notePath), knownRecordIds);
  const seenClaimIds = new Set<string>();
  const seenSources = new Set<string>();
  const duplicateIds = [] as string[];
  for (const claim of claimsOf(notePath, notes)) {
    if (seenClaimIds.has(claim.id)) {
      duplicateIds.push(claim.id);
      continue;
    }
    seenClaimIds.add(claim.id);
    if (!(seenSources.has(claim.source))) {
      seenSources.add(claim.source);
      facts.push(["source", quoted(claim.source), quoted("https://example.invalid"), quoted((notes.title ?? notePath)), quoted("Lion repository"), quoted("primary"), 0]);
    }
    facts.push(["claim", quoted(claim.id), quoted(claim.source), quoted(claim.quote), quoted(claim.says)]);
    facts.push(["written_in", quoted(claim.id), quoted(notePath)]);
    for (const decisionId of claim.decisions ?? []) {
      facts.push(["follows", quoted(claim.id), quoted(decisionId)]);
    }
  }
  return { duplicateIds, facts };
};

const evaluateRecordInvariants = (notes: Notes, options?: PlanEvaluationOptions): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
  const notePath = normalizeNotePath(options?.notePath);
  const currentStem = stemOf(notePath);
  const __d1 = buildRecordInvariantFacts(notes, notePath, options?.knownRecordIds);
  const duplicateIds = __d1.duplicateIds;
  const facts = __d1.facts;
  const db = yield* getRecordCoreDatabase();
  const result = (yield* run((["assuming", ["fact", ...(facts)], { "undecided": ["query", ["and", ["undecided_record", "?id"], ["=", "?id", quoted(currentStem)]]], "unknownDecision": ["query", ["unknown_decision", "?c", "?id"]] }] as never), stdlib, { "database": db })) as {
      readonly undecided: readonly { readonly id: string }[];
      readonly unknownDecision: readonly {
        readonly c: string;
        readonly id: string;
      }[];
    };
  const errors = duplicateIds.map(((id) => `duplicate claim id "${id}" in note`));
  for (const row of result.undecided) {
    errors.push(`decision record "${row.id}" (note has a "title") violates undecided_record in history/core.json — add a decision claim: {"decision": "${row.id}", "chose": "<word>", "over": ["<word>"], "because": "<text>", "area": "<Area>"}`);
  }
  if (options?.knownRecordIds !== undefined) {
    for (const row of result.unknownDecision) {
      errors.push(`claim "${row.c}" violates unknown_decision in history/core.json: decision "${row.id}" has no matching titled note in history/notes/`);
    }
  }
  return errors;
});

const checkClaimsAndProbesSchema = (notes: Notes, probes: readonly Probe[], options?: PlanEvaluationOptions): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
  const claimChecks = notes.claims.map(((claim) => ["schema/fits?", quoted(claim.says), "Says"]));
  const probeChecks = probes.map(((probe) => "feature" in probe ? ["schema/fits?", quoted(probe.kind), "FeatureKind"] : ["schema/fits?", quoted(probe.area), "Area"]));
  const program = ["begin", ...(frameSchemaForms()), ...(recordSchemaForms()), { "claims": ["array/make", ...(claimChecks)], "note": ["schema/fits?", quoted(notes), "Notes"], "probes": ["array/make", ...(probeChecks)] }];
  const checked = (yield* run((program as never), stdlib, { "database": new LogicDatabase() })) as {
      readonly claims: readonly boolean[];
      readonly note: boolean;
      readonly probes: readonly boolean[];
    };
  const errors = [] as string[];
  if (checked.note) {
    errors.push(...((yield* evaluateRecordInvariants(notes, options))));
  } else {
    errors.push(formatNotesSchemaError(notes));
  }
  for (const __item4 of checked.claims.entries()) {
    const idx = __item4[0];
    const fits = __item4[1];
    if (!(fits)) {
      const says = notes.claims[idx]?.says;
      errors.push(`claim #${idx + 1} does not fit Says schema (${formatSaysSchemaHint(says)}): ${JSON.stringify(says)}`);
    }
  }
  const allowedKinds = frameEnumValues("FeatureKind");
  const allowedAreas = frameEnumValues("Area");
  for (const __item5 of checked.probes.entries()) {
    const idx = __item5[0];
    const fits = __item5[1];
    const probe = probes[idx];
    if (!(fits) && (probe !== undefined)) {
      errors.push(formatProbeSchemaError(probe, allowedAreas, allowedKinds));
    }
  }
  return errors;
});

const extractParamNames = (params: unknown): readonly string[] =>
  Array.isArray(params) ? params.filter(((item) => (typeof item) === "string")) : [];

const scanBindingList = (bindings: unknown, locals: ReadonlySet<string>, env: Readonly<Record<string, unknown>>, subject: string, errors: string[]): Set<string> => {
  const nextLocals = new Set(locals);
  if (!(Array.isArray(bindings))) {
    return nextLocals;
  }
  for (const pair of bindings) {
    if (Array.isArray(pair) && ((typeof pair[0]) === "string")) {
      scanUnquotedBindings(pair[1], nextLocals, env, subject, errors);
      nextLocals.add(pair[0]);
    }
  }
  return nextLocals;
};

const scanBeginForm = (stmts: readonly unknown[], locals: ReadonlySet<string>, env: Readonly<Record<string, unknown>>, subject: string, errors: string[]): void => {
  const seqLocals = new Set(locals);
  for (const stmt of stmts) {
    if ((Array.isArray(stmt) && (stmt[0] === "define")) && ((typeof stmt[1]) === "string")) {
      scanUnquotedBindings(stmt[2], seqLocals, env, subject, errors);
      seqLocals.add(stmt[1]);
    } else {
      scanUnquotedBindings(stmt, seqLocals, env, subject, errors);
    }
  }
};

const scanCallArgs = (op: unknown, args: readonly unknown[], locals: ReadonlySet<string>, env: Readonly<Record<string, unknown>>, subject: string, errors: string[]): void => {
  const checkArgs = ((typeof op) === "string") && STRING_ARG_OPS.has(op);
  for (const arg of args) {
    if ((((checkArgs && ((typeof arg) === "string")) && !(locals.has(arg))) && Object.hasOwn(env, arg)) && ((typeof env[arg]) !== "string")) {
      errors.push(`probe ${subject}: unquoted argument "${arg}" in ${op} resolves to a ${typeof env[arg]} binding in probeEnvironment; wrap it in ["quote", "${arg}"]`);
    } else {
      scanUnquotedBindings(arg, locals, env, subject, errors);
    }
  }
};

const scanCondClauses = (clauses: readonly unknown[], locals: ReadonlySet<string>, env: Readonly<Record<string, unknown>>, subject: string, errors: string[]): void => {
  for (const clause of clauses) {
    if (!(Array.isArray(clause))) {
      continue;
    }
    for (const part of clause) {
      scanUnquotedBindings(part, locals, env, subject, errors);
    }
  }
};

const scanUnquotedBindings = (expr: unknown, locals: ReadonlySet<string>, env: Readonly<Record<string, unknown>>, subject: string, errors: string[]): void => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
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
    const bodyLocals = new Set([...(locals), ...(extractParamNames(expr[1]))]);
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

export const findUnquotedProbeBindingErrors = (probes: readonly Probe[], env: Readonly<Record<string, unknown>>): readonly string[] => {
  const errors = [] as string[];
  for (const probe of probes) {
    scanUnquotedBindings(probe.program, new Set(), env, planProbeKey(probe), errors);
  }
  return errors;
};

export const findUnclaimedCommits = (commits: readonly CommitSummary[], claimedPrefixes: ReadonlySet<string>, noteTouchedCommits: ReadonlySet<string>): readonly CommitSummary[] => {
  const prefixes = ([...(claimedPrefixes)]).filter(((p) => p.length > 0));
  return commits.filter(((commit) => {
  if (!(CONVENTIONAL_FEAT_FIX_RE.test(commit.subject))) {
    return false;
  }
  if (noteTouchedCommits.has(commit.hash)) {
    return false;
  }
  return !(prefixes.some(((prefix) => commit.hash.startsWith(prefix))));
}));
};

export const formatClaimScaffold = (commit: CommitSummary): string => {
  const shortHash = commit.hash.slice(0, 7);
  const template = { "commits": [shortHash], "quote": "<copy exact sentence from note prose>", "says": { "area": "<Area>", "behavior": `<behavior-case-for-${shortHash}>`, "is": "fixed" } };
  return `${shortHash} ${commit.subject}\n${JSON.stringify(template, null, 2)}`;
};

const collectClaimedCommitPrefixes = (repository: string): Set<string> => {
  const notesDir = join(repository, "history", "notes");
  const prefixes = new Set<string>();
  if (!(existsSync(notesDir))) {
    return prefixes;
  }
  for (const file of readdirSync(notesDir)) {
    if (!(file.endsWith(".json"))) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(join(notesDir, file), "utf8")) as Partial<Notes>;
      for (const prefix of noteCommitPrefixes(parsed)) {
        prefixes.add(prefix);
      }
    } catch (_err) {

    }
  }
  return prefixes;
};

export const checkUnclaimedCommits = (repository: string, baseRef: unknown = "main"): { readonly ok: boolean; readonly text: string } => {
  const range = `${baseRef}..HEAD`;
  const logRes = spawnSync("git", ["log", "--no-merges", "--format=%H\t%s", range], { "cwd": repository, "encoding": "utf8", "env": ownEnvironment() });
  if (logRes.status !== 0) {
    return { "ok": false, "text": `Could not inspect commits in ${range}: ${logRes.stderr.trim()}` };
  }
  const commits = ((logRes.stdout.split("\n")).filter(((line) => line.length > 0))).map(((line) => {
  const tab = line.indexOf("\t");
  return { "hash": (tab === -1 ? line : line.slice(0, tab)), "subject": (tab === -1 ? "" : line.slice((tab + 1))) };
}));
  const noteLogRes = spawnSync("git", ["log", "--no-merges", "--format=%H", range, "--", "history/notes/"], { "cwd": repository, "encoding": "utf8", "env": ownEnvironment() });
  const noteTouched = new Set((noteLogRes.status === 0 ? (noteLogRes.stdout.split("\n")).filter(((line) => line.length > 0)) : []));
  const claimedPrefixes = collectClaimedCommitPrefixes(repository);
  const unclaimed = findUnclaimedCommits(commits, claimedPrefixes, noteTouched);
  if (unclaimed.length === 0) {
    return { "ok": true, "text": `0 unclaimed feat/fix commits in ${range} (${commits.length} non-merge commits checked).` };
  }
  const lines = [`Found ${unclaimed.length} unclaimed feat/fix commit(s) in ${range}. Add a grounded claim (with matching executable probe) to history/notes/:`, "", ...(unclaimed.map(formatClaimScaffold))];
  return { "ok": false, "text": lines.join("\n") };
};

export const evaluatePlan = (notes: Notes, probes: readonly Probe[], environment: Record<string, unknown> = stdlib, options?: PlanEvaluationOptions): Effect.Effect<PlanReport, unknown> =>
  Effect.gen(function* () {
  const assertions = extractAssertions(notes);
  const quoteErrors = checkNoteQuotes(notes);
  const probeMap = new Map<string, Probe>(probes.map(((probe) => [planProbeKey(probe), probe])));
  const neededKeys = new Set(assertions.map(((a) => `${a.kind}:${a.subject}`)));
  const neededProbes = [] as Probe[];
  for (const key of neededKeys) {
    const probe = probeMap.get(key);
    if (probe !== undefined) {
      neededProbes.push(probe);
    }
  }
  const schemaErrors = [...((yield* checkClaimsAndProbesSchema(notes, neededProbes, options))), ...(findUnquotedProbeBindingErrors(neededProbes, environment))];
  const observed = yield* observeNeededProbes(neededKeys, probeMap, environment);
  const facts = [...(expectedFactsOf(assertions)), ...(observed.facts)] as unknown[];
  const program = ["begin", ...(((JSON.parse(readFileSync(RULES_PATH, "utf8")) as unknown[])).slice(1)), ...((facts.length > 0 ? [["fact", ...(facts)]] : [])), { "complete": ["number/greaterThan", ["array/length", ["query", ["plan_complete"]]], 0], "pending": ["query", ["pending", "?kind", "?subject", "?expected", "?actual"]], "satisfied": ["query", ["satisfied", "?kind", "?subject", "?expected"]], "sensitivity": ["proof/sensitivity", ["plan_complete"]], "unprobed": ["query", ["unprobed", "?kind", "?subject"]], "why": ["why", ["plan_complete"]] }];
  const result = (yield* run((program as never), stdlib, { "database": new LogicDatabase() })) as {
      readonly complete: boolean;
      readonly pending: readonly Record<string, unknown>[];
      readonly satisfied: readonly Record<string, unknown>[];
      readonly sensitivity?: { readonly critical?: readonly unknown[]; readonly holds?: boolean; readonly minCutSize?: number; readonly resilient?: boolean } | undefined;
      readonly unprobed: readonly Record<string, unknown>[];
      readonly why?: unknown;
    };
  const satisfied = result.satisfied.map(((row) => ({ "expected": (row.expected as boolean | string), "kind": (row.kind as "behavior" | "feature"), "subject": String(row.subject) })));
  const pending = result.pending.map(((row) => {
  const kind = row.kind as "behavior" | "feature";
  const subject = String(row.subject);
  const actual = String(row.actual);
  const key = `${kind}:${subject}`;
  const probe = probeMap.get(key);
  const hint = probe === undefined ? undefined : probeFailureHint(probe, actual, observed.linesByKey.get(key));
  return { actual, "expected": row.expected as boolean | string, ...((hint === undefined ? {  } : { hint })), kind, subject };
}));
  const unprobed = result.unprobed.map(((row) => ({ "kind": (row.kind as "behavior" | "feature"), "subject": String(row.subject) })));
  const complete = result.complete && isPlanReportComplete(satisfied.length, pending.length, unprobed.length, quoteErrors.length, schemaErrors.length, 0);
  return { complete, pending, quoteErrors, satisfied, schemaErrors, unprobed };
});

export const resolvePlanPath = (repository: string, topicOrPath: string): string => {
  if (existsSync(topicOrPath)) {
    return topicOrPath;
  }
  const underRepo = join(repository, topicOrPath);
  if (existsSync(underRepo)) {
    return underRepo;
  }
  const stem = topicOrPath.endsWith(".json") ? topicOrPath : `${topicOrPath}.json`;
  return join(repository, "history", "notes", stem);
};

export const formatPlanReport = (topic: string, report: PlanReport): string =>
  formatPlanReportText(topic, report, { "atRisk": "[AT-RISK]", "constraint": "[CONSTRAINT]", "schema": "[SCHEMA]" });

const collectKnownRecordIds = (repository: string): ReadonlySet<string> => {
  const notesDir = join(repository, "history", "notes");
  const ids = new Set<string>();
  if (!(existsSync(notesDir))) {
    return ids;
  }
  for (const file of readdirSync(notesDir)) {
    if (!(file.endsWith(".json"))) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(join(notesDir, file), "utf8")) as Partial<Notes>;
      if (((typeof parsed.title) === "string") && (parsed.title.length > 0)) {
        ids.add(basename(file, ".json"));
      }
    } catch (_err) {

    }
  }
  return ids;
};

export const checkPlan = (repository: string, topicOrPath: string): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  Effect.gen(function* () {
  const filePath = resolvePlanPath(repository, topicOrPath);
  if (!(existsSync(filePath))) {
    return { "ok": false, "text": `Plan note not found: ${filePath}` };
  }
  const notes = JSON.parse(readFileSync(filePath, "utf8")) as Notes;
  const probes = readProbes(repository, RESEARCH);
  const env = probeEnvironment(repository);
  const relPath = ((relative(repository, filePath)).split("\\")).join("/");
  const rawReport = yield* evaluatePlan(notes, probes, env, { "knownRecordIds": collectKnownRecordIds(repository), "notePath": relPath });
  const frictionErrors = validateTopicFrictionLedger(repository, basename(filePath, ".json"), probes);
  const planProbeKeys = new Set((extractAssertions(notes)).map(((a) => `${a.kind}:${a.subject}`)));
  const standingConstraints = findPlanStandingConstraints(repository, notes, probes, planProbeKeys);
  const atRiskErrors = yield* evaluateDirectAtRiskProbes(repository, planProbeKeys, env);
  const report = finalizePlanReport(rawReport, frictionErrors, atRiskErrors, standingConstraints);
  return { "ok": report.complete, "text": formatPlanReport(topicOrPath, report) };
});

export const validPlanAreas = (): readonly string[] =>
  frameEnumValues("Area");

const matchNewNoteFlag = (arg: string, next: string | undefined): | {
      readonly consumedNext: boolean;
      readonly key: NewNoteFlag;
      readonly value: string;
    }
  | undefined => {
  for (const key of NEW_NOTE_FLAGS) {
    if ((arg === `--${key}`) && (next !== undefined)) {
      return { "consumedNext": true, key, "value": next };
    }
    const prefix = `--${key}=`;
    if (arg.startsWith(prefix)) {
      return { "consumedNext": false, key, "value": arg.slice(prefix.length) };
    }
  }
  return undefined;
};

export const parseNewNoteArgs = (argv: readonly string[]): PlanScaffoldOptions | undefined => {
  let topic: string | undefined;
  let friction = false;
  const flags = {  } as Partial<Record<NewNoteFlag, string>>;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--friction") {
      friction = true;
      continue;
    }
    const matched = matchNewNoteFlag(arg, argv[(i + 1)]);
    if (matched !== undefined) {
      flags[matched.key] = matched.value;
      if (matched.consumedNext) {
        i += 1;
      }
    } else if (!(arg.startsWith("--")) && (topic === undefined)) {
      topic = arg;
    }
  }
  return topic === undefined ? undefined : { "area": flags.area, "behavior": flags.behavior, ...((friction ? { "friction": true } : {  })), "title": flags.title, topic };
};

export const buildPlanScaffold = (options: PlanScaffoldOptions): | { readonly ok: true; readonly scaffold: PlanScaffold }
  | { readonly error: string; readonly ok: false } => {
  const topic = options.topic.trim();
  if (!(TOPIC_SLUG_RE.test(topic))) {
    return { "error": `Invalid topic ${JSON.stringify(options.topic)}: expected lowercase slug matching ${TOPIC_SLUG_RE.source}`, "ok": false };
  }
  const areas = validPlanAreas();
  const area = ((options.area ?? "record")).trim();
  if (!(areas.includes(area))) {
    const hint = suggestPlanArea(area, areas);
    const hintText = hint === undefined ? "" : ` Did you mean ${JSON.stringify(hint)}?`;
    return { "error": `Invalid area ${JSON.stringify(area)}.${hintText} Valid Area values from 01-frame.src.json: ${areas.join(", ")}`, "ok": false };
  }
  const behavior = ((options.behavior ?? `${topic}-ready`)).trim();
  if (!(WORD_RE.test(behavior))) {
    return { "error": `Invalid behavior ${JSON.stringify(behavior)}: expected a single word without spaces`, "ok": false };
  }
  const title = ((options.title ?? `Implement ${topic}`)).trim();
  const quoteText = `implement ${behavior} for ${topic}`;
  const note = { "alternatives": [{ "option": `Leave ${topic} unchanged`, "rejected": `Does not satisfy ${behavior}.` }], "claims": [{ "quote": quoteText, "says": { area, "because": `${topic} requires verified ${behavior} behavior`, "chose": behavior, "decision": `${topic}-design`, "over": [`skip-${topic}`] } }, { "quote": quoteText, "says": { area, "holds": true, "predicts": [{ behavior, "is": "supported" }], "rule": `${topic}-invariant`, "statement": `The ${topic} change satisfies ${behavior}` } }, { "quote": quoteText, "says": { area, behavior, "is": "supported" } }], "consequences": `Verifies ${behavior} via an executable probe in history/research/probes/${topic}.json.`, "context": `Plan for ${topic} (area: ${area}). Replace this context with the concrete problem statement.`, "decision": `We will ${quoteText} and verify it with property-based tests and Lion probes.`, title };
  const probes = [{ area, "case": behavior, "program": ["cond", [["=", 1, 2], ["quote", "supported"]], ["else", ["quote", "missing"]]] }];
  const friction = options.friction === true ? ["begin", ["fact", ["friction_lesson", topic, "agent", area, "promoted", `history/notes/${topic}.json`, `probe:${behavior}`]]] : undefined;
  return { "ok": true, "scaffold": { area, behavior, ...((friction === undefined ? {  } : { friction })), note, probes, topic } };
};

export const writePlanScaffold = (repository: string, options: PlanScaffoldOptions): { readonly ok: boolean; readonly text: string } => {
  const built = buildPlanScaffold(options);
  return built.ok ? writePlanScaffoldFiles(repository, built.scaffold, PROBE_BUILTIN_CHEATSHEET) : { "ok": false, "text": built.error };
};

const collectPolicyFiles = (repository: string): string[] => {
  const files = [] as string[];
  const legacyPath = join(repository, "policy/repo-invariants.json");
  if (existsSync(legacyPath)) {
    files.push(legacyPath);
  }
  const dirPath = join(repository, "policy/invariants");
  if (existsSync(dirPath)) {
    for (const entry of readdirSync(dirPath, { "withFileTypes": true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        files.push(join(dirPath, entry.name));
      }
    }
  }
  return files;
};

export const validateTopicFrictionLedger = (repository: string, topic: string, probes: readonly Probe[]): readonly string[] =>
  validateTopicFrictionLedgerWithPolicyFiles(repository, topic, probes, collectPolicyFiles(repository));

export const probePathsOf = (program: unknown, commands: Readonly<Record<string, { readonly cwd?: string }>> = {  }, repository?: string): readonly string[] => {
  const found = new Set<string>();
  for (const call of extractStaticRepoCalls(program)) {
    found.add((call.arg === undefined ? "." : (call.op === "repo/run" ? (commands[call.arg]?.cwd ?? ".") : (call.op === "repo/files" ? globBaseDir(call.arg) : call.arg))));
    if (((repository !== undefined) && (call.arg !== undefined)) && ((call.op === "repo/read-closure") || (call.op === "repo/exports"))) {
      for (const dep of resolveLocalTsClosure(repository, call.arg)) {
        found.add(dep);
      }
    }
  }
  return ([...(found)]).sort();
};

export const findAtRiskProbes = (probes: readonly LocatedProbe[], changedFiles: readonly string[], commands: Readonly<Record<string, { readonly cwd?: string }>> = {  }, repository?: string): readonly LocatedProbe[] =>
  findAtRiskProbesWith(probes, changedFiles, probePathsOf, commands, repository);

export const findDirectAtRiskProbes = (probes: readonly LocatedProbe[], changedFiles: readonly string[], excludeKeys?: ReadonlySet<string>, repository?: string): readonly LocatedProbe[] =>
  findDirectAtRiskProbesWith(probes, changedFiles, probePathsOf, excludeKeys, repository);

const evaluateDirectAtRiskProbes = (repository: string, excludeKeys: ReadonlySet<string>, env: Record<string, unknown>): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
  const changed = gitChangedForMode(repository, { "kind": "ref", "ref": "HEAD" });
  const direct = findDirectAtRiskProbes(readLocatedProbes(repository), changed, excludeKeys, repository);
  return yield* (evaluateLocatedAtRiskProbes(repository, direct, env, formatAtRiskMismatch("", " (update probe if refactored intentionally, or fix regression)"))).pipe(Effect.orDie);
});

export const planTargetPathsOf = (notes: Notes, probes: readonly Probe[]): readonly string[] =>
  collectTargetPathsFromProbes(new Set((extractAssertions(notes)).map(((a) => `${a.kind}:${a.subject}`))), probes, planProbeKey, probePathsOf);

const findPlanStandingConstraints = (repository: string, notes: Notes, probes: readonly Probe[], planProbeKeys: ReadonlySet<string>): readonly StandingConstraint[] => {
  const targets = planTargetPathsOf(notes, probes);
  if (targets.length === 0) {
    return [];
  }
  return buildStandingConstraints({ "directProbes": findDirectAtRiskProbes(readLocatedProbes(repository), targets, planProbeKeys, repository), "keyOf": planProbeKey, "pathsOf": ((program) => probePathsOf(program, {  }, repository)), repository, targets });
};

export const checkAtRiskProbes = (repository: string, refOrMode: string | AtRiskMode = "HEAD"): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  checkAtRiskProbesWith(repository, probePathsOf, refOrMode);
