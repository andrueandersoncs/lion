import invariant from "node:assert/strict";
import { direct, special } from "./execute.mjs";

// Expected traces are independent of both evaluators. Numbers denote
// requests and strings denote observable work triggered by an operator.
export function trials() {
  const traces = {};
  const token = Object.freeze({});
  const fault = new Error("abrupt");
  function check(label, term, inputs, expected, value) {
    for (const run of [(read) => direct(term, read), special(term)]) {
      const events = [];
      const replies = inputs(events);
      let result,
        threw = false;
      try {
        result = run((i) => {
          events.push(i);
          const reply = replies[i];
          if (reply === fault) {
            throw fault;
          }
          return reply;
        });
      } catch (error) {
        result = error;
        threw = true;
      }
      invariant.deepEqual(events, expected, label);
      invariant.equal(result, value, label);
      invariant.equal(threw, value === fault, label);
      traces[label] = {
        // JSON would silently collapse -0 into +0.
        events: events.map((x) => (Object.is(x, -0) ? "read(-0)" : x)),
        completion: threw
          ? "throw"
          : result === token
            ? "identity"
            : String(result),
      };
    }
  }
  check("negativeZero", -0, () => [0], [-0], 0);
  check("false", ["??", 0, 1], () => [false, fault], [0], false);
  check("missing", ["??", 0, 1], () => [null, undefined], [0, 1], undefined);
  check("nan", ["&&", 0, 1], () => [Number.NaN, fault], [0], Number.NaN);
  check("object", ["||", 0, 1], () => [token, fault], [0], token);
  check(
    "nested",
    ["||", ["&&", 0, 1], ["??", 2, 3]],
    () => [0, fault, null, token],
    [0, 2, 3],
    token
  );
  check(
    "abrupt",
    ["&&", ["!==", 0, 1], 2, 3],
    () => [0, null, fault, token],
    [0, 1, 2],
    fault
  );
  check("identity", ["===", 0, 1], () => [token, token], [0, 1], true);
  check(
    "repeated",
    ["&&", 0, 0, 0],
    () => {
      let count = 0;
      return {
        get 0() {
          return ++count !== 2;
        },
      };
    },
    [0, 0],
    false
  );
  for (const op of ["<", "<=", ">", ">="]) {
    check(
      op,
      [op, 0, 1],
      (events) =>
        [1, 2].map((n) => ({
          [Symbol.toPrimitive](hint) {
            events.push(`${hint}:${n}`);
            return n;
          },
        })),
      [0, 1, "number:1", "number:2"],
      op === "<" || op === "<="
    );
  }
  check(
    "in",
    ["in", 0, 1],
    (events) => [
      {
        [Symbol.toPrimitive](hint) {
          events.push(hint);
          return "x";
        },
      },
      new Proxy(
        {},
        {
          has(_, key) {
            events.push(key);
            return true;
          },
        }
      ),
    ],
    [0, 1, "string", "x"],
    true
  );
  check(
    "instanceof",
    ["instanceof", 0, 1],
    (events) => [
      token,
      new Proxy(
        {},
        {
          get(_, key) {
            invariant.equal(key, Symbol.hasInstance);
            events.push("hasInstance");
            return (x) => {
              invariant.equal(x, token);
              events.push("call");
              throw fault;
            };
          },
        }
      ),
    ],
    [0, 1, "hasInstance", "call"],
    fault
  );
  const cases = Object.keys(traces).length;
  return { cases, executions: 2 * cases, traces };
}

if (import.meta.main) {
  console.log(JSON.stringify(trials()));
}
