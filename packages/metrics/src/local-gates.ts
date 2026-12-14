import { createHash } from "node:crypto";
import { gitExec } from "./git-env.ts";

/** Do not credit a suite that silently regenerated tracked inputs or changed commits. */
export const guardTrackedInputs = (root: string) => {
  const snapshot = () => {
    const ref = gitExec(root, ["rev-parse", "HEAD"]);
    const delta = gitExec(
      root,
      [
        "diff",
        "--binary",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "HEAD",
        "--",
      ],
      { trim: false }
    );
    if (!(ref.ok && delta.ok)) {
      throw new Error(
        `Unable to identify verification inputs: ${ref.stderr || delta.stderr}`
      );
    }
    return createHash("sha256")
      .update(ref.stdout)
      .update(delta.stdout)
      .digest("hex");
  };
  const before = snapshot();
  return (step: string) => {
    if (snapshot() !== before) {
      throw new Error(
        `Tracked inputs changed during ${step}. Inspect git diff, regenerate any stale artifacts and rerun verification.`
      );
    }
  };
};

/** Local acceptance commands. Bootstrap public imports before any source-only checks. */
export const LOCAL_GATES = [
  [
    "x",
    "turbo",
    "build",
    "--filter=@lionlang/arch...",
    "--filter=@lionlang/ui...",
  ],
  ["run", "check"],
  ["run", "extract", "--check"],
  ["run", "extract", "--bootstrap"],
  ["run", "policy"],
  ["run", "knowledge", "--check"],
  ["run", "decisions:discover", "--check"],
  [
    "run",
    "--cwd",
    "packages/site-runtime",
    "docs",
    "--",
    "--check",
    "--repo-only",
  ],
  ["run", "typecheck"],
  ["run", "build"],
  ["run", "--cwd", "packages/site-runtime", "stamp", "--check"],
  ["run", "--cwd", "packages/site-runtime", "docs", "--check"],
  ["run", "packages/metrics/integrity.ts"],
  ["run", "packages/metrics/quality.ts"],
  ["run", "packages/metrics/oracle.ts"],
  ["run", "packages/metrics/pairs.ts"],
  ["run", "packages/metrics/capability.ts"],
  ["run", "packages/metrics/variants.ts"],
  ["run", "release", "verify"],
  ["run", "test"],
  ["run", "--cwd", "packages/repl", "test:e2e"],
] as const;
