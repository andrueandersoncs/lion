/** One Lion checkpoint. Private worktree transactions extend it without entering Git. */
import { createHash } from "node:crypto";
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
import type { LiveFactoryTask } from "./factory-types.ts";
import {
  evalLionSync,
  type FactoryDatabase,
  type JsonExpr,
  loadFactoryDb,
  queryDb,
  quoteArgExpr,
  snapshotDb,
} from "./lion-runtime.ts";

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
  program.some(([op, name]) => op === "rel" && name === "project_item");

export const requireDefinitions = (program: readonly Form[]) => {
  if (
    !program.some(
      ([op, id]) =>
        op === "rule" &&
        typeof id === "string" &&
        id.includes("project_undefined")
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
    "fact",
    "project_text",
    ...entry.map((value) => ["quote", value]),
  ]);
  evalLionSync(["begin", ...program, ...proposed]);
};

const intentSchema = forms(
  readFileSync(join(import.meta.dirname, "lion/intent-rules.json"), "utf8")
);
const intentRelations = new Set<unknown>(
  intentSchema
    .filter(
      (f) => f[0] === "rel" && typeof f[1] === "string" && !f[1].startsWith("$")
    )
    .map((f) => f[1])
);
const isIntentFactForm = (form: Form) =>
  form[0] === "fact" && intentRelations.has(form[1]);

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
const promptRelations = new Set<unknown>([
  "knowledge_rule",
  ...intentRelations,
  ...derivedContext,
  "specification",
  "methodology",
  "register_method",
  "agent_order",
  "agent_scope",
]);

const unquoteStr = (v: unknown): string | undefined => {
  if (typeof v === "string") {
    return v;
  }
  if (
    Array.isArray(v) &&
    v.length === 2 &&
    v[0] === "quote" &&
    typeof v[1] === "string"
  ) {
    return v[1];
  }
  return undefined;
};

const ruleHeadRel = (form: Form): string | undefined => {
  if (form[0] !== "rule" || form.length < 3 || !Array.isArray(form[2])) {
    return undefined;
  }
  const head = form[2];
  return typeof head[0] === "string" ? head[0] : undefined;
};

const collectBodyRels = (goals: readonly unknown[], out: Set<string>): void => {
  for (const g of goals) {
    if (!Array.isArray(g) || typeof g[0] !== "string") {
      continue;
    }
    if (g[0] === "not" && Array.isArray(g[1]) && typeof g[1][0] === "string") {
      out.add(g[1][0]);
    } else if (g[0] !== "=" && g[0] !== "when" && g[0] !== "bind") {
      out.add(g[0]);
    }
  }
};

const deriveSpecHead = (form: Form): string | undefined => {
  if (form[0] !== "fact" || form[1] !== "$derive") {
    return undefined;
  }
  const raw =
    Array.isArray(form[3]) && form[3][0] === "quote" ? form[3][1] : form[3];
  if (
    raw &&
    typeof raw === "object" &&
    "head" in raw &&
    Array.isArray((raw as { head: unknown }).head) &&
    typeof (raw as { head: unknown[] }).head[0] === "string"
  ) {
    return (raw as { head: string[] }).head[0];
  }
  return undefined;
};

const collectDeriveBodyRels = (form: Form, out: Set<string>): void => {
  const raw =
    Array.isArray(form[3]) && form[3][0] === "quote" ? form[3][1] : form[3];
  if (!raw || typeof raw !== "object") {
    return;
  }
  const spec = raw as {
    baseBody?: unknown[];
    body?: unknown[];
    postBody?: unknown[];
    aggs?: { body?: unknown[] }[];
  };
  if (Array.isArray(spec.baseBody)) {
    collectBodyRels(spec.baseBody, out);
  }
  if (Array.isArray(spec.body)) {
    collectBodyRels(spec.body, out);
  }
  if (Array.isArray(spec.postBody)) {
    collectBodyRels(spec.postBody, out);
  }
  if (Array.isArray(spec.aggs)) {
    for (const a of spec.aggs) {
      if (Array.isArray(a.body)) {
        collectBodyRels(a.body, out);
      }
    }
  }
};

const isHelperRel = (name: string): boolean =>
  name.startsWith("__aux_") ||
  name.startsWith("__proj_") ||
  name.startsWith("__unnest_");

const isAgentOmissionInv = (form: Form): boolean =>
  form[0] === "rule" &&
  typeof form[1] === "string" &&
  form[1].includes("agent_omission");

