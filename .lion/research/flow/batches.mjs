import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
// Execute the actual generated loops with effectful take and send operations.
// Compilation inputs here are the three internal variants and a fixed guard mutant.
import ts from "typescript";
import { batch } from "./generate.mjs";

function build(name, strict = false) {
  const body = batch(name, "take(vars)");
  const source = `(function* step(BATCH,take,afterBlock,answers,batches,Effect) {
  ${strict ? body.replace(">= BATCH", "> BATCH") : body}
})`;
  const code = ts.transpileModule(source.slice(1, -1), {
    compilerOptions: { target: ts.ScriptTarget.ESNext },
  }).outputText;
  invariant.match(code, /function\* step/);
  return runInThisContext(`(${code})`);
}
const streams = [build("res"), build("matchedRes")],
  groups = build(),
  wrong = build("res", true);
const producer = new Error("producer"),
  consumer = new Error("consumer");
function execute(fn, cap, inputs, failAt) {
  const events = [],
    sent = [];
  function take(i) {
    events.push(["take", i]);
    return inputs[i] === null ? { error: producer } : { rows: inputs[i] };
  }
  function* send(ys) {
    events.push(["send", ys]);
    sent.push(ys);
    if (sent.length === failAt) {
      throw consumer;
    }
    yield ys;
  }
  const Effect = {
    fail(e) {
      throw e;
    },
  };
  try {
    for (const _ of fn(
      cap,
      take,
      send,
      inputs.map((_, i) => i),
      inputs,
      Effect
    )) {
    }
  } catch (e) {
    if (e !== producer && e !== consumer) {
      throw e;
    }
    events.push(["error", e.message]);
  }
  return events;
}

// Independent description by maximal slices of the flattened prefix.
// Failures are compared before either the next read or the final flush.
function expected(cap, inputs, failAt, precomputed) {
  const events = [];
  let sent = 0,
    rest = [];
  function output(xs) {
    events.push(["send", xs]);
    sent++;
    if (sent === failAt) {
      events.push(["error", "consumer"]);
      return true;
    }
    return false;
  }
  for (const [i, xs] of inputs.entries()) {
    if (!precomputed) {
      events.push(["take", i]);
    }
    if (xs === null) {
      events.push(["error", "producer"]);
      return events;
    }
    const rows = rest.concat(xs);
    let i0 = 0;
    for (; i0 + cap <= rows.length; i0 += cap) {
      if (output(rows.slice(i0, i0 + cap))) {
        return events;
      }
    }
    rest = rows.slice(i0);
  }
  output(rest);
  return events;
}
export function check(cap, inputs, failAt) {
  invariant.ok(Number.isSafeInteger(cap) && cap > 0);
  const want = expected(cap, inputs, failAt, false);
  for (const fn of streams) {
    invariant.deepEqual(execute(fn, cap, inputs, failAt), want);
  }
  if (!inputs.includes(null)) {
    invariant.deepEqual(
      execute(groups, cap, inputs, failAt),
      expected(cap, inputs, failAt, true)
    );
  }
  return want;
}
export function boundaries() {
  const cases = [];
  for (const n of [0, 1, 511, 512, 513, 1023, 1024, 1025]) {
    const rows = Array.from({ length: n }, (_, i) => i % 13);
    const split = [rows.slice(0, 257), [], rows.slice(257)];
    const partial = check(512, [...split, null, [42]], 0);
    const success = check(512, split, 0);
    const sent = (events) =>
      events.filter(([x]) => x === "send").map(([, ys]) => ys.length);
    const whole = Array.from({ length: Math.floor(n / 512) }, () => 512);
    invariant.deepEqual(sent(partial), whole);
    invariant.deepEqual(sent(success), [...whole, n % 512]);
    check(512, split, 1);
    check(512, [...split, null], 2);
    const fault = execute(wrong, 512, split, 0);
    invariant.equal(
      JSON.stringify(fault) !== JSON.stringify(success),
      n >= 512
    );
    cases.push({ n, partial: sent(partial), success: sent(success) });
  }
  return cases;
}
if (import.meta.main) {
  console.log(JSON.stringify(boundaries()));
}
