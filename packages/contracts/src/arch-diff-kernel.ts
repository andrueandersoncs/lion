/**
 * Directional schema-compatibility and baseline-graph blast-radius impact
 * classification kernel (BACKWARD = Old <= New, FORWARD = New <= Old,
 * FULL = both, explicit unknown handling).
 */

export type SchemaCompatStrategy = "BACKWARD" | "FORWARD" | "FULL" | "NONE";

export type SchemaCompatVerdict = "compatible" | "breaking" | "unknown";

export type ArchImpactKind =
  | "schema_breaking_change"
  | "message_removed"
  | "producer_removed"
  | "consumer_removed"
  | "non_breaking";

/** Normalizes a compatibility strategy string into BACKWARD, FORWARD, FULL, or NONE (fail-safe default BACKWARD). */
export const normalizeCompatStrategy = (raw: string): SchemaCompatStrategy => {
  const u = raw.trim().toUpperCase();
  if (u === "FORWARD") {
    return "FORWARD";
  }
  if (u === "FULL") {
    return "FULL";
  }
  if (u === "NONE") {
    return "NONE";
  }
  return "BACKWARD";
};

/** Classifies directional schema compatibility strictly from `@lionlang/core` `schemaIncludes` verdicts (`oldSubNew = Old <= New`, `newSubOld = New <= Old`), returning `unknown` whenever schemas are unparseable unless strategy is `NONE`. */
export const classifySchemaCompatDirection = (
  oldSubNew: boolean,
  newSubOld: boolean,
  schemaKnown: boolean,
  strategy: SchemaCompatStrategy
): SchemaCompatVerdict => {
  if (strategy === "NONE") {
    return "compatible";
  }
  if (!schemaKnown) {
    return "unknown";
  }
  if (strategy === "BACKWARD") {
    return oldSubNew ? "compatible" : "breaking";
  }
  if (strategy === "FORWARD") {
    return newSubOld ? "compatible" : "breaking";
  }
  return oldSubNew && newSubOld ? "compatible" : "breaking";
};

const CLASSIFY_ARCH_IMPACT_KIND_TABLE: Readonly<
  Record<string, ArchImpactKind>
> = {
  consumer_removed: "consumer_removed",
  message_removed: "message_removed",
  producer_removed: "producer_removed",
  schema_breaking_change: "schema_breaking_change",
};

/** Maps a normalized architecture change tag into one of the four breaking blast-radius categories or non_breaking. */
export const classifyArchImpactKind = (tag: string): ArchImpactKind =>
  CLASSIFY_ARCH_IMPACT_KIND_TABLE[tag] ?? "non_breaking";

/** Returns true iff an ArchImpactKind causes downstream breaking blast radius. */
export const isBreakingArchImpact = (kind: ArchImpactKind): boolean =>
  kind !== "non_breaking";
