import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Effect, Schema } from "effect";
import { planHole } from "../plan-domains.ts";
import { planWorkflow, verifyWorkflow } from "../plan-workflow.ts";
import { runLocalHealthScout } from "../scout.ts";

describe("repair contracts", () => {
  it.effect.prop(
    "repairs a real bypass, verifies the projected tree and rejects a stale approval without writing",
    { early: Schema.Boolean },
    ({ early }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-plan-"));
        try {
          cpSync(join(import.meta.dirname, "../../../../factory"), dir, {
            recursive: true,
          });
          const file = join(dir, "factory.yaml");
          const source = readFileSync(file, "utf8");
          const before = await planWorkflow(dir);
          expect(before.verified).toBe(true);
          expect(before.proposal.cost).toBe(0);
          const anchor = early
            ? "        - stage: spec"
            : "        - stage: verify";
          const changed = source.replace(
            anchor,
            `        - stage: handoff\n          when: unsafe shortcut\n${anchor}`
          );
          writeFileSync(file, changed);
          const r = await planWorkflow(dir);
          expect(r.verified).toBe(true);
          expect(r.proposal.cost).toBe(1);
          expect(r.patch).toEqual([
            {
              op: "test",
              path: expect.any(String),
              value: { stage: "handoff", when: "unsafe shortcut" },
            },
            {
              op: "remove",
              path: early
                ? "/blueprint/stages/triage/to/0"
                : "/blueprint/stages/review/to/1",
            },
          ]);
          const scout = await runLocalHealthScout({
            factoryDir: dir,
            enqueue: false,
          });
          expect(
            scout.findings.some((f) => f.goal.includes(r.proposal.digest))
          ).toBe(true);
          expect(await planWorkflow(dir, r.proposal.digest)).toHaveProperty(
            "snapshot"
          );
          expect(readFileSync(file, "utf8")).toBe(changed);
          writeFileSync(file, source);
          await expect(planWorkflow(dir, r.proposal.digest)).rejects.toThrow();
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.prop(
    "requires a total typed substitution, tests independent inputs and minimizes the declared cost",
    { negative: Schema.Boolean },
    ({ negative }) => {
      const factor = negative ? -2 : 2;
      const expression = [
        "lambda",
        ["x"],
        [
          "number/add",
          ["number/multiply", "x", ["func/hole", "factor", "number"]],
          ["func/hole", "offset", "number"],
        ],
      ];
      const cases = [
        { args: [0], expected: 3 },
        { args: [2], expected: factor * 2 + 3 },
      ];
      const p = {
        expression,
        cases,
        candidates: [
          { value: { factor, offset: 4 }, cost: 1 },
          { value: { factor, offset: 3 }, cost: 2 },
        ],
        budget: 4,
      };
      const r = planHole(p);
      expect(r.proposal.cost).toBe(2);
      expect(evalLionSync([r.filled, -7])).toBe(-7 * factor + 3);
      expect(() =>
        planHole({ ...p, candidates: [{ value: { factor }, cost: 1 }] })
      ).toThrow();
    }
  );
});

it.effect.prop(
  "joins projected gate deletions with explicit worker choices and invalidates changed permissions",
  { reverse: Schema.Boolean },
  ({ reverse }) =>
    Effect.promise(async () => {
      const dir = mkdtempSync(join(tmpdir(), "joint-repair-"));
      try {
        cpSync(join(import.meta.dirname, "../../../../factory"), dir, {
          recursive: true,
        });
        const file = join(dir, "factory.yaml");
        const text = readFileSync(file, "utf8")
          .replace("worker: reviewer", "worker: absent")
          .replace("worker: verifier", "worker: missing")
          .replace(
            "        - stage: spec",
            "        - stage: implement\n          when: skip design\n        - stage: handoff\n          when: skip gates\n        - stage: spec"
          );
        writeFileSync(file, text);
        const permissions = [
          { stage: "review", worker: "reviewer", cost: 1 },
          { stage: "verify", worker: "verifier", cost: 2 },
          { stage: "verify", worker: "architect", cost: 3 },
        ];
        if (reverse) {
          permissions.reverse();
        }
        const r = await planWorkflow(dir, undefined, permissions);
        expect(r.verified).toBe(true);
        expect(r.proposal.coverage?.cuts).toBeDefined();
        expect(r.proposal.cost).toBe(5);
        expect(r.patch.filter((op) => op.op === "remove")).toHaveLength(2);
        expect(
          r.patch
            .filter((op) => op.op === "replace")
            .map((op) => op.value)
            .sort()
        ).toEqual(["reviewer", "verifier"]);
        expect((await planWorkflow(dir)).proposal.status).toBe("impossible");
        await expect(
          planWorkflow(dir, r.proposal.digest, permissions.slice(1))
        ).rejects.toThrow();
        await expect(
          planWorkflow(dir, undefined, [
            { stage: "triage", worker: "reviewer", cost: 1 },
          ])
        ).rejects.toThrow();
        await expect(
          planWorkflow(dir, undefined, [
            { stage: "review", worker: "missing", cost: 1 },
          ])
        ).rejects.toThrow();
        const worker = join(dir, "workers/reviewer/worker.md");
        writeFileSync(
          worker,
          `${readFileSync(worker, "utf8")}\nInstructions changed.\n`
        );
        await expect(
          planWorkflow(dir, r.proposal.digest, permissions)
        ).rejects.toThrow("approval");
        expect(readFileSync(file, "utf8")).toBe(text);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.effect.prop(
  "continues after full verification rejects the cheaper nested worker, even on a tie",
  { tie: Schema.Boolean },
  ({ tie }) =>
    Effect.promise(async () => {
      const dir = mkdtempSync(join(tmpdir(), "nested-repair-"));
      try {
        cpSync(join(import.meta.dirname, "../../../../factory"), dir, {
          recursive: true,
        });
        const path = join(dir, "factory.yaml");
        const source = readFileSync(path, "utf8")
          .replace(
            "      worker: reviewer",
            `      worker: missing
      start:
        to: nested
      stages:
        nested:
          worker: reviewer
          prompt:
            file: stages/review.md
          to: end`
          )
          .replace(
            "        - stage: spec",
            "        - stage: handoff\n          when: bypass\n        - stage: spec"
          );
        writeFileSync(path, source);
        const choices = [
          { stage: "review", worker: "foreman", cost: 1 },
          { stage: "review", worker: "reviewer", cost: tie ? 1 : 3 },
        ];
        const result = await planWorkflow(dir, undefined, choices);
        expect(result.verified).toBe(true);
        const verified = await verifyWorkflow(dir, result.proposal, choices);
        expect(verified).toBe(true);
        expect(
          await verifyWorkflow(dir, { ...result.proposal, cost: 0 }, choices)
        ).toBe(false);
        expect(
          await verifyWorkflow(dir, result.proposal, choices.slice(1))
        ).toBe(false);
        expect(result.proposal.cost).toBe(tie ? 2 : 4);
        expect(result.proposal.refinement.previous.length).toBeGreaterThan(0);
        expect(
          result.patch.some((x) => x.op === "replace" && x.value === "reviewer")
        ).toBe(true);
        expect(result.obligations).toHaveLength(8);
        expect(readFileSync(path, "utf8")).toBe(source);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);
