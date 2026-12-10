/**
 * The texts the model's quotes are checked against: one for each commit HEAD reaches, written from git, one for each document at HEAD, and one for each claim a notes file says itself. They are written again whenever they are needed, so they are not kept in the repository; the same commit always gives the same text.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import {
  isHistoryCacheDisabled,
  sharedHistoryCacheDir,
  writeHistoryFileAtomic,
} from "./cache.ts";
import {
  type History,
  ownEnvironment,
  readHistory,
  WORKING_TREE,
} from "./git.ts";
import {
  claimSource,
  claimsOf,
  DOCS,
  type Entry,
  formsOf,
  type Notes,
  notesText,
  programOf,
  readEntries,
  type Sources,
} from "./record.ts";

interface SkillScripts {
  readonly expanded: (
    program: unknown,
    helpers: Record<string, unknown>
  ) => unknown;
  readonly legacyUtcShims?: Readonly<Record<string, unknown>> | undefined;
  readonly problemsOf: (
    notes: unknown,
    textOf: (source: string) => string | undefined
  ) => string[];
  readonly stepOf: (notes: unknown) => unknown;
}

export interface WriteCommitSourcesPreloaded {
  readonly entries?: readonly Entry[] | undefined;
  readonly history?: History | undefined;
  readonly skipNoteSourceFiles?: boolean | undefined;
}

export const RESEARCH = "history/research";

const GENERATED = [
  "bun.lock",
  "**/bun.lock",
  "docs/docs.html",
  "docs/lion-worker.js",
  "docs/changelog.html",
  "**/lion-engine.js",
  "**/routeTree.gen.ts",
  "**/*.png",
  "**/*.webp",
  "**/*.jpg",
];

export const DIFF_LINES = 700;

export const SKILL = "skills/lion-research";

const git = (repository: string, ...args: string[]) =>
  execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: repository,
    encoding: "utf8",
    env: ownEnvironment(),
    maxBuffer: 256 * 1024 * 1024,
  });

export const sourceId = (hash: string) => hash.slice(0, 7);

export const commitText = (repository: string, hash: string) => {
  const head = git(
    repository,
    "show",
    "-s",
    "--format=commit %H%nDate: %cI%n%n%B",
    hash
  );
  const stat = git(repository, "show", "--format=", "--stat=120", hash);
  const diff = git(
    repository,
    "show",
    "--format=",
    "--patch",
    "--no-color",
    hash,
    "--",
    ".",
    ...GENERATED.map((pattern) => `:(exclude)${pattern}`)
  ).split("\n");
  const kept = diff.slice(0, DIFF_LINES);
  const cut =
    diff.length > DIFF_LINES
      ? [`[The diff goes on for ${diff.length - DIFF_LINES} more lines.]`]
      : [];
  return [head, stat, ...kept, ...cut].join("\n");
};

