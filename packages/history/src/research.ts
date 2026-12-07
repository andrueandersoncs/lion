// Generated from specs/history/research.lion.json by `bun run extract`. Do not edit by hand.
/**
 * The texts the model's quotes are checked against: one for each commit HEAD reaches, written from git, one for each document at HEAD, and one for each claim a notes file says itself. They are written again whenever they are needed, so they are not kept in the repository; the same commit always gives the same text.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeHistoryFileAtomic } from "./cache.ts";
import { ownEnvironment, readHistory, WORKING_TREE } from "./git.ts";
import { claimsOf, claimSource, DOCS, type Notes, notesText, programOf, readEntries, readSources, type Sources } from "./record.ts";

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

export const RESEARCH = "history/research";

const GENERATED = ["bun.lock", "**/bun.lock", "docs/docs.html", "docs/lion-worker.js", "docs/changelog.html", "**/lion-engine.js", "**/routeTree.gen.ts", "**/*.png", "**/*.webp", "**/*.jpg"];

export const DIFF_LINES = 700;

export const SKILL = "skills/lion-research";

const git = (repository: string, ...args: string[]) =>
  execFileSync("git", ["-c", "core.quotePath=false", ...(args)], { "cwd": repository, "encoding": "utf8", "env": ownEnvironment(), "maxBuffer": ((256 * 1024) * 1024) });

export const sourceId = (hash: string) =>
  hash.slice(0, 7);

export const commitText = (repository: string, hash: string) => {
  const head = git(repository, "show", "-s", "--format=commit %H%nDate: %cI%n%n%B", hash);
  const stat = git(repository, "show", "--format=", "--stat=120", hash);
  const diff = (git(repository, "show", "--format=", "--patch", "--no-color", hash, "--", ".", ...(GENERATED.map(((pattern) => `:(exclude)${pattern}`))))).split("\n");
  const kept = diff.slice(0, DIFF_LINES);
  const cut = diff.length > DIFF_LINES ? [`[The diff goes on for ${diff.length - DIFF_LINES} more lines.]`] : [];
  return ([head, stat, ...(kept), ...(cut)]).join("\n");
};

export const writeCommitSources = (repository: string, folder: string = RESEARCH, keep?: Sources["keep"]) => {
  const history = readHistory(repository, "history");
  const commits = history.commits.filter(((commit) => commit.hash !== WORKING_TREE));
  const sources = join(repository, folder, "sources");
  mkdirSync(sources, { "recursive": true });
  mkdirSync(join(repository, folder, "notes"), { "recursive": true });
  for (const old of ["02-commits.json", "04-decisions.json"]) {
    {
      rmSync(join(repository, folder, "notes", old), { "force": true });
    }
  }
  for (const commit of commits) {
    {
      const outPath = join(sources, `${sourceId(commit.hash)}.txt`);
      if (!(existsSync(outPath))) {
        {
          writeHistoryFileAtomic(outPath, commitText(repository, commit.hash));
        }
      }
    }
  }
  mkdirSync(join(sources, "notes"), { "recursive": true });
  for (const entry of readEntries(repository, "history")) {
    {
      if (entry.path.startsWith("history/notes/")) {
        {
          const text = notesText((entry.data as Notes));
          for (const claim of claimsOf(entry.path, (entry.data as Notes))) {
            {
              if (claim.source === claimSource(claim.id)) {
                {
                  writeHistoryFileAtomic(join(sources, `${claim.source}.txt`), text);
                }
              }
            }
          }
        }
      }
    }
  }
  for (const doc of DOCS) {
    {
      writeHistoryFileAtomic(join(sources, `${doc.id}.txt`), readFileSync(join(repository, doc.path), "utf8"));
    }
  }
  mkdirSync(join(repository, folder, "steps"), { "recursive": true });
  writeHistoryFileAtomic(join(repository, folder, "steps", "03-record.json"), `${JSON.stringify(programOf(readSources(repository, undefined, undefined, keep), "record"))}\n`);
  return commits.length;
};

export const skillScripts = async (repository: string): Promise<SkillScripts> => {
  const script = (name: string) => import(join(repository, SKILL, "scripts", name)) as Promise<
      Record<string, unknown>
    >;
  const __d0 = await Promise.all([script("record.mjs"), script("replay.mjs")]);
  const record = __d0[0];
  const replay = __d0[1];
  return { "expanded": (replay.expanded as SkillScripts["expanded"]), "legacyUtcShims": (replay.LEGACY_UTC_SHIMS as SkillScripts["legacyUtcShims"]), "problemsOf": (record.problemsOf as SkillScripts["problemsOf"]), "stepOf": (record.stepOf as SkillScripts["stepOf"]) };
};
