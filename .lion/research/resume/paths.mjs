// Scripted leaves, actual sequence/conditional/argument implementations.
// A leaf enters once. Its pending reply is a separate, repeatable effect.
import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Cause, Effect, Exit, Fiber } from "effect";

const replies = "tvx!#"; // now, delayed, throw, failed Effect, interrupted Effect
const guards = `${replies}fd?~`; // false now/later, non-Boolean now/later
const modes = ["args", "begin", "spliced", "cond"];
const waits = (code) => "vd!#~".includes(code);

function* words(alphabet, n) {
  yield "";
  if (n > 0) {
    for (const prefix of words(alphabet, n - 1)) {
      for (const char of alphabet) {
        yield prefix + char;
      }
    }
  }
}

// The oracle chooses a complete route before scheduling any effect. Each
// entered child is given an integer id. A selected arm has a negative id.
function route(mode, word, arm) {
  const conditional = mode === "cond";
  const entered = [];
  for (const [i, code] of [...word].entries()) {
    entered.push([i, code]);
    if ("x!#?~".includes(code)) {
      break;
    }
    if (conditional && "tv".includes(code)) {
      entered.push([-i - 1, arm]);
      break;
    }
  }
  return entered;
}

function build(api, mode, nodes, arms) {
  switch (mode) {
    case "args":
      return (env, depth) => api.runAll(nodes, env, depth);
    case "cond":
      return api.compileCond(["cond", ...nodes.map((x, i) => [x, arms[i]])]);
    default:
      return api.compileBegin(
        ["begin", ...nodes],
        undefined,
        mode === "spliced"
      );
  }
}

// Exported for the property runner. The args mode requires no compiler mock.
export function exercise(api, mode, word, arm = "t", depth = 37) {
  const env = {};
  const events = [];
  const error = { leaf: "stop" };
  const common = { shared: true };
  const entered = route(mode, word, arm);
  const suspended = entered.findIndex(([, code]) => waits(code));
  const end = entered.at(-1)?.[1];
  const status =
    {
      x: "throw",
      "!": "failure",
      "#": "interrupt",
      "?": "invalid",
      "~": "invalid",
    }[end] ?? "success";
  const tokens = new Map();
  let turn = 0;
  function token(i, phase) {
    // Repeated references and payloads containing arrays must survive flat().
    if (i % 2 === 0) {
      return common;
    }
    const key = [i, phase].join("/");
    if (!tokens.has(key)) {
      tokens.set(key, { key, content: [i] });
    }
    return tokens.get(key);
  }
  const child = (i, code) => (seen, level) => {
    invariant.equal(seen, env);
    events.push([i, level]);
    if (code === "x") {
      throw error;
    }
    const value = () => {
      if (mode === "cond" && i >= 0) {
        return "?~".includes(code) ? 17 : "tv".includes(code);
      }
      return token(i, turn);
    };
    if (!waits(code)) {
      return value();
    }
    return new api.Pending(
      Effect.suspend(() => {
        events.push([i, "resume", turn]);
        if (code === "!") {
          return Effect.fail(error);
        }
        return code === "#" ? Effect.interrupt : Effect.succeed(value());
      })
    );
  };
  const nodes = [...word].map((code, i) => child(i, code));
  const arms = nodes.map((_, i) => child(-i - 1, arm));
  const run = build(api, mode, nodes, arms);
  const pending = suspended >= 0 || status === "invalid";
  const prefix = suspended < 0 ? entered : entered.slice(0, suspended + 1);
  const expected = prefix.map(([i]) => [i, depth]);
  let result;
  if (status === "throw" && !pending) {
    invariant.throws(
      () => run(env, depth),
      (e) => e === error
    );
  } else {
    result = run(env, depth);
    invariant.equal(result instanceof api.Pending, pending);
  }
  invariant.deepEqual(events, expected);
  const snapshot = [];
  for (turn = pending ? 1 : 0; turn <= (pending ? 2 : 0); turn++) {
    if (suspended >= 0) {
      for (let k = suspended; k < entered.length; k++) {
        const [i, code] = entered[k];
        if (k > suspended) {
          expected.push([i, 0]);
        }
        if (waits(code)) {
          expected.push([i, "resume", turn]);
        }
      }
    }
    const exit = pending ? Effect.runSyncExit(result.effect) : undefined;
    invariant.deepEqual(events, expected);
    if (status !== "success") {
      if (!pending) {
        break;
      }
      invariant.ok(Exit.isFailure(exit));
      if (status === "throw") {
        invariant.equal(Cause.findDefect(exit.cause).success, error);
      } else if (status === "failure") {
        invariant.equal(Exit.findErrorOption(exit).value, error);
      } else if (status === "interrupt") {
        invariant.ok(Cause.hasInterruptsOnly(exit.cause));
      } else {
        const failure = Exit.findErrorOption(exit).value;
        invariant.equal(failure._tag, "LogicError");
        invariant.match(failure.message, /condition must be true or false.*17/);
      }
      continue;
    }
    if (pending) {
      invariant.ok(Exit.isSuccess(exit));
    }
    const actual = pending ? exit.value : result;
    const values = entered.map(([i], k) =>
      token(i, suspended >= 0 && k >= suspended ? turn : 0)
    );
    if (mode === "args") {
      snapshot.push([actual, values]);
    } else if (mode === "cond" && (entered.at(-1)?.[0] ?? 0) >= 0) {
      invariant.equal(actual, null);
    } else if (entered.length === 0) {
      invariant.deepEqual(actual, []);
    } else {
      invariant.equal(actual, values.at(-1));
    }
  }
  for (const [actual, values] of snapshot) {
    invariant.equal(actual.length, values.length);
    for (const [i, v] of values.entries()) {
      invariant.equal(actual[i], v);
    }
  }
  return { status, pending, events };
}

