import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { controls } from "../greenfield/grant.mjs";
import { analyze, decide, grantGame } from "./grant.mjs";
import { direct } from "./oracle.mjs";
export async function compare() {
  const native = await controls("grant", ["worlds"]);
  const kinds = ["A", "B"].flatMap((source) =>
    [false, true].flatMap((allow) =>
      [[], ["A"], ["B"], ["B", "A"], [source, source]].map((reports) => ({
        source,
        reports,
        allow,
      }))
    )
  );
  const sets = [
    [],
    ...kinds.map((w) => [w]),
    ...kinds.flatMap((w) => kinds.map((t) => [w, t])),
  ];
  const digest = createHash("sha256");
  let must = 0,
    may = 0,
    extra = 0,
    leaves = 0;
  let witness;
  for (const worlds of sets) {
    const actual = analyze(worlds);
    const target = native.lion({ worlds });
    invariant.deepEqual(target, native.observation({ worlds }));
    invariant.deepEqual(target, native.candidate({ worlds }));
    invariant.deepEqual(actual, target);
    const responses = [false, true].map((free) => {
      const g = grantGame(worlds, free),
        choice = decide(g);
      invariant.deepEqual(choice, direct(g));
      return choice;
    });
    invariant.equal(responses[0].depth !== null, target.must);
    if (target.must) {
      invariant.equal(responses[1].depth, 2);
    }
    if (!target.must && responses[1].depth !== null) {
      extra++;
      witness ??= { worlds, actual, responses };
    }
    must += Number(actual.must);
    may += Number(actual.may);
    leaves += actual.leaves.length;
    digest.update(JSON.stringify([worlds, target, actual, responses]));
  }
  invariant.equal(sets.length, 421);
  return {
    families: sets.length,
    must,
    may,
    extra,
    leaves,
    witness,
    digest: digest.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await compare()));
}
