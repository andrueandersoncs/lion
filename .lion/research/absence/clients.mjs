// Public clients in isolated core copies. Only the worker crosses the module
// boundary. Keep explanation trees and errors verbatim, never instance tokens.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as same } from "node:util";
import { assemble, isolated } from "../parity/build.mjs";

const item = ["item", 1],
  clear = ["clear", 1],
  stopped = ["stopped", 1];
const hold = (i) => ["hold", 1, i];
const other = ["hold", 2, 2];
const query = (atom) => ["query", atom];
const quote = (v) => ["quote", v];
const sources = [["exists", ["?id"], hold("?id")], stopped];

export function scenario(helper, ids, prices = [1, 3, 7, 11]) {
  const edits = prices.map((cost, i) => ({
    id: String(i),
    cost,
    edit: [
      ids.includes(i) ? "retract" : "fact",
      i < 2 ? hold(i) : ["extra", i],
    ],
  }));
  const program = [
    "begin",
    ["relation", "item", ["x"]],
    ["relation", "hold", ["x", "id"]],
    ["relation", "stopped", ["x"]],
    ["relation", "clear", ["x"]],
    ["relation", "extra", ["x"]],
    ["fact", item, other, ...ids.map(hold)],
    ...(helper ? [["rule", stopped, hold("?id")]] : []),
    ["rule", clear, item, ["not", sources[Number(helper)]]],
  ];
  return { program, edits };
}

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}

// Prices and feasibility are recomputed from the supplied rows, without a
// production query or solver. Distinct paths with the same support can tie.
export function expected(ids, actions, positive) {
  let price = Number.POSITIVE_INFINITY;
  const winners = [];
  for (let mask = 0; mask < 2 ** actions.length; mask++) {
    const rows = new Set(ids),
      selected = [];
    let cost = 0;
    for (const [j, action] of actions.entries()) {
      if (!(mask & (1 << j))) {
        continue;
      }
      cost += action.cost;
      selected.push(action.id);
      const [op, [name, , id]] = action.edit;
      if (name === "hold") {
        if (op === "fact") {
          rows.add(id);
        } else {
          rows.delete(id);
        }
      }
    }
    if (rows.size > 0 !== positive || cost > price) {
      continue;
    }
    if (cost < price) {
      winners.length = 0;
    }
    winners.push(selected);
    price = cost;
  }
  return { price, winners };
}

function plan(createSession, s, actions, execute) {
  const steps = {};
  const ask = (label, expression) =>
    attempt(() =>
      execute(s, expression, (n) => {
        steps[label] = n;
      })
    );
  const req = quote({
    actions,
    budget: 128,
    goal: clear,
    preserve: [{ atom: item, holds: true }],
  });
  const p = ask("make", ["plan/make-true", req]);
  if (p.error) {
    return { make: p, steps };
  }
  const verify = ask("verify", ["plan/verify?", req, quote(p)]);
  const summary = {
    status: p.status,
    price: p.cost,
    family: !!p.coverage?.cuts,
    path: p.witness?.steps.map(({ action }) => action.id) ?? null,
    visits: p.visits.length,
    verify,
    steps,
  };
  if (p.status === "optimal") {
    const replay = ask("replay", [
      "plan/replay",
      req,
      quote(p),
      quote(p.digest),
    ]);
    summary.replay = replay.error
      ? replay
      : attempt(() => {
          const fresh = createSession();
          fresh.evalSync(replay);
          return fresh.evalSync({
            answer: query(clear),
            rows: query(hold("?id")),
            other: query(other),
          });
        });
  }
  return summary;
}

export function probe(
  createSession,
  helper,
  ids,
  execute = (s, e) => s.evalSync(e),
  prices = undefined,
  programOverride = undefined
) {
  const { program, edits } = scenario(helper, ids, prices);
  const s = createSession();
  s.evalSync(programOverride ?? program);
  const ask = (expr) => attempt(() => s.evalSync(expr));
  const answer = ask(query(clear)),
    why = ask(["why", clear]);
  const proof = ask(["proof/prove", clear]);
  const valid = proof.error ? null : ask(["proof/valid?", quote(proof)]);
  const preview = ask(["assuming", edits[0].edit, query(clear)]);
  const ordered = plan(createSession, s, edits.slice(0, 2), execute);
  const family = plan(createSession, s, edits, execute);
  const after = ask({
    answer: query(clear),
    rows: query(hold("?id")),
    other: query(other),
  });
  return {
    helper,
    ids,
    answer,
    why,
    proof,
    valid,
    preview,
    ordered,
    family,
    after,
  };
}

export function observe(createSession, execute, programs) {
  let i = 0;
  return [false, true].flatMap((helper) =>
    [[], [0], [0, 1], [1, 0]].map((ids) =>
      probe(createSession, helper, ids, execute, undefined, programs?.[i++])
    )
  );
}
export function sample(files, programs = undefined) {
  return isolated((path) => {
    assemble(path, files);
    const body = `import {createSession,safeStdlib} from "./src/index.ts";
    import {run} from "./src/effect.ts";
    import {Cause,Effect,Exit} from "effect";
    import {observe} from ${JSON.stringify(import.meta.path)};
    const execute = (s,expr,record) => {
      const e=Effect.runSyncExit(run(expr,safeStdlib,{database:s.database,onMetrics:({steps})=>record(steps)}));
      if(Exit.isFailure(e)) throw Cause.squash(e.cause);
      return e.value;
    };
    console.log(JSON.stringify(observe(createSession,execute,${JSON.stringify(programs)}))); `;
    return JSON.parse(
      execFileSync("bun", ["-e", body], { cwd: path, encoding: "utf8" })
    );
  });
}

