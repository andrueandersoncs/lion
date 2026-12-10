/**
 * Improvement loop scorecard and experiment comparison logic.
 */

export {
  type BasedOnDiff,
  canonicalJson,
  checkEvaluatorSanity,
  computeBasedOnDiff,
  DEFAULT_INVARIANCE_SAMPLE_CAP,
  EVAL_VERSION,
  type EvalKeyConfig,
  type EvaluatorBatch,
  type EvaluatorSanityOptions,
  type EvaluatorSanityResult,
  type ExperimentSnapshot,
  evalKey,
} from "./eval-gates.ts";

export interface Measured {
  readonly label: string;
  readonly question: Readonly<Record<string, string>>;
}

export interface AgentsRead {
  readonly causes: readonly {
    readonly cause: string;
    readonly tries: number;
  }[];
  readonly costUsd: number;
  readonly firstRan: number;
}

export interface Observation {
  readonly basedOn?: string;
  readonly id: string;
  readonly question: Readonly<Record<string, string>>;
  readonly quote: string;
  readonly source: string;
  readonly tries?: string;
  readonly value: Value;
}

export type Value = number | string;

const PILLARS = ["computation", "logic", "proofs"] as const;

const DIGITS = /^[\d,]+$/;

const SPACES = /\s+/;

const BENCH_TIME = /\s([\d.]+) (ms|s)\s*$/;

const COLOR = new RegExp(`${String.fromCharCode(27)}\\[[\\d;]*m`, "g");

const TURBO_TASKS = /Tasks:\s+(\d+) successful, (\d+) total/;

const UNTESTED = /(\d+) rules in force that no probe checks/;

const REPLAY_MEDIAN = /Median over \d+ commits: (\d+)% of the tests' time/;

const UNSOUND = /Picking is not sound for (\d+) mutations/;

const VERDICT = /^(CAUGHT|MISSED|STALE)\s+(.+)$/;

const CAPABILITY_LABEL = /^capability passed, ([^,]+), (.+)$/;

const AGENTS_LABEL = /^agents' (cost usd|first tries that ran), (.+)$/;

const AGENTS_CAUSE = /^agents' failed tries, ([^,]+), (.+)$/;

const NUMBER = /^-?\d+(?:\.\d+)?$/;

const RUNS_LABEL = /^mutation runs caught of (\d+), (.+)$/;

const RAN = /^ran ([a-z0-9-]+): .*, exit \S+, (\d+) s$/;

export const QUESTIONS = {
  benchTotal: {
    label: "bench total ms, every benchmark",
    question: { "bench total ms": "every benchmark" },
  },
  codePerTask: {
    label: "code lines per passed task, core",
    question: { "code lines per passed task": "core" },
  },
  failingTasks: {
    label: "failing test tasks, all packages",
    question: { "failing test tasks": "all packages" },
  },
  flaky: {
    label: "flaky checks, telemetry",
    question: { "flaky checks": "telemetry" },
  },
  grid: {
    label: "grid exceptions, core",
    question: { "grid exceptions": "core" },
  },
  instruments: {
    label: "instrument lines removed, since the base",
    question: { "instrument lines removed": "since the base" },
  },
  messagesPerTask: {
    label: "messages per passed task, core",
    question: { "messages per passed task": "core" },
  },
  knownMistakes: {
    label: "known mistakes found, programs",
    question: { "known mistakes found": "programs" },
  },
  missed: {
    label: "mutations missed, listed",
    question: { "mutations missed": "listed" },
  },
  picked: {
    label: "tests' time picked, last 30 commits",
    question: { "tests' time picked": "last 30 commits" },
  },
  record: {
    label: "record check, history",
    question: { "record check": "history" },
  },
  solverDisagreements: {
    label: "solver disagreements, oracle",
    question: { "solver disagreements": "oracle" },
  },
  staleAnswers: {
    label: "answers resting on stale probes, research",
    question: { "answers resting on stale probes": "research" },
  },
  surprising: {
    label: "surprising pairs, grid",
    question: { "surprising pairs": "grid" },
  },
  untested: {
    label: "rules no probe checks, record",
    question: { "rules no probe checks": "record" },
  },
  undocumented: {
    label: "undocumented grid exceptions, core",
    question: { "undocumented grid exceptions": "core" },
  },
  unsound: {
    label: "picking unsound, listed mutations",
    question: { "picking unsound": "listed mutations" },
  },
  workloads: {
    label: "workloads faster than linear, scale",
    question: { "workloads faster than linear": "scale" },
  },
} as const satisfies Record<string, Measured>;

