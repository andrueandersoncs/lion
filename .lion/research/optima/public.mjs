// GF.OPTIMA. Use four writes to enter the actual symbolic family path.
// Each reader is a complete source tree in a separate Bun process.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import { Effect } from "effect";
import { assemble, isolated } from "../parity/build.mjs";
import { variants } from "./compile.mjs";

const relation = ["relation", "on", ["i"]];
const program = ["begin", relation];
const on = (i) => ["on", i];
const quote = (x) => ["quote", x];
const request = (costs, targets) => ({
  budget: 2,
  preserve: [],
  goal: ["or", ...targets.map(on)],
  actions: costs.map((cost, i) => ({
    id: String(i),
    cost,
    edit: ["fact", on(i)],
  })),
});
const costs = [1, 3, 11, 13];
const strict = request(costs, [0, 1]);
const guarded = request(costs, [0, 1, 2, 3]);
const tied = request([1, 1, 11, 13], [0, 1]);

// Independent interpretation for these four distinct positive writes.
// Every subset is safe and satisfies the disjunction exactly when it contains
// a target. Positive costs make every minimum a singleton.
export function enumerate(prices, targets) {
  invariant.equal(prices.length, 4);
  invariant.ok(prices.every((p) => Number.isSafeInteger(p) && p > 0));
  invariant.ok(
    targets.length &&
      targets.every((i) => Number.isInteger(i) && i >= 0 && i < 4)
  );
  const accepted = [];
  for (let mask = 0; mask < 16; mask++) {
    const choice = prices.map((_, i) => i).filter((i) => mask & (1 << i));
    if (targets.some((i) => choice.includes(i))) {
      accepted.push({
        choice,
        cost: choice.reduce((s, i) => s + prices[i], 0),
      });
    }
  }
  const cost = Math.min(...accepted.map((r) => r.cost));
  // Only diagnose low-first on the two ascending distinct-price fixtures.
  // A tied choice can retain more than one winner.
  let lowFirst;
  if (
    same(prices, costs) &&
    (same(targets, [0, 1]) || same(targets, [0, 1, 2, 3]))
  ) {
    // Here bit order is action order. Rank assignments lexicographically,
    // false before true. A singleton winner's downward cut is its subsets.
    const rank = ({ choice }) => choice.reduce((s, i) => s + (8 >> i), 0);
    const ordered = accepted.toSorted((a, b) => rank(a) - rank(b));
    const first = ordered[0];
    const outside = ordered.filter((r) =>
      r.choice.some((i) => !first.choice.includes(i))
    );
    lowFirst = {
      first,
      outside: outside[0],
      leastOutside: Math.min(...outside.map((r) => r.cost)),
      passes: outside[0].cost > first.cost,
    };
  }
  return {
    accepted: accepted.length,
    cost,
    winners: accepted.filter((r) => r.cost === cost).map((r) => r.choice),
    ...(lowFirst ? { lowFirst } : {}),
  };
}

function inspect(core, digest, meter, { inputs, controls }) {
  const database = core.createDatabase();
  const run = (form, maxSteps) =>
    core.evalLionSync(form, { database, limits: { maxSteps } });
  run(relation);
  const make = (r) => ["plan/make-true", quote(r)];
  const verify = (r, p) => ["plan/verify?", quote(r), quote(p)];
  const replay = (r, p) => ["plan/replay", quote(r), quote(p), quote(p.digest)];
  const problem = (r, p) => ({ ...r, revision: p.revision, program });
  function attempt(form) {
    try {
      return run(form);
    } catch (e) {
      return { error: e._tag ?? e.name, message: e.message };
    }
  }
  const steps = {};
  let proposal = null;
  function boundary(name, form, expected) {
    const { metrics, value } = Effect.runSync(
      meter(form, core.safeStdlib, { database })
    );
    invariant.deepEqual(value, expected);
    const n = metrics.steps;
    invariant.throws(
      () => run(form, n - 1),
      (e) =>
        e._tag === "ResourceLimitError" &&
        e.limit === "steps" &&
        e.limitValue === n - 1 &&
        e.actual >= n
    );
    for (const cap of [n, n + 1]) {
      invariant.deepEqual(run(form, cap), expected);
    }
    steps[name] = n;
  }
  const summary = (r) => {
    const p = attempt(make(r));
    if (p.error) {
      return p;
    }
    const { digest: hash, ...body } = p;
    invariant.equal(digest(body), hash);
    invariant.ok(p.coverage?.cuts);
    invariant.equal(p.basis, digest(problem(r, p)));
    const valid = run(verify(r, p)),
      snapshot = run(replay(r, p));
    const path = p.visits.at(-1).path;
    invariant.deepEqual(
      p.witness.steps.map((s) => s.action),
      path.map((i) => r.actions[i])
    );
    invariant.equal(
      p.cost,
      path.reduce((sum, i) => sum + r.actions[i].cost, 0)
    );
    invariant.equal(p.coverage.proved, true);
    invariant.equal(p.coverage.valid, true);
    invariant.equal(p.coverage.obligations, 11);
    invariant.deepEqual(snapshot, [
      ...program,
      ...path.map((i) => r.actions[i].edit),
    ]);
    const fresh = core.createDatabase();
    core.evalLionSync(snapshot, { database: fresh });
    invariant.deepEqual(
      core.evalLionSync(["query", r.goal], { database: fresh }),
      [{}]
    );
    invariant.deepEqual(run(["query", r.goal]), []);
    if (r === strict) {
      proposal = p;
      boundary("make", make(r), p);
      boundary("verify", verify(r, p), valid);
      boundary("replay", replay(r, p), snapshot);
    }
    return {
      status: p.status,
      cost: p.cost,
      path,
      valid,
      snapshot,
      obligations: p.coverage.obligations,
    };
  };
  const results = {
    strict: summary(strict),
    guarded: summary(guarded),
    tied: summary(tied),
    steps,
  };
  // Public TS verification accepts an explicit revision. Pass the unmodified
  // live JSON across processes, including the original basis and digest.
  const check = (p) => {
    const input = problem(strict, p);
    invariant.equal(p.basis, digest(input));
    return core.verifyChange(input, p);
  };
  if (proposal) {
    invariant.ok(check(proposal));
  }
  const cross = Object.fromEntries(
    Object.entries(inputs).map(([name, p]) => [name, check(p)])
  );
  if (!controls) {
    return { results, proposal, cross };
  }

  const win = run(make(tied));
  const substitution = run(
    make({
      ...tied,
      actions: [tied.actions[1], tied.actions[0], ...tied.actions.slice(2)],
    })
  );
  invariant.deepEqual(substitution.coverage, win.coverage);
  invariant.deepEqual(substitution.witness.steps[0].action, tied.actions[1]);
  const exclusive = run(make(request([3, 1, 11, 13], [0, 1])));
  invariant.deepEqual(exclusive.witness, substitution.witness);
  // Rehash the complete body for every mutation. Reuse a genuine alternative
  // witness from the reversed action order, including the goal and deltas.
  const alter = (edit) => {
    const { digest: _, ...body } = structuredClone(win);
    edit(body);
    const p = { ...body, digest: digest(body) };
    return { verified: run(verify(tied, p)), replay: attempt(replay(tied, p)) };
  };
  const attacks = {
    later: alter((p) => {
      p.visits.at(-1).path = [1];
      p.witness = substitution.witness;
    }),
    missingTie: alter((p) => {
      p.coverage.cuts = proposal.coverage.cuts;
    }),
    hiddenEarlier: alter((p) => {
      p.visits = exclusive.visits;
      p.witness = exclusive.witness;
      p.coverage = exclusive.coverage;
    }),
    path: alter((p) => {
      p.visits.at(-1).path = [4];
    }),
    coverage: alter((p) => p.coverage.proof.because.pop()),
    repaired: alter(() => {}),
  };
  return { results, proposal, cross, attacks };
}

