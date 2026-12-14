/** One Lion checkpoint. Private worktree transactions extend it without entering Git. */
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  evalLionSync,
  type LogicDatabase,
  loadDatabase,
  snapshot,
} from "@lionlang/core";
import { formatSnapshot } from "@lionlang/core/logic";
import type { LiveFactoryTask } from "./factory-types.ts";

type Form = readonly unknown[];
export const readRevision = (path: string) =>
  existsSync(path) ? readFileSync(path, "utf8") : undefined;

export const replaceRevision = (
  path: string,
  previous: string | undefined,
  next: string
) => {
  const lock = `${path}.lock`;
  const fd = openSync(lock, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, next);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (readRevision(path) !== previous) {
      throw new Error(`Stale project revision at ${path}`);
    }
    renameSync(lock, path);
  } catch (error) {
    unlinkSync(lock);
    throw error;
  }
  return next;
};

const forms = (text: string): Form[] => {
  const program: unknown = JSON.parse(text);
  if (
    !Array.isArray(program) ||
    program[0] !== "begin" ||
    !program.slice(1).every(Array.isArray)
  ) {
    throw new Error("Invalid Lion project checkpoint");
  }
  return program.slice(1);
};

// Evaluate prospective text with the checkpoint's own rules. Task execution
// traces and delivery IDs are private operational data, outside project_item.
type ProjectText = readonly [kind: "goal" | "task", id: string, text: string];

const hasProjectSchema = (program: readonly Form[]) =>
  program.some(([op, name]) => op === "relation" && name === "project_item");

export const requireDefinitions = (program: readonly Form[]) => {
  if (
    !program.some(
      ([op, goal]) =>
        op === "invariant" &&
        Array.isArray(goal) &&
        goal[0] === "project_undefined"
    )
  ) {
    throw new Error("Missing project definition checks");
  }
};

export const validateProjectText = (
  revision: string | undefined,
  entries: readonly ProjectText[]
) => {
  if (revision === undefined) {
    return;
  }
  const program = forms(revision);
  // Standalone intent databases have no project collections.
  if (!hasProjectSchema(program)) {
    return;
  }
  requireDefinitions(program);
  const proposed = entries.map((entry) => [
    "project_text",
    ...entry.map((value) => ["quote", value]),
  ]);
  evalLionSync(["begin", ...program, ["fact", ...proposed]]);
};

const intentSchema = forms(
  readFileSync(join(import.meta.dirname, "lion/intent-rules.json"), "utf8")
);
const intentRelations = new Set(
  intentSchema.filter((f) => f[0] === "relation").map((f) => f[1])
);
const intentFact = (row: unknown) =>
  Array.isArray(row) && intentRelations.has(row[0]);

// Prompt selection and revision hashing must read the same projection. Keep
// transient request facts and unrelated project data out of the intent writer.
const derivedContext = new Set<unknown>([
  "assessment_cell",
  "agent_instruction",
  "agent_match",
  "agent_prompt",
  "agent_content",
  "agent_required",
  "agent_scope_error",
  "agent_omission",
  "agent_path",
  "agent_request",
]);
const promptRelations = new Set([
  "knowledge_rule",
  ...intentRelations,
  ...derivedContext,
  "specification",
  "methodology",
  "register_method",
  "agent_order",
  "agent_scope",
]);

const projectRelations = (revision: string, names: ReadonlySet<unknown>) => {
  const selected: Form[] = [];
  const includes = (row: unknown) => Array.isArray(row) && names.has(row[0]);
  const shared = forms(revision);
  for (const form of shared) {
    const [op, head] = form;
    if (op === "fact") {
      const rows = form.slice(1).filter(includes);
      if (rows.some((r) => Array.isArray(r) && derivedContext.has(r[0]))) {
        throw new Error("Worker context must be derived for each request");
      }
      if (rows.length) {
        selected.push(["fact", ...rows]);
      }
    } else if (
      (op === "relation" && names.has(head)) ||
      (op === "rule" && includes(head)) ||
      (op === "invariant" && includes(head))
    ) {
      selected.push(form);
    }
  }
  if (!selected.some((f) => f[0] === "relation" && f[1] === "intent_record")) {
    throw new Error("Project lacks intent relations");
  }
  if (
    names === promptRelations &&
    hasProjectSchema(shared) &&
    !selected.some(
      ([op, name]) =>
        op === "invariant" &&
        Array.isArray(name) &&
        name[0] === "agent_omission"
    )
  ) {
    throw new Error("Project lacks agent prompt selection");
  }
  return ["begin", ...selected];
};

