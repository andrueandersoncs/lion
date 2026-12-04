/**
 * What Lion does now, as evidence for the research model: each probe in
 * `history/research/probes.json` is a Lion program for one behavior case,
 * written so that its value is the word for what Lion does, such as "fit" or
 * "error". Running the probes saves each program and what it gave as a
 * source, and writes the notes that record them as claims of the publisher
 * "Lion at HEAD". A probe that fails is the behavior "error", quoted by its
 * message.
 *
 * A probe's program is also given the functions of `repo.ts`, so it can say
 * what the repository holds and what a declared command gives: a decision
 * that asserts how the project is set up is checked like one that asserts
 * how Lion evaluates.
 *
 * A probe answers one question, as a claim does. A probe of a behavior
 * names its `case` and gives the word for it. A probe of a feature names the
 * `feature` and gives true when it is there and false when it is not; one
 * that fails, or gives anything else, has answered nothing, and the build
 * reports it.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { over } from "@lionlang/core/modules/lib/shared";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas/evaluation";
import { Cause, Effect, Exit, Schema } from "effect";
import {
  type CachedProbeEntry,
  isHistoryCacheDisabled,
  probeFingerprint,
  readProbeCache,
  shouldCacheProbeObservation,
  writeProbeCache,
} from "./cache.ts";
import { ownEnvironment } from "./git.ts";
import { readCommands, repositoryFunctions } from "./repo.ts";
import { RESEARCH } from "./research.ts";

/** Who stands behind what a probe shows. */
export const RUNNER = "Lion at HEAD";

/** A probe of a behavior: its program's value is the word for the behavior. */
export interface BehaviorProbe {
  readonly area: string;
  /** The behavior case it answers, as the research's claims name it. */
  readonly case: string;
  readonly program: unknown;
}

/** A probe of a feature: its program gives true when the feature is there. */
export interface FeatureProbe {
  /** The feature it answers for, as the research's claims name it. */
  readonly feature: string;
  /** The feature's kind, as the frame lists them. */
  readonly kind: string;
  readonly program: unknown;
}

export type Probe = BehaviorProbe | FeatureProbe;

const isFeature = (probe: Probe): probe is FeatureProbe => "feature" in probe;

/** What a probe says, in the words of a claim. */
export type Said =
  | { readonly area: string; readonly behavior: string; readonly is: string }
  | {
      readonly feature: string;
      readonly kind: string;
      readonly present: boolean;
    };

/** What a probe gave: the word for its value, and the line that shows it. */
export interface Observation {
  /** The word for the value, or "error" when the program failed. */
  readonly is: string;
  readonly line: string;
  readonly probe: Probe;
  /** What it says, or nothing when a feature's probe gave no true or false. */
  readonly says: Said | undefined;
}

const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";

/** The word a value gives: itself when it is a word, else its JSON. */
const wordOf = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value);

/**
 * What a probe's program can call: the library, the repository's functions,
 * and `["lion/special-form?", name]`, which says whether Lion has a special
 * form of that name, since a special form is not a value a program can ask
 * about.
 */
export const probeEnvironment = (
  repository: string,
  folder: string = RESEARCH
) => ({
  ...stdlib,
  ...repositoryFunctions(repository, readCommands(repository, folder)),
  "lion/special-form?": over([Schema.String], (name) =>
    (SPECIAL_FORM_NAMES as readonly string[]).includes(name)
  ),
});

/** What the probe says, given the value of its program, or that it failed. */
const saidBy = (probe: Probe, is: string, value: unknown): Said | undefined => {
  if (!isFeature(probe)) {
    return { area: probe.area, behavior: probe.case, is };
  }
  return typeof value === "boolean"
    ? { feature: probe.feature, kind: probe.kind, present: value }
    : undefined;
};

/**
 * Runs one probe in a fresh database, with the library alone unless it is
 * given the environment of a repository.
 */
export const observe = (
  probe: Probe,
  environment: Record<string, unknown> = stdlib
): Effect.Effect<Observation> =>
  Effect.suspend(() =>
    run(probe.program as never, environment as never, {
      database: new LogicDatabase(),
    })
  ).pipe(
    Effect.exit,
    Effect.map((exit) => {
      if (Exit.isSuccess(exit)) {
        const is = wordOf(exit.value);
        return {
          is,
          line: `result: ${JSON.stringify(exit.value)}`,
          probe,
          says: saidBy(probe, is, exit.value),
        };
      }
      const error = Cause.squash(exit.cause);
      const message = firstLine(
        error instanceof Error ? error.message : String(error)
      );
      return {
        is: "error",
        line: `error: ${message}`,
        probe,
        says: saidBy(probe, "error", undefined),
      };
    })
  );

