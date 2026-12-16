// A proof is produced by the public evaluator, then carried as unchanged data.
// Every trial uses a fresh in-memory session. No persisted project is touched.
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const quote = (p) => ["quote", p];
const query = (p) => ["query", p];
const issued = ["issued", "?p"],
  ok = ["ok", 1];
const ground = query(ok),
  all = query(["ok", "?x"]);
const withdraw = (fact) => ["retract", fact];
const assertSome = (body) => ["invariant", body, { assert: "some" }];
function setup(id, bound, guarded, explicit) {
  const grant = ["grant", id],
    other = ["other", id];
  const check = (p) => ["proof/valid?", p, ...(bound ? [quote(grant)] : [])];
  const test = guarded
    ? [
        [
          "lambda",
          ["w"],
          ["cond", [["value/object?", "w"], check("w")], ["else", false]],
        ],
        "?p",
      ]
    : check("?p");
  const parts = [issued, ...(explicit ? [grant] : []), test];
  const body = ["and", ...parts];
  const schema = [
    ["relation", "grant", ["id"]],
    ["relation", "issued", ["cert"]],
  ];
  const head = ["relation", "ok", ["id"]];
  return {
    schema,
    head,
    grant,
    other,
    check,
    rule: ["rule", ok, ...parts],
    body,
    ask: query(["exists", ["?p"], body]),
  };
}

// One call to evalLionSync(example()). No rule or cache is needed for
// example("invariant"). The explicit variant is the positive rejection control.
export function example(mode = "ground", explicit = false) {
  const { schema, head, grant, rule, body, check, ask } = setup(
    1,
    true,
    false,
    explicit
  );
  const start = [
    "begin",
    ...schema,
    ["fact", grant],
    ["define", "old", ["proof/prove", grant]],
    ["fact", ["issued", "old"]],
  ];
  if (mode === "invariant") {
    return [
      ...start,
      assertSome(body),
      withdraw(grant),
      { present: query(grant), live: check("old"), bound: ask },
    ];
  }
  if (!(mode === "ground" || mode === "all")) {
    throw new TypeError("unknown warm-up");
  }
  const target = mode === "ground" ? ground : all;
  return [
    ...start,
    head,
    rule,
    ["define", "before", target],
    withdraw(grant),
    {
      before: "before",
      live: check("old"),
      bound: ask,
      after: target,
      why: ["why", ok],
      rows: all,
      ground,
    },
  ];
}

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}
function start(create, program) {
  const s = create();
  s.evalSync(program);
  return s;
}

// Narrow reconstruction of strata.reads on this grammar of plain atoms,
// closed scalar terms and held calls. Count captured relation *values* by
// identity, not occurrences of their names in quoted proof or claim data.
// Tests check real source edges too.
export function visibleReads(rules, bindings) {
  const found = new Set();
  function visit(x) {
    if (typeof x === "function") {
      for (const [k, v] of Object.entries(bindings)) {
        if (x === v) {
          found.add(k);
        }
      }
    }
    if (!x || typeof x !== "object") {
      return;
    }
    if (x.relation?.name) {
      found.add(x.relation.name);
    }
    if (Array.isArray(x.read)) {
      for (const item of x.read) {
        visit(item);
      }
    }
  }
  for (const rule of rules) {
    for (const x of [...rule.body, ...rule.head.args]) {
      visit(x);
    }
  }
  return [...found].sort();
}

// A read matters exactly if a single change of that input changes an observed
// answer. Conversely, a sufficient set fixes the answer on each projection.
const inputs = ["grant", "issued", "other"];
export function influence(rows, visible) {
  if (
    !Array.isArray(rows) ||
    rows.length !== 8 ||
    [...rows].some((x) => typeof x !== "boolean")
  ) {
    throw new TypeError("expected eight Boolean results");
  }
  const required = inputs.filter((_, i) =>
    rows.some((x, j) => x !== rows[j ^ (1 << i)])
  );
  const mask = inputs.reduce(
    (m, k, i) => (visible.includes(k) ? m | (1 << i) : m),
    0
  );
  const skipped = required.filter((k) => !visible.includes(k));
  const collision = [];
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < i; j++) {
      if ((i & mask) === (j & mask) && rows[i] !== rows[j]) {
        collision.push([j, i]);
      }
    }
  }
  return { required, skipped, collision };
}