export const intentProjection = (revision: string | undefined) =>
  revision === undefined
    ? ["begin", ...intentSchema]
    : projectRelations(revision, intentRelations);
export const promptProjection = (revision: string) =>
  projectRelations(revision, promptRelations);

export const writeIntents = (
  path: string,
  revision: string | undefined,
  database: LogicDatabase
) => {
  const preserved: Form[] = [];
  for (const form of revision === undefined ? intentSchema : forms(revision)) {
    if (form[0] !== "fact") {
      preserved.push(form);
      continue;
    }
    const other = form.slice(1).filter((row) => !intentFact(row));
    if (other.length) {
      preserved.push(["fact", ...other]);
    }
  }
  const saved = snapshot(database) as Form;
  const rows: unknown[][] = saved
    .filter(Array.isArray)
    .flatMap((f) => (f[0] === "fact" ? f.slice(1).filter(intentFact) : []));
  // Fresh values can shadow relation names outside the intent projection.
  const quoted = rows.map(([name, ...args]) => [
    name,
    ...args.map((value: unknown) =>
      typeof value === "string" ? ["quote", value] : value
    ),
  ]);
  if (quoted.length) {
    // Cross-collection invariants must see the replacement intents on reload.
    const lastFact = preserved.findLastIndex(([op]) => op === "fact");
    preserved.splice(lastFact < 0 ? preserved.length : lastFact + 1, 0, [
      "fact",
      ...quoted,
    ]);
  }
  const next = formatSnapshot(["begin", ...preserved]);
  if (hasProjectSchema(preserved)) {
    requireDefinitions(preserved);
    evalLionSync(JSON.parse(next));
  }
  return replaceRevision(path, revision, next);
};

const taskFact = ({ id, ...record }: LiveFactoryTask) => [
  "task",
  ["quote", id],
  ["quote", record],
];
const transactionPath = (runtimeDir: string) =>
  join(runtimeDir, "project.journal");
const taskRows = (value: unknown): LiveFactoryTask[] => {
  if (!Array.isArray(value)) {
    throw new Error("Invalid project tasks");
  }
  const ids = new Set<string>();
  for (const row of value) {
    if (
      !row ||
      typeof row.id !== "string" ||
      !row.id ||
      ids.has(row.id) ||
      typeof row.goal !== "string" ||
      typeof row.title !== "string" ||
      typeof row.stage !== "string" ||
      typeof row.status !== "string" ||
      !Array.isArray(row.stageRuns) ||
      !Array.isArray(row.proposedActs) ||
      !Number.isInteger(row.revision)
    ) {
      throw new Error("Invalid or duplicate Factory task");
    }
    ids.add(row.id);
  }
  return value;
};

// The private transaction is data only. Never execute a user-supplied WAL as code.
const readTransaction = (revision: string | undefined) => {
  if (revision === undefined) {
    return [];
  }
  const tx: unknown = JSON.parse(revision);
  if (!Array.isArray(tx) || tx[0] !== "fact") {
    throw new Error("Invalid project transaction");
  }
  return taskRows(
    tx.slice(1).map((row) => {
      if (
        !Array.isArray(row) ||
        row.length !== 3 ||
        row[0] !== "task" ||
        !Array.isArray(row[1]) ||
        !Array.isArray(row[2]) ||
        row[1].length !== 2 ||
        row[2].length !== 2 ||
        row[1][0] !== "quote" ||
        row[2][0] !== "quote" ||
        !row[2][1] ||
        typeof row[2][1] !== "object" ||
        "id" in row[2][1]
      ) {
        throw new Error("Invalid task fact");
      }
      return { id: row[1][1], ...row[2][1] };
    })
  );
};

