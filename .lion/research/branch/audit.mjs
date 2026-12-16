import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-branch-law-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    execFileSync(
      "lean",
      ["-o", join(dir, "Share.olean"), ".lion/proofs/sharing/Share.lean"],
      { env }
    );
    const file = ".lion/proofs/branch/Branch.lean";
    const src = readFileSync(file, "utf8");
    const lean = () =>
      execFileSync("lean", [file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const proof = lean();
    const list = Array.from(
      src.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Branch.${name}' does not depend on any axioms`
    );
    invariant.equal(list.length, 19);
    invariant.deepEqual(proof, list);
    const faults = [
      [
        "∃ x t, step s x t ∧ observe m q (next x) t",
        "∃ x t, True ∧ observe m q (next x) t",
      ],
      [
        "m = Mode.must → ∀ x t, step s x t → observe m q (next x) t",
        "m = Mode.must → ∀ x t, step s x t → True",
      ],
      [
        "∃ x t, step s x t ∧ observe m q (next x) t",
        "∃ x t, step s x t ∧ observe m q (next x) s",
      ],
      ["| exit => .done exit", "| _ => rest"],
      ["| .normal => rest", "| .normal => .done .normal"],
      [
        "if truth v then yes else no.getD (.done .normal)",
        "if truth v then no.getD (.done .normal) else yes",
      ],
      [
        "if truth v then yes else no.getD (.done .normal)",
        "if truth v then yes else no.getD yes",
      ],
      ["| .raised e => .done (.thrown e)", "| .raised _ => .done .normal"],
      ["| .pending => .done .suspended", "| .pending => .done .normal"],
      [
        ".two (f g) (lower f a) (lower f b)",
        ".two (f g) (lower f b) (lower f a)",
      ],
      [".seq (lower f a) (lower f b)", ".seq (lower f b) (lower f a)"],
      ["(some (run truth test act b))", "none"],
      [
        "| exit => .done exit",
        "| .returned _ => .done .normal\n  | exit => .done exit",
      ],
      ["(.test () (.hole a) (.hole b))", "(.test () (.hole b) (.hole a))"],
    ];
    for (const [a, b] of faults) {
      invariant.equal(src.split(a).length, 2);
      const bad = spawnSync("lean", ["--stdin"], {
        encoding: "utf8",
        env,
        input: src.replace(a, b),
      });
      invariant.equal(bad.status, 1);
      invariant.match(bad.stdout, /error:/);
      invariant.doesNotMatch(
        bad.stdout,
        /unknown identifier|unexpected token|unknown constant/i
      );
    }
    invariant.deepEqual(lean(), proof);
    return {
      proof,
      rejected: faults.length,
      bytes: Buffer.byteLength(src),
      lines: src.trimEnd().split("\n").length,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
