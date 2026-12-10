/**
 * Mutation catalog for bun run mutate.
 */

import type { Mutation } from "./mutation.ts";

const core = (file: string) => `packages/core/src/${file}`;

const reasoning = (file: string) => `skills/lion-reasoning/${file}`;

const rechecks = (file: string) =>
  `skills/lion-reasoning/evals/rechecks-what-changed/${file}`;

const corpus = (file: string) => `packages/metrics/corpus/${file}`;

const suite = (file: string) => `packages/metrics/suites/${file}`;

const research = (
  name: string,
  find: string,
  replace: string,
  file = "assets/core.json"
): Mutation => ({
  file: `skills/lion-research/${file}`,
  find,
  name,
  package: "metrics",
  replace,
  tests: ["src/tests/research-skill.test.ts"],
});

const researchScript = (
  name: string,
  file: string,
  find: string,
  replace: string
): Mutation => research(name, find, replace, `scripts/${file}`);

const record = (
  name: string,
  find: string,
  replace: string,
  file = "core.json"
): Mutation => ({
  file: `history/${file}`,
  find,
  name,
  package: "history",
  replace,
  tests: ["src/tests/record.test.ts"],
});

const researchStep = (
  name: string,
  find: string,
  replace: string,
  file = "01-frame.src.json"
): Mutation => ({
  file: `history/research/steps/${file}`,
  find,
  name,
  package: "history",
  replace,
  tests: ["src/tests/research.test.ts"],
});

const maintained = (name: string, find: string, replace: string): Mutation => ({
  file: core("logic/maintain.ts"),
  find,
  name,
  replace,
  tests: MAINTAINED_TESTS,
});

const weighed = (
  name: string,
  find: string,
  replace: string,
  tests: readonly string[] = WEIGHT_TESTS
): Mutation => ({ file: core("logic/weights.ts"), find, name, replace, tests });

const EXISTENTIAL_TESTS = ["src/logic/tests/existentials.test.ts"];

const WORDING_TESTS = "src/logic/tests/wordings.test.ts";

const HOST_VALUE_TESTS = "src/evaluation/tests/host-values.test.ts";

const SCOPE_TESTS = "src/evaluation/tests/scopes.test.ts";

const ANALYSIS_TESTS = "src/analysis/tests/analyze.test.ts";

const CANDIDATE_TESTS = "src/logic/tests/candidates.test.ts";

const LEAST_MEMBER_TESTS = [
  ...EXISTENTIAL_TESTS,
  "src/logic/tests/merges.test.ts",
];

const WHY_NOT_TESTS = ["src/logic/tests/why-not.test.ts"];

const ASSUMING_TESTS = ["src/logic/tests/assuming.test.ts"];

const MERGE_TESTS = ["src/logic/tests/merging.test.ts"];

const REST_TESTS = [
  "src/logic/tests/rests.test.ts",
  "src/logic/tests/schemas.test.ts",
  "src/logic/tests/patterns.test.ts",
];

const SOLVER_TESTS = ["src/logic/tests/solver.test.ts"];

const SOLVING_TESTS = ["src/logic/tests/solving.test.ts"];

const LISTING_TESTS = ["src/logic/tests/listing.test.ts"];

const SELF_REFERENCE_TESTS = ["src/logic/tests/self-reference.test.ts"];

const TOLD_TESTS = [
  "src/logic/tests/weights.test.ts",
  "src/logic/tests/aggregates.test.ts",
  "src/logic/tests/asking.test.ts",
  "src/logic/tests/maintained.test.ts",
  "src/logic/tests/why-not.test.ts",
];

const RECHECKS_TESTS = {
  package: "metrics",
  tests: ["src/tests/reasoning-eval.test.ts"],
};

const SKILL_EVAL_TESTS = {
  package: "metrics",
  tests: ["src/tests/skill-eval.test.ts"],
};

const SKILL_EVAL = "packages/metrics/src/skill-eval.ts";

const REASONING_TESTS = {
  package: "metrics",
  tests: ["src/tests/reasoning-skill.test.ts"],
};

const JOIN_TESTS = "src/logic/tests/joins.test.ts";

const WORKER_TESTS = "src/tests/worker.test.ts";

const CAPABILITY_TESTS = {
  package: "metrics",
  tests: ["src/tests/capability.test.ts"],
};

const CAPABILITY = "packages/metrics/src/capability.ts";

const SCHEME_CASE_MUTATIONS: readonly Mutation[] = [
  {
    name: "an and of no goals is not well-formed",
    file: core("schemas/evaluation.ts"),
    find: 'export const AndFormSchema = formWithMore("and");',
    replace: 'export const AndFormSchema = formWithMore("and", Expression);',
    tests: ["src/logic/tests/connectives.test.ts"],
  },
  {
    name: "an or of no goals is not well-formed",
    file: core("schemas/evaluation.ts"),
    find: 'export const OrFormSchema = formWithMore("or");',
    replace: 'export const OrFormSchema = formWithMore("or", Expression);',
    tests: ["src/logic/tests/connectives.test.ts"],
  },
  {
    name: "a function that combines nothing combines an empty list",
    file: core("modules/lib/shared.ts"),
    find: "none !== undefined && args.length === 0 ? Effect.succeed(none) : run(args)",
    replace: "run(args)",
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "number/add of no numbers is 1",
    file: core("modules/number.ts"),
    find: 'add: arithmetic("add", "+", sum, ANY, undefined, 0),',
    replace: '  add: arithmetic("add", "+", sum, ANY, undefined, 1),',
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "array/zip goes on past the end of its shortest list",
    file: core("modules/array.ts"),
    find: "{ length: Math.min(...lists.map((list) => list.length)) },",
    replace: '{ "length": Math.max(...(lists.map(((list) => list.length)))) },',
    tests: ["src/modules/tests/array.test.ts"],
  },
  {
    name: "array/head of an empty list gives null",
    file: core("modules/array.ts"),
    find: "head: over([Filled], (list) => list[0]),",
    replace: '"head": over([List], ((list) => list[0] ?? null)),',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "array/tail of an empty list gives an empty list",
    file: core("modules/array.ts"),
    find: "tail: over([Filled], (list): unknown[] => list.slice(1)),",
    replace: '"tail": over([List], ((list): unknown[] => list.slice(1))),',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a lambda with one name for its parameters gets its first argument",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "runBody(lambda, [list], now, meter)",
    replace: "runBody(lambda, [args[0]], now, meter)",
    tests: ["src/evaluation/tests/rest-parameter.test.ts"],
  },
  {
    name: "a lambda with one name for its parameters takes one argument",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "if (!rest && args.length !== parameters.length) {",
    replace: "  if (args.length !== parameters.length) {",
    tests: ["src/evaluation/tests/rest-parameter.test.ts"],
  },
  {
    name: "a list of arguments that holds a logic variable does not wait",
    file: core("evaluation/special-forms/lambda.ts"),
    find: '  applyIn(makeList, args, "array/make", undefined, undefined);',
    replace: "  [...args];",
    tests: ["src/evaluation/tests/rest-parameter.test.ts"],
  },
  {
    name: "a lambda that waits is made again with a list of parameters",
    file: core("evaluation/special-forms/lambda.ts"),
    find: 'typeof info.written === "string"',
    replace: "false",
    tests: [
      "src/evaluation/tests/rest-parameter.test.ts",
      "src/evaluation/tests/compiled.test.ts",
    ],
  },
  {
    name: "the solver binds one name for the parameters to the first argument",
    file: core("logic/symbolic.ts"),
    find: "? [[parameters, one(listSym(args))]]",
    replace: "    ? [[parameters, one(args[0] ?? fromValue(null))]]",
    tests: ["src/evaluation/tests/rest-parameter.test.ts"],
  },
  {
    name: "the research skill's first item of an empty list fails",
    file: "skills/lion-research/assets/words.json",
    find: '          [["number/equals?", ["array/length", "items"], 0], null],\n',
    replace: "",
    package: "metrics",
    tests: ["src/tests/research-skill.test.ts"],
  },
  {
    name: "func/apply passes its last argument as it is",
    file: core("modules/func.ts"),
    find: "[\n        ...args.slice(0, -1),\n        ...last,\n      ]",
    replace: "[...(args.slice(0, -1)), last]",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "func/apply takes a last argument that is not a list",
    file: core("modules/func.ts"),
    find: "if (!Array.isArray(last)) {",
    replace: "    if (false) {",
    tests: ["src/modules/tests/models.test.ts"],
  },
];

const CAPABILITY_MUTATIONS: readonly Mutation[] = [
  {
    name: "a program that fails passes its task",
    file: CAPABILITY,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "return failed(`the program failed: ${solved.error}`);",
    replace: "return { passed: true };",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a check that gives a value other than true passes its task",
    file: CAPABILITY,
    find: "return judged.value === true",
    replace: "return judged.value !== false",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a program runs without its task's inputs",
    file: CAPABILITY,
    find: "database,\n      environment: task.inputs,\n    });",
    replace: "      database,\n    });",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a check is made where the program's relations are names",
    file: CAPABILITY,
    find: "const made = yield* evaluate(lion, task.check, {\n      environment: task.inputs,\n    });",
    replace:
      'const made = yield* evaluate(lion, task.check, { database, "environment": task.inputs });',
    ...CAPABILITY_TESTS,
  },
  {
    name: "a check is called outside the program's database",
    file: CAPABILITY,
    find: 'evaluate(lion, ["check", "result"], {\n      database,',
    replace: 'evaluate(lion, ["check", "result"], {',
    ...CAPABILITY_TESTS,
  },
  {
    name: "tally counts a task that failed as passed",
    file: CAPABILITY,
    find: "mine.filter((each) => each.verdict?.passed === true).length",
    replace: "mine.filter((each) => each.verdict !== undefined).length",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a task whose id is not its file's name is loaded",
    file: CAPABILITY,
    find: 'if (task.id !== basename(name, ".json")) {',
    replace: "if (false) {",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a gap is kept for a task that has a solution",
    file: CAPABILITY,
    find: "} else if (solutions.has(id)) {",
    replace: "} else if (false) {",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a solution that is not JSON is a program that gives null",
    file: CAPABILITY,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: '? ["func/raise", `${name} is not JSON: ${file.error}`]',
    replace: "? null",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a held-out folder inside the repository is taken",
    file: CAPABILITY,
    find: "return outside",
    replace: "  return true\n",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a reference program stops solving its task",
    file: corpus("solutions/sicp-ex-2.18-reverse.json"),
    find: '["array/make", ["array/head", "items"]]',
    replace: '["array/make", ["array/tail", "items"]]',
    ...CAPABILITY_TESTS,
  },
  {
    name: "a reference program of a logic task stops solving it",
    file: corpus("solutions/datalog-transitive-closure.json"),
    find: '["reach", "?x", "?y"], ["edge", "?y", "?z"]',
    replace: '["edge", "?x", "?y"], ["edge", "?y", "?z"]',
    ...CAPABILITY_TESTS,
  },
  {
    name: "a reference program of an outside suite stops solving its task",
    file: suite("openrulebench/solutions/openrulebench-tc-free.json"),
    find: '["edge", "?x", "?z"], ["tc", "?z", "?y"]',
    replace: '["edge", "?x", "?z"], ["edge", "?z", "?y"]',
    ...CAPABILITY_TESTS,
  },
  {
    name: "the outside suites include the files beside their folders",
    file: CAPABILITY,
    find: "        .filter((entry) => entry.isDirectory())",
    replace: "",
    ...CAPABILITY_TESTS,
  },
  {
    name: "a task's check passes every value",
    file: corpus("tasks/sicp-ex-2.18-reverse.json"),
    find: '      "and",',
    replace: '      "or",\n      true,',
    ...CAPABILITY_TESTS,
  },
];

const MAINTAINED_TESTS = [
  "src/logic/tests/maintained.test.ts",
  "src/logic/tests/components.test.ts",
];

const TUPLE_SET_TESTS = ["src/logic/tests/tuple-set.test.ts"];

const BATCH_TESTS = ["src/logic/tests/batches.test.ts"];

const SCALING: readonly Mutation[] = [
  {
    name: "a removed tuple goes back at the end of its bucket when undone",
    file: core("logic/model.ts"),
    find: "      bucket.splice(this.placeIn(bucket, slot), 0, tuple);",
    replace: "      bucket.push(tuple);",
    tests: TUPLE_SET_TESTS,
  },
  {
    name: "an added tuple stays in its bucket when undone",
    file: core("logic/model.ts"),
    find: "if (popLast) {\n        list.pop();",
    replace: "if (popLast) {",
    tests: TUPLE_SET_TESTS,
  },
  {
    name: "tidying a set of tuples loses them",
    file: core("logic/model.ts"),
    find: "    this.compactInto(this, rows, keys, weights);\n    return this.rangeIndexes.clear();",
    replace: "    return this.rangeIndexes.clear();",
    tests: TUPLE_SET_TESTS,
  },
  {
    name: "a refused change to facts is not taken back",
    file: core("logic/database.ts"),
    find: "undo(log ?? []);",
    replace: "          undo([]);",
    tests: ["src/logic/tests/invariants.test.ts"],
  },
  {
    name: "answers past a full batch are dropped",
    file: core("logic/model.ts"),
    find: "yield* on(out);\n          out = [];",
    replace: "          out = [];",
    tests: BATCH_TESTS,
  },
  {
    name: "answers short of a full batch are dropped",
    file: core("logic/model.ts"),
    find: "return yield* on(out);\n  });",
    replace: "});",
    tests: BATCH_TESTS,
  },
  {
    name: "a failed assertion shows the first answer found",
    file: core("logic/query-options.ts"),
    find: "rows.reduce((least, row) => (compareValues(row, least) < 0 ? row : least));",
    replace: "  rows[0];",
    tests: BATCH_TESTS,
  },
  {
    name: "why tells how a row came about before a change was followed through it",
    file: core("logic/maintain.ts"),
    find: "model.told.delete(name);",
    replace: "",
    tests: TOLD_TESTS,
  },
  {
    name: "a refused change's message shows one of its new answers",
    file: core("logic/database.ts"),
    find: "const answers = [...found.values()];",
    replace: "        const answers = [...found.values()].slice(0, 1);",
    tests: [
      "src/logic/tests/invariants.test.ts",
      "src/logic/tests/incremental.test.ts",
    ],
  },
  {
    ...maintained(
      "a function from the host reads nothing",
      "isBlind(stratum) ||",
      ""
    ),
    tests: ["src/logic/tests/incremental.test.ts"],
  },
  maintained(
    "a computed relation survives a change to what it reads",
    "    invalidateComputed(pass, name, inputs);\n",
    ""
  ),
  maintained(
    "an algorithm's rows survive for the rule that reads them",
    "      invalidateComputed(pass, relation.name, relation.computed.dependencies);\n",
    ""
  ),
  maintained(
    "a group derived again says nothing changed",
    "gained.set(name, tupleDiff(now, rows));\n      lost.set(name, tupleDiff(rows, now));",
    ""
  ),
  maintained(
    "a forgotten group counts as unchanged",
    "  for (const name of stratum.members) {\n    unknown.add(name);\n  }\n  return Effect.void;",
    "  return Effect.void;"
  ),
  {
    name: "a goal that stands in a question is not followed",
    file: core("logic/weights.ts"),
    find: "uses.push(use(goal, skeleton, true));",
    replace: "",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a variable an exists keeps to itself is the body's",
    file: core("logic/weights.ts"),
    find: "arg.anonymous || own.has(arg.name) ? anything() : arg",
    replace: "arg.anonymous ? anything() : arg",
    tests: MAINTAINED_TESTS,
  },
  maintained(
    "a relation read through a schema is taken for unread",
    "![...loose].some(moves) &&",
    ""
  ),
  maintained(
    "a group nobody has read is derived again",
    "return !adrift && names.some((name) => model.read.has(name))",
    "  return !adrift"
  ),
  maintained(
    "a group that cannot be followed is always forgotten",
    "return !adrift && names.some((name) => model.read.has(name))",
    "  return false"
  ),
  {
    ...maintained(
      "a blind group is derived again before what it may read",
      "[\n      ...strata.filter((stratum) => !late(stratum)),\n      ...strata.filter(late),\n    ]",
      "[...(strata)]"
    ),
    tests: MAINTAINED_TESTS,
  },
  maintained("what the upkeep read counts as read", "model.read.clear();", ""),
  {
    name: "nothing a model derives counts as read",
    file: core("logic/model.ts"),
    find: "  model.read.add(name);\n",
    replace: "",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a goal-directed query's rows are forgotten on every change",
    file: core("logic/database.ts"),
    find: "if (goals.size > MOST_GOALS) {",
    replace: "    if (goals.size > -1) {",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a goal-directed query is not told what the facts it reads gained",
    file: core("logic/database.ts"),
    find: "gained.set(factsName(name), net.gained.get(name) ?? new TupleSet());",
    replace: "",
    tests: [...MAINTAINED_TESTS, CANDIDATE_TESTS],
  },
  {
    name: "a relation's first facts reach a query whose rules do not read them",
    file: core("logic/database.ts"),
    find: "  if (unread) {\n    return Effect.succeed(false);\n  }\n",
    replace: "",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a refused change is not followed back",
    file: core("logic/database.ts"),
    find: "? Effect.asVoid(follow(database, back(), touched))",
    replace: "              ? Effect.void",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a refused change whose rows broke a key forgets everything derived",
    file: core("logic/database.ts"),
    find: ": followBack(database, aside, back())",
    replace:
      "              : Effect.sync(() => invalidateDatabaseModel(database))",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a refused change forgets the goal-directed queries it did not reach",
    file: core("logic/database.ts"),
    find: "goals: new Map(goals)",
    replace: "goals",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a refused change whose rows broke a key is followed back through the groups it set aside",
    file: core("logic/maintain.ts"),
    find: "const behind = new Set(back ? model.behind : []);",
    replace: "  const behind = new Set<string>();",
    tests: ["src/logic/tests/weights.test.ts", ...MAINTAINED_TESTS],
  },
  {
    name: "a group that reads rows breaking a key is followed through a change as if they did not",
    file: core("logic/maintain.ts"),
    find: "      model.behind.add(name);",
    replace: "",
    tests: ["src/logic/tests/weights.test.ts", ...MAINTAINED_TESTS],
  },
  {
    name: "a group that reads a group set aside is followed through a change",
    file: core("logic/maintain.ts"),
    find: "(unread.size > 0 && readsOther(stratum, (name) => unread.has(name))) ||",
    replace: "    false ||",
    tests: ["src/logic/tests/weights.test.ts", ...MAINTAINED_TESTS],
  },
  {
    name: "a kept change whose rows broke a key keeps the groups it set aside, as they were",
    file: core("logic/database.ts"),
    find: "forgetBehind(database.model);",
    replace: "",
    tests: ["src/logic/tests/weights.test.ts", ...MAINTAINED_TESTS],
  },
  {
    name: "a new rule forgets everything derived",
    file: core("logic/database.ts"),
    find: "if (before === undefined || running) {\n      return Effect.void;",
    replace: "    if (true) {\n      return Effect.void;",
    tests: MAINTAINED_TESTS,
  },
  {
    name: "a relation whose rules changed keeps the rows it had",
    file: core("logic/database.ts"),
    find: "        stale.add(name);\n",
    replace: "",
    tests: MAINTAINED_TESTS,
  },
];

const WEIGHT_TESTS = [
  "src/logic/tests/weights.test.ts",
  "src/logic/tests/maintained.test.ts",
  "src/logic/tests/components.test.ts",
  ...EXISTENTIAL_TESTS,
];

const WEIGHTS: readonly Mutation[] = [
  weighed(
    "a row that lost its candidates stays",
    "homeOf(run, entry).deleteKeyed(entry.key);",
    ""
  ),
  weighed(
    "a row that joins gives its answers no candidates",
    "yield* count(run, joining, 1);",
    "    yield* count(run, [], 1);"
  ),
  weighed(
    "a row that leaves keeps its answers' candidates",
    "yield* count(run, leaving, -1);",
    "    yield* count(run, [], -1);"
  ),
  weighed(
    "a relation as it was lacks the rows it lost",
    "rowsView(rowsOf(model, name), taken, added)",
    "rowsView(rowsOf(model, name), undefined, added)"
  ),
  weighed(
    "a relation as it was holds the rows it gained",
    "if (!excluded?.has(tuple)) {",
    "if (tuple) {"
  ),
  weighed(
    "a fact a group gained or lost changes no weight",
    "weigh(run, name, tuple, valueKey(tuple), 0, by, false);",
    "          weigh(run, name, tuple, valueKey(tuple), 0, 0, false);"
  ),
  weighed(
    "what a group gained is not passed on",
    "    return Effect.succeed(splitNet(run.net));",
    "    return Effect.succeed({ ...splitNet(run.net), gained: new Map() });"
  ),
  weighed(
    "what a group lost is not passed on",
    "    return Effect.succeed(splitNet(run.net));",
    "    return Effect.succeed({ ...splitNet(run.net), lost: new Map() });"
  ),
  weighed(
    "a row the relation of a question gains reaches nothing",
    "for (const batch of [moved.lost, moved.gained]) {",
    "      for (const batch of [moved.lost]) {"
  ),
  weighed(
    "a question in a rule is asked as things are for the answers a change takes away",
    "      model.view = by < 0 ? moved.was : undefined;",
    "      model.view = undefined;"
  ),
  weighed(
    "a candidate has the level of the rows it used, not one above",
    "candidateLevel(vars.get(FROM) as number | undefined);",
    "  (vars.get(FROM) as number | undefined) ?? 0;"
  ),
  weighed(
    "a row whose lowest candidates are gone goes, though higher ones give it",
    "    if (entry.n === 0) {\n      promote(entry);\n    }",
    "    if (entry.n === 0) {\n      entry.more = undefined;\n    }"
  ),
  weighed(
    "an answer that two goals find through one batch counts twice",
    'if (index < delta && batch?.ids?.get(name ?? "")?.has(tuple)) {',
    "      if (index < -1) {"
  ),
  weighed(
    "a better value does not end the row before it",
    "      ends.set(entry, until);",
    "      ends.delete(entry);",
    ["src/logic/tests/lattice.test.ts", "src/logic/tests/merging.test.ts"]
  ),
  weighed(
    "what an aggregate that recurses gained does not join what it had",
    "    running[at] = evalAggregate(rule, kind, kept, first, running[at]);",
    "    running[at] = evalAggregate(rule, kind, kept, true, running[at]);"
  ),
  weighed(
    "a group whose candidates changed is not combined again",
    "  fold.since = Math.min(fold.since, level);\n  run.folding.add(fold);",
    "  fold.since = Math.min(fold.since, level);"
  ),
  weighed(
    "an aggregate that cannot combine its candidates names the one that came last",
    "const values = first ? raw.sort(compareValues) : [current, ...raw];",
    "  const values = first ? raw.reverse() : [current, ...(raw)];",
    ["src/logic/tests/aggregates.test.ts", ...WEIGHT_TESTS]
  ),
  weighed(
    "a running total ignores how many candidates a value lost or gained",
    "kept.total = sum(kept.total, product(by, value as LionNumber));",
    "      kept.total = sum(kept.total, value as LionNumber);"
  ),
  weighed(
    "an answer several rules with one head find counts once for each",
    "if (!run.shared.has(rule.head)) {",
    "    if (rule.head) {",
    ["src/logic/tests/aggregates.test.ts"]
  ),
  weighed(
    "an equality rule makes no unknowns one",
    "for (const [a, b] of pairsOf(left, right, pairs) ? pairs : []) {",
    "    for (const [a, b] of pairs) {"
  ),
  weighed(
    "a row that gives a head does not ask the answers that would invent it again",
    "} else if (asking.placed && stageOf(asking.from) >= stageOf(level)) {",
    "      } else if (asking.placed && stageOf(asking.from) > stageOf(level)) {"
  ),
  weighed(
    "a rule that invents does so even when its head holds already",
    "const holds = due && (yield* givenBy(run, asking, endOf(stage)));",
    "      const holds = due && (yield* givenBy(run, asking, endOf(stage))) && false;"
  ),
  weighed(
    "a rule that invents asks about rows held only after its stage",
    "(found.placed && found.from <= last && found.until > last)",
    "            found.placed"
  ),
  weighed(
    "a key does not make an invented unknown equal to another value",
    "    for (const [a, b] of pairs) {\n      weighPair(run, a, b, level, by);\n    }",
    ""
  ),
  weighed(
    "a key keeps the unknown that sorts last",
    "return ((free ? depthOf(a) - depthOf(b) : 0) || compareValues(a, b)) < 0;",
    "  return ((free ? depthOf(a) - depthOf(b) : 0) || compareValues(b, a)) < 0;",
    LEAST_MEMBER_TESTS
  ),
  weighed(
    "a key keeps the unknown that sorts first, though another nests fewer unknowns",
    "return ((free ? depthOf(a) - depthOf(b) : 0) || compareValues(a, b)) < 0;",
    "  return compareValues(a, b) < 0;",
    LEAST_MEMBER_TESTS
  ),
  weighed(
    "a key keeps the unknown that nests the most unknowns",
    "return ((free ? depthOf(a) - depthOf(b) : 0) || compareValues(a, b)) < 0;",
    "  return ((free ? depthOf(b) - depthOf(a) : 0) || compareValues(a, b)) < 0;",
    LEAST_MEMBER_TESTS
  ),
  weighed(
    "a row that holds a value its class no longer writes does not end",
    ": Math.min(until, endIn(chase, entry.tuple));",
    "    : until;"
  ),
  weighed(
    "a row that ended gives no row with the least member in its place",
    "    const became = weigh(run, relation, tuple, key, until, 1) as Entry;",
    "    const became = weigh(run, relation, tuple, key, until, 0) as Entry;"
  ),
  weighed(
    "a row that ended is not written again when its class's least member changes",
    "      image(run, holder);\n",
    ""
  ),
  weighed(
    "the rows that ended are not read when answers are counted",
    "return past === undefined || past.size === 0\n    ? rowsOf(model, name)\n    : rowsView(rowsOf(model, name), past);",
    "  return rowsOf(model, name);"
  ),
  weighed(
    "a row that comes beside a row with its key is read from the level it is held from",
    "      return from + 1;",
    "      return from;"
  ),
  weighed(
    "a row that comes or goes leaves the rows with its key read as before",
    "  for (const other of keyPeers(run, entry, false)) {\n    mark(run, other);",
    "  for (const other of keyPeers(run, entry, false)) {\n    if (other === entry) mark(run, other);"
  ),
  weighed(
    "an answer counts though its rows never held at one level",
    "  if (first >= last) {\n    return;\n  }",
    ""
  ),
  weighed(
    "two rows with one key that part take away the pairs the unknowns facts hold now say they give, not the ones they gave",
    "(by < 0 ||\n        pairs.every(",
    "((by < -1) || pairs.every("
  ),
  weighed(
    "two rows with one key that part take away pairs they never gave",
    "&&\n      met(run.support.chase, entry, other, by);",
    "&& ((by < 0) || met(run.support.chase, entry, other, by));"
  ),
  weighed(
    "rows that hold an unknown a fact came or went with are not paired again with the rows that have their key",
    "repair(run, regiven);",
    ""
  ),
  weighed(
    "an unknown a fact holds is written as another value",
    "!givenOf(run.model).has(value.key);",
    "  true;"
  ),
  weighed(
    "two rows a key gets that differ where nothing merges both hold",
    "other === tuple ? [] : [clashOf(info, tuple, other)]",
    "    []",
    ["src/logic/tests/keys.test.ts", ...MERGE_TESTS]
  ),
  weighed(
    "of two rows with one key, the one that sorts first is told as the one derived",
    "byB.size === 0 && byA.size > 0 ? [a, b, byA] : [b, a, byB];",
    "      byB.size === 0 && byA.size < 0 ? [a, b, byA] : [b, a, byB];",
    ["src/logic/tests/keys.test.ts"]
  ),
  weighed(
    "of the clashes among rows with one key, the one whose rows sort last is told",
    "  return order <= 0 ? x : y;",
    "  return order <= 0 ? y : x;",
    ["src/logic/tests/keys.test.ts"]
  ),
  weighed(
    "a key clash names the rule whose written form sorts last",
    "[...rules].sort((x, y) => compareValues(x.source, y.source))[0];",
    "  [...rules].sort((x, y) => compareValues(x.source, y.source)).at(-1);",
    ["src/logic/tests/keys.test.ts"]
  ),
  weighed(
    "a row a key or an equality rule made is given by no rule",
    "for (const ended of formersOf(run, relation, tuple)) {",
    "    for (const ended of NONE) {",
    ["src/logic/tests/keys.test.ts", "src/logic/tests/weights.test.ts"]
  ),
  weighed(
    "a change forgets which rows stood beside another with their key",
    "run.support.clashing = clashing.size === 0 ? undefined : clashing;",
    "    run.support.clashing = undefined;",
    ["src/logic/tests/weights.test.ts", "src/logic/tests/keys.test.ts"]
  ),
  weighed(
    "a group reads its own rows as a question about them would",
    "return name === undefined ? undefined : everOf(run, name);",
    "    return name === undefined || !run.support.past.has(name)\n      ? undefined\n      : everOf(run, name);",
    ["src/logic/tests/weights.test.ts", "src/logic/tests/keys.test.ts"]
  ),
  weighed(
    "why tells a row of a group that made values one as if none were",
    "if ((support.chase?.history?.size ?? 0) > 0) {",
    "    if (support.chase === null) {",
    [...EXISTENTIAL_TESTS, ...TOLD_TESTS]
  ),
  weighed(
    "why explains a row by the first answer found, not the least",
    "const [vars] = first.sort((a, b) => compareAnswers(rule, a, b));",
    "      const [vars] = first;",
    TOLD_TESTS
  ),
  weighed(
    "why explains min, max, and shortest by the first match that gave the value",
    ".sort(compareMatches(model.rules))[0]",
    ".reverse()[0]",
    TOLD_TESTS
  ),
  weighed(
    "a value a head computes names the row it gives",
    "rule.aggregates.includes(position) || holdsSome(arg) || !isPattern(arg)",
    "rule.aggregates.includes(position) || holdsSome(arg)",
    TOLD_TESTS
  ),
  weighed(
    "why explains a row by an answer above the level it is held from",
    "at === level ? [vars] : []",
    "at >= level ? [vars] : []",
    TOLD_TESTS
  ),
  weighed(
    "why explains an invented row as given in the stage of its answer",
    "? afterStage(asking)",
    "            ? asking.from\n",
    [...EXISTENTIAL_TESTS, ...TOLD_TESTS]
  ),
  {
    name: "a fact that holds an unknown does not reach the groups that invent",
    file: core("logic/maintain.ts"),
    find: "(pass.regiven.size > 0 && stratum.rules.some(makesValues))",
    replace: "(false && stratum.rules.some(makesValues))",
    tests: WEIGHT_TESTS,
  },
  {
    name: "an invariant is not asked after a change to what it asks about",
    file: core("logic/database.ts"),
    find: "if (opaque || reaches(others) || regives(change)) {",
    replace: "    if (opaque || regives(change)) {",
    tests: ["src/logic/tests/invariants.test.ts"],
  },
  {
    name: "an invariant that holds a function from the host is not asked in full",
    file: core("logic/database.ts"),
    find: "if (opaque || reaches(others) || regives(change)) {",
    replace: "    if (reaches(others) || regives(change)) {",
    tests: ["src/logic/tests/invariants.test.ts"],
  },
  {
    name: "an invariant is not asked when a fact that holds an unknown comes or goes",
    file: core("logic/database.ts"),
    find: "if (opaque || reaches(others) || regives(change)) {",
    replace: "    if (opaque || reaches(others)) {",
    tests: WEIGHT_TESTS,
  },
];

