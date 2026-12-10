/**
 * Structural JSON-AST editing, verification, certificate checking, offline documentation, and agent-skill installation CLI commands.
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { extractHoles } from "@lionlang/core/analysis/lint";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { createOsc7501Reporter } from "@lionlang/rex";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import {
  applyStructuralPatch,
  buildCompactAstOutline,
  type StructuralPatchRequest,
} from "./ast-patch-kernel.ts";
import {
  checkCertificateFile,
  checkedEdit,
  finalizePendingEdit,
  findDefinitions,
  findReferences,
  installSkills,
  lookupDoc,
  mergeJsonAst,
  moveDefinition,
  renameSymbol,
  verifyProgramFile,
  viewProgram,
} from "./ast-tools.ts";

const resolveRepoRoot = (): string => {
  return resolvePath(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
};

export const toUserError = (cause: unknown): CliError.UserError => {
  return cause instanceof CliError.UserError
    ? cause
    : new CliError.UserError({ cause });
};

const viewCommand = Command.make(
  "view",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to a Lion JSON program")
    ),
    level: Flag.Int("level").pipe(
      Flag.withDescription("Disclosure level: 0=map, 1=interfaces, 2=source"),
      Flag.withDefault(0)
    ),
    proofs: Flag.Boolean("proofs").pipe(
      Flag.withDescription("Show proof/* forms in level 2 source view"),
      Flag.withDefault(false)
    ),
    select: Flag.String("select").pipe(
      Flag.withDescription(
        "Selector: name, prefix*, slice:Name, or comma-separated"
      ),
      Flag.optional
    ),
    outline: Flag.Boolean("outline").pipe(
      Flag.withDescription(
        "Print compact 1-line-per-symbol / UI-node outline with RFC 6902 pointers"
      ),
      Flag.withDefault(false)
    ),
    maxItems: Flag.Int("max-items").pipe(
      Flag.withDescription(
        "Maximum outline entries when --outline is enabled (1..500, default 250)"
      ),
      Flag.withDefault(250)
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.file, "utf8"),
      });
      const prog = yield* readJson(raw).pipe(Effect.mapError(toUserError));
      if (args.outline) {
        return yield* Console.log(
          buildCompactAstOutline(prog, args.maxItems).text
        );
      }
      let clamped = 2 as 0 | 1 | 2;
      if (args.level <= 0) {
        clamped = 0;
      } else if (args.level === 1) {
        clamped = 1;
      }
      return yield* Console.log(
        viewProgram(prog, {
          level: clamped,
          proofs: args.proofs,
          select: Option.getOrUndefined(args.select),
        })
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Inspect a Lion JSON program at progressive levels of detail (0=map, 1=interfaces, 2=source) or dependency slice"
  )
);

export const holesCommand = Command.make(
  "holes",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to a Lion JSON program")
    ),
    live: Flag.Boolean("live").pipe(
      Flag.withDescription(
        "Evaluate live incomplete membranes and include live lexical scope bindings and partial result"
      ),
      Flag.withDefault(false)
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.file, "utf8"),
      });
      const prog = yield* readJson(raw).pipe(Effect.mapError(toUserError));
      const staticHoles = extractHoles(prog);
      if (args.live) {
        const liveReport = yield* runIncomplete(prog, stdlib);
        return yield* Console.log(
          JSON.stringify({ holes: staticHoles, live: liveReport }, null, 2)
        );
      }
      return yield* Console.log(JSON.stringify(staticHoles, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "List all unfilled typed, pending-change, and merge-conflict func/hole expressions in a Lion JSON program"
  )
);

const editCommand = Command.make(
  "edit",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Target Lion JSON program file to edit")
    ),
    form: Flag.String("form").pipe(
      Flag.withDescription("Replacement or new Lion JSON form"),
      Flag.optional
    ),
    name: Flag.String("name").pipe(
      Flag.withDescription("Definition name to replace"),
      Flag.optional
    ),
    pending: Flag.Boolean("pending").pipe(
      Flag.withDescription(
        "Convert broken call sites on arity change into pending_N holes"
      ),
      Flag.withDefault(false)
    ),
    proofs: Flag.Boolean("proofs").pipe(
      Flag.withDescription("Replace hidden proof material explicitly"),
      Flag.withDefault(false)
    ),
    rm: Flag.String("rm").pipe(
      Flag.withDescription("Remove definition by name"),
      Flag.optional
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription(
        "Preview structural patch operations without writing to disk"
      ),
      Flag.withDefault(false)
    ),
    ops: Flag.String("ops").pipe(
      Flag.withDescription(
        "Raw RFC 6902 JSON Patch ops array (zero-echo structural edit)"
      ),
      Flag.optional
    ),
    patch: Flag.String("patch").pipe(
      Flag.withDescription(
        "StructuralPatchRequest JSON (removeUiIds, replaceUi, setUiProps, specSetFunctions, specRemoveFunctions, specSetConstants, specAddTheorems, ops)"
      ),
      Flag.optional
    ),
    removeUiId: Flag.String("remove-ui-id").pipe(
      Flag.withDescription(
        "Comma-separated UI node id(s) to remove without echoing JSON target"
      ),
      Flag.optional
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const patchText = Option.getOrUndefined(args.patch);
      const removeUiIdText = Option.getOrUndefined(args.removeUiId);
      const opsText = Option.getOrUndefined(args.ops);
      if (
        !(
          patchText === undefined &&
          removeUiIdText === undefined &&
          opsText === undefined
        )
      ) {
        const rawFile = yield* Effect.tryPromise({
          catch: toUserError,
          try: () => readFile(args.file, "utf8"),
        });
        const parsedDoc = yield* readJson(rawFile).pipe(
          Effect.mapError(toUserError)
        );
        const baseReq =
          patchText === undefined
            ? ({} as StructuralPatchRequest)
            : ((yield* readJson(patchText).pipe(
                Effect.mapError(toUserError)
              )) as StructuralPatchRequest);
        const extraRmIds =
          removeUiIdText === undefined
            ? []
            : removeUiIdText
                .split(",")
                .map((s) => s.trim())
                .filter((s) => s.length > 0);
        const extraOps =
          opsText === undefined
            ? []
            : ((yield* readJson(opsText).pipe(
                Effect.mapError(toUserError)
              )) as readonly {
                readonly op: "add" | "remove" | "replace";
                readonly path: string;
                readonly value?: unknown;
              }[]);
        const req = {
          __spread_0: baseReq,
          ops: [...(baseReq.ops ? baseReq.ops : []), ...extraOps],
          removeUiIds: [
            ...(baseReq.removeUiIds ? baseReq.removeUiIds : []),
            ...extraRmIds,
          ],
        } as StructuralPatchRequest;
        const patchRes = applyStructuralPatch(parsedDoc, req);
        if (!patchRes.ok) {
          yield* Console.log(
            JSON.stringify({ errors: patchRes.errors, ok: false }, null, 2)
          );
          return yield* Effect.fail(
            new CliError.UserError({
              cause: new Error(patchRes.errors.join("; ")),
            })
          );
        }
        if (!args.dryRun) {
          yield* Effect.tryPromise({
            catch: toUserError,
            try: () =>
              writeFile(
                args.file,
                `${JSON.stringify(patchRes.next, null, 2)}\n`,
                "utf8"
              ),
          });
        }
        return yield* Console.log(
          JSON.stringify(
            {
              appliedOps: patchRes.appliedOps,
              dryRun: args.dryRun,
              file: args.file,
              ok: true,
              summary: patchRes.summary,
            },
            null,
            2
          )
        );
      }
      const remove = Option.getOrUndefined(args.rm);
      const formText = Option.getOrUndefined(args.form);
      const incoming =
        remove === undefined
          ? yield* readJson(formText ?? "").pipe(Effect.mapError(toUserError))
          : null;
      const res = yield* checkedEdit(args.file, incoming, {
        name: Option.getOrUndefined(args.name),
        pending: args.pending,
        proofs: args.proofs,
        remove,
      });
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.ok) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("Edit rejected; original file untouched."),
          })
        );
      }
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Atomically check and replace, add, or remove a top-level Lion definition (saving rejected edits to .lion/rejected/)"
  )
);

const doneCommand = Command.make(
  "done",
  {
    dir: Flag.String("dir").pipe(
      Flag.withDescription("Workspace directory containing .lion/pending.json"),
      Flag.withDefault(".")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const res = finalizePendingEdit(args.dir, "done");
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.ok) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(res.message) })
        );
      }
    })
).pipe(
  Command.withDescription(
    "Finalize a pending refactoring change once all pending holes are filled"
  )
);

const abortCommand = Command.make(
  "abort",
  {
    dir: Flag.String("dir").pipe(
      Flag.withDescription("Workspace directory containing .lion/pending.json"),
      Flag.withDefault(".")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const res = finalizePendingEdit(args.dir, "abort");
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.ok) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(res.message) })
        );
      }
    })
).pipe(
  Command.withDescription(
    "Abort a pending refactoring change and restore the backup"
  )
);

const renameCommand = Command.make(
  "rename",
  {
    file: Argument.String("file"),
    oldName: Argument.String("old"),
    newName: Argument.String("new"),
  },
  (args) =>
    Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.file, "utf8"),
      });
      const prog = yield* readJson(raw).pipe(Effect.mapError(toUserError));
      const updated = renameSymbol(prog, args.oldName, args.newName);
      yield* Effect.tryPromise({
        catch: toUserError,
        try: () =>
          writeFile(args.file, `${JSON.stringify(updated, null, 2)}\n`, "utf8"),
      });
      return yield* Console.log(
        JSON.stringify(
          { file: args.file, from: args.oldName, to: args.newName },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Semantically rename a symbol in a Lion JSON program respecting quotes and lexical shadowing"
  )
);

const moveCommand = Command.make(
  "move",
  {
    src: Argument.String("src"),
    name: Argument.String("name"),
    dst: Argument.String("dst"),
  },
  (args) =>
    Effect.gen(function* () {
      const srcRaw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.src, "utf8"),
      });
      const dstRaw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.dst, "utf8"),
      });
      const srcProg = yield* readJson(srcRaw).pipe(
        Effect.mapError(toUserError)
      );
      const dstProg = yield* readJson(dstRaw).pipe(
        Effect.mapError(toUserError)
      );
      const moved = moveDefinition(srcProg, args.name, dstProg);
      if (!moved.ok) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              `Definition "${args.name}" not found in ${args.src}.`
            ),
          })
        );
      }
      yield* Effect.tryPromise({
        catch: toUserError,
        try: () =>
          Promise.all([
            writeFile(
              args.src,
              `${JSON.stringify(moved.src, null, 2)}\n`,
              "utf8"
            ),
            writeFile(
              args.dst,
              `${JSON.stringify(moved.dst, null, 2)}\n`,
              "utf8"
            ),
          ]),
      });
      return yield* Console.log(
        JSON.stringify(
          { dst: args.dst, moved: args.name, ok: true, src: args.src },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Move a top-level Lion definition from one JSON program file to another"
  )
);

const findCommand = Command.make(
  "find",
  {
    query: Argument.String("query"),
    files: Argument.String("file").pipe(Argument.atLeast(0)),
    kind: Flag.String("kind").pipe(Flag.optional),
  },
  (args) =>
    Effect.gen(function* () {
      const hits = findDefinitions(
        args.files,
        args.query,
        Option.getOrUndefined(args.kind)
      );
      return yield* Console.log(JSON.stringify(hits, null, 2));
    })
).pipe(
  Command.withDescription(
    "Semantically find Lion definitions across JSON files with hash-stamped AST locations"
  )
);

const refsCommand = Command.make(
  "refs",
  {
    name: Argument.String("name"),
    files: Argument.String("file").pipe(Argument.atLeast(0)),
  },
  (args) =>
    Effect.gen(function* () {
      const hits = findReferences(args.files, args.name);
      return yield* Console.log(JSON.stringify(hits, null, 2));
    })
).pipe(
  Command.withDescription(
    "Find all semantic references to a symbol across Lion JSON files with hash-stamped AST locations"
  )
);

const mergeFileCommand = Command.make(
  "merge-file",
  {
    base: Argument.String("base"),
    ours: Argument.String("ours"),
    out: Flag.String("out").pipe(Flag.optional),
    theirs: Argument.String("theirs"),
  },
  (args) =>
    Effect.gen(function* () {
      const bRaw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.base, "utf8"),
      });
      const oRaw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.ours, "utf8"),
      });
      const tRaw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.theirs, "utf8"),
      });
      const bProg = yield* readJson(bRaw).pipe(Effect.mapError(toUserError));
      const oProg = yield* readJson(oRaw).pipe(Effect.mapError(toUserError));
      const tProg = yield* readJson(tRaw).pipe(Effect.mapError(toUserError));
      const res = mergeJsonAst(bProg, oProg, tProg);
      const outPath = Option.getOrUndefined(args.out);
      if (!(outPath === undefined)) {
        yield* Effect.tryPromise({
          catch: toUserError,
          try: () =>
            writeFile(
              outPath,
              `${JSON.stringify(res.merged, null, 2)}\n`,
              "utf8"
            ),
        });
      }
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.ok) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              `Merge left ${res.conflicts.length} conflict hole(s).`
            ),
          })
        );
      }
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Perform a 3-way structural JSON-AST merge, encoding node conflicts as typed func/hole expressions"
  )
);

const verifyBaseCommand = Command.make(
  "verify",
  {
    cache: Flag.String("cache").pipe(
      Flag.withDescription(
        "Directory for interface-split content-addressed verdict cache"
      ),
      Flag.optional
    ),
    certify: Flag.String("certify").pipe(
      Flag.withDescription(
        "Write a standalone replayable release certificate JSON file"
      ),
      Flag.optional
    ),
    file: Argument.String("file").pipe(Argument.optional),
    requireProven: Flag.Boolean("require-proven").pipe(
      Flag.withDescription(
        "Fail unless every definition meets the proven policy"
      ),
      Flag.withDefault(false)
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const filePath = Option.getOrUndefined(args.file);
      if (filePath === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              "Pass a Lion JSON program path (`lion verify <file>`) or use `lion verify cert <certificate>`."
            ),
          })
        );
      }
      const osc7501 = createOsc7501Reporter({ app: "lion-verify" });
      osc7501.report({ msg: `Verifying ${filePath}`, state: "working" });
      const res = yield* verifyProgramFile(filePath, {
        cacheDir: Option.getOrUndefined(args.cache),
        certifyOut: Option.getOrUndefined(args.certify),
        requireProven: args.requireProven,
      });
      osc7501.report({
        msg: res.ok
          ? `Verified ${filePath}`
          : `Verification failed: ${filePath}`,
        state: res.ok ? "done" : "error",
      });
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.ok) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              "Verification failed or did not satisfy --require-proven."
            ),
          })
        );
      }
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Verify a Lion JSON program with graduated verdicts, interface-split caching, and optional release certificates"
  )
);

const verifyCertCommand = Command.make(
  "cert",
  {
    artifact: Flag.String("artifact").pipe(Flag.optional),
    certificate: Argument.String("certificate"),
  },
  (args) =>
    Effect.gen(function* () {
      const res = checkCertificateFile(
        args.certificate,
        Option.getOrUndefined(args.artifact)
      );
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.valid) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              `Certificate check failed: ${res.failures.join("; ")}`
            ),
          })
        );
      }
    })
).pipe(
  Command.withDescription(
    "Independently replay and verify a standalone Lion release proof certificate"
  )
);

export const verifyCommand = verifyBaseCommand.pipe(
  Command.withSubcommands([verifyCertCommand])
);

export const docCommand = Command.make(
  "doc",
  { topic: Argument.String("topic").pipe(Argument.optional) },
  (args) =>
    Effect.gen(function* () {
      return yield* Console.log(
        lookupDoc(Option.getOrUndefined(args.topic), resolveRepoRoot())
      );
    })
).pipe(
  Command.withDescription(
    "Look up offline Lion documentation and measured stdlib Big-O Cost annotations"
  )
);

export const skillCommand = Command.make(
  "skill",
  {
    action: Argument.String("action").pipe(Argument.withDefault("install")),
    dir: Flag.String("dir").pipe(Flag.optional),
    force: Flag.Boolean("force").pipe(Flag.withDefault(false)),
  },
  (args) =>
    Effect.gen(function* () {
      if (args.action !== "install") {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              `Unsupported skill action "${args.action}" (expected "install")`
            ),
          })
        );
      }
      const installed = installSkills({
        dir: Option.getOrUndefined(args.dir),
        force: args.force,
        repoRoot: resolveRepoRoot(),
      });
      return yield* Console.log(JSON.stringify(installed, null, 2));
    })
).pipe(
  Command.withDescription(
    "Install Lion's agent skills (lion-research, lion-reasoning, lion-arch) into coding-agent skill folders"
  )
);

export const astCommand = Command.make("ast").pipe(
  Command.withSubcommands([
    viewCommand,
    editCommand,
    doneCommand,
    abortCommand,
    renameCommand,
    moveCommand,
    findCommand,
    refsCommand,
    mergeFileCommand,
  ]),
  Command.withDescription(
    "Structural JSON-AST inspection, refactoring, semantic search, and 3-way merge tools (view, edit, done, abort, rename, move, find, refs, merge-file)"
  )
);
