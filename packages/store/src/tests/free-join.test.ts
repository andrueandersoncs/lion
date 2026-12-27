import { describe, expect, it } from "@effect/vitest";
import {
  atomKey,
  type BodyGoal,
  CongruenceEngine,
  ftConst,
  type GroundAtom,
  matchBody,
  type RelGoal,
  rat,
  type Val,
  valKey,
  vRat,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  buildAtomTrie,
  evalFreeJoin,
  type FreeJoinMatch,
  selectFreeJoinVarOrder,
} from "../free-join.ts";

const intBetween = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const rels = ["r", "s", "t"] as const;
const varNames = ["x", "y", "z"] as const;

const atomArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      a0: intBetween(0, 3),
      a1: intBetween(0, 3),
      r: intBetween(0, 2),
    })
  ),
  ({ a0, a1, r }): GroundAtom => ({
    args: [vRat(rat(BigInt(a0))), vRat(rat(BigInt(a1)))],
    rel: rels[r] as string,
  })
);

const goalArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      a0: Schema.Struct({ isVar: Schema.Boolean, val: intBetween(0, 2) }),
      a1: Schema.Struct({ isVar: Schema.Boolean, val: intBetween(0, 2) }),
      r: intBetween(0, 2),
    })
  ),
  ({ a0, a1, r }): RelGoal => ({
    args: [
      a0.isVar
        ? { name: varNames[a0.val] as string, tag: "var" }
        : { tag: "val", value: vRat(rat(BigInt(a0.val))) },
      a1.isVar
        ? { name: varNames[a1.val] as string, tag: "var" }
        : { tag: "val", value: vRat(rat(BigInt(a1.val))) },
    ],
    rel: rels[r] as string,
  })
);

