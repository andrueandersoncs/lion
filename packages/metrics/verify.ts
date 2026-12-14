/** Full local verification, also callable by the trusted checkout against a candidate. */

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { requireCoverage } from "./src/coverage.ts";
import { cleanGitEnv, gitExec } from "./src/git-env.ts";
import { guardTrackedInputs, LOCAL_GATES } from "./src/local-gates.ts";
import { REPOSITORY } from "./src/sources.ts";

if (process.argv.length !== 2) {
  throw new Error("Usage: bun run verify");
}
const checkInputs = guardTrackedInputs(REPOSITORY);
const planned = LOCAL_GATES.map((args) => JSON.stringify(args));
const completed: string[] = [];
const local = gitExec(REPOSITORY, ["rev-parse", "--absolute-git-dir"]);
if (!local.ok) {
  throw new Error(local.stderr);
}
const path = join(local.stdout.trim(), "lion-application.json");
const application = existsSync(path)
  ? await import("./application.mjs")
  : undefined;
const attempt = application?.beginVerification();
const finishApplication = (failed?: string) => {
  if (!(attempt && application)) {
    return;
  }
  if (
    JSON.parse(readFileSync(path, "utf8")).challenge.nonce !==
    attempt.challenge.nonce
  ) {
    throw new Error("Forecast superseded");
  }
  if (!failed && application.snapshot() !== attempt.start) {
    throw new Error("Verification inputs changed");
  }
  const result = JSON.stringify({
    ...attempt,
    completed,
    failed,
    verified: failed ? null : attempt.start,
  });
  appendFileSync(`${path}l`, `${result}\n`, { mode: 0o600 });
  writeFileSync(path, result, { mode: 0o600 });
};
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
    finishApplication(JSON.stringify(args));
    process.exit(1);
  }
  checkInputs(["bun", ...args].join(" "));
  completed.push(JSON.stringify(args));
}
requireCoverage("Local verification", planned, completed);
finishApplication();
console.log(completed.length, "local checks passed");