export const writeCommitSources = (
  repository: string,
  folder: string = RESEARCH,
  keep?: Sources["keep"],
  preloaded?: WriteCommitSourcesPreloaded
) => {
  const history =
    preloaded !== undefined && preloaded.history !== undefined
      ? preloaded.history
      : readHistory(repository, "history");
  const entries =
    preloaded !== undefined && preloaded.entries !== undefined
      ? preloaded.entries
      : readEntries(repository, "history");
  const skipNoteSourceFiles =
    preloaded !== undefined && preloaded.skipNoteSourceFiles === true;
  const commits = history.commits.filter(
    (commit) => commit.hash !== WORKING_TREE
  );
  const sources = join(repository, folder, "sources");
  const notesDir = join(repository, folder, "notes");
  mkdirSync(sources, { recursive: true });
  mkdirSync(notesDir, { recursive: true });
  for (const old of ["02-commits.json", "04-decisions.json"]) {
    rmSync(join(notesDir, old), { force: true });
  }
  const referenced = collectReferencedSourceIds(entries, notesDir);
  const sharedDir = isHistoryCacheDisabled()
    ? undefined
    : sharedHistoryCacheDir(repository, folder);
  const sharedCommitsDir =
    sharedDir === undefined ? undefined : join(sharedDir, "commits-v1");
  for (const commit of commits) {
    const id = sourceId(commit.hash);
    if (!referenced.has(id)) {
      continue;
    }
    const outPath = join(sources, `${id}.txt`);
    if (!existsSync(outPath)) {
      writeHistoryFileAtomic(
        outPath,
        readOrComputeCommitText(repository, commit.hash, sharedCommitsDir)
      );
    }
  }
  if (!skipNoteSourceFiles) {
    mkdirSync(join(sources, "notes"), { recursive: true });
    for (const entry of entries) {
      if (entry.path.startsWith("history/notes/")) {
        const text = notesText(entry.data as Notes);
        for (const claim of claimsOf(entry.path, entry.data as Notes)) {
          if (claim.source === claimSource(claim.id)) {
            writeHistoryFileAtomic(join(sources, `${claim.source}.txt`), text);
          }
        }
      }
    }
    for (const doc of DOCS) {
      writeHistoryFileAtomic(
        join(sources, `${doc.id}.txt`),
        readFileSync(join(repository, doc.path), "utf8")
      );
    }
  }
  mkdirSync(join(repository, folder, "steps"), { recursive: true });
  const rules = formsOf(
    JSON.parse(readFileSync(join(repository, "history", "core.json"), "utf8"))
  );
  const recordSources =
    keep === undefined
      ? { entries, history, rules }
      : { entries, history, keep, rules };
  writeHistoryFileAtomic(
    join(repository, folder, "steps", "03-record.json"),
    `${JSON.stringify(programOf(recordSources, "record"))}\n`
  );
  return commits.length;
};

export const skillScripts = async (
  repository: string
): Promise<SkillScripts> => {
  const script = (name: string) =>
    import(join(repository, SKILL, "scripts", name)) as Promise<
      Record<string, unknown>
    >;
  const __d0 = await Promise.all([script("record.mjs"), script("replay.mjs")]);
  const record = __d0[0];
  const replay = __d0[1];
  return {
    expanded: replay.expanded as SkillScripts["expanded"],
    legacyUtcShims: replay.LEGACY_UTC_SHIMS as SkillScripts["legacyUtcShims"],
    problemsOf: record.problemsOf as SkillScripts["problemsOf"],
    stepOf: record.stepOf as SkillScripts["stepOf"],
  };
};

/** Collects every source identifier referenced by claims in history/notes/*.json and <folder>/notes/*.json (excluding generated 20-runs.json) so commit text materialization skips unreferenced commits. */
export const collectReferencedSourceIds = (
  entries: readonly Entry[],
  notesDir: string
): ReadonlySet<string> => {
  const referenced = new Set<string>();
  for (const entry of entries) {
    if (entry.path.startsWith("history/notes/")) {
      for (const claim of claimsOf(entry.path, entry.data as Notes)) {
        referenced.add(claim.source);
      }
    }
  }
  if (existsSync(notesDir)) {
    for (const name of readdirSync(notesDir)) {
      if (!name.endsWith(".json") || name === "20-runs.json") {
        continue;
      }
      try {
        const parsed = JSON.parse(
          readFileSync(join(notesDir, name), "utf8")
        ) as { readonly claims?: readonly { readonly source?: unknown }[] };
        if (Array.isArray(parsed.claims)) {
          for (const claim of parsed.claims) {
            if (typeof claim.source === "string") {
              referenced.add(claim.source);
            }
          }
        }
      } catch (_err) {}
    }
  }
  return referenced;
};

const readOrComputeCommitText = (
  repository: string,
  hash: string,
  sharedCommitsDir: string | undefined
): string => {
  if (sharedCommitsDir !== undefined) {
    const cachedPath = join(sharedCommitsDir, `${hash}.txt`);
    if (existsSync(cachedPath)) {
      try {
        return readFileSync(cachedPath, "utf8");
      } catch (_readErr) {}
    }
    const computed = commitText(repository, hash);
    try {
      writeHistoryFileAtomic(cachedPath, computed);
    } catch (_writeErr) {}
    return computed;
  }
  return commitText(repository, hash);
};
