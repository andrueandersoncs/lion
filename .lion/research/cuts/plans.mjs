// GF.CUTS. Check the price and the selected withdrawal using only Lion's
// public planning operations. Enumerate the other optima independently by
// evaluating the original question in a separate session for every subset.
import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const ok = ["ok", 1],
  clear = ["clear", 1],
  watch = ["monitored", 1];
const piece = (i) => ["piece", i];
const query = (p) => ["query", p],
  quote = (p) => ["quote", p];
const evaluate = (p) => createSession().evalSync(p);
const order = (x, y) => x - y;
const indices = (n) => Array.from({ length: n }, (_, i) => i);
const subsets = (n) =>
  indices(2 ** n).map((mask) => indices(n).filter((i) => mask & (1 << i)));
const view = {
  ok: query(ok),
  clear: query(clear),
  monitor: query(watch),
  rows: query(piece("?i")),
};
function setup(supports, n, removed) {
  return [
    "begin",
    ...["piece", "monitored", "ok", "clear"].map((name) => [
      "relation",
      name,
      ["id"],
    ]),
    [
      "fact",
      watch,
      ...indices(n)
        .filter((i) => !removed.includes(i))
        .map(piece),
    ],
    ...supports.map((xs) => [
      "rule",
      ok,
      ...(xs.length ? xs.map(piece) : [true]),
    ]),
    ["rule", clear, watch, ["not", ok]],
  ];
}
function request(prices) {
  return {
    goal: clear,
    preserve: [{ atom: watch, holds: true }],
    budget: 2048,
    actions: prices.map((cost, i) => ({
      id: String(i),
      cost,
      edit: ["retract", piece(i)],
    })),
  };
}
export function program(supports, prices) {
  const req = quote(request(prices));
  return [
    ...setup(supports, prices.length, []),
    ["define", "proposal", ["plan/make-true", req]],
    {
      proposal: "proposal",
      verified: ["plan/verify?", req, "proposal"],
      next: [
        "plan/replay",
        req,
        "proposal",
        ["object/get", "proposal", quote("digest")],
      ],
      original: view,
    },
  ];
}

function observed({ ok, clear, monitor, rows }) {
  invariant.deepEqual(monitor, [{}]);
  invariant.deepEqual(ok, clear.length ? [] : [{}]);
  invariant.deepEqual(clear, ok.length ? [] : [{}]);
  return {
    clear: clear.length > 0,
    remaining: rows.map(({ i }) => i).sort(order),
  };
}
function worlds(supports, n) {
  return subsets(n).map((removed) => {
    const result = observed(evaluate([...setup(supports, n, removed), view]));
    invariant.deepEqual(
      result.remaining,
      indices(n).filter((i) => !removed.includes(i))
    );
    invariant.equal(
      result.clear,
      !supports.some((xs) => xs.every((i) => result.remaining.includes(i)))
    );
    return { removed, ...result };
  });
}

function check(supports, prices, table) {
  const possible = table.filter((r) => r.clear);
  const cost = (xs) => xs.reduce((s, i) => s + prices[i], 0);
  const best = Math.min(...possible.map((r) => cost(r.removed)));
  const all = possible
    .filter((r) => cost(r.removed) === best)
    .map((r) => r.removed);
  const s = createSession();
  const { proposal, verified, next, original } = s.evalSync(
    program(supports, prices)
  );
  // Verification rejects a changed amount, even with the original digest.
  const wrong = s.evalSync([
    "plan/verify?",
    quote(request(prices)),
    quote({ ...proposal, cost: proposal.cost + 1 }),
  ]);
  const chosen = proposal.witness.steps
    .map((x) => Number(x.action.id))
    .sort(order);
  const replayed = createSession();
  replayed.evalSync(next);
  const result = observed(replayed.evalSync(view));
  const replay =
    result.clear &&
    same(
      result.remaining,
      indices(prices.length).filter((i) => !chosen.includes(i))
    );
  invariant.deepEqual(observed(original), {
    clear: false,
    remaining: indices(prices.length),
  });
  invariant.deepEqual(observed(s.evalSync(view)), observed(original));
  return {
    supports,
    prices,
    chosen,
    price: proposal.cost,
    status: proposal.status,
    verified,
    wrong,
    replay,
    all,
    best,
  };
}

export function solve(supports, prices) {
  return check(supports, prices, worlds(supports, prices.length));
}

