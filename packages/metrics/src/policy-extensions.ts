/**
 * Loaded POLICY_EXTENSIONS singleton and re-exported discovery utilities in metrics/(root) so policy.ts never statically imports metrics/policy, breaking the metrics/(root) <-> metrics/policy component cycle.
 */

import {
  DEFAULT_POLICY_EXTENSIONS_DIR,
  loadPolicyExtensionsFromDir,
} from "./policy-extensions-loader.ts";
import type { PolicyExtensionSpec } from "./policy-types.ts";

export {
  DEFAULT_POLICY_EXTENSIONS_DIR,
  discoverPolicyExtensionFiles,
  discoverPolicyExtensions,
  isPolicyExtensionSpec,
  loadPolicyExtensions,
  loadPolicyExtensionsFromDir,
} from "./policy-extensions-loader.ts";

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] =
  await loadPolicyExtensionsFromDir(DEFAULT_POLICY_EXTENSIONS_DIR);