export const openProjectDatabase = (
  checkpoint: string,
  runtimeDir = join(dirname(checkpoint), "../.lion/factory")
) => {
  const rows = readTransaction(readRevision(transactionPath(runtimeDir)));
  const shared = forms(readFileSync(checkpoint, "utf8"));
  requireDefinitions(shared);
  const program = ["begin", ...shared];
  if (rows.length) {
    program.push(["fact", ...rows.map(taskFact)]);
  }
  return loadDatabase(program);
};

/** Factory owns the private task records. Shared tasks stay in the checkpoint. */
export const openProjectTasks = (checkpoint: string, runtimeDir: string) => {
  const path = transactionPath(runtimeDir);
  let revision = readRevision(path);
  const legacy = join(runtimeDir, "tasks.json");
  // Replay just the task projection on worker updates. The worker never
  // rewrites research, decisions or intents, even during concurrent edits.
  const project = existsSync(checkpoint)
    ? forms(readFileSync(checkpoint, "utf8"))
    : [];
  const schema = project.find(
    (f) => f[0] === "relation" && f[1] === "task"
  ) ?? ["relation", "task", ["id", "record"], { key: "id" }];
  const shared = project.flatMap((f) =>
    f[0] === "fact"
      ? f.slice(1).filter((row) => Array.isArray(row) && row[0] === "task")
      : []
  );
  const taskText = ({
    id,
    title,
    goal,
  }: {
    id: string;
    title: string;
    goal: string;
  }): ProjectText[] => [
    ["task", id, `${title} ${goal}`],
    ["goal", id, goal],
  ];
  // Running a worker changes its journal frequently. Recheck whenever
  // the shared revision or any public task text changes.
  let validated: { revision: string | undefined; text: string } | undefined;
  const validate = (entries: readonly ProjectText[]) => {
    const current = readRevision(checkpoint);
    const text = JSON.stringify(entries);
    if (
      validated &&
      validated.revision === current &&
      validated.text === text
    ) {
      return;
    }
    validateProjectText(current, entries);
    validated = { revision: current, text };
  };
  const replay = (tasks: LiveFactoryTask[]) => {
    if (!tasks.length) {
      return [];
    }
    validate(tasks.flatMap(taskText));
    const rows = evalLionSync([
      "begin",
      schema,
      ["fact", ...shared, ...tasks.map(taskFact)],
      ["query", ["task", "?id", "?record"]],
    ]) as { id: string; record: object }[];
    const ids = new Set(tasks.map((t) => t.id));
    if (rows.length !== shared.length + tasks.length) {
      throw new Error("Conflicting project task identity");
    }
    return taskRows(
      rows
        .filter((r) => ids.has(r.id))
        .map(({ id, record }) => ({ id, ...record }))
    );
  };
  const commit = (tasks: Iterable<LiveFactoryTask>) => {
    const rows = replay(taskRows([...tasks]));
    revision = replaceRevision(
      path,
      revision,
      JSON.stringify(["fact", ...rows.map(taskFact)])
    );
  };
  if (existsSync(legacy)) {
    const old = taskRows(JSON.parse(readFileSync(legacy, "utf8")));
    if (revision === undefined) {
      commit(old);
    }
    if (!isDeepStrictEqual(old, readTransaction(revision))) {
      throw new Error("Conflicting legacy Factory tasks");
    }
    unlinkSync(legacy);
  }
  // Lion returns frozen nested facts. Resume each worker with a mutable, isolated copy.
  const tasks = structuredClone(replay(readTransaction(revision)));
  for (const task of tasks) {
    task.activeStageRunning = false;
    task.autoRunning = false;
    task.mergeAuthorized = false;
  }
  return {
    commit,
    tasks,
    validateTask: (id: string, title: string, goal: string) =>
      validate(taskText({ id, title, goal })),
    validateGoal: (id: string, text: string) => validate([["goal", id, text]]),
  };
};
