import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { check, programs, suspended } from "./engine.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const values = [
  0,
  -0,
  1,
  "",
  "x",
  null,
  undefined,
  Number.NaN,
  false,
  true,
  {},
];
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: values.length - 1 })
);
const slot = (i) => JSON.stringify(["read", i]);

const {
  rules: [outer, distributed, swapped, match, less],
} = programs({
  $askOuter: "!($0 ? $1 : $2)",
  $askDistributed: "$0 ? !$1 : !$2",
  $askSwapped: "$0 ? !$2 : !$1",
  $whenMatch: "$0 === $1 || $0 === $2",
  $askLess: "$0 < $1",
});

it.prop(
  "negating the selected value and negating each branch share one machine while each caller still supplies its own operands",
  { i: index, x: index, y: index },
  ({ i, x, y }) => {
    expect(outer.root).toBe(distributed.root);
    expect(outer.root).toBe(swapped.root);
    const args = [values[i], values[x], values[y]];
    const k = args[0] ? 1 : 2;
    for (const rule of [outer, distributed, swapped]) {
      const selected = rule === swapped ? 3 - k : k;
      const reads = [];
      const events = [];
      const read = (pos) => {
        reads.push(pos);
        return args[pos];
      };
      const result = rule.quotient(read, null, null, (e) => events.push(e));
      expect(result).toBe(!args[selected]);
      expect(result).toBe(rule.direct((pos) => args[pos]));
      expect(reads).toEqual([0, selected]);
      expect(events).toEqual([slot(0), "?", slot(k), "!", "value"]);
    }
  },
  options
);

const { rules: logical } = programs({
  $askBoth: "$0 && $1",
  $askEither: "$0 || $1",
  $askFallback: "$0 ?? $1",
});
it.prop(
  "short circuits return the original operand by identity and suspension precedes any further read",
  { x: index, y: index, pause: Schema.Boolean },
  ({ x, y, pause }) => {
    const left = values[x];
    const right = values[y];
    const takeRight = [
      Boolean(left),
      !left,
      left === null || left === undefined,
    ];
    for (const [i, rule] of logical.entries()) {
      const op = ["&&", "||", "??"][i];
      const reads = [];
      const events = [];
      const read = (s) => {
        reads.push(s);
        return s ? right : left;
      };
      const result = rule.quotient(read, null, null, (e) => {
        events.push(e);
        return pause && e === op ? suspended : undefined;
      });
      const more = !pause && takeRight[i];
      expect(reads).toEqual(more ? [0, 1] : [0]);
      expect(result).toBe(pause ? suspended : more ? right : left);
      expect(events).toEqual([
        slot(0),
        op,
        ...(more ? [slot(1)] : []),
        pause ? "suspended" : "value",
      ]);
    }
  },
  options
);

it.prop(
  "a repeated argument can change or throw and only the selected exit runs",
  { hit: Schema.Boolean, stop: Schema.Literals([0, 1, 2, 3, 4]) },
  ({ hit, stop }) => {
    const fault = {};
    const expected = [0, 1, 0, 2];
    const order = [
      slot(0),
      slot(1),
      "===",
      "||",
      slot(2),
      slot(3),
      "===",
      "if",
    ];
    const exit = Number(hit);
    for (const evaluate of [match.direct, match.original, match.quotient]) {
      const reads = [];
      const events = [];
      const exits = [];
      const read = (i) => {
        reads.push(i);
        if (reads.length === stop) {
          throw fault;
        }
        return [0, 1, 2, hit ? 2 : 3][reads.length - 1];
      };
      let actual;
      try {
        actual = evaluate(
          read,
          () => exits.push(1),
          () => exits.push(0),
          (e) => events.push(e)
        );
      } catch (error) {
        actual = error;
      }
      expect(actual).toBe(stop ? fault : 1);
      expect(exits).toEqual(stop ? [] : [exit]);
      expect(reads).toEqual(expected.slice(0, stop || 4));
      if (evaluate !== match.direct) {
        expect(events).toEqual(
          stop
            ? [
                ...order.slice(0, order.indexOf(slot(stop - 1)) + 1),
                "exception",
              ]
            : [...order, JSON.stringify(["exit", exit])]
        );
      }
    }
  },
  options
);

it.prop(
  "relational operators read both operands before coercing them from left to right, even on failure",
  { left: Schema.Int, right: Schema.Int, stop: Schema.Literals([0, 1, 2]) },
  ({ left, right, stop }) => {
    const fault = {};
    for (const evaluate of [less.direct, less.original, less.quotient]) {
      const history = [];
      const read = (i) => {
        history.push(i);
        return {
          [Symbol.toPrimitive]() {
            history.push(`coerce ${i}`);
            if (stop === i + 1) {
              throw fault;
            }
            return i ? right : left;
          },
        };
      };
      let result;
      try {
        result = evaluate(read);
      } catch (error) {
        result = error;
      }
      expect(result).toBe(stop ? fault : left < right);
      expect(history).toEqual([
        0,
        1,
        "coerce 0",
        ...(stop === 1 ? [] : ["coerce 1"]),
      ]);
    }
  },
  options
);

it.prop(
  "every reached input and exit is challenged even when two definitions differ only by grouping",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 })) },
  ({ n }) => {
    const result = check({
      $askDirect: "$0",
      $askGroup: `${"(".repeat(n)}$0${")".repeat(n)}`,
      $whenDirect: "$0",
    });
    expect(result.roots).toBe(2);
    expect(result.observed).toBe(3 * 15);
    expect(result.arms).toBe(15);
    expect(result.injected).toBe(result.observed + result.arms);
  },
  { arbitrary: { runs: 10 } }
);
