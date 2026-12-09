// Generated from specs/bisim-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified zero-solver proof-kernel certificate verifier for `proof/bisim` (finite relational bisimulation, symbolic SMT bisimulation, and finite/symbolic coalgebra morphisms).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] checkBisimulationCertificate accepts valid finite bisimulation and rejects tampered observations or unmatched edges (proved: true, proof/valid?: true)
 * - [prove] checkBisimulationCertificate accepts valid symbolic bisimulation and rejects missing or invalid subproofs (proved: true, proof/valid?: true)
 * - [prove] checkBisimulationCertificate accepts valid finite and symbolic coalgebra-morphism certificates and rejects unclosed or non-commuting squares (proved: true, proof/valid?: true)
 */

import { isPlainObject, ownGet } from "@/logic/terms";

/** True when `item` is an array of exactly `len` strings. */
const isStringTuple = (item: unknown, len: number): boolean =>
  Array.isArray(item) && (((item as unknown as readonly unknown[])).length === len) && ((item as unknown as readonly unknown[])).every(((x: unknown) => typeof (x) === "string"));

/** True when `[l, r]` belongs to the verified bisimulation relation `pairs`. */
const hasPair = (pairs: readonly unknown[], l: unknown, r: unknown): boolean =>
  (pairs).some(((p: unknown) => Array.isArray(p) && (((p as unknown as readonly unknown[])).at(0) === l) && (((p as unknown as readonly unknown[])).at(1) === r)));

const countSideEdges = (pairs: readonly unknown[], edges: readonly unknown[], idx: number): number =>
  (((pairs).reduce<unknown>(((acc: unknown, pair: unknown) => (acc as unknown as number) + (((edges).filter(((e: unknown) => ((e as unknown as readonly unknown[])).at(0) === ((pair as unknown as readonly unknown[])).at(idx))) as unknown as readonly unknown[])).length), 0)) as unknown as number);

/** Verifies one direction (`isBack=false` forth, `isBack=true` back) of `R <= Phi(R)` over `pairs`. */
const sideSimulationHolds = (pairs: readonly unknown[], srcEdges: readonly unknown[], dstEdges: readonly unknown[], isBack: boolean): boolean =>
  (pairs).every(((pair: unknown) => {
  const src = ((pair as unknown as readonly unknown[])).at(((isBack ? 1 : 0) as unknown as number));
  const dst = ((pair as unknown as readonly unknown[])).at(((isBack ? 0 : 1) as unknown as number));
  return (srcEdges).every(((se: unknown) => (((se as unknown as readonly unknown[])).at(0) !== src) || (dstEdges).some(((de: unknown) => (((de as unknown as readonly unknown[])).at(0) === dst) && (((de as unknown as readonly unknown[])).at(1) === ((se as unknown as readonly unknown[])).at(1)) && (isBack ? hasPair(pairs, ((de as unknown as readonly unknown[])).at(2), ((se as unknown as readonly unknown[])).at(2)) : hasPair(pairs, ((se as unknown as readonly unknown[])).at(2), ((de as unknown as readonly unknown[])).at(2)))))));
}));

const finiteShapesValid = (pairs: readonly unknown[], obs: readonly unknown[], leftEdges: readonly unknown[], rightEdges: readonly unknown[]): boolean =>
  ((obs).length === (pairs).length) && (pairs).every(((p: unknown) => isStringTuple(p, 2))) && (obs).every(((o: unknown) => isStringTuple(o, 2) && (((o as unknown as readonly unknown[])).at(0) === ((o as unknown as readonly unknown[])).at(1)))) && (leftEdges).every(((e: unknown) => isStringTuple(e, 3))) && (rightEdges).every(((e: unknown) => isStringTuple(e, 3)));

