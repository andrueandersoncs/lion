import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION } from "../policy/worker-worktree-and-parser-safety.ts";
import { REPOSITORY } from "../sources.ts";

const fileSubjectArb = Arbitrary.schema(
  Schema.Literals([
    "packages/agent/src/model-helpers.ts",
    "packages/metrics/src/ops-kernel.ts",
    "packages/metrics/src/worktree-lifecycle.ts",
    "packages/metrics/src/merge-queue-recovery.ts",
    "packages/metrics/src/ops-server-helpers.ts",
    "packages/metrics/src/worker-cli.ts",
  ])
);

describe("policy/invariants/worker-worktree-and-parser-safety", () => {
  it.prop(
    "passes with zero violations on the live repository and formats actionable hints",
    { subject: fileSubjectArb },
    ({ subject }) => {
      expect(WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION.name).toBe(
        "worker-worktree-and-parser-safety"
      );
      expect(
        WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION.collectAtoms(REPOSITORY, [])
      ).toEqual([]);
      const hint = WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION.formatHint?.({
        detail: "missing marker agent-json-first-parser",
        kind: "worker-worktree-and-parser-safety",
        subject,
      });
      expect(hint).toContain(subject);
      expect(
        WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION.formatHint?.({
          detail: "other",
          kind: "unrelated-policy",
          subject,
        })
      ).toBeUndefined();
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "flags missing JSON-first parser or live-PID/dirty worktree markers in synthetic repos",
    {
      dropIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
      ),
    },
    ({ dropIdx }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-wt-parser-"));
      try {
        mkdirSync(join(dir, "packages/agent/src"), { recursive: true });
        if (dropIdx !== 0) {
          writeFileSync(
            join(dir, "packages/agent/src/model-helpers.ts"),
            "export const stub = true;\n",
            "utf8"
          );
        }
        const atoms = WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION.collectAtoms(
          dir,
          []
        );
        expect(atoms.length).toBeGreaterThanOrEqual(11);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