// Two support families can have the same first explanation and different
// optima. Include every nonconstant increasing Boolean question on three
// inputs by writing a conjunction for each minimal positive assignment.
function cases() {
  const rows = [];
  const positives = subsets(3).slice(1);
  const bases = subsets(positives.length)
    .slice(1)
    .map((positions) => positions.map((i) => positives[i]))
    .filter((family) =>
      family.every(
        (xs) =>
          !family.some((ys) => xs !== ys && ys.every((i) => xs.includes(i)))
      )
    );
  invariant.equal(bases.length, 18);
  for (const supports of bases) {
    const table = worlds(supports, 3);
    for (const expensive of subsets(3)) {
      rows.push(
        check(
          supports,
          indices(3).map((i) => (expensive.includes(i) ? 2 : 1)),
          table
        )
      );
    }
  }
  for (const [supports, prices] of [
    [
      [
        [0, 1],
        [1, 2],
      ],
      [1, 9, 1],
    ],
    [
      [
        [0, 1],
        [1, 2],
      ],
      [5, 1, 5],
    ],
    [
      [
        [0, 1],
        [2, 3],
      ],
      [1, 1, 1, 1],
    ],
    [
      [
        [0, 1],
        [1, 2],
        [2, 3],
        [0, 3],
      ],
      [1, 2, 4, 3],
    ],
    [
      [
        [0, 1],
        [2, 3],
        [4, 5],
      ],
      [1, 1, 1, 1, 1, 1],
    ],
    [
      [
        [0, 1],
        [2, 3],
        [4, 5],
      ],
      [1, 5, 3, 2, 9, 4],
    ],
  ]) {
    rows.push(solve(supports, prices));
  }
  return rows;
}

// Holding a data value which describes a proof differs from holding the
// fact that proof certifies. Every observation below starts from scratch.
export function hiddenCase(id = 1) {
  const declarations = ["grant", "issued", "ok"].map((name) => [
    "relation",
    name,
    ["id"],
  ]);
  const claim = ["ok", id],
    grant = ["grant", id];
  const cert = evaluate([
    "begin",
    ...declarations,
    ["fact", grant],
    ["proof/prove", grant],
  ]);
  const issued = ["issued", quote(cert)];
  function variant(explicit) {
    const rule = [
      "rule",
      claim,
      ["issued", "?p"],
      ...(explicit ? [grant] : []),
      ["proof/valid?", "?p", quote(grant)],
    ];
    const proof = evaluate([
      "begin",
      ...declarations,
      ["fact", grant, issued],
      rule,
      ["proof/prove", claim],
    ]);
    const worlds = subsets(2).map((kept) => {
      const facts = kept.map((i) => [grant, issued][i]);
      const record = {
        grant: query(grant),
        issued: query(issued),
        answer: query(claim),
        valid: ["proof/valid?", quote(proof), quote(claim)],
        check: ["proof/valid?", quote(cert), quote(grant)],
      };
      const {
        answer,
        valid,
        check,
        grant: g,
        issued: p,
      } = evaluate([
        "begin",
        ...declarations,
        ...(facts.length ? [["fact", ...facts]] : []),
        rule,
        record,
      ]);
      return {
        grant: g.length === 1,
        issued: p.length === 1,
        answer: answer.length === 1,
        valid,
        check,
      };
    });
    return { proof, worlds };
  }
  const implicit = variant(false),
    explicit = variant(true);
  const truth = subsets(2).map((kept) => ({
    grant: kept.includes(0),
    issued: kept.includes(1),
    answer: kept.length === 2,
    valid: kept.length === 2,
    check: kept.includes(0),
  }));
  const witnessed =
    implicit.proof.proved === true &&
    explicit.proof.proved === true &&
    same(implicit.proof.facts, [["issued", cert]]) &&
    same(explicit.proof.facts, [grant, ["issued", cert]]) &&
    same(implicit.worlds, truth) &&
    same(explicit.worlds, truth);
  return { id, implicit, explicit, witnessed };
}

export function accepted(r) {
  return (
    r.status === "optimal" &&
    r.verified === true &&
    r.replay === true &&
    r.wrong === false &&
    r.price === r.best &&
    r.all.some((xs) => same(xs, r.chosen))
  );
}

export function plans() {
  const records = cases(),
    hidden = hiddenCase();
  const metrics = {
    plans: records.length === 150 && records.every(accepted),
    hidden: hidden.witnessed,
  };
  return { metrics, cases: records, hidden };
}
if (import.meta.main) {
  console.log(JSON.stringify(plans()));
}
