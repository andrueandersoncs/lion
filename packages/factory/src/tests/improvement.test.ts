import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { evalLion } from "@lionlang/core";
import { Effect, Schema } from "effect";
import { freezeAcceptance } from "../acceptance.ts";
import { computeFactoryHealthMetrics } from "../factory-metrics.ts";
import type { LiveFactoryTask } from "../factory-types.ts";
import { buildSanitizedGitEnv } from "../harness.ts";
import { chooseFinding, followUp } from "../improvement.ts";
import { findingPriority, verifiedLanding } from "../runtime-kernel.ts";

const flags = { a: Schema.Boolean, b: Schema.Boolean };
describe("Factory observation and evaluation", () => {
  it.effect.prop(
    "a recurring issue outranks new issues only when dependencies are met and one worker fits",
    flags,
    ({ a, b }) =>
      Effect.promise(async () => {
        const cases = [
          {
            findingKey: "again",
            priority: findingPriority(true, a),
            dependencies: a ? ["first"] : [],
            blocked: false,
          },
          {
            findingKey: "first",
            priority: findingPriority(false, true),
            blocked: b,
            dependencies: [],
          },
          {
            findingKey: "third",
            priority: findingPriority(false, false),
            blocked: false,
            dependencies: [],
          },
        ];
        const result = await chooseFinding(cases, 1, 2);
        expect(result?.id).toBe(a ? (b ? 2 : 1) : 0);
        expect(result?.alternative).not.toBe(
          cases[result?.id ?? -1]?.findingKey
        );
        expect(result?.provenance.length).toBeGreaterThan(0);
        expect(await chooseFinding(cases, 2, 2)).toBeNull();
        expect(
          await chooseFinding(
            cases.map((c) => ({ ...c, blocked: true })),
            0,
            2
          )
        ).toBeNull();
        expect(await chooseFinding([], 0, 1)).toBeNull();
      }),
    { arbitrary: { runs: 6 } }
  );
  it.effect.prop(
    "the model reaches a rejection or a checked outcome under fair scheduling and catches bypass at the proposal",
    flags,
    ({ a, b }) =>
      Effect.promise(async () => {
        const model = JSON.parse(
          readFileSync(
            join(import.meta.dirname, "../lion/improvement-model.json"),
            "utf8"
          )
        );
        expect(await evalLion(model)).toMatchObject({
          invariant: true,
          bounded: true,
          boundedValid: true,
          fairProgress: true,
          refines: true,
          liveValid: true,
          refinementValid: true,
          safetyValid: true,
          bug: {
            proved: false,
            depth: 2,
            trace: [
              { phase: 0, accepted: 0 },
              { phase: 1, accepted: 0 },
              { phase: 3, accepted: 0 },
            ],
          },
        });
        expect(verifiedLanding("a", "b", "b", "b", "b", a, b)).toBe(a && !b);
      }),
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "a later detector recheck differs from same-head acceptance, rejection and reversal",
    flags,
    ({ a, b }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-outcomes-"));
      try {
        const git = (...args: string[]) =>
          execFileSync("git", args, {
            cwd: dir,
            env: buildSanitizedGitEnv(),
            encoding: "utf8",
            stdio: "pipe",
          }).trim();
        git("init", "-q");
        git("config", "user.email", "test@example.invalid");
        git("config", "user.name", "Test");
        const commit = (s: string) => {
          writeFileSync(join(dir, "sample"), s);
          git("add", "sample");
          git("commit", "-qm", s);
          return git("rev-parse", "HEAD");
        };
        const base = commit("base");
        const head = commit("land");
        const later = commit("later");
        const task = {
          id: "test",
          status: "completed",
          findingKey: "check",
          mergedSha: head,
          mergedAt: "date",
          headSha: head,
          baseSha: base,
          intervened: true,
          gate: null,
          stageRuns: [
            { ok: false, stage: "verify" },
            { ok: true, stage: "verify", headSha: head, acceptedSha: head },
          ],
        } as LiveFactoryTask;
        const keys = new Set(a ? ["check"] : []);
        expect(followUp(dir, head, [task], keys)[0]?.status).toBe("pending");
        expect(followUp(dir, later, [task], keys)[0]).toMatchObject({
          depth: 1,
          status: a ? "regressed" : "survived",
        });
        expect(followUp(dir, base, [task], keys)[0]?.status).toBe(
          "unreachable"
        );
        expect(
          followUp(dir, later, [{ ...task, revertedAt: "later" }], keys)[0]
            ?.status
        ).toBe("reverted");
        const health = computeFactoryHealthMetrics({
          tasks: [
            task,
            {
              ...task,
              status: "failed",
              intervened: false,
              mergedAt: null,
              mergedSha: null,
            },
          ],
          failureThreshold: 3,
          runningWorkers: 0,
          maxConcurrentWorkers: 2,
        });
        expect(health.outcomes).toMatchObject({
          independentCompletionRate: 0.5,
          recoveredTasks: 1,
          recoveryRate: 0.5,
          interventionRate: 0.5,
          tokensPerVerifiedChange: null,
        });
        const external = join(dir, "sample");
        const verifier = freezeAcceptance(
          dir,
          base,
          "calibration",
          external,
          head
        );
        expect(verifier.digest).toHaveLength(64);
        expect(verifier(dir, "HEAD")).toMatchObject({
          ok: false,
          output: "Missing exact candidate SHA",
        });
        expect(verifier(dir, base).output).toContain(
          "Commit the exact candidate"
        );
        expect(verifier(join(dir, "unknown"), later).output).toContain(
          "Commit the exact candidate"
        );
        writeFileSync(external, "changed");
        expect(
          freezeAcceptance(dir, base, "calibration", external, head).digest
        ).not.toBe(verifier.digest);
        expect(verifier(dir, later).output).toContain(
          "Commit the exact candidate"
        );
        expect(verifier(dir, b ? later : base).ok).toBe(false);
        git("restore", "sample");
        git("checkout", "-q", "--detach", head);
        expect(verifier(dir, head)).toMatchObject({
          ok: false,
          output: "Candidate must change the pinned starting tree",
        });
        git("checkout", "-q", "--detach", later);
        writeFileSync(join(dir, "vitest.shared.ts"), "export {}");
        git("add", "vitest.shared.ts");
        const modified = commit("alter evaluator");
        expect(verifier(dir, modified).output).toContain("Evaluator changes");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );
});
