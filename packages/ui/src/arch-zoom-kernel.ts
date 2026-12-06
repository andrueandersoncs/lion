// Generated from specs/ui/arch-zoom-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for 3-level progressive architecture detail zoom (overview < services < full) and non-overlapping domain/system/owner swimlane geometry.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] archZoomRank is strictly monotonic across overview (0) < services (1) < full (2) (proved: true, proof/valid?: true)
 * - [prove] normalizeArchZoomLevel maps overview, services, full faithfully and defaults unknown values to full (proved: true, proof/valid?: true)
 * - [prove] isZoomDetailIncluded enforces nested visibility overview <= services <= full across entity tiers 0, 1, 2 (proved: true, proof/valid?: true)
 * - [prove] computeSwimlaneOriginX guarantees adjacent swimlanes never overlap whenever laneWidth > 0 and laneGap >= 0 (proved: true, proof/valid?: true)
 */

export type ArchZoomLevel = "overview" | "services" | "full";

export const SWIMLANE_GAP: number = 36;

export const SWIMLANE_PADDING: number = 24;

/** Normalizes a zoom level string into overview, services, or full (defaulting safely to full). */
export const normalizeArchZoomLevel = (raw: string): ArchZoomLevel => {
  const k = ((raw).trim()).toLowerCase();
  if (k === "overview") {
    return "overview";
  }
  if (k === "services") {
    return "services";
  }
  return "full";
};

const ARCH_ZOOM_RANK_TABLE: Readonly<Record<string, number>> = {
  "overview": 0,
  "services": 1,
};

/** Maps an ArchZoomLevel to its strictly increasing detail rank (overview=0 < services=1 < full=2). */
export const archZoomRank = (level: ArchZoomLevel): number =>
  ARCH_ZOOM_RANK_TABLE[level] ?? 2;

/** Returns true iff an architecture entity of tier rank (0=domain, 1=service, 2=message/schema) is visible at zoomLevel. */
export const isZoomDetailIncluded = (entityTierRank: number, zoomLevel: ArchZoomLevel): boolean =>
  entityTierRank <= archZoomRank(zoomLevel);

/** Computes the deterministic non-overlapping left X coordinate of swimlane column laneIndex. */
export const computeSwimlaneOriginX = (laneIndex: number, laneWidth: number, laneGap: number): number =>
  laneIndex * (laneWidth + laneGap);
