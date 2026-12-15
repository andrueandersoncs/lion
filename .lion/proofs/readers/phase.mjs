// The history and the rows in an answer must belong to the same state.
// Force an invariant to read a maintained answer before a commit succeeds.
import { deepStrictEqual, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";

const update = (x) => ["fact", ["amount", "k", x]];
const noise = ["fact", ["unrelated", 1]];
const count = ["array/length", ["db/tx-log"]];
const setup = [
  ["relation", "amount", ["id", "v"], { key: ["id"] }],
  ["relation", "unrelated", ["n"]],
  ["relation", "picture", ["v", "version"]],
  ["relation", "relay", ["v", "version"]],
  update(10),
];
const rules = [
  ["rule", ["picture", "?v", count], ["amount", "k", "?v"]],
  ["rule", ["relay", "?v", "?n"], ["picture", "?v", "?n"]],
];
const invariant = [
  "invariant",
  [
    "and",
    ["picture", "?v", "?n"],
    ["number/greaterThan", "?n", 0],
    ["number/lessThan", "?v", 0],
  ],
  { assert: "none" },
];
const read = (s, name) => s.evalSync(["query", [name, "?v", "?n"]]);
function inspect(core, forced, consumer) {
  const db = core.createSession();
  const committed = [];
  db.evalSync([
    "begin",
    ...setup,
    ...(consumer ? rules : rules.slice(0, 1)),
    ...(forced ? [invariant] : []),
  ]);
  const readBoth = (s) =>
    consumer ? [read(s, "picture"), read(s, "relay")] : [read(s, "picture")];
  const states = [];
  const observe = () => {
    const ref = core.createSession();
    ref.evalSync([
      "begin",
      ...setup,
      ...committed,
      ...(consumer ? rules : rules.slice(0, 1)),
    ]);
    const [v] = db.evalSync(["find", "?v", ["amount", "k", "?v"]]);
    const n = db.evalSync(count);
    const cold = readBoth(ref),
      warm = readBoth(db);
    deepStrictEqual(cold, consumer ? [[{ v, n }], [{ v, n }]] : [[{ v, n }]]);
    states.push({ v, n, cold, warm, correct: same(warm, cold) });
  };
  observe();
  const listeners = [];
  db.database.txListeners.add(() => {
    listeners.push(readBoth(db));
  });
  const phases = [];
  let failure = null;
  for (const [index, change] of [update(20), noise, update(10)].entries()) {
    const timing = [];
    globalThis.observeHistory = (d) => {
      if (d === db.database) {
        timing.push([
          [...d.facts.get("amount").values()][0][1],
          d.txLog.length,
        ]);
      }
    };
    db.evalSync(change);
    globalThis.observeHistory = undefined;
    committed.push(change);
    phases.push(timing);
    observe();
    if (forced && !index) {
      const previous = states.at(-1);
      const before = [
        db.database.revision,
        db.database.nextTxId,
        listeners.length,
      ];
      try {
        db.evalSync(update(-1));
      } catch (e) {
        failure = e._tag;
      }
      ok(failure === "LogicError");
      deepStrictEqual(before, [
        db.database.revision,
        db.database.nextTxId,
        listeners.length,
      ]);
      observe();
      failure = {
        tag: failure,
        sameBase:
          previous.v === states.at(-1).v && previous.n === states.at(-1).n,
        unchanged: same(previous.warm, states.at(-1).warm),
      };
    }
  }
  return { forced, consumer, states, phases, listeners, failure };
}
export const phaseCases = (core) =>
  [false, true].flatMap((consumer) =>
    [false, true].map((forced) => inspect(core, forced, consumer))
  );

export function unrelated(core, size = 1) {
  const db = core.createSession();
  db.evalSync([
    "begin",
    ...setup,
    ["relation", "other", ["i"]],
    ["relation", "independent", ["i"]],
    ["fact", ...Array.from({ length: size }, (_, i) => ["other", i])],
    ...rules,
    ["rule", ["independent", "?i"], ["other", "?i"]],
  ]);
  const query = ["find", "?i", ["independent", "?i"]];
  const rows = () => db.database.model?.relations.get("independent");
  const scan = () => db.evalSync(query);
  deepStrictEqual(
    scan(),
    Array.from({ length: size }, (_, i) => i)
  );
  ok(rows());
  deepStrictEqual(read(db, "picture"), [{ v: 10, n: 2 }]);
  let previous = rows();
  const write = (i) => {
    db.evalSync(update(i));
    const values = scan();
    const next = rows();
    ok(next && values.length === size);
    const retained = previous === next;
    previous = next;
    return retained;
  };
  return { read: scan, write };
}

export function controls(core) {
  const db = core.createSession();
  db.evalSync(["begin", ...setup]);
  const goal = [
    "proof/prove",
    ["=", ["array/length", ["find", "?i", ["unrelated", "?i"]]], 1],
  ];
  const initial = db.evalSync(goal).proved;
  const hypothetical = db.evalSync(["assuming", noise, goal]).proved;
  db.evalSync(noise);
  const actual = db.evalSync(goal).proved;
  deepStrictEqual([initial, hypothetical, actual], [false, true, true]);
  return {
    boolean: [initial, hypothetical, actual],
    retained: unrelated(core).write(20),
  };
}
