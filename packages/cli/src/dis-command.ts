/**
 * CLI commands for Distributed Index Space (`lion dis <subcommand>`) backed
 * directly by `@lionlang/store` (`openObjectStoreFromSpec`, `openDistributedStore`,
 * `GcRootsStore`), plus static cost-based EXPLAIN query plans (`lion explain`).
 */

import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { DatalogEngine, type JsonExpr } from "@lionlang/core";
import { encodeWirePayload, liftWireExpr } from "@lionlang/server";
import {
  type DistributedStore,
  GcRootsStore,
  openDistributedStore,
  openObjectStoreFromSpec,
} from "@lionlang/store";
import type { CliCommandDef, FlagDef } from "./cli-parser.ts";
import {
  collectRuleSources,
  evalOnDatabase,
  parseLionSourceText,
  readDatabaseOrEmpty,
  readTextOrStdin,
  saveDatabaseWithRules,
} from "./eval-helpers.ts";

export { explainCommand, formatExplainPlanText } from "./explain.ts";

const URI_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//;

/** Normalizes a CLI `--store` specifier into a canonical `file://` or `sqlite://` URI. */
export const normalizeDisStoreSpec = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new Error(
      "`--store` must be a non-empty file://, sqlite://, or local path."
    );
  }
  const schemeMatch = URI_SCHEME_RE.exec(trimmed);
  if (schemeMatch !== null) {
    const scheme = schemeMatch[1]?.toLowerCase();
    if (scheme === "file" || scheme === "sqlite") {
      return trimmed;
    }
    throw new Error(
      `Unsupported --store scheme "${scheme}://". Supported CLI schemes: file://, sqlite://, or a local path.`
    );
  }
  if (trimmed === ":memory:") {
    return "sqlite://:memory:";
  }
  const abs = resolvePath(trimmed);
  if (
    abs.endsWith(".sqlite") ||
    abs.endsWith(".sqlite3") ||
    abs.endsWith(".db")
  ) {
    return `sqlite://${abs}`;
  }
  return pathToFileURL(abs).href;
};

/** Runs an async callback against an opened `DistributedStore` and `GcRootsStore`, always closing any handle. */
export const withDisStore = async <A>(
  storeSpec: string,
  fn: (store: DistributedStore, gcRoots: GcRootsStore) => Promise<A>
): Promise<A> => {
  const opened = await openObjectStoreFromSpec(
    normalizeDisStoreSpec(storeSpec)
  );
  const store = openDistributedStore(opened.objectStore, {
    prefix: opened.prefix,
  });
  const gcRoots = new GcRootsStore(opened.objectStore, opened.prefix);
  try {
    return await fn(store, gcRoots);
  } finally {
    opened.close?.();
  }
};

const STORE_FLAG: FlagDef = {
  description:
    "Distributed store URI or local path (file://..., sqlite://..., directory, or .sqlite file)",
  kind: "string",
  name: "store",
  required: true,
  valueName: "spec",
};

const disBranchesCommand: CliCommandDef = {
  description:
    "List all branches and head commits in a Distributed Index Space store",
  flags: [STORE_FLAG],
  name: "branches",
  run: async ({ flags }) => {
    const storeSpec = flags.store as string;
    const payload = await withDisStore(storeSpec, async (store) => {
      const refs = await store.listBranches();
      const branches: Record<string, unknown> = {};
      for (const ref of refs) {
        const commit =
          ref.headCommitId === null
            ? undefined
            : await store.getCommit(ref.headCommitId);
        branches[ref.branch] = {
          commitId: ref.headCommitId,
          epoch: ref.epoch,
          ...(commit === undefined
            ? {}
            : {
                baseFactCount: commit.baseFactCount,
                merkleRoot: commit.merkleRoot,
                parents: commit.parents,
                relationCount: commit.relations.length,
                ruleCount: commit.ruleCount,
                timestampMs: commit.timestampMs,
              }),
          updatedAtMs: ref.updatedAtMs,
        };
      }
      return { branches, count: Object.keys(branches).length };
    });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  },
};

