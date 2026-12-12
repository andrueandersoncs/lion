/** Full local verification, also callable by the trusted checkout against a candidate. */
import { spawnSync } from "node:child_process";
import { cleanGitEnv } from "./src/git-env.ts";
import { LOCAL_GATES } from "./src/local-gates.ts";
import { REPOSITORY } from "./src/sources.ts";

if (process.argv.length !== 2) {
  throw new Error("Usage: bun run verify");
}
for (const args of LOCAL_GATES) {
  console.log("\n==> bun", ...args);
  const result = spawnSync("bun", args, {
    cwd: REPOSITORY,
    env: cleanGitEnv(),
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.error(
      "Failed local verification",
      args,
      result.error ?? result.status
    );
    process.exit(1);
  }
}
console.log(LOCAL_GATES.length, "local checks passed");
