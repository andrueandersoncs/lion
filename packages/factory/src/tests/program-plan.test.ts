import { describe, expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Effect, Schema } from "effect";
import { planHole } from "../plan-domains.ts";
import { approveProgram, planProgram, verifyProgram } from "../plan-program.ts";

const affine = (k: number) => ({
  template: [
    "lambda",
    ["x"],
    [
      "number/add",
      ["func/hole", "term", "number"],
      ["func/hole", "offset", "number"],
    ],
  ],
  grammar: [
    {
      name: "term",
      choices: [
        { cost: 1, body: "x" },
        { cost: 2, body: ["number/add", "x", "x"] },
        { cost: 4, body: ["number/multiply", 2, "x"] },
      ],
    },
    {
      name: "offset",
      choices: [
        { cost: 1, body: 0 },
        { cost: 2, body: k },
      ],
    },
  ],
  domain: [[-4, -2, -1, 0, 1, 2, 4]],
  properties: [
    {
      name: "balance",
      predicate: [
        "lambda",
        ["n", "out"],
        ["=", ["number/subtract", "out", "n"], ["number/add", "n", k]],
      ],
      reject: -100,
    },
  ],
  budget: 300,
});
describe("program synthesis", () => {
  it.effect.prop(
    "synthesizes an executable expression and requires fresh properties, negative controls and approval",
    { k: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })) },
    ({ k }) =>
      Effect.promise(async () => {
        const input = affine(k);
        const proposal = await planProgram(input);
        expect(proposal.status).toBe("optimal");
        expect(proposal.cost).toBe(4);
        expect(proposal.refinement.previous.length).toBeGreaterThanOrEqual(3);
        expect(await verifyProgram(input, proposal)).toBe(true);
        const program = await approveProgram(input, proposal, proposal.digest);
        for (let n = -6; n <= 6; n++) {
          expect(evalLionSync([program, n])).toBe(2 * n + k);
        }
        expect(await verifyProgram(affine(k + 1), proposal)).toBe(false);
        await expect(
          approveProgram(input, proposal, "forged")
        ).rejects.toThrow();
        await expect(
          planProgram({
            ...input,
            properties: [
              {
                name: "always",
                predicate: ["lambda", ["x", "y"], true],
                reject: 0,
              },
            ],
          })
        ).rejects.toThrow();
        await expect(planProgram({ ...input, domain: [[]] })).rejects.toThrow();
        await expect(
          planProgram({ ...input, properties: [] })
        ).rejects.toThrow();
        const cut = await planProgram({ ...input, budget: 1 });
        expect(cut.status).toBe("incomplete");
        expect(cut.witness).toBeNull();
        await expect(
          approveProgram({ ...input, budget: 1 }, cut, cut.digest)
        ).rejects.toThrow();
      }),
    { arbitrary: { runs: 3 } }
  );
});

it.prop(
  "rejects a scalar of the wrong type even when the function would ignore that position",
  { value: Schema.Boolean },
  ({ value }) => {
    const input = {
      expression: [
        "lambda",
        ["n"],
        ["cond", [true, "n"], ["else", ["func/hole", "unused", "number"]]],
      ],
      candidates: [{ value, cost: 1 }],
      cases: [{ args: [3], expected: 3 }],
      budget: 2,
    };
    expect(() => planHole(input)).toThrow("Wrong hole type");
  }
);
