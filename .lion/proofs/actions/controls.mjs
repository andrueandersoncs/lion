import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { bisim } from "./bisim.mjs";
import { checkClosure } from "./closure.mjs";
import { pairs, path, refine, separate, visible } from "./compare.mjs";
import { machines, native } from "./machines.mjs";

export function restrict(m, keep, name = m.name) {
  const indices = m.actions.flatMap((a, i) => (keep(a, i) ? [i] : []));
  return {
    name,
    actions: indices.map((i) => m.actions[i]),
    states: m.states.map((s) => ({
      ...s,
      edges: indices.map((i) => s.edges[i]),
    })),
  };
}
export const openPolicy = (m) =>
  restrict(m, (a) => a.slice(1) !== "other", "open");
function replace(m, name, change) {
  return {
    name,
    actions: m.actions,
    states: m.states.map((s, i) => ({
      ...s,
      edges: s.edges.map((e, j) => change(e, i, m.actions[j], s.id)),
    })),
  };
}
function guards(all) {
  const open = openPolicy(all.find((m) => m.name === "all"));
  const guarded = all.find((m) => m.name === "guard");
  equal(guarded.actions, open.actions);
  const silent = (m) =>
    replace(m, `silent-${m.name}`, (e) => ({ ...e, out: "ok" }));
  const probe = replace(guarded, "probe", (e, i, label) =>
    label === "+direct" ? { out: e.out, to: i } : e
  );
  const redundant = replace(open, "redundant", (e, i, label, id) =>
    label === "+direct" && id[3] === "1" && id[5] === "0"
      ? { out: "refused", to: i }
      : e
  );
  const dropped = restrict(guarded, (a) => a !== "+direct", "dropped");
  const invisible = silent(guarded);
  const variants = [
    open,
    guarded,
    invisible,
    probe,
    silent(probe),
    dropped,
    redundant,
    silent(redundant),
  ];
  let errors = 0;
  const results = variants.map((m) => {
    const { reps, sizes } = refine(m);
    if (!same(reps, bisim(m))) {
      errors++;
    }
    const depths = {};
    for (const [x, y] of pairs(m)) {
      const word = separate(m, x, y);
      if ((word === null) !== (reps[x] === reps[y])) {
        errors++;
      }
      const key = word?.length ?? "equivalent";
      depths[key] = (depths[key] ?? 0) + 1;
    }
    return { name: m.name, sizes, depths };
  });
  const size = (name) => results.find((r) => r.name === name).sizes.at(-1);
  // Both sides already have a direct grant. The restricted add exposes the
  // response now. Without that response, remove the grant before adding it.
  const starts = ["000100", "000101"];
  const [a, b] = starts.map((id) =>
    guarded.states.findIndex((s) => s.id === id)
  );
  const direct = separate(guarded, a, b),
    delayed = separate(invisible, a, b);
  const traces = starts.map((id, i) => {
    const actual = native("guard", id, delayed);
    equal(actual, path(guarded, i ? b : a, delayed));
    return visible(actual);
  });
  const estimates = {
    openClasses: size("open"),
    guardedClasses: size("guard"),
    silentGuardClasses: size("silent-guard"),
    immediateDifferenceCanDisappear: direct.length === 1 && delayed.length > 1,
    laterDifferencePersists:
      delayed.length === 2 &&
      !same(traces[0].at(-1).view, traces[1].at(-1).view),
    responseOnlyClasses: size("probe"),
    silentProbeClasses: size("silent-probe"),
    droppedRequestHidesPrivilege: size("dropped") === 32,
    pairedErrors: errors,
  };
  return { estimates, results, example: { starts, direct, delayed, traces } };
}
function allPairs(labels) {
  const result = [];
  for (const [i, x] of labels.entries()) {
    for (const [j, y] of labels.entries()) {
      if (x === y) {
        result.push([i, j]);
      }
    }
  }
  return result;
}
function closures(all) {
  const outcomes = all
    .filter(
      (m) => m.name.startsWith("authority") || m.name.startsWith("deployment")
    )
    .map((m) => {
      const { reps, layers } = refine(m);
      const coarse = layers[0],
        identity = m.states.map((_, i) => i);
      const subset = allPairs(coarse).filter(([x, y]) => x === y);
      const covered = (pairs, labels) => same(pairs, allPairs(labels));
      ok(covered(allPairs(reps), reps));
      return {
        name: m.name,
        stable: checkClosure(m, reps),
        identity: checkClosure(m, identity),
        excess: identity.length - new Set(reps).size,
        coarse: checkClosure(m, coarse),
        empty: checkClosure(m, coarse, { only: [] }),
        partial: checkClosure(m, coarse, { only: subset }),
        omitted: allPairs(coarse).length - subset.length,
        emptyCovered: covered([], coarse),
        partialCovered: covered(subset, coarse),
      };
    });
  return {
    outcomes,
    estimates: {
      allStablePass: outcomes.every((r) => r.stable),
      identityPassDespiteMisses: outcomes.some(
        (r) => r.identity && r.excess > 0
      ),
      coarseRejected: outcomes.every((r) => !r.coarse),
      emptyCanPass: outcomes.some((r) => r.empty),
      partialCanPass: outcomes.some((r) => r.partial && r.omitted > 0),
      coverageCatchesOmission: outcomes.every(
        (r) => !(r.emptyCovered || r.partialCovered)
      ),
    },
  };
}
if (import.meta.main) {
  const all = machines();
  const g = guards(all),
    c = closures(all);
  for (const r of [
    { guard: g.estimates, closure: c.estimates },
    g.example,
    ...g.results,
    ...c.outcomes,
  ]) {
    console.log(JSON.stringify(r));
  }
}
