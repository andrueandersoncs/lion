/**
 * Properties of the one derivation view every surface shares: `ui/why`
 * (`lowerWhyTree`, `lowerWhy`), `whyProgram` / `whyAnswersOf` / `explainEvaluation`,
 * counterfactual planning (`makeTrue` / `verifyChange` / `approveChange`), and
 * live typed-hole inspection (`@lionlang/ui/hole-inspect`).
 */
import { describe, expect, it } from "@effect/vitest";
import {
  BEL_U,
  canonicalSortedJson,
  createKernel,
  err,
  isDataVal,
  type JsonExpr,
  makeHostFn,
  ok,
  runIncomplete,
  sha256Hex,
  valFromJson,
  valToJson,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  buildTypedHoleInspectorUi,
  fillHoleAtPointer,
  suggestHoleFillCandidates,
} from "../hole-inspect.ts";
import { lowerWhy, lowerWhyTree } from "../lower-why.ts";
import type { DomElementVNode, DomVChild } from "../vdom.ts";
import {
  approveChange,
  explainEvaluation,
  type MakeTrueProblem,
  makeTrue,
  type Proposal,
  verifyChange,
  whyAnswerNodes,
  whyAnswersOf,
  whyProgram,
} from "../why-answers.ts";
import { planSource } from "../why-plan.ts";
import { evalGoalBel } from "../why-planner-helpers.ts";

const NODES = ["a", "b", "c", "d", "e"] as const;

const node = Schema.Literals(NODES);

/** A small graph: its edges, and which relation the program asks about. */
const graph = Arbitrary.schema(
  Schema.Struct({
    asked: Schema.Literals(["path", "edge"]),
    edges: Schema.Array(Schema.Tuple([node, node])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(7)
    ),
  })
);

/** Evaluates a canonical 5-in-1 Lion JSON program to plain JS JSON. */
const evalJson = (program: JsonExpr): unknown => {
  const kernel = createKernel({ fuelBudget: 250_000 });
  const out = kernel.eval(program);
  if (out.tag !== "ok" || !isDataVal(out.value)) {
    throw new Error(
      out.tag === "err" ? out.error : `Evaluation stopped with ${out.tag}`
    );
  }
  return valToJson(out.value);
};

