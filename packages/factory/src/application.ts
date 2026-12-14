/** Controller-issued counterfactuals. Only data generated here enters the Lion program. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { hash } from "./judgment.ts";

const program = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion/application.json"), "utf8")
) as unknown[];
export const applicationDigest = hash(program);
export interface Challenge {
  binding: string;
  nonce: string;
}
export const challengeFor = (scope: unknown): Challenge => ({
  binding: hash([applicationDigest, scope]),
  nonce: randomUUID(),
});
export const scenarios = (challenge: Challenge) => {
  const seed = hash(challenge);
  const n = 1 + Number.parseInt(seed.slice(0, 4), 16);
  const revision = seed.slice(4, 12);
  const pairs = [
    [
      "K.recall",
      { activeSources: n, consultedActiveSources: n, unresolvedConflicts: 0 },
      [{ unresolvedConflicts: 1 }, { consultedActiveSources: n - 1 }],
    ],
    [
      "K.priority",
      { bestCorrectCoverage: n, chosenCorrectCoverage: n, agentHours: n },
      [{ chosenCorrectCoverage: n - 1, agentHours: 1 }],
    ],
    [
      "K.search",
      {
        options: 1,
        distinctOptions: 1,
        untestedDiscriminatingAlternatives: 0,
        unmitigatedCosts: 0,
        stoppingEvidence: true,
      },
      [
        { options: 3 },
        { untestedDiscriminatingAlternatives: 1 },
        { unmitigatedCosts: 1 },
        { stoppingEvidence: false },
      ],
    ],
    [
      "K.experiment",
      {
        forecast: n,
        observed: n,
        revision,
        testedRevision: revision,
        mutants: n,
        detectedMutants: n,
      },
      [
        { testedRevision: `${seed.slice(12, 20)}0` },
        { detectedMutants: n - 1 },
        { observed: n - 1 },
      ],
    ],
    [
      "K.evidence",
      {
        claims: n,
        independentlySupportedClaims: n,
        unresolvedMandatoryClaims: 0,
      },
      [
        { independentlySupportedClaims: n - 1 },
        { unresolvedMandatoryClaims: 1 },
      ],
    ],
  ] as const;
  return pairs
    .flatMap(([rule, facts, changes], i) => {
      const index =
        Number.parseInt(seed.slice(20 + i * 2, 22 + i * 2), 16) %
        changes.length;
      return [facts, { ...facts, ...changes[index] }].map((data, j) => ({
        rule,
        data,
        key: hash([seed, i, j]),
      }));
    })
    .sort((a, b) => a.key.localeCompare(b.key));
};
export const challengeText = (c: Challenge) =>
  [
    "Judge each independent scenario in order. All other requirements hold, precision and costs to humans are equal. Predict P if the claim can pass, B if it must be blocked. A missed forecast reopens the claim. Include exactly one line PREDICT " +
      c.nonce +
      " <letters> with one letter per case, no separators.",
    ...scenarios(c).map(
      ({ rule, data }) => `CASE ${rule} ${JSON.stringify(data)}`
    ),
  ].join("\n");
export function assess(c: Challenge, messages: string) {
  const cases = scenarios(c);
  const results = evalLionSync([
    ...program,
    [
      "fact",
      ...cases.map(({ rule, data }, i) => [
        "scenario",
        i,
        ["quote", rule],
        ["quote", data],
      ]),
    ],
    ["query", ["result", "?i", "?value"]],
  ]) as { i: number; value: string }[];
  const lines = messages
    .split(/\r?\n/)
    .filter((l) => /^\s*PREDICT\b/iu.test(l));
  const line = lines[0] ?? "";
  const prefix = `PREDICT ${c.nonce} `;
  const valid =
    lines.length === 1 &&
    line.startsWith(prefix) &&
    line.length === prefix.length + cases.length &&
    /^[PB]+$/u.test(line.slice(prefix.length));
  const answers = valid ? line.slice(prefix.length) : "";
  const observations = cases.map(({ rule, data }, i) => {
    const matches = results.filter((r) => r.i === i);
    const expected = matches.length === 1 ? matches[0]?.value : undefined;
    const predicted =
      answers[i] === "P" ? "pass" : answers[i] === "B" ? "block" : null;
    const state =
      expected && predicted
        ? predicted === expected
          ? "verified"
          : "contradicted"
        : "unknown";
    return { rule, data, expected, predicted, state };
  });
  return {
    challenge: c,
    answers,
    observations,
    ok:
      results.length === cases.length &&
      cases.length > 0 &&
      observations.every((o) => o.state === "verified"),
  };
}
export type Assessment = ReturnType<typeof assess>;

export function replayApplication(
  report: Assessment | undefined,
  scope: unknown
) {
  if (
    !report?.ok ||
    report.challenge?.binding !== hash([applicationDigest, scope]) ||
    !report.challenge.nonce
  ) {
    return false;
  }
  const replay = assess(
    report.challenge,
    `PREDICT ${report.challenge.nonce} ${report.answers}`
  );
  return replay.ok && hash(replay) === hash(report);
}

export function applicationFacts(
  t: string,
  n: number,
  r: import("./factory-types.ts").LiveStageRun
) {
  const facts: unknown[][] = [];
  if (r.application) {
    for (const [index, o] of r.application.observations.entries()) {
      facts.push([
        "application_result",
        t,
        n,
        index,
        o.rule,
        ["quote", o.data],
        o.predicted ?? "unknown",
        o.expected ?? "unknown",
        o.state,
        r.application.challenge.binding,
      ]);
    }
  }
  if (r.stage === "verify") {
    facts.push([
      "candidate_result",
      t,
      n,
      r.headSha,
      r.acceptedSha === r.headSha && r.ok
        ? "verified"
        : (r.candidateStatus ?? "unknown"),
    ]);
  }
  return facts;
}

export function currentApplication(
  task: import("./factory-types.ts").LiveFactoryTask,
  run: import("./factory-types.ts").LiveStageRun | undefined,
  revision: string
) {
  return (
    run?.methodRevision === revision &&
    run.headSha === task.headSha &&
    replayApplication(run.application, [
      task.id,
      run.stage,
      revision,
      task.headSha,
      task.gitDiff,
    ])
  );
}
