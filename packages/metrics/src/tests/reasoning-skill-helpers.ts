/**
 * Shared constants, normalization helpers, and scores-and-directions plain
 * model for `reasoning-skill.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Arbitrary } from "effect";
import { canonical } from "../lion.ts";
import { REPOSITORY } from "../sources.ts";
import { between, element } from "./generators.ts";

export const SKILL = join(REPOSITORY, "skills/lion-reasoning");

export const core = JSON.parse(
  readFileSync(join(SKILL, "assets/core.json"), "utf8")
) as unknown;

export const quoted = (value: unknown) => ["quote", value];

/** A cell of a row, with every list in it taken as a set. */
const cell = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => canonical(cell(item))))].sort();
  }
  return typeof value === "object" && value !== null
    ? Object.fromEntries(
        Object.entries(value).map(([key, part]) => [key, cell(part)])
      )
    : value;
};

/** Each answer as a set of rows: the rules say which rows there are. */
export const asSets = (answers: Record<string, readonly unknown[]>) =>
  Object.fromEntries(
    Object.entries(answers).map(([name, rows]) => [
      name,
      [
        ...new Set(
          rows.map((row) =>
            canonical(Array.isArray(row) ? row.map(cell) : cell(row))
          )
        ),
      ].sort(),
    ])
  );

export const unique = <A>(items: readonly A[]) => [
  ...new Map(items.map((item) => [canonical(item), item])).values(),
];

export const ask = (columns: readonly string[], goal: readonly unknown[]) => [
  "find",
  ["array/make", ...columns],
  goal,
];

export const KINDS = ["ran", "read", "told", "recalled"] as const;
export const HEARD = new Set(["told", "recalled"]);
export const NOW = "now";

// ----------------------------------------------------- scores and directions

export type Better = "lower" | "higher";

export interface Run {
  /** The hash its source depended on, or null when it depends on nothing. */
  readonly hash: number | null;
  readonly kind: (typeof KINDS)[number];
  readonly question: string;
  readonly source: string;
  readonly tries: string | undefined;
  readonly value: number | boolean;
}

export interface Trial {
  readonly asked: readonly string[];
  readonly better: Readonly<Record<string, Better>>;
  readonly directions: readonly {
    /** The problems it says it addresses. */
    readonly addresses: readonly string[];
    readonly id: string;
    readonly needs: readonly [string, boolean] | undefined;
    readonly patience: number;
  }[];
  /**
   * Beliefs formed in a version, numbered from 1, or in none when 0. One
   * that `tries` a direction is what an experiment of it was expected to do.
   */
  readonly expectations: readonly {
    readonly id: string;
    readonly predicts: readonly (readonly [string, number | boolean])[];
    readonly since: number;
    readonly tries: string | undefined;
  }[];
  /** Whether the first score counts only where the check is 0. */
  readonly guarded: boolean;
  /** What the watched path holds in each version, numbered from 1. */
  readonly hashes: readonly number[];
  /** Things wrong, each the question and the value that show it. */
  readonly problems: readonly {
    readonly id: string;
    readonly question: string;
    readonly value: number | boolean;
  }[];
  readonly runs: readonly Run[];
}

const SCORES = ["q0", "q1"];
const CHECK = "g";
const NEEDS = ["n0", "n1"];
/** What a problem can be about: the check, or a question with a yes or no. */
const TROUBLES = [CHECK, "n0"];
/** The value a question of a run takes for a number from a generator. */
const answerFor = (q: string, value: number) =>
  q.startsWith("n") ? value % 2 === 1 : value % 2;
const questionOf = (q: string) =>
  q.startsWith("n") ? { need: q } : { topic: q };

/**
 * A few versions of one watched path, scores of both kinds run in them,
 * a check the first score may require, and directions whose experiments
 * are some of those runs, some needing a question the user may answer.
 * Values are few, so versions often tie, improve, and fall back. Problems
 * show on the check and on a yes-or-no question; directions say which they
 * address, and beliefs formed in a version predict answers, some of them as
 * what an experiment of a direction was expected to do.
 */