/** A canonical 5-in-1 rule program over the graph that ends in a query of `asked`. */
const programOf = ({
  asked,
  edges,
}: {
  readonly asked: string;
  readonly edges: readonly (readonly [string, string])[];
}): JsonExpr => [
  "begin",
  ["rel", "edge", ["quote", ["str", "str"]]],
  ["rel", "path", ["quote", ["str", "str"]]],
  ...edges.map(([from, to]) => [
    "fact",
    "edge",
    ["quote", from],
    ["quote", to],
  ]),
  ["rule", "r-base", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
  [
    "rule",
    "r-step",
    ["path", "?x", "?z"],
    ["path", "?x", "?y"],
    ["edge", "?y", "?z"],
  ],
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

const explain = (program: JsonExpr) => {
  const asking = whyProgram(program);
  expect(asking).toBeDefined();
  return whyAnswersOf(evalJson(asking as JsonExpr));
};

describe("ui/why: the derivation view", () => {
  it.prop(
    "the rendered leaves are exactly the given facts why returns, all of them added by the program, chained from the answer's start to its end",
    { g: graph },
    ({ g }) => {
      const program = programOf(g);
      const answers = explain(program);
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
        expect(chain[0]?.[1]).toBe(answer["?x"]);
        expect(chain.at(-1)?.[2]).toBe(answer["?y"]);
        for (const [at, link] of chain.slice(1).entries()) {
          expect(link[1]).toBe(chain[at]?.[2]);
        }
      }
    }
  );

  it.prop(
    "a fact the program added renders as one leaf that says given, with nothing to open",
    { g: graph },
    ({ g }) => {
      const answers = explain(programOf({ ...g, asked: "edge" }));
      expect(answers.length).toBeGreaterThan(0);
      for (const { answer, tree } of answers) {
        const view = asElement(lowerWhyTree(tree));
        expect(view.tag).toBe("div");
        expect(view.dataset?.whyLeaf).toBe("given");
        expect(elementsOf(view).some((el) => el.tag === "details")).toBe(false);
        expect(textOf(view)).toContain("given");
        expect(JSON.parse(view.dataset?.whyAtom ?? "null")).toEqual([
          "edge",
          answer["?x"],
          answer["?y"],
        ]);
      }
    }
  );

  it.prop(
    "explaining a program's query gives the answers the program gives, in its order, each with the tree of its own fact",
    { g: graph },
    ({ g }) => {
      const program = programOf(g);
      const given = evalJson(program) as readonly Record<string, unknown>[];
      const answers = explain(program);
      expect(answers.map(({ answer }) => answer)).toEqual(given);
      for (const { answer, tree } of answers) {
        expect((tree as { fact: unknown }).fact).toEqual([
          g.asked,
          answer["?x"],
          answer["?y"],
        ]);
      }
    }
  );

  it.prop(
    "each answer opens its derivation: a disclosure whose summary is the answer, operable from the keyboard",
    { g: graph },
    ({ g }) => {
      const answers = explain(programOf(g));
      for (const [at, ui] of whyAnswerNodes(answers).entries()) {
        const label = `answer ${at}`;
        const view = asElement(lowerWhy(ui, "lion-ui-why", `k${at}`, [label]));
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
    }
  );

  it.prop(
    "compound and hidden-variable queries are explained while arithmetic has no query",
    {
      last: Arbitrary.schema(
        Schema.Literals(["sum", "and", "hidden", "plain", "bare"])
      ),
    },
    ({ last }) => {
      const tail: JsonExpr = (() => {
        switch (last) {
          case "sum":
            return ["+", 1, 2];
          case "and":
            return ["query", ["edge", "?x", "?y"], ["edge", "?y", "?z"]];
          case "hidden":
            return ["query", ["edge", "?x", "?_"]];
          case "plain":
            return ["query", ["edge", "?x", "?y"]];
          default:
            return ["query", ["edge", ["quote", "a"], ["quote", "b"]]];
        }
      })();
      const explained = whyProgram([
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["fact", "edge", ["quote", "a"], ["quote", "b"]],
        tail,
      ]);
      expect(explained !== undefined).toBe(last !== "sum");
    }
  );

  it.prop(
    "raw v2 core why() trees render given/derived/absent nodes cleanly instead of falling back to raw JSON",
    { a: node, b: node },
    ({ a, b }) => {
      const kernel = createKernel({ fuelBudget: 50_000 });
      const res = kernel.eval([
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["rel", "reach", ["quote", ["str", "str"]]],
        ["fact", "edge", ["quote", a], ["quote", b]],
        ["rule", "r-reach", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
        {
          absent: ["why", ["reach", ["quote", "z"], ["quote", a]]],
          base: ["why", ["edge", ["quote", a], ["quote", b]]],
          derived: ["why", ["reach", ["quote", a], ["quote", b]]],
        },
      ]);
      expect(res.tag).toBe("ok");
      if (res.tag !== "ok" || !isDataVal(res.value)) {
        return;
      }
      const raw = valToJson(res.value) as Record<string, unknown>;
      const baseView = asElement(lowerWhyTree(raw.base));
      expect(baseView.dataset?.whyLeaf).toBe("given");
      expect(JSON.parse(baseView.dataset?.whyAtom ?? "null")).toEqual([
        "edge",
        a,
        b,
      ]);

      const derivedView = asElement(lowerWhyTree(raw.derived));
      expect(derivedView.tag).toBe("details");
      expect(derivedView.dataset?.whyNode).toBe("derived");
      const allDerived = elementsOf(derivedView);
      expect(allDerived.some((el) => el.dataset?.whyLeaf === "node")).toBe(
        false
      );
      expect(
        allDerived.some(
          (el) =>
            el.dataset?.whyLeaf === "given" &&
            el.dataset?.whyAtom === JSON.stringify(["edge", a, b])
        )
      ).toBe(true);

      const absentView = asElement(lowerWhyTree(raw.absent));
      expect(absentView.dataset?.whyLeaf).toBe("absent");
      expect(textOf(absentView)).toContain("absent");
    }
  );
});

describe("counterfactual planning & exact-decimal safety", () => {
  it.prop(
    "ground absence is actionable and an exact decimal cannot turn into an integer premise",
    { k: node },
    ({ k }) => {
      const intSource =
        '["begin",["rel","r",["quote",["int"]]],["fact","r",1.00000000000000000001],["query",["r",1]]]';
      expect(() =>
        makeTrue({
          ...planSource(intSource, 1),
          actions: [],
          budget: 1,
          goal: ["r", 1],
          preserve: [],
        })
      ).toThrow();

      const numSource =
        '["begin",["rel","r",["quote",["rat"]]],["fact","r",1.00000000000000000001],["query",["r",1]]]';
      const numProposal = makeTrue({
        ...planSource(numSource, 1),
        actions: [],
        budget: 1,
        goal: ["r", 1],
        preserve: [],
      });
      expect(numProposal.status).toBe("impossible");

      const atom = ["r", k];
      for (const op of ["why", "query"] as const) {
        const program: JsonExpr = [
          "begin",
          ["rel", "r", ["quote", ["str"]]],
          [op, ["r", ["quote", k]]],
        ];
        const answers = whyAnswersOf(evalJson(whyProgram(program) as JsonExpr));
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

  it.prop(
    "makeTrue finds minimum-cost plans, passes independent verifyChange, and replays cleanly via approveChange",
    {
      cheapCost: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 1 }))
      ),
      expensiveCost: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 5 }))
      ),
      k: node,
    },
    ({ cheapCost, expensiveCost, k }) => {
      const source = JSON.stringify([
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["rel", "reach", ["quote", ["str", "str"]]],
        ["rule", "r-base", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
        [
          "rule",
          "r-step",
          ["reach", "?x", "?z"],
          ["reach", "?x", "?y"],
          ["edge", "?y", "?z"],
        ],
        ["fact", "edge", ["quote", k], ["quote", "mid"]],
      ]);
      const problem = {
        ...planSource(source, 1),
        actions: [
          {
            cost: expensiveCost,
            edit: ["fact", ["edge", k, "goal"]] as const,
            id: "direct-expensive",
          },
          {
            cost: cheapCost,
            edit: ["fact", ["edge", "mid", "goal"]] as const,
            id: "hop-cheap",
          },
        ],
        budget: 16,
        goal: ["reach", k, "goal"] as const,
        preserve: [] as const,
      };
      const proposal = makeTrue(problem);
      expect(proposal.status).toBe("optimal");
      expect(proposal.cost).toBe(cheapCost);
      expect(proposal.witness?.steps.map((s) => s.action.id)).toEqual([
        "hop-cheap",
      ]);
      expect(verifyChange(problem, proposal)).toBe(true);
      const snapshot = approveChange(problem, proposal, proposal.digest);
      expect(Array.isArray(snapshot)).toBe(true);
      expect(() =>
        approveChange(problem, proposal, "tampered-digest")
      ).toThrow();
    },
    { arbitrary: { runs: 6 } }
  );
});

