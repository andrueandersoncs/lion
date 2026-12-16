import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { Families } from "../../../packages/core/src/modules/planning/families.ts";
import { project } from "./project.mjs";
import { direction, first, guarded, want } from "./search.mjs";

const modes = ["exhausted", "matched"];
const methods = Object.fromEntries(
  modes.map((k) => [
    k,
    runInThisContext(
      project(
        "(d,x,n,b) => [$seek.truth(b),$seek.count(n),$seek.family(d,x,m=>m),$seek.bound(b),$seek.dependency(b)]",
        k
      )
    ),
  ])
);
const states = [new Set(), new Set([0]), new Set([1]), new Set([0, 1])];
const test = (mask, w) => ((mask >> w) & 1) === 1;
function pack(d, mask) {
  const pair = (i) =>
    d.branch(1, Number(test(mask, i)), Number(test(mask, i + 2)));
  return d.branch(0, pair(0), pair(1));
}

// One bit per possible edit set. Build the reference in ordinary arrays,
// independently of the diagram ordering and of the projected read masks.
export function compare(active, rows) {
  let charged = 0;
  const d = new Families((n) => {
    charged += n;
  });
  const input = rows.map(([v, m, e]) => ({
    visible: pack(d, v),
    match: pack(d, m),
    error: pack(d, e),
  }));
  const result = guarded(d, pack(d, active), input);
  const total = rows.every(([, , e]) => !e);
  const masks = total ? input.map((r) => d.and(r.visible, r.match)) : undefined;
  let stops = 0,
    found = 0,
    empty = 0,
    reads = 0;
  for (const [world, state] of states.entries()) {
    const see = (k) => d.contains(k, state);
    const source = rows.map(([v, m, e], i) => ({
      i,
      visible: test(v, world),
      match: test(m, world),
      error: test(e, world),
    }));
    const available = source.filter((x) => x.visible);
    const enabled = test(active, world);
    const end = enabled ? available.find((x) => x.error || x.match) : undefined;
    const reached = enabled
      ? available.filter((x) => !end || x.i <= end.i).map((x) => x.i)
      : [];
    const selected = (x) => x.flatMap((a, i) => (see(a) ? [i] : []));
    invariant.deepEqual(selected(result.demands), reached);
    invariant.deepEqual(selected(result.faults), end?.error ? [end.i] : []);
    invariant.deepEqual(
      selected(result.hits),
      end && !end.error ? [end.i] : []
    );
    invariant.equal(see(result.rest), enabled && !end);
    if (!enabled) {
      continue;
    }
    const trace = [];
    const probes = available.map((x) => () => {
      trace.push(x.i);
      if (x.error) {
        throw x;
      }
      return { matched: x.match, answer: x.i };
    });
    if (end?.error) {
      invariant.throws(
        () => first(probes),
        (e) => e === end
      );
      stops++;
    } else {
      const answer = first(probes);
      invariant.equal(answer.answer, end?.i);
      invariant.equal(want("exhausted", answer), !end);
      if (end) {
        found++;
      } else {
        empty++;
      }
    }
    invariant.deepEqual(trace, reached);
    reads += trace.length;
    if (total) {
      const n = available.filter((x) => x.match).length;
      for (const sign of modes) {
        const [truth, count, family, bound, strict] = methods[sign](
          d,
          masks,
          n,
          !!end
        );
        const yes = sign === "matched" ? n > 0 : n === 0;
        invariant.deepEqual(
          [truth, count, see(family), bound, strict],
          [yes, yes, yes, yes, sign !== "matched" || !!end]
        );
      }
    }
  }
  return { reads, stops, found, empty, charged };
}

function charge(length, ordered) {
  let work = 0;
  const d = new Families((n) => {
    work += n;
  });
  const v = d.branch(0, 0, 1),
    a = d.branch(1, 0, 1);
  const rows = Array.from({ length }, () => ({
    visible: v,
    match: 1,
    error: 0,
  }));
  const family = ordered
    ? guarded(d, a, rows).rest
    : d.and(
        a,
        d.not(rows.reduce((s, x) => d.or(s, d.and(x.visible, x.match)), 0))
      );
  return { work, absence: states.map((s) => d.contains(family, s)) };
}

export function checks() {
  const totals = { reads: 0, stops: 0, found: 0, empty: 0, charged: 0 };
  // For world zero, all five kinds of probe at each of six positions.
  // The other three worlds independently vary visibility and match flags.
  const cases = 5 ** 6;
  for (let i = 0; i < cases; i++) {
    const kinds = Array.from(
      { length: 6 },
      (_, j) => Math.floor(i / 5 ** j) % 5
    );
    const rows = kinds.map(
      (k) =>
        [
          [8, 8, 0],
          [7, 4, 0],
          [15, 1, 0],
          [11, 8, 1],
          [15, 11, 5],
        ][k]
    );
    const a = compare(1 + 2 * (i % 8), rows);
    for (const k of Object.keys(totals)) {
      totals[k] += a[k];
    }
  }
  invariant.equal(
    totals.reads > 0 &&
      totals.stops > 0 &&
      totals.found > 0 &&
      totals.empty > 0,
    true
  );
  const complete = compare(15, [
    [15, 12, 0],
    [7, 2, 0],
    [3, 1, 0],
  ]);
  invariant.equal(complete.found, 4);
  const ordered = charge(100, true),
    union = charge(100, false);
  invariant.deepEqual(ordered.absence, union.absence);
  const sameCost = ordered.work === union.work;
  const twoCopies = 2,
    matches = 1;
  const leftover = Math.max(0, twoCopies - matches);
  invariant.equal(leftover, 1);
  invariant.equal(
    methods.exhausted(new Families(() => {}), [1], matches, true)[1],
    false
  );
  const invalid = [
    "$seek.truth()",
    "$seek.deny(x)",
    "$seek.count(x, y)",
    "$seek.reason(x,y)",
    "$seek.other(b)",
    "$seek.bound(...x)",
    "$seek.family(d, $seek.truth(x))",
    "$seek.truth?.(b)",
    "$seek.truth(b && x)",
    "$seek.truth(x,)",
    "$seek?.count(x)",
    "$seek.__proto__(x)",
    "$seek.dependency(tick())",
    "$seek.family(get(), xs, p=>p)",
    "$seek.family(d, xs, p=>code(p,answer))",
    "$seek.family(d, xs, d=>d)",
    "$seek.family(d, xs, p=>code(\\u0061nswer))",
    "!$seek.count(x)",
  ];
  for (const expr of invalid) {
    invariant.throws(() => project(expr, "exhausted"), SyntaxError);
  }
  for (const k of [false, undefined, null, "true", "undefined", "", {}, 1]) {
    invariant.throws(() => direction(k), TypeError);
  }
  return {
    cases,
    totals,
    complete,
    ordered,
    union,
    sameCost,
    leftover,
    invalid: invalid.length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(checks()));
}