export function experiment(
  { id = 1, bound = true, guarded = false, explicit = false } = {},
  create = createSession,
  discover = visibleReads
) {
  const { schema, head, grant, other, check, rule, body, ask } = setup(
    id,
    bound,
    guarded,
    explicit
  );
  const proof = start(create, ["begin", ...schema, ["fact", grant]]).evalSync([
    "proof/prove",
    grant,
  ]);
  const argument = quote(proof);
  const certificate = ["issued", argument];
  const plain = ["begin", ...schema, ["relation", "other", ["id"]]];
  const initial = [...plain, ["fact", grant, certificate, other]];
  const direct = check(argument);
  const state = {
    present: query(grant),
    issued: query(certificate),
    other: query(other),
    direct,
    bound: ask,
  };
  const warm = (target) => {
    const s = start(create, [...initial, head, rule]);
    const view = () => s.evalSync({ ...state, row: target });
    const before = view();
    const irrelevant = s.evalSync(withdraw(other)),
      unrelated = view();
    const edit = s.evalSync(withdraw(grant));
    const changed = view();
    const why = s.evalSync(["why", ok]);
    const rows = s.evalSync(all),
      point = s.evalSync(ground);
    const replay = start(create, s.snapshot());
    const fresh = replay.evalSync({ ...state, row: target });
    const freshRows = replay.evalSync(all),
      freshPoint = replay.evalSync(ground);
    s.evalSync(["fact", grant]);
    const restored = view();
    return {
      before,
      irrelevant,
      unrelated,
      edit,
      changed,
      why,
      rows,
      point,
      fresh,
      freshRows,
      freshPoint,
      restored,
    };
  };
  // The invariant tests the body itself in a database with no derived relation.
  const constrained = start(create, initial);
  const installed = constrained.evalSync(assertSome(body));
  const irrelevant = constrained.evalSync(withdraw(other));
  const prior = constrained.evalSync(state);
  const edit = attempt(() => constrained.evalSync(withdraw(grant)));
  const after = constrained.evalSync(state);
  const invariant = { installed, irrelevant, prior, edit, after };
  const analysis = create();
  const bindings = analysis.evalSync([
    ...initial,
    head,
    rule,
    { grant: "grant", issued: "issued", other: "other" },
  ]);
  const visible = discover(analysis.database.rules, bindings);
  const table = Array.from({ length: 8 }, (_, mask) => {
    const data = [grant, certificate, other].filter((_, i) => mask & (1 << i));
    const db = start(create, [
      ...plain,
      head,
      rule,
      ...(mask ? [["fact", ...data]] : []),
    ]);
    return db.evalSync({ direct, bound: ask, answer: ground });
  });
  const reads = influence(
    table.map((r) => r.answer.length > 0),
    visible
  );
  const observations = { ground: warm(ground), all: warm(all) };
  return {
    id,
    bound,
    guarded,
    explicit,
    proof,
    visible,
    reads,
    table,
    invariant,
    ...observations,
  };
}

