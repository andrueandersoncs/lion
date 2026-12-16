// GF.DIALOGUE. The same alarm drives a hypothetical proof and a real
// in-memory plan. See ../maxima/plans.mjs for the validation timing control.
import invariant from "node:assert/strict";
import { createSession, safeStdlib } from "@lionlang/core";

const alarm = ["alarm", 1],
  clear = ["clear", 1],
  watch = ["watch", 1];
const piece = (i) => ["piece", i],
  bit = (i) => ["read-bit", i],
  quote = (x) => ["quote", x];
const get = (obj, key) => ["object/get", obj, quote(key)];
const define = (name, value) => ["define", name, value];
const choose = (guard, yes, no) => ["cond", [guard, yes], ["else", no]];
const prove = ["proof/prove", alarm];
const check = (p) => ["proof/valid?", p, quote(alarm)];
const toggle = (body) =>
  choose(
    bit(0),
    ["assuming", ["retract", piece(0)], body],
    ["assuming", ["fact", piece(0)], body]
  );
const view = {
  answer: ["query", alarm],
  why: ["why", alarm],
  proof: prove,
  saved: check("saved"),
  live: check(prove),
  replacement: check("future"),
};
const request = {
  goal: quote(clear),
  preserve: quote([{ atom: watch, holds: true }]),
  budget: 32,
  actions: [
    "array/make",
    ...[0, 1, 2].map((i) => ({
      id: quote(String(i)),
      cost: i === 1 ? "price" : 1,
      edit: quote(["retract", piece(i)]),
    })),
  ],
};
const authority = ["revision", "basis", "digest"];
function scenario(raw) {
  // Only the returned plan field changes. The original verified proposal
  // and its own digest are required even when the zero-edit plan wins.
  const plan = raw
    ? "plan"
    : authority.reduce((v, k) => ["object/remove", v, quote(k)], "plan");
  const program = [
    "begin",
    ...["alarm", "piece", "clear", "watch"].map((r) => ["relation", r, ["id"]]),
    ["fact", watch, piece(1), piece(2)],
    choose(bit(0), ["fact", piece(0)], false),
    ["rule", alarm, piece(0), piece(1)],
    choose(bit(1), ["rule", alarm, piece(1), piece(2)], false),
    ["rule", clear, watch, ["not", alarm]],
    define("saved", prove),
    define("future", toggle(prove)),
    // If there is no alarm no prices are consulted. Otherwise the premium
    // bit is read only if changing the shared fact may cost more than one.
    define(
      "price",
      choose(get("saved", "proved"), choose(bit(2), choose(bit(3), 3, 2), 1), 1)
    ),
    define("request", request),
    define("plan", ["plan/make-true", "request"]),
    {
      before: view,
      preview: toggle(view),
      after: view,
      request: "request",
      plan,
      verified: ["plan/verify?", "request", "plan"],
      snapshot: ["plan/replay", "request", "plan", get("plan", "digest")],
    },
  ];
  return [
    { id: "interaction", n: 4, program: JSON.parse(JSON.stringify(program)) },
  ];
}
export const interaction = () => scenario(false);
export const rawInteraction = () => scenario(true);

function run(program, mask) {
  const reads = [];
  const read = (i) => {
    invariant.ok(Number.isInteger(i) && i >= 0 && i < 4);
    const b = Boolean(mask & (1 << i));
    reads.push([i, b]);
    return b;
  };
  const s = createSession({ environment: { ...safeStdlib, "read-bit": read } });
  const result = s.evalSync(program, { limits: { maxSteps: 1_000_000 } });
  const req = quote(result.request);
  return {
    reads,
    result,
    verify: (p) => s.evalSync(["plan/verify?", req, quote(p)]),
    replay: (p) => s.evalSync(["plan/replay", req, quote(p), quote(p.digest)]),
  };
}
function comparable({ reads, result }) {
  const { revision, basis, digest, ...plan } = result.plan;
  for (const hash of [revision, basis, digest]) {
    invariant.match(hash, /^[0-9a-f]{64}$/);
  }
  return { reads, result: { ...result, plan } };
}
function evidence(r, first, other, old) {
  const expected = first ? [0, 1] : other ? [1, 2] : null;
  invariant.deepEqual(r.answer, expected ? [{}] : []);
  invariant.equal(r.proof.proved, !!expected);
  invariant.equal(r.saved, old);
  invariant.equal(r.live, !!expected);
  invariant.equal(r.replacement, false);
  invariant.deepEqual(r.why, expected ? r.proof.proof : r.proof.reason);
  if (expected) {
    invariant.deepEqual(r.proof.facts, expected.map(piece));
    invariant.deepEqual(r.why.rule, ["rule", alarm, ...expected.map(piece)]);
  }
  return r.proof.facts?.map(([, i]) => i) ?? null;
}

