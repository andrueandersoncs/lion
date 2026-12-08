// Generated from specs/history/plan.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Evaluates a plan reified as a Lion decision note (`history/notes/<topic>.json`) and its executable probes (`history/research/probes/*.json`). A plan's claims declare expected behaviors, features, and rule predictions. Running `bun run history plan <topic>` validates every claim and referenced probe against `history/research/steps/01-frame.src.json` (`Says`, `Area`, `FeatureKind`), evaluates only the probes referenced by that plan, loads expected vs observed facts into a Lion `LogicDatabase` with `plan-rules.json`, and derives `satisfied`, `pending`, `unprobed`, and `plan_complete`. When `plan_complete` holds, the work is verified complete and the exact same file already serves as the decision record & changelog.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { isPlainObject as isRecord } from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { ownEnvironment } from "./git.ts";
import { buildStandingConstraints, collectStandingConstraintsByProbeKey as collectStandingConstraintsFromNotes, collectTargetPathsFromProbes, finalizePlanReport, formatPlanReportText, type StandingConstraint as PlanStandingConstraint } from "./plan-constraints.ts";
import { isPlanReportComplete } from "./plan-kernel.ts";
import { writePlanScaffoldFiles } from "./plan-scaffold-io.ts";
import { PROBE_ALIAS_SUGGESTIONS as PROBE_ALIAS_SUGGESTIONS_IMPL, PROBE_BUILTIN_CHEATSHEET as PROBE_BUILTIN_CHEATSHEET_IMPL, probeFailureHint as probeFailureHintImpl } from "./probe-hints.ts";
import { AREA_ALIAS_HINTS as AREA_ALIAS_HINTS_IMPL, observe, type Probe, probeEnvironment, readProbes, suggestPlanArea as suggestPlanAreaImpl, validateProbeFilePayload } from "./probes.ts";
import { claimsOf, formsOf, type Notes, notesText, preludeOf, stemOf } from "./record.ts";
import { extractStaticRepoCalls, globBaseDir, readCommands, resolveLocalTsClosure } from "./repo.ts";
import { RESEARCH } from "./research.ts";
import { findUnquotedProbeBindingErrors, planProbeKey, validateTopicFrictionLedger } from "./plan-friction.ts";

export { checkUnclaimedCommits, type CommitSummary, findUnclaimedCommits, findUnquotedProbeBindingErrors, formatClaimScaffold, validateTopicFrictionLedger } from "./plan-friction.ts";

export interface PlanAssertion {
  readonly expected: boolean | string;
  readonly kind: "behavior" | "feature";
  readonly subject: string;
}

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

export interface LocatedProbe {
  readonly file: string;
  readonly probe: Probe;
}

export type StandingConstraint = PlanStandingConstraint;

type NewNoteFlag = (typeof NEW_NOTE_FLAGS)[number];

export type AtRiskMode = | { readonly kind: "ref"; readonly ref: string }
  | { readonly kind: "staged" };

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

const TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

const WORD_RE = /^[A-Za-z0-9_-]+$/;

const NEW_NOTE_FLAGS = ["area", "behavior", "title"] as const;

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