export const trial: Arbitrary.Arbitrary<Trial> = Arbitrary.map(
  Arbitrary.all({
    asked: Arbitrary.array(between(0, 1), { maxLength: 2 }),
    better: Arbitrary.array(between(0, 1), { minLength: 2, maxLength: 2 }),
    directions: Arbitrary.array(
      Arbitrary.all({
        addresses: between(0, 3),
        needs: between(0, 3),
        patience: between(1, 2),
        value: between(0, 1),
      }),
      { minLength: 1, maxLength: 3 }
    ),
    expectations: Arbitrary.array(
      Arbitrary.all({
        predicts: Arbitrary.array(
          Arbitrary.all([between(0, 4), between(0, 1)]),
          { minLength: 1, maxLength: 3 }
        ),
        since: between(0, 5),
        tries: between(0, 2),
      }),
      { maxLength: 4 }
    ),
    guarded: between(0, 1),
    hashes: Arbitrary.array(between(0, 3), { minLength: 2, maxLength: 5 }),
    problems: Arbitrary.array(Arbitrary.all([between(0, 1), between(0, 1)]), {
      minLength: 1,
      maxLength: 3,
    }),
    runs: Arbitrary.array(
      Arbitrary.all({
        at: between(0, 9),
        kind: element([...KINDS]),
        question: between(0, 9),
        tries: between(0, 4),
        user: between(0, 1),
        value: between(0, 9),
      }),
      { maxLength: 14 }
    ),
  }),
  ({
    asked,
    better,
    directions,
    expectations,
    guarded,
    hashes,
    problems,
    runs,
  }) => {
    const ids = directions.map((_, at) => `d${at}`);
    const troubles = problems.map(([q, value], at) => ({
      id: `p${at}`,
      question: TROUBLES[q] as string,
      value: answerFor(TROUBLES[q] as string, value),
    }));
    return {
      asked: [...new Set(asked.map((at) => NEEDS[at] as string))],
      better: Object.fromEntries(
        SCORES.map((q, at) => [q, better[at] === 0 ? "lower" : "higher"])
      ),
      directions: directions.map((direction, at) => ({
        addresses: troubles
          .filter(
            (_, which) => Math.floor(direction.addresses / 2 ** which) % 2
          )
          .map((problem) => problem.id),
        id: ids[at] as string,
        needs:
          direction.needs < 2
            ? [NEEDS[direction.needs] as string, direction.value === 1]
            : undefined,
        patience: direction.patience,
      })),
      expectations: expectations.map((expectation, at) => ({
        id: `e${at}`,
        predicts: unique(
          expectation.predicts.map(([q, value]) => {
            const question = [...TROUBLES, "q1", ...TROUBLES][q] as string;
            return [
              question,
              question === "q1" ? value : answerFor(question, value),
            ] as const;
          })
        ),
        since: Math.min(expectation.since, hashes.length),
        tries: ids[expectation.tries],
      })),
      guarded: guarded === 1,
      hashes,
      problems: troubles,
      runs: runs.map((run, at) => {
        const question = [
          "q0",
          "q1",
          CHECK,
          "n0",
          "n1",
          "q0",
          "q1",
          CHECK,
          "n0",
          CHECK,
        ][run.question] as string;
        const needed = question.startsWith("n");
        const byUser = needed && run.user === 1;
        let value: number | boolean = run.value;
        if (needed) {
          value = run.value % 2 === 1;
        } else if (question === CHECK) {
          value = run.value % 2;
        }
        return {
          hash:
            byUser || run.at === 9
              ? null
              : (hashes[run.at % hashes.length] as number),
          kind: byUser ? "told" : run.kind,
          question,
          source: byUser ? "user" : `s${at}`,
          tries: needed ? undefined : ids[run.tries],
          value,
        };
      }),
    };
  }
);

/** Version names as the skill gives them: one per state, `now` its own. */
const namesOf = (hashes: readonly number[]) =>
  hashes.map((hash, at) => {
    if (at === hashes.length - 1) {
      return NOW;
    }
    const earlier = hashes.indexOf(hash);
    return `v${earlier}`;
  });