const verifyFiniteBisim = (cert: Record<string, unknown>): boolean => {
  const pairs = ownGet(cert, "pairs", undefined);
  const obs = ownGet(cert, "obs", undefined);
  const leftEdges = ownGet(cert, "leftEdges", undefined);
  const rightEdges = ownGet(cert, "rightEdges", undefined);
  if (!(Array.isArray(pairs)) || !(Array.isArray(obs)) || !(Array.isArray(leftEdges)) || !(Array.isArray(rightEdges)) || (((pairs as unknown as readonly unknown[])).length === 0)) {
    return false;
  }
  return (ownGet(cert, "checkedPairs", -1) === ((pairs as unknown as readonly unknown[])).length) && finiteShapesValid((pairs as unknown as readonly unknown[]), (obs as unknown as readonly unknown[]), (leftEdges as unknown as readonly unknown[]), (rightEdges as unknown as readonly unknown[])) && (ownGet(cert, "checkedForth", -1) === countSideEdges((pairs as unknown as readonly unknown[]), (leftEdges as unknown as readonly unknown[]), 0)) && (ownGet(cert, "checkedBack", -1) === countSideEdges((pairs as unknown as readonly unknown[]), (rightEdges as unknown as readonly unknown[]), 1)) && sideSimulationHolds((pairs as unknown as readonly unknown[]), (leftEdges as unknown as readonly unknown[]), (rightEdges as unknown as readonly unknown[]), false) && sideSimulationHolds((pairs as unknown as readonly unknown[]), (rightEdges as unknown as readonly unknown[]), (leftEdges as unknown as readonly unknown[]), true);
};

/** Zero-solver verifier for symbolic SMT bisimulation certificates (`forth`, `back`, and optional `observation`/`initiation` subproofs). */
const verifySymbolicBisim = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const forth = ownGet(cert, "forth", undefined);
  const back = ownGet(cert, "back", undefined);
  const obs = ownGet(cert, "observation", undefined);
  const init = ownGet(cert, "initiation", undefined);
  return (forth !== undefined) && (back !== undefined) && verifySub(forth) && verifySub(back) && ((obs === undefined) || verifySub(obs)) && ((init === undefined) || verifySub(init));
};

/** Checks a single finite coalgebra-morphism commuting square `[seedKey, obsSrcKey, obsTgtKey, childTriples]`. */
const verifyFiniteSquare = (squares: readonly unknown[], sq: unknown): boolean =>
  Array.isArray(sq) && (((sq as unknown as readonly unknown[])).length === 4) && (typeof (((sq as unknown as readonly unknown[])).at(0)) === "string") && (typeof (((sq as unknown as readonly unknown[])).at(1)) === "string") && (typeof (((sq as unknown as readonly unknown[])).at(2)) === "string") && (((sq as unknown as readonly unknown[])).at(1) === ((sq as unknown as readonly unknown[])).at(2)) && Array.isArray(((sq as unknown as readonly unknown[])).at(3)) && ((((sq as unknown as readonly unknown[])).at(3) as unknown as readonly unknown[])).every(((c: unknown) => isStringTuple(c, 3) && (((c as unknown as readonly unknown[])).at(1) === ((c as unknown as readonly unknown[])).at(2)) && (squares).some(((other: unknown) => Array.isArray(other) && (((other as unknown as readonly unknown[])).at(0) === ((c as unknown as readonly unknown[])).at(0))))));

/** Zero-solver verifier for finite or symbolic single-step coalgebra-morphism certificates. */
const verifyCoalgebraMorphism = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  if (ownGet(cert, "symbolic", false) === true) {
    const commute = ownGet(cert, "commute", undefined);
    const obs = ownGet(cert, "observation", undefined);
    return (commute !== undefined) && verifySub(commute) && ((obs === undefined) || verifySub(obs));
  }
  const squares = ownGet(cert, "squares", undefined);
  return Array.isArray(squares) && (((squares as unknown as readonly unknown[])).length > 0) && (ownGet(cert, "checkedSeeds", -1) === ((squares as unknown as readonly unknown[])).length) && ((squares as unknown as readonly unknown[])).every(((sq: unknown) => verifyFiniteSquare((squares as unknown as readonly unknown[]), sq)));
};

/** Zero-solver proof-kernel verifier for `kind: "bisimulation"` certificates (`finite`, `symbolic`, and `coalgebra-morphism`). */
export const checkBisimulationCertificate = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  if (!(isPlainObject(cert)) || (ownGet(cert, "kind", undefined) !== "bisimulation") || (ownGet(cert, "proved", false) !== true) || (ownGet(cert, "bisimilar", false) !== true)) {
    return false;
  }
  if (ownGet(cert, "mode", undefined) === "finite") {
    return verifyFiniteBisim(cert);
  }
  if (ownGet(cert, "mode", undefined) === "symbolic") {
    return verifySymbolicBisim(cert, verifySub);
  }
  if (ownGet(cert, "mode", undefined) === "coalgebra-morphism") {
    return verifyCoalgebraMorphism(cert, verifySub);
  }
  return false;
};
