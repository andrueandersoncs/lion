/**
 * CLI `inspect` and `diff` commands backed by `@lionlang/core`'s
 * `DatalogEngine` and `snapshotDatabase`.
 */

import { DatalogEngine, type JsonExpr, loadDatabase } from "@lionlang/core";
import { encodeWirePayload, liftWireExpr } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";
import {
  diffDatabases,
  formatDiffCliOutput,
  inspectDatabase,
} from "./db-diff-ops.ts";
import {
  collectRuleSources,
  evalOnDatabase,
  loadExistingDatabase,
  loadGitBaseText,
  outcomeToError,
  parseLionSourceText,
  readBindings,
  readProgramSources,
} from "./eval-helpers.ts";

export const inspectCommand: CliCommandDef = {
  args: [
    {
      description: "Path to a saved Lion database file to inspect",
      name: "file",
      optional: true,
    },
  ],
  description:
    "Summarize a saved Lion database's relations, schemas, rules, Merkle root, and counts as JSON without modifying it",
  flags: [
    {
      description: "Path to a saved Lion database file to inspect",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      alias: "d",
      default: false,
      description:
        "Also evaluate rules to include total derived row counts per relation",
      kind: "boolean",
      name: "derived",
    },
  ],
  name: "inspect",
  run: async ({ args, flags }) => {
    const filePath = args[0];
    const dbPath = flags.database as string | undefined;
    const derived = flags.derived === true;
    if (filePath !== undefined && dbPath !== undefined) {
      throw new Error("Give either a database file or --database, not both.");
    }
    const target = filePath ?? dbPath;
    if (target === undefined) {
      throw new Error(
        "Give a database file to inspect, as `lion inspect model.json`."
      );
    }
    const loaded = await loadExistingDatabase(target);
    const summary = inspectDatabase(loaded.store, { derived });
    process.stdout.write(
      `${JSON.stringify(encodeWirePayload(summary), null, 2)}\n`
    );
  },
};

export const diffCommand: CliCommandDef = {
  args: [
    { description: "Path to the base Lion database file", name: "before" },
    {
      description:
        "Path to the updated Lion database file (omit when using --apply, --eval, or --git-base)",
      name: "after",
      optional: true,
    },
  ],
  description:
    "Compute the semantic diff between two Lion databases (or --git-base / --apply / --eval), as json or markdown with --derived",
  flags: [
    {
      alias: "a",
      description:
        "Lion program file to apply in memory to the base database to preview its semantic diff (repeatable; never modifies disk)",
      kind: "string[]",
      name: "apply",
      valueName: "file",
    },
    {
      alias: "e",
      description: "Inline Lion JSON program to apply in memory for preview",
      kind: "string",
      name: "eval",
      valueName: "json",
    },
    {
      alias: "d",
      default: false,
      description: "Also compare derived rows per relation",
      kind: "boolean",
      name: "derived",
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
      default: "json",
      description: "Output format: json or markdown (default: json)",
      kind: "string",
      name: "format",
      valueName: "json|markdown",
    },
    {
      description: "Git base ref for PR diff",
      kind: "string",
      name: "git-base",
      valueName: "ref",
    },
  ],
  name: "diff",
  run: async ({ args, flags }) => {
    const beforePath = args[0] as string;
    const afterPath = args[1];
    const applyFiles = (flags.apply as readonly string[]) ?? [];
    const inline = flags.eval as string | undefined;
    const derived = flags.derived === true;
    const binds = (flags.bind as readonly string[]) ?? [];
    const bindFiles = (flags["bind-file"] as readonly string[]) ?? [];
    const format = (flags.format as string) ?? "json";
    const gitRef = flags["git-base"] as string | undefined;

    const hasPreview = applyFiles.length > 0 || inline !== undefined;
    if (afterPath !== undefined && hasPreview) {
      throw new Error(
        "Give either a second database file or --apply/--eval, not both."
      );
    }
    if (afterPath === undefined && !hasPreview && gitRef === undefined) {
      throw new Error(
        "Give a second database file, --git-base <ref>, or --apply/--eval."
      );
    }

    let beforeStore: DatalogEngine;
    let afterStore: DatalogEngine;
    let beforeRules = new Map<string, JsonExpr>();
    let afterRules = new Map<string, JsonExpr>();

    if (gitRef !== undefined) {
      const loadedAfter = await loadExistingDatabase(beforePath);
      afterStore = loadedAfter.store;
      afterRules = loadedAfter.ruleSources;

      const baseText = loadGitBaseText(process.cwd(), gitRef, beforePath);
      if (baseText === undefined) {
        beforeStore = new DatalogEngine();
      } else {
        const parsed = parseLionSourceText(baseText, `${gitRef}:${beforePath}`);
        const lifted = liftWireExpr(parsed);
        collectRuleSources(lifted, beforeRules);
        const loadedBase = loadDatabase(lifted);
        if (loadedBase.tag !== "ok") {
          throw outcomeToError(loadedBase);
        }
        beforeStore = loadedBase.value;
      }
    } else if (afterPath === undefined) {
      const loadedBefore = await loadExistingDatabase(beforePath);
      beforeStore = loadedBefore.store;
      beforeRules = loadedBefore.ruleSources;
      afterStore = beforeStore.clone();
      afterRules = new Map(beforeRules);

      const bindings = await readBindings(binds, bindFiles);
      const sources = await readProgramSources(applyFiles, inline);
      for (const [label, text] of sources) {
        const parsed = parseLionSourceText(
          text,
          label === "-" ? undefined : label
        );
        const lifted = liftWireExpr(parsed);
        collectRuleSources(lifted, afterRules);
        evalOnDatabase({ bindings, db: afterStore, expr: lifted });
      }
    } else {
      const loadedBefore = await loadExistingDatabase(beforePath);
      const loadedAfter = await loadExistingDatabase(afterPath);
      beforeStore = loadedBefore.store;
      beforeRules = loadedBefore.ruleSources;
      afterStore = loadedAfter.store;
      afterRules = loadedAfter.ruleSources;
    }

    const diff = diffDatabases(beforeStore, afterStore, {
      afterRuleSources: afterRules,
      beforeRuleSources: beforeRules,
      derived,
    });
    const rendered = formatDiffCliOutput(
      diff as unknown as Record<string, unknown>,
      {
        baseLabel: gitRef ?? beforePath,
        format,
        headLabel:
          afterPath ??
          (hasPreview ? applyFiles.join(",") || "proposal" : beforePath),
      }
    );
    process.stdout.write(`${rendered.output}\n`);
  },
};
