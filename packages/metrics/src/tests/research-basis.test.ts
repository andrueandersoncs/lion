import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { readProjectDecisions } from "../decision-schema.ts";
import { collectDecisionProtocolAtoms } from "../policy/decision-protocol.ts";
import { researchProblems } from "../policy/research-basis.ts";
import { REPOSITORY } from "../sources.ts";

type Row = unknown[];
const violation = (rule: "AG.17" | "AG.18", rows: Row[]) =>
  expect(researchProblems(rows)).toContainEqual(expect.stringContaining(rule));

const fixture = (n: number) => {
  const id = `study-${n}`;
  const source = [
    "source",
    "paper",
    "paper.pdf",
    "Results for each order and input",
    "Author",
    "primary",
    2020,
  ];
  const question: Row = [
    "research_question",
    id,
    "order",
    "Does rule order alter the proof?",
    "Allow rule reordering",
    "Proof replay",
    "Swap tied rules",
    { first: "Different winner", shortest: "Same winner" },
  ];
  const control: Row = [
    "research_question",
    id,
    "truth",
    "Does the answer change?",
    "Cache truth",
    "Projection",
    "Ask for truth after the swap",
    { first: "Same truth", shortest: "Same truth" },
  ];
  const choice: Row = [
    "research_choice",
    id,
    "Preserve explanations",
    "order",
    "paper",
    "Search proof checking for alternatives to first match",
    { order: "Distinguishes both models", truth: "Both models agree" },
    "Reconsider if proofs become unordered",
  ];
  const agenda = [source, question, control, choice];
  const basis = [
    "research_basis",
    id,
    "paper",
    "Section 3",
    "Finite worlds",
    "Same order",
    "Do ties matter?",
    "Swap tied rules",
  ];
  const belief = ["belief", id, "Order affects explanations"];
  const forecast = ["predicts", id, { study: id, run: n }, false];
  const claim = ["claim", "log", "paper", "The proof changed", true];
  const answer = ["answer", { run: n, study: id }, true, "log"];
  const review: Row = [
    "research_review",
    id,
    "log",
    "The selected tree changed",
    "Check replay next",
  ];
  return {
    id,
    source,
    question,
    control,
    choice,
    agenda,
    basis,
    belief,
    forecast,
    claim,
    answer,
    review,
  };
};