const projectRelations = (revision: string, names: ReadonlySet<unknown>) => {
  const shared = forms(revision);
  const included = new Set<unknown>(names);

  // Close over auxiliary helper relations (`__aux_*`, `__proj_*`, `__unnest_*`) referenced
  // by rules or `$derive` specs belonging to `included` (or the `agent_omission` invariant).
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const form of shared) {
      if (form[0] === "rule") {
        const head = ruleHeadRel(form);
        const includeRule =
          (head !== undefined && included.has(head)) ||
          (names === promptRelations && isAgentOmissionInv(form));
        if (includeRule) {
          const refs = new Set<string>();
          collectBodyRels(form.slice(3), refs);
          for (const r of refs) {
            if (isHelperRel(r) && !included.has(r)) {
              included.add(r);
              expanded = true;
            }
          }
        }
      } else if (form[0] === "fact" && form[1] === "$derive") {
        const head = deriveSpecHead(form);
        if (head !== undefined && included.has(head)) {
          const refs = new Set<string>();
          collectDeriveBodyRels(form, refs);
          for (const r of refs) {
            if (isHelperRel(r) && !included.has(r)) {
              included.add(r);
              expanded = true;
            }
          }
        }
      }
    }
  }

  const selected: Form[] = [];
  for (const form of shared) {
    const [op, arg1] = form;
    if (op === "rel") {
      if (
        included.has(arg1) ||
        arg1 === "$rel_key" ||
        arg1 === "$derive" ||
        (names === promptRelations && arg1 === "__inv_violation")
      ) {
        selected.push(form);
      }
    } else if (op === "fact") {
      if (arg1 === "$rel_key") {
        const target = unquoteStr(form[2]);
        if (target !== undefined && included.has(target)) {
          selected.push(form);
        }
      } else if (arg1 === "$derive") {
        const head = deriveSpecHead(form);
        if (head !== undefined && included.has(head)) {
          selected.push(form);
        }
      } else if (included.has(arg1)) {
        if (derivedContext.has(arg1)) {
          throw new Error("Worker context must be derived for each request");
        }
        selected.push(form);
      }
    } else if (op === "rule") {
      const head = ruleHeadRel(form);
      if (
        (head !== undefined && included.has(head)) ||
        (names === promptRelations && isAgentOmissionInv(form))
      ) {
        selected.push(form);
      }
    }
  }
  if (!selected.some((f) => f[0] === "rel" && f[1] === "intent_record")) {
    throw new Error("Project lacks intent relations");
  }
  if (
    names === promptRelations &&
    hasProjectSchema(shared) &&
    !selected.some(isAgentOmissionInv)
  ) {
    throw new Error("Project lacks agent prompt selection");
  }
  return ["begin", ...selected];
};

const formatProjectProgram = (program: readonly unknown[]): string => {
  const body = program.slice(1);
  return `[\n  "begin",\n${body
    .map((f, i) => `  ${JSON.stringify(f)}${i < body.length - 1 ? "," : ""}`)
    .join("\n")}\n]\n`;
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
  database: FactoryDatabase
) => {
  const preserved: Form[] = [];
  for (const form of revision === undefined ? intentSchema : forms(revision)) {
    if (isIntentFactForm(form)) {
      continue;
    }
    preserved.push(form);
  }
  const saved = snapshotDb(database) as Form;
  const quoted = saved
    .slice(1)
    .filter((f): f is Form => Array.isArray(f) && isIntentFactForm(f))
    .map(([op, rel, ...args]) => [
      op,
      rel,
      ...args.map((value: unknown) =>
        Array.isArray(value) && value[0] === "quote"
          ? value
          : quoteArgExpr(value)
      ),
    ]);
  if (quoted.length) {
    // Cross-collection invariants must see the replacement intents on reload.
    const lastFact = preserved.findLastIndex(([op]) => op === "fact");
    preserved.splice(
      lastFact < 0 ? preserved.length : lastFact + 1,
      0,
      ...quoted
    );
  }
  const next = formatProjectProgram(["begin", ...preserved]);
  if (hasProjectSchema(preserved)) {
    requireDefinitions(preserved);
    evalLionSync(JSON.parse(next));
  }
  return replaceRevision(path, revision, next);
};

const taskFact = ({ id, ...record }: LiveFactoryTask) => [
  "fact",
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
  if (!Array.isArray(tx) || tx[0] !== "begin") {
    throw new Error("Invalid project transaction");
  }
  return taskRows(
    tx.slice(1).map((row) => {
      if (
        !Array.isArray(row) ||
        row.length !== 4 ||
        row[0] !== "fact" ||
        row[1] !== "task" ||
        !Array.isArray(row[2]) ||
        !Array.isArray(row[3]) ||
        row[2].length !== 2 ||
        row[3].length !== 2 ||
        row[2][0] !== "quote" ||
        row[3][0] !== "quote" ||
        !row[3][1] ||
        typeof row[3][1] !== "object" ||
        "id" in row[3][1]
      ) {
        throw new Error("Invalid task fact");
      }
      return { id: row[2][1], ...row[3][1] };
    })
  );
};

const checkpointCache = new Map<
  string,
  { readonly db: FactoryDatabase; readonly hash: string }
>();

const loadCachedCheckpoint = (checkpoint: string): FactoryDatabase => {
  const raw = readFileSync(checkpoint, "utf8");
  const digest = createHash("sha256").update(raw).digest("hex");
  const hit = checkpointCache.get(checkpoint);
  if (hit && hit.hash === digest) {
    return hit.db.clone();
  }
  const shared = forms(raw);
  requireDefinitions(shared);
  const db = loadFactoryDb(["begin", ...(shared as JsonExpr[])]);
  checkpointCache.set(checkpoint, { db, hash: digest });
  return db.clone();
};

export const openProjectDatabase = (
  checkpoint: string,
  runtimeDir = join(dirname(checkpoint), "../.lion/factory")
): Promise<FactoryDatabase> => {
  const rows = readTransaction(readRevision(transactionPath(runtimeDir)));
  const db = loadCachedCheckpoint(checkpoint);
  if (rows.length > 0) {
    evalLionSync(["begin", ...(rows.map(taskFact) as JsonExpr[])], {
      database: db,
    });
  }
  return Promise.resolve(db);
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
  const schema = project.find((f) => f[0] === "rel" && f[1] === "task") ?? [
    "rel",
    "task",
    ["quote", ["any", "any"]],
  ];
  const shared = project.filter((f) => f[0] === "fact" && f[1] === "task");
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
    const db = loadFactoryDb([
      "begin",
      ["rel", "$rel_key", ["quote", ["str", "any"]]],
      schema,
      ["fact", "$rel_key", ["quote", "task"], ["quote", [0]]],
      ...shared,
      ...tasks.map(taskFact),
    ]);
    const rows = queryDb(db, ["task", "?id", "?record"]) as readonly {
      id: string;
      record: object;
    }[];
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
      JSON.stringify(["begin", ...rows.map(taskFact)])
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