describe("explanations across large datasets, joins, wildcards, and non-replaying capture", () => {
  it.prop(
    "explanations preserve all generated rows, hidden witnesses, absent goals and join bindings",
    { k: node },
    ({ k }) => {
      const rows = Array.from(
        { length: 101 + NODES.indexOf(k) },
        (_, i): JsonExpr => ["fact", "edge", ["quote", k], i]
      );
      const base: JsonExpr[] = [
        "begin",
        ["rel", "edge", ["quote", ["str", "int"]]],
        ...rows,
      ];
      const queries: readonly JsonExpr[] = [
        ["query", ["edge", ["quote", k], "?n"]],
        ["query", ["edge", "?x", "?n"], ["edge", ["quote", k], "?n"]],
        ["query", ["edge", "?x", "?_"]],
      ];
      for (const queryExpr of queries) {
        const program: JsonExpr = [...base, queryExpr];
        const answers = explain(program);
        expect(answers.map((a) => a.answer)).toEqual(evalJson(program));
        for (const { answer, tree } of answers) {
          const leaves = givenFacts(tree);
          expect(leaves.length).toBeGreaterThan(0);
          for (const leaf of leaves) {
            expect(leaf).toEqual([
              "edge",
              k,
              answer["?n"] ?? expect.any(Number),
            ]);
          }
        }
      }
      const absentQueries: readonly {
        readonly expectedAbsent: unknown;
        readonly queryExpr: JsonExpr;
      }[] = [
        {
          expectedAbsent: ["edge", "missing", "?n"],
          queryExpr: ["query", ["edge", ["quote", "missing"], "?n"]],
        },
        {
          expectedAbsent: ["and", ["edge", "?x", 0], ["edge", "?x", -1]],
          queryExpr: ["query", ["edge", "?x", 0], ["edge", "?x", -1]],
        },
      ];
      for (const { expectedAbsent, queryExpr } of absentQueries) {
        const answers = explain([...base, queryExpr]);
        expect(answers).toHaveLength(1);
        expect(answers[0]?.tree).toHaveProperty("absent", expectedAbsent);
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "capture explains exactly the original rows without repeating earlier writes or calls",
    { k: node },
    ({ k }) => {
      let count = 0;
      const kernel = createKernel({
        bindings: {
          produce: makeHostFn("produce", () => {
            count += 1;
            return ok(valFromJson(k));
          }),
        },
      });
      const program: JsonExpr = [
        "begin",
        ["rel", "target", ["quote", ["str"]]],
        ["fact", "target", ["produce"]],
        ["query", ["target", "?x"]],
      ];
      const out = kernel.eval(program);
      expect(out.tag).toBe("ok");
      const result =
        out.tag === "ok" && isDataVal(out.value) ? valToJson(out.value) : null;
      const version = kernel.state.db.version;
      const answers = explainEvaluation(program, result, kernel.state.db);
      expect(answers).toEqual([
        {
          answer: { "?x": k },
          tree: expect.objectContaining({ fact: ["target", k] }),
        },
      ]);
      expect(count).toBe(1);
      expect(kernel.state.db.version).toBe(version);

      const skipped = explainEvaluation(
        program,
        result,
        kernel.state.db,
        {},
        "Incomplete"
      );
      expect(skipped[0]?.notice).toBe("Incomplete");

      const unsupported = explainEvaluation(
        ["query", k],
        result,
        kernel.state.db
      );
      expect(unsupported[0]?.notice).toContain("no supported explanation");

      const failed = explainEvaluation(
        ["query", ["target", ["unbound_sym"]]],
        result,
        kernel.state.db
      );
      expect(failed[0]?.notice).toContain("Explanation failed");
    },
    { arbitrary: { runs: 4 } }
  );
});

describe("live typed-hole inspection (@lionlang/ui/hole-inspect)", () => {
  it.prop(
    "inspects incomplete programs with typed holes, suggests fill candidates, and patches holes at pointer",
    {
      baseVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 1 }))
      ),
    },
    ({ baseVal }) => {
      const program: JsonExpr = [
        "let",
        [["x", baseVal]],
        ["+", "x", ["hole", "delta", "int"]],
      ];
      const report = runIncomplete(program);
      expect(report.holes.length).toBe(1);
      const hole = report.holes[0];
      expect(hole).toBeDefined();
      if (!hole) {
        return;
      }

      const ui = buildTypedHoleInspectorUi(report);
      expect(ui.$ui).toBe("stack");
      expect(ui.children.length).toBeGreaterThanOrEqual(2);

      const candidates = suggestHoleFillCandidates(hole);
      expect(candidates.length).toBeGreaterThan(0);
      const filled = fillHoleAtPointer(program, hole.pointer, 5);
      expect(evalJson(filled)).toBe(baseVal + 5);
    },
    { arbitrary: { runs: 10 } }
  );
});

