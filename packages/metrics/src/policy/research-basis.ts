import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

type Row = readonly unknown[];

// AG.17 is prospective. Only this exact pre-adoption sequence of 62 beliefs
// and 606 predictions is exempt. Never extend it to make a new study pass.
const historicalDigest =
  "2d2e6c451b118ad14c98e212d3af1f6e64494cb94251aff61e58e43078910d3f";
const history = (rows: readonly Row[]) => {
  const prior = rows
    .filter(([kind]) => kind === "belief" || kind === "predicts")
    .slice(0, 668);
  const hash = createHash("sha256").update(JSON.stringify(prior)).digest("hex");
  return new Set(hash === historicalDigest ? prior : []);
};

const supplied = (value: unknown): value is string =>
  typeof value === "string" &&
  !/^(?:|todo|tbd|unknown|n\/a|pending|\?+|\.+)$/iu.test(value.trim());

// The one completed study between AG.17 and AG.18 retains its real chronology.
// Pin all 29 rows so reusing its name cannot exempt a new basis or forecast.
const beforeSelection = (rows: readonly Row[]) => {
  const study = rows.filter(([kind, id]) =>
    kind === "answer"
      ? !!id &&
        typeof id === "object" &&
        "experiment" in id &&
        id.experiment === "BASIS.1"
      : id === "BASIS.1" &&
        (kind === "research_basis" || kind === "belief" || kind === "predicts")
  );
  const hash = createHash("sha256").update(JSON.stringify(study)).digest("hex");
  return new Set(
    hash === "9795e06903ca06be981fa6630d24b5fc8f6c9733b5fd118a39eb805f20b8e5d8"
      ? study
      : []
  );
};

const textMap = (value: unknown): value is Record<string, string> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.entries(value).every(
    ([key, entry]) => supplied(key) && supplied(entry)
  );

const normalize = (text: string) =>
  text.trim().replace(/\s+/gu, " ").toLowerCase();

type Candidates = Map<string, { text: string; separates: boolean }>;

function researchAgenda(
  rows: readonly Row[],
  sources: ReadonlySet<unknown>,
  problems: Set<string>
) {
  const previous = beforeSelection(rows);
  const candidates = new Map<unknown, Candidates>();
  const choices = new Set<unknown>();
  const pending = new Set<string>();
  const reviewed = new Set<string>();
  const report = (study: unknown, detail: string) =>
    problems.add(`AG.18 ${JSON.stringify(study)} ${detail}`);

  function question(row: Row) {
    const [, study, id, text, decision, dependencies, test, outcomes] = row;
    if (
      row.length !== 8 ||
      ![study, decision, dependencies, test].every(supplied) ||
      !supplied(id) ||
      !supplied(text) ||
      !textMap(outcomes) ||
      Object.values(outcomes).some((label) => label.trim() !== label) ||
      Object.keys(outcomes).length < 2 ||
      new Set(Object.keys(outcomes).map(normalize)).size !==
        Object.keys(outcomes).length
    ) {
      report(
        study,
        "needs a question, decision, dependencies, test and predictions for competing alternatives"
      );
      return;
    }
    const questions: Candidates = candidates.get(study) ?? new Map();
    if (choices.has(study)) {
      report(study, "research_question must precede research_choice");
    }
    if (
      questions.has(id) ||
      [...questions.values()].some((q) => q.text === normalize(text))
    ) {
      report(study, `duplicate research question ${id}`);
    }
    questions.set(id, {
      text: normalize(text),
      separates: new Set(Object.values(outcomes)).size > 1,
    });
    candidates.set(study, questions);
  }

  function choice(row: Row) {
    const [, study, goal, selected, source, search, comparison, reopen] = row;
    if (
      row.length !== 8 ||
      ![study, goal, source, search, reopen].every(supplied) ||
      !sources.has(source)
    ) {
      report(
        study,
        "needs a goal, earlier source, independent search and reason to reopen"
      );
    }
    const options = candidates.get(study);
    if (!(supplied(selected) && options?.get(selected)?.separates)) {
      report(
        study,
        "select an earlier question with distinct observable predictions"
      );
    }
    if (
      !textMap(comparison) ||
      Object.keys(comparison).length !== options?.size ||
      Object.keys(comparison).some((id) => !options?.has(id))
    ) {
      report(study, "compare every candidate by ID and explain the choice");
    }
    if (choices.has(study)) {
      report(study, "duplicate research_choice");
    }
    choices.add(study);
  }

  return {
    observe(row: Row) {
      const [kind, study, claim] = row;
      if (kind === "research_question") {
        question(row);
      }
      if (kind === "research_choice") {
        choice(row);
      }
      if (
        kind === "research_basis" &&
        !previous.has(row) &&
        !choices.has(study)
      ) {
        report(study, "research_choice must precede research_basis");
      }
      if (kind === "research_review") {
        const key = JSON.stringify([study, claim]);
        if (
          row.length !== 5 ||
          !row.slice(1).every(supplied) ||
          !pending.delete(key)
        ) {
          report(
            study,
            "review the matching claim after its answers, with findings and next priority"
          );
        }
        reviewed.add(key);
      }
    },
    answer(study: unknown, row: Row) {
      if (previous.has(row)) {
        return;
      }
      const key = JSON.stringify([study, row[3]]);
      if (reviewed.has(key)) {
        report(study, "answer recorded after review of this claim");
      }
      pending.add(key);
    },
    finish() {
      for (const key of pending) {
        problems.add(`AG.18 ${key} needs a research_review after the results`);
      }
    },
  };
}

