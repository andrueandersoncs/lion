/**
 * Static AST analysis, lint, relation-arity validation, and caret-formatted
 * diagnostics for `lion check`.
 */

import {
  analyze,
  type DatalogEngine,
  type JsonExpr,
  pathToPointer,
} from "@lionlang/core";
import { liftWireExpr } from "@lionlang/server";
import {
  BundleError,
  bundleFile,
  hasTopLevelImports,
} from "./bundle-command.ts";
import type { CliCommandDef } from "./cli-parser.ts";
import {
  parseLionSourceText,
  readBindings,
  readDatabaseOrEmpty,
  readProgramSource,
} from "./eval-helpers.ts";
import { formatAnalysisFindingsWithCarets } from "./span-caret.ts";

export interface CheckFinding {
  readonly at: string;
  readonly code?: string;
  readonly error?: string;
  readonly warning?: string;
}

const collectInlineRelArities = (
  expr: JsonExpr,
  arities: Map<string, number>
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  if (expr[0] === "rel" && typeof expr[1] === "string") {
    const schemaArg = expr[2];
    if (
      Array.isArray(schemaArg) &&
      schemaArg[0] === "quote" &&
      Array.isArray(schemaArg[1])
    ) {
      arities.set(expr[1], schemaArg[1].length);
    }
    return;
  }
  if (expr[0] === "begin") {
    for (let i = 1; i < expr.length; i += 1) {
      collectInlineRelArities(expr[i] as JsonExpr, arities);
    }
  }
};

const checkGoalArity = (
  goal: JsonExpr,
  path: readonly (number | string)[],
  arities: ReadonlyMap<string, number>,
  out: CheckFinding[]
): void => {
  if (!Array.isArray(goal) || typeof goal[0] !== "string") {
    return;
  }
  const head = goal[0];
  if (head === "not" && goal.length === 2) {
    checkGoalArity(goal[1] as JsonExpr, [...path, 1], arities, out);
    return;
  }
  if (head === "=" || head === "when" || head === "bind") {
    return;
  }
  if (head === "exists" && goal.length === 3) {
    checkGoalArity(goal[2] as JsonExpr, [...path, 2], arities, out);
    return;
  }
  const expected = arities.get(head);
  if (expected !== undefined && goal.length - 1 !== expected) {
    const got = goal.length - 1;
    out.push({
      at: pathToPointer(path),
      code: "relation-arity",
      error: `"${head}" takes ${expected} argument${expected === 1 ? "" : "s"} but got ${got}.`,
    });
  }
};

const walkRelationArities = (
  expr: JsonExpr,
  path: readonly (number | string)[],
  arities: ReadonlyMap<string, number>,
  out: CheckFinding[]
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if ((head === "fact" || head === "retract") && typeof expr[1] === "string") {
    const expected = arities.get(expr[1]);
    const got = expr.length - 2;
    if (expected !== undefined && got !== expected) {
      out.push({
        at: pathToPointer(path),
        code: "relation-arity",
        error: `"${expr[1]}" takes ${expected} argument${expected === 1 ? "" : "s"} but got ${got}.`,
      });
    }
    return;
  }
  if (head === "query") {
    for (let i = 1; i < expr.length; i += 1) {
      checkGoalArity(expr[i] as JsonExpr, [...path, i], arities, out);
    }
    return;
  }
  if ((head === "why" || head === "truth") && expr.length >= 2) {
    checkGoalArity(expr[1] as JsonExpr, [...path, 1], arities, out);
    return;
  }
  if (head === "rule" && expr.length >= 3) {
    checkGoalArity(expr[2] as JsonExpr, [...path, 2], arities, out);
    for (let i = 3; i < expr.length; i += 1) {
      checkGoalArity(expr[i] as JsonExpr, [...path, i], arities, out);
    }
    return;
  }
  if (head === "assuming" && expr.length >= 3) {
    if (Array.isArray(expr[1])) {
      for (let i = 0; i < expr[1].length; i += 1) {
        checkGoalArity(expr[1][i] as JsonExpr, [...path, 1, i], arities, out);
      }
    }
    walkRelationArities(expr[2] as JsonExpr, [...path, 2], arities, out);
    return;
  }
  for (let i = 0; i < expr.length; i += 1) {
    walkRelationArities(expr[i] as JsonExpr, [...path, i], arities, out);
  }
};

