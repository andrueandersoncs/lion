// Generated from specs/history/changelog.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure parser for CHANGELOG.md release headings, sections, notes, and bullet items.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyChangelogLine partitions headings, sections, bullets, comments, and prose accurately (proved: true, proof/valid?: true)
 * - [prove] parseChangelog extracts release headings, summaries, section notes, and 1-based item lines (proved: true, proof/valid?: true)
 */

export interface ChangelogItem {
  readonly line: number;
  readonly text: string;
}

export interface ChangelogSection {
  readonly items: readonly ChangelogItem[];
  readonly kind: string;
  readonly notes: readonly string[];
}

export interface ChangelogRelease {
  readonly heading: string;
  readonly sections: readonly ChangelogSection[];
  readonly summary: readonly string[];
}

/** Classifies a single CHANGELOG.md line into release, section, item, prose, or ignore. */
export const classifyChangelogLine = (line: string): "ignore" | "item" | "prose" | "release" | "section" => {
  if ((line).startsWith("## ")) {
    return "release";
  }
  if ((line).startsWith("### ")) {
    return "section";
  }
  if ((line).startsWith("- ")) {
    return "item";
  }
  if (((line).trim() === "") || (line).startsWith("#") || (line).startsWith("<!--")) {
    return "ignore";
  }
  return "prose";
};

/** Returns a new sections array with its last element replaced by nextSection. */
const replaceLastSection = (sections: readonly ChangelogSection[], nextSection: ChangelogSection): readonly ChangelogSection[] =>
  [...((sections).slice(0, ((sections).length - 1))), nextSection];

/** Returns a new releases array with its last element replaced by nextRelease. */
const replaceLastRelease = (releases: readonly ChangelogRelease[], nextRelease: ChangelogRelease): readonly ChangelogRelease[] =>
  [...((releases).slice(0, ((releases).length - 1))), nextRelease];

/** Pure reducer step applying one 1-indexed changelog line to the accumulated releases. */
const stepChangelogLine = (releases: readonly ChangelogRelease[], line: string, lineNum: number): readonly ChangelogRelease[] => {
  const tag = classifyChangelogLine(line);
  const relCount = (releases).length;
  if (tag === "release") {
    return [...(releases), { "heading": (line).slice(3), "sections": [], "summary": [] }];
  }
  if (relCount === 0) {
    return releases;
  }
  if (tag === "ignore") {
    return releases;
  }
  const rel = (releases).at((relCount - 1)) ?? { "heading": "", "sections": [], "summary": [] };
  const secs = (rel).sections;
  const secCount = (secs).length;
  if (tag === "section") {
    return replaceLastRelease(releases, { "heading": (rel).heading, "sections": [...(secs), { "items": [], "kind": (line).slice(4), "notes": [] }], "summary": (rel).summary });
  }
  if ((tag === "item") && (secCount > 0)) {
    const sec = (secs).at((secCount - 1)) ?? { "items": [], "kind": "", "notes": [] };
    return replaceLastRelease(releases, { "heading": (rel).heading, "sections": replaceLastSection(secs, { "items": [...((sec).items), { "line": lineNum, "text": (line).slice(2) }], "kind": (sec).kind, "notes": (sec).notes }), "summary": (rel).summary });
  }
  if ((tag === "prose") && (secCount === 0)) {
    return replaceLastRelease(releases, { "heading": (rel).heading, "sections": secs, "summary": [...((rel).summary), line] });
  }
  if (tag === "prose") {
    const sec = (secs).at((secCount - 1)) ?? { "items": [], "kind": "", "notes": [] };
    return replaceLastRelease(releases, { "heading": (rel).heading, "sections": replaceLastSection(secs, { "items": (sec).items, "kind": (sec).kind, "notes": [...((sec).notes), line] }), "summary": (rel).summary });
  }
  return releases;
};

/** Tail-recursively parses changelog lines starting at 0-based index. */
const parseChangelogLines = (lines: readonly string[], __init_idx: number, __init_releases: readonly ChangelogRelease[]): readonly ChangelogRelease[] => {
  let idx = __init_idx;
  let releases = __init_releases;
  while (true) {
    if (idx >= (lines).length) {
      return releases;
    }
    [idx, releases] = [idx + 1, stepChangelogLine(releases, ((lines).at(idx) ?? ""), (idx + 1))];
  }
};

/** The releases of a changelog, in the order the file lists them. */
export const parseChangelog = (text: string): readonly ChangelogRelease[] =>
  parseChangelogLines((text).split("\n"), 0, []);
