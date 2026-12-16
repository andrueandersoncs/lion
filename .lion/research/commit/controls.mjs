import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { runInThisContext } from "node:vm";
import { commit, render } from "./law.mjs";

// Each entry supplies a miss and a hit for the host comparison.
const guards = {
  truth: [[0], [1]],
  "!": [[1], [0]],
  "===": [
    [0, false],
    [0, 0],
  ],
  "!==": [
    [0, 0],
    [0, false],
  ],
  ">": [
    [1, 1],
    [2, 1],
  ],
  "<": [
    [1, 1],
    [1, 2],
  ],
  ">=": [
    [0, 1],
    [1, 1],
  ],
  "<=": [
    [1, 0],
    [1, 1],
  ],
};
const ends = [
  "undefined",
  "false",
  "true",
  "null",
  "[]",
  "return",
  "throw",
  "continue",
  "break",
  "void",
];
export const rules = Object.keys(guards).flatMap((test) =>
  ends.map((exit) => ({ test, exit }))
);
const payload = (exit) => exit === "return" || exit === "throw";
export const width = (rule) =>
  guards[rule.test][0].length + Number(payload(rule.exit));

// An independent expansion into native JS. Only fixed operators and decimal
// slot numbers enter the program text. Values always arrive through callbacks.
function host({ test, exit }, args) {
  invariant.ok(
    typeof test === "string" &&
      Object.hasOwn(guards, test) &&
      ends.includes(exit)
  );
  let i = 0,
    code = "";
  while (i < args.length) {
    const x = args[i++];
    const condition =
      test === "truth"
        ? x
        : test === "!"
          ? `!${x}`
          : [x, test, args[i++]].join(" ");
    let end = `return ${exit}`;
    if (payload(exit)) {
      end = `${exit} ${args[i++]}`;
    } else if (exit === "void") {
      end = "return";
    } else if (exit === "break" || exit === "continue") {
      end = exit;
    }
    code += `if (${condition}) ${end};\n`;
  }
  return code;
}
const cache = new Map();
function program(code) {
  if (!cache.has(code)) {
    // A continue enters the for-update. A break skips it. All exits run finally.
    cache.set(
      code,
      runInThisContext(`(read,next,leave,skip,stop)=>{
      let advanced=false;
      for(; !advanced; advanced=true) {
        try { ${code}
          return next();
        } finally { leave(); }
      }
      return advanced ? skip : stop;
    }`)
    );
  }
  return cache.get(code);
}
const set = Symbol("set"),
  get = Symbol("get"),
  again = Symbol("again"),
  coerce = Symbol("coerce");
const skip = {},
  stop = {},
  fault = {},
  exhausted = { kind: "next" };
function observe(execute, cells, at) {
  const trace = [];
  let bit = false;
  function read(i) {
    trace.push(i);
    if (i === at) {
      throw fault;
    }
    const x = cells[i];
    if (x === set) {
      bit = true;
      return false;
    }
    if (x === get) {
      return bit;
    }
    if (x === again) {
      bit = !bit;
      return !bit;
    }
    if (x === coerce) {
      return {
        valueOf() {
          trace.push(`coerce ${i}`);
          return i;
        },
      };
    }
    return x;
  }
  const next = () => {
    trace.push("next");
    if (at === cells.length) {
      throw fault;
    }
    return exhausted;
  };
  const leave = () => trace.push("finally");
  try {
    return { trace, out: execute(read, next, leave) };
  } catch (error) {
    if (error !== fault) {
      throw error;
    }
    return { trace, out: { kind: "fault" } };
  }
}
function native(code) {
  const fn = program(code);
  return (read, next, leave) => {
    try {
      const value = fn(read, next, leave, skip, stop);
      if (value === exhausted) {
        return value;
      }
      if (value === skip || value === stop) {
        return {
          kind: value === skip ? "continue" : "break",
          value: undefined,
        };
      }
      return { kind: "return", value };
    } catch (value) {
      if (value === fault) {
        throw value;
      }
      return { kind: "throw", value };
    }
  };
}
const execute = (rule, values, at, engine) =>
  observe(
    (read, next, leave) => {
      try {
        return engine(rule, read, values.length, next);
      } finally {
        leave();
      }
    },
    values,
    at
  );
