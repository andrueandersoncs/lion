// Generated from specs/sandbox-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified execution-sandbox permission and resource-limit decision kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] readOnly denies every action by default, explicit overrides take precedence, writableRelations restricts write-fact, and unknown actions fail closed (proved: true, proof/valid?: true)
 * - [prove] isLimitExceeded is strictly monotonic: actual > limit iff exceeded for all integers (proved: true, proof/valid?: true)
 */

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

const ACTION_OVERRIDE_FIELD_TABLE: Readonly<
  Record<string, string | undefined>
> = {
  "declare-relation": "declareRelations",
  "declare-schema": "declareSchemas",
  "mutate-invariant": "mutateInvariants",
  "mutate-rule": "mutateRules",
  "persist-define": "persistDefinitions",
};

/** Maps a database permission action name to its explicit boolean override field on DatabasePermissions. */
const actionOverrideField = (action: string): string | undefined =>
  ACTION_OVERRIDE_FIELD_TABLE[action];

/** Fail-closed sandbox permission evaluator for database mutations and relation allowlists. */
export const isPermissionAllowed = (
  action: string,
  permissions: Record<string, unknown>,
  hasWritableFilter: boolean,
  targetInWritable: boolean
): boolean => {
  const defaultAllowed = __get(permissions, "readOnly", false) !== true;
  if (action === "write-fact") {
    if (hasWritableFilter) {
      return targetInWritable;
    }
    return defaultAllowed as unknown as boolean;
  }
  const field = actionOverrideField(action);
  if (field === undefined) {
    return false;
  }
  const overrideVal = __get(permissions, field as unknown as string, undefined);
  if (overrideVal === undefined) {
    return defaultAllowed as unknown as boolean;
  }
  return (overrideVal === true) as unknown as boolean;
};

/** Whether a measured resource count strictly exceeds a configured non-negative limit. */
export const isLimitExceeded = (actual: number, limit: number): boolean =>
  (actual > limit) as unknown as boolean;