export const extractAssertions = (notes: Notes): readonly PlanAssertion[] => {
  const seen = new Set<string>();
  const out = [] as PlanAssertion[];
  const push = (assertion: PlanAssertion) => {
  const key = `${assertion.kind}:${assertion.subject}:${String(assertion.expected)}`;
  if (!(seen.has(key))) {
    seen.add(key);
    out.push(assertion);
  }
};
  for (const claim of notes.claims) {
    const says = claim.says;
    if (!(isRecord(says))) {
      continue;
    }
    if (((typeof says.behavior) === "string") && ((typeof says.is) === "string")) {
      push({ "expected": says.is, "kind": "behavior", "subject": says.behavior });
    }
    if (((typeof says.feature) === "string") && ((typeof says.present) === "boolean")) {
      push({ "expected": says.present, "kind": "feature", "subject": says.feature });
    }
    if ((((typeof says.rule) === "string") && (says.holds === true)) && Array.isArray(says.predicts)) {
      for (const pred of says.predicts) {
        if ((isRecord(pred) && ((typeof pred.behavior) === "string")) && ((typeof pred.is) === "string")) {
          push({ "expected": pred.is, "kind": "behavior", "subject": pred.behavior });
        }
      }
    }
  }
  return out;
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

const containsFormHead = (expr: unknown, head: string): boolean => {
  if (Array.isArray(expr)) {
    return (expr[0] === head) || expr.some(((item) => containsFormHead(item, head)));
  }
  if (isRecord(expr)) {
    return (Object.values(expr)).some(((value) => containsFormHead(value, head)));
  }
  return false;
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

const pathMatchesChanged = (probePath: string, changedFile: string): boolean =>
  ((probePath === ".") || (changedFile === probePath)) || changedFile.startsWith(`${probePath}/`);

export const findAtRiskProbes = (probes: readonly LocatedProbe[], changedFiles: readonly string[], commands: Readonly<Record<string, { readonly cwd?: string }>> = {  }, repository?: string): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  return probes.filter(((__p0) => {
  const probe = __p0.probe;
  const paths = probePathsOf(probe.program, commands, repository);
  return paths.some(((probePath) => changedFiles.some(((changed) => pathMatchesChanged(probePath, changed)))));
}));
};

export const findDirectAtRiskProbes = (probes: readonly LocatedProbe[], changedFiles: readonly string[], excludeKeys?: ReadonlySet<string>, repository?: string): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  const changedSet = new Set(changedFiles);
  const seen = new Set<string>();
  const out = [] as LocatedProbe[];
  for (const item of probes) {
    const key = planProbeKey(item.probe);
    if ((seen.has(key) || (excludeKeys?.has(key) === true)) || containsFormHead(item.probe.program, "repo/run")) {
      continue;
    }
    const paths = probePathsOf(item.probe.program, {  }, repository);
    if (paths.some(((probePath) => (probePath !== ".") && changedSet.has(probePath)))) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

const collectRetiredRuleNames = (notesList: readonly Notes[]): ReadonlySet<string> => {
  const retired = new Set<string>();
  for (const notes of notesList) {
    for (const claim of notes.claims ?? []) {
      const says = claim.says;
      if ((isRecord(says) && ((typeof says.rule) === "string")) && (says.holds === false)) {
        retired.add(says.rule);
      }
    }
  }
  return retired;
};

const recordCandidate = (candidates: Map<string, (boolean | string)[]>, key: string, value: boolean | string): void => {
  const list = candidates.get(key);
  if (list === undefined) {
    candidates.set(key, [value]);
  } else {
    list.push(value);
  }
};

const recordSuperseded = (superseded: Map<string, Set<boolean | string>>, key: string, oldValue: boolean | string): void => {
  const set = superseded.get(key);
  if (set === undefined) {
    superseded.set(key, new Set([oldValue]));
  } else {
    set.add(oldValue);
  }
};

const collectClaimExpectations = (says: Record<string, unknown>, retiredRules: ReadonlySet<string>, candidates: Map<string, (boolean | string)[]>, superseded: Map<string, Set<boolean | string>>): void => {
  if (((typeof says.behavior) === "string") && ((typeof says.is) === "string")) {
    const key = `behavior:${says.behavior}`;
    recordCandidate(candidates, key, says.is);
    if ((typeof says.was) === "string") {
      recordSuperseded(superseded, key, says.was);
    }
    return;
  }
  if (((typeof says.feature) === "string") && ((typeof says.present) === "boolean")) {
    const key = `feature:${says.feature}`;
    recordCandidate(candidates, key, says.present);
    if ((says.present === false) && ((typeof says.replaced_by) === "string")) {
      recordSuperseded(superseded, key, true);
    }
    return;
  }
  if (((((typeof says.rule) === "string") && (says.holds === true)) && !(retiredRules.has(says.rule))) && Array.isArray(says.predicts)) {
    for (const pred of says.predicts) {
      if ((isRecord(pred) && ((typeof pred.behavior) === "string")) && ((typeof pred.is) === "string")) {
        recordCandidate(candidates, `behavior:${pred.behavior}`, pred.is);
      }
    }
  }
};

export const resolveActiveProbeExpectations = (notesList: readonly Notes[]): ReadonlyMap<string, boolean | string> => {
  const retiredRules = collectRetiredRuleNames(notesList);
  const candidates = new Map<string, (boolean | string)[]>();
  const superseded = new Map<string, Set<boolean | string>>();
  for (const notes of notesList) {
    for (const claim of notes.claims ?? []) {
      if (isRecord(claim.says)) {
        collectClaimExpectations(claim.says, retiredRules, candidates, superseded);
      }
    }
  }
  const expected = new Map<string, boolean | string>();
  for (const __item7 of candidates) {
    const key = __item7[0];
    const values = __item7[1];
    const dropped = superseded.get(key);
    const active = dropped === undefined ? values : values.filter(((value) => !(dropped.has(value))));
    const chosen = active.at(-1);
    if (chosen !== undefined) {
      expected.set(key, chosen);
    }
  }
  return expected;
};

const evaluateLocatedAtRiskProbes = (repository: string, located: readonly LocatedProbe[], env: Record<string, unknown>, formatFailure: (
    key: string,
    file: string,
    expected: boolean | string,
    actual: unknown
  ) => string): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
  if (located.length === 0) {
    return [];
  }
  const expectedMap = collectExpectedByProbeKey(repository);
  const errors = [] as string[];
  for (const __item9 of located) {
    const file = __item9.file;
    const probe = __item9.probe;
    const key = planProbeKey(probe);
    const expected = expectedMap.get(key);
    if (expected === undefined) {
      continue;
    }
    const obs = yield* observe(probe, env);
    const actual = (("feature" in probe) && isRecord(obs.says)) && ("present" in obs.says) ? obs.says.present : obs.is;
    if (actual !== expected) {
      errors.push(formatFailure(key, file, expected, actual));
    }
  }
  return errors;
});

