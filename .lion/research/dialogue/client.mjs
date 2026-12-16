// A request contains a Lion program, the finite input inventory and a
// choice of what the caller wants to know. A replay is always fresh.
import { check, discover } from "./dialogue.mjs";
import { evaluate } from "./lion.mjs";

export function explore({
  bits,
  program,
  maxSteps,
  limit,
  known = [],
  start = [],
  prices,
  locked = [],
}) {
  const answer = evaluate(program, maxSteps);
  const proof = discover(bits, answer, limit);
  if (proof.status === "unknown") {
    return proof;
  }
  const q = check(bits, answer, proof);
  const yes = (row) => row.result.returned === true;
  return {
    proof,
    actual: q.at(start),
    returnsTrue: q.decide(known, yes),
    ...(prices ? { changes: q.edit(start, prices, yes, locked) } : {}),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(explore(JSON.parse(process.argv[2]))));
}