export const trialProgram = (given: Trial) => {
  const names = namesOf(given.hashes);
  const states = unique(
    names.map((name, at) => [name, given.hashes[at] as number] as const)
  );
  const sources = unique(
    given.runs.map((run) => [run.source, run.kind, run.hash] as const)
  );
  return [
    "begin",
    core,
    [
      "fact",
      ...sources.flatMap(([id, kind, hash]) => [
        ["source", quoted(id), quoted(kind), quoted("w")],
        ...(hash === null
          ? []
          : [["about", quoted(id), quoted("p"), quoted(`h${hash}`)]]),
      ]),
      ...given.runs.flatMap((run, at) => [
        [
          "observed",
          quoted(`o${at}`),
          quoted(run.source),
          quoted("q"),
          quoted(questionOf(run.question)),
          run.value,
        ],
        ...(run.tries === undefined
          ? []
          : [["tries", quoted(`o${at}`), quoted(run.tries)]]),
      ]),
      ...SCORES.map((q) => [
        "scored",
        quoted(questionOf(q)),
        quoted(given.better[q]),
      ]),
      ...(given.guarded
        ? [["requires", quoted(questionOf("q0")), quoted(questionOf(CHECK)), 0]]
        : []),
      ...given.problems.map((problem) => [
        "problem",
        quoted(problem.id),
        quoted("s"),
        quoted(questionOf(problem.question)),
        problem.value,
      ]),
      ...given.expectations.flatMap((expectation) => [
        ["belief", quoted(expectation.id), quoted("s")],
        ...(expectation.since === 0
          ? []
          : [["since", quoted(expectation.id), expectation.since]]),
        ...expectation.predicts.map(([q, value]) => [
          "predicts",
          quoted(expectation.id),
          quoted(questionOf(q)),
          value,
        ]),
        ...(expectation.tries === undefined
          ? []
          : [["expects", quoted(expectation.tries), quoted(expectation.id)]]),
      ]),
      ...given.directions.flatMap((direction) => [
        ["direction", quoted(direction.id), quoted("s"), direction.patience],
        ...direction.addresses.map((problem) => [
          "addresses",
          quoted(direction.id),
          quoted(problem),
        ]),
        ...(direction.needs === undefined
          ? []
          : [
              [
                "needs",
                quoted(direction.id),
                quoted(questionOf(direction.needs[0])),
                direction.needs[1],
              ],
            ]),
      ]),
      ...given.asked.map((q) => ["ask", quoted(questionOf(q)), "user"]),
      ...names.map((name, at) => ["version", quoted(name), at + 1]),
      ...states.map(([name, hash]) => [
        "at",
        quoted(name),
        quoted("p"),
        quoted(`h${hash}`),
      ]),
    ],
    {
      addresses: ask(["?d", "?p"], ["addresses", "?d", "?p"]),
      best: ask(["?q", "?v"], ["best", "?q", "?v"]),
      blocked: ask(["?d", "?q"], ["blocked", "?d", "?q"]),
      borne: ask(
        ["?b", "?q", "?v", "?o"],
        ["borne_out", "?b", "?q", "?v", "?o"]
      ),
      carried: ask(["?d", "?q"], ["carried", "?d", "?q"]),
      contradicted: ask(
        ["?b", "?q", "?p", "?f", "?o"],
        ["contradicted", "?b", "?q", "?p", "?f", "?o"]
      ),
      disputed: ask(["?q", "?vs"], ["disputed", "?q", "?vs"]),
      exhausted: ["find", "?d", ["exhausted", "?d"]],
      experiment: ask(["?d", "?v"], ["experiment", "?d", "?v"]),
      fixed: ask(["?d", "?v", "?p", "?o"], ["fixed", "?d", "?v", "?p", "?o"]),
      improved: ask(
        ["?q", "?v", "?b", "?a"],
        ["improved", "?q", "?v", "?b", "?a"]
      ),
      live: ["find", "?d", ["live", "?d"]],
      unfixed: ask(
        ["?d", "?v", "?p", "?f", "?o"],
        ["unfixed", "?d", "?v", "?p", "?f", "?o"]
      ),
      paid: ask(["?d", "?v", "?q"], ["paid_off", "?d", "?v", "?q"]),
      progress: ask(
        ["?d", "?t", "?p", "?m"],
        ["progress", "?d", "?t", "?p", "?m"]
      ),
      regressed: ask(["?q", "?n", "?b"], ["regressed", "?q", "?n", "?b"]),
      ruled: ask(
        ["?d", "?q", "?n", "?f"],
        ["ruled_out", "?d", "?q", "?n", "?f"]
      ),
      score: ask(
        ["?v", "?q", "?b", "?w"],
        ["score_in", "?v", "?q", "?b", "?w"]
      ),
      targets: ask(
        ["?d", "?v", "?p", "?b"],
        ["targets", "?d", "?v", "?p", "?b"]
      ),
      unmet: ask(["?v", "?s", "?q", "?n"], ["unmet", "?v", "?s", "?q", "?n"]),
    },
  ];
};

