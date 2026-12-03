/**
 * Evaluates a plan reified as a Lion decision note (`history/notes/<topic>.json`)
 * and its executable probes (`history/research/probes/*.json`).
 *
 * A plan's claims declare expected behaviors, features, and rule predictions.
 * Running `bun run history plan <topic>` validates every claim and referenced
 * probe against `history/research/steps/01-frame.src.json` (`Says`, `Area`,
 * `FeatureKind`), evaluates only the probes referenced by that plan, loads
 * expected vs observed facts into a Lion `LogicDatabase` with `plan-rules.json`,
 * and derives `satisfied`, `pending`, `unprobed`, and `plan_complete`. When
 * `plan_complete` holds, the work is verified complete and the exact same file
 * already serves as the decision record & changelog.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { observe, type Probe, probeEnvironment, readProbes } from "./probes.ts";
import {
  claimsOf,
  formsOf,
  type Notes,
  noteCommitPrefixes,
  notesText,
  preludeOf,
  stemOf,
} from "./record.ts";
import { globBaseDir, REPO_PATH_OPS, readCommands } from "./repo.ts";
import { RESEARCH } from "./research.ts";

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

export interface StandingConstraint {
  readonly file: string;
  readonly probeKey: string;
  readonly rule?: string | undefined;
  readonly statement?: string | undefined;
  readonly targetPaths: readonly string[];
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

const RULES_PATH = join(import.meta.dirname, "plan-rules.json");
const FRAME_PATH = join(
  import.meta.dirname,
  "../../../history/research/steps/01-frame.src.json"
);
const RECORD_CORE_PATH = join(
  import.meta.dirname,
  "../../../history/core.json"
);

const planRules = (): readonly unknown[] =>
  (JSON.parse(readFileSync(RULES_PATH, "utf8")) as unknown[]).slice(1);

let cachedFrameSchemaForms: readonly unknown[] | undefined;
let cachedRecordSchemaForms: readonly unknown[] | undefined;
let cachedRecordCoreForms: readonly unknown[] | undefined;
let cachedRecordCoreDatabase: LogicDatabase | undefined;

const schemaAndDefineFormsFrom = (filePath: string): readonly unknown[] => {
  const forms = (JSON.parse(readFileSync(filePath, "utf8")) as unknown[]).slice(
    1
  );
  return forms.filter(
    (form) =>
      Array.isArray(form) && (form[0] === "define" || form[0] === "schema")
  );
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
    cachedRecordCoreForms = formsOf(
      JSON.parse(readFileSync(RECORD_CORE_PATH, "utf8")) as unknown
    );
  }
  return cachedRecordCoreForms;
};

const withoutInvariants = (forms: readonly unknown[]): readonly unknown[] =>
  forms.filter((form) => !(Array.isArray(form) && form[0] === "invariant"));

const getRecordCoreDatabase = (): Effect.Effect<LogicDatabase, unknown> =>
  Effect.gen(function* () {
    if (cachedRecordCoreDatabase !== undefined) {
      return cachedRecordCoreDatabase;
    }
    const db = new LogicDatabase();
    const program = [
      "begin",
      ...withoutInvariants(preludeOf()),
      ...withoutInvariants(recordCoreForms()),
    ];
    yield* run(program as never, stdlib, { database: db });
    cachedRecordCoreDatabase = db;
    return db;
  });

const recordNotesKeys = (): readonly string[] => {
  for (const form of recordSchemaForms()) {
    if (!Array.isArray(form) || form[0] !== "schema") {
      continue;
    }
    for (let i = 1; i + 1 < form.length; i += 2) {
      if (form[i] === "Notes" && isRecord(form[i + 1])) {
        return Object.keys(form[i + 1] as Record<string, unknown>);
      }
    }
  }
  return [];
};

/**
 * Formats an actionable error when a plan note fails the `Notes` schema from
 * `history/core.json`, highlighting unexpected top-level keys (such as `date`)
 * and listing the allowed `Notes` fields.
 */
export const formatNotesSchemaError = (notes: unknown): string => {
  const allowed = recordNotesKeys();
  const allowedSet = new Set(allowed);
  const unexpected = isRecord(notes)
    ? Object.keys(notes).filter((key) => !allowedSet.has(key))
    : [];
  const extraDetail =
    unexpected.length > 0
      ? `unexpected field(s): ${unexpected.map((k) => JSON.stringify(k)).join(", ")}; `
      : "";
  return `note does not fit Notes schema in history/core.json (${extraDetail}allowed Notes fields: ${allowed.join(", ")}; scaffold a valid note with \`bun run history new-note <topic>\`)`;
};

const quoted = (value: unknown) => ["quote", value];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const frameEnumValues = (schemaName: "Area" | "FeatureKind"): string[] => {
  for (const form of frameSchemaForms()) {
    if (!Array.isArray(form) || form[0] !== "schema") {
      continue;
    }
    for (let i = 1; i + 1 < form.length; i += 2) {
      if (form[i] === schemaName && Array.isArray(form[i + 1])) {
        const union = form[i + 1] as unknown[];
        return union
          .slice(1)
          .filter(
            (item): item is ["quote", string] =>
              Array.isArray(item) &&
              item[0] === "quote" &&
              typeof item[1] === "string"
          )
          .map((item) => item[1]);
      }
    }
  }
  return [];
};

/**
 * Formats an actionable minimal valid JSON shape hint from `01-frame.src.json`
 * for a plan claim `says` object that failed `Says` schema validation.
 */
export const formatSaysSchemaHint = (says: unknown): string => {
  if (isRecord(says)) {
    if ("rule" in says) {
      return 'expected shape: {"rule": "<word>", "holds": true, "statement": "<text>", "area": "<Area>", "predicts": [{"behavior": "<word>", "is": "<word>"}]}';
    }
    if ("behavior" in says) {
      return 'expected shape: {"behavior": "<word>", "is": "<word>", "area": "<Area>"}';
    }
    if ("feature" in says) {
      return 'expected shape: {"feature": "<word>", "kind": "<FeatureKind>", "present": true}';
    }
    if ("decision" in says) {
      return 'expected shape: {"decision": "<word>", "chose": "<word>", "area": "<Area>", "over": ["<word>"], "because": "<text>"}';
    }
    if ("measured" in says) {
      return 'expected shape: {"measured": "<word>", "after": 0, "area": "<Area>", "before": 0}';
    }
  }
  return 'expected shape: one of {"rule", "holds", "statement", "area"} | {"behavior", "is", "area"} | {"feature", "kind", "present"} | {"decision", "chose", "area"} | {"measured", "after", "area"}';
};

