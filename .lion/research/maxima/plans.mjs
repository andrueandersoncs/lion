// GF.MAXIMA. Compute every cheapest endpoint independently of the planner.
// All edits withdraw distinct initially present facts. The only invariant
// mentions an independent fact. Thus every permutation of a set is legal.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { createSession } from "@lionlang/core";

const alarm = ["alarm", 1],
  clear = ["clear", 1],
  watch = ["watch", 1];
const piece = (i) => ["piece", i];
const remove = (i) => ["retract", piece(i)];
const quote = (x) => ["quote", x];
const query = (x) => ["query", x];
const prove = ["proof/prove", alarm];
const rule = (xs) => ["rule", alarm, ...(xs.length ? xs.map(piece) : [true])];
const declare = (name) => ["relation", name, ["id"]];
const ids = (n) => Array.from({ length: n }, (_, i) => i);
const amount = (prices, set) => set.reduce((sum, i) => sum + prices[i], 0);
function subsets(n) {
  const xs = ids(n);
  return ids(2 ** n).map((mask) => xs.filter((i) => mask & (1 << i)));
}
export function cheapest(supports, prices) {
  invariant.ok(prices.every((v) => Number.isSafeInteger(v) && v > 0));
  invariant.ok(Number.isSafeInteger(amount(prices, ids(prices.length))));
  const clears = subsets(prices.length).filter((gone) =>
    supports.every((xs) => xs.some((i) => gone.includes(i)))
  );
  const cost = clears.length
    ? Math.min(...clears.map((xs) => amount(prices, xs)))
    : null;
  return { cost, sets: clears.filter((xs) => amount(prices, xs) === cost) };
}

function setup(supports, kept) {
  return [
    "begin",
    ...["alarm", "piece", "watch", "clear"].map(declare),
    ["fact", watch, ...kept.map(piece)],
    ...supports.map(rule),
    ["rule", clear, watch, ["not", alarm]],
  ];
}
const view = {
  kept: query(piece("?i")),
  watch: query(watch),
  answer: query(alarm),
  clear: query(clear),
  proof: prove,
  why: ["why", alarm],
  valid: ["proof/valid?", prove, quote(alarm)],
};
const session = (setup) => {
  const s = createSession();
  s.evalSync(setup);
  return (expr) => s.evalSync(expr);
};
function observe(run, supports, n) {
  const before = run(view);
  const rows = subsets(n).map((gone) => {
    const kept = ids(n).filter((i) => !gone.includes(i));
    const selected =
      supports.find((xs) => xs.every((i) => kept.includes(i))) ?? null;
    const actual = gone.length
      ? run(["assuming", ...gone.map(remove), view])
      : before;
    const fresh = session(setup(supports, kept));
    invariant.deepEqual(actual, fresh(view));
    invariant.deepEqual(
      actual.kept,
      kept.map((i) => ({ i }))
    );
    invariant.deepEqual(actual.watch, [{}]);
    invariant.deepEqual(actual.answer, selected ? [{}] : []);
    invariant.deepEqual(actual.clear, selected ? [] : [{}]);
    invariant.equal(actual.proof.proved, !!selected);
    invariant.equal(actual.valid, !!selected);
    invariant.deepEqual(
      actual.why,
      selected ? actual.proof.proof : actual.proof.reason
    );
    if (selected) {
      invariant.deepEqual(actual.why.rule, rule(selected));
      invariant.deepEqual(actual.proof.facts ?? [], selected.map(piece));
      invariant.equal(
        fresh(["proof/valid?", quote(actual.proof), quote(alarm)]),
        true
      );
    }
    const oldValid = fresh(["proof/valid?", quote(before.proof), quote(alarm)]);
    invariant.equal(oldValid, !!selected && selected === supports[0]);
    return { gone, selected, oldValid };
  });
  invariant.deepEqual(run(view), before);
  return rows;
}

