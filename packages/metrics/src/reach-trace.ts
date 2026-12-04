/**
 * A vitest setup file that records what one test file reaches: the source
 * files whose functions its tests ran, and the names of those functions, the
 * files of the repository it read,
 * and the commands it started. What its imports ran as they loaded is
 * recorded apart, as `loaded`.
 * `bun run affected --map` adds it to each package's tests, one run for the
 * whole suite, and reads what it wrote.
 *
 * It runs inside the tests of other packages, so it imports only vitest and
 * Node, and writes one JSON file per test file to the folder that
 * `LION_REACH_DIR` names.
 */

import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { Session } from "node:inspector/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect } from "vitest";

const folder = process.env.LION_REACH_DIR;
const read = new Set<string>();
const session = new Session();

/** The functions of `node:child_process` that start a command. */
const COMMANDS = [
  "exec",
  "execFile",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync",
] as const;

/** The environment variables that redirect `git` to a specific repository. */
const GIT_ENV_KEYS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_WORK_TREE",
] as const;

interface RecordedInvocation {
  readonly args?: readonly string[];
  readonly command: string;
  readonly cwd: string;
  readonly gitEnv?: Readonly<Record<string, string>>;
  readonly shell?: boolean;
}

const started = new Set<string>();
const invocations = new Map<string, RecordedInvocation>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof URL);

const resolveCwd = (raw: unknown): string => {
  if (raw instanceof URL) {
    return fileURLToPath(raw);
  }
  if (typeof raw === "string" && raw.length > 0) {
    return resolve(raw);
  }
  return process.cwd();
};

const extractGitEnv = (rawEnv: unknown): Record<string, string> => {
  const source = isRecord(rawEnv)
    ? rawEnv
    : (process.env as Record<string, unknown>);
  const out: Record<string, string> = {};
  for (const key of GIT_ENV_KEYS) {
    const value = source[key];
    if (typeof value === "string" && value.length > 0) {
      out[key] = value;
    }
  }
  return out;
};

const recordInvocation = (
  fnName: (typeof COMMANDS)[number],
  command: unknown,
  rest: readonly unknown[]
): void => {
  const commandText = String(command);
  started.add(commandText.split(" ")[0] ?? "");
  const isShellFn = fnName === "exec" || fnName === "execSync";
  let args: string[] | undefined;
  let options: Record<string, unknown> | undefined;
  if (isShellFn) {
    options = isRecord(rest[0]) ? rest[0] : undefined;
  } else if (Array.isArray(rest[0])) {
    args = rest[0].map(String);
    options = isRecord(rest[1]) ? rest[1] : undefined;
  } else {
    args = [];
    options = isRecord(rest[0]) ? rest[0] : undefined;
  }
  const shell =
    isShellFn || options?.shell === true || typeof options?.shell === "string";
  const gitEnv = extractGitEnv(options?.env);
  const invocation: RecordedInvocation = {
    command: commandText,
    cwd: resolveCwd(options?.cwd),
    ...(args === undefined ? {} : { args }),
    ...(Object.keys(gitEnv).length === 0 ? {} : { gitEnv }),
    ...(shell ? { shell: true } : {}),
  };
  invocations.set(JSON.stringify(invocation), invocation);
};

/**
 * Records the path of every file a test reads, and every command it starts
 * (including its working directory, arguments, and `GIT_*` environment) so
 * `reach.ts` can tell whether `git` targeted the repository or an isolated
 * temp folder.
 */
const watch = () => {
  const original = fs.readFileSync;
  fs.readFileSync = ((path: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (typeof path === "string" || path instanceof URL) {
      read.add(String(path));
    }
    return (original as (...args: unknown[]) => unknown)(path, ...rest);
  }) as typeof fs.readFileSync;
  const processes = childProcess as unknown as Record<string, unknown>;
  for (const name of COMMANDS) {
    const run = processes[name] as ((...args: unknown[]) => unknown) & {
      [promisify.custom]?: (...args: unknown[]) => unknown;
    };
    const wrapped = ((command: unknown, ...rest: unknown[]) => {
      recordInvocation(name, command, rest);
      return run(command, ...rest);
    }) as ((...args: unknown[]) => unknown) & {
      [promisify.custom]?: (...args: unknown[]) => unknown;
    };
    const customPromisify = run[promisify.custom];
    if (typeof customPromisify === "function") {
      wrapped[promisify.custom] = (command: unknown, ...rest: unknown[]) => {
        recordInvocation(name, command, rest);
        return customPromisify(command, ...rest);
      };
    }
    processes[name] = wrapped;
  }
  syncBuiltinESMExports();
};

interface Covered {
  readonly functions: readonly {
    readonly functionName: string;
    readonly ranges: readonly {
      readonly count: number;
      readonly startOffset: number;
    }[];
  }[];
  readonly url: string;
}

/** A script ran when a function in it other than the module's own body did. */
const executed = (script: Covered) =>
  script.functions.some((f) =>
    f.ranges.some((r) => r.startOffset > 0 && r.count > 0)
  );

if (folder !== undefined) {
  watch();
  // Started before the test file is imported, and taken once to drop what
  // earlier files ran in a worker that is used again.
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", {
    callCount: true,
    detailed: false,
  });
  await session.post("Profiler.takePreciseCoverage");
  const take = async () =>
    (
      (await session.post("Profiler.takePreciseCoverage")) as {
        result: Covered[];
      }
    ).result.filter(executed);
  /** The named functions of each script that ran since coverage was last taken. */
  const named = (scripts: readonly Covered[]) =>
    Object.fromEntries(
      scripts.map((script) => [
        script.url,
        [
          ...new Set(
            script.functions
              .filter(
                (f) => f.functionName !== "" && (f.ranges[0]?.count ?? 0) > 0
              )
              .map((f) => f.functionName)
          ),
        ],
      ])
    );
  // What the imports ran as they loaded, such as the calls that build the
  // library's functions, is every test's alike, so it is kept apart from
  // what the tests ran.
  let loaded: string[] = [];
  // The named functions that ran as the imports loaded, such as those that
  // build the library's functions. A function they built runs in the tests
  // with no name of its own, so a change inside it reaches the tests through
  // the function that built it.
  let atLoad: Record<string, string[]> = {};
  beforeAll(async () => {
    const covered = await take();
    loaded = covered.map((script) => script.url);
    atLoad = named(covered);
  });
  afterAll(async () => {
    const covered = await take();
    const scripts = covered.map((script) => script.url);
    await session.post("Profiler.stopPreciseCoverage");
    session.disconnect();
    // biome-ignore lint/suspicious/noMisplacedAssertion: it reads the path of the test file, and asserts nothing
    const test = expect.getState().testPath ?? "unknown";
    const name = createHash("sha256").update(test).digest("hex").slice(0, 16);
    fs.writeFileSync(
      join(folder, `${name}.json`),
      JSON.stringify({
        atLoad,
        commands: [...started],
        invocations: [...invocations.values()],
        loaded,
        ran: named(covered),
        read: [...read],
        scripts,
        test,
      })
    );
  });
}
