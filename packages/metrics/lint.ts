/** Lint the checkout, including tracked verification scripts. Keep local receipts private. */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cleanGitEnv } from "./src/git-env.ts";

const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8", env: cleanGitEnv(), maxBuffer: 32 * 1024 * 1024 }
).split("\0");
const inputs = new Set<string>();
for (const file of files) {
  if (!(file && existsSync(file))) {
    continue;
  }
  // Scan normal directories through Biome's own includes and exclusions.
  // Under .lion pass only tracked or Git-visible sources, never task scratch.
  if (file.startsWith(".lion/")) {
    if (/\.(?:[cm]?[jt]sx?|css|html)$/.test(file)) {
      inputs.add(`./${file}`);
    }
  } else {
    inputs.add(`./${file.split("/")[0]}`);
  }
}
if (inputs.size === 0) {
  throw new Error("No lint inputs");
}
const { status, error } = spawnSync(
  "bun",
  ["x", "ultracite", "check", ...Array.from(inputs).sort()],
  { stdio: "inherit" }
);
if (error) {
  throw error;
}
process.exitCode = status ?? 1;
