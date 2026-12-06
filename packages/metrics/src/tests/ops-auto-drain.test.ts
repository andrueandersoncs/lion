import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import {
  computeAutoDrainSlots,
  isAllowedOpsAction,
  shouldAutoDrainWorkers,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  buildOpsAutoDrainCmdArgs,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";

describe("Mission Control auto-drain workers & offline docs serving", () => {
  it.prop(
    "shouldAutoDrainWorkers fails closed on disabled, empty, overlapping, saturated, or cooldown states and computeAutoDrainSlots respects [0, 16] and headroom",
    {
      alive: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 20 }))
      ),
      claimable: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 25 }))
      ),
      cooldown: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 60_000 }))
      ),
      elapsed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 90_000 }))
      ),
      running: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 4 }))
      ),
      target: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 24 }))
      ),
    },
    ({ alive, claimable, cooldown, elapsed, running, target }) => {
      expect(isAllowedOpsAction("set-auto-drain")).toBe(true);
      expect(
        shouldAutoDrainWorkers(
          false,
          claimable,
          running,
          alive,
          target,
          elapsed,
          cooldown
        )
      ).toBe(false);

      const expected =
        claimable > 0 &&
        running <= 0 &&
        target >= 1 &&
        alive < target &&
        cooldown >= 0 &&
        elapsed >= cooldown;
      expect(
        shouldAutoDrainWorkers(
          true,
          claimable,
          running,
          alive,
          target,
          elapsed,
          cooldown
        )
      ).toBe(expected);

      const slots = computeAutoDrainSlots(claimable, alive, target);
      expect(slots).toBeGreaterThanOrEqual(0);
      expect(slots).toBeLessThanOrEqual(16);
      if (claimable <= 0) {
        expect(slots).toBe(0);
      } else {
        expect(slots).toBeLessThanOrEqual(claimable);
      }
      if (alive >= 0 && target >= 0 && target <= 16) {
        expect(alive + slots).toBeLessThanOrEqual(Math.max(alive, target));
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "parseOpsArgs parses --no-auto-drain and buildOpsAutoDrainCmdArgs builds bounded single-wave worker args",
    {
      slots: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
      ),
    },
    ({ slots }) => {
      const def = createDefaultOpsUiState();
      expect(def.autonomy.autoDrainWorkers).toBe(true);
      expect(def.autonomy.lastAutoDrainAtMs).toBe(0);
      expect(parseOpsArgs([]).noAutoDrain).toBe(false);
      expect(parseOpsArgs(["--no-auto-drain"]).noAutoDrain).toBe(true);

      const args = buildOpsAutoDrainCmdArgs(def.drafts, slots, "/tmp/q.sqlite");
      expect(args).toContain("--once");
      expect(args).toContain("--concurrency");
      expect(args).toContain(String(slots));
      expect(args).toContain("--store");
      expect(args).not.toContain("--watch");
      expect(args).not.toContain("--task");
      expect(args).not.toContain("--run");
      expect(args).not.toContain("--no-drain-merge-queue");

      const pausedMergeArgs = buildOpsAutoDrainCmdArgs(
        { ...def.drafts, workerDrainMerge: false, workerVerifyGate: false },
        slots,
        undefined
      );
      expect(pausedMergeArgs).toContain("--no-drain-merge-queue");
      expect(pausedMergeArgs).toContain("--no-default-validate");
    },
    { arbitrary: { runs: 20 } }
  );

  it("verifies all 5 auto-drain Lion formal proofs and TLA+ models (guard, slot bounds, safety, neg-BMC storm, WF liveness)", () => {
    const checks = runOpsFormalVerification();
    expect(checks.length).toBeGreaterThanOrEqual(63);
    for (const reqName of [
      "auto_drain_workers_guard",
      "auto_drain_slot_bounds",
      "auto_drain_workers_safety",
      "auto_drain_overlap_storm_caught",
      "auto_drain_workers_liveness",
    ]) {
      expect(checks.some((c) => c.name === reqName && c.holds && c.valid)).toBe(
        true
      );
    }
  });

  it.effect(
    "startOpsServer toggles set-auto-drain live and serves allowlisted /docs/docs.html while blocking traversal",
    () =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-autodrain-"));
        const storePath = join(tmpDir, "project.sqlite");
        const srv = await startOpsServer({
          autoDrainWorkers: false,
          host: "127.0.0.1",
          pollIntervalMs: 0,
          port: 0,
          repoRoot: tmpDir,
          storePath,
        });
        try {
          const authHeaders = {
            Authorization: `Bearer ${srv.authToken}`,
          };

          const toggleOn = await fetch(`${srv.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { type: "set-auto-drain" },
              value: true,
            }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(toggleOn.status).toBe(200);
          const onJson = (await toggleOn.json()) as {
            readonly message: string;
            readonly ok: boolean;
          };
          expect(onJson.ok).toBe(true);
          expect(onJson.message).toContain("Enabled automatic queue-draining");

          const toggleOff = await fetch(`${srv.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { type: "set-auto-drain" },
              value: false,
            }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(toggleOff.status).toBe(200);
          const offJson = (await toggleOff.json()) as {
            readonly message: string;
            readonly ok: boolean;
          };
          expect(offJson.ok).toBe(true);
          expect(offJson.message).toContain("Paused automatic queue-draining");

          const docsRes = await fetch(`${srv.url}/docs/docs.html`, {
            headers: authHeaders,
          });
          expect(docsRes.status).toBe(200);
          const docsHtml = await docsRes.text();
          expect(docsHtml).toContain("Operate Lion Mission Control");

          const badTraversal = await fetch(`${srv.url}/docs/../package.json`, {
            headers: authHeaders,
          });
          expect(badTraversal.status).toBe(404);
        } finally {
          await srv.close();
          rmSync(tmpDir, { force: true, recursive: true });
        }
      })
  );
});
