import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { gitExec } from "./git-env.ts";

/** Do not credit a suite that silently regenerated tracked inputs or changed commits. */
export const guardTrackedInputs = (root: string) => {
  const snapshot = () => {
    const ref = gitExec(root, ["rev-parse", "HEAD"]);
    const raw = gitExec(
      root,
      ["diff", "--raw", "--no-abbrev", "--no-renames", "-z", "HEAD", "--"],
      { maxBuffer: 64 * 1024 * 1024, trim: false }
    );
    const cached = gitExec(
      root,
      [
        "diff",
        "--cached",
        "--raw",
        "--no-abbrev",
        "--no-renames",
        "-z",
        "HEAD",
        "--",
      ],
      { maxBuffer: 64 * 1024 * 1024, trim: false }
    );
    if (!(ref.ok && raw.ok && cached.ok)) {
      throw new Error(
        `Unable to identify verification inputs: ${ref.stderr || raw.stderr || cached.stderr}`
      );
    }
    const hash = createHash("sha256")
      .update(ref.stdout)
      .update("\0cached\0")
      .update(cached.stdout)
      .update("\0worktree\0");
    const tokens = raw.stdout.split("\0");
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const meta = tokens[i] as string;
      const relPath = tokens[i + 1] as string;
      hash.update(meta).update("\0").update(relPath).update("\0");
      const fullPath = join(root, relPath);
      const st = lstatSync(fullPath, { throwIfNoEntry: false });
      if (st === undefined) {
        hash.update("deleted\0");
      } else if (st.isSymbolicLink()) {
        hash.update("symlink\0").update(readlinkSync(fullPath)).update("\0");
      } else if (st.isDirectory()) {
        hash.update("dir\0");
      } else {
        hash.update("present\0").update(readFileSync(fullPath));
      }
    }
    return hash.digest("hex");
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

/** Local acceptance commands for the unified 5-in-1 Lion workspace. */
export const LOCAL_GATES = [
  [
    "x",
    "turbo",
    "build",
    "--filter=@lionlang/arch...",
    "--filter=@lionlang/ui...",
  ],
  ["run", "check"],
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
  ["run", "scoreboard", "--quick"],
  ["run", "--cwd", "packages/site-runtime", "stamp", "--check"],
  ["run", "--cwd", "packages/site-runtime", "docs", "--check"],
  [".lion/proofs/kernel-v2/replay.mjs"],
  [".lion/proofs/kernel-v2/phase2.mjs"],
  [".lion/proofs/kernel-v2/phase3.mjs"],
  [".lion/proofs/kernel-v2/phase4.mjs"],
  [".lion/proofs/kernel-v2/effect-wp.mjs"],
  [".lion/proofs/kernel-v2/phase6.mjs"],
  [".lion/proofs/kernel-v2/stratified-egd.mjs"],
  [".lion/proofs/kernel-v2/verify-core-lean-map.mjs"],
  ["run", "release", "verify"],
  ["run", "test"],
  ["run", "--cwd", "packages/repl", "test:e2e"],
] as const;
