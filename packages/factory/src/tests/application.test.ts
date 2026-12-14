import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { heldAssertion } from "../acceptance.ts";
import {
  assess,
  challengeFor,
  judge,
  replayApplication,
  scenarios,
} from "../application.ts";
import { reviewAcknowledged } from "../factory-exec.ts";

it.prop(
  "requires a fresh complete forecast and rejects a changed answer, scope, receipt or observation",
  { n: Schema.Int },
  ({ n }) => {
    const c = challengeFor(n);
    const cases = scenarios(c);
    const answers = cases
      .map(({ data }) => {
        if ("options" in data) {
          return data.options === 1 &&
            data.stoppingEvidence &&
            data.untestedDiscriminatingAlternatives + data.unmitigatedCosts ===
              0
            ? "P"
            : "B";
        }
        if ("revision" in data) {
          return data.revision === data.testedRevision &&
            data.observed === data.forecast &&
            data.mutants === data.detectedMutants
            ? "P"
            : "B";
        }
        if ("claims" in data) {
          return data.independentlySupportedClaims === data.claims &&
            data.unresolvedMandatoryClaims === 0
            ? "P"
            : "B";
        }
        if ("activeSources" in data) {
          return data.unresolvedConflicts === 0 &&
            data.activeSources === data.consultedActiveSources
            ? "P"
            : "B";
        }
        return data.chosenCorrectCoverage === data.bestCorrectCoverage
          ? "P"
          : "B";
      })
      .join("");
    const prefix = `PREDICT ${c.nonce} `;
    const line = prefix + answers;
    const receipt = `RECEIVED ${c.nonce}`;
    const message = `${line}\n${receipt}\nVERDICT: APPROVED`;
    const report = assess(c, message);
    expect(report.ok).toBe(true);
    expect(reviewAcknowledged(message, receipt, report)).toBe(true);
    expect(
      reviewAcknowledged(`${receipt}\nVERDICT: APPROVED`, receipt, report)
    ).toBe(false);
    expect(reviewAcknowledged(message, `${receipt}0`, report)).toBe(false);
    expect(
      reviewAcknowledged(
        `VERDICT: CHANGES_REQUESTED\n${" ".repeat(35_000)}\n${message}`,
        receipt,
        report
      )
    ).toBe(false);
    expect(replayApplication(report, n)).toBe(true);
    expect(replayApplication(report, String(n))).toBe(false);
    expect(replayApplication({ ...report, observations: [] }, n)).toBe(false);
    const i = Math.abs(n) % answers.length;
    const altered =
      prefix +
      answers.slice(0, i) +
      (answers[i] === "P" ? "B" : "P") +
      answers.slice(i + 1);
    const wrong = assess(c, altered);
    expect(wrong.ok).toBe(false);
    expect(
      wrong.observations.filter((x) => x.state === "contradicted")
    ).toHaveLength(1);
    for (const malformed of [
      `${line}\n${line}`,
      line.slice(0, -1),
      `${line}B`,
      `PREDICT stale ${answers}`,
      receipt,
    ]) {
      const incomplete = assess(c, malformed);
      expect(incomplete.ok).toBe(false);
      expect(incomplete.observations.every((o) => o.state === "unknown")).toBe(
        true
      );
    }
  },
  { arbitrary: { runs: 12 } }
);

const policy = JSON.parse(
  readFileSync(join(import.meta.dirname, "../lion/application.json"), "utf8")
);
it.prop(
  "prefers correct coverage regardless of agent effort and reopens the search on new information",
  { n: Schema.Int, work: Schema.Int },
  ({ n, work }) => {
    const options = Math.abs(n) + 1;
    const facts = {
      options,
      distinctOptions: options,
      untestedDiscriminatingAlternatives: 0,
      unmitigatedCosts: 0,
      stoppingEvidence: true,
    };
    const base = { bestCorrectCoverage: options, agentHours: Math.abs(work) };
    const values = evalLionSync([
      ...policy,
      [
        "fact",
        [
          "scenario",
          1,
          "K.priority",
          ["quote", { ...base, chosenCorrectCoverage: options }],
        ],
        [
          "scenario",
          2,
          "K.priority",
          [
            "quote",
            { ...base, chosenCorrectCoverage: options - 1, agentHours: 0 },
          ],
        ],
        ["scenario", 3, "K.search", ["quote", facts]],
        [
          "scenario",
          4,
          "K.search",
          ["quote", { ...facts, untestedDiscriminatingAlternatives: 1 }],
        ],
        [
          "scenario",
          5,
          "K.search",
          ["quote", { ...facts, options: options + 1 }],
        ],
      ],
      ["find", "?i", ["satisfied", "?i"]],
    ]);
    expect(values).toEqual([1, 3]);
  }
);