const truth = (n, positive) => n > 0 === positive;
const tuples = (ids) => ids.map((id) => ({ id }));
const answers = (truth) => (truth ? [{}] : []);

// A held or missing head is insufficient. A positive helper explanation
// must identify an input occurrence. A positive exists check need not expose
// the chosen occurrence, so it gets no witness credit.
function reason(row, holds) {
  const { why, helper, ids } = row;
  const inner = sources[Number(helper)];
  if (!same(holds ? why.fact : why.absent, clear)) {
    return false;
  }
  const children = holds ? why.because : why.because?.map((r) => r.but);
  return (
    children?.some((child) => {
      if (!ids.length) {
        return same(child?.absent, inner);
      }
      if (!helper) {
        return same(child?.check, inner);
      }
      return (
        same(child?.fact, stopped) &&
        same(child.because?.[0]?.fact, hold(Math.min(...ids))) &&
        child.because[0].given === true
      );
    }) ?? false
  );
}

export function judge(row, positive, prices) {
  const { helper, ids, answer, preview, proof, why, valid, after } = row;
  const holds = truth(ids.length, positive);
  const { edits } = scenario(helper, ids, prices);
  const queryOk = same(answer, answers(holds));
  const restored = same(after, {
    answer: answers(holds),
    rows: tuples(ids),
    other: [{}],
  });
  const toggle = ids.includes(0) ? -1 : 1;
  const evidence = queryOk && reason(row, holds);
  const result = {
    query: queryOk,
    preview: same(preview, answers(truth(ids.length + toggle, positive))),
    restored,
    evidence,
    proof:
      proof.proved === holds &&
      same(holds ? proof.proof : proof.reason, why) &&
      evidence,
    valid: valid === holds,
  };
  for (const mode of ["ordered", "family"]) {
    const p = row[mode];
    const { price, winners } = expected(
      ids,
      mode === "family" ? edits : edits.slice(0, 2),
      positive
    );
    const proposed =
      p.status === "optimal" &&
      p.price === price &&
      p.family === (mode === "family") &&
      Array.isArray(p.path) &&
      winners.some((v) => same(v, [...p.path].sort()));
    const verified = proposed && p.verify === true;
    const remaining = [...ids];
    for (const id of p.path ?? []) {
      const i = Number(id);
      if (i >= 2) {
        continue;
      }
      if (remaining.includes(i)) {
        remaining.splice(remaining.indexOf(i), 1);
      } else {
        remaining.push(i);
      }
    }
    const replayed =
      verified &&
      same(p.replay, { answer: [{}], rows: tuples(remaining), other: [{}] });
    result[mode] = { price, proposed, verified, replayed };
  }
  return result;
}

function summary(rows, positive) {
  const cases = rows.map((r) => judge(r, positive));
  const count = (f) => cases.filter(f).length;
  const matched = {};
  for (const k of [
    "query",
    "preview",
    "restored",
    "evidence",
    "proof",
    "valid",
  ]) {
    matched[k] = count((x) => x[k]);
  }
  const plans = {};
  for (const mode of ["ordered", "family"]) {
    plans[mode] = {
      prices: rows.map((r) => r[mode].price ?? null),
      expected: cases.map((r) => r[mode].price),
      proposed: count((r) => r[mode].proposed),
      verified: count((r) => r[mode].verified),
      replayed: count((r) => r[mode].replayed),
    };
  }
  return { tested: rows.length, matched, plans };
}

export function clients(variants) {
  const reference = sample({});
  const observations = {},
    results = {};
  for (const name of ["baseline", "flipped", "stale", "local"]) {
    invariant.ok(Object.hasOwn(variants, name));
    const rows = sample(variants[name]);
    observations[name] = rows;
    results[name] = summary(rows, name === "flipped" || name === "stale");
  }
  const { baseline, flipped, stale, local } = observations;
  const checked = baseline.map((row, i) => {
    const after = flipped[i],
      wrong = stale[i],
      only = local[i];
    const a = judge(row, false),
      b = judge(after, true);
    const old = judge(wrong, true),
      partial = judge(only, false);
    return {
      name: [row.helper ? "helper" : "exists", row.ids],
      held:
        row.helper &&
        row.ids.length > 0 &&
        a.evidence &&
        b.evidence &&
        same(after.why.fact, clear),
      stale: b.evidence && old.query && !old.evidence && !wrong.why.error,
      local:
        partial.query &&
        same(only.ordered, row.ordered) &&
        !partial.family.replayed,
      proposed: ["ordered", "family"].every(
        (m) => a[m].proposed && b[m].proposed && a[m].price !== b[m].price
      ),
      verified: ["ordered", "family"].every(
        (m) => a[m].verified && b[m].verified
      ),
      replayed: ["ordered", "family"].every(
        (m) => a[m].replayed && b[m].replayed
      ),
    };
  });
  const client =
    reference.length === 8 &&
    same(reference, baseline) &&
    Object.values(results.baseline.matched).every(
      (n) => n === reference.length
    ) &&
    Object.values(results.baseline.plans).every(
      (p) => p.replayed === reference.length
    );
  const held = checked.some((x) => x.held);
  const proposed = checked.every((x) => x.proposed);
  const verified = proposed && checked.every((x) => x.verified);
  const edit = verified && checked.every((x) => x.replayed);
  const independent =
    checked.some((x) => x.stale) && checked.some((x) => x.local);
  return {
    client,
    held,
    proposed,
    verified,
    edit,
    independent,
    checked,
    results,
    observations,
  };
}