/** What a probe answers for, as its source says it. */
const subjectOf = (probe: Probe) =>
  isFeature(probe) ? `the feature ${probe.feature}` : probe.case;

/**
 * A probe's source id: "run-" and its case, or "run-feature-" and its
 * feature, with every character a file name cannot hold written as its code.
 */
export const runId = (probe: Probe) =>
  isFeature(probe)
    ? `run-feature-${probe.feature.replace(
        /[^A-Za-z0-9.-]/g,
        (character) => `_${character.charCodeAt(0).toString(16)}`
      )}`
    : `run-${probe.case}`;

/**
 * Validates that a parsed probe file payload is a top-level JSON array of valid
 * behavior or feature probe objects, failing loudly with actionable hints
 * instead of silently dropping malformed files.
 */
export const validateProbeFilePayload = (
  filePath: string,
  parsed: unknown
): Probe[] => {
  if (!Array.isArray(parsed)) {
    const foundDesc =
      parsed !== null && typeof parsed === "object"
        ? `object with keys [${Object.keys(parsed as Record<string, unknown>)
            .map((k) => JSON.stringify(k))
            .join(", ")}] — unwrap to a top-level JSON array [...]`
        : typeof parsed;
    throw new Error(
      `${filePath}: probe file must be a top-level JSON array [...] (found ${foundDesc}). Expected entries like {"area": "<Area>", "case": "<word>", "program": [...]} or {"feature": "<word>", "kind": "<FeatureKind>", "program": [...]}; scaffold a valid note + probe pair with \`bun run history new-note <topic>\`.`
    );
  }
  const validated: Probe[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(
        `${filePath}[${i}]: expected a probe object, got ${Array.isArray(entry) ? "array" : typeof entry}.`
      );
    }
    const rec = entry as Record<string, unknown>;
    if (!("program" in rec)) {
      throw new Error(
        `${filePath}[${i}]: probe entry is missing required "program" field.`
      );
    }
    const isBehavior =
      typeof rec.case === "string" &&
      rec.case.length > 0 &&
      typeof rec.area === "string" &&
      rec.area.length > 0;
    const isFeat =
      typeof rec.feature === "string" &&
      rec.feature.length > 0 &&
      typeof rec.kind === "string" &&
      rec.kind.length > 0;
    if (!(isBehavior || isFeat)) {
      throw new Error(
        `${filePath}[${i}]: probe entry must specify either {"area", "case", "program"} (behavior probe) or {"feature", "kind", "program"} (feature probe).`
      );
    }
    validated.push(entry as Probe);
  }
  return validated;
};

/**
 * Reads all probes from `probes/*.json` under `folder` (in sorted filename
 * order), plus a legacy monolithic `probes.json` when present.
 */
export const readProbes = (
  repository: string,
  folder: string = RESEARCH
): Probe[] => {
  const probes: Probe[] = [];
  const dir = join(repository, folder, "probes");
  if (existsSync(dir)) {
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    for (const name of files) {
      const fullPath = join(dir, name);
      const parsed = JSON.parse(readFileSync(fullPath, "utf8")) as unknown;
      probes.push(
        ...validateProbeFilePayload(`${folder}/probes/${name}`, parsed)
      );
    }
  }
  const single = join(repository, folder, "probes.json");
  if (existsSync(single)) {
    const parsed = JSON.parse(readFileSync(single, "utf8")) as unknown;
    probes.push(...validateProbeFilePayload(`${folder}/probes.json`, parsed));
  }
  return probes;
};

/** Stable unique key for a probe: `feature:<name>` or `case:<name>`. */
export const probeKey = (probe: Probe): string =>
  isFeature(probe) ? `feature:${probe.feature}` : `case:${probe.case}`;

/** Per-area filename under `history/research/probes/` for a probe. */
export const probeAreaFile = (probe: Probe): string =>
  isFeature(probe) ? "features.json" : `${probe.area || "misc"}.json`;

/**
 * Purely merges incoming probes (both `case:` and `feature:`) into per-area
 * probe files: adds missing probes to their area file and updates existing
 * probes whose definition changed relative to `baseByKey` (or unconditionally
 * when `baseByKey` is omitted).
 */
