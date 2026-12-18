import { describe, expect, it } from "@effect/vitest";
import { canonicalSortedJson, sha256Hex } from "@lionlang/core";
import { Effect, Schema } from "effect";
import type { MakeTrueProblem } from "../lion-planner.ts";
import {
  approveRealization,
  type Realization,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "../lion-realize.ts";
import { evalLionSync } from "../lion-runtime.ts";
import { planHole } from "../plan-domains.ts";
import { approveProgram, planProgram, verifyProgram } from "../plan-program.ts";

const affine = (k: number) => ({
  template: [
    "fn",
    ["x"],
    ["+", ["hole", "term:number"], ["hole", "offset:number"]],
  ],
  grammar: [
    {
      name: "term",
      choices: [
        { cost: 1, body: "x" },
        { cost: 2, body: ["+", "x", "x"] },
        { cost: 4, body: ["*", 2, "x"] },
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
      predicate: ["fn", ["n", "out"], ["=", ["-", "out", "n"], ["+", "n", k]]],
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
                predicate: ["fn", ["x", "y"], true],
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
      expression: ["fn", ["n"], ["if", true, "n", ["hole", "unused:number"]]],
      candidates: [{ value, cost: 1 }],
      cases: [{ args: [3], expected: 3 }],
      budget: 2,
    };
    expect(() => planHole(input)).toThrow("Wrong hole type");
  }
);

describe("verifyRealization cut-injection security", () => {
  it.effect.prop(
    "rejects forged CEGIS cuts even with recomputed valid digests (cost inflation and false impossible)",
    {
      cheap: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
      extra: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
    },
    ({ cheap, extra }) =>
      Effect.promise(async () => {
        const problem: MakeTrueProblem = {
          revision: `cut-forge-${cheap}-${extra}`,
          program: ["begin", ["rel", "picked", ["quote", ["int"]]]],
          preserve: [],
          actions: [
            {
              id: "cheap-act",
              cost: cheap,
              edit: ["fact", ["picked", 0]] as const,
            },
            {
              id: "expensive-act",
              cost: cheap + extra,
              edit: ["fact", ["picked", 1]] as const,
            },
          ],
          goal: ["or", ["picked", 0], ["picked", 1]],
          observe: [
            ["picked", 0],
            ["picked", 1],
          ],
          budget: 100,
        };
        const alwaysPass: Requirement[] = [
          {
            name: "contract",
            version: "1",
            inspect: (read) => ({
              verdict: read(0) || read(1) ? "pass" : "fail",
              evidence: { ok: true },
            }),
          },
        ];
        const genuine = await realizeChange(problem, alwaysPass);
        expect(genuine.status).toBe("optimal");
        expect(genuine.cost).toBe(cheap);
        expect(await verifyRealization(problem, alwaysPass, genuine)).toBe(
          true
        );

        // Forge a cut excluding `cheap-act` (obs[0] = true) to inflate cost to `expensive-act`
        const fakeCut = [[0, true]] as const;
        const recomputeDigest = (payload: Omit<Realization, "digest">) =>
          sha256Hex(
            canonicalSortedJson({
              actions: problem.actions,
              budget: problem.budget,
              checksMeta: alwaysPass.map((c) => ({
                name: c.name,
                version: c.version,
              })),
              cost: payload.cost,
              coverage: payload.coverage,
              goal: problem.goal,
              observe: problem.observe,
              preserve: problem.preserve,
              program: problem.program,
              protect: null,
              refinement: payload.refinement,
              revision: problem.revision,
              status: payload.status,
              visits: payload.visits,
              witness: payload.witness,
            })
          );

        // Obtain the expensive-act proposal honestly by running with a temporary reject-cheap check,
        // then submit that proposal + its cut against `alwaysPass` where cheap-act ACTUALLY passes!
        const rejectCheap: Requirement[] = [
          {
            name: "contract",
            version: "1",
            inspect: (read) => ({
              verdict: read(0) ? "fail" : read(1) ? "pass" : "fail",
              evidence: { ok: !read(0) },
            }),
          },
        ];
        const expensiveReal = await realizeChange(problem, rejectCheap);
        expect(expensiveReal.status).toBe("optimal");
        expect(expensiveReal.cost).toBe(cheap + extra);
        const { digest: _oldDig, ...restExp } = expensiveReal;
        const forgedInflated: Realization = {
          ...restExp,
          digest: recomputeDigest(restExp),
        };
        expect(
          await verifyRealization(problem, alwaysPass, forgedInflated)
        ).toBe(false);
        await expect(
          approveRealization(
            problem,
            alwaysPass,
            forgedInflated,
            forgedInflated.digest
          )
        ).rejects.toThrow();

        // Forge fake cuts excluding BOTH actions to falsely claim `impossible`!
        const rejectAll: Requirement[] = [
          {
            name: "contract",
            version: "1",
            inspect: (read) => {
              read(0);
              read(1);
              return { verdict: "fail", evidence: { ok: false } };
            },
          },
        ];
        const impReal = await realizeChange(problem, rejectAll);
        expect(impReal.status).toBe("impossible");
        expect(impReal.refinement.previous.length).toBeGreaterThanOrEqual(2);
        expect(fakeCut[0]?.[0]).toBe(0);
        const { digest: _impDig, ...restImp } = impReal;
        const forgedImpossible: Realization = {
          ...restImp,
          digest: recomputeDigest(restImp),
        };
        expect(
          await verifyRealization(problem, alwaysPass, forgedImpossible)
        ).toBe(false);

        // Round-2 Blocker 7: tampered `visits: []`, `coverage.valid: false`, and extra keys MUST be rejected even with recomputed valid digest!
        const { digest: _gDig, ...restGen } = genuine;
        const tamperedVisits: Omit<Realization, "digest"> = {
          ...restGen,
          visits: [],
        };
        expect(
          await verifyRealization(problem, alwaysPass, {
            ...tamperedVisits,
            digest: recomputeDigest(tamperedVisits),
          })
        ).toBe(false);

        const tamperedCov: Omit<Realization, "digest"> = {
          ...restGen,
          coverage: { cuts: { nodes: [] }, obligations: 0, valid: false },
        };
        expect(
          await verifyRealization(problem, alwaysPass, {
            ...tamperedCov,
            digest: recomputeDigest(tamperedCov),
          })
        ).toBe(false);

        const extraKey = {
          ...genuine,
          forgedExtra: true,
        } as unknown as Realization;
        expect(await verifyRealization(problem, alwaysPass, extraKey)).toBe(
          false
        );

        // Round-3 Blocker 5: forged check/previous evidence, wiped previous.proposal.visits/coverage,
        // and extra keys inside refinement/checks/previous MUST be rejected even with recomputed digest!
        const { digest: _expDig, ...restWithPrev } = expensiveReal;
        const forgedCheckEv: Omit<Realization, "digest"> = {
          ...restWithPrev,
          refinement: {
            ...restWithPrev.refinement,
            checks: restWithPrev.refinement.checks.map((c, idx) =>
              idx === 0 ? { ...c, evidence: { forged: "fake-check-ev" } } : c
            ),
          },
        };
        expect(
          await verifyRealization(problem, rejectCheap, {
            ...forgedCheckEv,
            digest: recomputeDigest(forgedCheckEv),
          })
        ).toBe(false);

        const forgedPrevEv: Omit<Realization, "digest"> = {
          ...restWithPrev,
          refinement: {
            ...restWithPrev.refinement,
            previous: restWithPrev.refinement.previous.map((pr, idx) =>
              idx === 0
                ? {
                    ...pr,
                    evidence: { forged: "fake-rejection-ev" },
                  }
                : pr
            ),
          },
        };
        expect(
          await verifyRealization(problem, rejectCheap, {
            ...forgedPrevEv,
            digest: recomputeDigest(forgedPrevEv),
          })
        ).toBe(false);

        const wipedPrevProposal: Omit<Realization, "digest"> = {
          ...restWithPrev,
          refinement: {
            ...restWithPrev.refinement,
            previous: restWithPrev.refinement.previous.map((pr, idx) =>
              idx === 0
                ? {
                    ...pr,
                    proposal: {
                      ...pr.proposal,
                      coverage: { obligations: 0, valid: false },
                      visits: [],
                    },
                  }
                : pr
            ),
          },
        };
        expect(
          await verifyRealization(problem, rejectCheap, {
            ...wipedPrevProposal,
            digest: recomputeDigest(wipedPrevProposal),
          })
        ).toBe(false);

        const extraRefKey = {
          ...restWithPrev,
          refinement: {
            ...restWithPrev.refinement,
            extraInjected: "evil",
          },
        } as unknown as Omit<Realization, "digest">;
        expect(
          await verifyRealization(problem, rejectCheap, {
            ...extraRefKey,
            digest: recomputeDigest(extraRefKey),
          })
        ).toBe(false);
      }),
    { arbitrary: { runs: 4 } }
  );
});