/** Extracts all expected behavior/feature assertions from a plan note's claims. */
export const extractAssertions = (notes: Notes): readonly PlanAssertion[] => {
  const seen = new Set<string>();
  const out: PlanAssertion[] = [];
  const push = (assertion: PlanAssertion) => {
    const key = `${assertion.kind}:${assertion.subject}:${String(assertion.expected)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(assertion);
    }
  };

  for (const claim of notes.claims) {
    const says = claim.says;
    if (!isRecord(says)) {
      continue;
    }
    if (typeof says.behavior === "string" && typeof says.is === "string") {
      push({ expected: says.is, kind: "behavior", subject: says.behavior });
    }
    if (typeof says.feature === "string" && typeof says.present === "boolean") {
      push({
        expected: says.present,
        kind: "feature",
        subject: says.feature,
      });
    }
    if (
      typeof says.rule === "string" &&
      says.holds === true &&
      Array.isArray(says.predicts)
    ) {
      for (const pred of says.predicts) {
        if (
          isRecord(pred) &&
          typeof pred.behavior === "string" &&
          typeof pred.is === "string"
        ) {
          push({ expected: pred.is, kind: "behavior", subject: pred.behavior });
        }
      }
    }
  }
  return out;
};

/** Checks that every claim without an explicit external source quotes the note's prose. */
export const checkNoteQuotes = (notes: Notes): readonly string[] => {
  const text = notesText(notes);
  if (text.length === 0) {
    return [];
  }
  const errors: string[] = [];
  for (const claim of notes.claims) {
    if (claim.source === undefined && !text.includes(claim.quote)) {
      errors.push(claim.quote);
    }
  }
  return errors;
};

const probeKey = (probe: Probe): string =>
  "feature" in probe ? `feature:${probe.feature}` : `behavior:${probe.case}`;

const expectedFactsOf = (assertions: readonly PlanAssertion[]): unknown[] =>
  assertions.map((a) =>
    a.kind === "behavior"
      ? ["expected_behavior", quoted(a.subject), quoted(a.expected)]
      : ["expected_feature", quoted(a.subject), a.expected]
  );

const factsForObservation = (
  probe: Probe,
  obs: { readonly is: string; readonly says?: unknown }
): unknown[] => {
  if ("feature" in probe) {
    const actual =
      isRecord(obs.says) && "present" in obs.says ? obs.says.present : obs.is;
    return [
      ["has_probe", quoted("feature"), quoted(probe.feature)],
      [
        "observed_feature",
        quoted(probe.feature),
        typeof actual === "boolean" ? actual : quoted(actual),
      ],
    ];
  }
  return [
    ["has_probe", quoted("behavior"), quoted(probe.case)],
    ["observed_behavior", quoted(probe.case), quoted(obs.is)],
  ];
};

const containsFormHead = (expr: unknown, head: string): boolean => {
  if (Array.isArray(expr)) {
    return (
      expr[0] === head || expr.some((item) => containsFormHead(item, head))
    );
  }
  if (isRecord(expr)) {
    return Object.values(expr).some((value) => containsFormHead(value, head));
  }
  return false;
};

/** Canonical probe builtins printed by `history new-note` and on unbound-name probe errors. */
export const PROBE_BUILTIN_CHEATSHEET =
  'Probe builtins: repo/exports, repo/read, repo/json, repo/files, repo/includes-normalized?, repo/includes-tokens?, string/includes, string/indexOf, string/split, array/at, array/includes?, array/length, number/greaterThan, number/lessThan, value/equals?, variadic ["and", ...] / ["or", ...] (boolean/and & boolean/or are binary), boolean/not';

/** Common Scheme/kebab-case probe operator mistakes mapped to canonical Lion stdlib names. */
export const PROBE_ALIAS_SUGGESTIONS: Readonly<Record<string, string>> = {
  "<": "number/lessThan",
  "<=": "number/lessThanOrEqualTo",
  ">": "number/greaterThan",
  ">=": "number/greaterThanOrEqualTo",
  "array/get": "array/at",
  "number/<": "number/lessThan",
  "number/<=": "number/lessThanOrEqualTo",
  "number/>": "number/greaterThan",
  "number/>=": "number/greaterThanOrEqualTo",
  "number/greater-than": "number/greaterThan",
  "number/less-than": "number/lessThan",
  "repo/list": "repo/files",
  "string/index-of": "string/indexOf",
  "value/equals": "value/equals?",
};

const firstAliasInValues = (
  values: readonly unknown[]
): readonly [mistake: string, replacement: string] | undefined => {
  for (const value of values) {
    const nested = findProbeAliasMistake(value);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
};

const findProbeAliasMistake = (
  expr: unknown
): readonly [mistake: string, replacement: string] | undefined => {
  if (Array.isArray(expr)) {
    const head = expr[0];
    if (expr.length === 0 || head === "quote") {
      return undefined;
    }
    const replacement =
      typeof head === "string" && Object.hasOwn(PROBE_ALIAS_SUGGESTIONS, head)
        ? PROBE_ALIAS_SUGGESTIONS[head]
        : undefined;
    return replacement === undefined
      ? firstAliasInValues(expr.slice(1))
      : [head as string, replacement];
  }
  return isRecord(expr) ? firstAliasInValues(Object.values(expr)) : undefined;
};

/**
 * Formats an actionable diagnostic hint for a pending plan probe:
 * - When a probe throws (`actual === "error"`), surfaces the observed error line
 *   enriched with concrete Lion stdlib rewrite hints for binary boolean arity,
 *   common Scheme/kebab-case operator mistakes, or the builtin cheatsheet.
 * - When a failing file-reading probe uses `string/matches?`, reminds the author
 *   to prefer `string/includes` for literal substring checks on files.
 */
export const probeFailureHint = (
  probe: Probe,
  actual: string,
  observedLine?: string
): string | undefined => {
  if (
    actual === "error" &&
    observedLine !== undefined &&
    observedLine.length > 0
  ) {
    if (
      observedLine.includes('"boolean/and" takes 2 arguments') ||
      observedLine.includes('"boolean/or" takes 2 arguments')
    ) {
      return `${observedLine} — boolean/and and boolean/or are binary; use variadic special form ["and", ...] or ["or", ...]`;
    }
    const alias = findProbeAliasMistake(probe.program);
    if (alias !== undefined) {
      return `${observedLine} — did you mean "${alias[1]}" instead of "${alias[0]}"?`;
    }
    if (
      observedLine.includes("is not a call") ||
      observedLine.includes("Nothing is bound to")
    ) {
      return `${observedLine} — ${PROBE_BUILTIN_CHEATSHEET}`;
    }
    return observedLine;
  }
  if (
    containsFormHead(probe.program, "repo/read") &&
    containsFormHead(probe.program, "string/matches?")
  ) {
    return 'prefer ["string/includes", text, literal] for literal substring checks on files (string/matches? uses regex syntax)';
  }
  return undefined;
};

const observeNeededProbes = (
  neededKeys: ReadonlySet<string>,
  probeMap: ReadonlyMap<string, Probe>,
  environment: Record<string, unknown>
): Effect.Effect<{
  readonly facts: readonly unknown[];
  readonly linesByKey: ReadonlyMap<string, string>;
}> =>
  Effect.gen(function* () {
    const facts: unknown[] = [];
    const linesByKey = new Map<string, string>();
    for (const key of neededKeys) {
      const probe = probeMap.get(key);
      if (probe === undefined) {
        continue;
      }
      const obs = yield* observe(probe, environment);
      linesByKey.set(key, obs.line);
      facts.push(...factsForObservation(probe, obs));
    }
    return { facts, linesByKey };
  });

const formatProbeSchemaError = (
  probe: Probe,
  allowedAreas: readonly string[],
  allowedKinds: readonly string[]
): string =>
  "feature" in probe
    ? `feature probe "${probe.feature}" has invalid kind "${probe.kind}" (valid FeatureKind: ${allowedKinds.join(", ")})`
    : `behavior probe "${probe.case}" has invalid area "${probe.area}" (valid Area: ${allowedAreas.join(", ")})`;

export interface PlanEvaluationOptions {
  readonly knownRecordIds?: ReadonlySet<string> | undefined;
  readonly notePath?: string | undefined;
}

const normalizeNotePath = (notePath?: string): string => {
  if (notePath?.startsWith("history/notes/") && notePath.endsWith(".json")) {
    return notePath;
  }
  const stem =
    notePath === undefined ? "plan" : basename(notePath, ".json") || "plan";
  return `history/notes/${stem}.json`;
};

const pushKnownRecordFacts = (
  facts: unknown[],
  currentStem: string,
  knownRecordIds?: ReadonlySet<string>
): void => {
  if (knownRecordIds === undefined) {
    return;
  }
  for (const id of knownRecordIds) {
    if (id !== currentStem) {
      facts.push([
        "record",
        quoted(id),
        quoted(`history/notes/${id}.json`),
        quoted(id),
      ]);
    }
  }
};

const buildRecordInvariantFacts = (
  notes: Notes,
  notePath: string,
  knownRecordIds?: ReadonlySet<string>
): {
  readonly duplicateIds: readonly string[];
  readonly facts: readonly unknown[];
} => {
  const facts: unknown[] = [["notes", quoted(notePath), quoted(notes)]];
  pushKnownRecordFacts(facts, stemOf(notePath), knownRecordIds);
  const seenClaimIds = new Set<string>();
  const seenSources = new Set<string>();
  const duplicateIds: string[] = [];
  for (const claim of claimsOf(notePath, notes)) {
    if (seenClaimIds.has(claim.id)) {
      duplicateIds.push(claim.id);
      continue;
    }
    seenClaimIds.add(claim.id);
    if (!seenSources.has(claim.source)) {
      seenSources.add(claim.source);
      facts.push([
        "source",
        quoted(claim.source),
        quoted("https://example.invalid"),
        quoted(notes.title ?? notePath),
        quoted("Lion repository"),
        quoted("primary"),
        0,
      ]);
    }
    facts.push([
      "claim",
      quoted(claim.id),
      quoted(claim.source),
      quoted(claim.quote),
      quoted(claim.says),
    ]);
    facts.push(["written_in", quoted(claim.id), quoted(notePath)]);
    for (const decisionId of claim.decisions ?? []) {
      facts.push(["follows", quoted(claim.id), quoted(decisionId)]);
    }
  }
  return { duplicateIds, facts };
};

const evaluateRecordInvariants = (
  notes: Notes,
  options?: PlanEvaluationOptions
): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
    const notePath = normalizeNotePath(options?.notePath);
    const currentStem = stemOf(notePath);
    const { duplicateIds, facts } = buildRecordInvariantFacts(
      notes,
      notePath,
      options?.knownRecordIds
    );
    const db = yield* getRecordCoreDatabase();
    const result = (yield* run(
      [
        "assuming",
        ["fact", ...facts],
        {
          undecided: [
            "query",
            [
              "and",
              ["undecided_record", "?id"],
              ["=", "?id", quoted(currentStem)],
            ],
          ],
          unknownDecision: ["query", ["unknown_decision", "?c", "?id"]],
        },
      ] as never,
      stdlib,
      { database: db }
    )) as {
      readonly undecided: readonly { readonly id: string }[];
      readonly unknownDecision: readonly {
        readonly c: string;
        readonly id: string;
      }[];
    };

    const errors: string[] = duplicateIds.map(
      (id) => `duplicate claim id "${id}" in note`
    );
    for (const row of result.undecided) {
      errors.push(
        `decision record "${row.id}" (note has a "title") violates undecided_record in history/core.json — add a decision claim: {"decision": "${row.id}", "chose": "<word>", "over": ["<word>"], "because": "<text>", "area": "<Area>"}`
      );
    }
    if (options?.knownRecordIds !== undefined) {
      for (const row of result.unknownDecision) {
        errors.push(
          `claim "${row.c}" violates unknown_decision in history/core.json: decision "${row.id}" has no matching titled note in history/notes/`
        );
      }
    }
    return errors;
  });

const checkClaimsAndProbesSchema = (
  notes: Notes,
  probes: readonly Probe[],
  options?: PlanEvaluationOptions
): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
    const claimChecks = notes.claims.map((claim) => [
      "schema/fits?",
      quoted(claim.says),
      "Says",
    ]);
    const probeChecks = probes.map((probe) =>
      "feature" in probe
        ? ["schema/fits?", quoted(probe.kind), "FeatureKind"]
        : ["schema/fits?", quoted(probe.area), "Area"]
    );
    const program = [
      "begin",
      ...frameSchemaForms(),
      ...recordSchemaForms(),
      {
        claims: ["array/make", ...claimChecks],
        note: ["schema/fits?", quoted(notes), "Notes"],
        probes: ["array/make", ...probeChecks],
      },
    ];
    const checked = (yield* run(program as never, stdlib, {
      database: new LogicDatabase(),
    })) as {
      readonly claims: readonly boolean[];
      readonly note: boolean;
      readonly probes: readonly boolean[];
    };

    const errors: string[] = [];
    if (checked.note) {
      errors.push(...(yield* evaluateRecordInvariants(notes, options)));
    } else {
      errors.push(formatNotesSchemaError(notes));
    }
    for (const [idx, fits] of checked.claims.entries()) {
      if (!fits) {
        const says = notes.claims[idx]?.says;
        errors.push(
          `claim #${idx + 1} does not fit Says schema (${formatSaysSchemaHint(says)}): ${JSON.stringify(says)}`
        );
      }
    }
    const allowedKinds = frameEnumValues("FeatureKind");
    const allowedAreas = frameEnumValues("Area");
    for (const [idx, fits] of checked.probes.entries()) {
      const probe = probes[idx];
      if (!fits && probe !== undefined) {
        errors.push(formatProbeSchemaError(probe, allowedAreas, allowedKinds));
      }
    }
    return errors;
  });