// Recompute the canonical digest even for deliberately broken evidence.
function signed(body) {
  const json = JSON.stringify(body, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]])
        )
      : x
  );
  return { ...body, digest: createHash("sha256").update(json).digest("hex") };
}
function attempt(run, prices, order, expected) {
  const req = {
    goal: clear,
    preserve: [{ atom: watch, holds: true }],
    budget: 2048,
    actions: order.map((i) => ({
      id: String(i),
      cost: prices[i],
      edit: remove(i),
    })),
  };
  const initial = run(view);
  const p = run(["plan/make-true", quote(req)]);
  const verify = (proposal) =>
    run(["plan/verify?", quote(req), quote(proposal)]);
  const replay = (digest) =>
    run(["plan/replay", quote(req), quote(p), quote(digest)]);
  const { digest, ...body } = p;
  invariant.equal(signed(body).digest, digest);
  invariant.ok(verify(p));
  invariant.equal(p.cost, expected.cost);
  invariant.equal(p.status, expected.cost === null ? "impossible" : "optimal");
  invariant.ok(p.coverage.proved && p.coverage.valid);
  invariant.equal(verify(signed({ ...body, cost: (p.cost ?? 0) + 1 })), false);
  const damaged = structuredClone(body);
  invariant.ok(damaged.coverage.proof.because.pop());
  invariant.equal(verify(signed(damaged)), false);
  const reject = (e) =>
    e._tag === "LogicError" && /verified optimum/.test(e.message);
  invariant.throws(() => replay("wrong"), reject);
  const path = p.witness?.steps.map((s) => Number(s.action.id)) ?? null;
  if (path === null) {
    invariant.equal(p.witness, null);
    invariant.deepEqual(expected.sets, []);
    invariant.throws(() => replay(digest), reject);
  } else {
    invariant.equal(amount(prices, path), p.cost);
    const positions = path.map((i) => order.indexOf(i));
    invariant.deepEqual(
      p.witness.steps.map((s) => s.action),
      positions.map((i) => req.actions[i])
    );
    invariant.deepEqual(
      p.visits.findLast((v) => v.state === "goal").path,
      positions
    );
    invariant.ok(
      expected.sets.some(
        (xs) => xs.length === path.length && xs.every((i) => path.includes(i))
      )
    );
    invariant.ok(p.witness.consequences.proved && p.witness.consequences.valid);
    const fresh = session(replay(digest));
    const final = fresh(view);
    invariant.deepEqual(
      final,
      path.length ? run(["assuming", ...path.map(remove), view]) : initial
    );
    invariant.deepEqual(
      final.kept,
      ids(prices.length)
        .filter((i) => !path.includes(i))
        .map((i) => ({ i }))
    );
    invariant.deepEqual(final.watch, [{}]);
    invariant.deepEqual(final.clear, [{}]);
    invariant.deepEqual(final.answer, []);
    const proof = fresh(["proof/prove", clear]);
    invariant.deepEqual(p.witness.goal.because, [proof.proof]);
    invariant.equal(fresh(["proof/valid?", quote(proof), quote(clear)]), true);
  }
  invariant.deepEqual(run(view), initial);
  return {
    path,
    cost: p.cost,
    route: p.coverage.cuts ? "symbolic" : "prefix",
    visits: p.visits.length,
    obligations: p.coverage.obligations,
  };
}