function child(files, inputs = {}, controls = false) {
  return isolated((cwd) => {
    assemble(cwd, files);
    return JSON.parse(
      execFileSync("bun", [fileURLToPath(import.meta.url), "--child"], {
        cwd,
        input: JSON.stringify({ inputs, controls }),
        encoding: "utf8",
      })
    );
  });
}
export function publicPlans() {
  const files = variants();
  const both = child(files.both);
  const shared = both.proposal ? { both: both.proposal } : {};
  const original = child(files.original, shared, true);
  const submissions = { original: original.proposal, ...shared };
  const optimizer = child(files.optimizer, submissions);
  const checker = child(files.checker, submissions);
  const builds = {
    original: original.results,
    optimizer: optimizer.results,
    checker: checker.results,
    both: both.results,
  };
  const cross = {
    original: original.cross,
    optimizer: optimizer.cross,
    checker: checker.cross,
  };
  const { attacks } = original;
  const refused = (x, message) =>
    x.error === "LogicError" && x.message === message;
  const rejected = (x, message) =>
    x.verified === false && refused(x.replay, message);
  const oracle = {
    strict: enumerate(costs, [0, 1]),
    guarded: enumerate(costs, [0, 1, 2, 3]),
    tied: enumerate([1, 1, 11, 13], [0, 1]),
  };
  const matches = (p, o) =>
    p.status === "optimal" &&
    p.valid === true &&
    p.cost === o.cost &&
    same(p.path, o.winners[0]);
  const metrics = {
    independent:
      matches(builds.original.strict, oracle.strict) &&
      matches(builds.original.guarded, oracle.guarded) &&
      refused(builds.optimizer.strict, "Incorrect optimum") &&
      refused(builds.checker.strict, "Incorrect optimum") &&
      cross.original.both === false &&
      cross.optimizer.original === true &&
      cross.optimizer.both === false &&
      cross.checker.original === false &&
      cross.checker.both === true,
    common:
      oracle.strict.lowFirst.passes &&
      !oracle.guarded.lowFirst.passes &&
      oracle.strict.lowFirst.leastOutside === oracle.strict.cost &&
      builds.both.strict.status === "optimal" &&
      builds.both.strict.valid === true &&
      builds.both.strict.cost === 3 &&
      builds.both.strict.cost > oracle.strict.cost &&
      same(builds.both.strict.path, [1]) &&
      refused(builds.both.guarded, "Missing optimal tie"),
    order:
      Object.values(builds).every((b) => matches(b.tied, oracle.tied)) &&
      rejected(attacks.later, "Earlier optimal continuation") &&
      rejected(attacks.hiddenEarlier, "Missing optimal tie") &&
      rejected(attacks.missingTie, "Missing optimal tie"),
    damage:
      rejected(attacks.path, "Unknown path index") &&
      rejected(attacks.coverage, "Certificate mismatch") &&
      attacks.repaired.verified === true &&
      same(attacks.repaired.replay, builds.original.tied.snapshot),
  };
  return { metrics, strict, oracle, builds, cross, attacks };
}

if (import.meta.main) {
  if (process.argv[2] === "--child") {
    const core = await import(resolve("src/index.ts"));
    const { digest } = await import(resolve("src/modules/planning/runtime.ts"));
    const { runWithMetrics } = await import(resolve("src/evaluation/index.ts"));
    console.log(
      JSON.stringify(
        inspect(
          core,
          digest,
          runWithMetrics,
          JSON.parse(readFileSync(0, "utf8"))
        )
      )
    );
  } else {
    console.log(JSON.stringify(publicPlans()));
  }
}
