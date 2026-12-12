/** Public red/green controls by default. --private includes the operator-controlled local suite. */

import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const { freezeAcceptance } = await import(
  `${root}/packages/factory/src/acceptance.ts`
);
const { assertPinnedRefs, loadBenchmarkSuite } = await import(
  `${root}/packages/factory/src/bench-runner.ts`
);
const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
for (const name of process.argv.includes("--private")
  ? ["lion-factory-bench", "default"]
  : ["lion-factory-bench"]) {
  const holdout =
    name === "default" ? join(homedir(), ".lion-holdout-bench") : undefined;
  const suite = loadBenchmarkSuite(join(root, "factory"), name, holdout);
  assertPinnedRefs(root, suite);
  for (const { slug, startingRefSha } of suite.tasks) {
    const check = freezeAcceptance(
      root,
      sha,
      slug,
      holdout
        ? join(holdout, name, "acceptance", `${slug}.test.ts`)
        : undefined,
      startingRefSha
    );
    try {
      console.log(
        JSON.stringify({
          sha,
          suite: name,
          baseline: startingRefSha,
          ...check.calibrate(),
        })
      );
    } catch (e) {
      console.error(String(e).slice(0, 660));
      process.exitCode = 1;
    }
  }
}
