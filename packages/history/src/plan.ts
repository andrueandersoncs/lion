/**
 * Evaluates a plan reified as a Lion decision note (`history/notes/<topic>.json`)
 * and its executable probes (`history/research/probes.json`).
 *
 * A plan's claims declare expected behaviors, features, and rule predictions.
 * Running `bun run history plan <topic>` evaluates only the probes referenced
 * by that plan, loads expected vs observed facts into a Lion `LogicDatabase`
 * with `plan-rules.json`, and derives `satisfied`, `pending`, `unprobed`, and
 * `plan_complete`. When `plan_complete` holds, the work is verified complete
 * and the exact same file already serves as the decision record & changelog.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { observe, type Probe, probeEnvironment } from "./probes.ts";
import { type Notes, notesText } from "./record.ts";
import { RESEARCH } from "./research.ts";

export interface PlanAssertion {
  readonly expected: boolean | string;
  readonly kind: "behavior" | "feature";
  readonly subject: string;
}

export interface PendingAssertion {
  readonly actual: string;
  readonly expected: boolean | string;
  readonly kind: "behavior" | "feature";
  readonly subject: string;
}

export interface PlanReport {
  readonly complete: boolean;
  readonly pending: readonly PendingAssertion[];
  readonly quoteErrors: readonly string[];
  readonly satisfied: readonly PlanAssertion[];
  readonly unprobed: readonly {
    readonly kind: "behavior" | "feature";
    readonly subject: string;
  }[];
}

const RULES_PATH = join(import.meta.dirname, "plan-rules.json");

const planRules = (): readonly unknown[] =>
  (JSON.parse(readFileSync(RULES_PATH, "utf8")) as unknown[]).slice(1);

const quoted = (value: unknown) => ["quote", value];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

const observeNeededProbes = (
  neededKeys: ReadonlySet<string>,
  probeMap: ReadonlyMap<string, Probe>,
  environment: Record<string, unknown>
): Effect.Effect<readonly unknown[]> =>
  Effect.gen(function* () {
    const facts: unknown[] = [];
    for (const key of neededKeys) {
      const probe = probeMap.get(key);
      if (probe === undefined) {
        continue;
      }
      const obs = yield* observe(probe, environment);
      facts.push(...factsForObservation(probe, obs));
    }
    return facts;
  });

/**
 * Evaluates a plan note against the given probes and Lion environment using
 * `plan-rules.json` inside a fresh `LogicDatabase`.
 */
export const evaluatePlan = (
  notes: Notes,
  probes: readonly Probe[],
  environment: Record<string, unknown> = stdlib
): Effect.Effect<PlanReport, unknown> =>
  Effect.gen(function* () {
    const assertions = extractAssertions(notes);
    const quoteErrors = checkNoteQuotes(notes);
    const probeMap = new Map<string, Probe>(
      probes.map((probe) => [probeKey(probe), probe])
    );
    const neededKeys = new Set(assertions.map((a) => `${a.kind}:${a.subject}`));
    const probeFacts = yield* observeNeededProbes(
      neededKeys,
      probeMap,
      environment
    );
    const facts = [...expectedFactsOf(assertions), ...probeFacts];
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
    const pending: PendingAssertion[] = result.pending.map((row) => ({
      actual: String(row.actual),
      expected: row.expected as boolean | string,
      kind: row.kind as "behavior" | "feature",
      subject: String(row.subject),
    }));
    const unprobed = result.unprobed.map((row) => ({
      kind: row.kind as "behavior" | "feature",
      subject: String(row.subject),
    }));

    return {
      complete: result.complete && quoteErrors.length === 0,
      pending,
      quoteErrors,
      satisfied,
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
  }
  for (const item of report.unprobed) {
    lines.push(
      `[UNPROBED] ${item.kind} ${item.subject}: add a probe to history/research/probes.json`
    );
  }
  for (const quote of report.quoteErrors) {
    lines.push(
      `[QUOTE] claim quote not found in note prose: ${quote.slice(0, 80)}`
    );
  }
  const total =
    report.satisfied.length + report.pending.length + report.unprobed.length;
  const status = report.complete ? "COMPLETE" : "INCOMPLETE";
  lines.push(
    `Plan ${topic}: ${status} (${report.satisfied.length}/${total} satisfied, ${report.pending.length} pending, ${report.unprobed.length} unprobed, ${report.quoteErrors.length} quote errors)`
  );
  return lines.join("\n");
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
    const probes = JSON.parse(
      readFileSync(join(repository, RESEARCH, "probes.json"), "utf8")
    ) as Probe[];
    const env = probeEnvironment(repository);
    const report = yield* evaluatePlan(notes, probes, env);
    return {
      ok: report.complete,
      text: formatPlanReport(topicOrPath, report),
    };
  });
