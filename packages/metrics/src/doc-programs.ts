// Generated from specs/metrics/doc-programs.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Extracts runnable JSON Lion programs from repository Markdown documentation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BLOCK = /```json\n([\s\S]*?)\n```/g;

const isProgram = (value: unknown): boolean =>
  Array.isArray(value) && ((typeof value[0]) === "string");

export const programsIn = (text: string): readonly (readonly [line: number, program: unknown])[] =>
  ([...(text.matchAll(BLOCK))]).flatMap(((found) => {
  try {
    {
      const program = JSON.parse((found[1] ?? "")) as unknown;
      const line = ((text.slice(0, found.index)).split("\n")).length;
      return isProgram(program) ? [([line, program] as const)] : [];
    }
  } catch (_err) {
    {
      return [];
    }
  }
}));

const folders = (repository: string, path: string): string[] =>
  existsSync(join(repository, path)) ? ((readdirSync(join(repository, path), { "withFileTypes": true })).filter(((entry) => entry.isDirectory()))).map(((entry) => `${path}/${entry.name}`)) : [];

const pages = (repository: string, path: string): string[] =>
  existsSync(join(repository, path)) ? ((readdirSync(join(repository, path))).filter(((name) => name.endsWith(".md")))).map(((name) => `${path}/${name}`)) : [];

export const docFiles = (repository: string): readonly string[] =>
  (["README.md", "AGENTS.md", ...(pages(repository, "guidelines")), ...((folders(repository, "packages")).map(((folder) => `${folder}/README.md`))), ...((folders(repository, "skills")).flatMap(((folder) => [`${folder}/SKILL.md`, ...(pages(repository, `${folder}/references`))])))]).filter(((path) => existsSync(join(repository, path))));

export const docPrograms = (repository: string): Record<string, unknown> =>
  Object.fromEntries((docFiles(repository)).flatMap(((path) => (programsIn(readFileSync(join(repository, path), "utf8"))).map(((__p0) => {
  const line = __p0[0];
  const program = __p0[1];
  return [`${path}:${line}`, program] as const;
})))));