describe("counterfactual planner security and 3-valued WFS soundness", () => {
  it.prop(
    "rejects forged action edits (TOCTOU) and never satisfies not(undecided) under 3-valued WFS",
    {
      cost: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: 1 }))
      ),
    },
    ({ cost }) => {
      const problem = {
        actions: [
          {
            cost,
            edit: ["fact", ["grant", "bob"]] as const,
            id: "grant-bob",
          },
        ],
        budget: 16,
        goal: ["grant", "bob"] as const,
        preserve: [] as const,
        program: [
          "begin",
          ["rel", "grant", ["quote", ["str"]]],
          ["rel", "admin", ["quote", ["str"]]],
        ] as JsonExpr,
        revision: "rev-1",
      };
      const proposal = makeTrue(problem);
      expect(proposal.status).toBe("optimal");
      expect(verifyChange(problem, proposal)).toBe(true);
      expect(proposal.witness).not.toBeNull();
      if (proposal.witness === null) {
        return;
      }

      // Forge the action's edit payload while keeping the declared action id and cost.
      const forged = {
        ...proposal,
        witness: {
          ...proposal.witness,
          steps: proposal.witness.steps.map((s) => ({
            ...s,
            action: {
              ...s.action,
              edit: ["fact", ["admin", "attacker"]] as const,
            },
          })),
        },
      };
      expect(verifyChange(problem, forged)).toBe(false);
      expect(() => approveChange(problem, forged, forged.digest)).toThrow();

      // 3-valued WFS: paradox :- not paradox has truth BEL_U, so not(paradox) is BEL_U (not satisfied!).
      const paradoxProblem = {
        actions: [],
        budget: 8,
        goal: ["not", ["paradox"]] as const,
        preserve: [] as const,
        program: [
          "begin",
          ["rel", "paradox", ["quote", []]],
          ["rule", "r_paradox", ["paradox"], ["not", ["paradox"]]],
        ] as JsonExpr,
        revision: "rev-paradox",
      };
      const paradoxProposal = makeTrue(paradoxProblem);
      expect(paradoxProposal.status).toBe("impossible");

      // Genuine absent fact has truth BEL_F, so not(absent) is BEL_T (satisfied at cost 0).
      const absentProposal = makeTrue({
        ...paradoxProblem,
        goal: ["not", ["clean_absent"]] as const,
        program: ["begin", ["rel", "clean_absent", ["quote", []]]] as JsonExpr,
      });
      expect(absentProposal.status).toBe("optimal");
      expect(absentProposal.cost).toBe(0);

      // Re-audit B2: duplicate action replay and non-null cost on non-optimal proposals rejected.
      const firstStep = proposal.witness.steps[0];
      expect(firstStep).toBeDefined();
      if (firstStep === undefined) {
        return;
      }
      const dupSteps = [firstStep, firstStep];
      const dupDigest = sha256Hex(
        canonicalSortedJson({
          cost: cost * 2,
          delta: proposal.witness.delta,
          goal: problem.goal,
          preserve: problem.preserve,
          protect: [],
          relations: proposal.witness.relations,
          revision: problem.revision,
          status: "optimal",
          steps: dupSteps.map((s) => ({
            cost: s.action.cost,
            delta: s.delta,
            edit: s.action.edit,
            id: s.action.id,
          })),
        })
      );
      const dupProposal = {
        ...proposal,
        cost: cost * 2,
        digest: dupDigest,
        witness: { ...proposal.witness, steps: dupSteps },
      };
      expect(verifyChange(problem, dupProposal)).toBe(false);
      expect(() => approveChange(problem, dupProposal, dupDigest)).toThrow();

      const badImpDigest = sha256Hex(
        canonicalSortedJson({
          cost: 99,
          delta: null,
          goal: paradoxProblem.goal,
          preserve: paradoxProblem.preserve,
          protect: [],
          relations: [],
          revision: paradoxProblem.revision,
          status: "impossible",
          steps: [],
        })
      );
      expect(
        verifyChange(paradoxProblem, {
          cost: 99,
          digest: badImpDigest,
          status: "impossible",
          visits: [],
          witness: null,
        })
      ).toBe(false);

      // Re-audit B3: ?_ vs ?__w0 non-collision, shared-var `and` join, empty `and` on BEL_C, duplicate ProtectSpec intersection, bogus op rejection.
      const wcRes = makeTrue({
        actions: [],
        budget: 8,
        goal: ["not", ["pair", "?_", "?__w0"]],
        preserve: [],
        program: [
          "begin",
          ["rel", "pair", ["quote", ["int", "int"]]],
          ["fact", "pair", 1, 2],
        ],
        revision: "rev-wc",
      });
      expect(wcRes.status).toBe("impossible");

      const joinRes = makeTrue({
        actions: [],
        budget: 8,
        goal: ["and", ["edge", "?x", 0], ["edge", "?x", 1]],
        preserve: [],
        program: [
          "begin",
          ["rel", "edge", ["quote", ["str", "int"]]],
          ["fact", "edge", ["quote", "a"], 0],
          ["fact", "edge", ["quote", "b"], 1],
        ],
        revision: "rev-join",
      });
      expect(joinRes.status).toBe("impossible");

      const incRes = makeTrue({
        actions: [],
        budget: 8,
        goal: ["and"],
        preserve: [],
        program: [
          "begin",
          ["fact", "p", 1],
          ["rule", "boom", ["=", 1, 2], ["p", 1]],
        ],
        revision: "rev-inc",
      });
      expect(incRes.status).toBe("impossible");

      const dupProtectRes = makeTrue({
        actions: [
          {
            cost,
            edit: ["fact", ["acl", "bob"]] as const,
            id: "add-bob",
          },
        ],
        budget: 8,
        goal: ["acl", "bob"],
        preserve: [],
        program: ["begin", ["rel", "acl", ["quote", ["str"]]]],
        protect: [
          { except: [], relation: "acl" },
          { except: [["acl", "bob"]], relation: "acl" },
        ],
        revision: "rev-prot",
      });
      expect(dupProtectRes.status).toBe("impossible");

      expect(() =>
        makeTrue({
          actions: [
            {
              cost,
              edit: ["bogus_op" as "fact", ["acl", "bob"]],
              id: "bad-op",
            },
          ],
          budget: 8,
          goal: ["acl", "bob"],
          preserve: [],
          program: ["begin", ["rel", "acl", ["quote", ["str"]]]],
          revision: "rev-bogus",
        })
      ).toThrow();

      // Round-2 re-audit B5, W1 & W2: $escaped protection integrity, shared-var and-of-ors join, forged non-optimal status rejection.
      const protNotRat = makeTrue({
        actions: [
          {
            cost,
            edit: ["retract", ["meta", { $escaped: { $rat: "not-a-rat" } }]],
            id: "del-meta",
          },
        ],
        budget: 8,
        goal: ["not", ["meta", { $escaped: { $rat: "not-a-rat" } }]],
        preserve: [],
        program: [
          "begin",
          ["rel", "meta", ["quote", ["any"]]],
          ["fact", "meta", ["quote", { $escaped: { $rat: "not-a-rat" } }]],
        ],
        protect: [{ except: [], relation: "meta" }],
        revision: "rev-prot-rat",
      });
      expect(protNotRat.status).toBe("impossible");

      const protRatBypass = makeTrue({
        actions: [
          {
            cost,
            edit: ["retract", ["meta", { $escaped: { $rat: "1/2" } }]],
            id: "del-meta-obj",
          },
        ],
        budget: 8,
        goal: ["not", ["meta", { $escaped: { $rat: "1/2" } }]],
        preserve: [],
        program: [
          "begin",
          ["rel", "meta", ["quote", ["any"]]],
          ["fact", "meta", ["quote", { $escaped: { $rat: "1/2" } }]],
        ],
        protect: [{ except: [["meta", { $rat: "1/2" }]], relation: "meta" }],
        revision: "rev-prot-bypass",
      });
      expect(protRatBypass.status).toBe("impossible");

      const andOrJoin = makeTrue({
        actions: [],
        budget: 8,
        goal: [
          "and",
          ["or", ["p", "?x"], ["q", "?x"]],
          ["or", ["r", "?x"], ["s", "?x"]],
        ],
        preserve: [],
        program: ["begin", ["fact", "p", 1], ["fact", "r", 2]],
        revision: "rev-and-or",
      });
      expect(andOrJoin.status).toBe("impossible");

      const bogusStatusDigest = sha256Hex(
        canonicalSortedJson({
          cost: null,
          delta: null,
          goal: paradoxProblem.goal,
          preserve: paradoxProblem.preserve,
          protect: [],
          relations: [],
          revision: paradoxProblem.revision,
          status: "bogus",
          steps: [],
        })
      );
      expect(
        verifyChange(paradoxProblem, {
          cost: null,
          digest: bogusStatusDigest,
          status: "bogus" as "impossible",
          visits: [],
          witness: null,
        })
      ).toBe(false);

      // Round-3 re-audit B1, B2 & W4: 2-element ["rat", ...] string array protection, >=3-level nested `and` join, and witness.delta tampering rejection.
      const ratArrNoCrash = makeTrue({
        actions: [{ cost, edit: ["fact", ["trigger", 1]], id: "t1" }],
        budget: 8,
        goal: ["trigger", 1],
        preserve: [],
        program: [
          "begin",
          ["rel", "trigger", ["quote", ["int"]]],
          ["rel", "prot", ["quote", ["any"]]],
          [
            "rule",
            "r_prot",
            ["prot", ["quote", ["rat", "not-a-rat"]]],
            ["trigger", 1],
          ],
        ],
        protect: [{ except: [], relation: "prot" }],
        revision: "rev-rat-arr-crash",
      });
      expect(ratArrNoCrash.status).toBe("impossible");

      const ratArrNoBypass = makeTrue({
        actions: [{ cost, edit: ["fact", ["trigger", 1]], id: "t1" }],
        budget: 8,
        goal: ["trigger", 1],
        preserve: [],
        program: [
          "begin",
          ["rel", "trigger", ["quote", ["int"]]],
          ["rel", "prot", ["quote", ["any"]]],
          [
            "rule",
            "r_prot",
            ["prot", ["quote", ["rat", "1/2"]]],
            ["trigger", 1],
          ],
        ],
        protect: [{ except: [["prot", { $rat: "1/2" }]], relation: "prot" }],
        revision: "rev-rat-arr-bypass",
      });
      expect(ratArrNoBypass.status).toBe("impossible");

      const deepAndJoin = makeTrue({
        actions: [],
        budget: 8,
        goal: [
          "and",
          ["and", ["and", ["p", "?x"]]],
          ["and", ["and", ["q", "?x"]]],
        ],
        preserve: [],
        program: ["begin", ["fact", "p", 1], ["fact", "q", 2]],
        revision: "rev-deep-and",
      });
      expect(deepAndJoin.status).toBe("impossible");

      const wipedWitness = {
        delta: { added: [], removed: [] },
        relations: [],
        steps: proposal.witness.steps.map((s) => ({
          ...s,
          delta: { added: [], removed: [] },
        })),
      };
      const wipedDigest = sha256Hex(
        canonicalSortedJson({
          cost: proposal.cost,
          delta: wipedWitness.delta,
          goal: problem.goal,
          preserve: problem.preserve,
          protect: [],
          relations: wipedWitness.relations,
          revision: problem.revision,
          status: "optimal",
          steps: wipedWitness.steps.map((s) => ({
            cost: s.action.cost,
            delta: s.delta,
            edit: s.action.edit,
            id: s.action.id,
          })),
        })
      );
      const wipedProposal = {
        ...proposal,
        digest: wipedDigest,
        witness: wipedWitness,
      };
      expect(verifyChange(problem, wipedProposal)).toBe(false);
      expect(() =>
        approveChange(problem, wipedProposal, wipedDigest)
      ).toThrow();

      // Round-4 re-audit W2 & W4: BEL_F -> BEL_U protection violation, malformed witness no-throw,
      // forged "impossible" rejection when goal already holds, and ["rat", "not-a-rat"] in protect.except.
      const belUProt = makeTrue({
        actions: [{ cost, edit: ["fact", ["trigger", 1]], id: "t1" }],
        budget: 8,
        goal: ["trigger", 1],
        preserve: [],
        program: [
          "begin",
          ["rel", "trigger", ["quote", ["int"]]],
          ["rel", "prot", ["quote", ["int"]]],
          [
            "rule",
            "r_paradox",
            ["prot", 1],
            ["trigger", 1],
            ["not", ["prot", 1]],
          ],
        ],
        protect: [{ except: [], relation: "prot" }],
        revision: "rev-prot-bel-u",
      });
      expect(belUProt.status).toBe("impossible");

      expect(
        verifyChange(problem, {
          ...proposal,
          witness: {} as unknown as Proposal["witness"],
        })
      ).toBe(false);

      const trivialProblem: MakeTrueProblem = {
        actions: [],
        budget: 4,
        goal: ["ok", 1],
        preserve: [],
        program: ["begin", ["fact", "ok", 1]],
        revision: "rev-trivial",
      };
      const forgedImpDigest = sha256Hex(
        canonicalSortedJson({
          cost: null,
          delta: null,
          goal: trivialProblem.goal,
          preserve: trivialProblem.preserve,
          protect: [],
          relations: [],
          revision: trivialProblem.revision,
          status: "impossible",
          steps: [],
        })
      );
      expect(
        verifyChange(trivialProblem, {
          cost: null,
          digest: forgedImpDigest,
          status: "impossible",
          visits: [],
          witness: null,
        })
      ).toBe(false);

      const ratStrExcept = makeTrue({
        actions: [{ cost, edit: ["fact", ["trigger", 1]], id: "t1" }],
        budget: 8,
        goal: ["trigger", 1],
        preserve: [],
        program: [
          "begin",
          ["rel", "trigger", ["quote", ["int"]]],
          ["rel", "prot", ["quote", ["any"]]],
          [
            "rule",
            "r_prot",
            ["prot", ["quote", ["rat", "not-a-rat"]]],
            ["trigger", 1],
          ],
        ],
        protect: [
          { except: [["prot", ["rat", "not-a-rat"]]], relation: "prot" },
        ],
        revision: "rev-rat-except",
      });
      expect(ratStrExcept.status).toBe("optimal");

      // Round-5 re-audit W4: forged "incomplete" rejected when actions is empty or preserve fails;
      // null proposal in approveChange throws clean verification error (not raw TypeError).
      const emptyActProblem: MakeTrueProblem = {
        actions: [],
        budget: 4,
        goal: ["missing", 1],
        preserve: [],
        program: ["begin", ["rel", "missing", ["quote", ["int"]]]],
        revision: "rev-empty-act",
      };
      const forgedIncDigest = sha256Hex(
        canonicalSortedJson({
          cost: null,
          delta: null,
          goal: emptyActProblem.goal,
          preserve: emptyActProblem.preserve,
          protect: [],
          relations: [],
          revision: emptyActProblem.revision,
          status: "incomplete",
          steps: [],
        })
      );
      expect(
        verifyChange(emptyActProblem, {
          cost: null,
          digest: forgedIncDigest,
          status: "incomplete",
          visits: [],
          witness: null,
        })
      ).toBe(false);
      expect(() =>
        approveChange(problem, null as unknown as Proposal, proposal.digest)
      ).toThrow(/verification or digest/);

      // Round-6 re-audit N1: forged "incomplete" rejected when budget >= total possible permutation states.
      const smallSpaceProblem: MakeTrueProblem = {
        actions: [{ cost: 1, edit: ["fact", ["other", 1]], id: "a1" }],
        budget: 10,
        goal: ["missing", 1],
        preserve: [],
        program: [
          "begin",
          ["rel", "missing", ["quote", ["int"]]],
          ["rel", "other", ["quote", ["int"]]],
        ],
        revision: "rev-small-space",
      };
      const forgedSmallIncDigest = sha256Hex(
        canonicalSortedJson({
          cost: null,
          delta: null,
          goal: smallSpaceProblem.goal,
          preserve: smallSpaceProblem.preserve,
          protect: [],
          relations: [],
          revision: smallSpaceProblem.revision,
          status: "incomplete",
          steps: [],
        })
      );
      expect(
        verifyChange(smallSpaceProblem, {
          cost: null,
          digest: forgedSmallIncDigest,
          status: "incomplete",
          visits: [],
          witness: null,
        })
      ).toBe(false);

      // Round-7 re-audit W2: empty actions with budget 0 must still reject forged "incomplete".
      const zeroBudgetEmpty: MakeTrueProblem = {
        ...emptyActProblem,
        budget: 0,
        revision: "rev-empty-budget-0",
      };
      const forgedZeroIncDigest = sha256Hex(
        canonicalSortedJson({
          cost: null,
          delta: null,
          goal: zeroBudgetEmpty.goal,
          preserve: zeroBudgetEmpty.preserve,
          protect: [],
          relations: [],
          revision: zeroBudgetEmpty.revision,
          status: "incomplete",
          steps: [],
        })
      );
      expect(
        verifyChange(zeroBudgetEmpty, {
          cost: null,
          digest: forgedZeroIncDigest,
          status: "incomplete",
          visits: [],
          witness: null,
        })
      ).toBe(false);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "evalGoalBel respects congruence-aware hiKeys negation and undecided hiCong witnesses",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: 1 }))
      ),
    },
    ({ n }) => {
      const k1 = createKernel();
      expect(
        k1.eval([
          "begin",
          ["fact", "seed", n],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "mk1", ["exists", ["?s1"], ["r1", "?s1"]], ["seed", n]],
          ["rule", "e1", ["=", "?s1", n], ["r1", "?s1"]],
          [
            "rule",
            "mkPf",
            ["pf", "?c"],
            ["u", 1],
            ["r1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s1", ["quote", { $unknown: 77 }]]],
          ],
        ]).tag
      ).toBe("ok");
      const s1 = k1.state.db.evaluateWFS();
      expect(
        evalGoalBel(
          k1.state.db,
          ["and", ["seed", n], ["not", ["pf", [n, { $unknown: 77 }]]]],
          s1
        )
      ).toEqual(BEL_U);

      const k2 = createKernel();
      expect(
        k2.eval([
          "begin",
          ["fact", "p", ["quote", [{ $unknown: 1 }, { $unknown: 2 }]], 99],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "egd_u", ["=", ["quote", { $unknown: 1 }], n], ["u", 1]],
        ]).tag
      ).toBe("ok");
      const s2 = k2.state.db.evaluateWFS();
      expect(
        evalGoalBel(k2.state.db, ["p", [n, { $unknown: 2 }], "?x"], s2)
      ).toEqual(BEL_U);
      expect(
        evalGoalBel(k2.state.db, ["and", ["p", [n, { $unknown: 2 }], "?x"]], s2)
      ).toEqual(BEL_U);
      // Round-30 Minor 2: synthetic steering snapshot MUST also evaluate to BEL_U
      expect(
        evalGoalBel(k2.state.db, ["p", [n, { $unknown: 2 }], "?x"], {
          ...s2,
          steering: err("synthetic"),
        })
      ).toEqual(BEL_U);
    },
    { arbitrary: { runs: 10 } }
  );
});
