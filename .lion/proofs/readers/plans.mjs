// The consumer rule stays outside the planner's input. A replay returns an
// isolated program. Only its item rows are inspected, in a disposable session.
const goal = ["item", 7];
const add = ["fact", goal, ["item", 9]];
const undo = ["retract", ...add.slice(1)];
const seed = ["seed", 1];
const quote = (x) => ["quote", x];
const request = quote({
  actions: [{ id: "choose", edit: ["fact", goal], cost: 1 }],
  goal,
  budget: 3,
  preserve: [],
  relations: ["item"],
});
const plan = ["plan/make-true", request];
const cost = ["object/get", plan, "cost"];
const verify = (p) => ["plan/verify?", request, p];
const replay = (p) => ["plan/replay", request, p, ["object/get", p, "digest"]];
const items = ["find", "?id", ["item", "?id"]];
const unchanged = (expr) => expr;
const assumed = (expr) => ["assuming", add, expr];
const nested = (expr) => assumed(["assuming", undo, expr]);
const earlier = (expr) => ["db/as-of", 1, ["lambda", [], expr]];
const stamp = (db) =>
  JSON.stringify([
    db.database.revision,
    db.database.nextTxId,
    db.evalSync(["snapshot"]),
    db.database.txLog,
  ]);

function failure(e) {
  if (e._tag === "LogicError" && e.message === "Stale basis") {
    return "stale basis";
  }
  if (
    e._tag === "LogicError" &&
    e.message ===
      "Only a current, verified optimum with matching approval can be replayed"
  ) {
    return "wrong approval";
  }
  return { error: e._tag ?? e.name ?? "error" };
}

export function planCases(core) {
  const cases = [];
  const check = (name, test, expected, read) => {
    let actual;
    try {
      actual = read() ?? { unexpected: "missing value" };
    } catch (e) {
      actual = failure(e);
    }
    cases.push({ name, test, expected, actual });
  };
  const fresh = (...edits) => {
    const db = core.createSession();
    db.evalSync([
      "begin",
      ["relation", "item", ["id"]],
      ["relation", "seed", ["n"]],
      ["fact", seed],
      ...edits,
    ]);
    return db;
  };
  const inspect = (snapshot) =>
    core.createSession().evalSync([...snapshot, items]);
  const owner = fresh(),
    clone = fresh(),
    live = fresh(add);
  const sources = [owner, clone, live];
  const before = sources.map(stamp);
  const original = quote(owner.evalSync(plan));
  const after = quote(live.evalSync(plan));
  function context(label, db, scope, p, hasItems, owns = false) {
    const read = (expr) => db.evalSync(scope(expr));
    const expected = hasItems ? [7, 9] : [7];
    check(plan[0], `${label} cost`, hasItems ? 0 : 1, () => read(cost));
    check("plan/verify?", `${label} supplied proof`, owns, () =>
      read(verify(p))
    );
    check(
      "plan/replay",
      `${label} supplied digest`,
      owns ? expected : "stale basis",
      () => inspect(read(replay(p)))
    );
    if (!owns) {
      check("plan/verify?", `${label} fresh proof`, true, () =>
        read(verify(plan))
      );
      check("plan/replay", `${label} fresh digest`, expected, () =>
        inspect(read(replay(plan)))
      );
    }
  }
  context("owning session", owner, unchanged, original, false, true);
  context("matched live edit", live, unchanged, after, true, true);
  context("identical new session", clone, unchanged, original, false);
  context("hypothetical edit", owner, assumed, original, true);
  context("nested restoration", owner, nested, original, false);
  context(
    "unchanged copy",
    owner,
    (x) => ["assuming", ["fact", seed], x],
    original,
    false
  );
  context("earlier transaction", live, earlier, after, false);
  context("same rows at transaction 1", owner, earlier, original, false);
  check("plan/replay", "wrong digest", "wrong approval", () =>
    inspect(owner.evalSync(["plan/replay", request, original, "tampered"]))
  );
  const found = (expr) => owner.evalSync(assumed(["find", expr, seed]));
  check(plan[0], "find in hypothetical edit", [0], () => found(cost));
  check("plan/verify?", "find rejects outer proposal", [false], () =>
    found(verify(original))
  );
  check("plan/replay", "find projects scoped replay", [[7, 9]], () =>
    found(replay(plan)).map(inspect)
  );
  check(plan[0], "query in hypothetical edit", [{ price: 0 }], () =>
    owner.evalSync(assumed(["query", ["=", "?price", cost]]))
  );
  const fromSeed = ["array/at", ["find", request, seed], 0];
  const dynamic = [plan[0], fromSeed];
  check(plan[0], "request from seed", 0, () =>
    owner.evalSync(assumed(["object/get", dynamic, "cost"]))
  );
  check("plan/verify?", "request from seed rejects outer proposal", false, () =>
    owner.evalSync(assumed(["plan/verify?", fromSeed, original]))
  );
  check("plan/replay", "request from seed returns changed rows", [7, 9], () =>
    inspect(
      owner.evalSync(
        assumed([
          "plan/replay",
          fromSeed,
          dynamic,
          ["object/get", dynamic, "digest"],
        ])
      )
    )
  );
  check(
    "plan/replay",
    "source snapshots and transaction histories unchanged",
    true,
    () => sources.every((db, i) => stamp(db) === before[i])
  );

  // Evaluate all three reads inside a scoped rule and observe each result
  // before, during and after a real in-memory edit, with a warm derived row.
  const initial = owner.evalSync(replay(original));
  const warm = fresh(
    ["relation", "summary", ["price", "valid", "same"]],
    [
      "rule",
      [
        "summary",
        cost,
        verify(plan),
        ["value/equals?", replay(plan), quote(initial)],
      ],
      seed,
    ]
  );
  const query = ["query", ["summary", "?price", "?valid", "?same"]];
  for (const [label, edit, present] of [
    ["cold", null, false],
    ["added", add, true],
    ["restored", undo, false],
  ]) {
    if (edit) {
      warm.evalSync(edit);
    }
    for (const [name, field, expected] of [
      [plan[0], "price", present ? 0 : 1],
      ["plan/verify?", "valid", true],
      ["plan/replay", "same", !present],
    ]) {
      check(name, `rule ${label} ${field}`, [expected], () =>
        warm.evalSync(query).map((row) => row[field])
      );
    }
  }
  return cases;
}