// A real Effect callback parks execution until the driver resumes or cancels.
// The preceding work remains committed even when the pending reply is rerun.
async function parking(api, mode) {
  const seen = [];
  let resume;
  const parked = new api.Pending(
    Effect.callback((done) => {
      resume = done;
      seen.push("park");
      return Effect.sync(() => seen.push("cancel"));
    })
  );
  const node = (id, value) => (_env, depth) => {
    seen.push([id, depth]);
    return value;
  };
  const test = mode === "cond";
  const first = node(0, false);
  const middle = node(1, parked);
  const last = node(2, 42);
  const result = build(
    api,
    mode,
    test ? [first, middle] : [first, middle, last],
    [last, last]
  )({}, 7);
  const initial = [
    [0, 7],
    [1, 7],
  ];
  invariant.deepEqual(seen, initial);
  const fiber = Effect.runFork(result.effect);
  invariant.deepEqual(seen, [...initial, "park"]);
  await Effect.runPromise(Fiber.interrupt(fiber));
  invariant.deepEqual(seen, [...initial, "park", "cancel"]);
  const next = Effect.runPromise(result.effect);
  invariant.deepEqual(seen, [...initial, "park", "cancel", "park"]);
  resume(Effect.succeed(true));
  const done = await next;
  invariant.deepEqual(done, mode === "args" ? [false, true, 42] : 42);
  invariant.deepEqual(seen, [...initial, "park", "cancel", "park", [2, 0]]);
  return seen;
}

// Charge once per synthetic child, as a real compiled function call would.
function metered(api, mode, limit) {
  const meter = new api.ExecutionMeter({ maxSteps: limit });
  const seen = [];
  const leaf = (i, value) => (env, level) => {
    seen.push([i, level]);
    const stop = env.meter.tick();
    return stop ? new api.Pending(Effect.fail(stop)) : value;
  };
  const end = leaf(2, 17);
  const middle = leaf(1, new api.Pending(Effect.succeed(true)));
  const nodes = [leaf(0, false), middle];
  if (mode !== "cond") {
    nodes.push(end);
  }
  const result = build(api, mode, nodes, [end, end])({ meter }, 91);
  invariant.equal(seen.length, Math.min(2, limit + 1));
  const exit = Effect.runSyncExit(result.effect);
  invariant.deepEqual(
    seen,
    [
      [0, 91],
      [1, 91],
      [2, 0],
    ].slice(0, limit + 1)
  );
  if (limit < 3) {
    const failure = Exit.findErrorOption(exit).value;
    invariant.equal(failure._tag, "ResourceLimitError");
    invariant.equal(failure.actual, limit + 1);
  } else {
    invariant.ok(Exit.isSuccess(exit));
    invariant.deepEqual(exit.value, mode === "args" ? [false, true, 17] : 17);
  }
  return seen;
}

function large(api, mode, delay) {
  const size = 100_000;
  let visited = 0,
    effects = 0;
  const nodes = Array.from({ length: size }, (_, i) => (_env, level) => {
    invariant.equal(visited++, i);
    invariant.equal(level, effects ? 0 : 43);
    const value = mode === "cond" ? i === size - 1 : i;
    return delay && (i + 1) % delay === 0
      ? new api.Pending(
          Effect.sync(() => {
            effects++;
            return value;
          })
        )
      : value;
  });
  const choose = (_env, depth) => {
    invariant.equal(depth, effects ? 0 : 43);
    return size - 1;
  };
  const out = build(
    api,
    mode,
    nodes,
    mode === "cond" ? new Array(size).fill(choose) : []
  )({}, 43);
  const actual = delay ? Effect.runSync(out.effect) : out;
  invariant.equal(visited, size);
  invariant.equal(effects, delay ? Math.floor(size / delay) : 0);
  if (mode === "args") {
    invariant.equal(actual.length, size);
    for (let i = 0; i < size; i++) {
      invariant.equal(actual[i], i);
    }
  } else {
    invariant.equal(actual, size - 1);
  }
  return { mode, visited, effects };
}