const evaluateDirectAtRiskProbes = (repository: string, excludeKeys: ReadonlySet<string>, env: Record<string, unknown>): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
  const changed = gitChangedForMode(repository, { "kind": "ref", "ref": "HEAD" });
  const direct = findDirectAtRiskProbes(readLocatedProbes(repository), changed, excludeKeys, repository);
  return yield* (evaluateLocatedAtRiskProbes(repository, direct, env, formatAtRiskMismatch("", " (update probe if refactored intentionally, or fix regression)"))).pipe(Effect.orDie);
});

const readLocatedProbes = (repository: string): readonly LocatedProbe[] => {
  const dir = join(repository, RESEARCH, "probes");
  if (!(existsSync(dir))) {
    return [];
  }
  const out = [] as LocatedProbe[];
  for (const name of ((readdirSync(dir)).filter(((f) => f.endsWith(".json")))).sort()) {
    const entries = validateProbeFilePayload(`${RESEARCH}/probes/${name}`, (JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown));
    for (const probe of entries) {
      out.push({ "file": `history/research/probes/${name}`, probe });
    }
  }
  return out;
};

export const planTargetPathsOf = (notes: Notes, probes: readonly Probe[]): readonly string[] =>
  collectTargetPathsFromProbes(new Set((extractAssertions(notes)).map(((a) => `${a.kind}:${a.subject}`))), probes, planProbeKey, probePathsOf);

const findPlanStandingConstraints = (repository: string, notes: Notes, probes: readonly Probe[], planProbeKeys: ReadonlySet<string>): readonly StandingConstraint[] => {
  const targets = planTargetPathsOf(notes, probes);
  if (targets.length === 0) {
    return [];
  }
  return buildStandingConstraints({ "directProbes": findDirectAtRiskProbes(readLocatedProbes(repository), targets, planProbeKeys, repository), "keyOf": planProbeKey, "pathsOf": ((program) => probePathsOf(program, {  }, repository)), repository, targets });
};