export function compare(rule, values, at = -1, engine = commit) {
  const args = values.map((_, i) => `read(${i})`);
  const expected = observe(native(host(rule, args)), values, at);
  const printed = observe(native(render(rule, args, "  ")), values, at);
  invariant.deepEqual(printed, expected);
  const computed = execute(rule, values, at, engine);
  invariant.deepEqual(computed, expected);
  if (payload(rule.exit)) {
    invariant.equal(computed.out.value, expected.out.value);
    invariant.equal(printed.out.value, expected.out.value);
  }
  return expected;
}

export function controls() {
  let checks = 0,
    faults = 0;
  function cover(rule, cells) {
    const { trace } = compare(rule, cells);
    checks++;
    for (const index of trace.slice(0, -1)) {
      const at = index === "next" ? cells.length : index;
      invariant.equal(compare(rule, cells, at).out.kind, "fault");
      faults++;
    }
  }
  for (const rule of rules) {
    const [miss, hit] = guards[rule.test].map((xs) =>
      payload(rule.exit) ? [...xs, false] : xs
    );
    cover(rule, []);
    cover(rule, [...miss, ...hit, ...miss]);
    cover(rule, [...miss, ...miss]);
  }
  const choice = { test: "truth", exit: "return" };
  const wrote = compare(choice, [set, 1, get, 2]);
  const repeated = compare(choice, [again, 1, again, 2]);
  const coercions = compare({ test: "<", exit: "void" }, [
    coerce,
    coerce,
  ]).trace;
  const token = {};
  invariant.equal(compare(choice, [1, token]).out.value, token);
  const fresh = { test: "truth", exit: "[]" };
  invariant.notEqual(
    commit(
      fresh,
      () => 1,
      1,
      () => null
    ).value,
    commit(
      fresh,
      () => 1,
      1,
      () => null
    ).value
  );
  // Resume after a committed empty result or thrown payload. Neither is a miss.
  const retry = (rule, read, n, next) => {
    const result = commit(rule, read, n, next);
    return result.kind === "throw" || !result.value
      ? commit(rule, (i) => read(i + 2), n - 2, next)
      : result;
  };
  const recheck = (rule, read, n, next) => {
    read(0);
    return commit(rule, read, n, next);
  };
  const retryCases = [undefined, null, false, 0, ""];
  const rejected = retryCases.every((value) => {
    const cells = [true, value, true, 1];
    invariant.throws(
      () => compare(choice, cells, -1, retry),
      invariant.AssertionError
    );
    return (
      compare(choice, cells).out.value === value &&
      execute(choice, cells, -1, retry).out.value === 1
    );
  });
  const raise = { ...choice, exit: "throw" };
  const rows = [true, false, true, 1];
  const first = compare(raise, rows);
  const retried = execute(raise, rows, -1, retry);
  const right = compare(choice, rows);
  const disguised = execute(choice, rows, -1, recheck);
  invariant.throws(
    () => compare(raise, rows, -1, retry),
    invariant.AssertionError
  );
  invariant.throws(
    () => compare(choice, rows, -1, recheck),
    invariant.AssertionError
  );
  const refuse =
    rejected &&
    first.out.kind === "throw" &&
    first.out.value === false &&
    retried.out.value === 1 &&
    same(right.out, disguised.out) &&
    !same(right.trace, disguised.trace) &&
    wrote.out.value === 2 &&
    repeated.out.value === 2;
  return {
    refuse,
    rules: rules.length,
    checks,
    faults,
    wrote,
    repeated,
    coercions,
    first,
    retried,
    right,
    disguised,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