export const capabilityQuestion = (
  suite: string,
  pillar: string
): Measured => ({
  label: `capability passed, ${suite}, ${pillar}`,
  question: { "capability passed": suite, pillar },
});

export const agentsQuestion = (
  suite: string,
  about: "cost usd" | "first tries that ran"
): Measured => ({
  label: `agents' ${about}, ${suite}`,
  question: { [`agents' ${about}`]: suite },
});

export const agentsCauseQuestion = (
  suite: string,
  cause: string
): Measured => ({
  label: `agents' failed tries, ${cause}, ${suite}`,
  question: { "agents' failed tries": suite, cause },
});

export const mutationQuestion = (name: string): Measured => ({
  label: `mutation, ${name}`,
  question: { mutation: name },
});

export const mutationRunsQuestion = (name: string, runs: number): Measured => ({
  label: `mutation runs caught of ${runs}, ${name}`,
  question: { "mutation runs caught": name, of: String(runs) },
});

export const line = (measured: Measured, value: Value) =>
  `${measured.label}: ${value}`;

const number = (text: string) => Number(text.replaceAll(",", ""));

const measureRow = (text: string, name: string): number | undefined => {
  for (const row of text.split("\n")) {
    const trimmed = row.trim();
    if (trimmed.startsWith(name)) {
      const value = trimmed.slice(name.length).trim().split(SPACES)[0] ?? "";
      if (DIGITS.test(value)) {
        return number(value);
      }
    }
  }
  return;
};

export const readMeasure = (text: string) => {
  const arrStart = text.indexOf("[");
  const arrEnd = text.lastIndexOf("]");
  if (arrStart >= 0 && arrEnd > arrStart) {
    try {
      const parsed = JSON.parse(text.slice(arrStart, arrEnd + 1));
      if (Array.isArray(parsed) && parsed.length > 0) {
        const now = parsed[parsed.length - 1] as {
          readonly code?: { readonly lines?: number };
          readonly semantics?:
            | {
                readonly cells?: readonly {
                  readonly known?: string;
                  readonly verdict?: string;
                }[];
                readonly grid?: { readonly exceptions?: number };
                readonly vocabulary?: { readonly messages?: number };
              }
            | string;
        };
        const sem =
          typeof now.semantics === "object" && now.semantics !== null
            ? now.semantics
            : undefined;
        const cells =
          sem !== undefined && sem.cells !== undefined ? sem.cells : [];
        const undoc = cells.filter(
          (c) =>
            (c.verdict === "different" || c.verdict === "refused") &&
            c.known === undefined
        ).length;
        return {
          codeLines: now.code === undefined ? undefined : now.code.lines,
          gridExceptions:
            sem === undefined || sem.grid === undefined
              ? undefined
              : sem.grid.exceptions,
          messages:
            sem === undefined || sem.vocabulary === undefined
              ? undefined
              : sem.vocabulary.messages,
          undocumented: undoc,
        };
      }
    } catch (_err) {}
  }
  return {
    codeLines: measureRow(text, "code lines"),
    gridExceptions: measureRow(text, "grid: exceptions"),
    messages: measureRow(text, "messages"),
    undocumented: text
      .split("\n")
      .filter((row) => row.includes("NOT DOCUMENTED")).length,
  };
};

export const readCapability = (
  printed: string
): Record<string, Record<string, number>> => {
  const json = printed.slice(
    printed.indexOf("{"),
    printed.lastIndexOf("}") + 1
  );
  const suites = JSON.parse(json) as Record<
    string,
    { scores: { passed: number; pillar: string; total: number }[] }
  >;
  return Object.fromEntries(
    Object.entries(suites).map(([suite, { scores }]) => [
      suite,
      {
        ...Object.fromEntries(scores.map((s) => [s.pillar, s.passed])),
        all: scores.reduce((sum, s) => sum + s.passed, 0),
      },
    ])
  );
};

