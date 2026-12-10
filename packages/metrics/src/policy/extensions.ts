/**
 * Backward-compatible downward-delegating facade for modular policy extension auto-discovery hosted in ../policy-extensions.ts (metrics/(root)).
 */

import {
  discoverPolicyExtensionFiles as discoverPolicyExtensionFilesImpl,
  discoverPolicyExtensions as discoverPolicyExtensionsImpl,
  isPolicyExtensionSpec as isPolicyExtensionSpecImpl,
  loadPolicyExtensionsFromDir as loadPolicyExtensionsFromDirImpl,
  loadPolicyExtensions as loadPolicyExtensionsImpl,
  POLICY_EXTENSIONS as POLICY_EXTENSIONS_IMPL,
} from "../policy-extensions.ts";

export const discoverPolicyExtensionFiles = discoverPolicyExtensionFilesImpl;

export const isPolicyExtensionSpec = isPolicyExtensionSpecImpl;

export const loadPolicyExtensions = loadPolicyExtensionsImpl;

export const loadPolicyExtensionsFromDir = loadPolicyExtensionsFromDirImpl;

export const discoverPolicyExtensions = discoverPolicyExtensionsImpl;

export const POLICY_EXTENSIONS = POLICY_EXTENSIONS_IMPL;