export const mergeProbeSets = (
  existingByFile: ReadonlyMap<string, readonly Probe[]>,
  incoming: readonly Probe[],
  baseByKey?: ReadonlyMap<string, Probe>
): {
  readonly added: number;
  readonly files: Map<string, Probe[]>;
  readonly updated: number;
} => {
  const files = new Map<string, Probe[]>();
  const existingKeys = new Set<string>();
  for (const [file, list] of existingByFile) {
    files.set(file, [...list]);
    for (const probe of list) {
      existingKeys.add(probeKey(probe));
    }
  }
  const incomingUpdates = new Map<string, Probe>();
  const incomingAdditions: Probe[] = [];
  for (const probe of incoming) {
    const key = probeKey(probe);
    if (!existingKeys.has(key)) {
      incomingAdditions.push(probe);
      existingKeys.add(key);
    } else if (
      baseByKey === undefined ||
      JSON.stringify(baseByKey.get(key)) !== JSON.stringify(probe)
    ) {
      incomingUpdates.set(key, probe);
    }
  }
  let updated = 0;
  for (const [file, list] of files) {
    files.set(
      file,
      list.map((probe) => {
        const replacement = incomingUpdates.get(probeKey(probe));
        if (
          replacement !== undefined &&
          JSON.stringify(replacement) !== JSON.stringify(probe)
        ) {
          updated += 1;
          return replacement;
        }
        return probe;
      })
    );
  }
  let added = 0;
  for (const probe of incomingAdditions) {
    const file = probeAreaFile(probe);
    const list = files.get(file) ?? [];
    list.push(probe);
    files.set(file, list);
    added += 1;
  }
  return { added, files, updated };
};