export const readAgents = (printed: string): Record<string, AgentsRead> => {
  const json = printed.slice(
    printed.indexOf("{"),
    printed.lastIndexOf("}") + 1
  );
  const suites = JSON.parse(json) as Record<string, { agents?: AgentsRead }>;
  return Object.fromEntries(
    Object.entries(suites).flatMap(([suite, { agents }]) =>
      agents === undefined
        ? []
        : [
            [
              suite,
              {
                causes: agents.causes.map(({ cause, tries }) => ({
                  cause,
                  tries,
                })),
                costUsd: agents.costUsd,
                firstRan: agents.firstRan,
              },
            ],
          ]
    )
  );
};

const tryParseJsonObject = (
  text: string
): Record<string, unknown> | undefined => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch (_err) {
    return undefined;
  }
};

export const readStale = (printed: string): number | undefined => {
  const parsed = tryParseJsonObject(printed);
  if (parsed !== undefined && Array.isArray(parsed.answers)) {
    return (parsed.answers as unknown[]).length;
  }
  const found = STALE.exec(printed);
  return found === null ? undefined : Number(found[1]);
};

export const readVariants = (printed: string): number | undefined => {
  const parsed = tryParseJsonObject(printed);
  if (parsed !== undefined && Array.isArray(parsed.warned)) {
    return (parsed.warned as unknown[]).length;
  }
  const found = MISTAKES.exec(printed);
  return found === null ? undefined : Number(found[1]);
};

export const readOracle = (printed: string): number | undefined => {
  const parsed = tryParseJsonObject(printed);
  if (parsed !== undefined && Array.isArray(parsed.disagreements)) {
    return (parsed.disagreements as unknown[]).length;
  }
  const found = DISAGREEING.exec(printed);
  return found === null ? undefined : Number(found[1]);
};

export const readPairs = (printed: string): number | undefined => {
  const parsed = tryParseJsonObject(printed);
  if (
    parsed !== undefined &&
    typeof parsed.summary === "object" &&
    parsed.summary !== null
  ) {
    const surprises = (parsed.summary as Record<string, unknown>).surprises;
    if (typeof surprises === "number") {
      return surprises;
    }
  }
  const found = SURPRISING.exec(printed);
  return found === null ? undefined : Number(found[1]);
};

export const readScale = (text: string, limit = 1.15) => {
  const parsed = tryParseJsonObject(text);
  if (parsed !== undefined && Array.isArray(parsed.workloads)) {
    const rows = parsed.workloads as {
      readonly name?: string;
      readonly power?: number | null;
      readonly stopped?: boolean;
    }[];
    return rows.filter(
      (w) =>
        w.stopped === true || (typeof w.power === "number" && w.power > limit)
    ).length;
  }
  return text.split("\n").filter((row) => {
    if (!TIMED.test(row)) {
      return false;
    }
    if (row.includes("stops")) {
      return true;
    }
    const power = GROWS.exec(row)?.[1];
    return power !== undefined && Number(power) > limit;
  }).length;
};

export const fasterIn = (text: string, limit = 1.15): string[] => {
  const parsed = tryParseJsonObject(text);
  if (parsed !== undefined && Array.isArray(parsed.workloads)) {
    const rows = parsed.workloads as {
      readonly name?: string;
      readonly power?: number | null;
      readonly stopped?: boolean;
    }[];
    return rows
      .filter(
        (w) =>
          w.stopped === true || (typeof w.power === "number" && w.power > limit)
      )
      .map((w) => w.name ?? "");
  }
  return text
    .split("\n")
    .filter((row) => readScale(row, limit) === 1)
    .map((row) => row.trim().split(COLUMNS)[0] ?? row.trim());
};

export const readBench = (text: string) => {
  const parsed = tryParseJsonObject(text);
  if (parsed !== undefined && typeof parsed.totalMs === "number") {
    return parsed.totalMs as number;
  }
  return (
    Math.round(
      text
        .split("\n")
        .map((row) => BENCH_TIME.exec(row))
        .filter((found) => found !== null)
        .reduce(
          (sum, found) =>
            sum + Number(found[1]) * (found[2] === "s" ? 1000 : 1),
          0
        ) * 10
    ) / 10
  );
};

export const readTurbo = (text: string): number | undefined => {
  const summary = TURBO_TASKS.exec(text.replaceAll(COLOR, ""));
  return summary === null ? undefined : Number(summary[2]) - Number(summary[1]);
};

