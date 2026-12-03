/**
 * Registry of modular repository policy collector extensions.
 *
 * Adding a new policy invariant requires only adding a standalone
 * `policy/invariants/<topic>.json` file and a collector module under
 * `packages/metrics/src/policy/<topic>.ts` listed here, avoiding edits to
 * monolithic `policy/repo-invariants.json` or `packages/metrics/src/policy.ts`.
 */
import { compositeVitestTsconfigExtension } from "./composite-vitest-tsconfig.ts";
import type { PolicyExtensionSpec } from "./types.ts";
import { unisolatedProcessGlobalTestExtension } from "./unisolated-process-global-test.ts";
import { unscaledTestTimeoutExtension } from "./unscaled-test-timeout.ts";

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] = [
  compositeVitestTsconfigExtension,
  unisolatedProcessGlobalTestExtension,
  unscaledTestTimeoutExtension,
];
