// No inferred promise is used by the standalone client. A complete table
// is safe for any deterministic fresh reader on the supplied worlds.
// Under an independently justified law, use the reported requirements.
import invariant from "node:assert/strict";
import { least, range, recover, reply, same, verify } from "./language.mjs";
import { catalog } from "./native.mjs";
import { priceCheck, table } from "./oracle.mjs";

const proved = (v) => v.proof.proved;
const status = (r) => r.value.answer.length > 0;
const positive = ({ need, value }) => ({
  need,
  value: proved(value) ? value : null,
});
function summary(t) {
  const broken = t.failures;
  return {
    pairs: t.pairs,
    worlds: t.xs.length,
    maxima: t.maxima.length,
    broken: broken.length,
    first: broken[0] ?? null,
    success: broken.filter(([i]) => status(t.replies[i])).length,
    change: broken.filter(
      ([i, j]) => status(t.replies[i]) !== status(t.replies[j])
    ).length,
  };
}
function attempt(t) {
  let result;
  try {
    result = recover(t.n, t.askAt);
  } catch (e) {
    invariant.match(e.message, /Contradictory replies/);
    return { conflict: true };
  }
  const wrong = t.xs.filter((xs) => !same(t.askAt(xs), reply(result, xs)));
  // A passed sample check alone does not imply the reader contracts.
  invariant.ok(verify(t.n, t.askAt, result.rows));
  return { calls: result.calls, visited: result.visited, wrong: wrong.length };
}
function analyze({ id, n, ask }) {
  const all = table(n, ask);
  const full = summary(all);
  const detected = attempt(all);
  const allCost = recover(n, (x) => ({ need: x, value: all.askAt(x).value }));
  invariant.equal(allCost.calls, all.xs.length);
  invariant.ok(
    all.xs.every((x) => same(reply(allCost, x).value, all.askAt(x).value))
  );
  // Keep success, including all its evidence. The caller may separately
  // request the explanation of failure, so track that obligation above.
  const winners = table(n, (x) => positive(all.askAt(x)));
  const selected = attempt(winners);
  const index = recover(n, winners.askAt);
  const observed = all.replies.map((r) => r.need);
  let edits = 0,
    alternatives = 0,
    sameTruth = 0;
  const distinct = new Set(observed.map((a) => a.join())).size;
  if (!winners.failures.length) {
    invariant.equal(selected.calls, winners.maxima.length);
    invariant.equal(selected.wrong, 0);
    for (const xs of winners.xs) {
      const old = winners.askAt(xs).value;
      for (const target of [
        (v) => Boolean(v) !== Boolean(old),
        (v) => !same(v, old) && Boolean(v) === Boolean(old),
      ]) {
        for (const costs of [
          range(n).map(() => 1),
          range(n).map((i) => i + 1),
        ]) {
          const count = priceCheck(winners, index, xs, costs, target);
          edits++;
          alternatives += count;
          if (target(null) === false && old !== null && count > 0) {
            sameTruth++;
          }
        }
      }
    }
  }
  return {
    id,
    full,
    detected,
    selected,
    successFailures: winners.failures.length,
    edits,
    alternatives,
    sameTruth,
    distinct,
  };
}
export const compare = () => catalog().map(analyze);

export function live(id, prices, budget) {
  const source = catalog().find((c) => c.id === id);
  invariant.ok(source);
  const { ask, n } = source;
  const initial = range(n);
  const log = [];
  const q = recover(
    n,
    (xs) => {
      log.push(xs);
      return { need: xs, value: ask(xs).value };
    },
    budget
  );
  if (q.status === "unknown") {
    return { log, status: q.status };
  }
  const current = reply(q, initial).value;
  const other = least(q, initial, prices, (v) => proved(v) !== proved(current));
  const evidence = least(
    q,
    initial,
    prices,
    (v) => proved(v) === proved(current) && !same(v, current)
  );
  return { status: q.status, log, current, other, evidence };
}
if (import.meta.main) {
  const [id, prices, limit] = process.argv.slice(2);
  console.log(
    JSON.stringify(
      id
        ? live(id, JSON.parse(prices), limit ? Number(limit) : undefined)
        : compare()
    )
  );
}