const yes = [{}];
const truth = (holds) => (holds ? yes : []);
export function inspect(r) {
  const { ground, all, invariant: v } = r;
  const both = [ground, all];
  const complete =
    r.proof.proved === true &&
    r.table.length === 8 &&
    r.table.every(
      ({ direct, bound, answer }, mask) =>
        direct === Boolean(mask & 1) &&
        same(bound, truth((mask & 3) === 3)) &&
        same(answer, bound)
    );
  const unchanged = both.every((x) =>
    [x.before, x.unrelated, x.changed, x.restored, x.fresh].every((o) =>
      same(o.issued, yes)
    )
  );
  const basis =
    complete &&
    unchanged &&
    both.every(
      (x) =>
        x.before.direct === true &&
        same(x.before.bound, yes) &&
        same(x.before.other, yes) &&
        same(x.unrelated, { ...x.before, other: [] }) &&
        same(x.changed.present, []) &&
        same(x.changed.bound, []) &&
        x.changed.direct === false &&
        same(x.restored, x.unrelated) &&
        same(x.fresh, { ...x.changed, row: [] }) &&
        same(x.freshPoint, []) &&
        same(x.freshRows, [])
    );
  const visible =
    complete && !r.reads.collision.length && !r.reads.skipped.length;
  const argument =
    unchanged && both.every((x) => x.unrelated.direct === x.changed.direct);
  const agrees = (x) =>
    same(x.changed, x.fresh) &&
    same(x.rows, x.freshRows) &&
    same(x.point, x.freshPoint);
  const fresh = basis && both.every(agrees);
  const invariant =
    same(v.prior.bound, yes) &&
    v.edit?.error === "LogicError" &&
    v.edit.message.includes("breaks an invariant") &&
    same(v.prior, v.after);
  const committed =
    same(v.edit, [["grant", r.id]]) &&
    same(v.prior, {
      present: yes,
      issued: yes,
      other: [],
      direct: true,
      bound: yes,
    }) &&
    same(v.after, {
      present: [],
      issued: yes,
      other: [],
      direct: false,
      bound: [],
    });
  return {
    argument,
    visible,
    fresh,
    invariant,
    basis: basis && (invariant || committed),
    ground: agrees(ground),
    scan: agrees(all),
  };
}

export function dependencies(create = createSession, discover = visibleReads) {
  const cases = [];
  const unknown = [];
  for (const explicit of [false, true]) {
    for (const bound of [false, true]) {
      for (const guarded of [false, true]) {
        const flags = { explicit, bound, guarded };
        const r = attempt(() => experiment(flags, create, discover));
        if (r.error) {
          unknown.push({ ...flags, ...r });
          continue;
        }
        const checks = inspect(r);
        cases.push({
          ...flags,
          checks,
          visible: r.visible,
          reads: r.reads,
          ground: r.ground,
          all: r.all,
          invariant: r.invariant,
          ...(cases.length === 0 || !checks.basis
            ? { proof: r.proof, table: r.table }
            : {}),
        });
      }
    }
  }
  const metrics = {};
  for (const name of ["argument", "visible", "fresh", "invariant"]) {
    metrics[name] = cases.some((r) => r.checks.basis && !r.checks[name])
      ? false
      : cases.length === 8 &&
          cases.every((r) => r.checks.basis && r.checks[name])
        ? true
        : null;
  }
  const counts = (explicit) => {
    const rows = cases.filter((x) => x.explicit === explicit && x.checks.basis);
    return Object.fromEntries([
      ["tested", rows.length],
      ...["argument", "visible", "ground", "scan", "fresh", "invariant"].map(
        (k) => [k, rows.filter((x) => x.checks[k]).length]
      ),
    ]);
  };
  const witnesses = Object.fromEntries(
    ["ground", "all", "invariant"].map((mode) => [
      mode,
      attempt(() => create().evalSync(example(mode))),
    ])
  );
  // Positive control for the surprising ground case with grant visible:
  // remove only proof/valid? from the rule. Its direct checks still run.
  const simple = example("ground", true);
  simple.find((x) => x[0] === "rule").pop();
  witnesses.simple = attempt(() => create().evalSync(simple));
  return {
    metrics,
    known: cases.filter((x) => x.checks.basis).length,
    unknown,
    counts: { implicit: counts(false), explicit: counts(true) },
    witnesses,
    cases,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(dependencies()));
}
