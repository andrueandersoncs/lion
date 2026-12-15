// Build disposable copies of the source tree. Nothing is written in core.
// Match once or fail so that drift cannot silently remove an intervention.
import { ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const root = "packages/core/src";
export const options = [
  "current",
  "local",
  "shared",
  "dispatch",
  "lazy",
  "published",
  "selective",
  "marker",
  "computed",
  "joint",
  "candidate",
];
const read = (p) => readFileSync(p, "utf8");
const lines = (s) => s.trimEnd().split("\n");
export function variant(mode) {
  ok(options.includes(mode));
  const edits = new Map();
  const file = (path) => join(root, `${path}.ts`);
  function replace(path, old, value, count = 1) {
    const p = file(path),
      s = edits.get(p) ?? read(p);
    ok(!s.includes("// Generated from specs/"));
    strictEqual(
      typeof old === "string"
        ? s.split(old).length - 1
        : [...s.matchAll(old)].length,
      count,
      path
    );
    edits.set(
      p,
      typeof old === "string"
        ? s.replace(old, () => value)
        : s.replace(old, value)
    );
  }
  const ask = "evaluation/asking",
    db = "modules/db",
    plan = "modules/planning/native",
    proof = "modules/proof",
    logic = "evaluation/special-forms/logic";
  if (mode === "local") {
    replace(proof, "logicError, takes", "logicError, takes, WaitingError");
    replace(
      proof,
      "withDatabase((db) => Effect.succeed(verifyProofAt(proof, claim, db)))",
      `Effect.gen(function* () {
        if (yield* isWriting) {
          return yield* new WaitingError({ value: null });
        }
        return verifyProofAt(proof, claim, yield* LionDatabaseService);
      })`
    );
  }
  if (!["current", "local"].includes(mode)) {
    // Generalize the planner's existing question constructor and use its
    // identity to avoid claiming a waiting database read is argument-only.
    replace(
      ask,
      "import { logicError, WaitingError }",
      "import { type Count, logicError, takes, WaitingError }"
    );
    replace(ask, "import { isQuestion,", "import { DeferredCall, isQuestion,");
    replace(
      ask,
      "/** True while",
      `const readers = new WeakSet<object>();
export const readsDatabase = (fn: unknown) =>
  typeof fn === "function" && readers.has(fn);

export const reader = <A extends unknown[], B, E, R>(
  n: Count,
  fn: (...args: A) => Effect.Effect<B, E, R>,
  signature?: string,
  name?: string
) => {
  const ask = takes(
    n,
    (...args: A) =>
      Effect.flatMap(isWriting, (writing): Effect.Effect<B | DeferredCall, E, R> =>
        writing ? Effect.succeed(new DeferredCall(ask, name, args)) : fn(...args)
      ),
    signature
  );
  readers.add(ask);
  return ask;
};

/** True while`
    );
    replace(plan, "ResourceLimitError, takes", "ResourceLimitError");
    replace(plan, "import { isWriting }", "import { reader as question }");
    replace(plan, 'import { DeferredCall } from "@/logic/terms";\n', "");
    replace(
      plan,
      / {2}\/\/ Like a query,[\s\S]*? {2}return \{\n {4}"make-true":/g,
      '  return {\n    "make-true":'
    );
    replace(plan, / {6}"plan\/(make-true|verify\?|replay)",\n/g, "", 3);
    replace(
      db,
      'import { takes, WaitingError } from "@/errors/evaluation";\nimport { isWriting }',
      "import { reader as takes }"
    );
    replace(
      db,
      `        if (yield* isWriting) {
          return yield* new WaitingError({ value: null });
        }
`,
      ""
    );
    replace(
      proof,
      "import { answer, isWriting }",
      "import { answer, isWriting, reader }"
    );
    replace(proof, '  "valid?": takes(', '  "valid?": reader(');
    replace(
      proof,
      "  takes(\n    1,\n    (spec: unknown)",
      "  reader(\n    1,\n    (spec: unknown)"
    );
    // Preserve goal dispatch and the non-database SAT, SMT and trace paths.
    replace(
      proof,
      "const goalProofForm =",
      `const readSpec = reader([1, 2], dispatchProveSpec, undefined, "proof/prove");

const goalProofForm =`
    );
    replace(
      proof,
      "        return dispatchProveSpec(target, optionsOrSchema);",
      `        if (Array.isArray(target) || (isPlainObject(target) &&
          ARRAY_TARGET_MODES.has(explicitModeOf(target, optionsOrSchema) ?? inferProveMode(target)))) {
          return dispatchProveSpec(target, optionsOrSchema);
        }
        return optionsOrSchema === undefined ? readSpec(target) : readSpec(target, optionsOrSchema);`
    );
    replace(logic, "  known,\n  writing,", "  known,\n  reader,\n  writing,");
    replace(
      logic,
      "export const evaluateSnapshot = () =>",
      "const snapshot = reader(0, () =>"
    );
    replace(
      logic,
      "  });\n\nconst VARIABLE_NAME",
      '  }), undefined, "snapshot");\nexport const evaluateSnapshot = () => snapshot();\n\nconst VARIABLE_NAME'
    );
    replace(
      "modules/index",
      "import { installReplay }",
      'import { readsDatabase } from "@/evaluation/asking";\nimport { installReplay }'
    );
    replace(
      "modules/index",
      "readsOnlyArguments(pureStdlib);",
      `readsOnlyArguments(Object.fromEntries(
  Object.entries(pureStdlib).filter(([, fn]) => !readsDatabase(fn))
));`
    );
  }
  const after = ["selective", "marker", "computed", "joint"].includes(mode);
  if (
    mode === "dispatch" ||
    mode === "published" ||
    after ||
    mode === "candidate"
  ) {
    replace(
      proof,
      "  isGoal,\n",
      "  DeferredCall,\n  isGoal,\n  recordKeys,\n"
    );
    replace(
      proof,
      "if (isGoal(target)) {",
      `if (isGoal(target) && !(target instanceof DeferredCall &&
          typeof target.fn === "function" && recordKeys(target.fn) !== undefined)) {`
    );
    replace(
      proof,
      `if (Array.isArray(target) || (isPlainObject(target) &&
          ARRAY_TARGET_MODES.has(explicitModeOf(target, optionsOrSchema) ?? inferProveMode(target)))) {`,
      `if ((Array.isArray(target) && !(isPlainObject(optionsOrSchema) && optionsOrSchema.mode === "trace")) ||
          (isPlainObject(target) && ["sat", "smt"].includes(explicitModeOf(target, optionsOrSchema) ?? inferProveMode(target)))) {`
    );
  }
  if (mode === "lazy") {
    replace(
      "logic/maintain",
      "const adrift = !done || (blind && !orderOf(model).sure.has(stratum));",
      "const adrift = !done || blind;"
    );
  }
  if (mode === "published") {
    replace(
      "logic/database",
      "  database.lastTxReport = report;",
      `  database.lastTxReport = report;
  database.model = undefined;
  database.goals.clear();`
    );
  }
  if (after) {
    const maintain = "logic/maintain";
    replace(
      maintain,
      "interface Order {",
      "interface Order {\n  readonly late: readonly Stratum[];"
    );
    replace(
      maintain,
      "  const order = {\n    strata: [",
      "  const deferred = strata.filter(late);\n  const order = {\n    late: deferred,\n    strata: ["
    );
    replace(maintain, "...strata.filter(late),", "...deferred,");
    replace(
      maintain,
      "const ORDERS =",
      `export const forgetLate = (model: Model) => {
  const { late } = orderOf(model);
  for (const s of late) forget(model, s.members);
  return late.length > 0;
};

const ORDERS =`
    );
    if (mode === "computed" || mode === "joint") {
      replace(
        maintain,
        "  return late.length > 0;",
        `  const expired = new Set(late.flatMap(s => [...s.members]));
  for (const [name, inputs] of model.computed) {
    if (inputs.some(i => expired.has(i))) {
      model.computed.delete(name);
      model.relations.delete(name);
    }
  }
  return late.length > 0;`
      );
    }
    if (mode === "marker" || mode === "joint") {
      replace(
        maintain,
        "  for (const s of late) forget(model, s.members);",
        `  for (const s of late) {
    forget(model, s.members);
    for (const name of s.members) model.last.set(name, "forgotten");
  }`
      );
    }
    replace(
      "logic/database",
      "import { maintain, type Pass",
      "import { forgetLate, maintain, type Pass"
    );
    replace(
      "logic/database",
      "  database.lastTxReport = report;",
      `  database.lastTxReport = report;
  if (database.model && forgetLate(database.model)) database.goals.clear();`
    );
  }
  // Single-writer intervention only. The history is provisional until
  // validation finishes. Nothing rewrites deltas or cached model state.
  if (mode === "candidate") {
    const d = "logic/database";
    replace(d, "const recordCommittedFacts = (", "const prepareFacts = (");
    replace(
      d,
      `): void => {
  database.lastTouched = facts === undefined ? undefined : facts.touched;
  if (facts === undefined) {
    return;
  }
  const tx = database.nextTxId;
  database.nextTxId = tx + 1;`,
      `): (() => void) => {
  if (facts === undefined) {
    return () => { database.lastTouched = undefined; };
  }
  const tx = database.nextTxId;`
    );
    replace(
      d,
      "  propagateSecondaryIndexDeltas(database.secondaryIndexes, txData);",
      `  return () => {
  database.lastTouched = facts.touched;
  database.nextTxId = tx + 1;
  propagateSecondaryIndexDeltas(database.secondaryIndexes, txData);`
    );
    replace(
      d,
      "    listener(report);\n  }\n};",
      "    listener(report);\n  }\n  };\n};"
    );
    replace(
      d,
      "    return upkeep.after.pipe(",
      `    const size = database.txLog.length;
    const publish = prepareFacts(database, facts);
    return upkeep.after.pipe(`
    );
    replace(
      d,
      "return recordCommittedFacts(database, facts);",
      "return publish();"
    );
    replace(
      d,
      "          undo();\n          return upkeep.undone;",
      "          database.txLog.length = size;\n          undo();\n          return upkeep.undone;"
    );
  }
  return edits;
}
export function withCopy(mode, work) {
  const temp = mkdtempSync(resolve(".lion", "reader-test-"));
  try {
    const edits = variant(mode);
    cpSync(root, join(temp, "src"), {
      recursive: true,
      filter: (p) => !p.endsWith("/tests"),
    });
    const config = read("packages/core/tsconfig.json").replace(
      /"include": \[.*?\]/,
      '"include": ["src","src/modules/planning/*.json"]'
    );
    writeFileSync(join(temp, "tsconfig.json"), config);
    const changes = [];
    for (const [p, body] of edits) {
      const name = p.slice(root.length + 1);
      writeFileSync(join(temp, "src", name), body);
      changes.push({
        name,
        before: lines(read(p)).length,
        after: lines(body).length,
        sha: sha(body),
      });
    }
    return work(temp, changes);
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
}
if (import.meta.main) {
  for (const mode of options) {
    withCopy(mode, (temp, changes) => {
      console.log(
        mode,
        changes.map((c) => [c.name, c.after - c.before])
      );
      execFileSync(
        "bun",
        ["x", "tsc", "--project", temp, "--pretty", "false"],
        { stdio: "inherit" }
      );
    });
  }
}
