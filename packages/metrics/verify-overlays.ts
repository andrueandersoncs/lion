/**
 * CLI entrypoint for running declarative JSON verification config overlays, per-pass plan verification, SQLancer-style NoREC/TLP metamorphic Datalog oracles, and stale-skip cleanup.
 */

import { join } from "node:path";
import { Effect } from "effect";
import { runMetamorphicSuite } from "./src/metamorphic-oracles.ts";
import { verifyAllPlanPasses } from "./src/plan-verifier.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";
import {
  cleanupOverlaySkips,
  DEFAULT_OVERLAY_CASES,
  loadOverlayConfigs,
  runOverlayMatrix,
} from "./src/verification-overlays.ts";
import type { CiProfile } from "./src/verification-overlays-kernel.ts";

const KNOWN_FLAGS: readonly string[] = [
  "cleanup-skips",
  "json",
  "metamorphic",
  "plan",
  "write",
];

const main = Effect.gen(function* () {
  const args = readArguments(process.argv.slice(2), ["overlay", "profile"]);
  assertKnownFlags("verify-overlays", args, KNOWN_FLAGS);
  const rawProfile = args.option("profile") ?? "pr";
  const profile = (
    rawProfile === "pr" || rawProfile === "nightly" || rawProfile === "all"
      ? rawProfile
      : "pr"
  ) as CiProfile;
  const configDir = join(REPOSITORY, "test", "configs");
  const configs = loadOverlayConfigs(configDir);
  const overlayReport = yield* runOverlayMatrix(
    configs,
    profile,
    DEFAULT_OVERLAY_CASES,
    args.option("overlay")
  );
  const runMeta = args.flag("metamorphic");
  const metaReport = runMeta ? yield* runMetamorphicSuite() : undefined;
  const runPlan = args.flag("plan");
  const planSample = DEFAULT_OVERLAY_CASES[2];
  const planReport =
    runPlan && planSample !== undefined
      ? yield* verifyAllPlanPasses(planSample.program)
      : undefined;
  const runCleanup = args.flag("cleanup-skips");
  const cleanupSuggestions = runCleanup
    ? yield* cleanupOverlaySkips(
        configDir,
        DEFAULT_OVERLAY_CASES,
        args.flag("write")
      )
    : [];
  const allOk =
    overlayReport.ok &&
    (metaReport === undefined || metaReport.ok) &&
    (planReport === undefined || planReport.ok);
  if (args.flag("json")) {
    console.log(
      JSON.stringify(
        {
          cleanupSuggestions,
          metamorphic: metaReport,
          ok: allOk,
          overlays: overlayReport,
          plan: planReport,
        },
        null,
        2
      )
    );
  } else {
    console.log(
      `Verification overlays (${profile}): ${overlayReport.overlaysRun.length} overlays, passed=${overlayReport.passed} failed=${overlayReport.failed} skipped=${overlayReport.skipped}`
    );
    if (metaReport !== undefined) {
      console.log(
        `Metamorphic oracles (TLP + NoREC): passed=${metaReport.passed} failed=${metaReport.failed}`
      );
    }
    if (planReport !== undefined) {
      console.log(
        `Per-pass plan & wire round-trip verifier: ok=${planReport.ok} defects=${planReport.totalDefects}`
      );
    }
    if (runCleanup) {
      console.log(
        `Stale skip cleanup suggestions: ${cleanupSuggestions.length}`
      );
    }
  }
  if (!allOk) {
    process.exitCode = 1;
  }
});

Effect.runPromise(main);
