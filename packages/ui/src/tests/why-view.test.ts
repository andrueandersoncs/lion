/**
 * Properties of the one derivation view every surface shares: `ui/why`
 * (`lowerWhyTree`, `lowerWhy`) and `explainAnswers` (`whyProgram`,
 * `whyAnswersOf`, `whyAnswerNodes`).
 */
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { LogicDatabase } from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { lowerWhy, lowerWhyTree } from "../lower-proof.ts";
import type { DomElementVNode, DomVChild } from "../vdom.ts";
import {
  explainEvaluation,
  whyAnswerNodes,
  whyAnswersOf,
  whyProgram,
} from "../why-answers.ts";

const NODES = ["a", "b", "c", "d", "e"] as const;

const node = Schema.Literals(NODES);

/** A small graph: its edges, and which relation the program asks about. */
const graph = Arbitrary.schema(
  Schema.Struct({
    edges: Schema.Array(Schema.Tuple([node, node])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(7)
    ),
    asked: Schema.Literals(["path", "edge"]),
  })
);

/** A rule program over the graph that ends in a query of `asked`. */
const programOf = ({
  asked,
  edges,
}: {
  readonly asked: string;
  readonly edges: readonly (readonly [string, string])[];
}) => [
  "begin",
  ["relation", "edge", ["from", "to"]],
  ["relation", "path", ["from", "to"]],
  ["fact", ...edges.map(([from, to]) => ["edge", from, to])],
  ["rule", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
  ["rule", ["path", "?x", "?z"], ["path", "?x", "?y"], ["edge", "?y", "?z"]],
  ["query", [asked, "?x", "?y"]],
];

const isElement = (child: unknown): child is DomElementVNode =>
  typeof child === "object" && child !== null && "tag" in child;

/** A rendered element: the view of a why tree is always one. */
const asElement = (child: unknown): DomElementVNode => {
  expect(isElement(child)).toBe(true);
  return child as DomElementVNode;
};

const elementsOf = (child: unknown): readonly DomElementVNode[] =>
  isElement(child)
    ? [child, ...(child.children ?? []).flatMap(elementsOf)]
    : [];

const textOf = (child: DomVChild | undefined): string => {
  if (typeof child === "string") {
    return child;
  }
  return isElement(child) ? (child.children ?? []).map(textOf).join(" ") : "";
};

/** The rendered leaves, in document order, as their tag and fact. */
const renderedLeaves = (tree: unknown) =>
  elementsOf(lowerWhyTree(tree))
    .filter((el) => el.dataset?.whyLeaf !== undefined)
    .map((el) => ({
      atom: JSON.parse(el.dataset?.whyAtom ?? "null") as unknown,
      tag: el.dataset?.whyLeaf,
    }));

/** The facts a why tree marks as given, walked without the renderer. */
const givenFacts = (tree: unknown): readonly unknown[] => {
  if (typeof tree !== "object" || tree === null) {
    return [];
  }
  if (Array.isArray(tree)) {
    return tree.flatMap(givenFacts);
  }
  const rec = tree as Record<string, unknown>;
  if (rec.given === true) {
    return [rec.fact];
  }
  return [rec.because, rec.matches, rec.but].flatMap(givenFacts);
};

const explain = (program: unknown) =>
  Effect.gen(function* () {
    const asking = whyProgram(program);
    expect(asking).toBeDefined();
    return whyAnswersOf(yield* run(asking, stdlib));
  });

describe("ui/why: the derivation view", () => {
  it.effect.prop(
    "the rendered leaves are exactly the given facts why returns, all of them added by the program, chained from the answer's start to its end",
    { g: graph },
    ({ g }) =>
      Effect.gen(function* () {
        const program = programOf(g);
        const answers = yield* explain(program);
        const added = new Set(
          g.edges.map(([from, to]) => JSON.stringify(["edge", from, to]))
        );
        for (const { answer, tree } of answers) {
          const leaves = renderedLeaves(tree);
          expect(leaves.every((leaf) => leaf.tag === "given")).toBe(true);
          expect(leaves.map((leaf) => leaf.atom)).toEqual(givenFacts(tree));
          for (const leaf of leaves) {
            expect(added.has(JSON.stringify(leaf.atom))).toBe(true);
          }
          const chain = leaves.map((leaf) => leaf.atom as string[]);
          expect(chain[0]?.[1]).toBe(answer.x);
          expect(chain.at(-1)?.[2]).toBe(answer.y);
          for (const [at, link] of chain.slice(1).entries()) {
            expect(link[1]).toBe(chain[at]?.[2]);
          }
        }
      })
  );

  it.effect.prop(
    "a fact the program added renders as one leaf that says given, with nothing to open",
    { g: graph },
    ({ g }) =>
      Effect.gen(function* () {
        const answers = yield* explain(programOf({ ...g, asked: "edge" }));
        expect(answers.length).toBeGreaterThan(0);
        for (const { answer, tree } of answers) {
          const view = asElement(lowerWhyTree(tree));
          expect(view.tag).toBe("div");
          expect(view.dataset?.whyLeaf).toBe("given");
          expect(elementsOf(view).some((el) => el.tag === "details")).toBe(
            false
          );
          expect(textOf(view)).toContain("given");
          expect(JSON.parse(view.dataset?.whyAtom ?? "null")).toEqual([
            "edge",
            answer.x,
            answer.y,
          ]);
        }
      })
  );

  it.effect.prop(
    "explaining a program's query gives the answers the program gives, in its order, each with the tree of its own fact",
    { g: graph },
    ({ g }) =>
      Effect.gen(function* () {
        const program = programOf(g);
        const given = (yield* run(program, stdlib)) as readonly Record<
          string,
          unknown
        >[];
        const answers = yield* explain(program);
        expect(answers.map(({ answer }) => answer)).toEqual(given);
        for (const { answer, tree } of answers) {
          expect((tree as { fact: unknown }).fact).toEqual([
            g.asked,
            answer.x,
            answer.y,
          ]);
        }
      })
  );

  it.effect.prop(
    "each answer opens its derivation: a disclosure whose summary is the answer, operable from the keyboard",
    { g: graph },
    ({ g }) =>
      Effect.gen(function* () {
        const answers = yield* explain(programOf(g));
        for (const [at, ui] of whyAnswerNodes(answers).entries()) {
          const label = `answer ${at}`;
          const view = asElement(
            lowerWhy(ui, "lion-ui-why", `k${at}`, [label])
          );
          const [summary, panel] = view.children ?? [];
          expect(view.tag).toBe("details");
          expect(summary).toMatchObject({ tag: "summary" });
          expect(textOf(summary)).toContain(label);
          expect(elementsOf(panel)).toContainEqual(
            lowerWhyTree(answers[at]?.tree)
          );
          const alone = asElement(lowerWhy(ui, "lion-ui-why", `k${at}`));
          expect(alone.tag).toBe("div");
        }
      })
  );

  it.prop(
    "compound and hidden-variable queries are explained while arithmetic has no query",
    {
      last: Arbitrary.schema(
        Schema.Literals(["sum", "and", "hidden", "plain", "bare"])
      ),
    },
    ({ last }) => {
      const tail = (() => {
        switch (last) {
          case "sum":
            return ["number/add", 1, 2];
          case "and":
            return [
              "query",
              ["and", ["edge", "?x", "?y"], ["edge", "?y", "?z"]],
            ];
          case "hidden":
            return ["query", ["edge", "?x", "?_"]];
          case "plain":
            return ["query", ["edge", "?x", "?y"]];
          default:
            return ["query", ["edge", "a", "b"]];
        }
      })();
      const explained = whyProgram([
        "begin",
        ["fact", ["edge", "a", "b"]],
        tail,
      ]);
      expect(explained !== undefined).toBe(last !== "sum");
    }
  );
});

import { makeTrue } from "@lionlang/core";
import { planSource } from "../why-plan.ts";

it.prop(
  "ground absence is actionable and an exact decimal cannot turn into an integer premise",
  { k: node },
  ({ k }) => {
    const source =
      '["begin",["relation","r",["id"]],["fact",["r",1.00000000000000000001]],["query",["r",1]]]';
    expect(() =>
      makeTrue({
        ...planSource(source, 1),
        actions: [],
        goal: ["r", 1],
        budget: 1,
        preserve: [],
      })
    ).toThrow();
    const atom = ["r", k];
    for (const op of ["why", "query"]) {
      const program = ["begin", ["relation", "r", ["id"]], [op, atom]];
      const answers = whyAnswersOf(
        Effect.runSync(run(whyProgram(program), stdlib))
      );
      expect(answers[0]?.tree).toHaveProperty("absent", atom);
      const triggers = elementsOf(lowerWhyTree(answers[0]?.tree)).filter(
        (el) => el.dataset?.planGoal
      );
      expect(triggers.map((el) => el.dataset?.planGoal)).toEqual([
        JSON.stringify(atom),
      ]);
    }
  },
  { arbitrary: { runs: 3 } }
);

it.effect.prop(
  "explanations preserve all generated rows, hidden witnesses, absent goals and join bindings",
  { k: node },
  ({ k }) =>
    Effect.gen(function* () {
      const rows = Array.from({ length: 101 + NODES.indexOf(k) }, (_, i) => [
        "edge",
        k,
        i,
      ]);
      const base = [
        "begin",
        ["relation", "edge", ["key", "value"]],
        ["fact", ...rows],
      ];
      for (const goal of [
        ["edge", k, "?n"],
        ["and", ["edge", "?x", "?n"], ["edge", k, "?n"]],
        ["edge", "?x", "?_"],
      ]) {
        const program = [...base, ["query", goal]];
        const answers = yield* explain(program);
        expect(answers.map((a) => a.answer)).toEqual(
          yield* run(program, stdlib)
        );
        for (const { answer, tree } of answers) {
          const leaves = givenFacts(tree);
          expect(leaves.length).toBeGreaterThan(0);
          for (const leaf of leaves) {
            expect(leaf).toEqual(["edge", k, answer.n ?? expect.any(Number)]);
          }
        }
      }
      for (const goal of [
        ["edge", "missing", "?n"],
        ["and", ["edge", "?x", 0], ["edge", "?x", -1]],
      ]) {
        const answers = yield* explain([...base, ["query", goal]]);
        expect(answers).toHaveLength(1);
        expect(answers[0]?.tree).toHaveProperty("absent", goal);
      }
    }),
  { arbitrary: { runs: 4 } }
);

it.effect.prop(
  "capture explains exactly the original rows without repeating earlier writes or calls",
  { k: node },
  ({ k }) =>
    Effect.gen(function* () {
      const db = new LogicDatabase();
      let count = 0;
      const environment = {
        ...stdlib,
        produce: () => {
          count++;
          return k;
        },
      };
      const program = [
        "begin",
        ["relation", "target", ["key"]],
        ["fact", ["target", ["produce"]]],
        ["query", ["target", "?x"]],
      ];
      const result = yield* run(program, environment, { database: db });
      const revision = db.revision;
      const answers = yield* explainEvaluation(
        program,
        result,
        db,
        environment
      );
      expect(answers).toEqual([
        {
          answer: { x: k },
          tree: expect.objectContaining({ fact: ["target", k] }),
        },
      ]);
      expect(count).toBe(1);
      expect(db.revision).toBe(revision);
      for (const options of [
        { stats: true },
        { limit: 1 },
        { offset: 2 },
        { explain: true },
      ]) {
        const question = ["query", ["target", "?x"], options];
        const rows = yield* run(question, environment, { database: db });
        const explanations = yield* explainEvaluation(
          question,
          rows,
          db,
          environment
        );
        if (options.explain || options.offset) {
          expect(explanations[0]?.notice).toContain(
            options.explain ? "execution plan" : "no rows"
          );
        } else {
          expect(explanations[0]?.answer).toEqual({ x: k });
        }
        if (options.limit) {
          expect(explanations.at(-1)?.notice).toContain("requested page");
        }
      }
      const skipped = yield* explainEvaluation(
        program,
        result,
        db,
        environment,
        "Incomplete"
      );
      expect(skipped[0]?.notice).toBe("Incomplete");
      const unsupported = yield* explainEvaluation(
        ["query", k],
        result,
        db,
        environment
      );
      expect(unsupported[0]?.notice).toContain("no supported explanation");
      const failed = yield* explainEvaluation(
        ["query", ["not_declared", "?x"]],
        result,
        db,
        environment
      );
      expect(failed[0]?.notice).toContain("Explanation failed");
    }),
  { arbitrary: { runs: 4 } }
);