export const readRecord = (text: string) => ({
  holds: text.includes("✓ The model holds"),
  untested: (() => {
    const found = UNTESTED.exec(text);
    return found === null ? undefined : Number(found[1]);
  })(),
});

export const readReplay = (text: string): number | undefined => {
  const found = REPLAY_MEDIAN.exec(text);
  return found === null ? undefined : Number(found[1]);
};

export const readCheck = (text: string): number | undefined => {
  if (text.includes("Picking is sound for every listed mutation")) {
    return 0;
  }
  const found = UNSOUND.exec(text);
  return found === null ? undefined : Number(found[1]);
};

export const readMutate = (text: string): Map<string, string> => {
  const verdicts = new Map<string, string>();
  for (const row of text.split("\n")) {
    const found = VERDICT.exec(row);
    if (found !== null) {
      verdicts.set(found[2] as string, (found[1] as string).toLowerCase());
    }
  }
  return verdicts;
};

export const readRemoved = (numstat: string) =>
  numstat
    .split("\n")
    .map((row) => row.split("\t"))
    .filter((parts) => parts.length === 3)
    .reduce((sum, [, removed]) => sum + (Number(removed) || 0), 0);

const known = (label: string): Measured | undefined => {
  const fixed = Object.values(QUESTIONS).find((q) => q.label === label);
  if (fixed !== undefined) {
    return fixed;
  }
  const capability = CAPABILITY_LABEL.exec(label);
  if (capability !== null) {
    return capabilityQuestion(capability[1] as string, capability[2] as string);
  }
  const agents = AGENTS_LABEL.exec(label);
  if (agents !== null) {
    return agentsQuestion(
      agents[2] as string,
      agents[1] as "cost usd" | "first tries that ran"
    );
  }
  const cause = AGENTS_CAUSE.exec(label);
  if (cause !== null) {
    return agentsCauseQuestion(cause[2] as string, cause[1] as string);
  }
  const runs = RUNS_LABEL.exec(label);
  if (runs !== null) {
    return mutationRunsQuestion(runs[2] as string, Number(runs[1]));
  }
  if (label.startsWith("mutation, ")) {
    return mutationQuestion(label.slice("mutation, ".length));
  }
  return;
};

export const observationsOf = (
  text: string,
  source: string,
  tries?: string
): Observation[] =>
  text.split("\n").flatMap((row, at): Observation[] => {
    const ran = RAN.exec(row);
    if (ran !== null) {
      return [
        {
          id: `${source}-${at}`,
          question: {
            "seconds of check": ran[1] as string,
            observation: source,
          },
          quote: row,
          source,
          value: Number(ran[2]),
        },
      ];
    }
    const split = row.lastIndexOf(": ");
    if (split === -1) {
      return [];
    }
    const label = row.slice(0, split);
    const measured = known(label);
    if (measured === undefined) {
      return [];
    }
    const raw = row.slice(split + 2).trim();
    const value: Value = NUMBER.test(raw) ? Number(raw) : raw;
    const scored =
      SCORED.has(label) ||
      label.startsWith("capability passed, ") ||
      label.startsWith("agents' first tries that ran, ");
    return [
      {
        id: `${source}-${at}`,
        question: measured.question,
        quote: row,
        source,
        ...(tries !== undefined && scored ? { tries } : {}),
        value,
      },
    ];
  });

const SURPRISING = /^surprising pairs, grid: (\d+)$/m;

const DISAGREEING = /^solver disagreements, oracle: (\d+)$/m;

const MISTAKES = /^known mistakes found, programs: (\d+)$/m;

const STALE = /^answers resting on stale probes, research: (\d+)$/m;

const GROWS = /\bn\^(\d+(?:\.\d+)?)\b/;

const TIMED = /\d+(?:\.\d+)? (?:ms|s)\b/;

const COLUMNS = /\s{2,}/;

const SCORED = new Set<string>([
  ...[
    QUESTIONS.codePerTask,
    QUESTIONS.messagesPerTask,
    QUESTIONS.grid,
    QUESTIONS.untested,
    QUESTIONS.missed,
    QUESTIONS.picked,
    QUESTIONS.benchTotal,
    QUESTIONS.surprising,
    QUESTIONS.flaky,
    QUESTIONS.solverDisagreements,
    QUESTIONS.knownMistakes,
    QUESTIONS.staleAnswers,
  ].map((q) => q.label),
]);

export { PILLARS };