export const MUTATIONS: readonly Mutation[] = [
  {
    name: "a file new since the reach map was made counts as reached by the tests of its package's built code",
    file: "packages/metrics/src/affected.json",
    find: '  [\n    "rule",\n    ["unmapped", "?c", "?f"],\n    ["changed", "?c", "?f"],\n    ["new_file", "?f"],\n    ["not", ["scoped_new_file", "?c", "?f"]]\n  ],\n',
    replace: "",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a file new since the reach map was made counts as reached when read by function",
    file: "packages/metrics/src/affected.json",
    find: '  [\n    "rule",\n    ["unmapped", "?c", "?f"],\n    ["touched", "?c", "?f"],\n    ["new_file", "?f"],\n    ["not", ["scoped_new_file", "?c", "?f"]]\n  ],\n',
    replace: "",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a test file the reach map lacks is picked only for the files it was seen to reach",
    file: "packages/metrics/src/reach.ts",
    find: "repository: true,\n            seconds: slowestIn(folder),",
    replace:
      "            repository: false,\n            seconds: slowestIn(folder),",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a test file the reach map lacks costs no time",
    file: "packages/metrics/src/reach.ts",
    find: "seconds: slowestIn(folder),",
    replace: "            seconds: 0,",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "an answer rests on a stale probe whatever source its claim comes from",
    file: "research/steps/58-si-stale.json",
    find: '    ["stale_source", "?s", "?_"]',
    replace: '    ["stale_source", "?_", "?_"]',
    package: "metrics",
    tests: ["src/tests/stale.test.ts"],
  },
  {
    name: "a change to a file inside a folder a probe reads puts no rule at risk",
    file: "packages/metrics/src/affected.json",
    find: '      ["=", "?p", "."],\n      ["string/startsWith", "?f", ["string/concat", "?p", "/"]]\n    ]\n  ],\n  [\n    "rule",\n    ["under", "?c", "?f", "?p"],\n    ["touched"',
    replace:
      '      ["=", "?p", "."]\n    ]\n  ],\n  [\n    "rule",\n    ["under", "?c", "?f", "?p"],\n    ["touched"',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a probe that reads nothing of the repository protects nothing",
    file: "packages/metrics/src/at-risk.ts",
    find: "return found.length === 0 ? [LION] : [...new Set(found)].sort();",
    replace: "  return ([...(new Set(found))]).sort();",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a rule's head binds the variables of a list written as a call",
    file: core("analysis/lint.ts"),
    find: '["declared", "?w"],\n    ["not", ["rule_head", "?a"]]',
    replace: '["declared", "?w"]',
    tests: ["src/analysis/tests/lint.test.ts"],
  },
  {
    name: "a list written as a call is warned of only when its first variable is unbound",
    file: core("analysis/lint.ts"),
    find: '["scope", "?s"],\n    ["unbound_in", "?p", "?_"]',
    replace: '["scope", "?s"], ["unbound_in", "?p", "?v"]',
    tests: ["src/analysis/tests/lint.test.ts"],
  },
  {
    name: "the lint warns of a list written as a call outside any rule, find, or query",
    file: core("analysis/lint.ts"),
    find: '["inside", "?p", "?s"],\n    ["scope", "?s"],\n    ["unbound_in", "?p", "?_"]',
    replace: '["unbound_in", "?p", "?_"]',
    tests: ["src/analysis/tests/lint.test.ts"],
  },
  {
    name: "the programs an agent tried are not linted",
    file: "packages/metrics/src/variants.ts",
    find: "...ran,\n    ...tried,\n  ];",
    replace: "...(ran)];",
    package: "metrics",
    tests: ["src/tests/variants.test.ts"],
  },
  {
    name: "plain code adds decimals as JavaScript does, so 0.1 + 0.2 is 0.30000000000000004",
    file: core("numbers/exact.ts"),
    find: "const result = a + b;\n    if (\n      Number.isSafeInteger(a) &&\n      Number.isSafeInteger(b) &&\n      Number.isSafeInteger(result)\n    ) {",
    replace: "    const result = a + b;\n    if (Number.isFinite(result)) {",
    package: "metrics",
    tests: ["src/tests/oracle.test.ts"],
  },
  {
    name: "a proof plain code contradicts is not a disagreement",
    file: "packages/metrics/src/oracle.ts",
    find: "if (proved && met.length > 0) {",
    replace: "  if (proved && met.length > 9) {",
    package: "metrics",
    tests: ["src/tests/oracle.test.ts"],
  },
  {
    name: "a value the solver gives that plain code refuses is not a disagreement",
    file: "packages/metrics/src/oracle.ts",
    find: "  if (wrong.length > 0) {",
    replace: "  if (wrong.length > 9) {",
    package: "metrics",
    tests: ["src/tests/oracle.test.ts"],
  },
  {
    name: "a goal that is neither true nor false says it in words of its own",
    file: core("logic/model.ts"),
    find: "expectBoolean(term(model, goal, vars), (value) =>\n    notTruth(instantiate(goal, vars), value)\n  );",
    replace:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
      "expectBoolean(term(model, goal, vars), ((value) => `A filter must be true or false, but ${show(instantiate(goal, vars))} is ${show(value)}.`));",
    tests: [WORDING_TESTS],
  },
  {
    name: "some over an expression that computes with its unknown says it in words of its own",
    file: core("logic/model.ts"),
    find: 'logicError(computesWithUnknown(show(arg), "some"))',
    replace:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
      'logicError(`${show(arg)} computes with a variable that "some" owns. An unknown is described by relation calls.`)',
    tests: [WORDING_TESTS],
  },
  {
    name: "a waiting call of a value that is not a function names the call as the value",
    file: core("logic/model.ts"),
    find: "logicError(notAFunction(fn, instantiate(waiting, vars)))",
    replace: "logicError(notAFunction(instantiate(waiting, vars)))",
    tests: [WORDING_TESTS],
  },
  {
    name: "in over a value that is not a list in a rule does not name its expression",
    file: core("logic/model.ts"),
    find: ": logicError(notList(list, items))",
    replace: ": logicError(notList(items, items))",
    tests: [WORDING_TESTS],
  },
  {
    name: "in over a value that is not a list in plain code does not name its expression",
    file: core("evaluation/special-forms/logic.ts"),
    find: "new Pending(logicError(notList(list, listValue)))",
    replace: "new Pending(logicError(notList(listValue, listValue)))",
    tests: [WORDING_TESTS],
  },
  {
    name: "a query that gives something other than data says it in words of its own",
    file: core("logic/database.ts"),
    find: 'producedNonData("The query", row)',
    replace: 'producedNonData("The answer", row)',
    tests: [WORDING_TESTS],
  },
  {
    name: "a relation declared under a schema's name is told the name is a relation",
    file: core("logic/database.ts"),
    find: 'namedTwice(name, "schema", "relation")',
    replace: 'namedTwice(name, "relation", "schema")',
    tests: [WORDING_TESTS],
  },
  {
    name: "a relation whose columns repeat a name names a column that is not the one repeated",
    file: core("logic/query-options-kernel.ts"),
    find: "if (((names as unknown as readonly unknown[])).indexOf(name) !== idx) {",
    replace:
      "if (((names as unknown as readonly unknown[])).lastIndexOf(name) !== idx) {",
    tests: [WORDING_TESTS],
  },
  {
    name: "a key that repeats a column is told as the columns would be",
    file: core("logic/query-options.ts"),
    find: 'repeats(name, res.column as string, " in its key")',
    replace: 'repeats(name, (res.column as string), "")',
    tests: [WORDING_TESTS],
  },
  {
    name: "a merge that names a column the relation lacks is told as a key would be",
    file: core("logic/query-options.ts"),
    find: 'return noColumn(name, column, "merge", columns);',
    replace: 'return noColumn(name, column, "key", columns);',
    tests: [WORDING_TESTS],
  },
  {
    name: "a rule for a relation a graph algorithm computes is told as a fact is",
    file: core("logic/database.ts"),
    find: 'checkMutableRelation(database, head, "a rule")',
    replace: 'checkMutableRelation(database, head, "a fact")',
    tests: [WORDING_TESTS],
  },
  {
    name: "a rule head that invents and aggregates names no relation",
    file: core("logic/compile.ts"),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "`Rule head ${show(head)}`,\n          aggregated.relation.name",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    replace: '          `Rule head ${show(head)}`,\n          ""',
    tests: [WORDING_TESTS],
  },
  {
    name: "exists whose goal does not mention its variable is told as some is",
    file: core("evaluation/special-forms/logic.ts"),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: 'notMentioned("exists", `?${missing}`, value)',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    replace: 'notMentioned("some", `?${missing}`, value)',
    tests: [WORDING_TESTS],
  },
  {
    name: "a fact form among the changes of assuming is told in words of its own",
    file: core("evaluation/special-forms/logic.ts"),
    find: "const notACall = (value: unknown) => notCalls(form, value);",
    replace:
      'const notACall = (value: unknown) => notCalls("assuming", value);',
    tests: [WORDING_TESTS],
  },
  {
    name: "an assuming with one change and no expression takes the change for its expression",
    file: core("schemas/evaluation.ts"),
    find: 'Schema.Tuple([Schema.Literal("assuming"), Change, Expression]),',
    replace: 'Schema.Tuple([Schema.Literal("assuming"), Change]),',
    tests: [WORDING_TESTS],
  },
  {
    name: "a listing gives a reason of its own for a predicate",
    file: core("logic/listing.ts"),
    find: "return new Unlisted(isPredicate(schema));",
    replace:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
      "return new Unlisted(`${show(schema)} is a predicate, which does not say which values it accepts`);",
    tests: [WORDING_TESTS],
  },
  {
    name: "the solver gives a reason of its own for schema/open without a rest",
    file: core("logic/symbols.ts"),
    find: "return new Shapeless(openWithoutRest(schema));",
    replace:
      'return new Shapeless("schema/open with no schema for the rest allows any other keys or items");',
    tests: [WORDING_TESTS],
  },
  {
    name: "the messages by rule take a rule one message states for one stated in several wordings",
    file: "packages/metrics/src/message-rules.json",
    find: '[\n      "number/greaterThan",\n      [\n        "array/length",\n        "?ts"\n      ],\n      1\n    ]',
    replace: '["number/greaterThan", ["array/length", "?ts"], 0]',
    package: "metrics",
    tests: ["src/tests/message-rules.test.ts"],
  },
  {
    name: "the messages by rule offer to unify a rule kept in several wordings on purpose",
    file: "packages/metrics/src/message-rules.json",
    find: '[\n      "several",\n      "?r",\n      "?k",\n      "?s",\n      "?ts"\n    ],\n    [\n      "not",\n      [\n        "kept",\n        "?r",\n        "?_"\n      ]\n    ]',
    replace:
      '["several", "?r", "?k", "?s", "?ts"],\n    ["not", ["kept", "?_", "?r"]]',
    package: "metrics",
    tests: ["src/tests/message-rules.test.ts"],
  },
  {
    name: "a row read through a later goal comes once for each row of the later goal that fits it",
    file: core("logic/model.ts"),
    find: "    const slots = new Set<number>();\n    for (const tuple of tuples) {\n      const slot = this.slots.get(valueKey(tuple));\n      if (slot !== undefined) {\n        slots.add(slot);",
    replace:
      "    const slots: number[] = [];\n    for (const tuple of tuples) {\n      const slot = this.slots.get(valueKey(tuple));\n      if (slot !== undefined) {\n        slots.push(slot);",
    tests: [JOIN_TESTS],
  },
  {
    name: "a goal is read through a later goal that holds only some of the variables it binds",
    file: core("logic/model.ts"),
    find: "fits && found.free.every(([, name]) => named.some(([, n]) => n === name))",
    replace: "fits",
    tests: [JOIN_TESTS],
  },
  {
    name: "rows read through a later goal come in the later goal's order",
    file: core("logic/model.ts"),
    find: "return [...slots]\n      .sort((a, b) => a - b)\n      .map((slot) => this.rows[slot] as Tuple);",
    replace: "return [...(slots)].map(((slot) => this.rows[slot] as Tuple));",
    tests: [JOIN_TESTS],
  },
  {
    name: "a later goal's rows are read before they are derived",
    file: core("logic/model.ts"),
    find: "? readable(model, name)",
    replace: "    ? true",
    tests: [JOIN_TESTS],
  },
  {
    name: "a goal is read through a later goal past a filter between them",
    file: core("logic/model.ts"),
    find: "for (let next = from + 1; isPlainGoal(body[next]); next += 1) {\n        places.push(next);\n      }",
    replace:
      "      for (let next = from + 1; next < body.length; next += 1) {\n        if (isPlainGoal(body[next])) {\n          places.push(next);\n        }\n      }",
    tests: [JOIN_TESTS],
  },
  {
    name: "a later goal's rows are read from its relation while a change is followed",
    file: core("logic/model.ts"),
    find: "reader?.rows?.(place) ??\n  negatedRows(model, name)",
    replace: "(negatedRows(model, name))",
    tests: ["src/logic/tests/weights.test.ts"],
  },
  {
    name: "a fraction JSON cannot write counts as data a pair can give",
    file: "packages/metrics/src/pairs.ts",
    find: "  } catch (_err) {\n    return false;\n  }\n};",
    replace: "  } catch (_err) {\n    return true;\n  }\n};",
    package: "metrics",
    tests: ["src/tests/pairs.test.ts"],
  },
  {
    name: "a goal that cannot run says nothing of a list written as a call",
    file: core("logic/compile.ts"),
    find: "  const call = variableCall(literal);\n  return call === undefined",
    replace: "  const call = variableCall(literal);\n  return true",
    tests: ["src/logic/tests/list-patterns.test.ts"],
  },
  {
    name: "a lambda's list of arguments waits for a goal among them instead of asking it",
    file: core("evaluation/special-forms/lambda.ts"),
    find: '  applyIn(makeList, args, "array/make", undefined, undefined);',
    replace:
      '  args.some((arg) => arg instanceof LogicValue)\n    ? new DeferredCall(makeList, "array/make", [...args])\n    : [...args];',
    tests: ["src/evaluation/tests/rest-parameter.test.ts"],
  },
  {
    name: "a property V8 names by its object keeps the object's name",
    file: "packages/metrics/src/functions.ts",
    find: 'return bare.slice(bare.lastIndexOf(".") + 1);',
    replace: "return bare;",
    package: "metrics",
    tests: ["src/tests/functions.test.ts"],
  },
  {
    name: "a reach map is written though a package's tests failed",
    file: "packages/metrics/src/reach.ts",
    find: "return failed.length === 0\n    ? undefined",
    replace: "  return failed.length >= 0\n    ? undefined",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a scale workload past the limit is not named",
    file: "packages/metrics/src/loop.ts",
    find: ".filter((row) => readScale(row, limit) === 1)",
    replace: ".filter((row) => readScale(row, limit) === 2)",
    package: "metrics",
    tests: ["src/tests/loop.test.ts"],
  },
  {
    name: "every check the hook ran is flaky",
    file: "packages/metrics/src/telemetry.ts",
    find: "?.size === 2)",
    replace: "?.size !== 0)",
    package: "metrics",
    tests: ["src/tests/telemetry.test.ts"],
  },
  {
    name: "a check that failed once it passed is not flaky",
    file: "packages/metrics/src/telemetry.ts",
    find: "(outcomes.get(key) ?? new Set()).add(run.passed)",
    replace: "((outcomes.get(key) ?? new Set())).add(true)",
    package: "metrics",
    tests: ["src/tests/telemetry.test.ts"],
  },
  {
    name: "a test that ran a changed function is not picked for it",
    file: "packages/metrics/src/affected.json",
    find: '    ["function_change", "?c", "?f", "?n"],\n    ["reaches_function", "?t", "?f", "?n"]\n  ],',
    replace:
      '    ["function_change", "?c", "?f", "?n"],\n    ["reaches_function", "?t", "?f", "?n"],\n    ["=", "?n", "never"]\n  ],',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a changed function no test ran picks none of the tests that reached its file",
    file: "packages/metrics/src/affected.json",
    find: '    ["not", ["reaches_function", "?_", "?f", "?n"]],\n    ["reaches", "?t", "?f"]',
    replace:
      '    ["not", ["reaches_function", "?_", "?f", "?n"]],\n    ["reaches", "?t", "?f"],\n    ["=", "?n", "never"]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a test that changed is not picked when its file is read by function",
    file: "packages/metrics/src/affected.json",
    find: '    ["touched", "?c", "?t"],\n    ["test", "?t", "?_", "?_"]',
    replace: '    ["touched", "?c", "?t"],\n    ["test", "?c", "?_", "?_"]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a line goes to the outermost named function around it",
    file: "packages/metrics/src/functions.ts",
    find: "best === undefined || named.end - named.start < best.end - best.start",
    replace:
      "best === undefined || named.end - named.start > best.end - best.start",
    package: "metrics",
    tests: ["src/tests/functions.test.ts"],
  },
  {
    name: "a changed comment changes the whole file",
    file: "packages/metrics/src/functions.ts",
    find: 'if (COMMENT.test(lines[at - 1] ?? "")) {',
    replace: 'if (COMMENT.test((lines[(at - 1)] ?? "")) && false) {',
    package: "metrics",
    tests: ["src/tests/functions.test.ts"],
  },
  {
    name: "an exported constant touches only the functions that use it",
    file: "packages/metrics/src/functions.ts",
    find: "if (!isVariableStatement(statement) || isExported(statement)) {",
    replace: "if (!(isVariableStatement(statement))) {",
    package: "metrics",
    tests: ["src/tests/functions.test.ts"],
  },
  {
    name: "a pair's inner row keeps the relations it declares under their names",
    file: "packages/metrics/src/pairs.ts",
    find: "return variable || relations.has(form) ?",
    replace: "return variable ?",
    package: "metrics",
    tests: ["src/tests/pairs.test.ts"],
  },
  {
    name: "a pair's inner row keeps its own variables",
    file: "packages/metrics/src/pairs.ts",
    find: 'const variable = form.startsWith("?") && form !== X && form !== "?_";',
    replace: "const variable = false;",
    package: "metrics",
    tests: ["src/tests/pairs.test.ts"],
  },
  {
    name: "a pair's exception where a row cannot stand is no surprise",
    file: "packages/metrics/src/pairs.ts",
    find: 'return verdict === "same" || verdict === "skipped";',
    replace: 'return verdict === "same";',
    package: "metrics",
    tests: ["src/tests/pairs.test.ts"],
  },
  {
    name: "a failed try whose message no cause's words hold is not counted",
    file: "packages/metrics/src/agent-errors.json",
    find: '["cause", "?t", "?n", "other"],\n    ["attempt", "?t", "?n", "?m"],',
    replace:
      '["cause", "?t", "?n", "other"],\n    ["attempt", "?t", "?n", "?m"],\n    ["=", "?m", "never"],',
    package: "metrics",
    tests: ["src/tests/corpus-agents.test.ts"],
  },
  {
    name: "a failed try whose message holds two causes' words is counted under neither",
    file: "packages/metrics/src/agent-errors.json",
    find: '["says", "?w", "?c"],\n    ["string/includes", "?m", "?w"]\n  ],',
    replace:
      '["says", "?w", "?c"],\n    ["string/includes", "?m", "?w"],\n    ["not", ["and", ["says", "?v", "?d"], ["string/includes", "?m", "?v"], ["not", ["=", "?d", "?c"]]]]\n  ],',
    package: "metrics",
    tests: ["src/tests/corpus-agents.test.ts"],
  },
  {
    name: "the agent is not told the inputs' values",
    file: "packages/metrics/src/corpus-agents.ts",
    find: "JSON.stringify(task.inputs[name])",
    replace: '""',
    package: "metrics",
    tests: ["src/tests/corpus-agents.test.ts"],
  },
  {
    name: "a try's message is lost when it is read back",
    file: "packages/metrics/src/corpus-agents.ts",
    find: '...(typeof error === "string" ? { error } : {}),',
    replace: "",
    package: "metrics",
    tests: ["src/tests/corpus-agents.test.ts"],
  },
  {
    name: "how many first tries ran is read as none",
    file: "packages/metrics/src/loop.ts",
    find: "firstRan: agents.firstRan",
    replace: '"firstRan": 0',
    package: "metrics",
    tests: ["src/tests/loop.test.ts"],
  },
  {
    name: "how many agents' first tries ran is no score",
    file: "packages/metrics/src/loop.ts",
    find: 'label.startsWith("agents\' first tries that ran, ");',
    replace: '      label.startsWith("agents\' first tries that never ran, ");',
    package: "metrics",
    tests: ["src/tests/loop.test.ts"],
  },
  {
    name: "an experiment that fixes the problem it targets is a miss",
    file: reasoning("assets/core.json"),
    find: '["targets", "?d", "?v", "?p", "?b"],\n    ["aims", "?b", "?p", "?q", "?predicted"],\n    ["answer_in", "?v", "?q", "?predicted", "?_"]\n  ],',
    replace:
      '["targets", "?d", "?v", "?p", "?b"],\n    ["aims", "?b", "?p", "?q", "?predicted"],\n    ["answer_in", "?v", "?q", "?predicted", "?_"],\n    ["=", "?d", "nothing"]\n  ],',
    ...REASONING_TESTS,
  },
  {
    name: "a module's entries are named only when they are functions",
    file: core("modules/index.ts"),
    find: "    const [key, value] = entry;",
    replace:
      '    const [key, value] = entry;\n    if (typeof value !== "function") {\n      continue;\n    }',
    tests: ["src/modules/tests/index.test.ts"],
  },
  ...WEIGHTS,
  ...SCALING,
  research(
    "a lead covers only questions written exactly as it pursues them",
    '["schema/fits?", "?q", ["schema/open", "?p"]],',
    '["schema/fits?", "?q", "?p"],'
  ),
  research(
    "a lead covers the senses the reader set aside",
    '["schema/fits?", "?q", ["schema/open", "?p"]],\n    ["not", ["set_aside", "?q", "?_", "?_", "?_"]]',
    '["schema/fits?", "?q", ["schema/open", "?p"]]'
  ),
  research(
    "a lead is done when one publisher answers it",
    '["covered", "?l", "?p", "?q"],\n    ["corroborated", "?q", "?_"]',
    '["covered", "?l", "?p", "?q"],\n    ["backing", "?q", "?_", "?_"]'
  ),
  research(
    "a lead is done when any one question it pursues is firm",
    '["not", ["and", ["pursues", "?l", "?p"], ["not", ["firm", "?l", "?p"]]]]',
    '["firm", "?l", "?_"]'
  ),
  research(
    "a lead does not wait for the reader's choice of a sense",
    '["base", "?q", "?base"],\n    ["ambiguous", "?base", "?key", "?_"]',
    '["base", "?q", "?base"],\n    ["ambiguous", "?base", "?key", "?_"],\n    ["=", 1, 2]'
  ),
  research(
    "a source that only relays pays off for a lead",
    '["not", ["attributed", "?c", "?_"]],\n    ["answer", "?q", "?_", "?c"],\n    ["covered", "?l", "?_", "?q"]',
    '["answer", "?q", "?_", "?c"],\n    ["covered", "?l", "?_", "?q"]'
  ),
  research(
    "sources read for a lead before its last payoff still count as misses",
    '["not", ["paid_off", "?l", "?s"]],\n    [\n      "not",\n      [\n        "and",\n        ["last_payoff", "?l", "?last"],\n        ["number/lessThan", "?n", "?last"]\n      ]\n    ]',
    '["not", ["paid_off", "?l", "?s"]]'
  ),
  research(
    "a lead out of patience stays live",
    '["not", ["done", "?l"]],\n    ["not", ["exhausted", "?l"]],',
    '["not", ["done", "?l"]],'
  ),
  research(
    "a lead that names no patience gets none",
    "quoted(lead.patience ?? PATIENCE)",
    "quoted(lead.patience ?? null)",
    "scripts/record.mjs"
  ),
  research(
    "the sources read for leads are all numbered from the start",
    "stepOf(notes, readBefore(basename(path)) + 1)",
    "stepOf(notes, 1)",
    "scripts/record.mjs"
  ),
  research(
    "a step's sources are numbered after the steps that come after it",
    'file.endsWith(".json") && file < name',
    'file.endsWith(".json")',
    "scripts/record.mjs"
  ),
  {
    name: "an equality rule is not kept as the invariant it stands for",
    file: core("logic/database.ts"),
    find: "(invariants) => addRules(database, rules, invariants)",
    replace: "((_invariants) => addRules(database, rules, []))",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "an equality rule merges apart from the group that invents what it meets",
    file: core("logic/strata.ts"),
    find: "invEdges.add(name);",
    replace: "(invEdges).has(name);",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "every invented value counts as meeting an equality rule",
    file: core("logic/strata.ts"),
    find: "(col) => equated.has(col)",
    replace: "((col) => col.length > 0)",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "an equality rule never runs, and only holds as its invariant",
    file: core("logic/strata.ts"),
    find: "): string | undefined => inventorsReaching(rules, rule)[0];",
    replace: "): string | undefined => undefined;",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "a message shows a host value JSON cannot hold as JSON text",
    file: core("logic/terms.ts"),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "return callee ?? `<${kindOf(value)}>`;",
    replace:
      '    return callee ?? (typeof value === "function" ? "<function>" : value);',
    tests: [HOST_VALUE_TESTS],
  },
  {
    name: "a message calls every host object an object",
    file: core("logic/terms.ts"),
    find: 'return Object.getPrototypeOf(value)?.constructor?.name ?? "object";',
    replace: '    return "object";',
    tests: [HOST_VALUE_TESTS],
  },
  {
    name: "a string that starts with a control character reads as an unknown",
    file: core("logic/terms.ts"),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "    return value.charCodeAt(0) === 0 ? `\\u0000${value}` : value;",
    replace: "    return value;",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "exists shares its variables with the goal around it",
    file: core("logic/compile.ts"),
    find: "return replaceVariables(goal, ({ name }) => renamed.get(name));",
    replace: "  return goal;",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "a value made in a cycle of columns is allowed",
    file: core("logic/database.ts"),
    find: "made &&\n      component.get(from) !== undefined &&",
    replace: "      false &&\n      component.get(from) !== undefined &&",
    tests: [
      ...EXISTENTIAL_TESTS,
      "src/logic/tests/logic.test.ts",
      "src/logic/tests/lattice.test.ts",
    ],
  },
  {
    name: "a goal-directed query rewrites relations that rules invent rows of",
    file: core("logic/magic.ts"),
    find: "const plain = rule.aggregates.length === 0 && rule.invents === undefined;",
    replace: "    const plain = rule.aggregates.length === 0;",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "what some describes keeps the values the answer gives its variables out",
    file: core("logic/model.ts"),
    find: "...standing(goal).filter((name) => !vars.has(name))",
    replace: "...(standing(goal))",
    tests: EXISTENTIAL_TESTS,
  },
  {
    name: "find does not sort what it found",
    file: core("logic/model.ts"),
    find: "values.sort(compareValues)",
    replace: "      values\n",
  },
  {
    name: "find in plain code does not sort what it found",
    file: core("logic/database.ts"),
    find: "(values) => values.sort(compareValues)",
    replace: "((values) => values)",
  },
  {
    name: "a match that two alternatives find counts twice",
    file: core("logic/model.ts"),
    find: "return distinct(found);",
    replace: "    return found;",
  },
  {
    name: "a question has no variables of its own",
    file: core("logic/compile.ts"),
    find: "return term.variables.filter((name) => scope.has(name));",
    replace: "    return term.variables;",
  },
  {
    name: "anonymous variables of a tested goal must match each other",
    file: core("logic/model.ts"),
    find: 'const named = found.free.filter(([, name]) => !name.startsWith("_"));',
    replace: "const named = found.free;",
  },
  {
    name: "a lambda runs before a question in its argument is asked",
    file: core("evaluation/special-forms/function.ts"),
    find: "if (args.some(asks) && lambdaInfo(fn) !== undefined) {",
    replace: "    if (false && lambdaInfo(fn) !== undefined) {",
  },
  {
    name: "a question reads a relation's rows before they are derived",
    file: core("logic/model.ts"),
    find: "const pending =\n    negated === undefined ? toRead(model, atom.relation) : undefined;",
    replace: "const pending = undefined;",
  },
  {
    name: "a relation goal reads a relation's rows before they are derived",
    file: core("logic/model.ts"),
    find: "  const pending =\n    rows === undefined ? toRead(model, literal.relation) : undefined;\n  const match = Effect.suspend(() => {\n    const block = joinBlock(model, body, at, reader, optimistic);\n    if (block !== undefined) {\n      const afterBlock =",
    replace:
      "  const pending = undefined as ReturnType<typeof toRead>;\n  const match = Effect.suspend(() => {\n    const block = joinBlock(model, body, at, reader, optimistic);\n    if (block !== undefined) {\n      const afterBlock =",
  },
  {
    name: "a copy's guard waits for the variables of a question it holds, which are the question's own",
    file: core("logic/magic.ts"),
    find: "for (; at < body.length && !isEvaluable(guard, known, scope); at += 1) {",
    replace:
      "  for (; !guard.variables.every((name) => known.has(name)); at += 1) {",
    tests: ["src/logic/tests/goal-directed.test.ts"],
  },
  {
    name: "a query's argument is not known when a question in it has variables of its own",
    file: core("logic/magic.ts"),
    find: "? isQuery && isEvaluable(term, bound, scope)",
    replace: "    ? isQuery && term.variables.every((name) => bound.has(name))",
    tests: ["src/logic/tests/known-arguments.test.ts"],
  },
  {
    name: "anonymous variables are not given names of their own",
    file: core("logic/compile.ts"),
    find: "  return isBinder(goal) ? goal.map(fresh) : goal;",
    replace: "  return goal;",
  },
  {
    name: "a rule may ask about a relation that depends on its own head",
    file: core("logic/database.ts"),
    find: "const question = nonPlainComponent\n    ? asked(rule.body, headArgs).find(inCycle)\n    : forbiddenQuestions(rule.body, headArgs, component)[0];",
    replace: "const question = (asked([], [])).find(inCycle);",
  },
  {
    name: "derived rows stay as they were through a change to the facts",
    file: core("logic/database.ts"),
    find: "if (model === undefined || isModelRunning(model)) {\n      invalidateDatabaseModel(database);\n      return Effect.succeed(undefined);\n    }\n    if (goals.size",
    replace:
      "  if (true) {\n    return Effect.succeed(undefined);\n  }\n  if (goals.size",
  },
  {
    name: "a question may go through recursion when it runs",
    file: core("logic/model.ts"),
    find: 'return state === "running"\n    ? logicError(',
    replace: '  return state === "never"\n    ? logicError(',
  },
  {
    name: "an aggregate of a find combines the rule's matches",
    file: core("modules/aggregate.ts"),
    find: 'isForm(values, "find")',
    replace: '      isForm(values, "not")',
  },
  {
    name: "a call too deep for the stack starts again at its bottom",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "  if (depth >= DEEPEST) {",
    replace: "  if (false) {",
    tests: ["src/evaluation/tests/compiled.test.ts"],
  },
  {
    name: "a call in tail position keeps nothing of its caller",
    file: core("evaluation/special-forms/cond.ts"),
    find: "return (results[at] as Compiled)(environment, depth);",
    replace:
      "        return andThen((results[at] as Compiled)(environment, depth), depth, (kept) => kept);",
    tests: ["src/evaluation/tests/compiled.test.ts"],
  },
  {
    name: "a library function's Effect runs in the scope of the call",
    file: core("evaluation/compiled.ts"),
    find: ": Effect.provideService(effect, LionEnvironmentService, environment)",
    replace: "      : effect",
    tests: ["src/evaluation/tests/compiled.test.ts"],
  },
  {
    name: "the compiled evaluator gives assuming no answers",
    file: core("evaluation/base-forms/array.ts"),
    find: "assuming: (form, scope) => inEffect(evaluateAssuming)(form, scope),",
    replace: "  assuming: () => () => [],",
    tests: ["src/evaluation/tests/compiled.test.ts"],
  },
  {
    name: "compiled code goes on after a node that needed Effect",
    file: core("evaluation/compiled.ts"),
    find: "runAll(nodes, environment, 0, at + 1, {",
    replace: "            runAll(nodes, environment, 0, nodes.length, {",
    tests: ["src/evaluation/tests/compiled.test.ts"],
  },
  {
    name: "a begin goes on past a part that waits, which then never runs",
    file: core("evaluation/special-forms/begin.ts"),
    find: "made instanceof LogicValue\n      ? resolveLogic(\n          made,\n          () => suspend(form, environment, self, scope),\n          () => toEffect(from(at + 1, environment, 0))\n        )\n      : from(at + 1, environment, depth)",
    replace: "from((at + 1), environment, depth)",
    tests: ["src/logic/tests/waiting.test.ts"],
  },
  {
    name: "a begin goes on past a question while a rule is written, so what the question holds never runs",
    file: core("evaluation/asking.ts"),
    find: "writing ? onWait() : onQuestion(value)",
    replace: "onQuestion(value)",
    tests: ["src/logic/tests/waiting.test.ts"],
  },
  {
    name: "a program waits as a whole for a definition of a value that waits",
    file: core("evaluation/evaluate.ts"),
    find: "? compileBegin(program, scope, true)",
    replace: "    ? compileBegin(program, scope, false)",
    tests: [
      "src/logic/tests/waiting.test.ts",
      "src/evaluation/tests/special-forms/begin.test.ts",
    ],
  },
  {
    name: "a begin among a program's forms waits as a whole",
    file: core("evaluation/special-forms/begin.ts"),
    find: "spliced && isBegin(arg, scope)",
    replace: "    false && isBegin(arg, scope)",
    tests: [
      "src/evaluation/tests/special-forms/begin.test.ts",
      "src/evaluation/tests/compiled.test.ts",
    ],
  },
  {
    name: "cond does not ask a goal it tests",
    file: core("evaluation/special-forms/cond.ts"),
    find: "toEffect(decide(Boolean(answered), at, environment, 0))",
    replace: "              toEffect(decide(true, at, environment, 0))",
  },
  {
    name: "a goal that a callback returns is not asked",
    file: core("evaluation/special-forms/function.ts"),
    find: "return isQuestion(value)",
    replace: "  return false\n",
  },
  {
    name: "= does not ask a goal among its operands",
    file: core("evaluation/asking.ts"),
    find: ": yield* Effect.forEach(operands, answer);",
    replace: "      : operands;",
  },
  {
    name: "a record does not ask a goal among its values",
    file: core("evaluation/base-forms/record.ts"),
    find: ": Effect.all(Record.map(record, answer))",
    replace: "          : Effect.succeed(record)",
  },
  {
    name: "a fact does not ask a goal among its arguments",
    file: core("evaluation/special-forms/logic.ts"),
    find: "  call.args.some(isQuestion)",
    replace: "  call.args.some(() => false)",
  },
  {
    name: "why writes a question's own variables as ?_",
    file: core("logic/terms.ts"),
    find: ": shownName(variable)",
    replace: ': "?_"',
  },
  {
    name: "a rule works out a question while it is being written",
    file: core("evaluation/special-forms/function.ts"),
    find: "return closed.slice(1).some(isLive)",
    replace: "    return closed.slice(1).some(() => false)",
  },
  {
    name: "a constant call that fails fails the rule while it is written",
    file: core("evaluation/special-forms/function.ts"),
    find: "writing ? waiting(fn, args, callee) : Effect.fail(error)",
    replace: "              Effect.fail(error)",
  },
  {
    name: "match does not ask the goal it is given",
    file: core("evaluation/special-forms/match.ts"),
    find: "against(a, environment)",
    replace: "against(true, environment)",
  },
  {
    name: "assuming makes its changes in the database itself",
    file: core("logic/database.ts"),
    find: "      copy.facts.set(name, facts.clone());",
    replace: "      copy.facts.set(name, facts);",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming checks the changes it assumes against the invariants",
    file: core("logic/database.ts"),
    find: 'if (resolved === "clone") {\n    copy.invariants = [...database.invariants];\n    copy.revision = database.revision;\n  }',
    replace:
      '  copy.invariants = [...(database.invariants)];\n  if (resolved === "clone") {\n    copy.revision = database.revision;\n  }',
    tests: [...ASSUMING_TESTS, "src/logic/tests/waiting.test.ts"],
  },
  {
    name: "assuming leaves out its changes",
    file: core("logic/database.ts"),
    find: "yield* makeChange(copy, change);",
    replace: "        yield* Effect.void;",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming makes a rule form written in a fact change",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (isTaken(item)) {",
    replace: '        if (form === "retract" && isTaken(item)) {',
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming keeps the invariant an assumed equality rule holds as",
    file: core("logic/database.ts"),
    find: "return Effect.flatMap(compileRule(head, body), (rules) =>\n      addRules(database, rules)\n    );",
    replace: "    return addRule(database, head, body);",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming adds and takes back rules in the database itself",
    file: core("logic/database.ts"),
    find: "yield* makeChange(copy, change);",
    replace:
      '        yield* makeChange(change.form === "fact" ? copy : database, change);',
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming in a rule makes a rule it holds without the values the rule bound",
    file: core("logic/model.ts"),
    find: "Effect.succeed(substitute(change, vars) as LogicForm)",
    replace: "Effect.succeed(change)",
    tests: ASSUMING_TESTS,
  },
  {
    name: "a rule that asks assuming is followed through a change as other rules are",
    file: core("logic/maintain.ts"),
    find: "termsOf(rule).some((term) => isOpaque(term) || assumes(term))",
    replace: "      termsOf(rule).some((term) => isOpaque(term))",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming asks its expression of the database as it is",
    file: core("logic/database.ts"),
    find: "return yield* reading(copy, (model) =>\n        withBeforeModel(model, prev, answer(model, expression))\n      );",
    replace:
      "  return yield* reading(database, ((model) => withBeforeModel(model, prev, answer(model, expression))));",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming in a rule asks its expression without the values the rule bound",
    file: core("logic/model.ts"),
    find: "return yield* assume(changes, substitute(question.parts.at(-1), vars));",
    replace: "return yield* assume(changes, question.parts.at(-1));",
    tests: ASSUMING_TESTS,
  },
  {
    name: "assuming as a goal holds whatever its expression gives",
    file: core("logic/model.ts"),
    find: "const holdsAssuming = (\n  model: Model,\n  goal: LogicForm,\n  vars: Vars\n): LogicEffect<boolean> =>\n  expectBoolean(assumed(model, goal, vars), (value) =>\n    conditionGoalMsg(show(instantiate(goal, vars)), show(value))\n  );",
    replace:
      "const holdsAssuming = (model: Model, goal: LogicForm, vars: Vars): LogicEffect<boolean> =>\n  Effect.map(assumed(model, goal, vars), (() => true));",
    tests: ASSUMING_TESTS,
  },
  {
    name: "a fact of a relation that merges replaces the fact its key has",
    file: core("logic/database.ts"),
    find: "if (key !== undefined && merge === undefined) {",
    replace: "  if (key !== undefined) {",
    tests: MERGE_TESTS,
  },
  {
    name: "a relation that merges starts from its facts as rows",
    file: core("logic/model.ts"),
    find: "return model.base === undefined && !merges\n    ? model.facts.get(name)\n    : undefined;",
    replace:
      "return model.base === undefined ? model.facts.get(name) : undefined;",
    tests: MERGE_TESTS,
  },
  {
    name: "a change to the facts of a relation that merges is followed as a change to its rows",
    file: core("logic/database.ts"),
    find: "candidates.has(name) ? factsName(name) : name,",
    replace: "      name,",
    tests: [...MERGE_TESTS, CANDIDATE_TESTS],
  },
  {
    name: "a plain head of a relation that merges does not merge",
    file: core("logic/compile.ts"),
    find: "return kind === undefined ||",
    replace: "      return true ||",
    tests: MERGE_TESTS,
  },
  {
    name: "a strict constraint over whole numbers is read as one that is not",
    file: core("logic/solver.ts"),
    find: 'return { coefficients, constant: c.relation === ">" ? value - 1n : value };',
    replace: "  return { coefficients, constant: value };",
    tests: SOLVER_TESTS,
  },
  {
    name: "the Omega test's dark shadow is its real shadow",
    file: core("logic/solver.ts"),
    find: "const dark = shadowOf(lower, upper, others, (a, b) => (a - 1n) * (b - 1n));",
    replace: "  const dark = shadowOf(lower, upper, others, () => 0n);",
    tests: SOLVER_TESTS,
  },
  {
    name: "the Omega test never tries the grey shadow",
    file: core("logic/solver.ts"),
    find: "    for (let i = 0n; i <= last; i += 1n) {",
    replace: "    for (let i = 0n; i < 0n; i += 1n) {",
    tests: SOLVER_TESTS,
  },
  {
    name: "a value that is not equal to another is only above it",
    file: core("logic/solver.ts"),
    find: '{ linear: times(c.linear, negate(ONE)), relation: ">" as const }',
    replace: '{ "linear": c.linear, "relation": ">" as const }',
    tests: SOLVER_TESTS,
  },
  {
    name: "Fourier and Motzkin's method forgets that a bound is strict",
    file: core("logic/solver.ts"),
    find: 'relation: l.relation === ">" || u.relation === ">" ? ">" : ">="',
    replace: '"relation": ">="',
    tests: SOLVER_TESTS,
  },
  {
    name: "an equation whose coefficients divide its constant unevenly can hold",
    file: core("logic/solver.ts"),
    find: "if (w.constant % g !== 0n) {",
    replace: "  if (false) {",
    tests: SOLVER_TESTS,
  },
  {
    name: "number/subtract on unknowns adds",
    file: core("logic/symbolic.ts"),
    find: "foldPolysSync(rest, first as NumberSym, polyTrySub, name)",
    replace: "foldPolysSync(rest, (first as NumberSym), polyTryAdd, name)",
    tests: SOLVING_TESTS,
  },
  {
    name: "number/absolute of an unknown forgets the negative case",
    file: core("logic/symbolic.ts"),
    find: "return guardedCases([\n      [x, ge],\n      [polyScale(x, negate(ONE)), lt],\n    ]);",
    replace: "  return guardedCases([[x, ge], [x, lt]]);",
    tests: SOLVING_TESTS,
  },
  {
    name: "number/min and number/max of unknowns choose the other one",
    file: core("logic/symbolic.ts"),
    find: "const ahead = greatest ? polySub(chosen, other) : polySub(other, chosen);",
    replace:
      "      const ahead = greatest ? polySub(other, chosen) : polySub(chosen, other);",
    tests: SOLVING_TESTS,
  },
  {
    name: "a cond on unknowns forgets that its earlier tests failed",
    file: core("logic/symbolic.ts"),
    find: "before = and(before, not(holds));",
    replace: "      before = and(before, TRUE);",
    tests: SOLVING_TESTS,
  },
  {
    name: "a solver step binds none of the variables a rule head needs",
    file: core("logic/compile.ts"),
    find: "needed === undefined ||\n      needed.has(name)",
    replace: "((needed === undefined) || false)",
    tests: SOLVING_TESTS,
  },
  {
    name: "a solver step with nothing to keep keeps every answer",
    file: core("logic/model.ts"),
    find: "recordSolvedAnswers(out, vars, names, answers);\n    }\n    return [...out.values()];",
    replace:
      "    recordSolvedAnswers(out, vars, names, answers);\n  }\n  return first ? [vars] : [...(out.values())];",
    tests: SOLVING_TESTS,
  },
  {
    name: "a goal the solver cannot decide is refused instead of waiting for values",
    file: core("logic/model.ts"),
    find: "waiting.push({ goal, why: done.failure });\n        return undefined;",
    replace:
      '    return yield* Effect.fail(new LogicError({ "message": done.failure }));',
    tests: SOLVING_TESTS,
  },
  {
    name: "the goals that wait for a solver step's values never run",
    file: core("logic/model.ts"),
    find: "answers = yield* testEach(model, goal, answers);",
    replace: "      answers = yield* Effect.succeed(answers);",
    tests: SOLVING_TESTS,
  },
  {
    name: "a goal that waits runs on one value of each variable it needs",
    file: core("logic/model.ts"),
    find: "const listedLeaves = [\n        ...new Set([...answered, ...leavesOfChosen(needs, chosen)]),\n      ];",
    replace: "const listedLeaves = [...(new Set([...(answered)]))];",
    tests: SOLVING_TESTS,
  },
  {
    name: "a second '=' about a variable a solver step defines is dropped",
    file: core("logic/model.ts"),
    find: "        !(\n          isTypingLiteral(step, literal) ||\n          step.defines.some(([, , by]) => by === literal)\n        )",
    replace:
      '        !(isTypingLiteral(step, literal) || isForm(literal, "="))',
    tests: SOLVING_TESTS,
  },
  {
    name: "a schema made from a value the solver works out is read as if it were known",
    file: core("logic/symbolic.ts"),
    find: "      if (mentions(second, context)) {",
    replace: "      if (false) {",
    tests: SOLVING_TESTS,
  },
  {
    name: "choosing one case of each builds every way before it checks how many",
    file: core("logic/symbols.ts"),
    find: "if (next.length > MOST_WAYS) {",
    replace:
      "        // Stops at the first way past the most, before making the rest.\n        if (false) {",
    tests: SOLVING_TESTS,
  },
  {
    name: "a find binds only the solved values its template shows",
    file: core("logic/compile.ts"),
    find: "  const planned = plan(goal, outer);",
    replace:
      "  const planned = plan(goal, outer, new Set(termVariables(template)));",
    tests: SOLVING_TESTS,
  },
  {
    name: "a rule that aggregates binds only the solved values its head shows",
    file: core("logic/compile.ts"),
    find: "aggregating\n        ? undefined",
    replace: "      false\n        ? undefined",
    tests: SOLVING_TESTS,
  },
  {
    name: "a variable a solver step defines takes the value of its first case only",
    file: core("logic/model.ts"),
    find: "product(given.map((name) => choice.symbols.get(name) as Cases)).flatMap(",
    replace:
      "(product(given.map(((name) => (choice.symbols.get(name) as Cases).slice(0, 1))))).flatMap(",
    tests: SOLVING_TESTS,
  },
  {
    name: "a fold on solved values steps from its first value each time",
    file: core("logic/symbolic.ts"),
    find: "const last = way.states.at(-1) as Sym;",
    replace: "        const last = way.states[0] as Sym;",
    tests: SOLVING_TESTS,
  },
  {
    name: "array/some? and array/every? on solved values swap",
    file: core("logic/symbolic.ts"),
    find: "truthSym(some ? holds.reduce(or, FALSE) : holds.reduce(and, TRUE))",
    replace:
      "            truthSym(some ? holds.reduce(and, TRUE) : holds.reduce(or, FALSE))",
    tests: SOLVING_TESTS,
  },
  {
    name: "a variable in takes from a solved list is only its first item",
    file: core("logic/symbolic.ts"),
    find: "      if (pinned.length > 0) {",
    replace: "      if (at === 0 && pinned.length > 0) {",
    tests: SOLVING_TESTS,
  },
  {
    name: "a variable in takes from a solved list need not be one of its items",
    file: core("logic/model.ts"),
    find: "const kept =\n        cases !== undefined &&\n        (!taken ||",
    replace: "const kept = (cases !== undefined) && (true ||",
    tests: SOLVING_TESTS,
  },
  {
    name: "in as a test of a solved list never holds",
    file: core("logic/symbolic.ts"),
    find: 'binaryCases(elements, lists, (el, list) =>\n    orEqualAnySync(el, listOfSync(list, "in"), context)\n  );',
    replace:
      '  binaryCases(elements, lists, ((_el, list) => (listOfSync(list, "in"), FALSE)));',
    tests: SOLVING_TESTS,
  },
  {
    name: "array/reductions repeats its first value",
    file: core("modules/array.ts"),
    find: "  states.push(next);",
    replace: "  states.push(states[0]);",
    tests: ["src/modules/tests/array.test.ts"],
  },
  {
    name: "array/some? and array/every? never stop early",
    file: core("modules/array.ts"),
    find: "if (\n        (yield* booleanResult(name, show(item), yield* call(fn, item))) === want\n      ) {",
    replace:
      "    if ((yield* booleanResult(name, show(item), (yield* call(fn, item)))) === want && false) {",
    tests: ["src/modules/tests/array.test.ts"],
  },
  {
    name: "why explains a solved row with values other than the row's",
    file: core("logic/model.ts"),
    find: "const solveStep = (\n  model: Model,\n  asked: Solved,\n  vars: Vars,\n  firstOnly: boolean\n): LogicEffect<readonly Vars[]> =>\n  wrapSolverErrors(\n    Effect.gen(function* () {\n      const step = withKnown(asked, vars);",
    replace:
      "const solveStep = (model: Model, asked: Solved, vars: Vars, firstOnly: boolean): LogicEffect<readonly Vars[]> =>\n  wrapSolverErrors(Effect.gen(function* () {\n  const step = asked;",
    tests: SOLVING_TESTS,
  },
  {
    name: "a schema closed over a lambda is listed when it runs, never solved for",
    file: core("logic/compile.ts"),
    find: "? second.variables.length > 0 || !(first instanceof LogicVariable)",
    replace: "      ? true",
    tests: SOLVING_TESTS,
  },
  {
    name: "a schema computed when the solver's step runs is never listed",
    file: core("logic/model.ts"),
    find: "literal.parts[1] instanceof LogicValue && unlisted(schema) === undefined",
    replace: "false",
    tests: LISTING_TESTS,
  },
  {
    name: "a lambda written where the solver runs is refused",
    file: core("logic/symbolic.ts"),
    find: "    return Effect.succeed(one(closureOf([parameters, body], where)));",
    replace: '    return refused("the form lambda");',
    tests: SOLVING_TESTS,
  },
  {
    name: "the solver runs a library call with the wrong number of arguments",
    file: core("logic/symbolic.ts"),
    find: "if (args.length < least || args.length > most) {",
    replace: "  if (false) {",
    tests: SOLVING_TESTS,
  },
  {
    name: "schema/includes? says yes whatever value fails the other schema",
    file: core("logic/inclusion.ts"),
    find: "if (satisfiable(constraints, sortsOf(constraints, sorts))) {",
    replace: "        if (false) {",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "schema/includes? checks only the first listed value",
    file: core("logic/inclusion.ts"),
    find: "for (const value of values) {",
    replace: "    for (const value of values.slice(0, 1)) {",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "a certificate never tightens a given constraint over whole numbers",
    file: core("logic/certificate.ts"),
    find: "allVarsInteger(line.coefficients.keys(), sorts) &&\n      line.coefficients.size > 0",
    replace: "false",
    tests: ["src/logic/tests/solver.test.ts"],
  },
  {
    name: "tightening a line rounds its constant toward zero, not down",
    file: core("logic/certificate.ts"),
    find: 'constant:\n      relation === "="\n        ? line.constant / g\n        : tightenConstant(line.relation, line.constant, g),',
    replace:
      '"constant": (line.relation === ">" ? line.constant - 1n : line.constant) / g,',
    tests: ["src/logic/tests/solver.test.ts"],
  },
  {
    name: "adding a strict line to a certificate's sum makes it not strict",
    file: core("logic/certificate.ts"),
    find: "    relation = combineRelation(relation, line.relation);",
    replace:
      '    relation = combineRelation(relation, line.relation === ">" ? ">=" : line.relation);',
    tests: ["src/logic/tests/solver.test.ts"],
  },
  {
    name: "the checker lets an inequality be taken away",
    file: core("logic/certificate.ts"),
    find: "    m === undefined ||\n    !isValidMultiplier(line.relation, m)\n  ) {\n    return undefined;",
    replace: "    m === undefined\n  ) {\n    return undefined;",
    tests: ["src/logic/tests/solver.test.ts"],
  },
  {
    name: "an equation that removes a variable keeps its sign whatever it is",
    file: core("logic/certificate.ts"),
    find: "    const sign = e < 0n ? -1n : 1n;",
    replace: "    const sign = 1n;",
    tests: ["src/logic/tests/solver.test.ts"],
  },
  {
    name: "why never shows a certificate",
    file: core("logic/explain.ts"),
    find: "...(certificate === undefined ? {} : { certificate }),",
    replace: "      ...{},",
    tests: SOLVING_TESTS,
  },
  {
    name: "a schema binds its value to a listed value without checking that it fits",
    file: core("logic/model.ts"),
    find: "for (const fit of yield* match(model, schema, each, vars, false)) {",
    replace: "        for (const fit of [vars]) {",
    tests: LISTING_TESTS,
  },
  {
    name: "a listed record always has a key whose schema is optional",
    file: core("logic/listing.ts"),
    find: "optional: inner !== undefined,",
    replace: '"optional": false,',
    tests: LISTING_TESTS,
  },
  {
    name: "schema/anyOf lists only what its first schema lists",
    file: core("logic/listing.ts"),
    find: ": () => parts.flatMap((part) => part());",
    replace: "        : () => parts.slice(0, 1).flatMap((part) => part());",
    tests: LISTING_TESTS,
  },
  {
    name: "the empty list is not among the lists of at most so many items",
    file: core("logic/listing.ts"),
    find: "const lists: unknown[][] = [[]];",
    replace: "        const lists: unknown[][] = [];",
    tests: LISTING_TESTS,
  },
  {
    name: "a named schema met again at the same value lists itself again",
    file: core("logic/listing.ts"),
    find: "      return () => [];",
    replace: "      return listing(named.shape, inward(path));",
    tests: LISTING_TESTS,
  },
  {
    name: "a predicate that says which values it accepts lists none",
    file: core("logic/listing.ts"),
    find: "    return () => allowed;",
    replace: "    return () => [];",
    tests: LISTING_TESTS,
  },
  {
    name: "a list may have more items than the most schema/arrayOf gives",
    file: core("logic/fit.ts"),
    find: "(most === undefined || value.length <= (most as number))",
    replace: "      true",
    tests: [...LISTING_TESTS, "src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/fits? never binds the value it checks",
    file: core("logic/compile.ts"),
    find: "      : unlisted(second) === undefined)",
    replace: "      : false)",
    tests: LISTING_TESTS,
  },
  {
    name: "a schema lists its values even where a relation goal could bind the value",
    file: core("logic/compile.ts"),
    find: "!(atomOf(literal) !== undefined || lists(literal, bound, scope))",
    replace: "!((atomOf(literal) !== undefined))",
    tests: LISTING_TESTS,
  },
  {
    name: "the rest of a record or list is never checked",
    file: core("logic/fit.ts"),
    find: "found.push(...(yield* checkRest(rest, left, at, answered, whole, shift)));",
    replace: "      found.push(answered);",
    tests: REST_TESTS,
  },
  {
    name: "the rest of a record holds the keys the record names too",
    file: core("logic/fit.ts"),
    find: "Object.fromEntries(others.map((key) => [key, value[key]])),",
    replace: "        value,",
    tests: REST_TESTS,
  },
  {
    name: "the rest of a list holds the items the list names too",
    file: core("logic/fit.ts"),
    find: "value.slice(parts.length),",
    replace: "        value,",
    tests: REST_TESTS,
  },
  {
    name: "a problem in the rest of a list is shown at its place in the rest",
    file: core("logic/fit.ts"),
    find: 'typeof step === "number" ? step + shift : step,',
    replace: "              step,",
    tests: REST_TESTS,
  },
  {
    name: "a variable for the rest of a known record is not a pattern",
    file: core("logic/terms.ts"),
    find: "(others.length > 0 && !(first instanceof LogicValue));",
    replace: "    false;",
    tests: REST_TESTS,
  },
  {
    name: "a predicate that answers something other than true still fits",
    file: core("logic/fit.ts"),
    find: ": Effect.succeed(result === true)",
    replace: "        : Effect.succeed(Boolean(result))",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema that asks about itself is never checked again assuming it fits",
    file: core("logic/fit.ts"),
    find: "if (entry.refused === undefined && entry.used && answers.length > 0) {",
    replace: "    if (false) {",
    tests: SELF_REFERENCE_TESTS,
  },
  {
    name: "a schema checked again keeps assuming the value does not fit",
    file: core("logic/fit.ts"),
    find: "entry.assumed = true;",
    replace: "      entry.assumed = false;",
    tests: SELF_REFERENCE_TESTS,
  },
  {
    name: "a schema with no consistent answer answers that the value does not fit",
    file: core("logic/fit.ts"),
    find: "if (entry.refused === undefined && answers.length === 0) {",
    replace: "      if (false) {",
    tests: SELF_REFERENCE_TESTS,
  },
  {
    name: "a schema asked about the same value through a predicate is refused",
    file: core("logic/fit.ts"),
    find: "if (again || sameValue(value, earlier.value)) {",
    replace: "    if (again) {",
    tests: SELF_REFERENCE_TESTS,
  },
  {
    name: "a schema asked about a value no smaller than its own does not fit, and is not refused",
    file: core("logic/fit.ts"),
    find: "earlier.refused ??= { value };",
    replace: "    earlier.used = earlier.used;",
    tests: SELF_REFERENCE_TESTS,
  },
  {
    name: "a predicate that fails fits",
    file: core("logic/fit.ts"),
    find: "() => Effect.succeed(false)",
    replace: "      () => Effect.succeed(true)",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema behind a name is not optional, and is no record to open",
    file: core("logic/terms.ts"),
    find: "  return throughNames(named.shape, seen);",
    replace: "  return schema;",
    tests: [
      "src/logic/tests/schemas.test.ts",
      "src/logic/tests/groups.test.ts",
    ],
  },
  {
    name: "a record's missing key is no problem",
    file: core("logic/fit.ts"),
    find: "    } else if (optional === undefined) {",
    replace: "    } else if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema that comes back to itself is checked forever",
    file: core("logic/fit.ts"),
    find: "  const again = at.open.has(named);",
    replace: "  const again = false && at.open.has(named);",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema that names itself never fits a part of the value",
    file: core("logic/fit.ts"),
    find: "({\n  ...at,\n  open: NOT_OPEN,\n  path: at.write === undefined ? at.path : [...at.path, step],\n})",
    replace:
      '({ ...(at), "path": at.write === undefined ? at.path : [...(at.path), step] })',
    tests: [
      "src/logic/tests/schemas.test.ts",
      "src/logic/tests/groups.test.ts",
    ],
  },
  {
    name: "a list fits a longer list",
    file: core("logic/fit.ts"),
    find: "(rest === NOTHING_LEFT && value.length > parts.length)",
    replace: "    false",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "problems come in the order they were found",
    file: core("logic/fit.ts"),
    find: "out.sort(byPath)",
    replace: "      out",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a part that does not fit does not stop a value from fitting",
    file: core("logic/fit.ts"),
    find: "} else if (at.write === undefined) {\n        return NONE;\n      } else {\n        fits = false;\n      }",
    replace:
      "      } else if (at.write !== undefined) {\n        fits = false;\n      }",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a problem shows the schema where the value belongs",
    file: core("logic/fit.ts"),
    find: "...(value === undefined ? {} : { found: render(value) })",
    replace: '...((value === undefined ? {  } : { "found": write(schema) }))',
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a string that is a name is written like the name",
    file: core("logic/fit.ts"),
    find: "return (schema: unknown) => expression(schema, (text) => names.has(text));",
    replace: "  return (schema: unknown) => expression(schema);",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/allOf checks only its first schema",
    file: core("logic/fit.ts"),
    find: "every(parts, at, vars, (part, answered) => check(part, value, at, answered))",
    replace:
      "    every(parts.slice(0, 1), at, vars, (part, answered) => check(part, value, at, answered))",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/anyOf fits a value that fits none",
    file: core("logic/fit.ts"),
    find: "return found.size === 0\n        ? fail(at, { schema, value })\n        : [...found.values()];",
    replace: "      return found.size === 0 ? [vars] : [...found.values()];",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/arrayOf checks no item",
    file: core("logic/fit.ts"),
    find: "checkEntries(value.entries(), item, at, vars)",
    replace: "checkEntries([], item, at, vars)",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/recordOf checks no value",
    file: core("logic/fit.ts"),
    find: "checkEntries(Object.entries(value), item, at, vars)",
    replace: "checkEntries([], item, at, vars)",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a record fits a record with keys it does not name",
    file: core("logic/fit.ts"),
    find: "  if (rest === NOTHING_LEFT) {\n    for (const key of others) {",
    replace:
      "  if (rest === NOTHING_LEFT) {\n    for (const key of [] as string[]) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/fits? takes the schema for the value",
    file: core("logic/fit.ts"),
    find: "        : yield* fits(values[1], values[0]).pipe",
    replace: "        : yield* fits(values[0], values[1]).pipe",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/assert returns a value that does not fit",
    file: core("modules/schema.ts"),
    find: "message === undefined\n      ? Effect.succeed(wrapFnContract(value, schema, assertValue))\n      : logicError(message)",
    replace:
      "message === undefined || true ? Effect.succeed(wrapFnContract(value, schema, assertValue)) : logicError(message)",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "match takes a branch the value does not fit",
    file: core("evaluation/special-forms/match.ts"),
    find: "if (fit) {",
    replace: "        if (!fit) {",
    tests: [
      "src/logic/tests/schemas.test.ts",
      "src/evaluation/tests/special-forms/match.test.ts",
    ],
  },
  {
    name: "a rule may ask through a named schema about its own head",
    file: core("logic/terms.ts"),
    find: "    return named.definition === undefined ? NONE : [named.definition];",
    replace: "    return NONE;",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a rule may ask through a built schema about its own head",
    file: core("logic/terms.ts"),
    find: "return buildOf(term)?.args ?? NONE;",
    replace: "      return NONE;",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema can be declared again with another shape",
    file: core("logic/database.ts"),
    find: "if (key === undefined || key !== logicKey(declaration.definition)) {",
    replace: "    if (key === undefined) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema can take the name of a relation",
    file: core("logic/database.ts"),
    find: "    if (database.relations.has(name)) {",
    replace: "    if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a relation can take the name of a schema",
    file: core("logic/database.ts"),
    find: '  if (database.schemas.has(name)) {\n    return logicError(namedTwice(name, "schema", "relation"));\n  }',
    replace:
      '  if (false) {\n    return logicError(namedTwice(name, "schema", "relation"));\n  }',
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a broken schema invariant does not say where the answer does not fit",
    file: core("logic/database.ts"),
    find: 'const where =\n    rows.length === 0\n      ? Effect.succeed("")\n      : misfitOf(database, goal, exampleOf(rows));',
    replace: '  const where = Effect.succeed("");',
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "the relation option schema adds no invariant",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (schema !== undefined && rowSchema !== undefined) {",
    replace:
      "    if (false && schema !== undefined && rowSchema !== undefined) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a shape sees names that are redefined after it is declared",
    file: core("evaluation/special-forms/logic.ts"),
    find: "const shape = yield* resolve(definition).pipe(declaring(name));",
    replace:
      "      const shape = yield* evaluate(form).pipe(\n        Effect.provideService(LionEnvironmentService, scope),\n        declaring(name)\n      );",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a shape may ask the database while it is declared",
    file: core("evaluation/special-forms/logic.ts"),
    find: "const shape = yield* resolve(definition).pipe(declaring(name));",
    replace: "      const shape = yield* resolve(definition);",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a later run does not find a schema under its name",
    file: core("evaluation/evaluate.ts"),
    find: "...schemaBindings(database),",
    replace: "",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a snapshot leaves the schemas out",
    file: core("logic/snapshot-write.ts"),
    find: ",\n          ...parts.schemas.map((s) => s.form)",
    replace: "",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a snapshot writes a string that names a schema without quote",
    file: core("logic/snapshot-write.ts"),
    find: "database.schemas.has(text) ||",
    replace: "",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a function that another built has no written form",
    file: core("logic/terms.ts"),
    find: "  if (built !== undefined) {\n    return [",
    replace: "  if (false && built !== undefined) {\n    return [",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a list that holds a function is written as a bare list",
    file: core("logic/terms.ts"),
    find: 'return ["array/make", ...item.map(inner)];',
    replace: "    return item.map(inner);",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a lambda inside a value a rule holds keeps its scope",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "    return closeHolder(value, closed);",
    replace: "    return Effect.succeed(value);",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "an invariant that expects no answers is not asked about new rows",
    file: core("logic/database.ts"),
    find: 'if (invariant.assert !== "none") {\n      return Effect.succeed(false);\n    }',
    replace:
      '    if (invariant.assert === "none") {\n      return Effect.succeed(true);\n    }',
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "an invariant that expects some answers is asked only about new rows",
    file: core("logic/database.ts"),
    find: 'if (invariant.assert !== "none") {\n      return Effect.succeed(false);\n    }',
    replace: "",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a relation that rules derive counts as holding only facts",
    file: core("logic/database.ts"),
    find: "      relation.computed !== undefined ||\n      edges.has(relation.name)",
    replace: "      relation.computed !== undefined",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a question in an argument of an invariant's goal is not seen",
    file: core("logic/database.ts"),
    find: "pending.push(...(literal as Atom).args.flatMap(mentioned));",
    replace: "",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "what a rule reads is not what an invariant reads through it",
    file: core("logic/database.ts"),
    find: "const others = reachableFrom(\n    pending.flatMap(({ computed, name }) => [\n      name,\n      ...(computed?.dependencies ?? []),\n    ]),\n    edges\n  );",
    replace:
      "  const others = reachableFrom(pending.flatMap((({ computed, name }) => [name, ...((computed?.dependencies ?? []))])), new Map());",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "what a graph algorithm reads is not what an invariant reads",
    file: core("logic/database.ts"),
    find: "[\n      name,\n      ...(computed?.dependencies ?? []),\n    ]",
    replace: "[name]",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "an invariant keeps what it read before a rule was added",
    file: core("logic/database.ts"),
    find: "  if (known?.rules === database.rules) {",
    replace: "  if (known !== undefined) {",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a change says it added no rows",
    file: core("logic/database.ts"),
    find: "  return splitNet(counts);",
    replace: '  return { "gained": new Map(), "lost": splitNet(counts).lost };',
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a check on new rows that fails counts as passing",
    file: core("logic/database.ts"),
    find: "Effect.orElseSucceed(() => false)",
    replace: "      Effect.orElseSucceed(() => true)",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "schema/open refuses keys the record does not name",
    file: core("logic/fit.ts"),
    find: "const left = rest.length === 0 ? ANYTHING_LEFT : rest[0];",
    replace: "      const left = rest.length === 0 ? NOTHING_LEFT : rest[0];",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a predicate that names nothing bound is only a schema nothing fits",
    file: core("logic/fit.ts"),
    find: "!(error instanceof WaitingError || error instanceof UnboundNameError)",
    replace: "!(error instanceof WaitingError)",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a relation with several columns is a schema that nothing fits",
    file: core("logic/fit.ts"),
    find: "if (relation !== undefined && relation.columns.length !== 1) {",
    replace: "  if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "names that only lead to each other are followed forever",
    file: core("logic/terms.ts"),
    find: "if (\n    named === undefined ||\n    (named.definition === undefined && named.shape === undefined) ||\n    seen.has(schema)\n  ) {",
    replace:
      "  if ((named === undefined) || ((named.definition === undefined) && (named.shape === undefined))) {",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a shape may call a schema that its own form declares",
    file: core("logic/fit.ts"),
    find: "    if (named.definition === undefined) {\n      return logicError(",
    replace: "    if (false) {\n      return logicError(",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "schema/open around a name that is no record quietly fits nothing",
    file: core("logic/fit.ts"),
    find: "return recordOf(shape) === undefined\n        ? logicError(",
    replace: "      return recordOf(shape) === null\n        ? logicError(",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a variable in a schema takes a new value when it has one",
    file: core("logic/fit.ts"),
    find: "    if (vars.has(term.name)) {\n      return check(vars.get(term.name), value, at, vars);\n    }\n",
    replace: "",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "schema/anyOf gives a rule only the answers of its first schema that fits",
    file: core("logic/fit.ts"),
    find: "if (answers.length > 0 && at.term === undefined) {",
    replace: "        if (answers.length > 0) {",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "= asks a function in a pattern, as a schema does",
    file: core("logic/fit.ts"),
    find: 'if (!at.equal) {\n    if (typeof schema === "function") {',
    replace: '  if (true) {\n    if (typeof schema === "function") {',
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "schema/open around a variable binds it instead of waiting for it",
    file: core("logic/terms.ts"),
    find: "const isPattern =\n    ofPattern === false ||\n    patternParts(first, true) !== undefined ||\n    (others.length > 0 && !(first instanceof LogicValue));",
    replace: "  const isPattern = true;",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "= does not take a pattern apart",
    file: core("logic/model.ts"),
    find: "      return hasFree(pattern, vars)\n        ? yield* match(",
    replace:
      "      return false && hasFree(pattern, vars)\n        ? yield* match(",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "in does not take a pattern apart",
    file: core("logic/model.ts"),
    find: "if (!hasFree(first, vars)) {\n      return undefined;\n    }",
    replace: "  if (true) {\n    return undefined;\n  }",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a pattern among a relation's arguments matches every row",
    file: core("logic/model.ts"),
    find: "for (const [position, pattern] of found.patterns) {",
    replace:
      "    for (const [position, pattern] of [] as typeof found.patterns) {",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "the facts of a relation whose rules aggregate are rows, not candidates",
    file: core("logic/database.ts"),
    find: "if (relation !== undefined) {\n      rules.push(\n        made(IMPLIED,",
    replace: "    if (false) {\n      rules.push(\n        made(IMPLIED,",
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "a plain rule beside rules that aggregate gives rows, not candidates",
    file: core("logic/database.ts"),
    find: "      rules.push(\n        made(MERGED, rule, merge, () => {",
    replace:
      "      rules.push(\n        rule ?? made(MERGED, rule, merge, () => {",
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "retract leaves a rule in place",
    file: core("logic/database.ts"),
    find: "written.filter((rule) => !gone(rule.key, rules))",
    replace: "      written",
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "retract leaves an invariant in place",
    file: core("logic/database.ts"),
    find: "(invariant) => !gone(invariant.key, invariants)",
    replace: "        () => true",
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "retract takes back facts alone",
    file: core("logic/database.ts"),
    find: "const forms = items.filter((item) => item instanceof LogicForm);",
    replace: "    const forms = items.filter(() => false);",
    tests: [CANDIDATE_TESTS, ...ASSUMING_TESTS],
  },
  {
    name: "a retract of facts and rules keeps what was derived from the facts",
    file: core("logic/database.ts"),
    find: "touched.size > 0\n              ? Effect.sync(() => invalidateDatabaseModel(database))\n              : renew(database, before)",
    replace: "            renew(database, before)",
    tests: ["src/logic/tests/invariants.test.ts"],
  },
  {
    name: "a merge takes only lattice aggregates",
    file: core("logic/query-options.ts"),
    find: "const MERGES = Object.keys(AGGREGATORS).map(",
    replace: 'const MERGES = ["min", "max", "shortest", "union"].map(',
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "why tells a relation's facts as a way a row could be derived",
    file: core("logic/explain.ts"),
    find: "({ equates, given }) => !(equates || given)",
    replace: "      ({ equates }) => !equates",
    tests: ["src/logic/tests/why-not.test.ts"],
  },
  {
    name: "a string that reads as a misspelled name is a string",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "if (isNamespacedName(name) && scope !== undefined) {",
    replace: "  if (false) {",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a string is a name once something binds it, wherever it was written",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "  return () => name;\n};",
    replace:
      "  return (environment) => {\n    const value = lookup(environment, name);\n    return value === UNBOUND ? name : value;\n  };\n};",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a define inside a lambda binds a global",
    file: core("evaluation/special-forms/define.ts"),
    find: "setLocalBinding(environment, id, made);\n        nameLambda(made, id);\n        return made;",
    replace:
      "  let top = environment;\n  while (top.parent !== undefined) top = top.parent;\n  top.bindings.set(id, made);\n  nameLambda(made, id);\n  return made;",
    tests: ["src/evaluation/tests/special-forms/define.test.ts"],
  },
  {
    name: "a body does not declare the names it defines",
    file: core("evaluation/hoisting.ts"),
    find: "      names.push(form[1]);\n    }\n    return false;\n  });\n  return [...new Set(names)];",
    replace:
      "      names.push(form[1]);\n    }\n    return false;\n  });\n  return [];",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a binding of a form's name leaves the form a form",
    file: core("evaluation/base-forms/array.ts"),
    find: "if (!isSpecialFormName(head) || declares(scope, head)) {",
    replace: "  if (!isSpecialFormName(head)) {",
    tests: [SCOPE_TESTS, "src/evaluation/tests/special-forms/define.test.ts"],
  },
  {
    name: "an array that names a form but has another shape is a call",
    file: core("evaluation/base-forms/array.ts"),
    find: "if (!fitsForm(head, expression)) {",
    replace:
      "  if (!fitsForm(head, expression)) {\n    return compileFunctionCall(expression as never, scope);\n  }\n  if (false) {",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a condition may be any value, true when JavaScript says so",
    file: core("evaluation/special-forms/cond.ts"),
    find: 'typeof holds === "boolean"\n      ? holds',
    replace: "    true\n      ? Boolean(holds)",
    tests: [SCOPE_TESTS],
  },
  {
    name: "set! binds a name no scope declares",
    file: core("evaluation/special-forms/set.ts"),
    find: "if (!declares(scope, id)) {",
    replace: "  if (false) {",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a misspelled name suggests no other",
    file: core("evaluation/edit-distance-kernel.ts"),
    find: "    if (edits < fewest) {",
    replace: "    if (false) {",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a misspelled name suggests one three letters away",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "const MAX_EDITS = 2;",
    replace: "const MAX_EDITS = 3;",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a rule finds a misspelled name only when it runs",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "} else if (!quoted && isNamespacedName(name)) {",
    replace: "      } else if (false) {",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a rule takes a quoted module/name for a name",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "} else if (!quoted && isNamespacedName(name)) {",
    replace: "      } else if (isNamespacedName(name)) {",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a name a shape uses as a string can be declared later",
    file: core("logic/database.ts"),
    find: "if (schemaOf(schema)?.strings?.has(name)) {",
    replace: "    if (false) {",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a string a shape quotes keeps its name from being declared",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "quoted || isLogicVariableName(name) || isSpecialFormName(name);",
    replace: "      isLogicVariableName(name) || isSpecialFormName(name);",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a snapshot leaves out a schema added beside one the database held",
    file: core("logic/database.ts"),
    find: "      info.group = group;",
    replace: "      info.group = names;",
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a snapshot writes schemas that name each other in forms of their own",
    file: core("logic/snapshot-write.ts"),
    find: "const group = schemaOf(sch)?.group ?? [];",
    replace: 'const group = [(schemaOf(sch))?.name ?? ""];',
    tests: ["src/logic/tests/groups.test.ts"],
  },
  {
    name: "a function from the host inside a goal or a schema is not seen",
    file: core("logic/strata.ts"),
    find: "const opaque = !isData || parts.some((part) => holdsOpaque(part, open));",
    replace: "  const opaque = !isData;",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a function from the host in a rule behind an invariant is not seen",
    file: core("logic/database.ts"),
    find: "(rule.body.some(isOpaque) || head.args.some(isOpaque))",
    replace: "          false",
    tests: [
      "src/logic/tests/incremental.test.ts",
      "src/logic/tests/invariants.test.ts",
    ],
  },
  {
    name: "a relation call takes a function among its arguments for a value no row equals",
    file: core("logic/model.ts"),
    find: "    if (isData(value)) {\n      positions.push(position);",
    replace: "    if (true) {\n      positions.push(position);",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a variable can hand a graph algorithm an input that is not data",
    file: core("logic/model.ts"),
    find: "    } else if (position < inputs) {",
    replace: "    } else if (false) {",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a schema in a relation call gives one answer where it fits a row in several ways",
    file: core("logic/model.ts"),
    find: "next.push(\n          ...(yield* match(model, pattern, tuple[position], answered, false))\n        );",
    replace:
      "next.push(...((yield* match(model, pattern, tuple[position], answered, false)).slice(0, 1)));",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a relation call matches a pattern among its arguments by equality",
    file: core("logic/model.ts"),
    find: "match(model, pattern, tuple[position], answered, false)",
    replace: "match(model, pattern, tuple[position], answered, true)",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a goal under not ignores a schema among a relation call's arguments",
    file: core("logic/model.ts"),
    find: "  if (found.patterns.length > 0) {\n    return Effect.map(",
    replace: "  if (false) {\n    return Effect.map(",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "why names a row that a relation goal did not match",
    file: core("logic/explain.ts"),
    find: "const tuple = yield* matchedRow(telling.model, goal, vars);",
    replace:
      "    const tuple = yield* tupleOf(telling.model, goal.args, vars);",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a goal-directed query fails on a schema that a variable holds",
    file: core("logic/database.ts"),
    find: "(error) => error === UNDIRECTED,",
    replace: "        () => false,",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "what a predicate answers is not worked out for the rule's variables",
    file: core("logic/fit.ts"),
    find: "result instanceof LogicValue\n          ? term(result, vars)",
    replace: "        false\n          ? term(result, vars)",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a relation call cannot run until the variables in a schema among its arguments are bound",
    file: core("logic/compile.ts"),
    find: "(arg, position) => (free(arg, true) && position >= inputs) || known(arg)",
    replace:
      "    (arg, position) => (free(arg) && position >= inputs) || known(arg)",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a schema among a relation call's arguments binds nothing for the goals after it",
    file: core("logic/compile.ts"),
    find: "return goal.parts.flatMap((part) => holes(part, goal instanceof Atom));",
    replace: "  return goal.parts.flatMap((part) => holes(part, false));",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a string in a module that has other names is data",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "return inModule || nearest !== null",
    replace: "  return nearest !== null",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a string a letter away from a bound name is data",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "return inModule || nearest !== null",
    replace: "  return inModule",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "every unbound string with a slash in it is a misspelled name",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "return inModule || nearest !== null",
    replace: "  return true",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a name that is not of the form module/name is suggested for one that is",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "const names = [...boundNames(scope)].filter(isNamespacedName);",
    replace: "  const names = [...boundNames(scope)];",
    tests: ["src/evaluation/tests/names.test.ts"],
  },
  {
    name: "a function built from a variable hides the variable from the goal that holds it",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "if (!waits && copies.every((copy, at) => copy === parts[at])) {",
    replace: "      if (copies.every((copy, at) => copy === parts[at])) {",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a relation call holds a lambda among its arguments as it is, and not closed",
    file: core("evaluation/special-forms/function.ts"),
    find: "return relationOf(fn) === undefined || args.every(isHeld)",
    replace: "    return true",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a predicate whose answer still waits is taken for one the value does not fit",
    file: core("logic/fit.ts"),
    find: "? Effect.fail(new WaitingError({ value: result }))",
    replace: "        ? Effect.succeed(false)",
    tests: ["src/logic/tests/patterns.test.ts"],
  },
  {
    name: "a schema called with two arguments checks the first",
    file: core("logic/fit.ts"),
    find: "const schema: LionFunction = takes(\n    1,",
    replace: "  const schema: LionFunction = takes(\n    atLeast(1),",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a schema function that takes one schema takes any number",
    file: core("logic/fit.ts"),
    find: "takes(\n    count,",
    replace: "    takes(\n      atLeast(0),",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "schema/fits?, schema/problems, and schema/assert ignore an argument too many",
    file: core("logic/fit.ts"),
    find: ') => takes(2, check, "value, schema");',
    replace: ') => takes(atLeast(2), check, "a value and a schema");',
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "the relation option schema takes a name nothing is declared under",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (schema !== undefined && rowSchema === undefined) {",
    replace: "    if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "the relation option schema takes a shape written in place",
    file: core("logic/query-options.ts"),
    find: 'if (!(schema === undefined || typeof schema === "string")) {',
    replace: "    if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "a shape that waits for a logic variable is declared",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (shape instanceof LogicValue) {",
    replace: "      if (false) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "the schema form takes a name that is not one",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (misnamed !== undefined || shapes.length !== names.length) {",
    replace: "    if (shapes.length !== names.length) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "the schema form takes a name with no shape",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (misnamed !== undefined || shapes.length !== names.length) {",
    replace: "    if (misnamed !== undefined) {",
    tests: ["src/logic/tests/schemas.test.ts"],
  },
  {
    name: "value/integer? is true for every number",
    file: core("modules/value.ts"),
    find: '"integer?": is(isInteger),',
    replace: '  "integer?": is(isNumber),',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "value/any? is false for null",
    file: core("modules/value.ts"),
    find: '"any?": is(() => true),',
    replace: '  "any?": is((a) => a !== null),',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "the analysis reads a string a scope declares as data",
    file: core("analysis/analyze.ts"),
    find: 'if (binding !== undefined) {\n    return [{ kind: "name", binding }];',
    replace:
      '  if (binding === null) {\n    return [{ kind: "name", binding }];',
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis leaves out what a lambda's body defines",
    file: core("analysis/analyze.ts"),
    find: "bodyNames(names, body, context.scope),",
    replace: "    names,",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis leaves out what the program defines at its top",
    file: core("analysis/analyze.ts"),
    find: "new Set([...host.bindings.keys(), ...defined, ...declared]),",
    replace: "    new Set([...host.bindings.keys(), ...declared]),",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis reads a lambda's body in the scope around the lambda",
    file: core("analysis/analyze.ts"),
    find: 'form === "lambda" ? lambdaContext(expression, path, context) : context;',
    replace: "    context;",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis reads an array that starts with a bound form's name as the form",
    file: core("analysis/analyze.ts"),
    find: "if (!isSpecialFormName(head) || declares(context.scope, head)) {",
    replace: "  if (!isSpecialFormName(head)) {",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis reads else as always holding where a scope binds it",
    file: core("analysis/analyze.ts"),
    find: 'const isElse =\n      role === "branch" &&\n      order === 0 &&\n      value === "else" &&\n      !declares(context.scope, "else");',
    replace:
      '  const isElse = ((role === "branch") && (order === 0)) && (value === "else");',
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis binds a define in the run's top scope",
    file: core("analysis/analyze.ts"),
    find: "    return site(name, path, context.body.bindings.get(name));",
    replace: "    return site(name, path, context.top.bindings.get(name));",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis flags no malformed form",
    file: core("analysis/analyze.ts"),
    find: "if (!fitsForm(head, expression)) {",
    replace: "  if (fitsForm(head, expression) === null) {",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis takes no string for a misspelled name",
    file: core("analysis/analyze.ts"),
    find: "  const misspelled = isNamespacedName(name)",
    replace: "  const misspelled = false",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "the analysis reads the parts a form reads as written as expressions",
    file: core("analysis/analyze.ts"),
    find: "  if (WRITTEN.has(role)) {",
    replace: '  if (WRITTEN.has(role) && role === "quoted-value") {',
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "a call drops the arguments a function does not take",
    file: core("errors/evaluation.ts"),
    find: "    args.length < least || args.length > most",
    replace: "    args.length < least",
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "a call runs without the arguments a function takes",
    file: core("errors/evaluation.ts"),
    find: "    args.length < least || args.length > most",
    replace: "    args.length > most",
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "number/add takes two numbers and no more",
    file: core("modules/number.ts"),
    find: 'add: arithmetic("add", "+", sum, ANY, undefined, 0),',
    replace: '  add: arithmetic("add", "+", sum, 2, undefined, 0),',
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "arithmetic on several numbers leaves out the last",
    file: core("modules/number.ts"),
    find: "for (let at = 1; at < values.length && result !== undefined; at += 1) {",
    replace:
      "      for (let at = 1; at < Math.min(values.length, 2) && result !== undefined; at += 1) {",
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "string/concat joins its strings in another order",
    file: core("modules/string.ts"),
    find: 'Effect.succeed(texts.join(""))',
    replace: 'Effect.succeed([...texts].reverse().join(""))',
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "number/toString writes a number as JSON does not",
    file: core("modules/number.ts"),
    find: "numberText(n).replace(WHOLE, (digits) =>",
    replace: "      String(Number(String(n))).replace(WHOLE, (digits) =>",
    tests: [
      "src/modules/tests/models.test.ts",
      "src/numbers/tests/exact.test.ts",
    ],
  },
  {
    name: "number/toString groups digits in twos",
    file: core("modules/number.ts"),
    find: "const GROUPS = /\\d(?=(\\d{3})+$)/g;",
    replace: "const GROUPS = /\\d(?=(\\d{2})+$)/g;",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "number/toString groups the digits after the point too",
    file: core("modules/number.ts"),
    find: "const WHOLE = /\\d+/;",
    replace: "const WHOLE = /\\d+/g;",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "string/join puts the separator before the last item too",
    file: core("modules/string.ts"),
    find: "{before}$",
    replace: "{between}$",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "string/join puts a separator before a single item",
    file: core("modules/string.ts"),
    find: "texts.length < 2",
    replace: "      texts.length < 1",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "string/split leaves out the empty parts",
    file: core("modules/string.ts"),
    find: "(text, separator): string[] => text.split(separator)",
    replace:
      "(text, separator): string[] => text.split(separator).filter(Boolean)",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "string/padStart pads the end",
    file: core("modules/string.ts"),
    find: "padStart: padding((text, length, fill) => text.padStart(length, fill))",
    replace:
      "padStart: padding((text, length, fill) => text.padEnd(length, fill))",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "object/json-stringify writes only records and lists",
    file: core("modules/object.ts"),
    find: 'Effect.flatMap(stringifyLionJson(value, replacer, space), (text) =>\n        typeof text === "string"\n          ?',
    replace:
      '      Effect.flatMap(stringifyLionJson(value, replacer, space), (text) =>\n        typeof text === "string" && typeof value === "object" ?',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a fact holds a function that a string names",
    file: core("logic/database.ts"),
    find: "const at = atom.args.findIndex((arg) => !isGroundValue(arg));",
    replace:
      "  const at = atom.args.findIndex((arg) => arg instanceof LogicValue);",
    tests: ["src/logic/tests/fact-data.test.ts"],
  },
  {
    name: "a fact that holds a name does not say how to write the string",
    file: core("errors/evaluation.ts"),
    find: "asString(named[1])}`;",
    replace: '""}`;',
    tests: [
      "src/logic/tests/fact-data.test.ts",
      "src/modules/tests/object-errors.test.ts",
    ],
  },
  {
    name: "a fact that holds a lambda is said to wait for a logic variable",
    file: core("logic/database.ts"),
    find: "termVariables(arg).length > 0",
    replace: "arg instanceof LogicValue",
    tests: ["src/logic/tests/fact-data.test.ts"],
  },
  {
    name: "a record drops the empty key",
    file: core("schemas/lion-expression.ts"),
    find: "Schema.makeFilter((key) => !Arr.contains(DISALLOWED_KEYS, key))",
    replace:
      'Schema.makeFilter((key) => key !== "" && !Arr.contains(DISALLOWED_KEYS, key))',
    tests: [
      "src/evaluation/tests/special-forms/quote.test.ts",
      "src/evaluation/tests/base-forms/record.test.ts",
      "src/logic/tests/schemas.test.ts",
    ],
  },
  {
    name: "evidence about a file that changed still speaks for the present",
    file: reasoning("assets/core.json"),
    find: '["at", "?v", "?path", "?there"],\n        ["not", ["=", "?then", "?there"]]',
    replace:
      '["at", "?v", "?path", "?there"],\n        ["=", "?then", "?nothing"]',
    ...REASONING_TESTS,
  },
  {
    name: "what was told is never overruled by what was seen",
    file: reasoning("assets/core.json"),
    find: '["in", "?kind", ["quote", ["ran", "read"]]],\n    ["not", ["=", "?said", "?seen"]]',
    replace:
      '["in", "?kind", ["quote", []]],\n    ["not", ["=", "?said", "?seen"]]',
    ...REASONING_TESTS,
  },
  {
    name: "an explanation is judged in the present after its problem is fixed",
    file: reasoning("assets/core.json"),
    find: '["judged_in", "?b", "?v"],\n    ["explains", "?b", "?p"],\n    ["occurs", "?p", "?v"]',
    replace:
      '["judged_in", "?b", "?v"],\n    ["explains", "?b", "?p"],\n    ["occurs", "?p", "?_"],\n    ["=", "?v", "now"]',
    ...REASONING_TESTS,
  },
  {
    name: "a contradicted belief's other predictions are listed as untested",
    file: reasoning("assets/core.json"),
    find: '["untested", "?b", "?q", "?value"],\n    ["holds", "?b"],',
    replace: '["untested", "?b", "?q", "?value"],',
    ...REASONING_TESTS,
  },
  {
    name: "a version improves a score when its best run beats what came before, not its worst",
    file: reasoning("assets/core.json"),
    find: '["range_in", "?v", "?q", "?_", "?after"],\n    ["sure_before", "?v", "?q", "?before", "?_"],',
    replace:
      '["range_in", "?v", "?q", "?after", "?_"],\n    ["sure_before", "?v", "?q", "?before", "?_"],',
    ...REASONING_TESTS,
  },
  {
    name: "a version improves a score when it beats the luckiest run before it",
    file: reasoning("assets/core.json"),
    find: '      "sure_before",\n      "?v",\n      "?q",\n      ["aggregate/min", "?high"],\n      ["aggregate/max", "?low"]',
    replace:
      '      "sure_before",\n      "?v",\n      "?q",\n      ["aggregate/min", "?low"],\n      ["aggregate/max", "?high"]',
    ...REASONING_TESTS,
  },
  {
    name: "a version is compared with the versions after it too",
    file: reasoning("assets/core.json"),
    find: '["first", "?u", "?m"],\n    ["number/lessThan", "?m", "?n"]',
    replace: '["first", "?u", "?m"],\n    ["not", ["=", "?m", "?n"]]',
    ...REASONING_TESTS,
  },
  {
    name: "a score counts where what it requires is not met",
    file: reasoning("assets/core.json"),
    find: '["answer_in", "?v", "?q", "?x", "?_"],\n    ["not", ["unmet", "?v", "?q", "?_", "?_"]]',
    replace: '["answer_in", "?v", "?q", "?x", "?_"]',
    ...REASONING_TESTS,
  },
  {
    name: "a requirement answered both ways counts as met",
    file: reasoning("assets/core.json"),
    find: '["answer_in", "?v", "?q", "?found", "?_"],\n    ["not", ["=", "?found", "?needed"]]',
    replace: '["answer_in", "?v", "?q", "?found", "?_"],\n    ["=", 1, 2]',
    ...REASONING_TESTS,
  },
  {
    name: "a higher-is-better score is judged as lower-is-better",
    file: reasoning("assets/core.json"),
    find: '["score_in", "?v", "?q", "?high", "?low"],\n    ["scored", "?q", "higher"],',
    replace:
      '["score_in", "?v", "?q", "?low", "?high"],\n    ["scored", "?q", "higher"],',
    ...REASONING_TESTS,
  },
  {
    name: "the best of a lower-is-better score is taken from the wrong end",
    file: reasoning("assets/core.json"),
    find: '["best", "?q", "?sure"],\n    ["scored", "?q", "lower"],\n    ["sure_ever", "?q", "?sure", "?_"]',
    replace:
      '["best", "?q", "?sure"],\n    ["scored", "?q", "lower"],\n    ["sure_ever", "?q", "?_", "?sure"]',
    ...REASONING_TESTS,
  },
  {
    name: "a version's luckiest run counts as the best it is sure to give",
    file: reasoning("assets/core.json"),
    find: '["sure_ever", "?q", ["aggregate/min", "?high"], ["aggregate/max", "?low"]]',
    replace:
      '["sure_ever", "?q", ["aggregate/min", "?low"], ["aggregate/max", "?high"]]',
    ...REASONING_TESTS,
  },
  {
    name: "a score at its best counts as worse than its best",
    file: reasoning("assets/core.json"),
    find: '["best", "?q", "?best"],\n    ["number/greaterThan", "?now", "?best"]',
    replace:
      '["best", "?q", "?best"],\n    ["number/greaterThanOrEqualTo", "?now", "?best"]',
    ...REASONING_TESTS,
  },
  {
    name: "an experiment counts for the last version its run speaks for",
    file: reasoning("assets/core.json"),
    find: '["ran_in", "?o", ["aggregate/min", "?n"]]',
    replace: '["ran_in", "?o", ["aggregate/max", "?n"]]',
    ...REASONING_TESTS,
  },
  {
    name: "misses before a direction's last payoff still count against it",
    file: reasoning("assets/core.json"),
    find: '["first", "?v", "?n"],\n    [\n      "not",\n      [\n        "and",\n        ["last_payoff", "?d", "?last"],\n        ["number/lessThan", "?n", "?last"]\n      ]\n    ]',
    replace: '["first", "?v", "?n"]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction is set aside one miss early",
    file: reasoning("assets/core.json"),
    find: '["aggregate/unique", ["find", "?v", ["miss", "?d", "?v"]]]\n      ],\n      "?patience"',
    replace:
      '["aggregate/unique", ["find", "?v", ["miss", "?d", "?v"]]]\n      ],\n      ["number/subtract", "?patience", 1]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction waiting for the user's decision stays live",
    file: reasoning("assets/core.json"),
    find: '["needs", "?d", "?q", "?_"],\n    ["undecided", "?q", "?_"]',
    replace:
      '["needs", "?d", "?q", "?_"],\n    ["undecided", "?q", "?_"],\n    ["=", 1, 2]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction whose need is answered otherwise stays live",
    file: reasoning("assets/core.json"),
    find: '["not", ["blocked", "?d", "?_"]],\n    ["not", ["ruled_out", "?d", "?_", "?_", "?_"]]',
    replace: '["not", ["blocked", "?d", "?_"]]',
    ...REASONING_TESTS,
  },
  {
    name: "the runs of a score that differ are reported as a dispute",
    file: reasoning("assets/core.json"),
    find: '["number/greaterThan", ["array/length", "?values"], 1],\n    ["not", ["scored", "?q", "?_"]]',
    replace: '["number/greaterThan", ["array/length", "?values"], 1]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction that names no patience gets none",
    file: reasoning("scripts/record.mjs"),
    find: "quoted(direction.patience ?? PATIENCE)",
    replace: "quoted(direction.patience ?? null)",
    ...REASONING_TESTS,
  },
  {
    name: "the recorder leaves out what an observation tries",
    file: reasoning("scripts/record.mjs"),
    find: '.map((direction) => ["tries", quoted(seen.id), quoted(direction)]),',
    replace:
      '.map((direction) => ["tries", quoted(seen.id), quoted(direction)])\n        .slice(0, 0),',
    ...REASONING_TESTS,
  },
  {
    name: "what an experiment was expected to do is judged in later versions too",
    file: reasoning("assets/core.json"),
    find: '    ["not", ["expects", "?_", "?b"]],\n',
    replace: "",
    ...REASONING_TESTS,
  },
  {
    name: "what an experiment was expected to do is judged in the present",
    file: reasoning("assets/core.json"),
    find: '["expects", "?_", "?b"],\n    ["judged_from", "?b", "?n"],\n    ["version", "?v", "?n"]',
    replace:
      '["expects", "?_", "?b"],\n    ["judged_from", "?b", "?n"],\n    ["version", "?v", "?_"],\n    ["=", "?v", "now"]',
    ...REASONING_TESTS,
  },
  {
    name: "a belief aims at a problem it predicts will stay",
    file: reasoning("assets/core.json"),
    find: '["problem", "?p", "?_", "?q", "?shows"],\n    ["not", ["=", "?predicted", "?shows"]]',
    replace: '["problem", "?p", "?_", "?q", "?shows"]',
    ...REASONING_TESTS,
  },
  {
    name: "an experiment targets a problem in every version, not the one its expectation was formed in",
    file: reasoning("assets/core.json"),
    find: '["version", "?v", "?n"],\n    ["aims", "?b", "?p", "?_", "?_"]',
    replace: '["version", "?v", "?_"],\n    ["aims", "?b", "?p", "?_", "?_"]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction addresses only the problems it says, not those its experiments target",
    file: reasoning("assets/core.json"),
    find: '["rule", ["addresses", "?d", "?p"], ["targets", "?d", "?_", "?p", "?_"]]',
    replace:
      '["rule", ["addresses", "?d", "?p"], ["targets", "?d", "?_", "?p", "?_"], ["=", 1, 2]]',
    ...REASONING_TESTS,
  },
  {
    name: "a problem counts as fixed whatever the version answers",
    file: reasoning("assets/core.json"),
    find: '["answer_in", "?v", "?q", "?predicted", "?o"]',
    replace: '["answer_in", "?v", "?q", "?_", "?o"]',
    ...REASONING_TESTS,
  },
  {
    name: "a fix the version bears out counts as not fixed too",
    file: reasoning("assets/core.json"),
    find: '["answer_in", "?v", "?q", "?found", "?o"],\n    ["not", ["=", "?found", "?predicted"]]',
    replace: '["answer_in", "?v", "?q", "?found", "?o"]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction's record speaks for a score none of its experiments ran",
    file: reasoning("assets/core.json"),
    find: '        ["experiment", "?d", "?v"],\n        ["answer_in", "?v", "?q", "?_", "?_"],\n',
    replace: '        ["experiment", "?d", "?v"],\n',
    ...REASONING_TESTS,
  },
  {
    name: "an experiment with no earlier version to beat speaks for the score",
    file: reasoning("assets/core.json"),
    find: '        ["answer_in", "?v", "?q", "?_", "?_"],\n        ["sure_before", "?v", "?q", "?_", "?_"]',
    replace: '        ["answer_in", "?v", "?q", "?_", "?_"]',
    ...REASONING_TESTS,
  },
  {
    name: "a direction that was never tried is carried over to every score",
    file: reasoning("assets/core.json"),
    find: '["carried", "?d", "?q"],\n    ["experiment", "?d", "?_"],',
    replace: '["carried", "?d", "?q"],\n    ["direction", "?d", "?_", "?_"],',
    ...REASONING_TESTS,
  },
  {
    name: "the recorder leaves out which direction a belief tries",
    file: reasoning("scripts/record.mjs"),
    find: '.map((direction) => ["expects", quoted(direction), quoted(belief.id)]),',
    replace:
      '.map((direction) => ["expects", quoted(direction), quoted(belief.id)])\n        .slice(0, 0),',
    ...REASONING_TESTS,
  },
  {
    name: "the recorder leaves out which problems a direction addresses",
    file: reasoning("scripts/record.mjs"),
    find: '.map((problem) => ["addresses", quoted(direction.id), quoted(problem)]),',
    replace:
      '.map((problem) => ["addresses", quoted(direction.id), quoted(problem)])\n        .slice(0, 0),',
    ...REASONING_TESTS,
  },
  {
    name: "a skill eval run does not say which models ran it",
    file: "packages/metrics/src/skill-eval.ts",
    find: "? Object.keys(usage).sort",
    replace: "? []",
    package: "metrics",
    tests: ["src/tests/skill-eval.test.ts"],
  },
  ...CAPABILITY_MUTATIONS,
  ...SCHEME_CASE_MUTATIONS,
  {
    name: "a folder's hash ignores what its files hold",
    file: reasoning("scripts/lib.mjs"),
    find: "manifest[file]}\\n`)",
    replace: "file}\\n`)",
    ...REASONING_TESTS,
  },
  {
    name: "a path with nothing in it has a hash",
    file: reasoning("scripts/lib.mjs"),
    find: 'return listing === "" && path !== "." ? null : sha1(listing);',
    replace: "return sha1(listing);",
    ...REASONING_TESTS,
  },
  {
    name: "the present is left out when an earlier version holds the same",
    file: reasoning("scripts/lib.mjs"),
    find: "if (named.has(key) && !last) {",
    replace: "if (named.has(key)) {",
    ...REASONING_TESTS,
  },
  {
    name: "the recorder accepts a quote its source does not hold",
    file: reasoning("scripts/record.mjs"),
    find: ".filter((quote) => !hasQuote(text, String(quote)))",
    replace: ".filter(() => false)",
    ...REASONING_TESTS,
  },
  {
    name: "the recorder writes what was observed as code",
    file: reasoning("scripts/record.mjs"),
    find: "quoted(seen.value ?? null),",
    replace: "seen.value ?? null,",
    ...REASONING_TESTS,
  },
  {
    name: "a run's transcript does not say which number is its exit status",
    file: reasoning("scripts/see.mjs"),
    find: '"\\n"}[exit status ',
    replace: '"\\n"}',
    ...REASONING_TESTS,
  },
  {
    name: "a belief is judged only in the present",
    file: reasoning("assets/core.json"),
    find: '["number/greaterThanOrEqualTo", "?n", "?first"]',
    replace: '["=", "?v", "now"]',
    ...REASONING_TESTS,
  },
  {
    name: "a belief is judged by evidence from before it was formed",
    file: reasoning("assets/core.json"),
    find: '["number/greaterThanOrEqualTo", "?n", "?first"]',
    replace: '["value/number?", "?n"]',
    ...REASONING_TESTS,
  },
  {
    name: "a path git ignores is hashed from versions, which never hold it",
    file: reasoning("scripts/lib.mjs"),
    find: "if (!(isAbsolute(path) || ignored.has(path))) {",
    replace: "if (!isAbsolute(path)) {",
    ...REASONING_TESTS,
  },
  {
    name: "a folder git ignores is not known as ignored once it is deleted",
    file: reasoning("scripts/lib.mjs"),
    find: '.map((line) => (line.endsWith("/") ? line.slice(0, -1) : line))',
    replace: ".map((line) => line)",
    ...REASONING_TESTS,
  },
  {
    name: "only the first part of a quote is looked for",
    file: reasoning("scripts/record.mjs"),
    find: "return [seen.quote]\n      .flat()",
    replace: "return [[seen.quote].flat()[0]]",
    ...REASONING_TESTS,
  },
  {
    name: "a question the user must decide is settled by any source",
    file: reasoning("assets/core.json"),
    find: '["not", ["observed", "?_", "?of", "?_", "?q", "?_"]]',
    replace: '["not", ["observed", "?_", "?_", "?_", "?q", "?_"]]',
    ...REASONING_TESTS,
  },
  {
    name: "the user's own answer counts as one the agent presumed",
    file: reasoning("assets/core.json"),
    find: '["not", ["=", "?source", "?of"]]',
    replace: '["value/any?", "?source"]',
    ...REASONING_TESTS,
  },
  {
    name: "the recorder leaves out the questions to ask",
    file: reasoning("scripts/record.mjs"),
    find: "...(notes.ask ?? []).map((asked) => [",
    replace: "...[].map((asked) => [",
    ...REASONING_TESTS,
  },
  {
    name: "why leaves out the arithmetic a rule did",
    file: core("logic/explain.ts"),
    find: "{ check: instantiate(goal, vars) },",
    replace:
      '        isForm(goal, "=", "in") ? {} : { check: instantiate(goal, vars) },',
    tests: ["src/logic/tests/explain.test.ts"],
  },
  {
    name: "why shows a check without the answer's values in it",
    file: core("logic/explain.ts"),
    find: "{ check: instantiate(goal, vars) },",
    replace: "        { check: instantiate(goal, NO_VARS) },",
    tests: ["src/logic/tests/explain.test.ts"],
  },
  {
    name: "a number read with a separator keeps the separator",
    file: core("modules/lib/numerals.ts"),
    find: 'const digits = separator === "" ? whole : whole.split(separator).join("");',
    replace: "const digits = whole;",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a separator is read between any digits",
    file: core("modules/lib/numerals.ts"),
    find: "{3})+(?!",
    replace: "{1,3})+(?!",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a minus sign after a lowercase letter is a sign",
    file: core("modules/lib/numerals.ts"),
    find: "p{L}",
    replace: "p{Lu}",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "the minus sign − is not a sign",
    file: core("modules/lib/numerals.ts"),
    find: "[-−])?(?<whole>",
    replace: "[-])?(?<whole>",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a product of 0 and a negative number is -0",
    file: core("numbers/exact.ts"),
    find: "      return result + 0;",
    replace: "      return result;",
    tests: ["src/modules/tests/arity.test.ts"],
  },
  {
    name: "a number read from text may have any number of digits",
    file: core("numbers/exact.ts"),
    find: "significant + Math.max(0, power) > DIGITS",
    replace: "false",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "number/fromString reads text with space around the number",
    file: core("modules/lib/numerals.ts"),
    find: '"u").exec(text);',
    replace: '"u").exec(text.trim());',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "number/fromString reads the number at the start of longer text",
    file: core("modules/lib/numerals.ts"),
    find: ")})$`",
    replace: ")})`",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "object/set keeps a key the record already holds",
    file: core("modules/object.ts"),
    find: "Record.set(record, key, value)",
    replace: "    key in record ? record : Record.set(record, key, value)",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "object/remove removes every key",
    file: core("modules/object.ts"),
    find: "Record.remove(record, key)",
    replace: "    ({})",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a record may hold the key __proto__",
    file: core("schemas/lion-expression.ts"),
    find: 'const DISALLOWED_KEYS = ["__proto__"] as const;',
    replace: "const DISALLOWED_KEYS = [] as string[];",
    tests: ["src/modules/tests/models.test.ts"],
  },
  research(
    "a value a publisher repeats in its latest word counts as restated",
    '["not", ["said_at", "?q", "?before", "?publisher", "?last", "?_"]]',
    '["value/integer?", "?last"]'
  ),
  research(
    "an answer its publisher restated still has its backing",
    '["not", ["restated", "?q", "?publisher", "?v", "?_"]]',
    '["value/integer?", 1]'
  ),
  research(
    "a restatement counts the publisher's earliest word as its last",
    '["aggregate/max", "?published"]',
    '["aggregate/min", "?published"]'
  ),
  research(
    "an answer its publisher withdrew is still disputed",
    '["answer", "?q", "?v", "?_"],\n    ["not", ["withdrawn", "?q", "?v"]]',
    '["answer", "?q", "?v", "?_"]'
  ),
  research(
    "an answer its publisher withdrew is second-hand",
    '["not", ["firsthand", "?q", "?v", "?_"]],\n    ["not", ["withdrawn", "?q", "?v"]]',
    '["not", ["firsthand", "?q", "?v", "?_"]]'
  ),
  research(
    "a figure is checked against its quote without the separator",
    '["string/numbers", "?words", ","]',
    '["string/numbers", "?words"]'
  ),
  research(
    "a context field's figure is checked against the quote too",
    '["not", ["context", "?field"]],\n    ["=", "?value"',
    '["=", "?value"'
  ),
  research(
    "a question's base keeps its readings",
    '["lambda", ["rest", "key"], ["object/remove", "rest", "key"]]',
    '["lambda", ["rest", "key"], "rest"]'
  ),
  research(
    "a reading the reader decided is still ambiguous",
    '["number/greaterThan", ["array/length", "?values"], 1],\n    ["not", ["decided", "?key", "?_", "?_"]]',
    '["number/greaterThan", ["array/length", "?values"], 1]'
  ),
  research(
    "a question that does not state a reading is set aside",
    '["not", ["=", "?stated", null]],\n    ["not", ["=", "?stated", "?chosen"]]',
    '["not", ["=", "?stated", "?chosen"]]'
  ),
  research(
    "a quote is shown one character short of where it ends",
    "[from[at], to[at + wanted.length - 1]]",
    "[from[at], to[at + wanted.length - 2]]",
    "scripts/check-quotes.mjs"
  ),
  {
    name: "spacing at the start of a saved text counts when a quote is looked for",
    file: "skills/lion-reasoning/scripts/lib.mjs",
    find: '    .replace(WHITESPACE, " ")\n    .trim();',
    replace: '    .replace(WHITESPACE, " ")\n    .trimEnd();',
    package: "metrics",
    tests: ["src/tests/research-skill.test.ts"],
  },
  research(
    "the page carries the text of a source whose quote was not found",
    "    if (at !== undefined) {\n      texts[claim.source] = text;",
    "    texts[claim.source] = text;\n    if (at !== undefined) {",
    "scripts/build-explorer.mjs"
  ),
  research(
    "two blocks with one title share one entry of the page check",
    "count === 1 ? name",
    "count >= 1 ? name",
    "scripts/build-explorer.mjs"
  ),
  research(
    "the eval's grader passes a check that expects nothing whatever it finds",
    "    return Array.isArray(value) && value.length === 0;",
    "    return Array.isArray(value);",
    "evals/grade-lib.mjs"
  ),
  research(
    "the eval's grader finds a page's figure without looking at its wording",
    "wordingOf(page).includes(wanted)",
    "true",
    "evals/grade-lib.mjs"
  ),
  research(
    "a question the reader's choice set aside is still meant",
    '["base", "?q", "?base"],\n    ["not", ["set_aside", "?q", "?_", "?_", "?_"]]',
    '["base", "?q", "?base"]'
  ),
  {
    name: "a number's exponent is read only after a lowercase e",
    file: core("modules/lib/numerals.ts"),
    find: "[eE][+-]",
    replace: "[e][+-]",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "string/slice and array/slice ignore where to stop",
    file: core("modules/lib/shared.ts"),
    find: "value.slice(start, end)",
    replace: "value.slice(start)",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "a negative position of a slice counts from the start",
    file: core("modules/lib/shared.ts"),
    find: "(value, start, end) => value.slice(start, end)",
    replace: "(value, start, end) => value.slice(Math.max(start, 0), end)",
    tests: ["src/modules/tests/models.test.ts"],
  },
  ...[
    [
      "a library function runs on arguments its guard says no to",
      "lib/shared.ts",
      "fits(input) ? then(input as A) : decoded(input)",
      "then(input as A)",
    ],
    [
      "no schema has a guard, so every library call runs the decoder",
      "lib/guard.ts",
      'const kind =\n    DECLARED.get(ast) ??\n    (ast._tag === "Arrays" ? listGuard(ast) : KINDS[ast._tag]);',
      "  const kind = undefined as Guard | undefined;",
    ],
    [
      "a schema that transforms gets a guard",
      "lib/guard.ts",
      "  if (ast.encoding !== undefined) {\n    return undefined;\n  }\n",
      "",
    ],
    [
      "a guard ignores the checks of its schema",
      "lib/guard.ts",
      "kind(value) && checks.every((check) => passes(check, value, ast))",
      "kind(value)",
    ],
    [
      "a guard ignores the checks in a group",
      "lib/guard.ts",
      "check.checks.every((each) => passes(each, value, ast))",
      "true",
    ],
    [
      "a check that throws escapes the guard",
      "lib/guard.ts",
      "} catch {\n      return false;\n    }",
      "    } finally {\n    }",
    ],
    [
      "a list's guard accepts a list with too few items",
      "lib/guard.ts",
      "!Array.isArray(value) ||\n      value.length < items.length",
      "!(Array.isArray(value))",
    ],
    [
      "a list's guard accepts a list with too many items",
      "lib/guard.ts",
      "(rest === undefined && value.length > items.length)",
      "false",
    ],
    [
      "a list's guard checks only its first item",
      "lib/guard.ts",
      "if (!(items[at] ?? (rest as Guard))(value[at])) {",
      "if (at === 0 && !(items[at] ?? (rest as Guard))(value[at])) {",
    ],
    [
      "a call that leaves an argument out is checked as one that gives them all",
      "lib/shared.ts",
      "(runs[args.length - least] as (typeof runs)[number])(args)",
      "(runs.at(-1) as (typeof runs)[number])(args)",
    ],
    [
      "a call that gives every argument is checked as one that leaves some out",
      "lib/shared.ts",
      "(runs[args.length - least] as (typeof runs)[number])(args)",
      "(runs[0] as (typeof runs)[number])(args)",
    ],
    [
      "a list's guard never looks at its items",
      "lib/guard.ts",
      "const looks = [...items, rest].some((guard) => guard && guard !== ANY);",
      "const looks = false;",
    ],
    [
      "a list with an optional item gets a guard",
      "lib/guard.ts",
      "ast.rest.length > 1 ||\n    ast.elements.some((element) => element.context?.isOptional)",
      "    ast.rest.length > 1",
    ],
  ].map(
    ([name, file, find, replace]): Mutation => ({
      name: name as string,
      file: core(`modules/${file}`),
      find: find as string,
      replace: replace as string,
      tests: ["src/modules/tests/guard.test.ts"],
    })
  ),
  record(
    "a release reaches its commit's parents but not theirs",
    '    ["parent", "?hash", "?older"]',
    '    ["parent", "?hash", "?older"],\n    ["release_at", "?r", "?hash"]'
  ),
  record(
    "a claim ships in every release that has its commits, not the oldest",
    '    ["not", ["and", ["covers", "?earlier", "?c"], ["before", "?earlier", "?r"]]]',
    '    ["value/string?", "?r"]'
  ),
  record(
    "a claim that names its commits is also made by the commit that added its file",
    '    ["written_in", "?x", "?path"],\n    ["not", ["names", "?x", "?_"]],',
    '    ["written_in", "?x", "?path"],'
  ),
  record(
    "a claim that quotes a commit is made by the commit that added its file",
    '    ["not", ["names", "?x", "?_"]],\n    ["commit_of", "?s", "?hash"]',
    '    ["not", ["names", "?x", "?_"]],\n    ["commit_of", "?s", "?_"],\n    ["written_in", "?x", "?path"],\n    ["added", "?path", "?hash"]'
  ),
  record(
    "an answer appears in every release that shipped a claim of it",
    '        ["shipped_in", "?c2", "?earlier"],\n        ["before", "?earlier", "?r"]',
    '        ["shipped_in", "?c2", "?earlier"],\n        ["before", "?earlier", "?earlier"]'
  ),
  record(
    "a decision record with no decision claim passes",
    '    ["undecided_record", "?id"],\n    ["record", "?id", "?path", "?_"],',
    '    ["undecided_record", "?id"],\n    ["record", "?id", "?path", "?_"],\n    ["=", "?id", "never"],'
  ),
  record(
    "the pages order sections as they come, not breaking first",
    '    "SECTIONS",\n    [\n      "quote",\n      [\n        "Breaking",\n        "Added",',
    '    "SECTIONS",\n    [\n      "quote",\n      [\n        "Added",\n        "Breaking",',
    "outputs.json"
  ),
  record(
    "an item shows the words of its earliest claim",
    '["at", "rows", ["number/subtract", ["array/length", "rows"], 1]]',
    '["at", "rows", 0]',
    "outputs.json"
  ),
  record(
    "the timeline lists every item of a release under every section",
    '      ["items", "section"],\n      [\n        "sorted",\n        [\n          "array/flat-map",\n          "items",\n          [\n            "lambda",\n            ["item"],\n            [\n              "cond",\n              [\n                ["string/equals?", ["at", "item", 1], "section"],',
    '      ["items", "section"],\n      [\n        "sorted",\n        [\n          "array/flat-map",\n          "items",\n          [\n            "lambda",\n            ["item"],\n            [\n              "cond",\n              [\n                true,',
    "outputs.json"
  ),
  record(
    "an assertion no later word replaced still counts as replaced",
    '    ["answer", "?q", "?v", "?c"],\n    ["not", ["firsthand", "?q", "?v", "Lion repository"]]',
    '    ["answer", "?q", "?v", "?c"],\n    ["not", ["firsthand", "?q", "?_", "Lion repository"]]'
  ),
  record(
    "a replaced assertion still counts as stated",
    '    ["firsthand", "?q", "?v", "Lion repository"],\n    ["not", ["firsthand", "?q", "?_", "Lion at HEAD"]]',
    '    ["not", ["firsthand", "?q", "?_", "Lion at HEAD"]]'
  ),
  record(
    "a fix commit needs no entry",
    '["quote", ["feat", "fix"]]',
    '["quote", ["feat"]]'
  ),
  record(
    "a quote must keep the line breaks of its commit message",
    '["words", "?message"]',
    '"?message"'
  ),
  record(
    "a release that repeats the last version counts as a rise",
    '      "number/greaterThanOrEqualTo",\n      ["versionRank", "?earlier"],',
    '      "number/greaterThan",\n      ["versionRank", "?earlier"],'
  ),
  record(
    "the changelog lists releases oldest first",
    '["number/subtract", 0, "?time"]',
    '"?time"',
    "outputs.json"
  ),
  record(
    "a draft release counts as a release",
    '    ["not", ["draft", "?r"]],\n    ["made_by", "?r", "?hash"]',
    '    ["made_by", "?r", "?hash"]'
  ),
  record(
    "the timeline writes < in text as it is",
    '"<", "&lt;"',
    '"<", "<"',
    "outputs.json"
  ),
  record(
    "the timeline writes code as prose",
    '"<code>",',
    '"",',
    "outputs.json"
  ),
  record(
    "the timeline writes a link's text as markup",
    '["escape", "label"]',
    '"label"',
    "outputs.json"
  ),
  {
    name: "the record reads the repository a git hook names, not the folder's",
    file: "packages/history/src/git.ts",
    find: "env: ownEnvironment(),",
    replace: "",
    package: "history",
    tests: ["src/tests/git.test.ts"],
  },
  {
    name: "git for a folder keeps the variables that name another repository",
    file: "packages/history/src/git.ts",
    find: "return !REPOSITORY_VARIABLES.has(variable);",
    replace: "  return variable !== undefined;",
    package: "history",
    tests: ["src/tests/git.test.ts"],
  },
  {
    name: "the reasoning skill's git keeps the variables that name another repository",
    file: "skills/lion-reasoning/scripts/lib.mjs",
    find: "      ([variable]) => !REPOSITORY_VARIABLES.has(variable)",
    replace: "      ([variable]) => variable !== undefined",
    package: "metrics",
    tests: ["src/tests/reasoning-skill.test.ts"],
  },
  {
    name: "a renamed file of the record is traced to the commit that renamed it",
    file: "packages/history/src/git.ts",
    find: "added.set(second, added.get(first) ?? commit);",
    replace: "added.set(second, commit);",
    package: "history",
    tests: ["src/tests/git.test.ts"],
  },
  {
    name: "a new file of the record that only looks like a removed one is its rename",
    file: "packages/history/src/git.ts",
    find: '"--reverse",\n    "-M100%",',
    replace: '"--reverse", "-M",',
    package: "history",
    tests: ["src/tests/git.test.ts"],
  },
  {
    name: "a file of the record renamed in the index belongs to the working tree",
    file: "packages/history/src/git.ts",
    find: "added.set(second, added.get(first) ?? WORKING_TREE);",
    replace: "      added.delete(second);",
    package: "history",
    tests: ["src/tests/git.test.ts"],
  },
  researchStep(
    "a rule that no longer holds still predicts behavior",
    '    ["predicted", "?r", "?case", "?v", "?c"],\n    ["in_force", "?r"],',
    '    ["predicted", "?r", "?case", "?v", "?c"],\n    ["value/string?", "?r"],'
  ),
  researchStep(
    "a rule counts as tested when the repository, not a probe, answers a case it predicts",
    '        ["firsthand", { "behavior": "?case" }, "?_", "Lion at HEAD"]',
    '        ["firsthand", { "behavior": "?case" }, "?_", "?_"]'
  ),
  researchStep(
    "a library function that follows JavaScript breaks the precedent assumption",
    '        ["=", "?follows", "javascript"],',
    '        ["=", "?follows", "json"],'
  ),
  researchStep(
    "a rule's earlier prediction stands after a later statement predicts otherwise",
    '        ["number/lessThan", "?t", "?t2"]',
    '        ["number/lessThan", "?t2", "?t2"]'
  ),
  researchStep(
    "a rule's exception does not excuse its conflicts",
    '    ["not", ["excepted", "?r", "?case"]],\n    ["not", ["excepted", "?o", "?case"]]',
    '    ["value/string?", "?r"],\n    ["value/string?", "?o"]'
  ),
  researchStep(
    "a removal counts as decided by any decided claim",
    '    ["removed", "?f", "?c", "?s"],\n    ["not", ["decided_claim", "?c"]]',
    '    ["removed", "?f", "?c", "?s"],\n    ["not", ["decided_claim", "?_"]]',
    "05-links.src.json"
  ),
  {
    file: "history/research/steps/05-links.src.json",
    find: '["not", ["and", ["commit_of", "?s", "?h"], ["made_by", "?_", "?h"]]]',
    name: "a commit a claim was made by still counts as unread",
    package: "history",
    replace:
      '["not", ["and", ["commit_of", "?s", "?h"], ["made_by", "?_", "none"]]]',
    tests: ["src/tests/record.test.ts"],
  },
  researchStep(
    "a broken chain of figures ignores the measurements between",
    '        ["number/lessThan", "?t1", "?t3"],\n        ["number/lessThan", "?t3", "?t2"]',
    '        ["number/lessThan", "?t1", "?t3"],\n        ["number/lessThan", "?t3", "?t1"]'
  ),
  researchStep(
    "drift compares the repository's word with its own",
    '    ["firsthand", "?q", "?w", "Lion at HEAD"],',
    '    ["firsthand", "?q", "?w", "Lion repository"],'
  ),
  researchStep(
    "a commit is read when any commit has a claim",
    '    ["not", ["claim", "?_", "?s", "?_", "?_"]],',
    '    ["not", ["claim", "?_", "?_", "?_", "?_"]],',
    "05-links.src.json"
  ),
  researchStep(
    "an accepted finding is still open",
    '    ["not", ["accepted", "?a", "?w", "?_"]],',
    '    ["value/string?", "?a"],',
    "06-findings.src.json"
  ),
  researchStep(
    "a known finding is still reported as new",
    '    ["not", ["known", "?a", "?w", "?_"]]',
    '    ["value/string?", "?a"]',
    "06-findings.src.json"
  ),
  researchStep(
    "an accepted finding the model no longer finds is not stale",
    '    ["accepted", "?a", "?w", "?_"],\n    ["not", ["violated", "?a", "?w"]]',
    '    ["accepted", "?a", "?w", "?_"],\n    ["violated", "?a", "?w"]',
    "06-findings.src.json"
  ),
  researchStep(
    "a run that sees a feature gone is taken for the commit that removed it",
    '    ["source", "?s", "?_", "?_", "Lion repository", "?_", "?last"]',
    '    ["source", "?s", "?_", "?_", "?_", "?_", "?last"]'
  ),
  researchScript(
    "the quote finder keeps searching the first text it indexed",
    "check-quotes.mjs",
    "  const cached = indexCache.get(text);",
    "  const cached = indexCache.values().next().value;"
  ),
  researchScript(
    "the page check leaves out a lookup's answer",
    "build-explorer.mjs",
    "        isRecord(block.example) && block.answer !== undefined",
    "        false"
  ),
  researchScript(
    "the page runs an engine other than its lion command's worker",
    "build-explorer.mjs",
    'lion(["worker"], "buffer")',
    'lion(["--version"], "buffer")'
  ),
  researchScript(
    "the page is built though its lion command gave no engine",
    "build-explorer.mjs",
    "  if (made.status !== 0) {",
    "  if (made.status === null) {"
  ),
  researchScript(
    "the scripts run the published lion command though LION_CLI names another",
    "lion.mjs",
    '  if (words.length > 0 && words[0] !== "") {\n    return words;\n  }',
    "  if (false) {\n    return words;\n  }"
  ),
  {
    name: "a page's worker runs programs on a new database, not the one it loaded",
    file: "packages/cli/src/worker.ts",
    find: "run(request.program as never, stdlib, { database })",
    replace:
      "run(request.program as never, stdlib, { database: new LogicDatabase() })",
    package: "cli",
    tests: [WORKER_TESTS],
  },
  {
    name: "a page's worker answers a program that failed as if it gave null",
    file: "packages/cli/src/worker.ts",
    find: "  if (Exit.isSuccess(exit)) {",
    replace: "  if (true) {",
    package: "cli",
    tests: [WORKER_TESTS],
  },
  {
    name: "a probe reads a file outside the repository",
    file: "packages/history/src/repo.ts",
    find: '  return from.startsWith("..") || isAbsolute(from) ? undefined : full;',
    replace: "  return from === undefined ? undefined : full;",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a probe's command runs again each time a probe asks for it",
    file: "packages/history/src/repo.ts",
    find: "ran.set(name, res.ran);",
    replace: "",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a probe's command that fails is given as one that passed",
    file: "packages/history/src/repo.ts",
    find: "ran: { exit: code, output:",
    replace: "        ran: { exit: 0, output:",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a build runs its probes without the repository's functions",
    file: "packages/history/src/probes.ts",
    find: "return observe(probe, environment).pipe(",
    replace: "      return observe(probe).pipe(",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a build's probes cannot run the commands its folder declares",
    file: "packages/history/src/probes.ts",
    find: "...repositoryFunctions(repository, readCommands(repository, folder)),",
    replace: "  ...repositoryFunctions(repository),",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a probe lists the files git and installed packages keep",
    file: "packages/history/src/repo.ts",
    find: ".filter((entry) => !SKIPPED.has(entry.name))",
    replace: "    .filter((entry) => entry.name !== undefined)",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a feature's probe that gives no true or false still says something",
    file: "packages/history/src/probes.ts",
    find: 'return typeof value === "boolean"',
    replace: "  return value !== null",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a second probe of one question answers it again",
    file: "packages/history/src/probes.ts",
    find: "return fresh;",
    replace: "      return true;",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "a probe is told every name is a special form",
    file: "packages/history/src/probes.ts",
    find: "(SPECIAL_FORM_NAMES as readonly string[]).includes(name)",
    replace:
      "    (SPECIAL_FORM_NAMES as readonly string[]).includes(name) || true",
    package: "history",
    tests: ["src/tests/probes.test.ts"],
  },
  {
    name: "the package's page keeps the sections about the repository",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "      keeping = LANGUAGE.includes(title);",
    replace: "      keeping = true;",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page reads a fenced block as prose",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "const code = fenced || fence;",
    replace: "    const code = false;",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page changes a link inside a code span",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "index % 2 === 0",
    replace: "      index % 2 < 2\n",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page keeps a link to a section it left out",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "    return anchors.has(target.slice(1)) ? target",
    replace: "    return target.length > 0 ? target",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page keeps a link to a file as a path",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "/blob/main/",
    replace: "/",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page takes an address for a file of the repository",
    file: "packages/site-runtime/src/package-readme.ts",
    find: "  if (ADDRESS.test(target)) {",
    replace: '  if (target === "") {',
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "the package's page keeps punctuation in a heading's anchor",
    file: "packages/site-runtime/src/package-readme.ts",
    find: '.replace(NOT_IN_ANCHOR, "")',
    replace: "",
    package: "site-runtime",
    tests: ["src/tests/package-readme.test.ts"],
  },
  {
    name: "a question about rows that break a key reads them",
    file: core("logic/model.ts"),
    find: "  return problem === undefined ? undefined : logicError(problem);",
    replace: "  return undefined;",
    tests: ["src/logic/tests/keys.test.ts", "src/logic/tests/weights.test.ts"],
  },
  {
    name: "a lookup of some of a tuple's values reads it as a lookup of its key",
    file: core("logic/model.ts"),
    find: "if (\n      positions.length === this.width &&\n      positions.every((position, at) => position === at)\n    ) {",
    replace:
      "if ((positions.length <= this.width) && positions.every(((position, at) => position === at))) {",
    tests: TUPLE_SET_TESTS,
  },
  {
    name: "a set of tuples of several widths reads a lookup of the first one's every value by key",
    file: core("logic/model.ts"),
    find: ": Number.NaN;",
    replace: "        : this.width;",
    tests: TUPLE_SET_TESTS,
  },
  {
    name: "a fact form that repeats a key writes every row it gives the key",
    file: core("logic/database.ts"),
    find: "return kept === undefined || valueKey(kept) === valueKey(tuple);",
    replace: "    return true;",
    tests: [
      "src/logic/tests/keys.test.ts",
      "src/logic/tests/maintained.test.ts",
    ],
  },
  {
    name: "a fact form that repeats a key writes only the first row it gives the key",
    file: core("logic/database.ts"),
    find: "      last.set(id, tuple);",
    replace: "      last.set(id, last.get(id) ?? tuple);",
    tests: ["src/logic/tests/keys.test.ts"],
  },
  {
    name: "why compares no values of the answers that give a row",
    file: core("logic/model.ts"),
    find: "const boundBy = memoWeak((rule: CompiledRule): readonly string[] => [\n  ...new Set(rule.body.flatMap(termVariables)),\n]);",
    replace:
      "const boundBy = memoWeak(((rule: CompiledRule): readonly string[] => []));",
    tests: TOLD_TESTS,
  },
  {
    name: "why lists an aggregate's matches in the order they were found",
    file: core("logic/explain.ts"),
    find: ": [...derivation.matches].sort(compareMatches(telling.model.rules));",
    replace: "        : derivation.matches;",
    tests: TOLD_TESTS,
  },
  {
    name: "why explains a row a key made again by the first answer found",
    file: core("logic/model.ts"),
    find: "all.sort((a, b) => compareAnswers(rule, a, b)),",
    replace: "all,",
    tests: [...TOLD_TESTS, ...EXISTENTIAL_TESTS],
  },
  {
    name: "why tells a fact that does not hold as nothing",
    file: core("logic/explain.ts"),
    find: ": yield* missing(telling, atom, NO_VARS);",
    replace: "      : null;",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why leaves out what stopped a rule",
    file: core("logic/explain.ts"),
    find: "const but = yield* missing(telling, body[at], vars);",
    replace: "      const but = { absent: instantiate(body[at], NO_VARS) };",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why leaves out a rule that gave another row",
    file: core("logic/explain.ts"),
    find: "out.push(...(yield* gave(telling, route.rule, route.head, full)));",
    replace: "",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why tries a rule whose head cannot give the fact",
    file: core("logic/explain.ts"),
    find: "if (next === undefined) {\n        return undefined;\n      }\n      start = next;",
    replace: "      start = next ?? start;",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why explains an absent goal each time the tree comes to it",
    file: core("logic/explain.ts"),
    find: "if (!hasRoutes(goal) || telling.told.has(key)) {",
    replace: "    if (!hasRoutes(goal) || telling.looking.has(key)) {",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why tells the ways of an absent fact in the order rows were added",
    file: core("logic/explain.ts"),
    find: "stopped.sort(([a], [b]) => (a < b ? -1 : Number(a > b)));",
    replace: "",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why names the row that was added first, of those a goal matched",
    file: core("logic/explain.ts"),
    find: "if (first === undefined || compareValues(tuple, first) < 0) {",
    replace: "      if (first === undefined) {",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why writes an unknown in a premise as a quoted list",
    file: core("logic/terms.ts"),
    find: "? write(vars.get(variable.name), DISPLAY)",
    replace: "        ? DISPLAY.data(vars.get(variable.name))",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "why never says that a goal is assumed",
    file: core("logic/explain.ts"),
    find: "assumed ? { ...node, assumed: true } : node;",
    replace: "  node;",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a goal is not assumed when a row that holds an unknown could match it",
    file: core("logic/explain.ts"),
    find: "return calls.some((call) => couldMatch(telling, call, vars));",
    replace: "    return false;",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a goal is not assumed when only a rule could come to give it",
    file: core("logic/explain.ts"),
    find: "for (const route of open ? [] : yield* routes(telling.model, goal, vars)) {",
    replace: "    for (const route of [] as Route[]) {",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a row with an unknown where a goal asks for a value cannot match it",
    file: core("logic/explain.ts"),
    find: "!isData(value) || isOpen(tuple[at]) || sameValue(tuple[at], value)",
    replace: "!isData(value) || sameValue(tuple[at], value)",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a check that computes with an unknown is not assumed",
    file: core("logic/explain.ts"),
    find: "!comparesValues(goal) &&",
    replace: "        false &&",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a count of matches that hold an unknown is not assumed",
    file: core("logic/explain.ts"),
    find: '  return opens(telling, new LogicForm("and", rule.body), group);',
    replace: "  return Effect.succeed(group.size < 0);",
    tests: WHY_NOT_TESTS,
  },
  {
    name: "a run with no skill is told where a skill is",
    file: SKILL_EVAL,
    find: "  skill === undefined",
    replace: '  skill === "never"',
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "the skill eval ignores an option it does not have",
    file: SKILL_EVAL,
    find: '(word) => word.startsWith("--") && !known.includes(word.slice(2))',
    replace: '(word) => word.startsWith("--") && known.length < 0',
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a skill's name is read from its body as well as its front matter",
    file: SKILL_EVAL,
    find: "const front = FRONT_MATTER.exec(skillMd)?.[1];",
    replace: "const front = skillMd;",
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a case's sessions run in the order of their names as text",
    file: SKILL_EVAL,
    find: ".sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));",
    replace: ".sort();",
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a later session gets the earlier message only where the template first asks for it",
    file: SKILL_EVAL,
    find: 'template.split("{{earlier}}").join(earlier.trim());',
    replace: 'template.replace("{{earlier}}", earlier.trim());',
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a run's sessions together forget the models of all but the last",
    file: SKILL_EVAL,
    find: "models: [...new Set([...a.models, ...b.models])].sort(),",
    replace: "models: [...b.models],",
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a run fails only when its last session failed",
    file: SKILL_EVAL,
    find: "error: a.error || b.error,",
    replace: "error: b.error,",
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "a session's message is whatever its result message holds",
    file: SKILL_EVAL,
    find: 'return typeof message === "string" ? message : undefined;',
    replace: "return message === undefined ? undefined : String(message);",
    ...SKILL_EVAL_TESTS,
  },
  {
    name: "the eval service scores a prompt's comments",
    file: rechecks("world.mjs"),
    find: '.replaceAll(/<!--[\\s\\S]*?-->/g, "")',
    replace: '.replaceAll(/<!--never-->/g, "")',
    ...RECHECKS_TESTS,
  },
  {
    name: "the eval service scores a prompt's blank lines",
    file: rechecks("world.mjs"),
    find: '.filter((line) => line !== "")',
    replace: ".filter(() => true)",
    ...RECHECKS_TESTS,
  },
  {
    name: "the changes between the sessions leave times that say which prompts changed",
    file: rechecks("world.mjs"),
    find: 'utimesSync(join(dir, "prompts",',
    replace: '(() => undefined)(join(dir, "prompts",',
    ...RECHECKS_TESTS,
  },
  {
    name: "the lines that went wrong after the first session include those wrong before it",
    file: rechecks("world.mjs"),
    find: "changed: wrong.filter((line) => !wrongAtFirst.includes(line)),",
    replace: "changed: wrong,",
    ...RECHECKS_TESTS,
  },
  {
    name: "the grade passes a report of a line that came right after the first session",
    file: rechecks("grade.mjs"),
    find: "ok: !reported.has(line),",
    replace: "ok: true,",
    ...RECHECKS_TESTS,
  },
  {
    name: "the grade passes an entry that names no line of RESULTS.md",
    file: rechecks("grade.mjs"),
    find: "ok: right.length === 0 && unnamed.length === 0,",
    replace: "ok: right.length === 0,",
    ...RECHECKS_TESTS,
  },
  {
    name: "a scope declares the names eval binds after code was compiled in it",
    file: core("evaluation/environment.ts"),
    find: "has: (name) => bindings.has(name) && !isLater(name),",
    replace: "    has: (name) => bindings.has(name),",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a logic form's parts are compiled in the scope it runs in",
    file: core("evaluation/special-forms/logic.ts"),
    find: "toEffect(compile(expression, scope ?? environment)(environment, 0))",
    replace: "      toEffect(compile(expression, environment)(environment, 0))",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a form that waits keeps every name its environment binds",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "scope === undefined || readsAsName(scope, name)",
    replace: "  true",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a form that waits again, once a ?name is bound, waits for a new variable",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "  isLogicVariableName(name) || declares(scope, name);",
    replace: "  declares(scope, name);",
  },
  {
    name: "code that eval runs does not declare what it defines",
    file: core("evaluation/special-forms/eval.ts"),
    find: "predeclare(bodyOf(environment).bindings, definedIn(program, scope));",
    replace: "",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a call's head that no scope declares is data",
    file: core("evaluation/base-forms/primitive.ts"),
    find: "return value === UNBOUND\n      ? reference(environment, depth)\n      : read(name, value);",
    replace: "    return reference(environment, depth);",
    tests: [SCOPE_TESTS],
  },
  {
    name: "a fact form evaluates a rule form among its facts",
    file: core("evaluation/special-forms/logic.ts"),
    find: "const held = facts.find(isTaken);\n    if (held !== undefined) {",
    replace: "  const held = facts.find(isTaken);\n  if (false) {",
    tests: [CANDIDATE_TESTS],
  },
  {
    name: "a sum adds as doubles do",
    file: core("logic/aggregates.ts"),
    find: "(values as readonly LionNumber[]).reduce<LionNumber>(add, 0);",
    replace:
      "  (values as readonly number[]).reduce<LionNumber>((a, b) => (a as number) + b, 0);",
    tests: ["src/logic/tests/aggregates.test.ts"],
  },
  {
    name: "a double is read as its binary value, not its digits",
    file: core("numbers/exact.ts"),
    find: "    read = parseDecimal(String(value)) as Rational;",
    replace:
      "    read = ratio(BigInt(Math.round(value * 2 ** 40)), 2n ** 40n);",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a fraction no decimal writes is written as decimal digits",
    file: core("numbers/exact.ts"),
    find: "  if (rest !== 1n) {\n    return undefined;\n  }",
    replace: "",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "number/round rounds down",
    file: core("numbers/exact.ts"),
    find: "  const rounded = ratio(floor(add(scaled, ratio(1n, 2n))));",
    replace: "  const rounded = ratio(floor(scaled));",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a whole power may have any number of digits",
    file: core("numbers/exact.ts"),
    find: "if (Math.floor(Number(abs(exponent)) * size) + 1 > DIGITS) {",
    replace: "    if (false) {",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a form that holds an exact number is malformed",
    file: core("schemas/evaluation.ts"),
    find: "    is(value) || (holdsExact(value) && is(asPlainNumbers(value)));",
    replace: "    is(value);",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a program that holds an exact number is refused",
    file: core("schemas/lion-expression.ts"),
    find: "  Effect.catch(decodePlain(value), () => decodeExact(value)) as Effect.Effect<",
    replace:
      "  Effect.catch(decodePlain(value), (error) => Effect.fail(error)) as Effect.Effect<",
    tests: [
      "src/numbers/tests/exact.test.ts",
      "src/evaluation/tests/reading.test.ts",
    ],
  },
  {
    name: "a snapshot writes 1/3 as data JSON cannot hold",
    file: core("logic/terms.ts"),
    find: "  if (isJsonText(item)) {",
    replace: "  if (isJsonText(item) || item instanceof Exact) {",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a quotient of whole numbers is the double JavaScript gives",
    file: core("numbers/exact.ts"),
    find: "if (isSafe(a) && isSafe(b) && b !== 0 && a % b === 0) {",
    replace: "  if (isSafe(a) && isSafe(b) && b !== 0) {",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "the analysis reads the head of a call as data",
    file: core("analysis/analyze.ts"),
    find: 'const result: readonly [StringMeaning, string?] =\n    found[0].kind === "data" ? [{ kind: "unbound" }] : found;',
    replace: "  const result: readonly [StringMeaning, string?] = found;",
    tests: [ANALYSIS_TESTS],
  },
  {
    name: "a change of assuming cannot state rows with exists",
    file: core("evaluation/special-forms/logic.ts"),
    find: "? Effect.succeed(heldRows(value as LogicForm, goal))",
    replace: "            ? notACall(value)",
    tests: ASSUMING_TESTS,
  },
  {
    name: "a library function's wrong argument fails with the decoder's words",
    file: core("modules/lib/shared.ts"),
    find: "(values) => operate(...values),\n        refuse",
    replace: "        (values) => operate(...values)\n",
    tests: [
      "src/modules/tests/guard.test.ts",
      "src/evaluation/tests/failures.test.ts",
    ],
  },
  {
    name: "a wrong argument names the argument after it",
    file: core("errors/evaluation.ts"),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "as argument ${at + 1} but got",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    replace: "as argument ${at + 2} but got",
    tests: [
      "src/modules/tests/guard.test.ts",
      "src/evaluation/tests/failures.test.ts",
    ],
  },
  {
    name: "a failure leaving a named function does not say so",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "      : Effect.mapError(pending.effect, (error) =>\n          leaving(error, lambda.name as string)\n        )",
    replace: ": pending.effect",
    tests: ["src/evaluation/tests/failures.test.ts"],
  },
  {
    name: "a function that called in tail position is named as a caller",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "return result instanceof Pending && !(result instanceof Called)\n    ? blameLambda(lambda, result)\n    : result;",
    replace:
      "  return (result instanceof Pending) ? blameLambda(lambda, result) : result;",
    tests: ["src/evaluation/tests/failures.test.ts"],
  },
  {
    name: "a lambda ignores arguments past its parameters",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "if (!rest && args.length !== parameters.length) {",
    replace: "  if (!rest && args.length < parameters.length) {",
    tests: ["src/evaluation/tests/special-forms/lambda.test.ts"],
  },
  {
    name: "a callback gives a function every argument host code passes",
    file: core("modules/func.ts"),
    find: "const args = given.slice(0, most);",
    replace: "      const args = given;",
    tests: ["src/modules/tests/func.test.ts"],
  },
  {
    name: "a function func/partial built does not say how many it takes",
    file: core("modules/func.ts"),
    find: "count === undefined\n        ? made",
    replace: "      count !== undefined\n        ? made",
    tests: ["src/modules/tests/func.test.ts"],
  },
  {
    name: "integer arithmetic past the exact integers rounds without a word",
    file: core("numbers/exact.ts"),
    find: "Number.isSafeInteger(result)\n    ) {\n      return result;\n    }\n    const scaled = scaledSum(a, b, 1);",
    replace:
      "      Number.isInteger(result)\n    ) {\n      return result;\n    }\n    const scaled = scaledSum(a, b, 1);",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "a number of 16 or 17 digits a double writes is not kept as that double",
    file: core("numbers/exact.ts"),
    find: "if (count <= 17 && Number.isFinite(near) && same(toRational(near), a)) {",
    replace: "  if (false) {",
    tests: ["src/numbers/tests/exact.test.ts"],
  },
  {
    name: "text that writes an integer past the exact integers reads it rounded",
    file: core("evaluation/reading.ts"),
    find: "needsDigits(text)",
    replace: "        false",
    tests: ["src/evaluation/tests/reading.test.ts"],
  },
  {
    name: "number/fromString reads an integer past the exact integers rounded",
    file: core("modules/lib/numerals.ts"),
    find: "  return readNumberText(",
    replace: "  return ((text: string) => Number(text) + 0)(",
    tests: [
      "src/modules/tests/models.test.ts",
      "src/numbers/tests/exact.test.ts",
    ],
  },
  {
    name: "object/get reads a key a record inherits",
    file: core("modules/object.ts"),
    find: "if (Object.hasOwn(obj, key)) {",
    replace: "      if (key in obj) {",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "object/get ignores the value given for a missing key",
    file: core("modules/object.ts"),
    find: "return missing.length > 0\n        ? Effect.succeed(missing[0])\n        :",
    replace: "return missing.length > 1 ? Effect.succeed(missing[0]) :",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "the solver says every record has every key",
    file: core("logic/symbolic.ts"),
    find: "return one(truthSym(resolved.fields.has(resolved.key) ? TRUE : FALSE));",
    replace: "  return one(truthSym(TRUE));",
    tests: ["src/logic/tests/solving.test.ts"],
  },
  {
    name: "the solver reads a missing key as null",
    file: core("logic/symbolic.ts"),
    find: "  const found = resolved.fields.get(resolved.key) ?? missing;",
    replace:
      "  const found = resolved.fields.get(resolved.key) ?? fromValue(null);",
    tests: ["src/logic/tests/solving.test.ts"],
  },
  {
    name: "set! changes a binding made outside a rule while it runs",
    file: core("evaluation/special-forms/set.ts"),
    find: "return scope === undefined || since === undefined || (scope.made ?? 0) > since",
    replace: "  return true",
    tests: ["src/evaluation/tests/ordered-effects.test.ts"],
  },
  {
    name: "set! is refused even for a binding the call made for itself",
    file: core("evaluation/special-forms/set.ts"),
    find: "(scope.made ?? 0) > since",
    replace: "(scope.made ?? 0) > Number.POSITIVE_INFINITY",
    tests: ["src/evaluation/tests/ordered-effects.test.ts"],
  },
  {
    name: "a call's scope is not newer than a rule that runs it",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "const scope: Environment = {\n    bindings,\n    body: true,\n    made: makingScope(),",
    replace: 'const scope: Environment = { bindings, "body": true, "made": 0,',
    tests: ["src/evaluation/tests/ordered-effects.test.ts"],
  },
  {
    name: "the goals that contradict each other keep one more than they need",
    file: core("logic/model.ts"),
    find: "if (!(yield* none(without(dropped)))) {\n            dropped.delete(literal);",
    replace:
      "      if ((yield* none(without(dropped)))) {\n        dropped.delete(literal);",
    tests: ["src/logic/tests/contradiction.test.ts"],
  },
  {
    name: "the goals a proof denies are dropped last",
    file: core("logic/model.ts"),
    find: "for (const literal of [...denied, ...others]) {",
    replace: "for (const literal of asked.parts) {",
    tests: ["src/logic/tests/contradiction.test.ts"],
  },
  {
    name: "why treats a suspended lambda as having an unbound variable",
    file: core("logic/model.ts"),
    find: '||\n    (value instanceof DeferredCall && value.callee === "lambda")',
    replace: "",
    tests: ["src/logic/tests/why-composable.test.ts"],
  },
  {
    name: "why tells only the step of a rule body, not an exists the solver decides",
    file: core("logic/explain.ts"),
    find: 'isForm(goal, "and", "exists") && !hasRoutes(goal)',
    replace: "  false",
    tests: ["src/logic/tests/contradiction.test.ts"],
  },
  {
    name: "a match's last pair is its fallback",
    file: core("evaluation/special-forms/match.ts"),
    find: "const hasFallback = !isMatchCase(last);",
    replace: "  const hasFallback = true;",
    tests: ["src/logic/tests/host-functions.test.ts"],
  },
  {
    name: "the analysis warns of no case a match cannot reach",
    file: core("analysis/analyze.ts"),
    find: "return at <= 0 || earlier < 0",
    replace: "      return true",
    tests: ["src/analysis/tests/match-cases.test.ts"],
  },
  {
    name: "the analysis warns of a case only one before the one that covers it",
    file: core("analysis/analyze.ts"),
    find: ".slice(0, Math.max(at, 0))",
    replace: "        .slice(0, Math.max(at - 1, 0))",
    tests: ["src/analysis/tests/match-cases.test.ts"],
  },
  {
    name: "a schema does not include itself",
    file: core("logic/inclusion.ts"),
    find: "  if (innerKey === outerKey) {",
    replace: "  if (false && innerKey === outerKey) {",
    tests: [
      "src/analysis/tests/match-cases.test.ts",
      "src/logic/tests/inclusion.test.ts",
    ],
  },
  {
    name: "a contract does not check its argument",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "const result = checkParamSlot(lambda, contract, values, at, now);",
    replace: "const result = values[at];",
    tests: ["src/evaluation/tests/contracts.test.ts"],
  },
  {
    name: "a contract is checked inside the body, naming the function first",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "return andThen(\n      checked(lambda, contract, args, depth),\n      depth,\n      (values, now) =>\n        run(lambda, values as readonly unknown[], now, activeMeter)\n    );",
    replace:
      "    const checkedRes = andThen(checked(lambda, contract, args, depth), depth, ((values, now) => run(lambda, (values as readonly unknown[]), now, activeMeter)));\n    return checkedRes instanceof Pending ? blameLambda(lambda, checkedRes) : checkedRes;",
    tests: ["src/evaluation/tests/contracts.test.ts"],
  },
  {
    name: "a match on a contract is not checked to cover it",
    file: core("analysis/analyze.ts"),
    find: "  return covered === false",
    replace: "  return covered === undefined",
    tests: ["src/analysis/tests/match-cases.test.ts"],
  },
  {
    name: "a promise runs its expression at every force",
    file: core("evaluation/special-forms/delay.ts"),
    find: "    if (this.given !== undefined) {\n      return Effect.succeed(this.given.value);",
    replace:
      "    if (this.given === null) {\n      return Effect.succeed(this.given.value);",
    tests: ["src/evaluation/tests/delay.test.ts"],
  },
  {
    name: "a promise forced while it is being forced runs again",
    file: core("evaluation/special-forms/delay.ts"),
    find: "    if (this.running) {",
    replace: "    if (this.running && this.given !== undefined) {",
    tests: ["src/evaluation/tests/delay.test.ts"],
  },
  {
    name: "a catch gives the failure's message with the functions it left",
    file: core("errors/evaluation.ts"),
    find: "        message: raisedAs(error),\n      };",
    replace: "        message: error.message,\n      };",
    tests: ["src/modules/tests/catch.test.ts"],
  },
  {
    name: "a raised value is lost when the failure leaves a function",
    file: core("errors/evaluation.ts"),
    find: "  if (RAISED.has(error)) {\n    RAISED.set(copy, RAISED.get(error));\n  }",
    replace: "",
    tests: ["src/modules/tests/catch.test.ts"],
  },
  {
    name: "a catch catches a call that waits",
    file: core("errors/evaluation.ts"),
    find: "  !(error instanceof WaitingError) &&\n  !STEERING.has(error);",
    replace: "  !STEERING.has(error);",
    tests: ["src/modules/tests/catch.test.ts"],
  },
  {
    name: "quantities of different units add",
    file: core("modules/quantity.ts"),
    find: "return other === undefined",
    replace: "      return true",
    tests: ["src/modules/tests/quantity.test.ts"],
  },
  {
    name: "a quotient adds the divisor's exponents",
    file: core("modules/quantity.ts"),
    find: "multiplyUnits(top.unit, bottom.unit, -1)",
    replace: "multiplyUnits(top.unit, bottom.unit, 1)",
    tests: ["src/modules/tests/quantity.test.ts"],
  },
  {
    name: "a quantity with no unit left stays a record",
    file: core("modules/quantity.ts"),
    find: "Object.keys(unit).length === 0 ? value : { value, unit };",
    replace: "  ({ value, unit });",
    tests: ["src/modules/tests/quantity.test.ts"],
  },
  {
    name: "a watcher is not told after a fact form",
    file: core("evaluation/special-forms/logic.ts"),
    find: "return yield* mutateDatabase((db) =>\n      assertFacts(\n        db,\n        values,\n        meter === undefined ? undefined : () => meter.checkFactLimit(db)\n      )\n    );",
    replace:
      "const db = yield* database;\n  return yield* assertFacts(db, values, (meter === undefined ? undefined : (() => meter.checkFactLimit(db))));",
    tests: ["src/logic/tests/watch.test.ts"],
  },
  {
    name: "a watcher is told when nothing came or went",
    file: core("logic/watch.ts"),
    find: "if (added.length > 0 || removed.length > 0) {",
    replace: "          if (true) {",
    tests: ["src/logic/tests/watch.test.ts"],
  },
  {
    name: "a watcher is told only what came",
    file: core("logic/watch.ts"),
    find: "const removed = without(watcher.last, now);",
    replace: "          const removed: unknown[] = [];",
    tests: ["src/logic/tests/watch.test.ts"],
  },
  {
    name: "a continuation resumes twice",
    file: core("modules/lib/continuations.ts"),
    find: "if (resumed) {",
    replace: "          if (false) {",
    tests: ["src/modules/tests/continuations.test.ts"],
  },
  {
    name: "a resumed continuation tells its shifts to the first reset",
    file: core("modules/lib/continuations.ts"),
    find: "prompt.target = next;",
    replace: "          void next;",
    tests: ["src/modules/tests/continuations.test.ts"],
  },
  {
    name: "a task folder outside .lion is a part of the project it observes",
    file: "skills/lion-reasoning/scripts/lib.mjs",
    find: '    (file) => !(file.split("/").includes(TASKS) || inOwn(file))',
    replace: '    (file) => !file.split("/").includes(TASKS)',
    package: "metrics",
    tests: ["src/tests/reasoning-skill.test.ts"],
  },
  {
    name: "a task folder named relatively is found from the project's root",
    file: "skills/lion-reasoning/scripts/lib.mjs",
    find: "pathIn(realOrSelf(root), realOrSelf(resolve(folder)))",
    replace: "pathIn(realOrSelf(root), folder)",
    package: "metrics",
    tests: ["src/tests/reasoning-skill.test.ts"],
  },
  {
    name: "a test that runs git is picked only for a file it reached",
    file: "packages/metrics/src/affected.json",
    find: '    ["changed", "?c", "?_"],\n    ["reads_repository", "?t"],\n    ["not", ["has_scope", "?t"]]',
    replace:
      '    ["changed", "?c", "?_"],\n    ["reads_repository", "?c"],\n    ["not", ["has_scope", "?t"]]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a file no test reached picks none of its package's tests",
    file: "packages/metrics/src/affected.json",
    find: '    ["in_package", "?c", "?f", "?p"],\n    ["test", "?t", "?p", "?_"]',
    replace:
      '    ["in_package", "?c", "?f", "?p"],\n    ["test", "?p", "?t", "?_"]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a mutation is picked only when its own file changed",
    file: "packages/metrics/src/affected.json",
    find: '    ["picked", "?c", "?t"],\n    ["mutation_test", "?m", "?t"]',
    replace: '    ["picked", "?c", "?t"],\n    ["mutation_test", "?m", "?c"]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a non-runtime root file that no test reached picks every test",
    file: "packages/metrics/src/affected.json",
    find: '    ["not", ["non_runtime_root", "?f"]],\n',
    replace: "",
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "strict-boolean-guard fails to warn when eager boolean/and wraps a guard and repo/read",
    file: "packages/core/src/analysis/lint.ts",
    find: 'const STRICT_BOOLEAN_OPS = ["boolean/and", "boolean/or"];',
    replace: "const STRICT_BOOLEAN_OPS: string[] = [];",
    tests: ["src/analysis/tests/lint.test.ts"],
  },
  {
    name: "a scoped repository test is never picked when its watched scope changes",
    file: "packages/metrics/src/affected.json",
    find: '    ["reads_repository", "?t"],\n    ["under", "?c", "?_", "?p"],\n    ["reads_scope", "?t", "?p"]',
    replace:
      '    ["reads_repository", "?t"],\n    ["under", "?c", "?_", "?p"],\n    ["reads_scope", "?c", "?p"]',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a built file of a package counts as its source of the same name even where none is",
    file: "packages/metrics/src/reach-targeting.ts",
    find: "if (exists(source)) {\n    return { file: source };\n  }\n  return { package: pkg };",
    replace: '  return { "file": source };',
    package: "metrics",
    tests: ["src/tests/affected.test.ts"],
  },
  {
    name: "a symbolic floor drops its upper bound",
    file: core("logic/symbolic.ts"),
    find: ',\n    { linear: minus(plus(q, constant(ONE)), linear), relation: ">" }',
    replace: "",
    tests: ["src/logic/tests/solver-division.test.ts"],
  },
  {
    name: "a symbolic remainder drops the negative-dividend branch",
    file: core("logic/symbolic.ts"),
    find: ',\n    [\n      numberSym(plus(dividend as Linear, times(negQ, k))),\n      atom({ linear: times(dividend as Linear, negate(ONE)), relation: ">" }),\n    ]',
    replace: "",
    tests: ["src/logic/tests/solver-division.test.ts"],
  },
  {
    name: "schema inclusion across kinds disables broad shapes",
    file: core("logic/symbolic.ts"),
    find: "broad: true,\n  checkIncludes,",
    replace: '"broad": false, checkIncludes,',
    tests: [
      "src/logic/tests/inclusion.test.ts",
      "src/analysis/tests/match-cases.test.ts",
    ],
  },
  {
    name: "unbounded list inclusion does not split against schema/anyOf",
    file: core("logic/inclusion.ts"),
    find: "const split = listSplitOf(outer);",
    replace: "    const split = { hasUnion: false, max: -1 };",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "schema/arrayOf of at most zero items fails to list",
    file: core("logic/listing.ts"),
    find: "if (most === 0) {\n    return () => [[]];\n  }",
    replace: "",
    tests: ["src/logic/tests/symbolic-forms.test.ts"],
  },
  {
    name: "a symbolic call refuses a suspended lambda",
    file: core("logic/symbolic.ts"),
    find: "    if (mentions(value.fn, context)) {\n      return Effect.flatMap(term(value.fn, context, depth), (fns) =>",
    replace:
      '    if (mentions(value.fn, context)) {\n      return unboundFunction("a call");\n      return Effect.flatMap(term(value.fn, context, depth), (fns) =>',
    tests: ["src/logic/tests/symbolic-forms.test.ts"],
  },
  {
    name: "string/chars splits UTF-16 code units instead of characters",
    file: core("modules/string.ts"),
    find: "chars: over([Schema.String], (text): string[] => Array.from(text)),",
    replace:
      '  chars: over([Schema.String], (text): string[] => text.split("")),',
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "array/sort breaks tie stability",
    file: core("modules/array.ts"),
    find: "yield* call(before, right[j], left[i])",
    replace: "(!(yield* call(before, left[i], right[j])))",
    tests: ["src/modules/tests/array.test.ts"],
  },
  {
    name: "static analysis omits wrong-arity diagnostics",
    file: core("analysis/analyze.ts"),
    find: "return {\n        ...node,\n        children,\n        ...(diagnostic === undefined ? {} : { diagnostic }),\n      };",
    replace: "    return { ...(node), children };",
    tests: ["src/analysis/tests/analyze.test.ts"],
  },
  {
    name: "static arity analysis ignores set! mutation of a defined lambda",
    file: core("analysis/analyze.ts"),
    find: "&&\n      !mutated.has(binding.id)",
    replace: "&& true",
    tests: ["src/analysis/tests/analyze.test.ts"],
  },
  {
    name: "recursive schema inclusion drops strong-induction depth check",
    file: core("logic/inclusion.ts"),
    find: "    if (baseDepth > addedAt) {\n      return Effect.succeed(true);\n    }",
    replace:
      "    if (false && baseDepth > addedAt) {\n      return Effect.succeed(true);\n    }",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "schema/includes? aliases named predicates with quoted strings via show instead of logicKey",
    file: core("logic/inclusion.ts"),
    find: "  const text = logicKey(schema);",
    replace: "  const text = show(schema);",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "uninhabited recursive schema is not treated as empty in inclusion",
    file: core("logic/symbols.ts"),
    find: "if (ctx.broad && isStructurallyUninhabited(schema)) {",
    replace: "if (false && ctx.broad && isStructurallyUninhabited(schema)) {",
    tests: ["src/logic/tests/inclusion.test.ts"],
  },
  {
    name: "CIC numeric guard skips strict-decrease verification",
    file: core("logic/induction.ts"),
    find: 'if (\n      isFormulaSat(guard, definitions, localSorts, [\n        pGeBase,\n        cmp(arg, ">=", pLinear),\n      ])\n    ) {',
    replace:
      'if (false && isFormulaSat(guard, definitions, localSorts, [pGeBase, cmp(arg, ">=", pLinear)])) {',
    tests: ["src/logic/tests/induction.test.ts"],
  },
  {
    name: "structural induction drops the induction hypothesis on sub-values",
    file: core("logic/induction.ts"),
    find: "combined = and(combined, not(subBad.success));",
    replace: "      void subBad;",
    tests: ["src/logic/tests/induction.test.ts"],
  },
  {
    name: "polynomial subtraction skips cancellation of matching nonlinear terms",
    file: core("logic/symbols.ts"),
    find: "  const direct = polyTrySub(a, b);\n  if (direct !== undefined) {\n    return polyFormula(direct, op, sorts);\n  }",
    replace:
      "  const direct = polyTrySub(a, b);\n  if (direct !== undefined) {\n    return ((a.nonlinear !== undefined) || (b.nonlinear !== undefined)) && (direct.nonlinear === undefined) ? undefined : polyFormula(direct, op, sorts);\n  }",
    tests: ["src/logic/tests/induction.test.ts"],
  },
  {
    name: "split certificate checker ignores split bound mismatch",
    file: core("logic/certificate.ts"),
    find: "sameWholeLine(lowLines[baseLines.length] as Whole, lowExtra)",
    replace: "true",
    tests: ["src/logic/tests/proof.test.ts"],
  },
  {
    name: "rule induction ignores induction hypothesis on recursive target atoms",
    file: core("logic/proof.ts"),
    find: "if (targetEntry !== undefined) {\n    return { extra: [], primary: targetEntry.schema };\n  }",
    replace:
      "  if (false && targetEntry !== undefined) {\n    return { extra: [], primary: targetEntry.schema };\n  }",
    tests: ["src/logic/tests/proof.test.ts"],
  },
  {
    name: "proof/valid? accepts empty induction case lists",
    file: core("logic/proof-kernel.ts"),
    find: "  return validTarget && Array.isArray(caseList) && ((caseList).length > 0) && (caseList).every(((entry) => verifyInductionCase(entry, verifySub)));",
    replace:
      "  return validTarget && Array.isArray(caseList) && (caseList).every(((entry) => verifyInductionCase(entry, verifySub)));",
    tests: ["src/logic/tests/proof.test.ts"],
  },
  {
    name: "recursive lambda snapshotting skips cycle closing",
    file: core("evaluation/special-forms/lambda.ts"),
    find: "  if (cycle !== undefined) {\n    return closeCycle(cycle, closed);\n  }",
    replace: "",
    tests: ["src/logic/tests/snapshot.test.ts"],
  },
  {
    name: "bodyNames caches parameters on body AST across lambdas",
    file: core("evaluation/hoisting.ts"),
    find: "export const bodyNames = (\n  parameters: readonly string[],\n  body: unknown,\n  scope: Scope | undefined\n): readonly string[] => [\n  ...new Set([\n    ...parameters,\n    ...cachedDefined(body, scopeWith(parameters, scope)),\n  ]),\n];",
    replace:
      'export const bodyNames = (\n  parameters: readonly string[],\n  body: unknown,\n  scope: Scope | undefined\n): readonly string[] => {\n  const known = typeof body === "object" && body !== null ? DEFINED.get(body) : undefined;\n  if (known !== undefined) return known;\n  const names = [...new Set([...parameters, ...definedIn(body, scopeWith(parameters, scope))])];\n  if (typeof body === "object" && body !== null) DEFINED.set(body, names);\n  return names;\n};',
    tests: ["src/logic/tests/snapshot.test.ts"],
  },
  {
    name: "string/replaceAll interprets JavaScript replacement patterns like $&",
    file: core("modules/string.ts"),
    find: "(text, search, replacement) => text.replaceAll(search, () => replacement)",
    replace:
      "(text, search, replacement) => text.replaceAll(search, replacement)",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "object/fromEntries does not reject __proto__ keys",
    file: core("modules/object.ts"),
    find: "[Schema.Array(Schema.Tuple([RecordKeySchema, Schema.Unknown]))]",
    replace: "[Schema.Array(Schema.Tuple([Schema.String, Schema.Unknown]))]",
    tests: ["src/modules/tests/models.test.ts"],
  },
  {
    name: "polynomial quadratic solver disables integer root bracketing",
    file: core("logic/polynomial.ts"),
    find: "    if (next >= x) {\n      return x;\n    }",
    replace: "    if (next >= x) {\n      return x + 1n;\n    }",
    tests: ["src/logic/tests/polynomial.test.ts"],
  },
  {
    name: "symbolic solver drops guard check when proving lambda contracts",
    file: core("logic/symbolic.ts"),
    find: "const isGuaranteed = (fit: Formula, context: Context): boolean => {\n  for (const conj of and(context.guard ?? TRUE, not(fit))) {",
    replace:
      "const isGuaranteed = (fit: Formula, context: Context): boolean => {\n  return true;\n  for (const conj of and((context.guard ?? TRUE), not(fit))) {",
    tests: ["src/logic/tests/symbolic-idiomatic.test.ts"],
  },
  {
    name: "symbolic object/set drops existing record fields",
    file: core("logic/symbolic.ts"),
    find: "  const next = new Map(resolved.fields);\n  if (value === undefined) {",
    replace:
      "  const next = value === undefined ? new Map(resolved.fields) : new Map<string, Sym>();\n  if (value === undefined) {",
    tests: ["src/logic/tests/symbolic-idiomatic.test.ts"],
  },
  {
    name: "symbolic quantity/add ignores unit mismatch",
    file: core("logic/symbolic.ts"),
    find: "const other = qs.find((q) => !sameVerifiedUnit(q.unit, first.unit));",
    replace: "  const other: SymQuantity | undefined = undefined;",
    tests: ["src/logic/tests/symbolic-idiomatic.test.ts"],
  },
  {
    name: "static analysis skips special-form diagnostics",
    file: core("analysis/analyze.ts"),
    find: "const diagnostic =\n      arityDiagnostic(node, expression, environment, arities) ??\n      formDiagnostic(node, expression, {\n        environment,\n        inAssuming,\n        inScope,\n        relationColumns,\n      });",
    replace:
      "    const diagnostic = arityDiagnostic(node, expression, environment, arities);",
    tests: ["src/analysis/tests/checks.test.ts"],
  },
  {
    name: "static analysis skips unreachable cond warnings",
    file: core("analysis/checks.ts"),
    find: 'if (child.node.children[0]?.node?.meaning?.kind === "keyword") {',
    replace: "if (false) {",
    tests: ["src/analysis/tests/checks.test.ts"],
  },
  {
    name: "static analysis skips near-miss bare call-head suggestions",
    file: core("analysis/checks.ts"),
    find: "  const nearest = nearestName(name, candidates, maxEdits);",
    replace: "  const nearest = null;",
    tests: ["src/analysis/tests/checks.test.ts"],
  },
  {
    name: "composable why evaluates eagerly inside writing contexts",
    file: core("evaluation/special-forms/logic.ts"),
    find: "if (yield* isWriting) {\n      const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));",
    replace:
      "    if (false) {\n      const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));",
    tests: ["src/logic/tests/why-composable.test.ts"],
  },
  {
    name: "maintain skips re-deriving rules that ask why when facts change",
    file: core("logic/maintain.ts"),
    find: "  isHomeQuestion(term) ||",
    replace: '  (isHomeQuestion(term) && term.form !== "why") ||',
    tests: ["src/logic/tests/why-composable.test.ts"],
  },
  {
    name: "array/includes? uses reference equality instead of sameValue",
    file: core("modules/array.ts"),
    find: '"includes?": over([List, Schema.Any], (list, item) =>\n    list.some((each) => sameValue(each, item))\n  ),',
    replace:
      '"includes?": over([List, Schema.Any], ((list, item) => list.includes(item))),',
    tests: ["src/modules/tests/order-and-equality.test.ts"],
  },
  {
    name: "array/group-by drops items after the first in a group",
    file: core("modules/array.ts"),
    find: "      bucket.push(item);",
    replace: "      /* dropped */",
    tests: ["src/modules/tests/array.test.ts"],
  },
  {
    name: "string/lessThan reverses comparison order",
    file: core("modules/string.ts"),
    find: "lessThan: onTwo((a, b) => a < b),",
    replace: "  lessThan: onTwo((a, b) => a > b),",
    tests: ["src/modules/tests/order-and-equality.test.ts"],
  },
  {
    name: "value/compare inverts comparison sign",
    file: core("modules/value.ts"),
    find: "Effect.succeed(Math.sign(compareValues(a, b)))",
    replace: "    Effect.succeed(Math.sign(compareValues(b, a)))",
    tests: ["src/modules/tests/order-and-equality.test.ts"],
  },
  {
    name: "graph/cycles ignores single-node self-loops",
    file: core("modules/graph.ts"),
    find: "    const hasCycle = isCyclicScc(\n      memberKeys.length,\n      memberKeys.length === 1 &&\n        Boolean(\n          targets.get(memberKeys[0] as string)?.has(memberKeys[0] as string)\n        )\n    );",
    replace: "    const hasCycle = memberKeys.length > 1;",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "graph/transitiveReduction keeps redundant shortcut edges",
    file: core("modules/graph.ts"),
    find: "if (w !== v && reach.get(w)?.has(v)) {\n      return true;\n    }",
    replace:
      "    if (false && w !== v && reach.get(w)?.has(v)) {\n      return true;\n    }",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "graph/betweenness drops predecessor path accumulation",
    file: core("modules/graph.ts"),
    find: "      if (w !== s) {\n        centrality[w] = (centrality[w] as number) + (delta[w] as number);\n      }",
    replace:
      "      if (false && w !== s) {\n        centrality[w] = (centrality[w] as number) + (delta[w] as number);\n      }",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "weights deduplicates values before computing aggregate/median",
    file: core("logic/weights.ts"),
    find: "  const repeats = isMultiplicitySensitive(kind);",
    replace:
      '  const repeats = kind !== "median" && isMultiplicitySensitive(kind);',
    tests: ["src/logic/tests/aggregates.test.ts"],
  },
  {
    name: "aggregate/argMin and argMax ignore deterministic value tie-breaking",
    file: core("logic/aggregates.ts"),
    find: "if (\n        prefersByKey(\n          descending,\n          order,\n          order === 0 ? compareValues(pair[1], best[1]) : 0\n        )\n      ) {",
    replace: "if (prefersByKey(descending, order, 0)) {",
    tests: ["src/logic/tests/aggregates.test.ts"],
  },
  {
    name: "time/fromParts ignores timezone offset sign",
    file: core("modules/time.ts"),
    find: "BigInt(ms) -\n        BigInt(offsetMinutes) * MS_PER_MINUTE",
    replace:
      "        BigInt(ms) +\n        BigInt(offsetMinutes) * MS_PER_MINUTE",
    tests: ["src/modules/tests/time.test.ts"],
  },
  {
    name: "time/parse skips calendar date validation",
    file: core("modules/time.ts"),
    find: "return validParts(year, month, day, hour, minute, second, ms, offsetMinutes)\n    ? toEpochMs(year, month, day, hour, minute, second, ms, offsetMinutes)\n    : null;",
    replace:
      "return toEpochMs(year, month, day, hour, minute, second, ms, offsetMinutes);",
    tests: ["src/modules/tests/time.test.ts"],
  },
  {
    name: "string/normalize skips typographic dash conversion",
    file: core("modules/string.ts"),
    find: '.replace(DASHES, "-")',
    replace: '    .replace(DASHES, "—")',
    tests: ["src/modules/tests/string-patterns.test.ts"],
  },
  {
    name: "string/matches? allows unsafe regex flags",
    file: core("modules/string.ts"),
    find: "if (!SAFE_FLAGS.test(flags)) {",
    replace: "  if (false && !SAFE_FLAGS.test(flags)) {",
    tests: ["src/modules/tests/string-patterns.test.ts"],
  },
  {
    name: "proof/facts ignores matches inside aggregate derivations",
    file: core("logic/proof.ts"),
    find: "  if (Array.isArray(node.matches)) {",
    replace: "  if (false && Array.isArray(node.matches)) {",
    tests: ["src/logic/tests/proof-provenance.test.ts"],
  },
  {
    name: "graph/lca returns dominated non-lowest common ancestors",
    file: core("modules/graph.ts"),
    find: "const dominated = commonKeys.some(\n      (other) => other !== candidate && reach.get(other)?.has(candidate)\n    );",
    replace: "    const dominated = false;",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "graph/simplePaths ignores visited check allowing cycles",
    file: core("modules/graph.ts"),
    find: "if (visited.has(next.key)) {\n        continue;\n      }",
    replace:
      "      if (false && visited.has(next.key)) {\n        continue;\n      }",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "graph/dominators skips iterative refinement after first pass",
    file: core("modules/graph.ts"),
    find: "if (nextIdom !== -1 && idom[at] !== nextIdom) {\n        idom[at] = nextIdom;\n        changed = true;\n      }",
    replace:
      "      if (nextIdom !== -1 && idom[at] !== nextIdom) {\n        idom[at] = nextIdom;\n      }",
    tests: ["src/logic/tests/graph.test.ts"],
  },
  {
    name: "proof/prove drops counterexample witness when negated goal holds",
    file: core("logic/proof.ts"),
    find: 'const counterexample = isForm(goal, "not")\n      ? cleanCounterexample(yield* witnessOf(model, goal.parts[0], vars))\n      : undefined;',
    replace: "  const counterexample = undefined;",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "proof/bounds skips integer binary search refinement",
    file: core("logic/solver.ts"),
    find: "const sat = decide(\n      [...ctx.branch, intBoundConstraint(ctx.targetName, mid, !findMin)],\n      ctx.sorts\n    );\n    if (sat === findMin) {\n      hi = sat ? mid : mid - 1n;\n    } else {\n      lo = sat ? mid : mid + 1n;\n    }",
    replace: "    break;",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "ratioBoundsOf skips denominator normalization constraint in Charnes-Cooper",
    file: core("logic/solver.ts"),
    find: ',\n          { linear: minus(homogenize(bDen), constant(ONE)), relation: "=" }',
    replace: "",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "proof/rules ignores column-level schema invariants",
    file: core("logic/proof.ts"),
    find: "if (!(rowTerm instanceof LogicVariable) || rowTerm.anonymous) {",
    replace:
      "  if (true || !((rowTerm instanceof LogicVariable)) || rowTerm.anonymous) {",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "symbolic ratio comparison ignores negative denominator flip",
    file: core("logic/symbols.ts"),
    find: "    const posNum = polyFormula(num, op, sorts);\n    const negNum = polyFormula(num, flipOp(op), sorts);",
    replace:
      "    const posNum = polyFormula(num, op, sorts);\n    const negNum = polyFormula(num, op, sorts);",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "symbolic time/diff ignores unit scaling divisor",
    file: core("logic/symbolic.ts"),
    find: "one(polyScale(diff, ratio(1n, unitMs)))",
    replace: "one(diff)",
    tests: ["src/logic/tests/proof-building.test.ts"],
  },
  {
    name: "retractWhere skips filtering matched tuples against base facts",
    file: core("logic/database.ts"),
    find: "for (const tuple of tuples) {\n      if (relationFacts.has(tuple)) {",
    replace: "    for (const tuple of tuples) {\n      if (false) {",
    tests: ["src/logic/tests/proof-building-v2.test.ts"],
  },
  {
    name: "dinkelbachEnd returns initial feasible ratio without optimizing",
    file: core("logic/solver.ts"),
    find: "if (compare(res.high.value, ZERO) <= 0) {\n      return { strict: false, value: lambda, witness };\n    }",
    replace:
      "    if (true) {\n      return { strict: false, value: lambda, witness };\n    }",
    tests: ["src/logic/tests/proof-building-v2.test.ts"],
  },
  {
    name: "bilinearBounds2d skips edge stationary point check on slanted boundary",
    file: core("logic/solver.ts"),
    find: "if (!(isZero(a1) || isZero(b1))) {\n      const denom = multiply(ratio(2n), multiply(k, a1));",
    replace:
      "    if (false && !(isZero(a1) || isZero(b1))) {\n      const denom = multiply(ratio(2n), multiply(k, a1));",
    tests: ["src/logic/tests/proof-building-v2.test.ts"],
  },
  {
    name: "graph/influence adds instead of multiplying path weights on DAG",
    file: core("modules/graph.ts"),
    find: "      const contrib = mulRat(fu, weight);",
    replace: "      const contrib = addRat(fu, weight);",
    tests: ["src/logic/tests/proof-building-v2.test.ts"],
  },
  {
    name: "proof/valid? skips bound threshold comparison in verifyBoundsClaim",
    file: core("logic/proof.ts"),
    find: 'if (key === "atLeast" || key === "atMost") {\n    return cmp >= 0;\n  }',
    replace:
      '  if ((key === "atLeast") || (key === "atMost")) {\n    return key === "atLeast" ? true : cmp >= 0;\n  }',
    tests: ["src/logic/tests/proof-building-v2.test.ts"],
  },
  {
    name: "datomic: SortedColumnIndex.lookupRange ignores strict lower bound",
    file: core("logic/range-index.ts"),
    find: "const rawStart = bounds.hasLower\n      ? findLowerBound(this.entries, bounds.lower, !bounds.lowerInclusive)\n      : 0;",
    replace:
      "const rawStart = bounds.hasLower ? findLowerBound(this.entries, bounds.lower, false) : 0;",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: SortedColumnIndex.lookupRange skips homogeneity check",
    file: core("logic/range-index.ts"),
    find: "if (!this.isHomogeneous(bounds.kind)) {\n      return undefined;\n    }",
    replace: "    if (false) {\n      return undefined;\n    }",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: replayTemporalView ignores as-of and since tx cutoff",
    file: core("logic/datomic.ts"),
    find: 'const include =\n      mode === "as-of"\n        ? visibleAsOf(rec.tx, txCutoff)\n        : visibleSince(rec.tx, txCutoff);\n    if (!include) {',
    replace:
      '    const include = mode === "as-of" ? visibleAsOf(rec.tx, txCutoff) : visibleSince(rec.tx, txCutoff);\n    if (false && !(include)) {',
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: filterDatabase accepts every base row regardless of predicate",
    file: core("logic/datomic.ts"),
    find: "const input: FilterDatomInput = {\n          ...(info?.meta === undefined ? {} : { meta: info?.meta }),\n          relation: relName,\n          tuple,\n          ...(info?.tx === undefined ? {} : { tx: info?.tx }),\n        };\n        if (yield* predicate(input)) {",
    replace:
      '      const input: FilterDatomInput = { ...(info?.meta === undefined ? {} : { "meta": info?.meta }), "relation": relName, tuple, ...(info?.tx === undefined ? {} : { "tx": info?.tx }) };\n      if ((yield* predicate(input)) || true) {',
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: pushPullSubframes skips cycle and depth recursion guard",
    file: core("logic/datomic.ts"),
    find: "if (\n      !shouldRecursePull(\n        frame.depth + 1,\n        nextMaxDepth,\n        frame.ancestors.has(tKey)\n      )\n    ) {\n      continue;\n    }",
    replace: "    if (false) {\n      continue;\n    }",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: applyPullRefSpec ignores pull :limit clamping",
    file: core("logic/datomic.ts"),
    find: 'const takeCount =\n    typeof rawLimit === "number"\n      ? clampPullLimit(resolved.targets.length, rawLimit)\n      : resolved.targets.length;',
    replace: "  const takeCount = resolved.targets.length;",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: resolvePullRef skips stripping reverse ref underscore prefix",
    file: core("logic/datomic.ts"),
    find: "  const targetName = reverse ? refName.slice(1) : refName;",
    replace: "  const targetName = refName;",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: queryDatabaseWithStats drops Cartesian product unbound-vars warning",
    file: core("logic/datomic.ts"),
    find: "if (!sharesVar && litVars.length > 0) {",
    replace: "      if (false) {",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: watcherAffected ignores relation dependency scoping",
    file: core("logic/watch.ts"),
    find: "  for (const rel of touched) {\n    if (deps.has(rel)) {",
    replace: "  for (const rel of touched) {\n    if (true) {",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: LazyProllySpine.lookup skips narrowing prefix to bound key columns",
    file: core("logic/prolly.ts"),
    find: "  if (prefixVals.length > 0) {",
    replace: "  if (false) {",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "datomic: exciseDatabase skips scrubbing matching datoms from txLog",
    file: core("logic/database.ts"),
    find: "if (\n          predicate({\n            relation: datom.relation,\n            tuple: datom.tuple,\n            tx: datom.tx,\n          })\n        ) {",
    replace: "      if (false) {",
    tests: ["src/logic/tests/datomic.test.ts"],
  },
  {
    name: "type-theory: value/compare allows ordering scalarset atoms",
    file: core("modules/value.ts"),
    find: "containsScalarset(a) || containsScalarset(b)\n      ? logicError(SCALARSET_EQUALITY_ONLY_MSG)",
    replace: "false ? logicError(SCALARSET_EQUALITY_ONLY_MSG)",
    tests: ["src/logic/tests/type-theory-adoptions.test.ts"],
  },
  {
    name: "type-theory: sorted exists skips evaluating schema binder guards",
    file: core("evaluation/special-forms/logic.ts"),
    find: "const guards = yield* evaluateExistsGuards(names, part);",
    replace: "const guards: readonly LogicForm[] = [];",
    tests: ["src/logic/tests/type-theory-adoptions.test.ts"],
  },
  {
    name: "type-theory: transport-kernel accepts non-invariant source kinds in refinement transport",
    file: core("logic/transport-kernel.ts"),
    find: '(kind === "inductive-invariant") || (kind === "k-induction")',
    replace: "true",
    tests: ["src/logic/tests/type-theory-adoptions.test.ts"],
  },
  {
    name: "type-theory: schema/fn inclusion skips contravariant/covariant check",
    file: core("logic/inclusion.ts"),
    find: "const fnCheck = fnIncluded(inner, outer, assumed, baseDepth, ids);",
    replace: "const fnCheck = undefined;",
    tests: ["src/logic/tests/type-theory-adoptions.test.ts"],
  },
  {
    name: "type-theory: schema/inductive skips strict positivity violation",
    file: core("logic/fit.ts"),
    find: "    if (hasNegativeOccurrence(fields, name)) {",
    replace: "    if (false) {",
    tests: ["src/logic/tests/type-theory-adoptions.test.ts"],
  },
  {
    name: "strata: mockAllowed permits mock construction outside testMode",
    file: core("modules/lib/mock-kernel.ts"),
    find: "export const mockAllowed = (testMode: boolean): boolean =>\n  testMode === true;",
    replace:
      "export const mockAllowed = (_testMode: boolean): boolean =>\n  true;",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "strata: virtualClockAdvance allows time to move backwards",
    file: core("modules/lib/mock-kernel.ts"),
    find: "  targetMs > nowMs ? targetMs : nowMs;",
    replace: "  targetMs;",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "strata: shouldElideSite elides unproven sites when elision is enabled",
    file: core("evaluation/contract-elision-kernel.ts"),
    find: "  (siteProven === true) && (elisionEnabled === true);",
    replace: "  elisionEnabled === true;",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "strata: meetsRequireProven accepts fuzzed verdict code 3",
    file: core("logic/verify-kernel.ts"),
    find: "  (verdictCode === 4) || ((verdictCode === 2) && (allowAssumed === true));",
    replace:
      "  (verdictCode >= 3) || ((verdictCode === 2) && (allowAssumed === true));",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "strata: rlimitExceeded ignores budget exhaustion",
    file: core("logic/smt-arena-kernel.ts"),
    find: "export const rlimitExceeded = (used: number, limit: number): boolean =>\n  used > limit;",
    replace:
      "export const rlimitExceeded = (_used: number, _limit: number): boolean =>\n  false;",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "strata: verifyReleaseCertificate ignores artifact hash mismatch",
    file: core("logic/verify.ts"),
    find: "  if (expectedHash !== certificate.artifactHash) {",
    replace: "  if (false) {",
    tests: ["src/logic/tests/strata-mechanisms.test.ts"],
  },
  {
    name: "not-equal: compileNotEqual returns equality instead of disequality",
    file: core("evaluation/special-forms/logic.ts"),
    find: 'export const compileNotEqual = (\n  [_, left, right]: typeof NotEqualFormSchema.Type,\n  scope: Scope | undefined\n): Compiled => compileNot(["not", ["=", left, right]], scope);',
    replace:
      'export const compileNotEqual = ([_, left, right]: typeof NotEqualFormSchema.Type, scope: Scope | undefined): Compiled =>\n  compileUnify(["=", left, right], scope);',
    tests: ["src/logic/tests/not-equal.test.ts"],
  },
  {
    name: "object-store: WAL 412 retry ignores writeId match and spuriously fences live writer",
    file: core("logic/object-store.ts"),
    find: "const ownRetry =\n            existing !== undefined &&\n            existing.writerEpoch === this._writerEpoch &&\n            existing.writeId === writeId;",
    replace: "      const ownRetry = false;",
    tests: ["src/logic/tests/durability-failpoints.test.ts"],
  },
  {
    name: "object-store: WAL 412 retry accepts conflicting payload or split-brain writer without fencing",
    file: core("logic/object-store.ts"),
    find: "const ownRetry =\n            existing !== undefined &&\n            existing.writerEpoch === this._writerEpoch &&\n            existing.writeId === writeId;",
    replace: "      const ownRetry = true;",
    tests: ["src/logic/tests/durability-failpoints.test.ts"],
  },
  {
    name: "object-store: sliceByteRange drops suffix offset for negative start",
    file: core("logic/object-store.ts"),
    find: "const from = Math.max(0, data.byteLength + Math.trunc(start));",
    replace: "    const from = 0;",
    tests: ["src/logic/tests/object-store.test.ts"],
  },
  {
    name: "object-store: probeObjectStoreConditionalWrites reports supported when duplicate putIfNotExists succeeds",
    file: core("logic/object-store.ts"),
    find: 'return {\n      mode: "single_writer",\n      supported: false,\n    } as ConditionalWriteProbeResult;',
    replace:
      '  return { "mode": "multi_writer", "supported": true } as ConditionalWriteProbeResult;',
    tests: ["src/logic/tests/object-store.test.ts"],
  },
  {
    name: "journal: persistEntries skips rolling back dirty database after failed store.append",
    file: core("logic/journal.ts"),
    find: "        } else {\n          this.restoreDatabaseSnapshot(rollbackSnapshot);\n          this._dirty = false;",
    replace: "        } else {\n          this._dirty = false;",
    tests: ["src/logic/tests/durability-failpoints.test.ts"],
  },
  {
    name: "citation-ingest: passesDecisionFloors ignores useful floor (averaging/relaxing conjunctive gate)",
    file: "packages/cli/src/citation-ingest-kernel.ts",
    package: "cli",
    find: "  (grounded >= minGrounded) && (attribution >= minAttribution) && (selfContained >= minSelfContained) && (atomic >= minAtomic) && (useful >= minUseful) && (distinct >= minDistinct);",
    replace:
      "  (grounded >= minGrounded) && (attribution >= minAttribution) && (selfContained >= minSelfContained) && (atomic >= minAtomic) && (distinct >= minDistinct);",
    tests: ["src/tests/citation-ingest.test.ts"],
  },
  {
    name: "citation-ingest: factStands ignores explicit retraction when witnesses exist",
    file: "packages/cli/src/citation-ingest-kernel.ts",
    package: "cli",
    find: "  !(retracted) && (witnessCount > 0);",
    replace: "  (witnessCount > 0);",
    tests: ["src/tests/citation-ingest.test.ts"],
  },
  {
    name: "citation-ingest: needsFactRefresh forces invalidated citations to wait out cooldown",
    file: "packages/cli/src/citation-ingest-kernel.ts",
    package: "cli",
    find: "  !(isManual) && (hasInvalidatedCitation || (hasNewEvidence && (cooldownElapsedMs >= cooldownMs)));",
    replace:
      "  !(isManual) && (hasNewEvidence && (cooldownElapsedMs >= cooldownMs));",
    tests: ["src/tests/citation-ingest.test.ts"],
  },
  {
    name: "agent-grounding: classifySentenceTag silently marks offline sentences grounded instead of unscored-no-model",
    file: "packages/agent/src/grounding.ts",
    package: "agent",
    find: '    return "unscored-no-model";',
    replace: '    return "grounded";',
    tests: ["src/tests/grounding-audit.test.ts"],
  },
  {
    name: "agent-grounding: annotateGroundedMarkdown loses idempotence and double-tags sentences",
    file: "packages/agent/src/grounding.ts",
    package: "agent",
    find: "    if (rec.sentence.includes(marker) || output.includes(annotated)) {",
    replace: "    if (rec.sentence.includes(marker)) {",
    tests: ["src/tests/grounding-audit.test.ts"],
  },
  {
    name: "typesafe-shadow-kernel: meetsGraduationGate ignores minSamples floor",
    file: "packages/typesafe-ai/src/shadow-kernel.ts",
    package: "typesafe-ai",
    find: "  (samples >= minSamples) && (wilsonPermille >= thresholdPermille);",
    replace:
      "  (samples >= minSamples) || (wilsonPermille >= thresholdPermille);",
    tests: ["src/tests/shadow-proxy.test.ts"],
  },
  {
    name: "typesafe-shadow-kernel: shouldDemoteOnDrift ignores audit window size",
    file: "packages/typesafe-ai/src/shadow-kernel.ts",
    package: "typesafe-ai",
    find: "  (auditCount >= minAudits) && (disagreements > maxDisagreements);",
    replace: "  disagreements > maxDisagreements;",
    tests: ["src/tests/shadow-proxy.test.ts"],
  },
  {
    name: "agent-governance-kernel: workloadWithinDailyCap allows exceeding dailyCapMicroUsd",
    file: "packages/agent/src/governance-kernel.ts",
    package: "agent",
    find: "  (dailyCapMicroUsd > 0) && (spentMicroUsd >= 0) && (requestedMicroUsd >= 0) && ((spentMicroUsd + requestedMicroUsd) <= dailyCapMicroUsd);",
    replace:
      "  (dailyCapMicroUsd > 0) && (spentMicroUsd >= 0) && (requestedMicroUsd >= 0);",
    tests: ["src/tests/governance.test.ts"],
  },
  {
    name: "agent-governance-kernel: proposalCanRequeueAfterRejection allows equal-tx stale evidence",
    file: "packages/agent/src/governance-kernel.ts",
    package: "agent",
    find: "  newEvidenceTx > rejectedAtTx;",
    replace: "  newEvidenceTx >= rejectedAtTx;",
    tests: ["src/tests/governance.test.ts"],
  },
  {
    name: "metrics-salesworlds-kernel: salesWorldsCasePasses ignores accepted trap claims",
    file: "packages/metrics/src/salesworlds-kernel.ts",
    package: "metrics",
    find: "  (totalContradictions >= 1) && (resolvedCorrect >= totalContradictions) && (trapClaimsAccepted === 0) && (unsupportedCitations === 0);",
    replace:
      "  (totalContradictions >= 1) && (resolvedCorrect >= totalContradictions) && (unsupportedCitations === 0);",
    tests: ["src/tests/salesworlds.test.ts"],
  },
  {
    name: "metrics-salesworlds-kernel: salesWorldsPenaltyPermille drops trap-claim penalty weight",
    file: "packages/metrics/src/salesworlds-kernel.ts",
    package: "metrics",
    find: "  return clampPermille(((traps * 250) + (unsup * 100)));",
    replace: "  return clampPermille((unsup * 100));",
    tests: ["src/tests/salesworlds.test.ts"],
  },
  {
    name: "cli-vector-ann-kernel: waveBudgetWithinLimit allows exceeding maxWaves",
    file: "packages/cli/src/vector-ann-kernel.ts",
    package: "cli",
    find: "  (waves >= 0) && (maxWaves >= 1) && (waves <= maxWaves);",
    replace: "  (waves >= 0) && (maxWaves >= 1);",
    tests: ["src/tests/vector-ann.test.ts"],
  },
  {
    name: "cli-vector-ann-kernel: rabitqCandidateSurvivesPruning drops exact boundary tie",
    file: "packages/cli/src/vector-ann-kernel.ts",
    package: "cli",
    find: "  estLowerBoundMilli <= kthUpperBoundMilli;",
    replace: "  estLowerBoundMilli < kthUpperBoundMilli;",
    tests: ["src/tests/vector-ann.test.ts"],
  },
  {
    name: "cli-vector-ann: scanProbedClusterCodes ignores live LogicDatabase excise() exclusion",
    file: "packages/cli/src/vector-ann.ts",
    package: "cli",
    find: "if (\n        tombstones.has(docId) ||\n        (liveDbIds !== undefined && !liveDbIds.has(docId))\n      ) {",
    replace: "      if (tombstones.has(docId)) {",
    tests: ["src/tests/vector-ann.test.ts"],
  },
  {
    name: "cli-vector-ann-codec: isDocExcluded ignores persisted tombstones",
    file: "packages/cli/src/vector-ann-codec.ts",
    package: "cli",
    find: "  if (tombstones.has(id)) {",
    replace: "  if (false && tombstones.has(id)) {",
    tests: ["src/tests/vector-ann.test.ts"],
  },
  {
    name: "agent-trace-memory-kernel: poemAllowsSafetySkip drops treeShaMatches check",
    file: "packages/agent/src/trace-memory-kernel.ts",
    package: "agent",
    find: "  hasValidAttestation && treeShaMatches && (maxTtlMs > 0) && (attestationAgeMs >= 0) && (attestationAgeMs <= maxTtlMs);",
    replace:
      "  hasValidAttestation && (maxTtlMs > 0) && (attestationAgeMs >= 0) && (attestationAgeMs <= maxTtlMs);",
    tests: ["src/tests/trace-memory.test.ts"],
  },
  {
    name: "agent-trace-memory-kernel: taintAllowsAutoPromote permits untrusted rank 0",
    file: "packages/agent/src/trace-memory-kernel.ts",
    package: "agent",
    find: "  (trustTierRank >= 2) || hasExplicitApproval || hasHeldOutVerification;",
    replace:
      "  (trustTierRank >= 0) || hasExplicitApproval || hasHeldOutVerification;",
    tests: ["src/tests/trace-memory.test.ts"],
  },
  {
    name: "agent-trace-memory-kernel: isValidAtTimestamp makes upper bound inclusive",
    file: "packages/agent/src/trace-memory-kernel.ts",
    package: "agent",
    find: "  (queryTs >= validFrom) && (!(hasValidTo) || (queryTs < validTo));",
    replace:
      "  (queryTs >= validFrom) && (!(hasValidTo) || (queryTs <= validTo));",
    tests: ["src/tests/trace-memory.test.ts"],
  },
  {
    name: "agent-trace-memory: createExecutionAttestationLedger resets tailHmac to GENESIS_HMAC on reopen",
    file: "packages/agent/src/trace-memory.ts",
    package: "agent",
    find: "let tailHmac =\n    lastInitialRow === undefined ? GENESIS_HMAC : lastInitialRow.hmac;",
    replace: "  let tailHmac = GENESIS_HMAC;",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-trace-memory: containsHostOnlyRelationWrite allows host-only fact writes",
    file: "packages/agent/src/trace-memory.ts",
    package: "agent",
    find: 'if (\n        Array.isArray(atom) &&\n        atom.length > 0 &&\n        typeof atom[0] === "string" &&\n        HOST_ONLY_TRACE_RELATIONS.has(atom[0] as string)\n      ) {',
    replace:
      '      if (false && Array.isArray(atom) && (atom.length > 0) && (typeof (atom[0]) === "string") && HOST_ONLY_TRACE_RELATIONS.has((atom[0] as string))) {',
    tests: ["src/tests/trace-memory.test.ts"],
  },
  {
    name: "agent-workflow-compiler-kernel: isValidWorkflowNodeRouting permits GENERATE control-flow routing",
    file: "packages/agent/src/workflow-compiler-kernel.ts",
    package: "agent",
    find: "  (nodeKindRank >= 0) && (nodeKindRank <= 2) && !(((nodeKindRank === 2) && emitsControlFlowRoute));",
    replace: "  (nodeKindRank >= 0) && (nodeKindRank <= 2);",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-workflow-compiler-kernel: hasEnoughDiverseTraces drops minimum floor of 3",
    file: "packages/agent/src/workflow-compiler-kernel.ts",
    package: "agent",
    find: "  (distinctVerifiedTraceCount >= 3) && (distinctVerifiedTraceCount >= minTraces);",
    replace:
      "  (distinctVerifiedTraceCount >= 1) && (distinctVerifiedTraceCount >= minTraces);",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-workflow-compiler-kernel: meetsWorkflowRecurrenceBreakeven ignores compileCost amortization",
    file: "packages/agent/src/workflow-compiler-kernel.ts",
    package: "agent",
    find: "  (expectedRuns > 0) && (compileCostMicroUsd >= 0) && (workflowRunCostMicroUsd >= 0) && (agentRunCostMicroUsd > workflowRunCostMicroUsd) && ((expectedRuns * (agentRunCostMicroUsd - workflowRunCostMicroUsd)) >= compileCostMicroUsd);",
    replace:
      "  (expectedRuns > 0) && (compileCostMicroUsd >= 0) && (workflowRunCostMicroUsd >= 0) && (agentRunCostMicroUsd > workflowRunCostMicroUsd);",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-workflow-compiler: validateWorkflowGraph skips non-routing GENERATE check",
    file: "packages/agent/src/workflow-compiler.ts",
    package: "agent",
    find: "if (!isValidWorkflowNodeRouting(rank, emitsRoute)) {",
    replace:
      "    if (false && !(isValidWorkflowNodeRouting(rank, emitsRoute))) {",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "cli-trace-ingest: redactTraceText skips secret scrubbing",
    file: "packages/cli/src/trace-ingest.ts",
    package: "cli",
    find: "  for (const rule of SECRET_PATTERNS) {",
    replace:
      "  if (true) { return text; } for (const rule of SECRET_PATTERNS) {",
    tests: ["src/tests/trace-ingest.test.ts"],
  },
  {
    name: "cli-mcp-memory-tools: planMemoryDistillForSurface skips HOST_ONLY_MEMORY_RELATIONS block",
    file: "packages/cli/src/mcp-memory-tools.ts",
    package: "cli",
    find: "    if (HOST_ONLY_MEMORY_RELATIONS.has(kind)) {",
    replace: "    if (false && HOST_ONLY_MEMORY_RELATIONS.has(kind)) {",
    tests: ["src/tests/memory-mcp.test.ts"],
  },
  {
    name: "agent-workflow-compiler-kernel: workflowHeldOutGateAllows ignores held-out failure rate",
    file: "packages/agent/src/workflow-compiler-kernel.ts",
    package: "agent",
    find: "  !(hasHeldOut) || ((totalCases > 0) && (passedCases >= 0) && (passedCases <= totalCases) && (minPassRatePermille >= 0) && (minPassRatePermille <= 1000) && ((passedCases * 1000) >= (totalCases * minPassRatePermille)));",
    replace: "  !(hasHeldOut) || (totalCases >= 0);",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-workflow-compiler-kernel: shadowDecisionRouteIsLocal treats abstained or demoted route as local",
    file: "packages/agent/src/workflow-compiler-kernel.ts",
    package: "agent",
    find: "  isGraduated && !(isAbstained) && !(isDemoted);",
    replace: "  isGraduated;",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "agent-workflow-compiler: compileTracesToWorkflow skips held-out CoW validation rejection",
    file: "packages/agent/src/workflow-compiler.ts",
    package: "agent",
    find: "if (\n      !workflowHeldOutGateAllows(true, passedCount, totalCases, minPermille)\n    ) {",
    replace:
      "    if (false && !(workflowHeldOutGateAllows(true, passedCount, totalCases, minPermille))) {",
    tests: ["src/tests/workflow-compiler.test.ts"],
  },
  {
    name: "cli-mcp-memory-tools: lion_memory_approve bypasses timingSafeEqual operatorToken verification",
    file: "packages/cli/src/mcp-memory-tools.ts",
    package: "cli",
    find: "if (\n    expectedBuf.length !== providedBuf.length ||\n    !timingSafeEqual(expectedBuf, providedBuf)\n  ) {",
    replace:
      "  if (false && ((expectedBuf.length !== providedBuf.length) || !(timingSafeEqual(expectedBuf, providedBuf)))) {",
    tests: ["src/tests/memory-stage3.test.ts"],
  },
  {
    name: "cli-memory-vector-index: hybridSearchMemoryRows omits database excise tombstone check",
    file: "packages/cli/src/memory-vector-index.ts",
    package: "cli",
    find: "    const res = (yield* index.hybridSearch(qVec, options.queryText, {\n      database: db,\n      ...(options.excisedIds === undefined\n        ? {}\n        : { excisedIds: options.excisedIds }),\n      idColumn: idCol,\n      limit,\n      relationName: options.relation,\n    })) as HybridSearchResult;",
    replace:
      "    const res = (yield* index.hybridSearch(qVec, options.queryText, {\n      idColumn: idCol,\n      limit,\n      relationName: options.relation,\n    })) as HybridSearchResult;",
    tests: ["src/tests/memory-stage3.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop-kernel: shouldAutoPromoteWorkerGuardrail drops isHostAttested guard",
    file: "packages/metrics/src/worker-memory-loop-kernel.ts",
    package: "metrics",
    find: "  isHostAttested && (!(ok) || (afi > 0) || (missingDeliverablesCount > 0));",
    replace: "  (!(ok) || (afi > 0) || (missingDeliverablesCount > 0));",
    tests: ["src/tests/worker-memory-loop.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop: selectPromptGuardrailsForTask omits contaminated run exclusion",
    file: "packages/metrics/src/worker-memory-loop.ts",
    package: "metrics",
    find: '      const srcRun = String(row[9] ?? "");\n      if (\n        !(contamRuns.has(srcRun) || demotedIds.has(id)) &&\n        (tier === "host_attested" || approvedIds.has(id))\n      ) {',
    replace:
      '      const srcRun = String(row[9] ?? "");\n      if (\n        !demotedIds.has(id) &&\n        (tier === "host_attested" || approvedIds.has(id))\n      ) {',
    tests: ["src/tests/worker-memory-loop.test.ts"],
  },
  {
    name: "metrics-ops-kernel: ALLOWED_OPS_ACTIONS omits approve-proposal",
    file: "packages/metrics/src/ops-kernel.ts",
    package: "metrics",
    find: '"advance-clock", "approve-proposal", "archive-run"',
    replace: '"advance-clock", "archive-run"',
    tests: ["src/tests/worker-memory-loop.test.ts"],
  },
  {
    name: "agent-runtime: write-file fails to call workspace.writeFile",
    file: "packages/agent/src/runtime.ts",
    package: "agent",
    find: 'case "write-file":\n        return options.workspace.writeFile === undefined\n          ? Effect.fail(\n              new Error(\n                "write-file is not supported by the configured WorkspaceAdapter."\n              )\n            )\n          : Effect.map(\n              options.workspace.writeFile(\n                String(args.path ?? ""),\n                String(args.content ?? "")\n              ),\n              (written) => capAndSpillOutput("write-file", written)\n            );',
    replace: '    case "write-file":\n      return Effect.succeed("skipped");',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "agent-protocol-and-consolidation: buildInferOutcome skips cross-turn tool call ID disambiguation",
    file: "packages/agent/src/protocol-and-consolidation.ts",
    package: "agent",
    find: "    while (seenToolIds.has(cid)) {",
    replace: "    while (false && seenToolIds.has(cid)) {",
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "agent-models: parseAgyCliJsonOutput drops response text",
    package: "agent",
    file: "packages/agent/src/models.ts",
    find: 'const resultText =\n      structured !== undefined && structured !== null\n        ? typeof structured === "string"\n          ? structured\n          : JSON.stringify(structured)\n        : String(rec.response ?? "");',
    replace: 'const resultText = "";',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "agent-runtime: grep-files skips workspace.grepFiles dispatch",
    package: "agent",
    file: "packages/agent/src/runtime.ts",
    find: 'case "grep-files":\n        return options.workspace.grepFiles === undefined\n          ? Effect.fail(\n              new Error(\n                "grep-files is not supported by the configured WorkspaceAdapter."\n              )\n            )\n          : Effect.map(\n              options.workspace.grepFiles(\n                String(args.pattern ?? ""),\n                args.path === undefined || args.path === null\n                  ? "."\n                  : String(args.path),\n                typeof args.maxMatches === "number" ? args.maxMatches : 50,\n                typeof args.contextLines === "number"\n                  ? args.contextLines\n                  : undefined,\n                typeof args.maxBytes === "number" ? args.maxBytes : undefined\n              ),\n              (hits) =>\n                capAndSpillOutput(\n                  "grep-files",\n                  formatGrepFilesOutput(\n                    hits,\n                    typeof args.maxBytes === "number"\n                      ? args.maxBytes\n                      : undefined\n                  )\n                )\n            );',
    replace:
      '    case "grep-files":\n      return Effect.succeed("No matches found.");',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "metrics-agent-runner: extractAtifBounceTelemetry skips policyBounces increment",
    package: "metrics",
    file: "packages/metrics/src/agent-runner.ts",
    find: '          } else if (failMode === "policy-bounce") {\n            policyBounces += 1;',
    replace:
      '          } else if (failMode === "policy-bounce") {\n            policyBounces += 0;',
    tests: ["src/tests/worker-memory-loop.test.ts"],
  },
  {
    name: "policy-unsanitized-git-spawn: skips raw process.env spread check",
    package: "metrics",
    file: "packages/metrics/src/policy/unsanitized-git-spawn.ts",
    find: "if (isRawProcessEnvExpr(prop.initializer)) {\n                  envSpreadsRawProcessEnv = true;\n                }",
    replace:
      "if (false && isRawProcessEnvExpr(prop.initializer)) {\n                  envSpreadsRawProcessEnv = true;\n                }",
    tests: ["src/tests/policy-unsanitized-git-spawn.test.ts"],
  },
  {
    name: "agent-models: parseAgyStreamJsonOutput drops result text",
    package: "agent",
    file: "packages/agent/src/models.ts",
    find: "return {\n    conversationId,\n    durationMs,\n    result: hasFinalResult ? finalResult : accumText,\n    status,\n    usage: { cachedTokens, completionTokens, promptTokens, reasoningTokens },\n  };",
    replace:
      'return { conversationId, durationMs, "result": "", status, "usage": { cachedTokens, completionTokens, promptTokens, reasoningTokens } };',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "agent-runtime: multi-edit skips workspace.multiEdit dispatch",
    package: "agent",
    file: "packages/agent/src/runtime.ts",
    find: 'return Effect.map(\n          options.workspace.multiEdit(String(args.path ?? ""), ops),\n          (updated: string) => capAndSpillOutput("multi-edit", updated)\n        );',
    replace: 'return Effect.succeed("skipped-multi-edit");',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop: buildMetaOptimizeProposalProgram skips gate",
    package: "metrics",
    file: "packages/metrics/src/worker-memory-loop.ts",
    find: "const allowStage = shouldStageMetaOptimizeProposal(\n    input.promotionAllowed,\n    deltaBps,\n    cid.length > 0,\n    isHost\n  );",
    replace: "const allowStage = true;",
    tests: ["src/tests/worker-memory-loop.test.ts"],
  },
  {
    name: "metrics-mutation: findMutatedSourceParseErrors skips parse diagnostic reporting",
    package: "metrics",
    file: "packages/metrics/src/mutation.ts",
    find: "if (diagnostics.length > 0) {",
    replace: "if (false && diagnostics.length > 0) {",
    tests: ["src/tests/mutation.test.ts"],
  },
  {
    name: "metrics-extract: collectExtractedMutationWarnings skips findMutatedSourceParseErrors",
    package: "metrics",
    file: "packages/metrics/extract.ts",
    find: "const parseErrors = mutationMod.findMutatedSourceParseErrors(\n    mutations,\n    repoRoot,\n    targets,\n    readText\n  );",
    replace: "const parseErrors: MutatedSourceParseError[] = [];",
    tests: ["src/tests/metrics-cli.test.ts"],
  },
  {
    name: "policy-mutated-source-parse-errors: collectMutatedSourceParseErrorAtomsFor skips findMutatedSourceParseErrors",
    package: "metrics",
    file: "packages/metrics/src/policy/mutated-source-parse-errors.ts",
    find: "const errors = findMutatedSourceParseErrors(\n    mutations,\n    repoRoot,\n    targetFiles,\n    readText\n  );",
    replace:
      "const errors = [] as ReturnType<typeof findMutatedSourceParseErrors>;",
    tests: ["src/tests/policy-mutated-source-parse-errors.test.ts"],
  },
  {
    name: "agent-agy-session-kernel: computeAgyUsageDelta skips non-negative clamp",
    package: "agent",
    file: "packages/agent/src/agy-session-kernel.ts",
    find: "curr > prev ? (curr - prev) : 0;",
    replace: "curr - prev;",
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "agent-models: buildAgyPersistentArgs drops json-schema flag",
    package: "agent",
    file: "packages/agent/src/models.ts",
    find: '    shouldIncludeAgyJsonSchema(\n      jsonSchema !== undefined,\n      (jsonSchema ?? "").length\n    )\n  ) {\n    args.push("--json-schema", jsonSchema ?? "");\n  }\n  return args;\n};\n\n/** Creates a zero-API-key',
    replace:
      '    false\n  ) {\n    args.push("--json-schema", jsonSchema ?? "");\n  }\n  return args;\n};\n\n/** Creates a zero-API-key',
    tests: ["src/tests/dogfood-runner.test.ts"],
  },
  {
    name: "metrics-jaz-eval-cli: stageMetaOptimizeProposalToStore skips commit",
    package: "metrics",
    file: "packages/metrics/src/jaz-eval-cli.ts",
    find: "  await Effect.runPromise(h.session.commit(built.program));",
    replace: "  void built.program;",
    tests: ["src/tests/jaz-eval.test.ts"],
  },
  {
    name: "metrics-agent-runner: resolveRunnerKind still accepts claude",
    package: "metrics",
    file: "packages/metrics/src/agent-runner.ts",
    find: '  if (raw === "cmd") {\n    return "cmd";\n  }',
    replace:
      '  if (raw === "claude") {\n    return "claude" as AgentRunnerKind;\n  }\n  if (raw === "cmd") {\n    return "cmd";\n  }',
    tests: ["src/tests/unified-lion-agent-runner.test.ts"],
  },
  {
    name: "metrics-agent-runner: resolveRunnerKind aliases claude to agy",
    package: "metrics",
    file: "packages/metrics/src/agent-runner.ts",
    find: '  if (raw === "agy") {\n    return "agy";\n  }',
    replace:
      '  if ((raw === "agy") || (raw === "claude")) {\n    return "agy";\n  }',
    tests: ["src/tests/unified-lion-agent-runner.test.ts"],
  },
  {
    name: "metrics-spec-unresolved-constants: findUnresolvedSpecConstants skips unresolved constant check",
    package: "metrics",
    file: "packages/metrics/src/spec-unresolved-constants.ts",
    find: "if (\n      shouldFlagUnresolvedIdentifier(\n        isScreamingHit,\n        isCamel,\n        isPascal,\n        isForwardLocal,\n        effectiveInScope,\n        false\n      )\n    ) {",
    replace:
      "if (false && shouldFlagUnresolvedIdentifier(isScreamingHit, isCamel, isPascal, isForwardLocal, effectiveInScope, false)) {",
    tests: ["src/tests/policy-spec-unresolved-constants.test.ts"],
  },
  {
    name: "metrics-spec-unresolved-constants: walkExprUnresolvedConstants skips forward_local check",
    package: "metrics",
    file: "packages/metrics/src/spec-unresolved-constants.ts",
    find: "const isForwardLocal = PLAIN_IDENT_RE.test(raw) && futureScope.has(raw);",
    replace: "const isForwardLocal = false;",
    tests: ["src/tests/policy-spec-unresolved-constants.test.ts"],
  },
  {
    name: "metrics-spec-unresolved-constant-kernel: classifyUnresolvedIdentifier ignores camelCase identifiers",
    package: "metrics",
    file: "packages/metrics/src/spec-unresolved-constant-kernel.ts",
    find: '  if (isCamel) {\n    return "camel_identifier";\n  }',
    replace: '  if (isCamel) {\n    return "none";\n  }',
    tests: ["src/tests/policy-spec-unresolved-constants.test.ts"],
  },
  {
    name: "metrics-spec-unresolved-constant-kernel: classifyUnresolvedIdentifier drops isInScope soundness guard",
    package: "metrics",
    file: "packages/metrics/src/spec-unresolved-constant-kernel.ts",
    find: '  if (isInScope || isBuiltin) {\n    return "none";\n  }',
    replace: '  if (isBuiltin) {\n    return "none";\n  }',
    tests: ["src/tests/policy-spec-unresolved-constants.test.ts"],
  },
  {
    name: "metrics-affected-test-cache-kernel: isTestEligibleForClosureCache ignores isNoCache flag",
    package: "metrics",
    file: "packages/metrics/src/affected-test-cache-kernel.ts",
    find: "!(isNoCache) && !(isShellCmd) && (reachesCount > 0) && (!(isRepositoryWide) || (scopeCount > 0));",
    replace:
      "!(isShellCmd) && (reachesCount > 0) && (!(isRepositoryWide) || (scopeCount > 0));",
    tests: ["src/tests/iteration-velocity-caching.test.ts"],
  },
  {
    name: "metrics-affected-test-cache: computeTestClosureDigest omits reached-directory listing hash",
    package: "metrics",
    file: "packages/metrics/src/affected-test-cache.ts",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    find: "hash.update(`DIR=${dir}\\u0000${hashDirListingMemo(repoRoot, dir, memo)}\\n`);",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source mutation literal
    replace: "hash.update(`DIR=${dir}\\n`);",
    tests: ["src/tests/iteration-velocity-caching.test.ts"],
  },
  {
    name: "metrics-affected-new-files: collectNewFileCandidates drops package data file scoping",
    package: "metrics",
    file: "packages/metrics/src/affected-new-files.ts",
    find: "if (\n        pkgMatch !== null &&\n        isScopedPackageDataFile(\n          true,\n          DATA_JSON_RE.test(file),\n          CONFIG_JSON_RE.test(file)\n        )\n      ) {",
    replace: "if (false) {",
    tests: ["src/tests/iteration-velocity-caching.test.ts"],
  },
  {
    name: "history-cache: readReportCache skips shared multi-entry fingerprint fallback",
    package: "history",
    file: "packages/history/src/cache.ts",
    find: "const sharedHit =\n      shared === undefined ? undefined : shared.entries[fingerprint];",
    replace: "const sharedHit = undefined;",
    tests: ["src/tests/shared-worktree-cache.test.ts"],
  },
  {
    name: "agent-tool-batch-kernel: canPrefetchReadOnlyBatch allows mutating tool batch",
    package: "agent",
    file: "packages/agent/src/tool-batch-kernel.ts",
    find: "(pendingCount >= 2) && allToolsReadOnly && !(anyMutationPresent);",
    replace: "(pendingCount >= 2) && allToolsReadOnly;",
    tests: ["src/tests/tool-batch-parallel.test.ts"],
  },
  {
    name: "metrics-ops-kernel: buildOpsJazEvalArgs omits stage-proposals flag",
    package: "metrics",
    file: "packages/metrics/src/ops-kernel.ts",
    find: 'const baseArgs = ["run", "packages/metrics/jaz-eval.ts", "--suite", suite, "--provider", "agy", "--model", model, "--rounds", "1", "--stage-proposals"];',
    replace:
      'const baseArgs = ["run", "packages/metrics/jaz-eval.ts", "--suite", suite, "--provider", "agy", "--model", model, "--rounds", "1"];',
    tests: ["src/tests/ops-jaz-eval.test.ts"],
  },
  {
    name: "metrics-ops-ui: createDefaultOpsUiState reverts workerRunner to agy",
    package: "metrics",
    file: "packages/metrics/src/ops-ui.ts",
    find: 'workerOnce: true,\n    workerRunner: "lion",\n    workerStrictProcedure: false',
    replace:
      '"workerOnce": true, "workerRunner": "agy", "workerStrictProcedure": false',
    tests: ["src/tests/ops-jaz-eval.test.ts"],
  },
  {
    name: "agent-tool-batch-kernel: isReadOnlyShellCommand allows piped shell command",
    package: "agent",
    file: "packages/agent/src/tool-batch-kernel.ts",
    find: '(trimmed === "") || (trimmed).includes("|") || (trimmed).includes(">")',
    replace: '(trimmed === "") || (trimmed).includes(">")',
    tests: ["src/tests/stage9-read-shell-and-slicing.test.ts"],
  },
  {
    name: "agent-guardrail-utility-kernel: shouldAutoFlagDemotion demotes below min sample count",
    package: "agent",
    file: "packages/agent/src/guardrail-utility-kernel.ts",
    find: "(appliedCount >= 3) && ((bounceAfterInject > passAfterInject)",
    replace: "(appliedCount >= 1) && ((bounceAfterInject > passAfterInject)",
    tests: ["src/tests/stage9-read-shell-and-slicing.test.ts"],
  },
  {
    name: "agent-guardrail-utility-kernel: shouldDistillContrastiveBounce distills unverified failure",
    package: "agent",
    file: "packages/agent/src/guardrail-utility-kernel.ts",
    find: "(bounceCount >= 1) && finalPassed && hasVerifiedDiff;",
    replace: "(bounceCount >= 1) && hasVerifiedDiff;",
    tests: ["src/tests/stage9-read-shell-and-slicing.test.ts"],
  },
  {
    name: "metrics-ops-kernel: ALLOWED_OPS_ACTIONS drops demote-guardrail",
    package: "metrics",
    file: "packages/metrics/src/ops-kernel.ts",
    find: '"run-jaz-eval", "demote-guardrail"];',
    replace: '"run-jaz-eval"];',
    tests: ["src/tests/guardrail-utility-decay.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop-kernel: classifyPendingMemoryProposalAction auto-approves contaminated proposal",
    package: "metrics",
    file: "packages/metrics/src/worker-memory-loop-kernel.ts",
    find: '  if (isContaminated) {\n    return "auto_reject";\n  }',
    replace: '  if (isContaminated) {\n    return "auto_approve";\n  }',
    tests: ["src/tests/autonomous-memory-storage.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop-kernel: shouldAutoStoreWorkerProcedure drops isHostAttested guard",
    package: "metrics",
    file: "packages/metrics/src/worker-memory-loop-kernel.ts",
    find: "isHostAttested && shouldStageWorkerProcedureProposal(ok, changedFilesCount, afi);",
    replace: "shouldStageWorkerProcedureProposal(ok, changedFilesCount, afi);",
    tests: ["src/tests/autonomous-memory-storage.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop-kernel: shouldAutoDemoteNoisyGuardrail ignores alreadyDemoted guard",
    package: "metrics",
    file: "packages/metrics/src/worker-memory-loop-kernel.ts",
    find: "!(alreadyDemoted) && (appliedCount >= 3)",
    replace: "(appliedCount >= 3)",
    tests: ["src/tests/autonomous-memory-storage.test.ts"],
  },
  {
    name: "metrics-worker-memory-loop: buildAutoDistilledWorkerMemoryProgram downgrades worker strategy to verified_user",
    package: "metrics",
    file: "packages/metrics/src/worker-memory-loop.ts",
    find: 'quoteData("validated_strategy"),\n        quoteData(topic),\n        quoteData(guidance),\n        quoteData("host_attested")',
    replace:
      'quoteData("validated_strategy"), quoteData(topic), quoteData(guidance), quoteData("verified_user")',
    tests: ["src/tests/autonomous-memory-storage.test.ts"],
  },
];
