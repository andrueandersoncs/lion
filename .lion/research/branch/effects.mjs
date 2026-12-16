import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { compiler } from "./language.mjs";

export const compile = compiler({
  $whenMatch: "$0 === $1 || $0 === $2",
  $whenBoth: "$0 && $1",
  $whenPresent: "$0 ?? $1",
  $whenFlag: "$0",
  $whenNot: "!$0",
  $askAny: "$0 || $1",
});

// In the unbraced match, else must bind to Both. Moving the whole loop
// beneath a shadowed name must preserve the inner binding of take.
const loop = `
  let changes = 0;
  search: for (let i = 0; i < count; i++) {
    try {
      $whenMatch(take(i, 0), take(i, 1), take(i, 2))
        $whenBoth(take(i, 3), take(i, 4)) { changes++; continue search; }
        else { changes += 2; break search; }
      $whenBoth(take(i, 5), take(i, 6)) return $askAny(take(i, 7), answer);
      else $whenFlag((note("late"), take(i, 8))) throw failure;
      changes += 4;
    } finally { note("after " + changes); }
  }
  return done;`;
const local = `const take = read; ${loop}`;
const moved = `const take = () => { throw "capture"; }; { ${local} }`;
const programs = [local, moved].map((body) =>
  runInThisContext(
    compile(`(read,note,count,answer,done,failure) => { ${body} }`)
  )
);

// Independent control flow with explicit braces and no macro expansion.
function reference(take, note, count, answer, done, failure) {
  let changes = 0;
  for (let i = 0; i < count; i++) {
    try {
      if (take(i, 0) === take(i, 1) || take(i, 0) === take(i, 2)) {
        if (take(i, 3) && take(i, 4)) {
          changes++;
          continue;
        }
        changes += 2;
        break;
      }
      if (take(i, 5) && take(i, 6)) {
        return take(i, 7) || answer;
      }
      note("late");
      if (take(i, 8)) {
        throw failure;
      }
      changes += 4;
    } finally {
      note(`after ${changes}`);
    }
  }
  return done;
}
const answer = {},
  operand = {},
  done = {},
  failure = {},
  fault = {};
function observe(run, rows, stop) {
  const trace = [];
  let calls = 0;
  const seen = new Set();
  function take(i, key) {
    trace.push(10 * i + key);
    if (++calls === stop) {
      throw fault;
    }
    // The second request for the same hole can have a different reply.
    if (key === 0 && seen.has(i)) {
      return rows[i][9];
    }
    seen.add(i);
    return rows[i][key];
  }
  try {
    const value = run(
      take,
      (x) => trace.push(x),
      rows.length,
      answer,
      done,
      failure
    );
    return { trace, calls, value, threw: false };
  } catch (value) {
    return { trace, calls, value, threw: true };
  }
}

export function compare(rows, stop) {
  const expected = observe(reference, rows, stop);
  for (const program of programs) {
    const actual = observe(program, rows, stop);
    invariant.deepEqual(actual.trace, expected.trace);
    invariant.equal(actual.threw, expected.threw);
    invariant.equal(actual.value, expected.value);
  }
  if (stop && stop <= expected.calls) {
    invariant(expected.threw);
    invariant.equal(expected.value, fault);
  }
  return expected;
}

export function malformed(x) {
  return {
    unknown: `$whenOther(${x}) skip();`,
    space: `$whenFlag (${x}) skip();`,
    missing: `$whenBoth(${x}) skip();`,
    extra: `$whenFlag(${x}, y) skip();`,
    spread: `$whenBoth(${x}, ...rows) skip();`,
    trailing: `$whenFlag(${x},) skip();`,
    unfinished: `$whenFlag(${x})`,
    dangling: `$whenFlag(${x}) skip(); else run(); else fail();`,
    expression: `return $whenFlag(${x});`,
    nested: `$whenFlag($askAny(${x}, y)) skip();`,
    scope: `$whenNot(${x} || y) skip();`,
    mixedLeft: `$whenPresent(${x} || y, z) skip();`,
    mixedRight: `$whenPresent(${x}, y && z) skip();`,
  };
}

export function effects() {
  const again = [1, 1, 0, true, true];
  const second = [1, 0, 2, true, true, 0, 0, 0, 0, 2];
  const miss = [1, 0, 0, false, false, true, true, false, false, 2];
  const scenarios = {
    continue: [again, second],
    break: [[1, 1, 0, true, false], again],
    return: [second, miss],
    identity: [[1, 0, 0, false, false, true, true, operand, false, 2]],
    throw: [[1, 0, 0, false, false, false, false, false, true, 2]],
    fallthrough: [[1, 0, 0, false, false, true, false, false, false, 2], again],
  };
  const paths = {};
  let injected = 0;
  for (const [key, rows] of Object.entries(scenarios)) {
    const { trace, calls, value, threw } = compare(rows);
    invariant.equal(threw, key === "throw");
    const label =
      { throw: "failure", identity: "operand", return: "answer" }[key] ??
      "done";
    invariant.equal(value, { failure, done, answer, operand }[label]);
    paths[key] = { trace, completion: label };
    for (let at = 1; at <= calls; at++) {
      compare(rows, at);
      injected++;
    }
  }
  const refusals = malformed("x");
  for (const source of Object.values(refusals)) {
    invariant.throws(() => compile(source));
  }
  return {
    programs: programs.length,
    paths,
    injected,
    refusals: Object.keys(refusals),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(effects()));
}
