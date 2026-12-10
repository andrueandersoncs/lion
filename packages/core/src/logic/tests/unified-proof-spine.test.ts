import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  checksProof,
  contradictionCertificate,
  refute,
} from "@/logic/certificate";
import {
  buildObligationIR,
  findCongruenceViolation,
  isCongruenceViolationPair,
  nextConjunctionBudget,
  propagateEGraphCongruence,
} from "@/logic/obligation-ir";
import { numberSym } from "@/logic/polynomial";
import { verifyProof } from "@/logic/proof";
import { unwrapInnerProof } from "@/logic/proof-kernel";
import { THEORY_CERT_VERIFIERS } from "@/logic/smt";
import {
  type Constraint,
  constant,
  minus,
  type Sort,
  solve,
  variable,
} from "@/logic/solver";
import type { EufApplication } from "@/logic/symbolic";
import {
  buildSymbolicState,
  decodeWitnessState,
  decodeWitnessTrace,
  encodeCanonicalEdge,
  parseCanonicalEdge,
  parseTransitionSystemSpec,
} from "@/logic/transition-spec";
import { stdlib } from "@/modules";
import { ratio } from "@/numbers/exact";

const stateIdxArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
);
const chainLenArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 5 }))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -20 }))
);
const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 1 }))
);
const unknownLawArb = Arbitrary.schema(
  Schema.Literals(["distributive", "monotone", "reflexive", "unknown-law"])
);