/** Runs `@lionlang/core` static analysis and relation-arity checks against an optional database and bindings. */
export const findings = (
  program: unknown,
  extraGlobals: readonly string[] = [],
  db?: DatalogEngine
): readonly CheckFinding[] => {
  const expr = liftWireExpr(program);
  const arities = new Map<string, number>();
  if (db !== undefined) {
    for (const [name, cols] of db.schemas) {
      arities.set(name, cols.length);
    }
  }
  collectInlineRelArities(expr, arities);

  const report = analyze(expr, {
    extraGlobals: [...extraGlobals, ...arities.keys()],
  });
  const out: CheckFinding[] = report.diagnostics.map((d) =>
    d.severity === "error"
      ? { at: d.pointer, code: d.code, error: d.message }
      : { at: d.pointer, code: d.code, warning: d.message }
  );
  walkRelationArities(expr, [], arities, out);
  return out;
};

export const checkCommand: CliCommandDef = {
  args: [
    {
      description:
        "Path to a Lion JSON program, or - to read from standard input",
      name: "file",
      optional: true,
    },
  ],
  description:
    "Statically analyze and lint a Lion JSON program without running it",
  flags: [
    {
      alias: "e",
      description: "Lion JSON program given directly on the command line",
      kind: "string",
      name: "eval",
      valueName: "json",
    },
    {
      description:
        "Lion JSON database file whose relations are in scope while checking. Never modified.",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      alias: "b",
      description: "Bind a top-level name to a JSON value (`name=<json>`)",
      kind: "string[]",
      name: "bind",
      valueName: "name=json",
    },
    {
      description: "Bind a top-level name from a JSON file (`name=<path>`)",
      kind: "string[]",
      name: "bind-file",
      valueName: "name=path",
    },
    {
      default: false,
      description: "Enable additional claim/lint warning checks",
      kind: "boolean",
      name: "claims",
    },
  ],
  name: "check",
  run: async ({ args, flags }) => {
    const filePath = args[0];
    const inline = flags.eval as string | undefined;
    const dbPath = flags.database as string | undefined;
    const binds = (flags.bind as readonly string[]) ?? [];
    const bindFiles = (flags["bind-file"] as readonly string[]) ?? [];

    const store =
      dbPath === undefined
        ? undefined
        : (await readDatabaseOrEmpty(dbPath)).store;
    const bindings = await readBindings(binds, bindFiles);
    const text = await readProgramSource(filePath, inline);
    const checkLabel = filePath === "-" ? undefined : filePath;
    const parsed = parseLionSourceText(text, checkLabel);

    let program: JsonExpr = parsed;
    if (checkLabel !== undefined && hasTopLevelImports(parsed)) {
      try {
        program = (await bundleFile(checkLabel)).program;
      } catch (cause) {
        if (cause instanceof BundleError) {
          const bundleFindings = [{ at: cause.pointer, error: cause.message }];
          process.stdout.write(`${JSON.stringify(bundleFindings, null, 2)}\n`);
          throw cause;
        }
        throw cause;
      }
    }

    const found = findings(program, Object.keys(bindings), store);
    process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
    if (found.some((each) => each.error !== undefined)) {
      const caretSummary = formatAnalysisFindingsWithCarets(
        text,
        found,
        checkLabel
      );
      throw new Error(
        caretSummary.length > 0
          ? `The program has parts that fail when they run.\n${caretSummary}`
          : "The program has parts that fail when they run."
      );
    }
  },
};
