import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";

const setup = [
  ["relation", "seed", ["n"]],
  ["relation", "noise", ["n"]],
  ["relation", "edge", ["src", "dst"]],
  ["fact", ["seed", 0]],
];
const rule = [
  "rule",
  ["edge", "?x", ["array/length", ["db/tx-log"]]],
  ["seed", "?x"],
];
const relay = [
  ["relation", "relay", ["x", "y"]],
  ["rule", ["relay", "?x", "?y"], ["edge", "?x", "?y"]],
];
const edits = [
  ["fact", ["noise", 3]],
  ["fact", ["noise", 4]],
  ["retract", ["noise", 3]],
];
function fresh(core, changes, extra = []) {
  const s = core.createSession();
  s.evalSync(["begin", ...setup, ...changes, rule, ...extra]);
  return s;
}
const rows = (s, name) =>
  s.evalSync(["query", [name, "?x", "?y"]]).map(({ x, y }) => [x, y]);
const graph = (s) =>
  s
    .evalSync(["find", "?n", ["graph/components", "edge", "?n", "?g"]])
    .sort((a, b) => a - b);
function capture(s, consumer) {
  const edge = rows(s, "edge");
  const nodes = graph(s);
  return { edge, nodes, ...(consumer ? { relay: rows(s, "relay") } : {}) };
}
function reference(s, consumer, n) {
  const v = capture(s, consumer);
  equal(v, {
    edge: [[0, n]],
    nodes: [0, n],
    ...(consumer ? { relay: [[0, n]] } : {}),
  });
  return v;
}
const signed = (a, b) => a.filter((row) => !b.some((t) => same(t, row)));
const diff = (before, after) => [
  ...signed(before, after).map((t) => [-1, ...t]),
  ...signed(after, before).map((t) => [1, ...t]),
];
async function compare(core, consumer) {
  const extra = consumer ? relay : [];
  const subject = fresh(core, [], extra);
  const history = [];
  let before = reference(subject, consumer, 1);
  const results = [];
  for (const edit of edits) {
    const prior = capture(subject, consumer);
    const probe = await subject.zsetDelta(edit, { relations: ["edge"] });
    equal(capture(subject, consumer), prior);
    const delta = probe.entries
      .map((e) => [e.weight, ...e.tuple])
      .sort((a, b) => a[0] - b[0]);
    history.push(edit);
    const expected = reference(
      fresh(core, history, extra),
      consumer,
      1 + history.length
    );
    const expectedDelta = diff(before.edge, expected.edge);
    subject.evalSync(edit);
    const actual = capture(subject, consumer);
    const errors = [];
    if (
      !same(delta, expectedDelta) ||
      probe.retractionFree ||
      probe.lostCount !== 1 ||
      probe.gainedCount !== 1
    ) {
      errors.push("delta");
    }
    for (const key of Object.keys(expected)) {
      if (!same(expected[key], actual[key])) {
        errors.push(key);
      }
    }
    results.push({
      consumer,
      edit,
      expected,
      actual,
      expectedDelta,
      delta,
      errors,
      incremental: probe.incrementalUsed,
      mode: probe.maintenanceModes.edge,
      retractionFree: probe.retractionFree,
    });
    before = expected;
  }
  return results;
}
function tryChange(s, expr) {
  try {
    s.evalSync(expr);
    return true;
  } catch (e) {
    ok(e._tag === "LogicError");
    return false;
  }
}
function decisions(core, forbidden) {
  const invariant = ["invariant", ["edge", 0, forbidden], { assert: "none" }];
  const s = fresh(core, [], [invariant]);
  const listeners = [];
  s.database.txListeners.add(() => {
    listeners.push(rows(s, "edge"));
  });
  const history = [];
  const state = () => ({
    rows: rows(s, "edge"),
    noise: s.evalSync(["find", "?n", ["noise", "?n"]]),
    log: s.database.txLog.length,
    next: s.database.nextTxId,
    revision: s.database.revision,
    listeners: listeners.length,
  });
  const results = [];
  for (const edit of edits.slice(0, 2)) {
    const before = state();
    const cold = fresh(core, [...history, edit]);
    const expected = before.log + 1 !== forbidden;
    equal(rows(cold, "edge"), [[0, before.log + 1]]);
    equal(tryChange(cold, invariant), expected);
    const accepted = tryChange(s, edit);
    if (accepted) {
      history.push(edit);
    }
    const after = state();
    const leaked = !(accepted || same(before, after));
    const correct =
      accepted === expected &&
      !leaked &&
      same(after.rows, [[0, after.log]]) &&
      after.log !== forbidden &&
      after.listeners === history.length &&
      (!accepted || same(listeners.at(-1), after.rows));
    results.push({
      forbidden,
      edit,
      before,
      expected,
      accepted,
      after,
      leaked,
      correct,
    });
  }
  return results;
}
export async function dependents(core) {
  return {
    graph: [...(await compare(core, false)), ...(await compare(core, true))],
    decisions: [...decisions(core, 2), ...decisions(core, 3)],
  };
}
