import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { direct, special } from "./execute.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const binary = ["===", "!==", "<", ">", "<=", ">=", "in", "instanceof"];
const logical = ["&&", "||", "??"];
const ordinal = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))
);
function trees(depth) {
  if (!depth) {
    return ordinal;
  }
  const child = trees(depth - 1);
  const op = Arbitrary.schema(Schema.Literals([...logical, ...binary]));
  return Arbitrary.flatMap(op, (key) =>
    logical.includes(key)
      ? Arbitrary.all([Arbitrary.Constant(key), child, child, child])
      : Arbitrary.all([Arbitrary.Constant(key), child, child])
  );
}
const values = [
  null,
  undefined,
  false,
  true,
  -0,
  0,
  0n,
  Number.NaN,
  "",
  Symbol("reply"),
  {},
  {},
];
function observed(run, read) {
  const trace = [];
  try {
    const result = run((i) => {
      trace.push(i);
      return read(i, trace.length);
    });
    return { trace, result, threw: false };
  } catch (result) {
    return { trace, result, threw: true };
  }
}
it.prop(
  "nested decisions preserve effects, mutable reply position, result identity and abrupt completion",
  { term: trees(3), offset: ordinal, fail: ordinal },
  ({ term, offset, fail }) => {
    const run = special(term);
    const error = new Error("stopped");
    for (const at of [-1, 1, fail + 1]) {
      const take = (i, n) => {
        if (n === at) {
          throw error;
        }
        return values[(i + n + offset) % values.length];
      };
      const a = observed((read) => direct(term, read), take);
      const b = observed(run, take);
      expect(a.trace).toEqual(b.trace);
      expect(a.threw).toBe(b.threw);
      if (a.threw && a.result !== error) {
        // Fresh language exceptions differ by identity and host stack.
        expect(a.result.name).toBe("TypeError");
        expect(b.result.name).toBe("TypeError");
      } else {
        expect(a.result).toBe(b.result);
      }
      if (at === 1) {
        expect(a.result).toBe(error);
      }
    }
  },
  options
);

it.prop(
  "a variadic request keeps its exact last reply or skips all further calls",
  {
    op: Schema.Literals(logical),
    prefix: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(30)),
    miss: Schema.Boolean,
  },
  ({ op, prefix, miss }) => {
    const empty = miss ? null : undefined;
    const xs = prefix.map((bit) =>
      op === "&&" ? true : bit ? null : undefined
    );
    xs.push(op === "&&" ? true : empty);
    const token = {};
    const decisive = op === "||" ? token : -0;
    const term = [op, ...xs.keys(), xs.length];
    for (const run of [(read) => direct(term, read), special(term)]) {
      for (const last of [empty, Number.NaN, token]) {
        const observedLast = observed(run, (i) =>
          i === xs.length ? last : xs[i]
        );
        expect(observedLast.trace).toEqual(term.slice(1));
        expect(observedLast.result).toBe(last);
        expect(observedLast.threw).toBe(false);
      }
      const stop = observed(run, (i) => (i === 0 ? decisive : undefined));
      expect(stop.trace).toEqual([0]);
      expect(stop.result).toBe(decisive);
    }
  },
  options
);

it.prop(
  "comparison coercions come after both reads and stop at the first thrown conversion",
  {
    op: Schema.Literals(["<", "<=", ">", ">=", "===", "!=="]),
    stage: Schema.Literals(["left", "right", "ok"]),
    a: Schema.Int,
    b: Schema.Int,
  },
  ({ op, stage, a, b }) => {
    const term = [op, 0, 1];
    const strict = op === "===" || op === "!==";
    const expected = {
      "<": a < b,
      "<=": a <= b,
      ">": a > b,
      ">=": a >= b,
      "===": false,
      "!==": true,
    }[op];
    for (const run of [(read) => direct(term, read), special(term)]) {
      const events = [];
      const fault = {};
      const apply = (i) => {
        events.push(i);
        const label = i === 0 ? "left" : "right";
        return {
          [Symbol.toPrimitive](hint) {
            events.push([label, hint]);
            if (stage === label) {
              throw fault;
            }
            return i ? b : a;
          },
        };
      };
      const sample = observed(run, apply);
      const order = [0, 1];
      if (!strict) {
        order.push(["left", "number"]);
        if (stage !== "left") {
          order.push(["right", "number"]);
        }
      }
      expect(events).toEqual(order);
      const throws = !strict && stage !== "ok";
      expect(sample.threw).toBe(throws);
      expect(sample.result).toBe(throws ? fault : expected);
    }
  },
  options
);

it.prop(
  "in and instanceof observe proxy hooks after operand reads and preserve hook failures",
  {
    op: Schema.Literals(["in", "instanceof"]),
    answer: Schema.Boolean,
    fail: Schema.Boolean,
    slot: ordinal,
  },
  ({ op, answer, fail, slot }) => {
    const term = [op, slot, slot + 1];
    for (const run of [(read) => direct(term, read), special(term)]) {
      const events = [];
      const event = (x) => {
        events.push(x);
      };
      const left = {
        [Symbol.toPrimitive](hint) {
          event(hint);
          return "key";
        },
      };
      const error = {};
      const reply = () => {
        if (fail) {
          throw error;
        }
        return answer;
      };
      const right = new Proxy(
        {},
        {
          has(_, key) {
            event(key);
            return reply();
          },
          get(_, key) {
            event(key);
            return function check(x) {
              event(this === right && x === left);
              return reply();
            };
          },
        }
      );
      const actual = observed(run, (i) => {
        event(i);
        return i === slot ? left : right;
      });
      expect(events).toEqual([
        slot,
        slot + 1,
        ...(op === "in" ? ["string", "key"] : [Symbol.hasInstance, true]),
      ]);
      expect(actual.threw).toBe(fail);
      expect(actual.result).toBe(fail ? error : answer);
    }
  },
  options
);

it.prop(
  "malformed and cyclic terms fail before a read, even in a skipped continuation",
  {
    op: Schema.Literals(binary),
    skip: Schema.Literals(logical),
    slot: ordinal,
    unknown: Schema.Literals([
      "toString",
      "__proto__",
      "constructor",
      "|| false ||",
      "+",
      "==",
    ]),
  },
  ({ op, skip, slot, unknown }) => {
    const cycle = [skip, slot];
    cycle.push(cycle);
    const sparse = [op, slot];
    sparse.length = 3;
    const invalid = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      null,
      undefined,
      false,
      "0",
      [],
      [skip, 0],
      [op, 0, 1, 2],
      [unknown, 0, 1],
      [{}, 0, 1],
      cycle,
      sparse,
    ];
    for (const wrong of invalid) {
      const term = [skip, slot, wrong];
      let reads = 0;
      expect(() => direct(term, () => reads++)).toThrow(TypeError);
      expect(() => special(term)).toThrow(TypeError);
      expect(reads).toBe(0);
    }
  },
  options
);

it.prop(
  "validation snapshots shared subterms and preserves every signed zero occurrence",
  { slot: ordinal },
  ({ slot }) => {
    for (const interpreted of [true, false]) {
      const pair = ["??", -0, slot];
      const term = ["&&", pair, pair];
      const run = interpreted ? (read) => direct(term, read) : special(term);
      const check = observed(run, (i) => {
        pair[2] = slot + 1;
        return Object.is(i, -0) ? undefined : true;
      });
      expect(check.trace).toStrictEqual([-0, slot, -0, slot]);
      expect(check.result).toBe(true);
    }
  },
  options
);
