/**
 * Registry of modular repository policy collector extensions.
 *
 * Adding a new policy invariant requires only adding a standalone
 * `policy/invariants/<topic>.json` file and a collector module under
 * `packages/metrics/src/policy/<topic>.ts` listed here, avoiding edits to
 * monolithic `policy/repo-invariants.json` or `packages/metrics/src/policy.ts`.
 */
import { compositeVitestTsconfigExtension } from "./composite-vitest-tsconfig.ts";
import { policyModularityExtension } from "./policy-modularity.ts";
import { probePathExistenceExtension } from "./probe-path-existence.ts";
import { repoProbeOpsParityExtension } from "./repo-probe-ops.ts";
import type { PolicyExtensionSpec } from "./types.ts";
import { unscaledTestTimeoutExtension } from "./unscaled-test-timeout.ts";
import { vitestSharedConfigExtension } from "./vitest-shared-config.ts";

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] = [
  compositeVitestTsconfigExtension,
  policyModularityExtension,
  probePathExistenceExtension,
  repoProbeOpsParityExtension,
  unscaledTestTimeoutExtension,
  vitestSharedConfigExtension,
];