/**
 * What the skill says scores and directions derive, the plain way. A
 * version's runs of a score are its range, unless a run of what the score
 * requires there says otherwise; a version improves a score when its worst
 * run beats the best that every version before it was sure to give. A direction's
 * experiment is the first version its run speaks for; it pays off when it
 * improves a score or fixes a problem it targets, and misses otherwise, and a
 * direction is set aside after as many misses in a
 * row as its patience, when the user has not decided what it needs, or when
 * what it needs is answered otherwise. Its experiments say nothing about a
 * score that none of them ran with an earlier version to beat. A belief that
 * tries a direction is judged in the version it was formed in and no other;
 * where it predicts a problem's question otherwise than the problem shows,
 * that experiment targets the problem, and fixed it or not by what the
 * version answers.
 */
export const trialExpected = (given: Trial) => {
  const names = namesOf(given.hashes);
  const hashOf = (name: string) => given.hashes[names.indexOf(name)];
  const first = (name: string) => names.indexOf(name) + 1;
  const versions = [...new Set(names)];
  const runs = given.runs.map((run, at) => ({ ...run, id: `o${at}` }));
  const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
  const answersIn = (name: string) => {
    const valid = runs.filter(
      (run) => run.hash === null || run.hash === hashOf(name)
    );
    return valid.filter(
      (run) =>
        !(
          HEARD.has(run.kind) &&
          valid.some(
            (by) =>
              !HEARD.has(by.kind) &&
              by.question === run.question &&
              !same(by.value, run.value)
          )
        )
    );
  };
  const valuesIn = (name: string, q: string) =>
    answersIn(name)
      .filter((run) => run.question === q)
      .map((run) => run.value);
  const unmet = (name: string, q: string) =>
    given.guarded &&
    q === "q0" &&
    valuesIn(name, q).length > 0 &&
    (!valuesIn(name, CHECK).some((value) => same(value, 0)) ||
      valuesIn(name, CHECK).some((value) => !same(value, 0)));
  const rangeIn = (name: string, q: string) => {
    const values = valuesIn(name, q) as number[];
    return values.length === 0 || unmet(name, q)
      ? undefined
      : ([Math.min(...values), Math.max(...values)] as const);
  };
  const lower = (q: string) => given.better[q] === "lower";
  const ranges = (q: string, keep: (name: string) => boolean) =>
    versions.filter(keep).flatMap((name) => {
      const range = rangeIn(name, q);
      return range === undefined ? [] : [range];
    });
  // The best a score is sure to give: the best of the versions' worst runs.
  const bestOf = (q: string) => {
    const all = ranges(q, () => true);
    if (all.length === 0) {
      return undefined;
    }
    return lower(q)
      ? Math.min(...all.map(([, high]) => high))
      : Math.max(...all.map(([low]) => low));
  };
  // A version improves a score when its worst run beats the best that every
  // version before it was sure to give: the best of their worst runs.
  const improved = SCORES.flatMap((q) =>
    versions.flatMap((name) => {
      const range = rangeIn(name, q);
      const before = ranges(q, (u) => first(u) < first(name));
      if (range === undefined || before.length === 0) {
        return [];
      }
      if (lower(q)) {
        const sure = Math.min(...before.map(([, h]) => h));
        return range[1] < sure ? [[questionOf(q), name, sure, range[1]]] : [];
      }
      const sure = Math.max(...before.map(([l]) => l));
      return range[0] > sure ? [[questionOf(q), name, sure, range[0]]] : [];
    })
  );
  const experimentsOf = (id: string) =>
    unique(
      runs.flatMap((run) => {
        if (run.tries !== id) {
          return [];
        }
        const valid = versions.filter(
          (name) => run.hash === null || run.hash === hashOf(name)
        );
        if (valid.length === 0) {
          return [];
        }
        const n = Math.min(...valid.map(first));
        return [names[n - 1] as string];
      })
    );
  const formedIn = (since: number) =>
    since === 0 ? [] : [names[since - 1] as string];
  const targets = given.expectations.flatMap((expectation) =>
    expectation.tries === undefined
      ? []
      : expectation.predicts.flatMap(([q, predicted]) =>
          given.problems
            .filter(
              (problem) =>
                problem.question === q && !same(problem.value, predicted)
            )
            .flatMap((problem) =>
              formedIn(expectation.since).map((name) => ({
                direction: expectation.tries as string,
                expectation,
                name,
                predicted,
                problem,
              }))
            )
        )
  );
  const outcomes = targets.flatMap((target) =>
    answersIn(target.name)
      .filter((run) => run.question === target.problem.question)
      .map((run) => ({ ...target, run }))
  );
  const paidOf = (id: string) =>
    unique(
      experimentsOf(id).flatMap((name) => [
        ...improved
          .filter(([, v]) => v === name)
          .map(([q]) => [id, name, q] as const),
        ...outcomes
          .filter(
            (outcome) =>
              outcome.direction === id &&
              outcome.name === name &&
              same(outcome.run.value, outcome.predicted)
          )
          .map(
            (outcome) =>
              [id, name, questionOf(outcome.problem.question)] as const
          ),
      ])
    );
  const missesOf = (id: string) => {
    const paid = paidOf(id).map(([, name]) => first(name));
    const last = paid.length === 0 ? undefined : Math.max(...paid);
    return experimentsOf(id).filter(
      (name) =>
        !paid.includes(first(name)) &&
        (last === undefined || first(name) > last)
    );
  };
  const undecided = (q: string) =>
    given.asked.includes(q) &&
    !runs.some((run) => run.source === "user" && run.question === q);
  const answersNow = (q: string) => valuesIn(NOW, q);
  const blockedOf = (direction: Trial["directions"][number]) =>
    direction.needs !== undefined &&
    (undecided(direction.needs[0]) ||
      answersNow(direction.needs[0]).length === 0)
      ? [[direction.id, questionOf(direction.needs[0])]]
      : [];
  const ruledOf = (direction: Trial["directions"][number]) => {
    const needs = direction.needs;
    if (needs === undefined || undecided(needs[0])) {
      return [];
    }
    return unique(answersNow(needs[0]))
      .filter((found) => !same(found, needs[1]))
      .map((found) => [direction.id, questionOf(needs[0]), needs[1], found]);
  };
  const exhausted = given.directions
    .filter((direction) => missesOf(direction.id).length >= direction.patience)
    .map((direction) => direction.id);
  const now = (q: string) => rangeIn(NOW, q);
  const judgedIn = (expectation: Trial["expectations"][number]) =>
    expectation.tries === undefined
      ? unique(names.filter((_, at) => at + 1 >= expectation.since))
      : formedIn(expectation.since);
  const judged = given.expectations.flatMap((expectation) =>
    expectation.predicts.flatMap(([q, predicted]) =>
      judgedIn(expectation).flatMap((name) =>
        answersIn(name)
          .filter((run) => run.question === q)
          .map((run) => ({ expectation, name, predicted, q, run }))
      )
    )
  );
  return {
    addresses: unique([
      ...given.directions.flatMap((direction) =>
        direction.addresses.map((problem) => [direction.id, problem])
      ),
      ...targets.map((target) => [target.direction, target.problem.id]),
    ]),
    best: SCORES.flatMap((q) => {
      const best = bestOf(q);
      return best === undefined ? [] : [[questionOf(q), best]];
    }),
    blocked: given.directions.flatMap(blockedOf),
    borne: judged
      .filter(({ predicted, run }) => same(run.value, predicted))
      .map(({ expectation, predicted, q, run }) => [
        expectation.id,
        questionOf(q),
        predicted,
        run.id,
      ]),
    // A direction's experiments speak for a score when one of them ran it in
    // a version that an earlier version's runs can be compared with.
    carried: given.directions.flatMap((direction) =>
      experimentsOf(direction.id).length === 0
        ? []
        : SCORES.filter(
            (q) =>
              !experimentsOf(direction.id).some(
                (name) =>
                  valuesIn(name, q).length > 0 &&
                  ranges(q, (u) => first(u) < first(name)).length > 0
              )
          ).map((q) => [direction.id, questionOf(q)])
    ),
    contradicted: judged
      .filter(({ predicted, run }) => !same(run.value, predicted))
      .map(({ expectation, predicted, q, run }) => [
        expectation.id,
        questionOf(q),
        predicted,
        run.value,
        run.id,
      ]),
    // The runs of a score differ by nature; only other questions are disputed.
    disputed: [CHECK, ...NEEDS].flatMap((q) => {
      const values = unique(answersNow(q));
      return values.length > 1 ? [[questionOf(q), values]] : [];
    }),
    exhausted,
    experiment: given.directions.flatMap((direction) =>
      experimentsOf(direction.id).map((name) => [direction.id, name])
    ),
    fixed: outcomes
      .filter(({ predicted, run }) => same(run.value, predicted))
      .map(({ direction, name, problem, run }) => [
        direction,
        name,
        problem.id,
        run.id,
      ]),
    improved,
    live: given.directions
      .filter(
        (direction) =>
          !exhausted.includes(direction.id) &&
          blockedOf(direction).length === 0 &&
          ruledOf(direction).length === 0
      )
      .map((direction) => direction.id),
    unfixed: outcomes
      .filter(({ predicted, run }) => !same(run.value, predicted))
      .map(({ direction, name, problem, run }) => [
        direction,
        name,
        problem.id,
        run.value,
        run.id,
      ]),
    paid: given.directions.flatMap((direction) => paidOf(direction.id)),
    progress: given.directions.map((direction) => [
      direction.id,
      experimentsOf(direction.id).length,
      unique(paidOf(direction.id).map(([, name]) => name)).length,
      missesOf(direction.id).length,
    ]),
    regressed: SCORES.flatMap((q) => {
      const range = now(q);
      const best = bestOf(q);
      if (range === undefined || best === undefined) {
        return [];
      }
      if (lower(q)) {
        return range[0] > best ? [[questionOf(q), range[0], best]] : [];
      }
      return range[1] < best ? [[questionOf(q), range[1], best]] : [];
    }),
    ruled: given.directions.flatMap(ruledOf),
    score: SCORES.flatMap((q) =>
      versions.flatMap((name) => {
        const range = rangeIn(name, q);
        if (range === undefined) {
          return [];
        }
        return [
          lower(q)
            ? [name, questionOf(q), range[0], range[1]]
            : [name, questionOf(q), range[1], range[0]],
        ];
      })
    ),
    targets: unique(
      targets.map((target) => [
        target.direction,
        target.name,
        target.problem.id,
        target.expectation.id,
      ])
    ),
    unmet: versions.flatMap((name) =>
      unmet(name, "q0") ? [[name, questionOf("q0"), questionOf(CHECK), 0]] : []
    ),
  };
};