const canonicalSignature = (
  env: ReadonlyMap<string, Val>,
  posKeys: readonly string[]
): string => {
  const entries = [...env.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${valKey(v)}`);
  return `${entries.join(",")}||${posKeys.join("|")}`;
};

const matchSet = (matches: readonly FreeJoinMatch[]): string[] =>
  [...new Set(matches.map((m) => canonicalSignature(m.env, m.posKeys)))].sort();

describe("W2 @lionlang/store: Worst-Case Optimal Free-Join / Multi-Way Trie", () => {
  it.prop(
    "matches @lionlang/core matchBody exactly across constants, repeated vars, ground atoms, duplicates, and variable orders",
    {
      atoms: Arbitrary.array(atomArb, { maxLength: 18, minLength: 0 }),
      goals: Arbitrary.array(goalArb, { maxLength: 4, minLength: 0 }),
    },
    ({ atoms, goals }) => {
      // Deduplicate ground atoms for reference matchBody parity
      const uniqueAtoms: GroundAtom[] = [];
      const seen = new Set<string>();
      for (const a of atoms) {
        const k = atomKey(a.rel, a.args);
        if (!seen.has(k)) {
          seen.add(k);
          uniqueAtoms.push(a);
        }
      }
      const body: BodyGoal[] = goals.map((goal) => ({ goal, tag: "pos" }));
      const ref = matchBody(
        body,
        uniqueAtoms,
        new Set(),
        new CongruenceEngine(),
        (v) => ftConst(v)
      );
      const refSigs = [
        ...new Set(ref.states.map((s) => canonicalSignature(s.env, s.posKeys))),
      ].sort();

      // Free-Join over original (possibly duplicate-containing) atoms must match exact set & canonical posKeys
      const autoMatches = evalFreeJoin(goals, atoms);
      expect(matchSet(autoMatches)).toEqual(refSigs);

      // Reversed variable order must produce identical match set & canonical posKeys
      const atomsByRel = new Map<string, GroundAtom[]>();
      for (const a of atoms) {
        const list = atomsByRel.get(a.rel) ?? [];
        list.push(a);
        atomsByRel.set(a.rel, list);
      }
      const revOrder = [...selectFreeJoinVarOrder(goals, atomsByRel)].reverse();
      const revMatches = evalFreeJoin(goals, atoms, revOrder);
      expect(matchSet(revMatches)).toEqual(refSigs);
    }
  );

  it("evaluates cyclic triangle queries with large star hubs without O(N^2) intermediate blowup", () => {
    const N = 400;
    const atoms: GroundAtom[] = [];
    for (let i = 1; i <= N; i++) {
      // Star hub at 0: R(0, i) and S(i, 0) create 400x400 pairs if joined naively without T(z, x)
      atoms.push({ args: [vRat(rat(0n)), vRat(rat(BigInt(i)))], rel: "R" });
      atoms.push({ args: [vRat(rat(BigInt(i))), vRat(rat(0n))], rel: "S" });
    }
    // Only two closing triangles: (0, 7, 0) and (0, 99, 0) via T(0, 0) & extra directed triangle (1, 2, 3)
    atoms.push({ args: [vRat(rat(1n)), vRat(rat(2n))], rel: "R" });
    atoms.push({ args: [vRat(rat(2n)), vRat(rat(3n))], rel: "S" });
    atoms.push({ args: [vRat(rat(3n)), vRat(rat(1n))], rel: "T" });

    const goals: RelGoal[] = [
      {
        args: [
          { name: "x", tag: "var" },
          { name: "y", tag: "var" },
        ],
        rel: "R",
      },
      {
        args: [
          { name: "y", tag: "var" },
          { name: "z", tag: "var" },
        ],
        rel: "S",
      },
      {
        args: [
          { name: "z", tag: "var" },
          { name: "x", tag: "var" },
        ],
        rel: "T",
      },
    ];
    const matches = evalFreeJoin(goals, atoms);
    expect(matches.length).toBe(1);
    expect(matches[0]?.posKeys).toEqual([
      atomKey("R", [vRat(rat(1n)), vRat(rat(2n))]),
      atomKey("S", [vRat(rat(2n)), vRat(rat(3n))]),
      atomKey("T", [vRat(rat(3n)), vRat(rat(1n))]),
    ]);
  });

  it("enforces intra-atom repeated variables, ground 0-var atoms, and rejects malformed varOrder", () => {
    const atoms: GroundAtom[] = [
      { args: [vRat(rat(1n)), vRat(rat(1n))], rel: "eq2" },
      { args: [vRat(rat(1n)), vRat(rat(2n))], rel: "eq2" },
      { args: [vRat(rat(9n))], rel: "flag" },
    ];
    const diagGoal: RelGoal = {
      args: [
        { name: "x", tag: "var" },
        { name: "x", tag: "var" },
      ],
      rel: "eq2",
    };
    const missingGround: RelGoal = {
      args: [{ tag: "val", value: vRat(rat(8n)) }],
      rel: "flag",
    };
    const presentGround: RelGoal = {
      args: [{ tag: "val", value: vRat(rat(9n)) }],
      rel: "flag",
    };

    // Diagonal filter rejects (1, 2) and keeps only (1, 1)
    const ok = evalFreeJoin([diagGoal, presentGround], atoms);
    expect(ok.length).toBe(1);
    expect(ok[0]?.env.get("x")).toEqual(vRat(rat(1n)));

    // Missing ground atom rejects entire conjunction
    expect(evalFreeJoin([diagGoal, missingGround], atoms)).toEqual([]);

    // Malformed custom varOrder (duplicate or missing var) must throw
    expect(() => buildAtomTrie(diagGoal, 0, atoms, ["x", "x"])).toThrow();
    expect(() => buildAtomTrie(diagGoal, 0, atoms, [])).toThrow();
    expect(() => evalFreeJoin([diagGoal], atoms, [])).toThrow();
    expect(() => evalFreeJoin([], atoms, ["x", "x"])).toThrow();
  });
});