const collectExpectedByProbeKey = (repository: string): ReadonlyMap<string, boolean | string> => {
  const notesDir = join(repository, "history", "notes");
  if (!(existsSync(notesDir))) {
    return new Map();
  }
  const notesList = (((readdirSync(notesDir)).filter(((f) => f.endsWith(".json")))).sort()).map(((name) => JSON.parse(readFileSync(join(notesDir, name), "utf8")) as Notes));
  return resolveActiveProbeExpectations(notesList);
};

export const parseAtRiskArgs = (args: readonly string[]): AtRiskMode =>
  args.includes("--staged") ? { "kind": "staged" } : { "kind": "ref", "ref": (args[0] ?? "HEAD") };

const runGitLines = (repository: string, args: readonly string[]): string[] => {
  const env = resolve(repository) === resolve(process.cwd()) ? process.env : ownEnvironment();
  const res = spawnSync("git", args, { "cwd": repository, "encoding": "utf8", env });
  return res.status === 0 ? ((res.stdout.split("\n")).map(((s) => s.trim()))).filter(((s) => s.length > 0)) : [];
};

const gitChangedForMode = (repository: string, mode: AtRiskMode): readonly string[] => {
  if (mode.kind === "staged") {
    return ([...(new Set(runGitLines(repository, ["diff", "--cached", "--name-only", "--diff-filter=ACMR"])))]).sort();
  }
  return ([...(new Set([...(runGitLines(repository, ["diff", "--name-only", mode.ref])), ...(runGitLines(repository, ["diff", "--cached", "--name-only"])), ...(runGitLines(repository, ["ls-files", "--others", "--exclude-standard"]))]))]).sort();
};

const normalizeAtRiskMode = (refOrMode: string | AtRiskMode): AtRiskMode =>
  (typeof refOrMode) === "string" ? { "kind": "ref", "ref": refOrMode } : refOrMode;

const formatAtRiskMismatch = (prefix: string, suffix: string) =>
  (key: string, file: string, expected: unknown, actual: unknown) => `${prefix}${key} (${file}): expected ${String(expected)}, got ${String(actual)}${suffix}`;

const evaluateAtRiskProbes = (repository: string, atRisk: readonly LocatedProbe[]): Effect.Effect<readonly string[], unknown> =>
  evaluateLocatedAtRiskProbes(repository, atRisk, probeEnvironment(repository), formatAtRiskMismatch("[AT-RISK FAIL] ", ""));

export const checkAtRiskProbes = (repository: string, refOrMode: string | AtRiskMode = "HEAD"): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  Effect.gen(function* () {
  const mode = normalizeAtRiskMode(refOrMode);
  const scopeLabel = mode.kind === "staged" ? "staged files" : `files changed since ${mode.ref}`;
  const changed = gitChangedForMode(repository, mode);
  if (changed.length === 0) {
    return { "ok": true, "text": `No ${scopeLabel}; 0 at-risk probes to check.` };
  }
  const commands = readCommands(repository, RESEARCH);
  const atRisk = findAtRiskProbes(readLocatedProbes(repository), changed, commands, repository);
  if (atRisk.length === 0) {
    return { "ok": true, "text": `${changed.length} ${scopeLabel}; 0 existing repo probes reference them.` };
  }
  const failures = yield* evaluateAtRiskProbes(repository, atRisk);
  if (failures.length === 0) {
    return { "ok": true, "text": `At-risk probe preflight PASSED (${atRisk.length} probe(s) reading ${changed.length} changed file(s) still hold).` };
  }
  return { "ok": false, "text": ([...(failures), `At-risk probe preflight FAILED (${failures.length} of ${atRisk.length} probe(s) regressed; update moved file paths or fix the regression).`]).join("\n") };
});