const STRING_ARG_OPS = new Set([
  "repo/includes-normalized?",
  "repo/includes-tokens?",
  "string/endsWith",
  "string/includes",
  "string/startsWith",
]);

const probeSubjectLabel = (probe: Probe): string =>
  "feature" in probe ? `feature:${probe.feature}` : `behavior:${probe.case}`;

const extractParamNames = (params: unknown): readonly string[] =>
  Array.isArray(params)
    ? params.filter((item): item is string => typeof item === "string")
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
  if (op === "lambda") {
    const bodyLocals = new Set([...locals, ...extractParamNames(expr[1])]);
    for (const form of expr.slice(2)) {
      scanUnquotedBindings(form, bodyLocals, env, subject, errors);
    }
    return;
  }
  scanCallArgs(op, expr.slice(1), locals, env, subject, errors);
};

/**
 * Flags unquoted string arguments inside string-expecting probe calls that
 * collide with non-string bindings in `env` (such as `repo/includes-normalized?`
 * or stdlib functions) unless shadowed by a local `define`, `let`, or `lambda`.
 */
export const findUnquotedProbeBindingErrors = (
  probes: readonly Probe[],
  env: Readonly<Record<string, unknown>>
): readonly string[] => {
  const errors: string[] = [];
  for (const probe of probes) {
    scanUnquotedBindings(
      probe.program,
      new Set(),
      env,
      probeSubjectLabel(probe),
      errors
    );
  }
  return errors;
};

