// One real domain edit per policy. The clear rule and every client of the
// conflict relation are invariant. Action order is fixed across fact orders.
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const policies = ["repeated", "free", "distinct"];
const item = ["item", 1],
  clear = ["clear", 1],
  conflict = ["conflict", 1];
const facts = [
  ["approval", 1, 2, 2, 10],
  ["approval", 1, 1, 1, 20],
  ["approval", 1, 0, 3, 30],
  ["approval", 2, 0, 0, 40],
];
const quote = (x) => ["quote", x];
const query = (x) => ["query", x];
const valid = (p) => ["proof/valid?", quote(p)];
const view = {
  answer: query(conflict),
  clear: query(clear),
  rows: query(["approval", 1, "?actor", "?approver", "?event"]),
  other: query(facts[3]),
};
const evidence = {
  ...view,
  why: ["why", conflict],
  proof: ["proof/prove", conflict],
};

export function rule(policy) {
  if (!policies.includes(policy)) {
    throw new TypeError("unknown policy");
  }
  return [
    "rule",
    ["conflict", "?case"],
    [
      "approval",
      "?case",
      "?actor",
      policy === "repeated" ? "?actor" : "?approver",
      "?event",
    ],
    ...(policy === "distinct" ? [["not", ["=", "?actor", "?approver"]]] : []),
  ];
}

function open(create, policy, order) {
  const s = create();
  s.evalSync([
    "begin",
    ["relation", "item", ["id"]],
    ["relation", "clear", ["id"]],
    ["relation", "conflict", ["id"]],
    ["relation", "approval", ["id", "submitted", "approved", "event"]],
    ["fact", item, ...order.map((i) => facts[i]), facts[3]],
    rule(policy),
    ["rule", clear, item, ["not", conflict]],
  ]);
  return s;
}

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}

function plan(create, s, actions) {
  const request = quote({
    actions,
    budget: 128,
    goal: clear,
    preserve: [{ atom: item, holds: true }],
  });
  const p = s.evalSync(["plan/make-true", request]);
  return {
    status: p.status,
    price: p.cost,
    family: !!p.coverage?.cuts,
    path: p.witness?.steps.map((x) => x.action.id) ?? null,
    verify: attempt(() => s.evalSync(["plan/verify?", request, quote(p)])),
    replay: attempt(() => {
      const source = s.evalSync([
        "plan/replay",
        request,
        quote(p),
        quote(p.digest),
      ]);
      const fresh = create();
      fresh.evalSync(source);
      return fresh.evalSync(view);
    }),
  };
}

// Independent oracle for this fixture. In particular an insertion-order answer
// need not lead an explanation. The first bound actor sorts before the event.
function expected(policy, order) {
  const active = order
    .filter((i) => {
      const [, , a, b] = facts[i];
      if (policy === "distinct") {
        return a !== b;
      }
      return policy === "free" || a === b;
    })
    .sort((a, b) => facts[a][2] - facts[b][2]);
  return {
    active,
    view: {
      answer: active.length ? [{}] : [],
      clear: active.length ? [] : [{}],
      rows: order.map((i) => {
        const [, , actor, approver, event] = facts[i];
        return { actor, approver, event };
      }),
      other: [{}],
    },
  };
}

export function probe(
  policy,
  order,
  prices = [1, 3, 5, 7],
  create = createSession
) {
  const s = open(create, policy, order);
  const actions = facts.map((fact, i) => ({
    id: String(fact[4]),
    cost: prices[i],
    edit: ["retract", fact],
  }));
  const before = s.evalSync(evidence);
  const prior = valid(before.proof);
  const { active } = expected(policy, order);
  const withdraw = actions[active[0]].edit;
  const preview = s.evalSync(["assuming", withdraw, { ...evidence, prior }]);
  const ordered = attempt(() => plan(create, s, actions.slice(0, 3)));
  const family = attempt(() => plan(create, s, actions));
  const restored = s.evalSync(evidence);
  const accepted = s.evalSync(prior);
  // Same edit applied to a fresh copy. Record what proof/valid? sees in both
  // contexts, separately from the new hypothetical answer and derivation.
  const other = open(create, policy, order);
  other.evalSync(withdraw);
  const changed = other.evalSync({ ...evidence, prior });
  return {
    policy,
    order,
    prices,
    before,
    accepted,
    preview,
    changed,
    restored,
    ordered,
    family,
  };
}

