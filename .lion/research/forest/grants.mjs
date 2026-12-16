import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { grantClaim, verifyGrant } from "../greenfield/certificates.mjs";
import { controls } from "../greenfield/grant.mjs";
import { valid } from "../strategy/check.mjs";
import { grantGame } from "../strategy/grant.mjs";
import { domain, grants } from "./grant.mjs";
import { forest, replay } from "./language.mjs";

const names = ["A", "B"];
// The native Lion and earlier interpreters expose only the leaf projection.
// Reconstruct the extra state IDs and public histories from the input alone.
function expectedTraces(worlds) {
  const n = worlds.length;
  return worlds.flatMap(({ source, allow, reports }, i) => {
    if (!reports.length) {
      return [[i, [], i, null]];
    }
    return reports.map((r) => {
      const label = Number(r === "B");
      return allow && r === source
        ? [i, [label, 0], 3 * n + label, label]
        : [i, [label], n + 2 * i + label, null];
    });
  });
}

function families() {
  const choices = [];
  for (const source of names) {
    for (const allow of [false, true]) {
      for (const reports of [[], ["A"], ["B"], ["B", "A"], [source, source]]) {
        choices.push({ source, allow, reports });
      }
    }
  }
  return [
    [],
    ...choices.map((w) => [w]),
    ...choices.flatMap((a) => choices.map((b) => [a, b])),
  ];
}

export async function compare() {
  const programs = await controls("grant", ["worlds"]);
  const digest = createHash("sha256");
  const inputs = families();
  invariant.equal(inputs.length, 421);
  invariant.equal(
    new Set(inputs.map((x) => JSON.stringify(x))).size,
    inputs.length
  );
  let extra = 0,
    must = 0,
    may = 0,
    leaves = 0;
  for (const worlds of inputs) {
    const basis = { worlds };
    const { result, traces, plans } = grants(worlds);
    if (worlds.length) {
      invariant.equal(valid(grantGame(worlds), plans.certificate), true);
      const free = domain(worlds, true).game;
      invariant.deepEqual(free, grantGame(worlds, true));
      const alternative = forest(free);
      invariant.equal(valid(free, alternative.certificate), true);
      if (!plans.count && alternative.count) {
        extra++;
      }
      if (plans.count) {
        invariant.ok(alternative.count > 0n);
      }
    }
    invariant.deepEqual(result, programs.lion(basis));
    invariant.deepEqual(result, programs.observation(basis));
    invariant.deepEqual(result, programs.candidate(basis));
    invariant.deepEqual(traces, expectedTraces(worlds));
    const cert = { basis, claim: grantClaim, leaves: result.leaves };
    invariant.equal(verifyGrant(basis, grantClaim, cert), result.must);
    invariant.equal(plans?.count ?? 0n, result.must ? 1n : 0n);
    invariant.equal(plans?.depth ?? null, result.must ? 2 : null);
    if (result.must) {
      invariant.deepEqual(replay(grantGame(worlds), plans.at(0n)), traces);
      invariant.equal(
        verifyGrant(basis, grantClaim, {
          ...cert,
          leaves: cert.leaves.slice(1),
        }),
        false
      );
    }
    must += Number(result.must);
    may += Number(result.may);
    leaves += traces.length;
    digest.update(JSON.stringify([worlds, result, traces]));
  }
  // Losing transition tables alone cannot answer the earlier source query.
  const denied = names.map((source) => [{ source, allow: false, reports: [] }]);
  invariant.deepEqual(grantGame(denied[0]), grantGame(denied[1]));
  const ownership = denied.map((worlds) => {
    const { common, after } = grants(worlds).result;
    return { common, after };
  });
  invariant.notDeepEqual(ownership[0], ownership[1]);
  return {
    families: inputs.length,
    must,
    may,
    leaves,
    extra,
    ownership,
    digest: digest.digest("hex"),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(await compare()));
}