// Inspect ground facts in file order, without evaluating candidate programs.
// The existence of a citation cannot establish its relevance or reading time.
export function researchProblems(rows: readonly Row[]): string[] {
  const legacy = history(rows);
  const problems = new Set<string>();
  if (
    legacy.size === 0 &&
    rows.some(([kind, id]) => kind === "agent_order" && id === "AG.17")
  ) {
    problems.add(
      "AG.17 historical beliefs or forecasts changed. Retain the original records and append corrections."
    );
  }
  const sources = new Set<unknown>();
  const agenda = researchAgenda(rows, sources, problems);
  const bases = new Set<unknown>();
  const beliefs = new Set<unknown>();
  const forecasts = new Map<unknown, unknown[]>();
  const answers: unknown[] = [];
  const claims = new Set<unknown>();
  for (const row of rows) {
    const [kind, id, value, other] = row;
    agenda.observe(row);
    const fail = (detail: string) =>
      problems.add(`AG.17 ${JSON.stringify(id)} ${detail}`);
    if (
      kind === "source" &&
      row.length === 7 &&
      row.slice(1, 5).every(supplied)
    ) {
      sources.add(id);
    }
    if (
      kind === "claim" &&
      supplied(id) &&
      supplied(other) &&
      sources.has(value)
    ) {
      claims.add(id);
    }
    if (kind === "research_basis") {
      if (row.length !== 8 || !row.slice(1).every(supplied)) {
        fail(
          "needs a belief ID, source, location, assumptions, Lion prediction, uncertainty and test"
        );
      }
      if (!sources.has(value)) {
        fail(`needs earlier source ${String(value)}`);
      }
      if (beliefs.has(id)) {
        fail("research_basis must precede belief");
      }
      bases.add(id);
    }
    if (kind === "belief") {
      if (
        !(legacy.has(row) || (supplied(id) && supplied(value) && bases.has(id)))
      ) {
        fail("needs an earlier research_basis and a statement");
      }
      beliefs.add(id);
    }
    if (kind === "predicts" && !legacy.has(row)) {
      if (!(beliefs.has(id) && bases.has(id))) {
        fail("predicts needs an earlier grounded belief");
      }
      if (
        row.length !== 4 ||
        value == null ||
        (typeof value === "string" && !supplied(value))
      ) {
        fail("needs a forecast question and value");
      }
      if (answers.some((q) => isDeepStrictEqual(q, value))) {
        fail("prediction follows an answer for the same question");
      }
      const questions = forecasts.get(id) ?? [];
      if (questions.some((q) => isDeepStrictEqual(q, value))) {
        fail("conflicting or duplicate forecast for the same question");
      }
      questions.push(value);
      forecasts.set(id, questions);
    }
    if (kind === "answer") {
      answers.push(id);
      for (const [study, questions] of forecasts) {
        if (questions.some((q) => isDeepStrictEqual(q, id))) {
          if (!claims.has(other)) {
            fail("answer needs a claim backed by a source");
          }
          agenda.answer(study, row);
        }
      }
    }
  }
  for (const id of bases) {
    if (beliefs.has(id) && !forecasts.has(id)) {
      problems.add(
        `AG.17 ${String(id)} needs a prediction before experimenting`
      );
    }
  }
  agenda.finish();
  return [...problems];
}