export interface CommitSummary {
  readonly hash: string;
  readonly subject: string;
}

const CONVENTIONAL_FEAT_FIX_RE = /^(feat|fix)(?:\([^)]+\))?!?:/;

/**
 * Returns `feat:` and `fix:` commits not covered by any explicit claim `commits`
 * prefix or by a commit that added/updated a `history/notes/*.json` file.
 */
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

/** Formats a grounded (non-vacuous) claim scaffold for an unclaimed commit. */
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
    } catch {
      // Ignore malformed draft notes; history check reports them separately.
    }
  }
  return prefixes;
};

/** Fast branch-local check for unclaimed `feat:` / `fix:` commits since `baseRef`. */
export const checkUnclaimedCommits = (
  repository: string,
  baseRef = "main"
): { readonly ok: boolean; readonly text: string } => {
  const range = `${baseRef}..HEAD`;
  const logRes = spawnSync(
    "git",
    ["log", "--no-merges", "--format=%H\t%s", range],
    { cwd: repository, encoding: "utf8" }
  );
  if (logRes.status !== 0) {
    return {
      ok: false,
      text: `Could not inspect commits in ${range}: ${logRes.stderr.trim()}`,
    };
  }
  const commits: CommitSummary[] = logRes.stdout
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
    { cwd: repository, encoding: "utf8" }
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

/**
 * Evaluates a plan note against the given probes and Lion environment using
 * `plan-rules.json` inside a fresh `LogicDatabase`.
 */
export const evaluatePlan = (
  notes: Notes,
  probes: readonly Probe[],
  environment: Record<string, unknown> = stdlib,
  options?: PlanEvaluationOptions
): Effect.Effect<PlanReport, unknown> =>
  Effect.gen(function* () {
    const assertions = extractAssertions(notes);
    const quoteErrors = checkNoteQuotes(notes);
    const probeMap = new Map<string, Probe>(
      probes.map((probe) => [probeKey(probe), probe])
    );
    const neededKeys = new Set(assertions.map((a) => `${a.kind}:${a.subject}`));
    const neededProbes: Probe[] = [];
    for (const key of neededKeys) {
      const probe = probeMap.get(key);
      if (probe !== undefined) {
        neededProbes.push(probe);
      }
    }
    const schemaErrors = [
      ...(yield* checkClaimsAndProbesSchema(notes, neededProbes, options)),
      ...findUnquotedProbeBindingErrors(neededProbes, environment),
    ];
    const observed = yield* observeNeededProbes(
      neededKeys,
      probeMap,
      environment
    );
    const facts = [...expectedFactsOf(assertions), ...observed.facts];
    const program = [
      "begin",
      ...planRules(),
      ...(facts.length > 0 ? [["fact", ...facts]] : []),
      {
        complete: [
          "number/greaterThan",
          ["array/length", ["query", ["plan_complete"]]],
          0,
        ],
        pending: [
          "query",
          ["pending", "?kind", "?subject", "?expected", "?actual"],
        ],
        satisfied: ["query", ["satisfied", "?kind", "?subject", "?expected"]],
        unprobed: ["query", ["unprobed", "?kind", "?subject"]],
      },
    ];

    const result = (yield* run(program as never, stdlib, {
      database: new LogicDatabase(),
    })) as {
      readonly complete: boolean;
      readonly pending: readonly Record<string, unknown>[];
      readonly satisfied: readonly Record<string, unknown>[];
      readonly unprobed: readonly Record<string, unknown>[];
    };

    const satisfied: PlanAssertion[] = result.satisfied.map((row) => ({
      expected: row.expected as boolean | string,
      kind: row.kind as "behavior" | "feature",
      subject: String(row.subject),
    }));
    const pending: PendingAssertion[] = result.pending.map((row) => {
      const kind = row.kind as "behavior" | "feature";
      const subject = String(row.subject);
      const actual = String(row.actual);
      const key = `${kind}:${subject}`;
      const probe = probeMap.get(key);
      const hint =
        probe === undefined
          ? undefined
          : probeFailureHint(probe, actual, observed.linesByKey.get(key));
      return {
        actual,
        expected: row.expected as boolean | string,
        ...(hint === undefined ? {} : { hint }),
        kind,
        subject,
      };
    });
    const unprobed = result.unprobed.map((row) => ({
      kind: row.kind as "behavior" | "feature",
      subject: String(row.subject),
    }));

    return {
      complete:
        result.complete &&
        quoteErrors.length === 0 &&
        schemaErrors.length === 0,
      pending,
      quoteErrors,
      satisfied,
      schemaErrors,
      unprobed,
    };
  });

/** Resolves a plan topic or file path under the repository. */
export const resolvePlanPath = (
  repository: string,
  topicOrPath: string
): string => {
  if (existsSync(topicOrPath)) {
    return topicOrPath;
  }
  const underRepo = join(repository, topicOrPath);
  if (existsSync(underRepo)) {
    return underRepo;
  }
  const stem = topicOrPath.endsWith(".json")
    ? topicOrPath
    : `${topicOrPath}.json`;
  return join(repository, "history", "notes", stem);
};

const formatStandingConstraintLines = (
  report: PlanReport
): readonly string[] => {
  const standingConstraints = report.standingConstraints ?? [];
  if (standingConstraints.length === 0) {
    return [];
  }
  if (report.complete) {
    return [
      `[CONSTRAINT] ${standingConstraints.length} standing rule(s) protect this plan's target files (0 regressions).`,
    ];
  }
  return standingConstraints.map((item) => {
    const label =
      item.rule === undefined
        ? item.probeKey
        : `${item.rule} (${item.probeKey})`;
    const detail =
      item.statement === undefined ? "" : `: ${item.statement.slice(0, 140)}`;
    return `[CONSTRAINT] ${label}${detail} [${item.targetPaths.join(", ")}]`;
  });
};

/** Formats a plan evaluation report for CLI output. */
export const formatPlanReport = (topic: string, report: PlanReport): string => {
  const lines: string[] = [];
  for (const item of report.satisfied) {
    lines.push(
      `[PASS] ${item.kind} ${item.subject} = ${String(item.expected)}`
    );
  }
  for (const item of report.pending) {
    lines.push(
      `[TODO] ${item.kind} ${item.subject}: expected ${String(item.expected)}, got ${item.actual}`
    );
    if (item.hint !== undefined) {
      lines.push(`  hint: ${item.hint}`);
    }
  }
  for (const item of report.unprobed) {
    lines.push(
      `[UNPROBED] ${item.kind} ${item.subject}: add a probe to history/research/probes/<area>.json`
    );
  }
  for (const quote of report.quoteErrors) {
    lines.push(
      `[QUOTE] claim quote not found in note prose: ${quote.slice(0, 80)}`
    );
  }
  for (const err of report.schemaErrors) {
    lines.push(`[SCHEMA] ${err}`);
  }
  const atRiskErrors = report.atRiskErrors ?? [];
  for (const err of atRiskErrors) {
    lines.push(`[AT-RISK] ${err}`);
  }
  lines.push(...formatStandingConstraintLines(report));
  const total =
    report.satisfied.length + report.pending.length + report.unprobed.length;
  const status = report.complete ? "COMPLETE" : "INCOMPLETE";
  const atRiskSummary =
    atRiskErrors.length > 0
      ? `, ${atRiskErrors.length} at-risk regressions`
      : "";
  lines.push(
    `Plan ${topic}: ${status} (${report.satisfied.length}/${total} satisfied, ${report.pending.length} pending, ${report.unprobed.length} unprobed, ${report.quoteErrors.length} quote errors, ${report.schemaErrors.length} schema errors${atRiskSummary})`
  );
  return lines.join("\n");
};

const FRICTION_SOURCES = new Set(["human", "agent"]);
const FRICTION_STATUSES = new Set(["open", "promoted", "wontfix"]);

const isSafeRelativePath = (ref: string): boolean =>
  ref.length > 0 && !ref.startsWith("/") && !ref.split("/").includes("..");

const collectPolicyFiles = (repository: string): string[] => {
  const files: string[] = [];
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
    } catch {
      // Skip malformed or unreadable policy files while scanning kinds.
    }
  }
  return kinds;
};

