// Same ground goal, actions, costs and visit budget. Only the database changes.
// Session-bound certificates are submitted verbatim, never put in the report.
const quote = (x) => ["quote", x];
const row = (i) => ["R", i, "K"];
const helpers = [
  ["relation", "bykey", ["k", "cnt"]],
  ["relation", "total", ["cnt"]],
];
const base = ["R", "?x", "?v"];
const counted = ["aggregate/count", "?x"];
function rules(head) {
  return [
    ["rule", ["bykey", "?v", head], base],
    ["rule", ["total", head], base],
  ];
}
const variants = {
  direct: [],
  declarations: helpers,
  plain: [...helpers, ...rules("?x")],
  grouped: [...helpers, ...rules(counted)],
};

function basis(createSession, variant) {
  const s = createSession();
  s.evalSync(["begin", ["relation", "R", ["x", "v"]], ...variants[variant]]);
  return (expr) => s.evalSync(expr);
}

function request(n, target, budget) {
  return quote({
    goal: row(target),
    budget,
    preserve: [],
    actions: Array.from({ length: n }, (_, i) => ({
      id: String(i),
      cost: 1,
      edit: ["fact", row(i)],
    })),
  });
}

const verify = (evaluate, req, p) => evaluate(["plan/verify?", req, quote(p)]);

function run(createSession, evaluate, req) {
  const p = evaluate(["plan/make-true", req]);
  let replay = null;
  // A verified incomplete transcript need not be an optimum. Only replay optima.
  if (p.status === "optimal") {
    const fresh = createSession();
    fresh.evalSync(evaluate(["plan/replay", req, quote(p), quote(p.digest)]));
    replay = fresh.evalSync({ goal: req[1].goal, rows: ["query", base] });
  }
  const summary = {
    status: p.status,
    cost: p.cost,
    visits: p.visits.length,
    path: p.witness?.steps.map((x) => x.action.id) ?? null,
    cuts: !!p.coverage?.cuts,
    verified: verify(evaluate, req, p),
    replay,
  };
  return { p, summary };
}

// Supply the raw deterministic visit trace separately to the property oracle.
export function sample(createSession, n, target, budget, variant) {
  const { p, summary } = run(
    createSession,
    basis(createSession, variant),
    request(n, target, budget)
  );
  return { ...summary, trace: p.visits };
}

export function scale(createSession) {
  const n = 12;
  const direct = basis(createSession, "direct"),
    declarations = basis(createSession, "declarations"),
    grouped = basis(createSession, "grouped");
  // For a last action of unit cost, the first descent visits n prefixes.
  // Each success prunes one level. At successive levels the n-1,...,1
  // remaining siblings can still improve. Test both sides of that cutoff.
  const end = 1 + (n * (n + 1)) / 2;
  const budgets = [0, 1, 2, n, n + 1, end - 1, end].map((budget) => {
    const req = request(n, n - 1, budget);
    const a = run(createSession, direct, req);
    const b = run(createSession, grouped, req);
    return {
      budget,
      direct: a.summary,
      declarations: run(createSession, declarations, req).summary,
      grouped: b.summary,
      directOnGrouped: verify(grouped, req, a.p),
      groupedOnDirect: verify(direct, req, b.p),
    };
  });
  const control = (target, variant) =>
    sample(createSession, n, target, 2, variant);
  const difference = budgets.some(
    ({ direct: a, grouped: b }) =>
      a.verified &&
      b.verified &&
      a.status === "optimal" &&
      b.status === "incomplete"
  );
  return {
    actions: n,
    goal: row(n - 1),
    budgets,
    controls: {
      plain: control(n - 1, "plain"),
      firstDirect: control(0, "direct"),
      firstGrouped: control(0, "grouped"),
    },
    difference,
    metrics: { difference },
  };
}
if (import.meta.main) {
  const { createSession } = await import("@lionlang/core");
  console.log(JSON.stringify(scale(createSession)));
}
