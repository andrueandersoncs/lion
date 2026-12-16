import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as same } from "node:util";
import { assemble, isolated } from "../parity/build.mjs";

// The odd cycle has neither a definite answer nor a definite denial. Read
// both actual bounds independently of the two public queries.
export function inspect(api, program, key) {
  const database = api.createDatabase();
  const run = (e) => api.evalLionSync(e, { database });
  const atom = ["r", key],
    goal = ["not", atom];
  run(program);
  const answers = [atom, goal].map((g) => run(["query", g]));
  const bounds = [api.rowsOf, api.possibleOf].map((get) =>
    get(database.model, "r").has([key])
  );
  return { run, atom, goal, observation: { answers, bounds } };
}

export function observe(api, boundsOnly) {
  const atom = ["r", 0];
  const clauses = {
    odd: [["rule", atom, ["not", atom]]],
    empty: [],
    given: [["fact", atom]],
  };
  const result = {};
  for (const [id, body] of Object.entries(clauses)) {
    const program = ["begin", ["relation", "r", ["i"]], ...body];
    const { run, goal, observation } = inspect(api, program, 0);
    result[id] = observation;
    if (boundsOnly) {
      continue;
    }
    observation.why = run(["why", atom]);
    observation.denial = run(["proof/prove", goal]);
    const request = { goal, actions: [], budget: 1, preserve: [] };
    const world = api.prepareWorld(
      api.runtimeFor(() => api.safeStdlib),
      {
        ...request,
        program,
        revision: "cycle",
      }
    );
    observation.prefix = [world.measurePath([]), world.checkPrefix([])].map(
      (x) => x.state
    );
    try {
      const { status, cost } = run(["plan/make-true", ["quote", request]]);
      observation.plan = { status, cost };
    } catch (error) {
      if (error._tag !== "LogicError") {
        throw error;
      }
      observation.plan = { error: error._tag, message: error.message };
    }
  }
  return result;
}

function sample(files, boundsOnly = false) {
  return isolated((path) => {
    assemble(path, files);
    const code = `import {createDatabase,evalLionSync,safeStdlib} from "./src/index.ts";
      import {rowsOf,possibleOf} from "./src/logic/model.ts";
      import {prepareWorld} from "./src/modules/planning/world.ts";
      import {runtimeFor} from "./src/modules/planning/runtime.ts";
      import {observe} from ${JSON.stringify(import.meta.url)};
      const result=observe({createDatabase,evalLionSync,safeStdlib,rowsOf,possibleOf,prepareWorld,runtimeFor},${boundsOnly});
      console.log(JSON.stringify(result));`;
    return JSON.parse(
      execFileSync("bun", ["-e", code], {
        cwd: path,
        encoding: "utf8",
        timeout: 20_000,
      })
    );
  });
}

function fault(files, path, before, after) {
  const text = files[path];
  invariant.equal(typeof text, "string", path);
  invariant.equal(text.split(before).length, 2);
  return { ...files, [path]: text.replace(before, after) };
}

export function cycle({ baseline }) {
  const original = sample({});
  const candidate = sample(baseline);
  const anchor =
    "holds(model, goal.parts[0] as Goal, vars, !optimistic),\n      (held) => !held";
  const lower = sample(
    fault(
      baseline,
      "src/logic/model.ts",
      anchor,
      anchor.replace("!optimistic", "optimistic")
    ),
    true
  );
  const direct = sample(
    fault(
      baseline,
      "src/modules/planning/world.ts",
      "return !ask(s, goal[1] as unknown[]);",
      "return ask(s, goal[1] as unknown[]);"
    )
  );
  const conflict = {
    error: "LogicError",
    message: "Missing or incorrect prefix evidence",
  };
  const { odd, empty, given } = candidate;
  const matched = same(candidate, original);
  const bounds =
    same(odd.bounds, [false, true]) &&
    same(odd.answers, [[], []]) &&
    same(empty.bounds, [false, false]) &&
    same(empty.answers, [[], [{}]]) &&
    same(given.bounds, [true, true]) &&
    same(given.answers, [[{}], []]);
  const undecided = { undecided: ["r", 0] };
  const witness =
    same(odd.why.because?.[0]?.but, undecided) &&
    same(odd.denial, { proved: false, reason: undecided }) &&
    empty.denial.proved === true &&
    given.denial.proved === false;
  const split =
    same(odd.prefix, ["open", "goal"]) &&
    same(odd.plan, conflict) &&
    same(empty.prefix, ["goal", "goal"]) &&
    same(empty.plan, { status: "optimal", cost: 0 }) &&
    same(given.prefix, ["open", "open"]) &&
    same(given.plan, { status: "impossible", cost: null });
  const caught =
    same(lower.odd, { bounds: odd.bounds, answers: empty.answers }) &&
    same(lower.given.answers, given.answers) &&
    same(lower.empty.answers, empty.answers) &&
    same(direct.odd, { ...odd, prefix: given.prefix, plan: given.plan }) &&
    same(direct.given.plan, conflict) &&
    same(direct.empty.plan, conflict);
  return {
    cycle: matched && bounds && witness && split && caught,
    matched,
    bounds,
    witness,
    split,
    caught,
    odd,
    lower: lower.odd,
    direct: { prefix: direct.odd.prefix, plan: direct.odd.plan },
  };
}
if (import.meta.main) {
  const { prepare } = await import("../commit/system.mjs");
  const { migrate } = await import("./migrate.mjs");
  console.log(JSON.stringify(cycle(migrate(prepare()).variants)));
}