describe("AG.17 project research", () => {
  it.prop(
    "allows an open question, a forecast and a refutation in sequence",
    { run: Schema.Int },
    ({ run }) => {
      const { agenda, basis, belief, forecast, claim, answer, review } =
        fixture(run);
      const plan = [...agenda, basis, belief, forecast];
      expect(researchProblems([...agenda, basis])).toEqual([]);
      expect(researchProblems(plan)).toEqual([]);
      expect(researchProblems([...plan, claim, answer, review])).toEqual([]);
      violation("AG.17", [basis, ...agenda, belief, forecast]);
      for (const mutation of [
        [belief, basis, forecast],
        [belief, forecast],
        [basis, forecast, belief],
        [basis, belief],
        [basis, belief, claim, answer, forecast],
        [basis, belief, forecast, answer, review],
        [basis, belief, forecast, forecast.with(3, true)],
        [basis.with(2, "other"), belief, forecast],
        [basis.with(1, "other"), belief, forecast],
      ]) {
        violation("AG.17", [...agenda, ...mutation]);
      }
    }
  );
  it.prop(
    "requires the source identity and each field of the research basis",
    {
      run: Schema.Int,
      blank: Schema.Literals([" ", "TODO", "?", "pending", "N/A"]),
    },
    ({ run, blank }) => {
      const { source, agenda, basis, belief, forecast } = fixture(run);
      for (let i = 1; i < basis.length; i++) {
        violation("AG.17", [...agenda, basis.with(i, blank), belief, forecast]);
      }
      for (let i = 1; i <= 4; i++) {
        violation("AG.17", [
          source.with(i, blank),
          ...agenda.slice(1),
          basis,
          belief,
          forecast,
        ]);
      }
    }
  );
  it.prop(
    "reports omitted and late evidence to policy against the project file",
    { run: Schema.Int },
    ({ run }) => {
      const { source, agenda, basis, belief, forecast, claim, answer, review } =
        fixture(run);
      const root = mkdtempSync(join(tmpdir(), "lion-study-"));
      try {
        mkdirSync(join(root, "factory"));
        const problems = (rows: Row[]) => {
          const file = "factory/project.json";
          const program = JSON.parse(
            readFileSync(join(REPOSITORY, file), "utf8")
          );
          program.push(["begin", ["fact", ...rows]]);
          writeFileSync(join(root, file), JSON.stringify(program));
          return collectDecisionProtocolAtoms(root)
            .flatMap((atom) =>
              Array.isArray(atom) &&
              atom[0] === "decision_schema_problem" &&
              atom[1][1] === file
                ? [atom[2][1]]
                : []
            )
            .join("\n");
        };
        const study = [basis, belief, forecast, claim, answer];
        expect(problems([...agenda, ...study, review])).not.toMatch(
          /AG\.1[78]/u
        );
        expect(problems([...agenda, belief, forecast])).toContain("AG.17");
        expect(problems([...agenda, belief, basis, forecast])).toContain(
          "AG.17"
        );
        expect(problems([source, ...study, review])).toContain("AG.18");
        expect(problems([...agenda, ...study])).toContain("AG.18");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "only exempts the recorded pre-adoption studies",
    {
      kind: Schema.Literals(["belief", "predicts"]),
    },
    ({ kind }) => {
      const { facts } = readProjectDecisions(REPOSITORY);
      expect(researchProblems(facts)).toEqual([]);
      const index = facts.findIndex(([tag]) => tag === kind);
      const original = facts[index];
      if (!original) {
        throw new Error("missing historical study");
      }
      const amended = facts.with(index, original.with(2, "amended"));
      expect(researchProblems(amended).join(" ")).toContain("historical");
      expect(researchProblems([...facts, [...original]])).not.toEqual([]);
    },
    { arbitrary: { runs: 3 } }
  );
});

describe("AG.18 research priorities", () => {
  it.prop(
    "cannot reuse the pre-selection study ID for changed evidence",
    { field: Schema.Literals([3, 4, 5, 6, 7]) },
    ({ field }) => {
      const { facts } = readProjectDecisions(REPOSITORY);
      const index = facts.findIndex(
        ([tag, id]) => tag === "research_basis" && id === "BASIS.1"
      );
      const row = facts[index];
      if (!row) {
        throw new Error("Missing pre-selection study");
      }
      violation(
        "AG.18",
        facts.with(index, row.with(field, "revised after adoption"))
      );
    },
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "compares exactly the candidates on record and selects a separating test",
    { run: Schema.Int, reverse: Schema.Boolean },
    ({ run, reverse }) => {
      const { source, question, control, choice, basis } = fixture(run);
      const questions = reverse ? [control, question] : [question, control];
      const candidates = [source, ...questions];
      expect(researchProblems(candidates)).toEqual([]);
      expect(researchProblems([...candidates, choice, basis])).toEqual([]);
      const single = choice.with(6, {
        order: "Only test within the specified scope",
      });
      expect(researchProblems([source, question, single])).toEqual([]);
      for (const mutation of [
        [source, question, single, control],
        [source, basis],
        [...candidates, basis, choice],
        [...candidates, choice, basis.with(1, "other")],
        [...questions, choice, source],
        [...candidates, choice, choice],
        [...candidates, question.with(3, "Another question")],
        [...candidates, question.with(2, "another")],
        [...candidates, choice.with(3, "absent")],
        [...candidates, choice.with(3, "truth")],
        [...candidates, choice.with(4, "absent")],
        [...candidates, choice.with(6, { order: "Only explanation" })],
        [
          ...candidates,
          choice.with(6, { order: "First", truth: "Later", absent: "Other" }),
        ],
        [...candidates, choice.with(6, { order: "First", truth: " " })],
      ]) {
        violation("AG.18", mutation);
      }
    }
  );
  it.prop(
    "rejects incomplete comparisons and unnamed or missing predictions",
    { run: Schema.Int, blank: Schema.Literals([" ", "TODO", "?"]) },
    ({ run, blank }) => {
      const { agenda, question, choice, source, control } = fixture(run);
      for (const row of [question, choice]) {
        for (let i = 1; i < row.length; i++) {
          violation(
            "AG.18",
            agenda.with(agenda.indexOf(row), row.with(i, blank))
          );
        }
      }
      for (const outcomes of [
        { only: "Same answer" },
        { first: "Yes", " FIRST ": "No", second: "Yes" },
        { first: "Yes", second: " Yes " },
        { first: "Yes", second: blank },
        { [blank]: "No", other: "Yes" },
        ["yes", "no"],
        null,
      ]) {
        violation("AG.18", [
          source,
          question,
          control.with(7, outcomes),
          choice,
        ]);
      }
    }
  );
  it.prop(
    "requires a review after the last result for each study and claim",
    { run: Schema.Int },
    ({ run }) => {
      const { id, agenda, basis, belief, forecast, claim, answer, review } =
        fixture(run);
      const second = { study: id, metric: "replay", run };
      const plan = [
        ...agenda,
        basis,
        belief,
        forecast,
        forecast.with(2, second),
        claim,
        answer,
      ];
      const more = answer.with(1, second);
      const separate = [...plan, claim.with(1, "other"), more.with(3, "other")];
      expect(researchProblems([...plan, more, review])).toEqual([]);
      expect(
        researchProblems([...separate, review, review.with(2, "other")])
      ).toEqual([]);
      for (const mutation of [
        plan,
        [...plan, review, more],
        [...plan, review, review],
        [...separate, review],
        [...plan, review, review.with(2, "unrelated")],
        [...plan, review.with(1, "other")],
        [...plan, review.with(3, " ")],
        [...plan, review.with(4, " ")],
      ]) {
        violation("AG.18", mutation);
      }
    }
  );
});
