// The Lion command every script of this skill runs: the one `LION_CLI`
// names, such as "bun ~/lion/packages/cli/dist/bin.mjs", or an auto-detected
// local monorepo build (`packages/cli/dist/bin.mjs`), or else the published
// package. The replay builds the model with it, and the page runs the Lion it
// gives with `lion worker`, so a page's check and the page run the same Lion.

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Standalone installs do not require Factory. Only the registered project folder uses it.
export const projectTopic = (folder = ".") => {
  const root = resolve(folder, "../../..");
  if (resolve(folder) !== join(root, ".lion", "research/scale")) {
    return undefined;
  }
  const path = join(root, "factory", "project.json");
  if (!existsSync(path)) {
    throw new Error(`Missing project checkpoint at ${path}`);
  }
  return createRequire(import.meta.url)("@lionlang/factory").openProjectTopic(
    path,
    "research/scale"
  );
};

/** What separates the words of a command. */
const SPACES = /\s+/;

/** A model, or a page's engine, is larger than spawnSync's default buffer. */
const MAX_BUFFER = 512 * 1024 * 1024;

/** Walk up from `startDir` looking for a local built `packages/cli/dist/bin.mjs`. */
const walkForLocalCli = (startDir) => {
  let dir = resolve(startDir);
  for (;;) {
    const candidate = join(dir, "packages/cli/dist/bin.mjs");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
};

/** Walk up from `startDir` to check if we are inside a Lion checkout lacking a built CLI. */
const isUnbuiltLionRepo = (startDir) => {
  let dir = resolve(startDir);
  for (;;) {
    if (
      existsSync(join(dir, "packages/cli/package.json")) &&
      !existsSync(join(dir, "packages/cli/dist/bin.mjs"))
    ) {
      return true;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return false;
    }
    dir = parent;
  }
};

/** Auto-detected local Lion CLI binary when running inside a Lion checkout. */
const localCli = () => {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const found = walkForLocalCli(process.cwd()) ?? walkForLocalCli(scriptDir);
  return found === undefined ? undefined : [process.execPath, found];
};

/** The command and its first arguments, from `LION_CLI` or a local build. */
const named = () => {
  const words = process.env.LION_CLI?.trim().split(SPACES) ?? [];
  if (words.length > 0 && words[0] !== "") {
    return words;
  }
  return localCli();
};

/** How the scripts run the Lion command, as a person would type it. */
export const lionCommand = () => named()?.join(" ") ?? "bunx @lionlang/cli";

/**
 * Runs the Lion command with `args`. `encoding` is spawnSync's: "utf8" by
 * default, or "buffer" for the bytes it printed.
 */
export const lion = (args, encoding = "utf8") => {
  const options = { encoding, maxBuffer: MAX_BUFFER };
  const chosen = named();
  if (chosen !== undefined) {
    const [command = "", ...rest] = chosen;
    return spawnSync(command, [...rest, ...args], options);
  }
  const first = spawnSync("bunx", ["@lionlang/cli", ...args], options);
  const result = first.error
    ? spawnSync("npx", ["-y", "@lionlang/cli", ...args], options)
    : first;
  if (
    result.status !== 0 &&
    isUnbuiltLionRepo(process.cwd()) &&
    typeof result.stderr === "string"
  ) {
    result.stderr = `${result.stderr}\nHint: build the local Lion CLI with \`bunx turbo build --filter=@lionlang/cli\` (or set LION_CLI).\n`;
  }
  return result;
};

// True when `metaUrl` is the program that was started, by whatever path
// (including symlinks when a skill is installed as a link).
export const isMain = (metaUrl = import.meta.url) => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(metaUrl))
    );
  } catch {
    return false;
  }
};

if (isMain(import.meta.url)) {
  const ran = lion(process.argv.slice(2));
  if (ran.stdout) {
    process.stdout.write(ran.stdout);
  }
  if (ran.stderr) {
    process.stderr.write(ran.stderr);
  }
  process.exit(ran.status ?? 1);
}