function observations(row, { active, view: goal }, policy) {
  const { proof, why, prior: _, ...answer } = row;
  const correct = same(goal, answer);
  const leaf = facts[active[0]];
  const derivation = leaf
    ? same(why.fact, conflict) &&
      same(why.rule, rule(policy)) &&
      same(why.because?.[0], { fact: leaf, given: true }) &&
      (policy === "distinct"
        ? same(why.because?.[1]?.absent, ["=", leaf[2], leaf[3]])
        : why.because.length === 1) &&
      proof.proved === true &&
      same(proof.facts, [leaf]) &&
      same(proof.proof, why)
    : same(why.absent, conflict) &&
      proof.proved === false &&
      same(proof.reason, why);
  return { correct, derivation };
}

export function inspect(row) {
  const { policy, order, prices, before, preview, changed } = row;
  const current = expected(policy, order);
  const { active } = current;
  const initial = observations(before, current, policy);
  const next = expected(
    policy,
    order.filter((i) => i !== active[0])
  );
  const assumed = observations(preview, next, policy);
  const { prior: old, ...test } = preview;
  const { prior: live, ...actual } = changed;
  // Positive prices and only withdrawals imply a unique minimum support.
  const cost = active.reduce((sum, i) => sum + prices[i], 0);
  const ids = active.map((i) => String(facts[i][4])).sort();
  const remaining = expected(
    policy,
    order.filter((i) => !active.includes(i))
  ).view;
  const plans = ["ordered", "family"].map((mode) => {
    const p = row[mode];
    return (
      p.status === "optimal" &&
      p.family === (mode === "family") &&
      p.price === cost &&
      same(p.path?.toSorted(), ids)
    );
  });
  const all = [row.ordered, row.family];
  const verified = plans.every(Boolean) && all.every((p) => p.verify === true);
  return {
    answers: initial.correct,
    evidence: initial.derivation && row.accepted === true,
    preview: assumed.correct && assumed.derivation && same(test, actual),
    restored: same(before, row.restored),
    ordered: plans[0],
    family: plans[1],
    verified,
    replayed: verified && all.every((p) => same(p.replay, remaining)),
    priorGap: old === true && live === false,
  };
}

export function clients(create = createSession) {
  const orders = [
    [0, 1, 2],
    [2, 1, 0],
  ];
  const rows = orders.flatMap((order) =>
    policies.map((p) => probe(p, order, undefined, create))
  );
  const checks = rows.map(inspect);
  const metrics = Object.fromEntries(
    Object.keys(checks[0]).map((k) => [k, checks.every((c) => c[k])])
  );
  const transfers = policies.map((policy) => {
    const s = open(create, policy, orders[1]);
    return rows.slice(0, 3).map((r) => s.evalSync(valid(r.before.proof)));
  });
  metrics.stale = transfers.every((xs, i) =>
    xs.every((v, j) => v === (i === j))
  );
  metrics.stable = rows.slice(0, 3).every((a, i) => {
    const b = rows[i + 3];
    return (
      same(a.before.proof, b.before.proof) &&
      !same(a.before.rows, b.before.rows) &&
      ["ordered", "family"].every((m) => same(a[m].path, b[m].path))
    );
  });
  const cases = rows.map((r, i) => ({
    policy: r.policy,
    order: r.before.rows.map((x) => x.event),
    answer: r.before.answer,
    why: r.before.why,
    valid: r.accepted,
    preview: {
      answer: r.preview.answer,
      why: r.preview.why,
      prior: r.preview.prior,
    },
    editedPrior: r.changed.prior,
    ordered: r.ordered,
    family: r.family,
    ...(Object.values(checks[i]).every(Boolean)
      ? {}
      : { checks: checks[i], raw: r }),
  }));
  return { metrics, cases, transfers };
}

if (import.meta.main) {
  console.log(JSON.stringify(clients()));
}
