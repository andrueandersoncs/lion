/**
 * Generic fail-closed 3-way semantic merger for files containing an auto-managed BEGIN/END marker block (.gitattributes, biome.jsonc, etc.).
 */

import {
  BIOME_SPEC_BEGIN,
  BIOME_SPEC_END,
  GITATTRIBUTES_SPEC_BEGIN,
  GITATTRIBUTES_SPEC_END,
} from "./spec-manifest.ts";

export interface MarkerBlockParts {
  readonly after: string;
  readonly before: string;
  readonly insideLines: readonly string[];
}

export type MarkerMergeOutcome =
  | {
      readonly conflicts: readonly [];
      readonly merged: string;
      readonly ok: true;
    }
  | {
      readonly conflicts: readonly string[];
      readonly ok: false;
      readonly reason: string;
    };

/** Splits text around a BEGIN..END managed marker block, preserving surrounding prefix/suffix verbatim and extracting non-empty inner lines. */
export const splitMarkerBlock = (
  text: string,
  beginMarker: string,
  endMarker: string
): MarkerBlockParts | undefined => {
  const startIdx = text.indexOf(beginMarker);
  if (startIdx < 0) {
    return undefined;
  }
  const endIdx = text.indexOf(endMarker, startIdx);
  if (endIdx < 0) {
    return undefined;
  }
  const lineStart = text.lastIndexOf("\n", startIdx);
  const prefixEnd = lineStart >= 0 ? lineStart + 1 : 0;
  const before = text.slice(0, prefixEnd);
  const after = text.slice(endIdx + endMarker.length);
  const innerStart = startIdx + beginMarker.length;
  const innerRaw = text.slice(innerStart, endIdx);
  const insideLines = innerRaw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  return { after, before, insideLines };
};

/** Fail-closed 3-way reconciliation for handwritten text outside the managed marker block. */
export const reconcileOuterRegion = (
  basePart: string | undefined,
  oursPart: string,
  theirsPart: string
): string | undefined => {
  if (oursPart === theirsPart || theirsPart === basePart) {
    return oursPart;
  }
  if (oursPart === basePart) {
    return theirsPart;
  }
  return undefined;
};

/** Deterministic 3-way set union over managed inner marker lines: honors single-side deletions while unioning additions from both branches. */
export const mergeMarkerLinesThreeWay = (
  baseLines: readonly string[] | undefined,
  oursLines: readonly string[],
  theirsLines: readonly string[]
): readonly string[] => {
  const baseSet = new Set(baseLines ?? []);
  const oursSet = new Set(oursLines);
  const theirsSet = new Set(theirsLines);
  const all = new Set([...(baseLines ?? []), ...oursLines, ...theirsLines]);
  const kept = [] as string[];
  for (const line of all) {
    const inBase = baseSet.has(line);
    const inOurs = oursSet.has(line);
    const inTheirs = theirsSet.has(line);
    const deletedByOurs = inBase && !inOurs;
    const deletedByTheirs = inBase && !inTheirs;
    if (
      (inOurs && inTheirs) ||
      (inOurs && !deletedByTheirs) ||
      (inTheirs && !deletedByOurs)
    ) {
      kept.push(line);
    }
  }
  kept.sort((a, b) => a.localeCompare(b));
  return kept;
};

/** 3-way merges any file containing a managed BEGIN..END marker block. Fails closed if handwritten text outside the block conflicts. */
export const mergeMarkerManagedText = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  beginMarker: string,
  endMarker: string,
  markerIndent: string,
  label: string
): MarkerMergeOutcome => {
  const baseParts =
    baseText === undefined
      ? undefined
      : splitMarkerBlock(baseText, beginMarker, endMarker);
  const oursParts = splitMarkerBlock(oursText, beginMarker, endMarker);
  const theirsParts = splitMarkerBlock(theirsText, beginMarker, endMarker);
  if (oursParts === undefined || theirsParts === undefined) {
    return {
      conflicts: [label],
      ok: false,
      reason: `${"missing managed marker block in "}${label}`,
    };
  }
  const mergedBefore = reconcileOuterRegion(
    baseParts === undefined ? undefined : baseParts.before,
    oursParts.before,
    theirsParts.before
  );
  if (mergedBefore === undefined) {
    return {
      conflicts: ["<before-marker>"],
      ok: false,
      reason: `${"handwritten conflict before managed marker block in "}${label}`,
    };
  }
  const mergedAfter = reconcileOuterRegion(
    baseParts === undefined ? undefined : baseParts.after,
    oursParts.after,
    theirsParts.after
  );
  if (mergedAfter === undefined) {
    return {
      conflicts: ["<after-marker>"],
      ok: false,
      reason: `${"handwritten conflict after managed marker block in "}${label}`,
    };
  }
  const mergedLines = mergeMarkerLinesThreeWay(
    baseParts === undefined ? undefined : baseParts.insideLines,
    oursParts.insideLines,
    theirsParts.insideLines
  );
  const blockLines = [
    `${markerIndent}${beginMarker}`,
    ...mergedLines,
    `${markerIndent}${endMarker}`,
  ];
  const merged = `${mergedBefore}${blockLines.join("\n")}${mergedAfter}`;
  return { conflicts: [] as readonly [], merged, ok: true };
};

/** 3-way merges .gitattributes around its managed LION-SPEC-TARGETS block while preserving all handwritten attributes. */
export const mergeGitattributesSpecBlock = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): MarkerMergeOutcome => {
  return mergeMarkerManagedText(
    baseText,
    oursText,
    theirsText,
    GITATTRIBUTES_SPEC_BEGIN,
    GITATTRIBUTES_SPEC_END,
    "",
    ".gitattributes"
  );
};

/** 3-way merges biome.jsonc around its managed LION-SPEC-TARGETS exclusion block while preserving all handwritten config. */
export const mergeBiomeSpecBlock = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): MarkerMergeOutcome => {
  return mergeMarkerManagedText(
    baseText,
    oursText,
    theirsText,
    BIOME_SPEC_BEGIN,
    BIOME_SPEC_END,
    "      ",
    "biome.jsonc"
  );
};