const readGitJsonProbes = (
  repository: string,
  ref: string,
  relPath: string
): Probe[] | undefined => {
  const ran = spawnSync("git", ["show", `${ref}:${relPath}`], {
    cwd: repository,
    encoding: "utf8",
    env: ownEnvironment(),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (ran.status !== 0) {
    return undefined;
  }
  const parsed = JSON.parse(ran.stdout) as unknown;
  return Array.isArray(parsed) ? (parsed as Probe[]) : undefined;
};

/**
 * Merges legacy monolithic `history/research/probes.json` from git `ref` into
 * per-area `history/research/probes/*.json` files, optionally comparing against
 * `baseRef` (defaults to `git merge-base HEAD <ref>`) so only probes added or
 * modified on `ref` overwrite local entries.
 */
export const mergeProbesFromRef = (
  repository: string,
  ref: string,
  baseRef?: string,
  folder: string = RESEARCH
): { readonly added: number; readonly updated: number } => {
  const relLegacy = `${folder}/probes.json`;
  const incoming = readGitJsonProbes(repository, ref, relLegacy);
  if (incoming === undefined) {
    return { added: 0, updated: 0 };
  }
  const mergeBase =
    baseRef ??
    spawnSync("git", ["merge-base", "HEAD", ref], {
      cwd: repository,
      encoding: "utf8",
      env: ownEnvironment(),
    }).stdout.trim();
  const baseProbes =
    mergeBase.length > 0
      ? readGitJsonProbes(repository, mergeBase, relLegacy)
      : undefined;
  const baseByKey =
    baseProbes === undefined
      ? undefined
      : new Map(baseProbes.map((p) => [probeKey(p), p] as const));

  const dir = join(repository, folder, "probes");
  mkdirSync(dir, { recursive: true });
  const existingByFile = new Map<string, readonly Probe[]>();
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown;
    existingByFile.set(
      name,
      validateProbeFilePayload(`${folder}/probes/${name}`, parsed)
    );
  }
  const merged = mergeProbeSets(existingByFile, incoming, baseByKey);
  for (const [file, list] of merged.files) {
    writeFileSync(join(dir, file), `${JSON.stringify(list, null, 2)}\n`);
  }
  return { added: merged.added, updated: merged.updated };
};

/** Bounded concurrency for evaluating history probes in parallel. */
export const probeConcurrency = (): number =>
  Math.max(1, Math.min(4, cpus().length));

/** Writes `content` to `file` only when missing or different, avoiding redundant disk writes. */
export const writeIfChanged = (file: string, content: string): boolean => {
  if (existsSync(file) && readFileSync(file, "utf8") === content) {
    return false;
  }
  writeFileSync(file, content);
  return true;
};

/**
 * Runs every probe, writes `sources/run-<case>.txt` for each, and writes
 * `notes/20-runs.json`. `published` dates the observations, as the research
 * sources date by. Gives the observations, and what is wrong with the
 * probes: a question two probes answer, and a feature's probe that gave no
 * true or false. Such a probe says nothing in the notes.
 */
export const writeObservations = (
  repository: string,
  published: number,
  folder: string = RESEARCH
) =>
  Effect.gen(function* () {
    const listed = readProbes(repository, folder);
    const problems: string[] = [];
    const ids = new Set<string>();
    const probes = listed.filter((probe) => {
      const fresh = !ids.has(runId(probe));
      if (!fresh) {
        problems.push(
          `probes.json: more than one probe answers for ${subjectOf(probe)}.`
        );
      }
      ids.add(runId(probe));
      return fresh;
    });
    const environment = probeEnvironment(repository, folder);
    const useCache = !isHistoryCacheDisabled();
    const priorCache = useCache ? readProbeCache(repository, folder) : {};
    const nextCache: Record<string, CachedProbeEntry> = {};
    const hashMemo = new Map<string, string>();
    const observations = yield* Effect.forEach(
      probes,
      (probe) => {
        const id = runId(probe);
        const fingerprint = useCache
          ? probeFingerprint(repository, probe, hashMemo)
          : undefined;
        const hit = fingerprint === undefined ? undefined : priorCache[id];
        if (
          hit !== undefined &&
          hit.fingerprint === fingerprint &&
          shouldCacheProbeObservation(hit)
        ) {
          nextCache[id] = hit;
          return Effect.succeed<Observation>({
            is: hit.is,
            line: hit.line,
            probe,
            says: hit.says,
          });
        }
        return observe(probe, environment).pipe(
          Effect.tap((observation) =>
            Effect.sync(() => {
              if (
                fingerprint !== undefined &&
                shouldCacheProbeObservation(observation)
              ) {
                nextCache[id] = {
                  fingerprint,
                  is: observation.is,
                  line: observation.line,
                  says: observation.says,
                };
              }
            })
          )
        );
      },
      { concurrency: probeConcurrency() }
    );
    if (useCache) {
      writeProbeCache(repository, nextCache, folder);
    }
    for (const { line, probe, says } of observations) {
      writeIfChanged(
        join(repository, folder, "sources", `${runId(probe)}.txt`),
        `A probe of ${subjectOf(probe)}, run on Lion at HEAD.\nprogram: ${JSON.stringify(probe.program)}\n${line}\n`
      );
      if (says === undefined) {
        problems.push(
          `probes.json: the probe of ${subjectOf(probe)} gave neither true nor false (${line}).`
        );
      }
    }
    const said = observations.flatMap(({ line, probe, says }) =>
      says === undefined ? [] : [{ line, probe, says }]
    );
    const notes = {
      claims: said.map(({ line, probe, says }) => ({
        id: `${runId(probe)}-1`,
        quote: line,
        says,
        source: runId(probe),
      })),
      sources: said.map(({ probe }) => ({
        id: runId(probe),
        kind: "primary",
        published,
        publisher: RUNNER,
        title: isFeature(probe)
          ? `What the repository holds now: ${probe.feature}`
          : `What Lion does now: ${probe.case}`,
        url: "",
      })),
    };
    writeFileSync(
      join(repository, folder, "notes", "20-runs.json"),
      `${JSON.stringify(notes, null, 2)}\n`
    );
    return { observations, problems };
  });

export const AREA_ALIAS_HINTS: Readonly<Record<string, string>> = {
  agent: "ai",
  compiler: "metrics",
  core: "evaluation",
  examples: "packages",
  extract: "metrics",
  history: "record",
  mcp: "cli",
  policy: "metrics",
  repl: "editor",
  "site-runtime": "site",
  specs: "metrics",
  storage: "logic",
  "typesafe-ai": "ai",
  ui: "editor",
};

export const suggestPlanArea = (
  raw: string,
  allowedAreas: readonly string[]
): string | undefined => {
  const trimmed = raw.trim().toLowerCase();
  const alias = AREA_ALIAS_HINTS[trimmed];
  if (alias !== undefined && allowedAreas.includes(alias)) {
    return alias;
  }
  return allowedAreas.find(
    (candidate) =>
      candidate.startsWith(trimmed) ||
      (trimmed.length >= 3 && candidate.includes(trimmed))
  );
};
