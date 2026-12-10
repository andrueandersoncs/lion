/**
 * Builds the model of Lion's development, the one model every page of the record is written from. It is kept in the repository as the record's entry files, the notes readers wrote on each commit, the frame and links, the probes, and the findings the project has accepted. Everything else is written again from git and from Lion as it is now: the text of each commit and document, the project record as a step, and what each probe gives. Then every step is run, in order, into one database, which is saved as `model.json` for `bun run history ask`.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { formatSnapshot, saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { writeHistoryFileAtomic } from "./cache.ts";
import { publishedOf, readHistory } from "./git.ts";
import { writeObservations } from "./probes.ts";
import {
  claimSource,
  claimsOf,
  DOCS,
  type Entry,
  type Notes,
  notesText,
  REPOSITORY,
  readEntries,
} from "./record.ts";
import {
  RESEARCH,
  SKILL,
  skillScripts,
  writeCommitSources,
} from "./research.ts";

export interface Finding {
  readonly assumption: string;
  /** What it is, while it waits for a decision, in `known.json`. */
  readonly note?: string;
  /** Why the project accepts it, in `accepted.json`. */
  readonly reason?: string;
  readonly witness: unknown;
}

export interface Built {
  readonly database: LogicDatabase;
  /** Quotes the notes give that their sources do not hold. */
  readonly problems: readonly string[];
  readonly steps: readonly string[];
  /**
   * Claims that quote a document in words it no longer holds. The document
   * changed after they were read, so the model leaves them out, and nothing
   * fails: the documents are checked by running the programs they show.
   */
  readonly unsaid: readonly string[];
}

export interface Findings {
  readonly accepted: readonly Required<Omit<Finding, "note">>[];
  readonly fresh: readonly Finding[];
  readonly known: readonly Required<Omit<Finding, "reason">>[];
  readonly stale: readonly Finding[];
  readonly unread: readonly string[];
}

export type Scripts = Awaited<ReturnType<typeof skillScripts>>;

const SOURCE = /\.src\.json$/;

export const FINDINGS = {
  accepted: ["query", ["accepted", "?assumption", "?witness", "?reason"]],
  known: ["query", ["known", "?assumption", "?witness", "?note"]],
  fresh: ["query", ["fresh_finding", "?assumption", "?witness"]],
  stale: ["query", ["stale_finding", "?assumption", "?witness"]],
  unread: ["find", "?commit", ["silent", "?commit"]],
};

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, "utf8")) as unknown;

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const pruneStaleSteps = (
  steps: string,
  keep: ReadonlySet<string>
): readonly string[] => {
  const removed = [] as string[];
  for (const name of readdirSync(steps)) {
    if (name.endsWith(".json") && !SOURCE.test(name) && !keep.has(name)) {
      rmSync(join(steps, name), { force: true });
      removed.push(name);
    }
  }
  return removed;
};

const writeNoteSteps = (
  entries: readonly Entry[],
  root: string,
  scripts: Scripts,
  textOf: (source: string) => string | undefined,
  unsaid: ReadonlySet<string>,
  writtenSteps: Set<string>
) => {
  const problems = [] as string[];
  for (const name of readdirSync(join(root, "notes")).sort()) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const notes = readJson(join(root, "notes", name));
    const found = scripts.problemsOf(notes, textOf);
    problems.push(...found.map((problem) => `${name}: ${problem}`));
    if (found.length === 0) {
      writeHistoryFileAtomic(
        join(root, "steps", name),
        `${JSON.stringify(scripts.stepOf(notes))}\n`
      );
      writtenSteps.add(name);
    }
  }
  for (const entry of entries) {
    if (entry.path.startsWith("history/notes/")) {
      const claims = claimsOf(entry.path, entry.data as Notes).filter(
        (claim) => !unsaid.has(claim.id)
      );
      problems.push(
        ...scripts
          .problemsOf({ claims }, textOf)
          .map((problem) => `${entry.path}: ${problem}`)
      );
    }
  }
  return problems;
};

export const unsaidClaims = (
  entries: readonly Entry[],
  docs: ReadonlyMap<string, string>,
  problemsOf: Scripts["problemsOf"]
) => {
  const unsaid = new Set<string>();
  for (const entry of entries) {
    if (entry.path.startsWith("history/notes/")) {
      for (const claim of claimsOf(entry.path, entry.data as Notes)) {
        if (
          docs.has(claim.source) &&
          problemsOf({ claims: [claim] }, (id) => docs.get(id)).length > 0
        ) {
          unsaid.add(claim.id);
        }
      }
    }
  }
  return unsaid;
};

const docTexts = (repository: string) =>
  new Map(
    DOCS.map((doc) => [
      doc.id,
      readFileSync(join(repository, doc.path), "utf8"),
    ])
  );

const writeFindingsStep = (root: string) => {
  const listed = (name: string) =>
    existsSync(join(root, name))
      ? (readJson(join(root, name)) as Finding[])
      : [];
  const fact = (relation: string, finding: Finding, words: string) => [
    "fact",
    [
      relation,
      ["quote", finding.assumption],
      ["quote", finding.witness],
      ["quote", words],
    ],
  ];
  return writeHistoryFileAtomic(
    join(root, "steps", "30-findings.json"),
    `${JSON.stringify(["begin", ...listed("accepted.json").map((finding) => fact("accepted", finding, finding.reason ?? "")), ...listed("known.json").map((finding) => fact("known", finding, finding.note ?? "")), "findings"])}\n`
  );
};