const disCommitCommand: CliCommandDef = {
  description: "Commit a Lion database or evaluated program onto a DIS branch",
  flags: [
    STORE_FLAG,
    {
      default: "main",
      description: "Target DIS branch name (default: main)",
      kind: "string",
      name: "branch",
      valueName: "name",
    },
    {
      description: "Path to a saved Lion JSON database file",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      description:
        "Path to a Lion JSON program file to evaluate (or - for stdin)",
      kind: "string",
      name: "file",
      valueName: "path",
    },
    {
      alias: "e",
      description: "Inline Lion JSON expression",
      kind: "string",
      name: "eval",
      valueName: "json",
    },
    {
      description: "Optional commit message",
      kind: "string",
      name: "message",
      valueName: "text",
    },
  ],
  name: "commit",
  run: async ({ flags }) => {
    const storeSpec = flags.store as string;
    const branch = (flags.branch as string) ?? "main";
    const dbPath = flags.database as string | undefined;
    const filePath = flags.file as string | undefined;
    const inlineExpr = flags.eval as string | undefined;
    const message = flags.message as string | undefined;

    const record = await withDisStore(storeSpec, async (store) => {
      const existingHead = await store.getBranchHead(branch);
      let db: DatalogEngine;
      const ruleSources = new Map<string, JsonExpr>();
      if (dbPath !== undefined) {
        const loaded = await readDatabaseOrEmpty(dbPath);
        db = loaded.store;
        for (const [k, v] of loaded.ruleSources) {
          ruleSources.set(k, v);
        }
      } else if (existingHead?.headCommitId == null) {
        db = new DatalogEngine();
      } else {
        db = await store.loadSnapshot(existingHead.headCommitId);
      }

      if (filePath !== undefined) {
        const raw = await readTextOrStdin(filePath);
        const expr = liftWireExpr(parseLionSourceText(raw, filePath));
        collectRuleSources(expr, ruleSources);
        evalOnDatabase({ db, expr });
      }
      if (inlineExpr !== undefined) {
        const expr = liftWireExpr(parseLionSourceText(inlineExpr));
        collectRuleSources(expr, ruleSources);
        evalOnDatabase({ db, expr });
      }

      const fullProgram = saveDatabaseWithRules(db, ruleSources);
      return await store.commit(branch, fullProgram, {
        ...(message === undefined ? {} : { message }),
      });
    });

    process.stdout.write(
      `${JSON.stringify(
        {
          baseFactCount: record.baseFactCount,
          branch: record.branch,
          commitId: record.commitId,
          merkleRoot: record.merkleRoot,
          parents: record.parents,
          relationCount: record.relations.length,
          ruleCount: record.ruleCount,
          snapshotHash: record.snapshotHash,
          timestampMs: record.timestampMs,
        },
        null,
        2
      )}\n`
    );
  },
};

const disBranchCommand: CliCommandDef = {
  args: [
    { description: "Source branch name or commit ID", name: "from" },
    { description: "New branch name to create", name: "name" },
  ],
  description:
    "Create an O(1) zero-copy DIS branch from an existing branch or commit ID",
  flags: [STORE_FLAG],
  name: "branch",
  run: async ({ args, flags }) => {
    const from = args[0] as string;
    const name = args[1] as string;
    const head = await withDisStore(flags.store as string, (store) =>
      store.createBranch(name, from)
    );
    process.stdout.write(`${JSON.stringify(head, null, 2)}\n`);
  },
};

const disDeleteBranchCommand: CliCommandDef = {
  args: [
    { description: "Branch name to delete (cannot be main)", name: "name" },
  ],
  description: "Delete a non-protected DIS branch",
  flags: [STORE_FLAG],
  name: "delete-branch",
  run: async ({ args, flags }) => {
    const name = args[0] as string;
    if (name === "main") {
      throw new Error('Cannot delete protected branch "main".');
    }
    await withDisStore(flags.store as string, async (store) => {
      const existing = await store.getBranchHead(name);
      if (existing === undefined) {
        throw new Error(`Unknown branch "${name}".`);
      }
      await store.deleteBranch(name);
    });
    process.stdout.write(
      `${JSON.stringify({ deleted: name, ok: true }, null, 2)}\n`
    );
  },
};

const disDiffCommand: CliCommandDef = {
  args: [
    { description: "Base branch name or commit ID", name: "from" },
    { description: "Target branch name or commit ID", name: "to" },
  ],
  description: "Compute a structural diff between two DIS refs",
  flags: [STORE_FLAG],
  name: "diff",
  run: async ({ args, flags }) => {
    const from = args[0] as string;
    const to = args[1] as string;
    const diff = await withDisStore(flags.store as string, (store) =>
      store.diff(from, to)
    );
    process.stdout.write(
      `${JSON.stringify(encodeWirePayload(diff), null, 2)}\n`
    );
  },
};

