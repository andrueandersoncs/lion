/**
 * A known mistake found again in other programs: the lints `lion check`
 * runs, written as Lion rules over a program read as data, asked of every
 * Lion program the repository holds, and of the programs agents wrote for
 * the capability corpus.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { attemptsOf } from "./corpus-agents.ts";

/** A Lion program, and where it is: a file, and inside it where needed. */
export interface Found {
  readonly program: unknown;
  readonly where: string;
}

const EXAMPLE = /<lion-example[^>]*>([\s\S]*?)<\/lion-example>/g;
const SKIPPED = new Set(["node_modules", "dist", "out", ".git"]);

/** The files under a folder, with a name `keep` takes, in order. */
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
  } catch {
    return;
  }
};

/** The programs the live examples of a page of the docs hold. */
export const examplesIn = (html: string): unknown[] =>
  [...html.matchAll(EXAMPLE)].flatMap((found) => {
    const program = parsed((found[1] ?? "").trim());
    return program === undefined ? [] : [program];
  });

/** The programs the live examples of a Lion docs-model page hold. */
export const docModelExamplesIn = (text: string): unknown[] => {
  const doc = parsed(text);
  if (!Array.isArray(doc)) {
    return [];
  }
  const out: unknown[] = [];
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
    if (payload && "program" in payload && payload.program !== undefined) {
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

/**
 * Every Lion program the repository holds: the corpus's reference programs,
 * the live examples of the docs, the project record's probes, and the
 * research model's probes; and, where `agents` names a folder of runs, each
 * program an agent wrote for a corpus task, and each one it tried.
 */
export const programsOf = (root: string, agents?: string): Found[] => {
  const where = (file: string) => relative(root, file);
  const json = (folder: string) =>
    filesUnder(join(root, folder), (name) => name.endsWith(".json")).flatMap(
      (file): Found[] => {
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
  const probeFiles = [
    ...filesUnder(join(root, "history/research/probes"), (name) =>
      name.endsWith(".json")
    ),
    ...(existsSync(join(root, "history/research/probes.json"))
      ? [join(root, "history/research/probes.json")]
      : []),
  ];
  const probes = probeFiles.flatMap((file) =>
    (
      (parsed(readFileSync(file, "utf8")) as {
        case?: string;
        feature?: string;
        program: unknown;
      }[]) ?? []
    ).map((probe) => ({
      program: probe.program,
      where: `${where(file)}, ${probe.case ?? probe.feature}`,
    }))
  );
  const ran =
    agents === undefined
      ? []
      : filesUnder(agents, (name) => name.endsWith(".json"))
          .filter((file) => file.split("/").at(-2) === "solutions")
          .flatMap((file): Found[] => {
            const program = parsed(readFileSync(file, "utf8"));
            return program === undefined
              ? []
              : [{ program, where: relative(root, file) }];
          });
  // Every program an agent tried, which `./try` logs beside why it failed.
  const tried =
    agents === undefined
      ? []
      : filesUnder(agents, (name) => name.endsWith(".jsonl")).flatMap((file) =>
          attemptsOf(readFileSync(file, "utf8")).flatMap((attempt, at) =>
            attempt.program === undefined
              ? []
              : [
                  {
                    program: attempt.program,
                    where: `${relative(root, file)}, try ${at + 1}`,
                  },
                ]
          )
        );
  return [
    ...json("packages/metrics/corpus/solutions"),
    ...examples,
    ...probes,
    ...json("research/probes").filter(
      (found) => !found.where.endsWith("package.json")
    ),
    ...ran,
    ...tried,
  ];
};
