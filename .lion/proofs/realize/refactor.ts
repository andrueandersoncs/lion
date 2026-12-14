/** Historical evidence only. The pinned verifier checks its own approved tree. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import {
  checkReplay,
  extraction,
} from "../../../packages/metrics/src/historical-replay.ts";
import { REPOSITORY } from "../../../packages/metrics/src/sources.ts";

const cwd = mkdtempSync(join(tmpdir(), "lion-replay-"));
const env = { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" };
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
try {
  run("git", "clone", "--quiet", "--shared", "--no-checkout", REPOSITORY, ".");
  run("git", "checkout", "--quiet", "--detach", extraction.verifier);
  const verifier = run("git", "rev-parse", "HEAD");
  if (verifier !== extraction.verifier) {
    throw new Error("Unexpected verifier revision");
  }
  run("bun", "install", "--frozen-lockfile", "--ignore-scripts");
  run("bun", "run", "--cwd", "packages/core", "build");
  const output = run("bun", ".lion/proofs/realize/refactor.ts");
  const result = JSON.parse(output.split("\n").at(-1) ?? "");
  checkReplay({
    ...result,
    verifier,
    projection: result.typescript.projection,
  });
  run("git", "diff", "--exit-code", "--quiet", extraction.verifier, "--");
  console.log(output);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
