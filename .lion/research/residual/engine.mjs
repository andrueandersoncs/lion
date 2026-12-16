import invariant from "node:assert/strict";
import { operation } from "../branch/language.mjs";
import { minimize } from "./machine.mjs";
import { collect, requests } from "./terms.mjs";

const binary = {
  "===": (x, y) => x === y,
  "!==": (x, y) => x !== y,
  "<": (x, y) => x < y,
  ">": (x, y) => x > y,
  "<=": (x, y) => x <= y,
  ">=": (x, y) => x >= y,
  in: (x, y) => x in y,
  instanceof: (x, y) => x instanceof y,
};
export const suspended = Symbol("suspended");

// The graph owns control. Each invocation owns its stack and local argument
// positions. An observer may stop before a request, even before an operator.
function executor(rows, start, slots) {
  return (read, yes, no, observe) => {
    const stack = [];
    let pc = start;
    let failure;
    for (;;) {
      const [op, ...edges] = rows[pc];
      if (observe?.(op) === suspended && edges.length) {
        pc = edges.at(-1);
        continue;
      }
      if (op === "exception") {
        throw failure;
      }
      if (op === "suspended") {
        return suspended;
      }
      if (op === "value") {
        invariant.equal(stack.length, 1);
        return stack[0];
      }
      const [action, slot] = op.startsWith("[") ? JSON.parse(op) : [op];
      if (action === "exit") {
        invariant.equal(stack.length, 0);
        return slot ? yes() : no();
      }
      let reply = 0;
      try {
        if (action === "read") {
          stack.push(read(slots[slot]));
        } else if (op === "!") {
          stack.push(!stack.pop());
        } else if (op === "if" || op === "?") {
          reply = Number(Boolean(stack.pop()));
        } else if (op === "&&" || op === "||" || op === "??") {
          const x = stack.at(-1);
          const test = op === "??" ? x !== null && x !== undefined : Boolean(x);
          reply = Number(test);
          if (test === (op === "&&")) {
            stack.pop();
          }
        } else {
          const y = stack.pop();
          const x = stack.pop();
          stack.push(binary[op](x, y));
        }
      } catch (error) {
        failure = error;
        reply = edges.length - 2;
      }
      pc = edges[reply];
    }
  };
}

export function programs(library) {
  const items = Object.entries(library).map(([name, body]) => {
    const direct = operation(name, body);
    // A single hole has no expression offer. An enclosing if gives us its
    // tree as well, with exits removed for questions.
    const [{ options }] = collect({
      "rule.ts": `if (${body}) yes(); else no();`,
    });
    const first = options[0];
    const guard = name.startsWith("$when");
    const item = guard ? first : { ...first, guard, exits: [] };
    const slots = item.args.map((s) => {
      invariant.match(s, /^\$\d+$/);
      return Number(s.slice(1));
    });
    return { ...item, name, slots, direct };
  });
  const { rows, entries } = requests(items, "slots");
  const { classes, states } = minimize(rows);
  const rules = items.map(({ name, slots, direct }, i) => ({
    name,
    direct,
    root: classes[entries[i]],
    original: executor(rows, entries[i], slots),
    quotient: executor(states, classes[entries[i]], slots),
  }));
  return { rules, rows: rows.length, states: states.length };
}

const fault = {};
const arms = [{}, {}];
function run(evaluate, input, stop) {
  const calls = [];
  const events = [];
  function take(index) {
    calls.push(index);
    if (calls.length === stop) {
      throw fault;
    }
    return typeof index === "number"
      ? input(index, calls.length - 1)
      : arms[Number(index)];
  }
  try {
    const result = evaluate(
      take,
      () => take(true),
      () => take(false),
      (op) => events.push(op)
    );
    return { calls, events, result, threw: false };
  } catch (result) {
    return { calls, events, result, threw: true };
  }
}

function compare({ direct, original, quotient }, input, stop) {
  const expected = run(direct, input, stop);
  const a = run(original, input, stop);
  const b = run(quotient, input, stop);
  invariant.deepEqual(a.events, b.events);
  if (stop) {
    invariant.equal(expected.result, fault);
    invariant.equal(expected.calls.length, stop);
  }
  for (const actual of [a, b]) {
    invariant.deepEqual(actual.calls, expected.calls);
    invariant.equal(actual.threw, expected.threw);
    if (expected.threw && expected.result instanceof TypeError) {
      invariant(actual.result instanceof TypeError);
    } else {
      invariant.equal(actual.result, expected.result);
    }
    if (actual.threw && typeof actual.calls.at(-1) === "number") {
      invariant.equal(actual.events.at(-1), "exception");
    }
  }
  return expected;
}

// Fixed inputs include raw operand identity, both directions of short
// circuiting, valid and invalid operator domains, and changing reads.
export function check(library) {
  const { rules, rows, states } = programs(library);
  const values = [
    false,
    true,
    null,
    undefined,
    0,
    -0,
    "",
    "x",
    Number.NaN,
    { x: 1 },
  ];
  const inputs = [
    ...values.map((x) => () => x),
    (slot) => slot,
    (slot) => -slot,
    (_, k) => k,
    (_, k) => (k % 2 ? values.at(-1) : "x"),
    (_, k) => (k % 2 ? Object : values.at(-1)),
  ];
  const stats = {
    templates: rules.length,
    rows,
    states,
    roots: new Set(rules.map((x) => x.root)).size,
    observed: 0,
    injected: 0,
    operatorErrors: 0,
    repeated: 0,
    arms: 0,
  };
  for (const rule of rules) {
    for (const input of inputs) {
      const { calls, threw } = compare(rule, input);
      stats.observed++;
      stats.operatorErrors += Number(threw);
      stats.repeated += Number(new Set(calls).size < calls.length);
      stats.arms += Number(typeof calls.at(-1) === "boolean");
      for (let stop = 1; stop <= calls.length; stop++) {
        compare(rule, input, stop);
        stats.injected++;
      }
    }
  }
  return stats;
}