// While writing, a question makes the enclosing non-spliced form wait.
// Calling that closed form re-enters even the earlier, completed children.
function phase(api, mode, delayed) {
  const seen = [];
  const question = new api.LogicForm("query", []);
  api.registerCompiler((name) => (_env, depth) => {
    seen.push([name, depth]);
    if (name === "first") {
      return false;
    }
    if (name === "q") {
      return delayed ? new api.Pending(Effect.succeed(question)) : question;
    }
    return 42;
  });
  const run = build(
    api,
    mode,
    mode === "cond" ? ["first", "q"] : ["first", "q", "end"],
    ["end", "end"]
  );
  const pending = run(api.makeEnvironment({}), 7);
  const reply = (effect, context) =>
    Effect.runSync(
      Effect.provideService(effect, api.LionAskerService, {
        since: 0,
        ...context,
      })
    );
  const closed = reply(pending.effect, {});
  invariant.ok(closed instanceof api.DeferredCall);
  const expected = [
    ["first", 7],
    ["q", 7],
  ];
  invariant.deepEqual(seen, expected);
  for (const value of [true, false]) {
    const out = reply(closed.fn(...closed.args), {
      answer(q) {
        invariant.equal(q, question);
        seen.push("ask");
        return Effect.succeed(value);
      },
    });
    expected.push(["first", 1], ["q", 1]);
    if (mode === "cond") {
      expected.push("ask");
    }
    const chosen = mode !== "cond" || value;
    if (chosen) {
      expected.push(["end", 0]);
    }
    invariant.deepEqual(seen, expected);
    invariant.equal(out, chosen ? 42 : null);
  }
  return seen;
}

async function probe(core) {
  await import(resolve(core, "src/index.ts"));
  const api = {};
  for (const name of [
    "evaluation/compiled",
    "evaluation/special-forms/begin",
    "evaluation/special-forms/cond",
    "evaluation/environment",
    "evaluation/sandbox",
    "logic/terms",
    "services/asker",
  ]) {
    Object.assign(api, await import(resolve(core, `src/${name}.ts`)));
  }
  api.registerCompiler((node) => node);
  const digest = createHash("sha256");
  const log = (...row) => digest.update(`${JSON.stringify(row)}\n`);
  const statuses = {},
    byMode = {},
    largeRuns = [];
  let scripts = 0,
    resumptions = 0,
    delays = 0,
    limits = 0;
  for (const mode of modes) {
    byMode[mode] = 0;
    const conditional = mode === "cond";
    for (const word of words(conditional ? guards : replies, 3)) {
      const selected = conditional && route(mode, word, "t").at(-1)?.[0] < 0;
      for (const arm of selected ? replies : "t") {
        const result = exercise(api, mode, word, arm);
        log(mode, word, arm, result);
        statuses[result.status] = (statuses[result.status] ?? 0) + 1;
        resumptions += result.pending ? 2 : 0;
        byMode[mode]++;
        scripts++;
      }
    }
    log(mode, await parking(api, mode));
    delays++;
    for (let limit = 0; limit <= 4; limit++) {
      log(mode, limit, metered(api, mode, limit));
      limits++;
    }
    for (const delay of [0, 17]) {
      largeRuns.push(large(api, mode, delay));
    }
  }
  for (const mode of ["begin", "cond"]) {
    for (const delayed of [false, true]) {
      log(mode, delayed, phase(api, mode, delayed));
    }
  }
  return {
    prefix: true,
    interrupt: statuses.interrupt > 0,
    repeat: resumptions > 0,
    depth: true,
    phase: true,
    long: true,
    scripts,
    byMode,
    statuses,
    resumptions,
    delays,
    limits,
    large: largeRuns,
    digest: digest.digest("hex"),
  };
}

// Always isolate registration, even when called by the main verification process.
export async function paths(core) {
  const { stdout } = await promisify(execFile)(
    "bun",
    [fileURLToPath(import.meta.url), "--worker", core],
    {
      cwd: core,
      encoding: "utf8",
      timeout: 60_000,
    }
  );
  return JSON.parse(stdout);
}

if (import.meta.main) {
  console.log(
    JSON.stringify(
      process.argv[2] === "--worker"
        ? await probe(process.argv[3])
        : await paths(resolve(process.argv[2] ?? "packages/core"))
    )
  );
}