const disMergeCommand: CliCommandDef = {
  args: [
    { description: "Source branch to merge from", name: "source" },
    { description: "Target branch to merge into", name: "target" },
  ],
  description: "Perform a CALM-guarded 3-way merge of two DIS branches",
  flags: [
    STORE_FLAG,
    {
      default: false,
      description:
        "Permit merging branches containing non-monotonic rules (default: false)",
      kind: "boolean",
      name: "allow-coordinated",
    },
    {
      default: "fail",
      description: "Conflict strategy: fail, ours, or theirs (default: fail)",
      kind: "string",
      name: "conflict-strategy",
      valueName: "strategy",
    },
  ],
  name: "merge",
  run: async ({ args, flags }) => {
    const source = args[0] as string;
    const target = args[1] as string;
    const allowCoordinated = flags["allow-coordinated"] === true;
    const rawStrat = (flags["conflict-strategy"] as string) ?? "fail";
    if (rawStrat !== "fail" && rawStrat !== "ours" && rawStrat !== "theirs") {
      throw new Error(
        `Invalid --conflict-strategy "${rawStrat}". Expected fail, ours, or theirs.`
      );
    }

    const output = await withDisStore(flags.store as string, async (store) => {
      const targetRef = await store.getBranchHead(target);
      const sourceRef = await store.getBranchHead(source);
      const targetDb =
        targetRef?.headCommitId == null
          ? new DatalogEngine()
          : await store.loadSnapshot(targetRef.headCommitId);
      const sourceDb =
        sourceRef?.headCommitId == null
          ? new DatalogEngine()
          : await store.loadSnapshot(sourceRef.headCommitId);
      const calmConfluent =
        targetDb.isCalmMonotone() && sourceDb.isCalmMonotone();
      if (!(calmConfluent || allowCoordinated)) {
        throw new Error(
          `Cannot merge non-monotone branches "${source}" -> "${target}" without --allow-coordinated.`
        );
      }
      const res = await store.merge(target, source, {
        conflictStrategy: rawStrat,
      });
      if (res.status === "conflict") {
        throw new Error(
          `Merge conflict merging "${source}" into "${target}" (${res.conflicts.length} conflict(s)).`
        );
      }
      return {
        baseCommitId: res.baseCommitId,
        calmConfluent,
        commitId: res.commit?.commitId ?? null,
        conflicts: res.conflicts,
        status: res.status,
      };
    });

    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  },
};

const disAuditCommand: CliCommandDef = {
  args: [
    {
      description: "Branch name or commit ID (default: main)",
      name: "ref",
      optional: true,
    },
  ],
  description:
    "Verify cryptographic Merkle DAG and snapshot hash integrity for a DIS ref",
  flags: [
    STORE_FLAG,
    {
      default: false,
      description:
        "Re-parse snapshots and recompute Prolly Merkle roots across the DAG",
      kind: "boolean",
      name: "deep",
    },
  ],
  name: "audit",
  run: async ({ args, flags }) => {
    const ref = args[0] ?? "main";
    const deep = flags.deep === true;
    const report = await withDisStore(flags.store as string, (store) =>
      store.audit(ref, { deep })
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.ok) {
      throw new Error(
        `DIS audit failed with ${report.issues.length} issue(s).`
      );
    }
  },
};

const disGcCommand: CliCommandDef = {
  description:
    "Mark-and-sweep garbage collection of unreachable DIS commits and snapshots (with GcRootsStore pinning)",
  flags: [
    STORE_FLAG,
    {
      default: false,
      description: "Report reclaimable commits/snapshots without deleting",
      kind: "boolean",
      name: "dry-run",
    },
    {
      description: "Maximum ancestor commit depth retained per branch",
      kind: "int",
      name: "max-history-depth",
      valueName: "n",
    },
    {
      description: "Pin a commit ID as a GC root (`name=commitId`, repeatable)",
      kind: "string[]",
      name: "pin",
      valueName: "name=commitId",
    },
    {
      description: "Remove a named GC root pin (repeatable)",
      kind: "string[]",
      name: "unpin",
      valueName: "name",
    },
  ],
  name: "gc",
  run: async ({ flags }) => {
    const dryRun = flags["dry-run"] === true;
    const maxHistoryDepth = flags["max-history-depth"] as number | undefined;
    const pins = (flags.pin as readonly string[]) ?? [];
    const unpins = (flags.unpin as readonly string[]) ?? [];

    const report = await withDisStore(
      flags.store as string,
      async (store, gcRoots) => {
        for (const spec of pins) {
          const eq = spec.indexOf("=");
          if (eq <= 0 || eq === spec.length - 1) {
            throw new Error(
              `Invalid --pin ${JSON.stringify(spec)}: expected name=commitId.`
            );
          }
          await gcRoots.pin(spec.slice(0, eq), spec.slice(eq + 1));
        }
        for (const name of unpins) {
          await gcRoots.unpin(name);
        }
        const activePins = await gcRoots.list();
        const gcResult = await store.gc({
          dryRun,
          ...(maxHistoryDepth === undefined ? {} : { maxHistoryDepth }),
        });
        return {
          ...gcResult,
          pinnedRoots: activePins,
        };
      }
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  },
};

export const disCommand: CliCommandDef = {
  description:
    "Manage Distributed Index Space (DIS) branches, commits, diffs, CALM merges, cryptographic audits, and GC",
  name: "dis",
  subcommands: [
    disBranchesCommand,
    disCommitCommand,
    disBranchCommand,
    disDeleteBranchCommand,
    disDiffCommand,
    disMergeCommand,
    disAuditCommand,
    disGcCommand,
  ],
};
