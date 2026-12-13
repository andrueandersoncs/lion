/** Full local verification, also callable by the trusted checkout against a candidate. */
import { spawnSync } from "node:child_process";
import { requireCoverage } from "./src/coverage.ts";
import { cleanGitEnv } from "./src/git-env.ts";
import { guardTrackedInputs, LOCAL_GATES } from "./src/local-gates.ts";
import { REPOSITORY } from "./src/sources.ts";

if (process.argv.length !== 2) {
  throw new Error("Usage: bun run verify");
}
const checkInputs = guardTrackedInputs(REPOSITORY);
const planned = LOCAL_GATES.map((args) => JSON.stringify(args));
const completed: string[] = [];
if (!planned.length) {
  throw new Error("Missing local verification plan");
}
for (const args of LOCAL_GATES) {
  console.log("\n==> bun", ...args);
  const result = spawnSync("bun", args, {
    cwd: REPOSITORY,
    env: cleanGitEnv(),
    stdio: "inherit",
  });
  if (result.error || result.status !== 0) {
    console.error(
      "Failed local verification",
      args,
      result.error ?? result.status
    );
    process.exit(1);
  }
  checkInputs(["bun", ...args].join(" "));
  completed.push(JSON.stringify(args));
}
requireCoverage("Local verification", planned, completed);
console.log(completed.length, "local checks passed");
