import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { compileGround } from "../signed/ground.mjs";
import { native, programs } from "../signed/native.mjs";
import { optimal, scalar } from "../signed/oracle.mjs";
import { check } from "./check.mjs";
import { exhaustive } from "./exhaust.mjs";
import { answer, changes, instantiate, price } from "./observe.mjs";
import { solve } from "./rank.mjs";

// The raw JSON oracle builds a fresh DB for each request.
// Independently translate the exact source of each observation.
export function ground(input) {
  const { basis, requested, either } = compileGround(input);
  const p = instantiate(basis, 0);
  const t = solve(p);
  invariant.ok(check(p, t));
  return price(t, requested) <= p.length ||
    (either && price(t, -1 - requested) <= p.length)
    ? [{}]
    : [];
}
function stages(program, table) {
  // Independent scalar recurrence. Empty facts are empty-body rules.
  // W is the entire set constructible against the current lower set.
  const n = program.length;
  const step = (a, b) =>
    program.map((r) =>
      r.some((c) => c.every((l) => (l < 0 ? !b[-1 - l] : a[l])))
    );
  let lower = program.map(() => false);
  for (let d = 0; d <= n; d++) {
    let possible = program.map(() => false);
    for (let j = 0; j < n; j++) {
      possible = step(possible, lower);
    }
    invariant.deepEqual(
      table.map((row) => row[0] <= d),
      lower
    );
    invariant.deepEqual(
      table.map((row) => row[1] > d),
      possible
    );
    if (d === n) {
      invariant.deepEqual(step(lower, possible), lower);
    }
    lower = step(lower, possible);
  }
  return n + 1;
}
export function queries() {
  const { rows, issues, counts } = native();
  invariant.deepEqual(issues, []);
  const digest = createHash("sha256");
  let seen = 0;
  for (const { program, expected } of programs(rows)) {
    const found = ground(program);
    invariant.deepEqual(found, expected);
    digest.update(JSON.stringify([program, found]));
    seen++;
  }
  const all = [],
    families = new Map();
  let levels = 0,
    blocked = 0,
    alternatives = 0,
    maxHeight = 0;
  for (const { program, world, signs, excluded } of rows) {
    const p = instantiate(program, world);
    const { evidence, answers } = answer(p);
    all.push(p);
    levels += stages(p, evidence);
    invariant.deepEqual(
      answers.map((x) => x.sign),
      scalar(program, world)
    );
    invariant.deepEqual(
      answers.map((x) => x.sign),
      signs
    );
    invariant.deepEqual(
      answers.map((x) => x.sign !== 0),
      excluded
    );
    invariant.ok(
      check(
        p,
        evidence.map(([a, b, h]) => [a, b, 5 * h + 3])
      )
    );
    for (const [i, [a, b, h]] of evidence.entries()) {
      invariant.ok(Math.max(a, b) === p.length + 1);
      maxHeight = Math.max(maxHeight, h);
      const x = answers[i];
      if (x.sign === 1) {
        invariant.ok(x.supports.length > 0);
        alternatives += Number(x.supports.length > 1);
        for (const j of x.supports) {
          invariant.ok(p[i][j].every((y) => price(evidence, y) < a));
        }
      }
      if (x.sign === -1) {
        invariant.equal(x.blocked.length, p[i].length);
        for (const [j, index] of x.blocked.entries()) {
          invariant.ok(index >= 0 && price(evidence, -1 - p[i][j][index]) <= b);
          blocked++;
        }
      }
    }
    if (!families.has(program)) {
      families.set(program, []);
    }
    const tables = families.get(program);
    invariant.equal(world, tables.length);
    tables.push(evidence);
  }
  let edits = 0,
    tied = 0,
    impossible = 0,
    conflicts = 0;
  for (const [program, tables] of families) {
    const masks = [0, 1, 2, 3];
    for (let i = 1; i < 16; i++) {
      const worlds = masks.filter((w) => i & (1 << w));
      for (const goal of [0, -1, 1, -2]) {
        const actual = changes(tables, worlds, goal);
        invariant.deepEqual(
          actual,
          optimal(
            program,
            worlds,
            goal < 0 ? -1 - goal : goal,
            goal < 0 ? -1 : 1
          )
        );
        if (!actual.length) {
          impossible++;
          conflicts += Number(
            worlds.every((w) => changes(tables, [w], goal).length > 0)
          );
        }
        tied += Number(actual.length > 1);
        edits++;
      }
    }
  }
  return {
    seen,
    digest: digest.digest("hex"),
    counts,
    programs: all.length,
    unique: new Set(all.map((p) => JSON.stringify(p))).size,
    levels,
    blocked,
    alternatives,
    maxHeight,
    edits,
    tied,
    impossible,
    conflicts,
    exact: exhaustive(all),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(queries()));
}