const extractFrictionIdsFromFile = (filePath: string): string[] => {
  try {
    const program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(program)) {
      return [];
    }
    const ids: string[] = [];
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
  } catch {
    return [];
  }
};

const readPeerFrictionIds = (
  repository: string,
  excludePath: string
): Set<string> => {
  const ids = new Set<string>();
  const candidates: string[] = [];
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

const isFrictionGateVerified = (
  ref: string,
  repository: string,
  policyKinds: ReadonlySet<string>,
  probeIds: ReadonlySet<string>
): boolean => {
  if (ref.startsWith("policy:")) {
    return policyKinds.has(ref.slice("policy:".length));
  }
  if (ref.startsWith("probe:")) {
    return probeIds.has(ref.slice("probe:".length));
  }
  return isSafeRelativePath(ref) && existsSync(join(repository, ref));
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
  const [, id, source, category, status, surface, gateRef] = atom;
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
  const errors: string[] = [];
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

/**
 * Validates `policy/friction/<topic>.json` (when present) for JSON syntax,
 * `friction_lesson` atom shape, valid `source`/`status`, cross-file duplicate
 * IDs, and backed gates for `promoted` entries without running a full repo
 * policy scan.
 */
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
  const errors: string[] = [];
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

const collectKnownRecordIds = (repository: string): ReadonlySet<string> => {
  const notesDir = join(repository, "history", "notes");
  const ids = new Set<string>();
  if (!existsSync(notesDir)) {
    return ids;
  }
  for (const file of readdirSync(notesDir)) {
    if (!file.endsWith(".json")) {
      continue;
    }
    try {
      const parsed = JSON.parse(
        readFileSync(join(notesDir, file), "utf8")
      ) as Partial<Notes>;
      if (typeof parsed.title === "string" && parsed.title.length > 0) {
        ids.add(basename(file, ".json"));
      }
    } catch {
      // Malformed unrelated draft notes are reported when checking those notes.
    }
  }
  return ids;
};

/** Evaluates a plan file against the live repository and returns CLI outcome. */
export const checkPlan = (
  repository: string,
  topicOrPath: string
): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  Effect.gen(function* () {
    const filePath = resolvePlanPath(repository, topicOrPath);
    if (!existsSync(filePath)) {
      return {
        ok: false,
        text: `Plan note not found: ${filePath}`,
      };
    }
    const notes = JSON.parse(readFileSync(filePath, "utf8")) as Notes;
    const probes = readProbes(repository, RESEARCH);
    const env = probeEnvironment(repository);
    const relPath = relative(repository, filePath).split("\\").join("/");
    const rawReport = yield* evaluatePlan(notes, probes, env, {
      knownRecordIds: collectKnownRecordIds(repository),
      notePath: relPath,
    });
    const frictionErrors = validateTopicFrictionLedger(
      repository,
      basename(filePath, ".json"),
      probes
    );
    const planProbeKeys = new Set(
      extractAssertions(notes).map((a) => `${a.kind}:${a.subject}`)
    );
    const standingConstraints = findPlanStandingConstraints(
      repository,
      notes,
      probes,
      planProbeKeys
    );
    const atRiskErrors = yield* evaluateDirectAtRiskProbes(
      repository,
      planProbeKeys,
      env
    );
    const report: PlanReport =
      frictionErrors.length === 0 &&
      atRiskErrors.length === 0 &&
      standingConstraints.length === 0
        ? rawReport
        : {
            ...rawReport,
            ...(atRiskErrors.length > 0 ? { atRiskErrors } : {}),
            ...(standingConstraints.length > 0 ? { standingConstraints } : {}),
            complete:
              rawReport.complete &&
              frictionErrors.length === 0 &&
              atRiskErrors.length === 0,
            schemaErrors: [...rawReport.schemaErrors, ...frictionErrors],
          };
    return {
      ok: report.complete,
      text: formatPlanReport(topicOrPath, report),
    };
  });

const TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const WORD_RE = /^[A-Za-z0-9_-]+$/;

/** Valid `Area` enum values read directly from `history/research/steps/01-frame.src.json`. */
export const validPlanAreas = (): readonly string[] => frameEnumValues("Area");

export interface PlanScaffoldOptions {
  readonly area?: string | undefined;
  readonly behavior?: string | undefined;
  readonly title?: string | undefined;
  readonly topic: string;
}

export interface PlanScaffold {
  readonly area: string;
  readonly behavior: string;
  readonly note: Notes;
  readonly probes: readonly Probe[];
  readonly topic: string;
}

const NEW_NOTE_FLAGS = ["area", "behavior", "title"] as const;
type NewNoteFlag = (typeof NEW_NOTE_FLAGS)[number];

const matchNewNoteFlag = (
  arg: string,
  next: string | undefined
):
  | {
      readonly consumedNext: boolean;
      readonly key: NewNoteFlag;
      readonly value: string;
    }
  | undefined => {
  for (const key of NEW_NOTE_FLAGS) {
    if (arg === `--${key}` && next !== undefined) {
      return { consumedNext: true, key, value: next };
    }
    const prefix = `--${key}=`;
    if (arg.startsWith(prefix)) {
      return { consumedNext: false, key, value: arg.slice(prefix.length) };
    }
  }
  return undefined;
};

/** Parses CLI flags for `bun run history new-note <topic> [--area <area>] [--behavior <word>] [--title <title>]`. */
export const parseNewNoteArgs = (
  argv: readonly string[]
): PlanScaffoldOptions | undefined => {
  let topic: string | undefined;
  const flags: Partial<Record<NewNoteFlag, string>> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    const matched = matchNewNoteFlag(arg, argv[i + 1]);
    if (matched !== undefined) {
      flags[matched.key] = matched.value;
      if (matched.consumedNext) {
        i += 1;
      }
    } else if (!arg.startsWith("--") && topic === undefined) {
      topic = arg;
    }
  }
  return topic === undefined
    ? undefined
    : {
        area: flags.area,
        behavior: flags.behavior,
        title: flags.title,
        topic,
      };
};

/**
 * Builds a schema-valid starter `Notes` document and matching `[TODO]` probe
 * validated against `history/research/steps/01-frame.src.json`.
 */
export const buildPlanScaffold = (
  options: PlanScaffoldOptions
):
  | { readonly ok: true; readonly scaffold: PlanScaffold }
  | { readonly error: string; readonly ok: false } => {
  const topic = options.topic.trim();
  if (!TOPIC_SLUG_RE.test(topic)) {
    return {
      error: `Invalid topic ${JSON.stringify(options.topic)}: expected lowercase slug matching ${TOPIC_SLUG_RE.source}`,
      ok: false,
    };
  }
  const areas = validPlanAreas();
  const area = (options.area ?? "record").trim();
  if (!areas.includes(area)) {
    return {
      error: `Invalid area ${JSON.stringify(area)}. Valid Area values from 01-frame.src.json: ${areas.join(", ")}`,
      ok: false,
    };
  }
  const behavior = (options.behavior ?? `${topic}-ready`).trim();
  if (!WORD_RE.test(behavior)) {
    return {
      error: `Invalid behavior ${JSON.stringify(behavior)}: expected a single word without spaces`,
      ok: false,
    };
  }
  const title = (options.title ?? `Implement ${topic}`).trim();
  const quoteText = `implement ${behavior} for ${topic}`;
  const note: Notes = {
    alternatives: [
      {
        option: `Leave ${topic} unchanged`,
        rejected: `Does not satisfy ${behavior}.`,
      },
    ],
    claims: [
      {
        quote: quoteText,
        says: {
          area,
          because: `${topic} requires verified ${behavior} behavior`,
          chose: behavior,
          decision: `${topic}-design`,
          over: [`skip-${topic}`],
        },
      },
      {
        quote: quoteText,
        says: {
          area,
          holds: true,
          predicts: [{ behavior, is: "supported" }],
          rule: `${topic}-invariant`,
          statement: `The ${topic} change satisfies ${behavior}`,
        },
      },
      {
        quote: quoteText,
        says: {
          area,
          behavior,
          is: "supported",
        },
      },
    ],
    consequences: `Verifies ${behavior} via an executable probe in history/research/probes/${topic}.json.`,
    context: `Plan for ${topic} (area: ${area}). Replace this context with the concrete problem statement.`,
    decision: `We will ${quoteText} and verify it with property-based tests and Lion probes.`,
    title,
  };
  const probes: readonly Probe[] = [
    {
      area,
      case: behavior,
      program: [
        "cond",
        [
          ["=", 1, 2],
          ["quote", "supported"],
        ],
        ["else", ["quote", "missing"]],
      ],
    },
  ];
  return { ok: true, scaffold: { area, behavior, note, probes, topic } };
};

/** Writes a new starter plan note + probe pair under `repository` without overwriting existing files. */
export const writePlanScaffold = (
  repository: string,
  options: PlanScaffoldOptions
): { readonly ok: boolean; readonly text: string } => {
  const built = buildPlanScaffold(options);
  if (!built.ok) {
    return { ok: false, text: built.error };
  }
  const { note, probes, topic } = built.scaffold;
  const notesDir = join(repository, "history", "notes");
  const probesDir = join(repository, "history", "research", "probes");
  const notePath = join(notesDir, `${topic}.json`);
  const probePath = join(probesDir, `${topic}.json`);
  if (existsSync(notePath)) {
    return {
      ok: false,
      text: `Refusing to overwrite existing plan note: ${notePath}`,
    };
  }
  if (existsSync(probePath)) {
    return {
      ok: false,
      text: `Refusing to overwrite existing probe file: ${probePath}`,
    };
  }
  mkdirSync(notesDir, { recursive: true });
  mkdirSync(probesDir, { recursive: true });
  writeFileSync(notePath, `${JSON.stringify(note, null, 2)}\n`, "utf8");
  writeFileSync(probePath, `${JSON.stringify(probes, null, 2)}\n`, "utf8");
  return {
    ok: true,
    text: [
      `Created history/notes/${topic}.json`,
      `Created history/research/probes/${topic}.json`,
      `Next: bun run history plan ${topic}`,
      PROBE_BUILTIN_CHEATSHEET,
    ].join("\n"),
  };
};

const REPO_PATH_OP_SET = new Set<string>(REPO_PATH_OPS);

const literalPathArg = (term: unknown): string | undefined => {
  if (typeof term === "string") {
    return term;
  }
  return Array.isArray(term) &&
    term[0] === "quote" &&
    typeof term[1] === "string"
    ? term[1]
    : undefined;
};

const pathForRepoCall = (
  op: string,
  rawArg: unknown,
  commands: Readonly<Record<string, { readonly cwd?: string }>>
): string => {
  const arg = literalPathArg(rawArg);
  if (arg === undefined) {
    return ".";
  }
  if (op === "repo/run") {
    return commands[arg]?.cwd ?? ".";
  }
  return op === "repo/files" ? globBaseDir(arg) : arg;
};

/** Extracts repository paths read by a probe's `repo/*` calls (`[]` for pure Lion probes). */
export const probePathsOf = (
  program: unknown,
  commands: Readonly<Record<string, { readonly cwd?: string }>> = {}
): readonly string[] => {
  const found = new Set<string>();
  const visit = (term: unknown): void => {
    if (Array.isArray(term)) {
      if (typeof term[0] === "string" && REPO_PATH_OP_SET.has(term[0])) {
        found.add(pathForRepoCall(term[0], term[1], commands));
      }
      for (const child of term) {
        visit(child);
      }
      return;
    }
    if (isRecord(term)) {
      for (const value of Object.values(term)) {
        visit(value);
      }
    }
  };
  visit(program);
  return [...found].sort();
};

const pathMatchesChanged = (probePath: string, changedFile: string): boolean =>
  probePath === "." ||
  changedFile === probePath ||
  changedFile.startsWith(`${probePath}/`);

export interface LocatedProbe {
  readonly file: string;
  readonly probe: Probe;
}

/** Selects probes whose `repo/*` read paths intersect `changedFiles`. */
export const findAtRiskProbes = (
  probes: readonly LocatedProbe[],
  changedFiles: readonly string[],
  commands: Readonly<Record<string, { readonly cwd?: string }>> = {}
): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  return probes.filter(({ probe }) => {
    const paths = probePathsOf(probe.program, commands);
    return paths.some((probePath) =>
      changedFiles.some((changed) => pathMatchesChanged(probePath, changed))
    );
  });
};

