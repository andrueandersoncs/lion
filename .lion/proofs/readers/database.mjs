import { deepStrictEqual as equal } from "node:assert/strict";

const quote = (x) => ["quote", x];
const thunk = (body) => ["lambda", [], body];
const live = (x) => ["array/at", ["find", quote(x), ["pin", "x"]], 0];
const item = quote("item");
const set = (n) => ["fact", ["item", "x", n]];
const values = ["find", "?v", ["item", "?id", "?v"]];
const history = ["db/history", item];
const count = ["array/length", ["db/tx-log"]];

function seed(core) {
  const db = core.createSession();
  db.evalSync([
    "begin",
    ["relation", "item", ["id", "v"], { key: ["id"] }],
    ["relation", "pin", ["id"]],
  ]);
  // One bounded transaction. Later keyed replacements have unbounded validity.
  db.database.pendingTxMeta = { validFrom: 10, validTo: 20 };
  db.evalSync(["fact", ["pin", "x"], ["item", "x", 10], ["item", "t", 99]]);
  db.database.pendingTxMeta = undefined;
  return db;
}

function observe(db, expr, project) {
  try {
    return project(db.evalSync(expr));
  } catch (error) {
    return { error: error._tag ?? error.name };
  }
}

export function databaseCases(core) {
  const cases = [];
  const source = seed(core),
    edited = seed(core),
    twice = seed(core);
  edited.evalSync(set(20));
  twice.evalSync(set(20));
  twice.evalSync(set(30));
  const assume = (x) => ["assuming", set(20), x];
  const nested = (x) => assume(["assuming", set(30), x]);
  const baseline = () => [
    source.database.revision,
    source.database.nextTxId,
    source.evalSync(values),
    source.evalSync(history),
  ];
  const before = baseline();
  equal(source.evalSync(live("x")), "x");
  equal(edited.evalSync(live("x")), "x");
  equal(edited.evalSync(values).sort(), [20, 99]);
  equal(
    edited.evalSync(["db/tx-data", 2]).map((d) => [d.added, d.tuple[1]]),
    [
      [false, 10],
      [true, 20],
    ]
  );

  // The independently edited session supplies the answer. Failure in the
  // hypothetical path is an observation, never evidence of an empty view.
  const add = (test, expr, project = (x) => x, depth = 1) => {
    const expected = project((depth === 1 ? edited : twice).evalSync(expr));
    const actual = observe(
      source,
      (depth === 1 ? assume : nested)(expr),
      project
    );
    cases.push({ name: expr[0], test, expected, actual });
  };
  const pattern = quote(["v"]);
  add("ground pull", ["db/pull", item, "x", pattern]);
  add("relation handle pull", ["db/pull", "item", "x", pattern]);
  add("same key from pin", ["db/pull", item, live("x"), pattern]);
  add("nested replacement", ["db/pull", item, "x", pattern], undefined, 2);
  add("missing key", ["db/pull", item, "missing", pattern]);
  add("batch with missing key", [
    "db/pull-many",
    item,
    quote(["x", "missing"]),
    pattern,
  ]);
  add("batch keys from pin", [
    "db/pull-many",
    item,
    live(["x", "missing"]),
    pattern,
  ]);
  add(
    "keyed sample",
    ["db/describe", item, { includeSamples: true }],
    (x) => x.samples
  );
  add("unchanged excisions", ["db/excisions"]);
  add("changed history", history);
  add("same relation from pin", ["db/history", live("item")]);
  add("sibling history", ["db/history", quote("pin")]);
  add("nested history", history, undefined, 2);
  const transactions = (log) => log.map(({ tx, txData }) => [tx, txData]);
  add("transaction log", ["db/tx-log"], transactions);
  add("inclusive transaction range", ["db/tx-range", 2, 2], transactions);
  add("transaction at literal cutoff", ["db/tx-data", 2]);
  add("same cutoff from pin", ["db/tx-data", live(2)]);
  add("future transaction", ["db/tx-data", 3]);

  const at = (tx, body) => ["db/as-of", tx, thunk(body)];
  add("earlier rows", at(1, values));
  add("current rows", at(2, values));
  add("middle transaction after two edits", at(2, history), undefined, 2);
  add("latest assertions", ["db/since", 1, thunk(values)]);
  add("after last transaction", ["db/since", 2, thunk(values)]);
  add("filter on transaction", [
    "db/filter",
    ["lambda", ["d"], ["=", ["object/get", "d", "tx"], 2]],
    thunk(values),
  ]);
  add("history joined to metadata", [
    "db/history-view",
    [
      "lambda",
      ["tx_history", "tx_meta"],
      [
        "find",
        "?tx",
        [
          "and",
          ["tx_history", item, "?tuple", "?tx", true, "?vf", "?vt"],
          ["tx_meta", "?tx", "?ts", "?vf", "?vt"],
        ],
      ],
    ],
  ]);
  add("inside validity window", ["db/valid-at", 19, thunk(values)]);
  add("excluded right endpoint", ["db/valid-at", 20, thunk(values)]);
  add("overlaps interval", ["db/valid-between", 15, 21, thunk(values)]);
  add("covers interval", ["db/valid-during", 15, 21, thunk(values)]);
  add(
    "valid time at middle transaction",
    at(2, ["db/valid-at", 20, thunk(values)]),
    undefined,
    2
  );
  cases.push({
    name: "db/history",
    test: "leak after assumptions",
    expected: before,
    actual: baseline(),
  });

  // Same pin throughout. The second write restores the initial live rows,
  // while the number of committed transactions must still increase.
  const warm = seed(core);
  warm.evalSync([
    "begin",
    ["relation", "total", ["id", "n"]],
    ["rule", ["total", "?id", count], ["pin", "?id"]],
  ]);
  const read = ["find", "?n", ["total", "x", "?n"]];
  for (const [i, value] of [null, 20, 10].entries()) {
    if (value !== null) {
      warm.evalSync(set(value));
    }
    const expected = [warm.evalSync(count)];
    equal(expected, [i + 1]);
    cases.push({
      name: "db/tx-log",
      test: `warm rule after ${i} writes`,
      expected,
      actual: observe(warm, read, (x) => x),
    });
  }
  return cases;
}