// Regression control for ../requests/report.md and ../wiring/report.md.
// In a hypothetical edit a ready proof and a pending proof can be checked
// in different worlds. Also insert the missing fact and compare the NEW
// proof as a literal against a live call returning that exact value.
const check = (proof) => ({
  bound: ["proof/valid?", proof, quote(alarm)],
  unbound: ["proof/valid?", proof],
});
export function program(insert = false, alternative = false) {
  const base = [
    "begin",
    declare("piece"),
    declare("alarm"),
    ["fact", piece(1), ...(insert ? [] : [piece(0)])],
    ...(alternative ? [[0, 1], [1]] : [[0]]).map(rule),
  ];
  const change = [insert ? "fact" : "retract", piece(0)];
  const prior = session(base)(prove);
  const current = session([...base, change])(prove);
  const record = {
    answer: query(alarm),
    proof: prove,
    saved: check("saved"),
    literal: check(quote(prior)),
    live: check(prove),
    replacement: check(quote(current)),
  };
  return [
    ...base,
    ["define", "saved", prove],
    {
      before: record,
      preview: ["assuming", change, record],
      after: record,
    },
  ];
}
const verdict = (b) => ({ bound: b, unbound: b });
export function timing(insert, alternative) {
  const source = program(insert, alternative);
  const { before, preview, after } = createSession().evalSync(source);
  const [, change, record] = source.at(-1).preview;
  const committed = session([...source.slice(0, -1), change])(record);
  const first = !insert || alternative;
  const last = insert || alternative;
  invariant.deepEqual(after, before);
  invariant.deepEqual(preview.proof, committed.proof);
  invariant.deepEqual(preview.answer, committed.answer);
  invariant.notDeepEqual(before.proof, preview.proof);
  invariant.deepEqual(record.literal.bound[1], quote(before.proof));
  invariant.deepEqual(record.replacement.bound[1], quote(preview.proof));
  for (const [r, now, prior, replacement] of [
    [before, first, first, false],
    [preview, last, first, false],
    [committed, last, false, last],
  ]) {
    invariant.equal(r.proof.proved, now);
    invariant.deepEqual(r.answer, now ? [{}] : []);
    invariant.deepEqual(r.live, verdict(now));
    invariant.deepEqual(r.saved, verdict(prior));
    invariant.deepEqual(r.literal, verdict(prior));
    invariant.deepEqual(r.replacement, verdict(replacement));
  }
  const summary = (r) => ({
    answer: r.proof.proved,
    saved: r.saved.bound,
    live: r.live.bound,
    replacement: r.replacement.bound,
  });
  return {
    insert,
    alternative,
    before: summary(before),
    preview: summary(preview),
    committed: summary(committed),
  };
}
const matrix = [
  ["empty", [], [1]],
  ["unconditional", [[]], [1]],
  ["tie", [[0, 1]], [1, 1]],
  ["long", [[0, 1, 2], [0]], [9, 1, 1]],
  ["short", [[0], [0, 1, 2]], [9, 1, 1]],
  [
    "left",
    [
      [0, 1],
      [1, 2],
    ],
    [1, 2, 1],
  ],
  [
    "right",
    [
      [1, 2],
      [0, 1],
    ],
    [1, 2, 1],
  ],
  [
    "shared",
    [
      [0, 1],
      [1, 2],
    ],
    [1, 1, 1],
  ],
  [
    "separate",
    [
      [0, 1],
      [1, 2],
    ],
    [1, 3, 1],
  ],
  ["symbolicEmpty", [], [1, 2, 3, 4]],
  ["symbolicAlways", [[0], []], [1, 2, 3, 4]],
  [
    "symbolicTie",
    [
      [0, 1],
      [1, 2],
    ],
    [1, 2, 1, 7],
  ],
  [
    "disjoint",
    [
      [0, 1],
      [2, 3],
    ],
    [1, 1, 1, 1],
  ],
  [
    "reverse",
    [
      [2, 3],
      [0, 1],
    ],
    [1, 1, 1, 1],
  ],
  ["chain", [[0], [1], [2], [3], [4], [5]], [1, 2, 3, 4, 5, 6]],
];
export function plans() {
  const cases = [],
    checks = [],
    reordered = [];
  for (const [id, supports, prices] of matrix) {
    const n = prices.length,
      order = ids(n);
    const run = session(setup(supports, order));
    const expected = cheapest(supports, prices);
    const worlds = observe(run, supports, n);
    const { path, cost, ...trace } = attempt(run, prices, order, expected);
    invariant.equal(trace.route, n > 3 ? "symbolic" : "prefix");
    cases.push({ n, supports, prices, path, cost, sets: expected.sets });
    checks.push({ id, ...trace, worlds });
    if (id === "tie" || id === "disjoint") {
      const reversed = order.toReversed();
      const changed = attempt(run, prices, reversed, expected);
      invariant.notDeepEqual(changed.path.toSorted(), path.toSorted());
      reordered.push({ id, order: reversed, ...changed });
    }
  }
  const timingChecks = [false, true].flatMap((insert) =>
    [false, true].map((alt) => timing(insert, alt))
  );
  return { cases, checks, reordered, timing: timingChecks };
}
if (import.meta.main) {
  const [, , arg, mode, alt] = process.argv;
  console.log(
    JSON.stringify(
      arg === "--program"
        ? program(mode === "insert", alt === "alternative")
        : plans()
    )
  );
}