/**
 * Selects fast, direct file-reading probes (excluding `repo/run` commands,
 * repo-wide `"."` globs, and any keys in `excludeKeys`) whose static read
 * paths directly match one of `changedFiles`, deduplicated by `probeKey`.
 */
export const findDirectAtRiskProbes = (
  probes: readonly LocatedProbe[],
  changedFiles: readonly string[],
  excludeKeys?: ReadonlySet<string>
): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  const changedSet = new Set(changedFiles);
  const seen = new Set<string>();
  const out: LocatedProbe[] = [];
  for (const item of probes) {
    const key = probeKey(item.probe);
    if (
      seen.has(key) ||
      excludeKeys?.has(key) === true ||
      containsFormHead(item.probe.program, "repo/run")
    ) {
      continue;
    }
    const paths = probePathsOf(item.probe.program);
    if (
      paths.some((probePath) => probePath !== "." && changedSet.has(probePath))
    ) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

const evaluateDirectAtRiskProbes = (
  repository: string,
  excludeKeys: ReadonlySet<string>,
  env: Record<string, unknown>
): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
    const changed = gitChangedForMode(repository, { kind: "ref", ref: "HEAD" });
    const direct = findDirectAtRiskProbes(
      readLocatedProbes(repository),
      changed,
      excludeKeys
    );
    if (direct.length === 0) {
      return [];
    }
    const expectedMap = collectExpectedByProbeKey(repository);
    const errors: string[] = [];
    for (const { file, probe } of direct) {
      const key = probeKey(probe);
      const expected = expectedMap.get(key);
      if (expected === undefined) {
        continue;
      }
      const obs = yield* observe(probe, env);
      const actual =
        "feature" in probe && isRecord(obs.says) && "present" in obs.says
          ? obs.says.present
          : obs.is;
      if (actual !== expected) {
        errors.push(
          `${key} (${file}): expected ${String(expected)}, got ${String(actual)} (update probe if refactored intentionally, or fix regression)`
        );
      }
    }
    return errors;
  });

