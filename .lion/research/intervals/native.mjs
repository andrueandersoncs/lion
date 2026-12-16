// Native planning accepts only positive prices. A null price withholds the
// corresponding toggle. All bids belong to this single relation and rule.
import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import bids from "../breadth/bids.json";

const n = bids.rows.length;
const ids = [...bids.rows.keys()];
const bits = (mask) => ids.filter((i) => mask & (1 << i));
const offer = (i) => ["offer", ...bids.rows[i]];
const edit = (start, i) => [start & (1 << i) ? "retract" : "fact", offer(i)];
const quote = (x) => ["quote", x];

export function open(createSession, start) {
  const s = createSession();
  s.evalSync([
    "begin",
    ["relation", "offer", ["price", "vendor"]],
    ["relation", "winners", ["selected0", "selected1"]],
    bids.rule,
    ...(start ? [["fact", ...bits(start).map(offer)]] : []),
  ]);
  return s;
}

const observation = {
  offers: ["query", ["offer", "?price", "?vendor"]],
  winners: ["query", ["winners", "?low", "?high"]],
};

export function read(s, changes = []) {
  const { offers, winners } = s.evalSync(
    changes.length ? ["assuming", ...changes, observation] : observation
  );
  let mask = 0;
  for (const { price, vendor } of offers) {
    const i = bids.rows.findIndex(([p, v]) => p === price && v === vendor);
    invariant.ok(i >= 0 && !(mask & (1 << i)));
    mask |= 1 << i;
  }
  invariant.equal(winners.length, mask ? 1 : 0);
  return { mask, answer: mask ? [winners[0].low, winners[0].high] : null };
}

// Exhaustive endpoint oracle. Each fact can be toggled once. The price to
// reach a subset is determined by exactly its differences from the start.
export function answer(mask) {
  if (!mask) {
    return null;
  }
  const rows = bits(mask).map((i) => bids.rows[i]);
  const winner = (extreme) => {
    const p = extreme(...rows.map(([price]) => price));
    return Math.min(...rows.filter(([price]) => price === p).map(([, v]) => v));
  };
  return [winner(Math.min), winner(Math.max)];
}
export function optimum(start, costs, target) {
  let best = null;
  const ends = [];
  for (let mask = 0; mask < 2 ** n; mask++) {
    if (!same(answer(mask), target)) {
      continue;
    }
    const changes = bits(start ^ mask);
    if (changes.some((i) => costs[i] === null)) {
      continue;
    }
    const total = changes.reduce((sum, i) => sum + costs[i], 0);
    if (best === null || total < best) {
      best = total;
      ends.length = 0;
    }
    if (total === best) {
      ends.push(mask);
    }
  }
  return { optimum: best, ends };
}

function submit(createSession, start, costs, target) {
  const s = open(createSession, start);
  const copy = open(createSession, start);
  const before = read(s);
  invariant.deepEqual(before, { mask: start, answer: answer(start) });
  invariant.deepEqual(read(copy), before);
  // Lower prices first so that the visit budget covers this family. Each
  // action id is the original offer index even when a permission is absent.
  const actions = ids
    .filter((i) => costs[i] !== null)
    .map((i) => ({ id: String(i), cost: costs[i], edit: edit(start, i) }))
    .sort((a, b) => a.cost - b.cost);
  const request = {
    actions,
    budget: 128,
    goal: ["winners", ...target],
    preserve: [],
  };
  const p = s.evalSync(["plan/make-true", quote(request)]);
  const verify = (session, req = request, proposal = p) =>
    session.evalSync(["plan/verify?", quote(req), quote(proposal)]);
  const verified = verify(s);
  const copied = verify(copy);
  const repriced = structuredClone(request);
  repriced.actions[0].cost++;
  const priceChanged = verify(s, repriced);
  const altered = verify(s, request, { ...p, cost: (p.cost ?? 0) + 1 });
  const { optimum: bill, ends } = optimum(start, costs, target);
  const path = p.witness?.steps.map((step) => Number(step.action.id)) ?? [];
  const previews = [];
  let replay = null;
  let copiedReplay = null;
  if (p.status === "optimal") {
    const changes = [];
    let mask = start;
    for (const [j, i] of path.entries()) {
      const { action } = p.witness.steps[j];
      invariant.deepEqual(action, {
        id: String(i),
        cost: costs[i],
        edit: edit(start, i),
      });
      changes.push(action.edit);
      mask ^= 1 << i;
      const seen = read(s, changes);
      invariant.deepEqual(seen, { mask, answer: answer(mask) });
      previews.push(seen);
    }
    const call = ["plan/replay", quote(request), quote(p), quote(p.digest)];
    const fresh = createSession();
    fresh.evalSync(s.evalSync(call));
    replay = read(fresh);
    try {
      copy.evalSync(call);
      copiedReplay = "accepted";
    } catch (e) {
      if (e._tag !== "LogicError" || e.message !== "Stale basis") {
        throw e;
      }
      copiedReplay = e.message;
    }
  }
  invariant.deepEqual(read(s), before);
  invariant.deepEqual(read(copy), before);
  // A real edit to the original session also invalidates the original plan.
  s.evalSync(actions[0].edit);
  const stale = verify(s);
  const valid =
    verified === true &&
    [copied, priceChanged, altered, stale].every((v) => v === false) &&
    (bill === null
      ? p.status === "impossible" && p.witness === null && p.cost === null
      : p.status === "optimal" &&
        copiedReplay === "Stale basis" &&
        new Set(path).size === path.length &&
        path.every((i) => ids.includes(i) && costs[i] !== null) &&
        p.cost === bill &&
        path.reduce((sum, i) => sum + costs[i], 0) === bill &&
        ends.includes(replay.mask) &&
        same(replay, previews.at(-1) ?? before) &&
        same(replay.answer, target));
  return {
    start,
    costs,
    target,
    before: before.answer,
    status: p.status,
    visits: p.visits.length,
    price: p.cost,
    optimum: bill,
    ends,
    path,
    previews,
    final: replay?.mask ?? null,
    answer: replay?.answer ?? null,
    verified,
    copied,
    copiedReplay,
    priceChanged,
    altered,
    stale,
    valid,
  };
}

export function native(createSession) {
  invariant.equal(n, 9);
  const examples = [
    [7, [9, 1, 8, 7, 2, 9, 9, 9, 8], [7, 1]],
    [7, [9, 2, 8, 7, 1, 9, 9, 9, 8], [7, 1]],
    [390, [5, 1, 2, 4, 7, 8, 9, 8, 8], [5, 9]],
    [0, [1, 3, 5, 4, 6, 9, 9, 9, 9], [3, 3]],
    [7, [9, null, null, null, 2, null, null, null, null], [7, 1]],
  ];
  const cases = examples.map(([start, costs, target]) =>
    submit(createSession, start, costs, target)
  );
  const mixed = cases.some(
    ({ start, final }) => final !== null && start & ~final && final & ~start
  );
  return { native: mixed && cases.every((c) => c.valid), cases };
}
if (import.meta.main) {
  const { createSession } = await import("@lionlang/core");
  console.log(JSON.stringify(native(createSession)));
}
