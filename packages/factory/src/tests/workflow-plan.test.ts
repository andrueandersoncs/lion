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
import { planWorkflow } from "../plan-workflow.ts";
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