const readLocatedProbes = (repository: string): readonly LocatedProbe[] => {
  const dir = join(repository, RESEARCH, "probes");
  if (!existsSync(dir)) {
    return [];
  }
  const out: LocatedProbe[] = [];
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const entries = JSON.parse(
      readFileSync(join(dir, name), "utf8")
    ) as readonly Probe[];
    for (const probe of entries) {
      out.push({ file: `history/research/probes/${name}`, probe });
    }
  }
  return out;
};

/**
 * Extracts sorted unique direct repository file paths targeted by the probes
 * corresponding to `notes`'s assertions (excluding repo-wide `"."` globs).
 */
export const planTargetPathsOf = (
  notes: Notes,
  probes: readonly Probe[]
): readonly string[] => {
  const wanted = new Set(
    extractAssertions(notes).map((a) => `${a.kind}:${a.subject}`)
  );
  const paths = new Set<string>();
  for (const probe of probes) {
    if (!wanted.has(probeKey(probe))) {
      continue;
    }
    for (const p of probePathsOf(probe.program)) {
      if (p !== ".") {
        paths.add(p);
      }
    }
  }
  return [...paths].sort();
};

const predictionProbeKey = (pred: unknown): string | undefined => {
  if (typeof pred !== "object" || pred === null) {
    return undefined;
  }
  const p = pred as Record<string, unknown>;
  if (typeof p.behavior === "string") {
    return `behavior:${p.behavior}`;
  }
  if (typeof p.feature === "string") {
    return `feature:${p.feature}`;
  }
  return undefined;
};

const indexStandingRulesFromNote = (
  notes: Notes,
  byKey: Map<string, { readonly rule: string; readonly statement?: string }>
): void => {
  for (const claim of notes.claims ?? []) {
    if (typeof claim.says !== "object" || claim.says === null) {
      continue;
    }
    const record = claim.says as Record<string, unknown>;
    if (
      typeof record.rule !== "string" ||
      record.holds !== true ||
      !Array.isArray(record.predicts)
    ) {
      continue;
    }
    const statement =
      typeof record.statement === "string" ? record.statement : undefined;
    for (const pred of record.predicts) {
      const key = predictionProbeKey(pred);
      if (key !== undefined) {
        byKey.set(key, {
          rule: record.rule,
          ...(statement === undefined ? {} : { statement }),
        });
      }
    }
  }
};