const expandSteps = (
  repository: string,
  steps: string,
  scripts: Scripts,
  writtenSteps: Set<string>
) => {
  const helper = (name: string) =>
    (scripts.legacyUtcShims === undefined
      ? undefined
      : scripts.legacyUtcShims[name]) ??
    readJson(join(repository, SKILL, "assets", `${name}.json`));
  const helpers = {
    "utc-minutes": helper("utc-minutes"),
    "utc-text": helper("utc-text"),
  };
  for (const name of readdirSync(steps)) {
    if (SOURCE.test(name)) {
      const target = name.replace(SOURCE, ".json");
      writeHistoryFileAtomic(
        join(steps, target),
        `${JSON.stringify(scripts.expanded(readJson(join(steps, name)), helpers))}\n`
      );
      writtenSteps.add(target);
    }
  }
};

const runStepForm = (name: string, program: unknown, database: LogicDatabase) =>
  run(program as never, stdlib, { database }).pipe(
    Effect.mapError((error) => new Error(`steps/${name}: ${messageOf(error)}`))
  );

const splitStepProgram = (
  name: string,
  program: unknown,
  deferredInvariants: { readonly form: unknown; readonly name: string }[]
): unknown | undefined => {
  if (!(Array.isArray(program) && program[0] === "begin")) {
    return program;
  }
  const body = [] as unknown[];
  for (const form of program.slice(1)) {
    if (Array.isArray(form) && form[0] === "invariant") {
      deferredInvariants.push({ form, name });
    } else {
      body.push(form);
    }
  }
  return body.length > 0 ? ["begin", ...body] : undefined;
};

const runSteps = (
  steps: string,
  database: LogicDatabase,
  files: readonly string[]
) =>
  Effect.gen(function* () {
    const ran = [] as string[];
    const deferredInvariants = [] as {
      readonly form: unknown;
      readonly name: string;
    }[];
    for (const name of files) {
      const program = splitStepProgram(
        name,
        readJson(join(steps, name)),
        deferredInvariants
      );
      if (program !== undefined) {
        yield* runStepForm(name, program, database);
      }
      ran.push(name);
    }
    for (const __item1 of deferredInvariants) {
      const form = __item1.form;
      const name = __item1.name;
      yield* runStepForm(name, form, database);
    }
    return ran;
  });

export const buildModel = (
  repository: string = REPOSITORY,
  folder: string = RESEARCH
) =>
  Effect.gen(function* () {
    const root = join(repository, folder);
    const steps = join(root, "steps");
    mkdirSync(steps, { recursive: true });
    const scripts = yield* Effect.promise(() => skillScripts(repository));
    const entries = readEntries(repository, "history");
    const docs = docTexts(repository);
    const history = readHistory(repository, "history");
    const unsaid = unsaidClaims(entries, docs, scripts.problemsOf);
    writeCommitSources(repository, folder, (claim) => !unsaid.has(claim.id), {
      entries,
      history,
      skipNoteSourceFiles: true,
    });
    const head = history.commits[0];
    const observed = yield* writeObservations(
      repository,
      head === undefined ? 0 : publishedOf(head),
      folder
    );
    writeHistoryFileAtomic(
      join(steps, "00-core.json"),
      readFileSync(join(repository, SKILL, "assets", "core.json"), "utf8")
    );
    const inMemorySources = new Map<string, string>(docs);
    for (const entry of entries) {
      if (entry.path.startsWith("history/notes/")) {
        const text = notesText(entry.data as Notes);
        for (const claim of claimsOf(entry.path, entry.data as Notes)) {
          if (claim.source === claimSource(claim.id)) {
            inMemorySources.set(claim.source, text);
          }
        }
      }
    }
    const textOf = (source: string) => {
      const mem = inMemorySources.get(source);
      if (mem !== undefined) {
        return mem;
      }
      const file = join(root, "sources", `${source}.txt`);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    };
    const writtenSteps = new Set<string>([
      "00-core.json",
      "03-record.json",
      "30-findings.json",
    ]);
    const problems = [
      ...observed.problems,
      ...writeNoteSteps(entries, root, scripts, textOf, unsaid, writtenSteps),
    ];
    writeFindingsStep(root);
    expandSteps(repository, steps, scripts, writtenSteps);
    pruneStaleSteps(steps, writtenSteps);
    const database = new LogicDatabase();
    const ran = yield* runSteps(steps, database, [...writtenSteps].sort());
    const saved = yield* saveDatabase(database);
    writeHistoryFileAtomic(
      join(root, "model.json"),
      formatSnapshot(saved as unknown[])
    );
    return {
      database,
      problems,
      steps: ran,
      unsaid: [...unsaid].sort(),
    } satisfies Built;
  });

export const findingsOf = (database: LogicDatabase) =>
  run(FINDINGS as never, stdlib, { database }) as Effect.Effect<
    Findings,
    unknown
  >;

export const savedModel = (
  repository: string = REPOSITORY,
  folder: string = RESEARCH
) =>
  Effect.gen(function* () {
    const saved = join(repository, folder, "model.json");
    if (!existsSync(saved)) {
      return (yield* buildModel(repository, folder)).database;
    }
    const database = new LogicDatabase();
    yield* run(readJson(saved) as never, stdlib, { database });
    return database;
  });