it.prop(
  "changing the governing facts reverses the same proposal and missing evidence stays unknown",
  { n: Schema.Int },
  ({ n }) => {
    const c = challengeFor(n);
    const k = Math.abs(n) + 1;
    const cases = [
      [
        "K.recall",
        { activeSources: k, consultedActiveSources: k, unresolvedConflicts: 0 },
        "activeSources",
      ],
      [
        "K.priority",
        { bestCorrectCoverage: k, chosenCorrectCoverage: k, agentHours: 0 },
        "bestCorrectCoverage",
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
        "untestedDiscriminatingAlternatives",
      ],
      [
        "K.experiment",
        {
          forecast: k,
          observed: k,
          revision: "a",
          testedRevision: "a",
          mutants: k,
          detectedMutants: k,
        },
        "forecast",
      ],
      [
        "K.evidence",
        {
          claims: k,
          independentlySupportedClaims: k,
          unresolvedMandatoryClaims: 0,
        },
        "claims",
      ],
    ] as const;
    const empty = [
      {
        rule: "K.recall",
        data: {
          activeSources: 0,
          consultedActiveSources: 0,
          unresolvedConflicts: 0,
        },
      },
      {
        rule: "K.evidence",
        data: {
          claims: 0,
          independentlySupportedClaims: 0,
          unresolvedMandatoryClaims: 0,
        },
      },
      {
        rule: "K.experiment",
        data: {
          forecast: k,
          observed: k,
          revision: "a",
          testedRevision: "a",
          mutants: 0,
          detectedMutants: 0,
        },
      },
    ];
    expect(judge(c, empty)).toEqual(empty.map(() => undefined));
    for (const [rule, data, key] of cases) {
      const facts: Record<string, number | string | boolean> = data;
      const malformed = Object.keys(data).flatMap((field) =>
        [null, "", -1, 0.5].map((value) => ({ ...data, [field]: value }))
      );
      expect(
        judge(
          c,
          malformed.map((x) => ({ rule, data: x }))
        )
      ).toEqual(malformed.map(() => undefined));
      const changes = [
        data,
        { ...data, [key]: Number(facts[key]) + 1 },
        ...Object.keys(data).map((field) =>
          Object.fromEntries(
            Object.entries(data).filter(([name]) => name !== field)
          )
        ),
        data,
      ];
      expect(
        judge(
          c,
          changes.map((x) => ({ rule, data: x }))
        )
      ).toEqual([
        "pass",
        "block",
        ...Object.keys(data).map(() => undefined),
        "pass",
      ]);
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "calibration distinguishes a held assertion from a crash or unrelated failure",
  { n: Schema.Int },
  ({ n }) => {
    const file = `cases/held-${n}.test.ts`;
    const stack = `\n    at /checkout/${file}:12:4`;
    const failure = `Failure: AssertionError: expected true to be false${stack}`;
    expect(heldAssertion([failure], file)).toBe(true);
    const wrapped = `Failure: AssertionError: expected true to be false\n    at Proxy (/tmp/node_modules/vitest/dist/core.js:10:2)${stack}`;
    expect(heldAssertion([wrapped], file)).toBe(true);
    const nested = `AssertionError: internal invariant failed\n    at helper (/tmp/src/helper.ts:10:2)${stack}`;
    expect(heldAssertion([nested], file)).toBe(false);
    expect(heldAssertion([failure], file, 13)).toBe(false);
    expect(heldAssertion([failure], file, 12)).toBe(true);
    const crash = `TypeError: crash${stack}`;
    expect(heldAssertion([crash], file)).toBe(false);
    expect(heldAssertion([failure], `other/${file}`)).toBe(false);
    expect(heldAssertion([failure, failure], file)).toBe(false);
    expect(heldAssertion([], file)).toBe(false);
  }
);