/**
 * Maps each `probeKey` (`behavior:<case>` / `feature:<name>`) to its standing
 * rule name and statement from `history/notes/*.json`, enabling pre-edit
 * constraint discovery in `bun run history plan <topic>`.
 */
export const collectStandingConstraintsByProbeKey = (
  repository: string
): ReadonlyMap<
  string,
  { readonly rule: string; readonly statement?: string }
> => {
  const notesDir = join(repository, "history", "notes");
  const byKey = new Map<
    string,
    { readonly rule: string; readonly statement?: string }
  >();
  if (!existsSync(notesDir)) {
    return byKey;
  }
  for (const name of readdirSync(notesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const notes = JSON.parse(
      readFileSync(join(notesDir, name), "utf8")
    ) as Notes;
    indexStandingRulesFromNote(notes, byKey);
  }
  return byKey;
};

const findPlanStandingConstraints = (
  repository: string,
  notes: Notes,
  probes: readonly Probe[],
  planProbeKeys: ReadonlySet<string>
): readonly StandingConstraint[] => {
  const targets = planTargetPathsOf(notes, probes);
  if (targets.length === 0) {
    return [];
  }
  const targetSet = new Set(targets);
  const direct = findDirectAtRiskProbes(
    readLocatedProbes(repository),
    targets,
    planProbeKeys
  );
  if (direct.length === 0) {
    return [];
  }
  const rulesByKey = collectStandingConstraintsByProbeKey(repository);
  return direct.map(({ file, probe }) => {
    const key = probeKey(probe);
    const meta = rulesByKey.get(key);
    const matchingPaths = probePathsOf(probe.program).filter((p) =>
      targetSet.has(p)
    );
    return {
      file,
      probeKey: key,
      ...(meta === undefined ? {} : { rule: meta.rule }),
      ...(meta?.statement === undefined ? {} : { statement: meta.statement }),
      targetPaths: matchingPaths,
    };
  });
};

const collectExpectedByProbeKey = (
  repository: string
): ReadonlyMap<string, boolean | string> => {
  const notesDir = join(repository, "history", "notes");
  const expected = new Map<string, boolean | string>();
  if (!existsSync(notesDir)) {
    return expected;
  }
  for (const name of readdirSync(notesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const notes = JSON.parse(
      readFileSync(join(notesDir, name), "utf8")
    ) as Notes;
    for (const assertion of extractAssertions(notes)) {
      expected.set(
        `${assertion.kind}:${assertion.subject}`,
        assertion.expected
      );
    }
  }
  return expected;
};

export type AtRiskMode =
  | { readonly kind: "ref"; readonly ref: string }
  | { readonly kind: "staged" };

/** Parses CLI arguments for `bun run history at-risk [--staged | <ref>]`. */
export const parseAtRiskArgs = (args: readonly string[]): AtRiskMode =>
  args.includes("--staged")
    ? { kind: "staged" }
    : { kind: "ref", ref: args[0] ?? "HEAD" };

const runGitLines = (repository: string, args: readonly string[]): string[] => {
  const res = spawnSync("git", args, { cwd: repository, encoding: "utf8" });
  return res.status === 0
    ? res.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : [];
};

const gitChangedForMode = (
  repository: string,
  mode: AtRiskMode
): readonly string[] => {
  if (mode.kind === "staged") {
    return [
      ...new Set(
        runGitLines(repository, [
          "diff",
          "--cached",
          "--name-only",
          "--diff-filter=ACMR",
        ])
      ),
    ].sort();
  }
  return [
    ...new Set([
      ...runGitLines(repository, ["diff", "--name-only", mode.ref]),
      ...runGitLines(repository, ["diff", "--cached", "--name-only"]),
      ...runGitLines(repository, [
        "ls-files",
        "--others",
        "--exclude-standard",
      ]),
    ]),
  ].sort();
};

const normalizeAtRiskMode = (refOrMode: string | AtRiskMode): AtRiskMode =>
  typeof refOrMode === "string" ? { kind: "ref", ref: refOrMode } : refOrMode;

const evaluateAtRiskProbes = (
  repository: string,
  atRisk: readonly LocatedProbe[]
): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
    const expectedMap = collectExpectedByProbeKey(repository);
    const env = probeEnvironment(repository);
    const failures: string[] = [];
    for (const { file, probe } of atRisk) {
      const key = probeKey(probe);
      const expected = expectedMap.get(key);
      if (expected === undefined) {
        continue;
      }
      const obs = yield* observe(probe, env);
      const actual =
        "feature" in probe && isRecord(obs.says) && "present" in obs.says
          ? obs.says.present
          : obs.is;
      if (actual !== expected) {
        failures.push(
          `[AT-RISK FAIL] ${key} (${file}): expected ${String(expected)}, got ${String(actual)}`
        );
      }
    }
    return failures;
  });

/**
 * Sub-second preflight: evaluates only existing probes whose `repo/*` paths
 * intersect files changed since `ref` (default `HEAD`) or currently staged
 * (`--staged`), reporting any probe that no longer matches its active rule or
 * behavior expectation.
 */
export const checkAtRiskProbes = (
  repository: string,
  refOrMode: string | AtRiskMode = "HEAD"
): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  Effect.gen(function* () {
    const mode = normalizeAtRiskMode(refOrMode);
    const scopeLabel =
      mode.kind === "staged"
        ? "staged files"
        : `files changed since ${mode.ref}`;
    const changed = gitChangedForMode(repository, mode);
    if (changed.length === 0) {
      return {
        ok: true,
        text: `No ${scopeLabel}; 0 at-risk probes to check.`,
      };
    }
    const commands = readCommands(repository, RESEARCH);
    const atRisk = findAtRiskProbes(
      readLocatedProbes(repository),
      changed,
      commands
    );
    if (atRisk.length === 0) {
      return {
        ok: true,
        text: `${changed.length} ${scopeLabel}; 0 existing repo probes reference them.`,
      };
    }
    const failures = yield* evaluateAtRiskProbes(repository, atRisk);
    if (failures.length === 0) {
      return {
        ok: true,
        text: `At-risk probe preflight PASSED (${atRisk.length} probe(s) reading ${changed.length} changed file(s) still hold).`,
      };
    }
    return {
      ok: false,
      text: [
        ...failures,
        `At-risk probe preflight FAILED (${failures.length} of ${atRisk.length} probe(s) regressed; update moved file paths or fix the regression).`,
      ].join("\n"),
    };
  });