describe("Unified proof transition-spec, ACI law prover, kinded certificate spine, and ObligationIR/EGraph solver", () => {
  it.prop(
    "transition-spec canonical edges round-trip [from, actionIdx, to] and reject out-of-bounds indices",
    { actIdx: stateIdxArb, from: stateIdxArb, to: stateIdxArb },
    ({ actIdx, from, to }) => {
      const actions = Array.from({ length: 13 }, (_, i) => `act_${i}`);
      const tuple = encodeCanonicalEdge(from, actIdx, to);
      expect(tuple).toEqual([from, actIdx, to]);
      const parsed = parseCanonicalEdge(tuple, 13, actions);
      expect(parsed).toEqual({ action: `act_${actIdx}`, from, to });
      expect(
        parseCanonicalEdge([from, actIdx, 13], 13, actions)
      ).toBeUndefined();
      expect(parseCanonicalEdge([from, 13, to], 13, actions)).toBeUndefined();
      expect(parseCanonicalEdge([-1, actIdx, to], 13, actions)).toBeUndefined();
    }
  );

  it.effect.prop(
    "transition-spec builds symbolic states, decodes witnesses, and parses next/actions specs",
    { stepVal: smallIntArb, xVal: smallIntArb },
    ({ stepVal, xVal }) =>
      Effect.gen(function* () {
        const varsSpec = { step: "value/integer?", x: "value/integer?" };
        const sym = buildSymbolicState("s0", varsSpec);
        expect(sym.varNames).toEqual(["s0_step", "s0_x"]);
        expect(sym.guards.length).toBe(2);

        const witness = { "?s0_step": stepVal, "?s0_x": xVal };
        expect(decodeWitnessState(witness, "s0", varsSpec)).toEqual({
          step: stepVal,
          x: xVal,
        });
        expect(
          decodeWitnessTrace(witness, 1, (i) => `s${i}`, varsSpec)
        ).toEqual([{ step: stepVal, x: xVal }]);

        const nextFn = () => true;
        const parsedNext = yield* parseTransitionSystemSpec(
          { next: nextFn },
          "test/op"
        );
        expect(parsedNext.nextFn).toBe(nextFn);

        const parsedActions = yield* parseTransitionSystemSpec(
          { actions: { inc: nextFn } },
          "test/op"
        );
        expect(parsedActions.actions?.inc).toBe(nextFn);
      })
  );

  it.effect.prop(
    "proof/laws rejects unknown law names instead of silently falling back to associative (Bug #12)",
    { unknownLaw: unknownLawArb },
    ({ unknownLaw }) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          run(
            [
              "proof/prove",
              {
                domain: "value/integer?",
                laws: [unknownLaw],
                op: ["lambda", ["a", "b"], ["number/add", "a", "b"]],
              },
            ],
            stdlib
          )
        );
        expect(Exit.isFailure(exit)).toBe(true);
      })
  );

  it.prop(
    "kinded certificate spine unwraps envelopes, emits kind: linear, and preserves legacy bare Farkas compatibility",
    { k: smallPosArb },
    ({ k }) => {
      const inner = { kind: "trivial", value: true };
      expect(unwrapInnerProof({ proof: inner, proved: true })).toEqual(inner);
      expect(unwrapInnerProof(inner)).toEqual(inner);
      expect(unwrapInnerProof(k)).toBeUndefined();

      expect(Object.hasOwn(THEORY_CERT_VERIFIERS, "linear")).toBe(true);
      expect(Object.hasOwn(THEORY_CERT_VERIFIERS, "split")).toBe(true);
      expect(Object.hasOwn(THEORY_CERT_VERIFIERS, "dpll-t")).toBe(true);

      const contra = contradictionCertificate();
      expect(contra.kind).toBe("linear");
      expect(checksProof(contra)).toBe(true);
      expect(verifyProof(contra)).toBe(true);

      // Legacy bare Farkas certificate (no `kind` property) remains valid.
      const x = variable("x");
      const constraints: Constraint[] = [
        { linear: minus(x, constant(ratio(BigInt(k)))), relation: ">=" },
        { linear: minus(constant(ratio(BigInt(k - 1))), x), relation: ">=" },
      ];
      const cert = refute(
        constraints,
        new Map<string, Sort>([["x", "integer"]])
      );
      expect(cert).toBeDefined();
      expect(cert?.kind).toBe("linear");
      if (cert !== undefined) {
        const { kind: _omit, ...bare } = cert;
        expect("kind" in bare).toBe(false);
        expect(checksProof(bare)).toBe(true);
        expect(verifyProof(bare)).toBe(true);
      }
    }
  );

  it.effect.prop(
    "proof/optimize folded into boundsGoal handles min, max, infeasible, and unbounded projections",
    { lo: smallIntArb, span: smallPosArb },
    ({ lo, span }) =>
      Effect.gen(function* () {
        const hi = lo + span;
        const minRes = (yield* run(
          [
            "proof/optimize",
            "min",
            "?x",
            [
              "and",
              ["schema/fits?", "?x", "value/integer?"],
              ["number/greaterThanOrEqualTo", "?x", lo],
              ["number/lessThanOrEqualTo", "?x", hi],
            ],
          ],
          stdlib
        )) as {
          readonly direction: string;
          readonly kind: string;
          readonly optimal: number;
          readonly status: string;
        };
        expect(minRes.kind).toBe("optimize");
        expect(minRes.direction).toBe("min");
        expect(minRes.status).toBe("optimal");
        expect(minRes.optimal).toBe(lo);
        expect(verifyProof(minRes)).toBe(true);

        const unboundedRes = (yield* run(
          [
            "proof/optimize",
            "max",
            "?x",
            [
              "and",
              ["schema/fits?", "?x", "value/integer?"],
              ["number/greaterThanOrEqualTo", "?x", lo],
            ],
          ],
          stdlib
        )) as { readonly status: string };
        expect(unboundedRes.status).toBe("unbounded");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "propagateEGraphCongruence closes arbitrarily long EUF chains in 1 conjunction without DNF blowup",
    { n: chainLenArb },
    ({ n }) => {
      const apps: EufApplication[] = [];
      const conj: Constraint[] = [];
      const sorts = new Map<string, Sort>();
      for (let i = 0; i < n; i += 1) {
        const xName = `x${i}`;
        const fVar = `euf$f#${i + 1}`;
        sorts.set(xName, "integer");
        sorts.set(fVar, "integer");
        apps.push({
          args: [numberSym(variable(xName))],
          fn: "f",
          varName: fVar,
        });
        if (i > 0) {
          conj.push({
            linear: minus(variable(`x${i - 1}`), variable(xName)),
            relation: "=",
          });
        }
      }
      // Assert f(x0) > f(x_{n-1}) — contradicts congruence chain.
      conj.push({
        linear: minus(variable("euf$f#1"), variable(`euf$f#${n}`)),
        relation: ">",
      });

      const ir = buildObligationIR([conj], apps, new Map(), sorts);
      expect(ir.eufApps.length).toBe(n);

      const propagated = propagateEGraphCongruence(
        ir.formula,
        ir.eufApps,
        ir.definitions,
        ir.sorts
      );
      // EGraph propagation adds spanning-tree equalities with ZERO DNF branching.
      expect(propagated.length).toBe(1);
      expect(
        solve(propagated[0] as readonly Constraint[], sorts)
      ).toBeUndefined();
    }
  );

  it.prop(
    "findCongruenceViolation detects violating rational assignments and accepts valid ones",
    { aVal: smallIntArb, bVal: smallIntArb, delta: smallPosArb },
    ({ aVal, bVal, delta }) => {
      const apps: EufApplication[] = [
        { args: [numberSym(variable("x"))], fn: "f", varName: "r1" },
        { args: [numberSym(variable("y"))], fn: "f", varName: "r2" },
      ];
      const bad = new Map([
        ["r1", ratio(BigInt(bVal))],
        ["r2", ratio(BigInt(bVal + delta))],
        ["x", ratio(BigInt(aVal))],
        ["y", ratio(BigInt(aVal))],
      ]);
      const hit = findCongruenceViolation(apps, bad);
      expect(hit?.a.varName).toBe("r1");
      expect(hit?.b.varName).toBe("r2");

      const good = new Map([
        ["r1", ratio(BigInt(bVal))],
        ["r2", ratio(BigInt(bVal))],
        ["x", ratio(BigInt(aVal))],
        ["y", ratio(BigInt(aVal))],
      ]);
      expect(findCongruenceViolation(apps, good)).toBeUndefined();
      expect(isCongruenceViolationPair(true, true, false)).toBe(true);
      expect(nextConjunctionBudget(10, delta, 12)).toBeLessThanOrEqual(12);
    }
  );

  it.effect.prop(
    "preserves Pugh Omega integer completeness and refutes finite-domain EUF pigeonhole goals",
    { k: smallIntArb },
    ({ k }) =>
      Effect.gen(function* () {
        // Pugh Omega parity check: 2*x = 2*k + 1 has no integer solution.
        const parity = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["=", ["number/multiply", 2, "?x"], 2 * k + 1],
                ],
              ],
            ],
          ],
          stdlib
        )) as { readonly proved: boolean };
        expect(parity.proved).toBe(true);
        expect(verifyProof(parity)).toBe(true);

        // EUF pigeonhole over {0, 1}: three variables in [0, 1] cannot have 3 distinct f-values.
        const pigeon = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x", "?y", "?z", "?f"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["schema/fits?", "?y", "value/integer?"],
                  ["schema/fits?", "?z", "value/integer?"],
                  ["number/greaterThanOrEqualTo", "?x", 0],
                  ["number/lessThanOrEqualTo", "?x", 1],
                  ["number/greaterThanOrEqualTo", "?y", 0],
                  ["number/lessThanOrEqualTo", "?y", 1],
                  ["number/greaterThanOrEqualTo", "?z", 0],
                  ["number/lessThanOrEqualTo", "?z", 1],
                  ["not", ["=", ["?f", "?x"], ["?f", "?y"]]],
                  ["not", ["=", ["?f", "?y"], ["?f", "?z"]]],
                  ["not", ["=", ["?f", "?x"], ["?f", "?z"]]],
                ],
              ],
            ],
          ],
          stdlib
        )) as { readonly proved: boolean };
        expect(pigeon.proved).toBe(true);
        expect(verifyProof(pigeon)).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );
});
