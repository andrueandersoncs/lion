/**
 * Pure @lionlang/core npm README generator from root README.md.
 */

interface Line {
  /** Whether the line is part of a fenced block, its fences included. */
  readonly code: boolean;
  readonly text: string;
}

export const REPOSITORY = "https://github.com/andrueandersoncs/lion";

export const LANGUAGE: readonly string[] = [
  "Why Lion?",
  "Quickstart",
  "Five Engines in One Kernel",
  "Three Things Lion Does Together",
  "Unified `@lionlang/core` API",
  "Basic Usage",
  "Custom Environment",
  "Expression Model",
  "Special Forms",
  "Logic",
  "Schemas",
  "Standard Library",
  "Host Interop",
];

const NOTE =
  "<!-- Written from the repository's README.md by `bun run --cwd packages/site-runtime docs`. Edit README.md, not this file. -->";

const FENCE = "```";

const SECTION = "## ";

const HEADING = /^#{1,6} (.*)$/;

const LINK = /\]\(([^)\s]+)\)/g;

const ADDRESS = /^[a-z][a-z0-9+.-]*:/i;

const NOT_IN_ANCHOR = /[^\p{L}\p{N}_\- ]/gu;

const linesOf = (text: string): readonly Line[] => {
  let fenced = false;
  return text.split("\n").map((line) => {
    const fence = line.startsWith(FENCE);
    const code = fenced || fence;
    fenced = fence ? !fenced : fenced;
    return { code, text: line };
  });
};

export const anchorOf = (heading: string) =>
  heading.toLowerCase().replace(NOT_IN_ANCHOR, "").replaceAll(" ", "-");

const sectionOf = (line: Line) =>
  !line.code && line.text.startsWith(SECTION)
    ? line.text.slice(SECTION.length)
    : undefined;

const leads = (anchors: ReadonlySet<string>) => (target: string) => {
  if (ADDRESS.test(target)) {
    return target;
  }
  if (target.startsWith("#")) {
    return anchors.has(target.slice(1)) ? target : `${REPOSITORY}${target}`;
  }
  return `${REPOSITORY}/blob/main/${target}`;
};

const relinked = (text: string, to: (target: string) => string) =>
  text
    .split("`")
    .map((part, index) =>
      index % 2 === 0
        ? part.replace(LINK, (_, target: string) => `](${to(target)})`)
        : part
    )
    .join("`");

export const packageReadme = (readme: string): string => {
  const kept: Line[] = [];
  const left: string[] = [];
  let keeping = true;
  for (const line of linesOf(readme)) {
    const title = sectionOf(line);
    if (title !== undefined) {
      keeping = LANGUAGE.includes(title);
      left.push(...(keeping ? [] : [title]));
    }
    kept.push(...(keeping ? [line] : []));
  }
  const anchors = new Set(
    kept.flatMap((line) => {
      const heading = line.code ? null : HEADING.exec(line.text);
      return heading === null ? [] : [anchorOf(heading[1] ?? "")];
    })
  );
  const to = leads(anchors);
  const body = kept
    .map((line) => (line.code ? line.text : relinked(line.text, to)))
    .join("\n")
    .trimEnd();
  const more = [
    "## More",
    "",
    `This page is the language part of [the README of Lion's repository](${REPOSITORY}#readme). That README goes on to:`,
    "",
    ...left.map((title) => `- [${title}](${REPOSITORY}#${anchorOf(title)})`),
  ];
  return `${([NOTE, "", body, "", ...more]).join("\n")}\n`;
};
