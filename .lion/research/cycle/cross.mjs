import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { lasso, verifies } from "./evidence.mjs";
import { cases, check, valid } from "./native.mjs";
import { answer } from "./questions.mjs";

export function cross() {
  const seen = new Set(),
    counts = {},
    digest = createHash("sha256");
  let tried = 0,
    yes = 0,
    no = 0,
    may = 0,
    must = 0,
    blocked = 0,
    restored = 0,
    mismatch = 0;
  for (const [id, s, o] of cases()) {
    const key = JSON.stringify([s, o]);
    invariant.ok(!seen.has(key));
    seen.add(key);
    const result = check(s, o);
    const own = answer(s, o);
    const progress = own.progress;
    const sample = JSON.stringify({ id, result, own });
    digest.update(sample);
    invariant.equal(progress.holds, result.holds, sample);
    invariant.equal(progress.holds, result.proved, sample);
    invariant.ok(own.must.every((x) => own.may.includes(x)));
    tried += progress.tried;
    const name = id.slice(1).join("/");
    counts[name] ??= { positive: 0, negative: 0 };
    if (own.may.includes(0)) {
      may++;
    }
    if (own.must.includes(0)) {
      must++;
    }
    if (
      progress.holds &&
      !own.must.includes(0) &&
      id[2] === "none" &&
      !o.stuttering
    ) {
      blocked++;
    }
    if (result.holds) {
      invariant.ok(valid(result), sample);
      invariant.ok(verifies(s, o, result), sample);
      invariant.ok(!verifies(s, o, { ...result, holds: false }));
      invariant.ok(!verifies(s, { ...o, stuttering: !o.stuttering }, result));
      counts[name].positive++;
      yes++;
    } else {
      invariant.ok(lasso(s, o, result.counterexample), sample);
      invariant.ok(lasso(s, o, progress.counterexample), sample);
      if (
        JSON.stringify(result.counterexample.cycle) !==
        JSON.stringify(progress.counterexample.cycle)
      ) {
        mismatch++;
      }
      for (const trace of [result.counterexample, progress.counterexample]) {
        const bad = { ...trace, cycleActions: trace.cycleActions.slice(1) };
        invariant.ok(!lasso(s, o, bad));
        invariant.ok(!lasso({ ...s, qIndices: [trace.cycle[0]] }, o, trace));
        invariant.ok(lasso(s, o, trace));
        restored++;
      }
      counts[name].negative++;
      no++;
    }
  }
  invariant.equal(seen.size, 4374);
  return {
    cases: seen.size,
    yes,
    no,
    may,
    must,
    blocked,
    restored,
    mismatch,
    tried,
    counts,
    digest: digest.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(cross()));
}
