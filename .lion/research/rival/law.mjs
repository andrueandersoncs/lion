import invariant from "node:assert/strict";

// Bits name sites. Rows are admitted assignments, including the original.
// A held mask hits all rivals iff disclosing those bits recovers the original.
const masks = Array.from({ length: 8 }, (_, i) => i);
const sites = [1, 2, 4];
const size = (mask) => sites.filter((b) => b & mask).length;

function disclosure(rows, original) {
  invariant.ok(Array.isArray(rows) && rows.includes(original));
  invariant.equal(new Set(rows).size, rows.length);
  invariant.ok(Array.from(rows).every((r) => masks.includes(r)));
  const changes = rows.filter((x) => x !== original).map((x) => x ^ original);
  const works = masks.filter((m) => changes.every((x) => x & m));
  const minimum = Math.min(...works.map(size));
  const best = works.filter((m) => size(m) === minimum);
  const mandatory = sites.filter((s) => changes.includes(s));
  return { works, best, minimum, mandatory };
}

export function compare(old, more, original = 0) {
  const before = disclosure(old, original);
  const after = disclosure(more, original);
  invariant.ok(old.every((x) => more.includes(x)));
  const added = more.filter((x) => !old.includes(x));
  const lost = before.works.filter((h) => !after.works.includes(h));
  const raised = before.minimum < after.minimum;
  const extra = after.mandatory.filter((s) => !before.mandatory.includes(s));
  invariant.ok(after.works.every((h) => before.works.includes(h)));
  invariant.ok(before.mandatory.every((s) => after.mandatory.includes(s)));
  invariant.ok(before.minimum <= after.minimum);
  invariant.equal(
    raised,
    before.best.every((h) => lost.includes(h))
  );
  invariant.deepEqual(
    extra,
    sites.filter((s) => added.includes(original ^ s))
  );
  if (added.length === 1) {
    const changed = original ^ added[0];
    invariant.deepEqual(
      lost,
      before.works.filter((h) => !(h & changed))
    );
    for (const s of sites.filter((bit) => bit & changed)) {
      invariant.ok(before.works.every((h) => after.works.includes(h | s)));
    }
    invariant.ok(after.minimum <= before.minimum + 1);
  }
  return { before, after, added, lost, raised, extra };
}

// An independent calculation projects literal strings onto the retained
// positions, then counts completions. No XOR or support computation.
const bits = (x) => Array.from(x.toString(2).padStart(3, "0"));
function projections(rows) {
  const words = rows.map(bits);
  const cost = (m) => bits(m).filter((x) => x === "1").length;
  const works = masks.filter((m) => {
    const indices = bits(m);
    const project = (xs) => xs.filter((_, i) => indices[i] === "1").join("");
    return words.filter((xs) => project(xs) === project(bits(0))).length === 1;
  });
  const minimum = Math.min(...works.map(cost));
  const best = works.filter((m) => cost(m) === minimum);
  const mandatory = sites.filter((s) =>
    works.every((m) => bits(m)[2 - Math.log2(s)] === "1")
  );
  return { works, best, minimum, mandatory };
}

// Exactly three statuses per nonzero row: neither, larger only or both.
// The pair is ordered and the original 000 always belongs to both sets.
function nested(code) {
  const digits = Array.from(code.toString(3).padStart(7, "0"));
  const rows = (threshold) =>
    masks.filter((x) => x === 0 || Number(digits[x - 1]) >= threshold);
  return [rows(2), rows(1)];
}

function controls() {
  const bad = [
    () => compare([], [0]),
    () => compare([0], [1]),
    () => compare([0, 1], [0, 2]),
    () => compare([0], [0, 8]),
    () => compare([0], [0, 0]),
    () => compare([0, 1], [0, 1], 2),
    () => invariant.deepEqual(disclosure([0, 3], 0), projections([0])),
    () => invariant.deepEqual(disclosure([0, 1], 0), projections([0, 2])),
  ];
  for (const check of bad) {
    invariant.throws(check, invariant.AssertionError);
  }
  return bad.length;
}

export function law() {
  const single = { tested: 0, raised: 0, isolated: 0, isolatedRaised: 0 };
  const result = {
    tested: 0,
    disclosures: 0,
    proper: 0,
    lost: 0,
    raised: 0,
    moreMandatory: 0,
    raisedWithoutNewSite: 0,
    newSiteWithoutRaise: 0,
    single,
  };
  const seen = new Set();
  for (let code = 0; code < 3 ** 7; code++) {
    const [old, more] = nested(code);
    const { before, after, added, lost, raised, extra } = compare(old, more);
    invariant.deepEqual(before, projections(old));
    invariant.deepEqual(after, projections(more));
    seen.add(JSON.stringify([old, more]));
    result.tested++;
    result.disclosures += masks.length;
    result.proper += Number(added.length > 0);
    result.lost += Number(lost.length > 0);
    result.raised += Number(raised);
    result.moreMandatory += Number(extra.length > 0);
    result.raisedWithoutNewSite += Number(raised && !extra.length);
    result.newSiteWithoutRaise += Number(!raised && extra.length > 0);
    if (added.length === 1) {
      single.tested++;
      single.raised += Number(raised);
      single.isolated += extra.length;
      single.isolatedRaised += Number(raised && extra.length > 0);
    }
  }
  invariant.equal(seen.size, 3 ** 7);
  invariant.equal(result.proper, seen.size - 2 ** 7);
  invariant.equal(result.moreMandatory, seen.size - 2 ** 3 * 3 ** 4);
  invariant.equal(single.tested, 7 * 2 ** 6);
  invariant.equal(single.isolated, 3 * 2 ** 6);
  invariant.ok(result.raisedWithoutNewSite && result.newSiteWithoutRaise);
  return { ...result, rejected: controls(), metrics: { law: true } };
}

if (import.meta.main) {
  console.log(JSON.stringify(law()));
}
