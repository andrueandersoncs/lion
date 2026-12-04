// Generated from specs/metrics/reach-targeting.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure git-invocation repository targeting, traced path/source mapping, test-script parsing, and package task/checkpoint partitioning extracted from reach.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { basename, delimiter, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Reached } from "./affected.ts";

export interface CommandInvocation {
  readonly args?: readonly string[];
  readonly command: string;
  readonly cwd: string;
  readonly gitEnv?: Readonly<Record<string, string>>;
  readonly shell?: boolean;
}

export interface Traced {
  readonly atLoad?: Readonly<Record<string, readonly string[]>>;
  readonly commands: readonly string[];
  readonly invocations?: readonly CommandInvocation[];
  readonly ran?: Readonly<Record<string, readonly string[]>>;
  readonly read: readonly string[];
  readonly scripts: readonly string[];
  readonly test: string;
}

export interface PackageTestSpec {
  readonly commands: readonly string[];
  readonly folder: string;
  readonly vitest: boolean;
}

export interface PackageCheckpoint {
  readonly commit: string;
  readonly folder: string;
  readonly reached: readonly Reached[];
}

interface ArgStep {
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly skip: number;
}

const GIT_SHELL_TOKEN: RegExp = /(?:^|[\s;|&(/'"`])git(?:\.exe)?(?=$|[\s;|&)'"`])/;

const GIT_SHELL_REDIRECT: RegExp = /(?:^|\s)(?:-C\b|--git-dir\b|--work-tree\b|\.\.)/;

const PATH_VALUE_FLAGS: ReadonlySet<string> = new Set<string>(["--git-dir", "--work-tree"]);

const PATH_PREFIX_FLAGS: readonly string[] = ["--git-dir=", "--work-tree="];

const BUILT_PATH_RE: RegExp = /^(packages\/[^/]+)\/dist\/(.+)\.(?:mjs|cjs|js)$/;

const isWithinPath = (base: string, target: string): boolean => {
  const rel = relative(base, target);
  return (rel === "") || !((rel.startsWith("..") || isAbsolute(rel)));
};

const isGitInvocation = (invocation: CommandInvocation): boolean => {
  if (invocation.shell === true) {
    return GIT_SHELL_TOKEN.test(invocation.command);
  }
  const name = basename(invocation.command);
  return (name === "git") || (name === "git.exe");
};

const envTargetsRepository = (invocation: CommandInvocation, inRepo: (target: string) => boolean): boolean => {
  const gitEnv = invocation.gitEnv;
  if (gitEnv === undefined) {
    return false;
  }
  for (const pair of Object.entries(gitEnv)) {
    {
      const key = pair[0];
      const value = pair[1];
      const entries = key === "GIT_ALTERNATE_OBJECT_DIRECTORIES" ? value.split(delimiter) : [value];
      for (const entry of entries) {
        if ((entry.length > 0) && inRepo(resolve(invocation.cwd, entry))) {
          return true;
        }
      }
    }
  }
  return false;
};

const argCandidates = (arg: string, currentCwd: string): string[] => {
  const out = [] as string[];
  if (arg.length > 0) {
    out.push(resolve(currentCwd, arg));
  }
  const eq = arg.indexOf("=");
  if (eq >= 0) {
    {
      const val = arg.slice((eq + 1));
      if (val.length > 0) {
        out.push(resolve(currentCwd, val));
      }
    }
  }
  return out;
};

const stepArg = (arg: string, next: string | undefined, currentCwd: string): ArgStep => {
  if ((arg === "-C") && (next !== undefined)) {
    {
      const cwd = resolve(currentCwd, next);
      return { cwd, "paths": [cwd], "skip": 1 };
    }
  }
  if (arg.startsWith("-C") && (arg.length > 2)) {
    {
      const cwd = resolve(currentCwd, arg.slice(2));
      return { cwd, "paths": [cwd], "skip": 0 };
    }
  }
  if (PATH_VALUE_FLAGS.has(arg) && (next !== undefined)) {
    return { "cwd": currentCwd, "paths": [resolve(currentCwd, next)], "skip": 1 };
  }
  for (const flag of PATH_PREFIX_FLAGS) {
    if (arg.startsWith(flag)) {
      {
        const val = arg.slice(flag.length);
        return { "cwd": currentCwd, "paths": (val.length > 0 ? [resolve(currentCwd, val)] : []), "skip": 0 };
      }
    }
  }
  return { "cwd": currentCwd, "paths": argCandidates(arg, currentCwd), "skip": 0 };
};

const argsTargetRepository = (invocation: CommandInvocation, inRepo: (target: string) => boolean): boolean => {
  const args = invocation.args ?? ([] as readonly string[]);
  let currentCwd = invocation.cwd;
  let i = 0;
  while (i < args.length) {
    {
      const step = stepArg((args[i] ?? ""), args[(i + 1)], currentCwd);
      currentCwd = step.cwd;
      for (const p of step.paths) {
        if (inRepo(p)) {
          return true;
        }
      }
      i += (step.skip + 1);
    }
  }
  return false;
};

/** Reports whether a traced test ran git against the repository (root or its git common directory) using the caller-provided canonicalPath resolver. */
export const touchesRepositoryWithCanonical = (root: string, traced: Pick<Traced, "commands" | "invocations">, canonicalPath: (target: string) => string, commonDir?: string): boolean => {
  const invocations = traced.invocations;
  if (invocations === undefined) {
    return traced.commands.includes("git");
  }
  const canonRoot = canonicalPath(root);
  const canonCommon = commonDir === undefined ? undefined : canonicalPath(commonDir);
  const inRepo = (target: string) => {
  const canonTarget = canonicalPath(target);
  return isWithinPath(canonRoot, canonTarget) || ((canonCommon !== undefined) && isWithinPath(canonCommon, canonTarget));
};
  for (const invocation of invocations) {
    {
      if (!(isGitInvocation(invocation))) {
        continue;
      }
      if (inRepo(invocation.cwd) || envTargetsRepository(invocation, inRepo)) {
        return true;
      }
      if (invocation.shell === true) {
        {
          const cmd = invocation.command;
          if (GIT_SHELL_REDIRECT.test(cmd) || cmd.includes(root) || cmd.includes(canonRoot) || ((commonDir !== undefined) && cmd.includes(commonDir)) || ((canonCommon !== undefined) && cmd.includes(canonCommon))) {
            return true;
          }
          continue;
        }
      }
      if (argsTargetRepository(invocation, inRepo)) {
        return true;
      }
    }
  }
  return false;
};

/** A location as a path of the repository, or undefined when it is outside it, in node_modules, or under out/. */
export const repositoryPath = (root: string, location: string): string | undefined => {
  let absolute = location;
  if (location.startsWith("file://")) {
    absolute = fileURLToPath(((location.split("?"))[0] ?? location));
  } else if (!(location.startsWith("/"))) {
    return undefined;
  }
  const path = relative(root, absolute);
  if ((path === "") || path.startsWith("..") || path.startsWith("out/") || (path.split("/")).includes("node_modules")) {
    return undefined;
  }
  return path;
};

/** A file a test ran, as the source it was built from: a built file of a package is the source file of the same name, or, for a chunk no source file names, the whole package. */
export const sourceOf = (path: string, exists: (path: string) => boolean): { readonly file: string } | { readonly package: string } => {
  const built = BUILT_PATH_RE.exec(path);
  if (built === null) {
    return { "file": path };
  }
  const pkg = built[1] as string;
  const rel = built[2] as string;
  const source = `${pkg}${"/src/"}${rel}${".ts"}`;
  if (exists(source)) {
    return { "file": source };
  }
  return { "package": pkg };
};

/** One test file's record in the reach map, from what the tracer wrote. */
export const reachedOfWithHelpers = (root: string, folder: string, traced: Traced, seconds: number, exists: (path: string) => boolean, tracerAbsPath: string, plainName: (name: string) => string, canonicalPath: (target: string) => string, commonDir?: string): Reached => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const tracer = relative(root, tracerAbsPath);
  const allLocations = [...(traced.scripts), ...(traced.read)] as string[];
  for (const location of allLocations) {
    {
      const path = repositoryPath(root, location);
      if ((path === undefined) || (path === tracer)) {
        continue;
      }
      const source = sourceOf(path, exists);
      if (((source as { readonly file?: string })).file !== undefined) {
        files.add((((source as { readonly file?: string })).file as string));
      } else {
        packages.add((((source as { readonly package?: string })).package as string));
      }
    }
  }
  const functions = new Set<string>();
  const ranEntries = Object.entries((traced.ran ?? {  }));
  const atLoadEntries = Object.entries((traced.atLoad ?? {  }));
  const allFnEntries = [...(ranEntries), ...(atLoadEntries)];
  for (const entry of allFnEntries) {
    {
      const location = entry[0];
      const names = entry[1];
      const path = repositoryPath(root, location);
      if (path === undefined) {
        continue;
      }
      const source = sourceOf(path, exists);
      const srcFile = ((source as { readonly file?: string })).file;
      if (srcFile !== undefined) {
        for (const name of names) {
          functions.add(JSON.stringify([srcFile, plainName(name)]));
        }
      }
    }
  }
  const test = repositoryPath(root, traced.test) ?? traced.test;
  files.add(test);
  const sortedFnKeys = [...(functions)] as string[];
  sortedFnKeys.sort();
  const parsedFns = [] as [string, string][];
  for (const pair of sortedFnKeys) {
    parsedFns.push((JSON.parse(pair) as [string, string]));
  }
  const sortedPackages = [...(packages)] as string[];
  sortedPackages.sort();
  const sortedFiles = [...(files)] as string[];
  sortedFiles.sort();
  return { "functions": parsedFns, "package": folder, "packages": sortedPackages, "reaches": sortedFiles, "repository": touchesRepositoryWithCanonical(root, traced, canonicalPath, commonDir), seconds, test };
};

/** The parts of a package's test script: whether it runs vitest, and its other commands. */
export const testScript = (script: string): { readonly commands: readonly string[]; readonly vitest: boolean } => {
  const rawParts = script.split("&&");
  const commands = [] as string[];
  let vitest = false;
  for (const raw of rawParts) {
    {
      const part = raw.trim();
      if (part === "vitest run") {
        vitest = true;
      } else if (part !== "") {
        commands.push(part);
      }
    }
  }
  return { commands, vitest };
};

/** Partitions package test scripts into fast non-Vitest shell checks (run first to fail fast) and Vitest package folders (traced after all shell checks pass). */
export const partitionPackageTasks = (specs: readonly PackageTestSpec[]): { readonly commands: readonly { readonly command: string; readonly folder: string }[]; readonly vitestFolders: readonly string[] } => {
  const sorted = [...(specs)] as PackageTestSpec[];
  sorted.sort(((a, b) => {
  if (a.folder > b.folder) {
    return 1;
  }
  if (a.folder < b.folder) {
    return -1;
  }
  return 0;
}));
  const commands = [] as { readonly command: string; readonly folder: string }[];
  const vitestFolders = [] as string[];
  for (const spec of sorted) {
    {
      for (const command of spec.commands) {
        commands.push({ command, "folder": spec.folder });
      }
      if (spec.vitest) {
        vitestFolders.push(spec.folder);
      }
    }
  }
  return { commands, vitestFolders };
};

/** Selects which Vitest package folders still need tracing vs which passing per-package checkpoints can be reused for commit when resume is true. */
export const selectPackagesToTrace = (vitestFolders: readonly string[], checkpoints: ReadonlyMap<string, PackageCheckpoint>, commit: string, resume: boolean): { readonly reusable: readonly Reached[]; readonly toTrace: readonly string[] } => {
  const reusable = [] as Reached[];
  const toTrace = [] as string[];
  for (const folder of vitestFolders) {
    {
      const checkpoint = resume ? checkpoints.get(folder) : undefined;
      if ((checkpoint !== undefined) && (checkpoint.commit === commit) && (checkpoint.reached.length > 0)) {
        reusable.push(...(checkpoint.reached));
      } else {
        toTrace.push(folder);
      }
    }
  }
  return { reusable, toTrace };
};