function inspect(
  mask,
  reads,
  { before, preview, after, request, plan, verified, snapshot }
) {
  const bit = (i) => Boolean(mask & (1 << i));
  const first = bit(0),
    other = bit(1),
    active = first || other;
  const order = [
    0,
    1,
    0,
    ...(active ? [2] : []),
    ...(active && bit(2) ? [3] : []),
    0,
  ];
  invariant.deepEqual(
    reads,
    order.map((i) => [i, bit(i)])
  );
  invariant.deepEqual(before, after);
  const original = evidence(before, first, other, active);
  const changed = evidence(preview, !first, other, active);
  invariant.notDeepEqual(original, changed);
  // An active alarm can be cleared by removing the common fact 1 or
  // every active private endpoint. Native ties follow the action order.
  const privateIds = [...(first ? ["0"] : []), ...(other ? ["2"] : [])];
  const price = active && bit(2) ? (bit(3) ? 3 : 2) : 1;
  const shared =
    price < privateIds.length || (price === privateIds.length && !first);
  const cost = Math.min(price, privateIds.length);
  invariant.deepEqual(
    request.actions.map((a) => a.cost),
    [1, price, 1]
  );
  invariant.equal(verified, true);
  invariant.equal(plan.status, "optimal");
  invariant.equal(plan.cost, cost);
  invariant.ok(plan.coverage.proved && plan.coverage.valid);
  invariant.ok(
    plan.witness.consequences.proved && plan.witness.consequences.valid
  );
  const ids = plan.witness.steps.map((s) => s.action.id);
  invariant.deepEqual(ids, shared ? ["1"] : privateIds);
  invariant.deepEqual(
    plan.witness.steps.map((s) => s.action),
    ids.map((i) => request.actions[Number(i)])
  );
  const next = createSession();
  next.evalSync(snapshot);
  const final = next.evalSync({
    pieces: ["query", piece("?i")],
    alarm: ["query", alarm],
    clear: ["query", clear],
    watch: ["query", watch],
  });
  // Preserve insertion order. The optional fact arrives after 1 and 2.
  const pieces = [1, 2, 0]
    .filter((i) => (i !== 0 || first) && !ids.includes(String(i)))
    .map((i) => ({ i }));
  invariant.deepEqual(final, { pieces, alarm: [], clear: [{}], watch: [{}] });
  const proof = next.evalSync(["proof/prove", clear]);
  invariant.deepEqual(plan.witness.goal.because, [proof.proof]);
  invariant.equal(
    next.evalSync(["proof/valid?", quote(proof), quote(clear)]),
    true
  );
  return {
    mask,
    reads,
    original,
    changed,
    saved: preview.saved,
    live: preview.live,
    replacement: preview.replacement,
    price,
    cost,
    ids,
    visits: plan.visits.length,
  };
}

function compare(mask, projected, raw) {
  const a = run(raw, mask),
    b = run(raw, mask);
  for (const key of authority) {
    invariant.notEqual(a.result.plan[key], b.result.plan[key]);
  }
  invariant.deepEqual(comparable(a), comparable(b));
  for (const own of [a, b]) {
    invariant.ok(own.verify(own.result.plan));
    invariant.deepEqual(own.replay(own.result.plan), own.result.snapshot);
  }
  invariant.equal(b.verify(a.result.plan), false);
  invariant.throws(
    () => b.replay(a.result.plan),
    (e) => e._tag === "LogicError" && e.message === "Stale basis"
  );
  const { reads, result, verify } = run(projected, mask);
  invariant.deepEqual({ reads, result }, comparable(a));
  invariant.equal(verify(result.plan), false);
  const again = run(projected, mask);
  invariant.equal(
    JSON.stringify({ reads, result }),
    JSON.stringify({ reads: again.reads, result: again.result })
  );
  return inspect(mask, reads, result);
}
export function controls() {
  const [{ program, n }] = interaction();
  const [raw] = rawInteraction();
  const rows = Array.from({ length: 2 ** n }, (_, mask) =>
    compare(mask, program, raw.program)
  );
  const traces = new Set(rows.map((r) => JSON.stringify(r.reads))).size;
  invariant.equal(traces, 10);
  return { rows, traces, omitted: [...authority], staleRejected: rows.length };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
