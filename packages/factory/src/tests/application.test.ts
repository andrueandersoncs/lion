import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import {
  assess,
  challengeFor,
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
