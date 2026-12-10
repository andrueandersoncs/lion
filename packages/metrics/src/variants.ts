/**
 * Collects Lion example program variants from corpus solutions and docs-model pages.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export interface Found {
  readonly program: unknown;
  readonly where: string;
}

const EXAMPLE = /<lion-example[^>]*>([\s\S]*?)<\/lion-example>/g;

const SKIPPED = new Set(["node_modules", "dist", "out", ".git"]);

const filesUnder = (
  folder: string,
  keep: (name: string) => boolean
): string[] => {
  if (!existsSync(folder)) {
    return [];
  }
  if (statSync(folder).isFile()) {
    return keep(folder) ? [folder] : [];
  }
  return readdirSync(folder)
    .filter((name) => !SKIPPED.has(name))
    .sort()
    .flatMap((name) => filesUnder(join(folder, name), keep));
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch (_err) {
    return;
  }
};

export const examplesIn = (html: string): unknown[] =>
  [...html.matchAll(EXAMPLE)].flatMap((found) => {
    const program = parsed((found[1] ?? "").trim());
    return program === undefined ? [] : [program];
  });

export const docModelExamplesIn = (text: string): unknown[] => {
  const doc = parsed(text);
  if (!Array.isArray(doc)) {
    return [];
  }
  const out = [] as unknown[];
  for (const stmt of doc.slice(1)) {
    if (
      !(
        Array.isArray(stmt) &&
        stmt[0] === "fact" &&
        Array.isArray(stmt[1]) &&
        stmt[1][0] === "doc_block" &&
        stmt[1][3] === "example"
      )
    ) {
      continue;
    }
    const rawPayload = stmt[1][4];
    const payload =
      Array.isArray(rawPayload) && rawPayload[0] === "quote"
        ? (rawPayload[1] as Record<string, unknown>)
        : (rawPayload as Record<string, unknown>);
    if (
      payload &&
      Object.hasOwn(payload, "program") &&
      payload.program !== undefined
    ) {
      out.push(payload.program);
    } else if (typeof payload?.source === "string") {
      const program = parsed(payload.source.trim());
      if (program !== undefined) {
        out.push(program);
      }
    }
  }
  return out;
};

export const programsOf = (root: string): Found[] => {
  const where = (file: string) => relative(root, file);
  const json = (folder: string) =>
    filesUnder(join(root, folder), (name) => name.endsWith(".json")).flatMap(
      (file) => {
        const program = parsed(readFileSync(file, "utf8"));
        return program === undefined ? [] : [{ program, where: where(file) }];
      }
    );
  const examples = filesUnder(join(root, "docs-model/pages"), (name) =>
    name.endsWith(".json")
  ).flatMap((file) =>
    docModelExamplesIn(readFileSync(file, "utf8")).map((program, at) => ({
      program,
      where: `${where(file)}, example ${at + 1}`,
    }))
  );
  return [...json("packages/metrics/corpus/solutions"), ...examples];
};
