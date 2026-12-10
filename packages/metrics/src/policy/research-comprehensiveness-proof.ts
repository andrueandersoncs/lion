/**
 * Modular policy extension enforcing that research/steps/01-frame.{src.,}json declares comprehensiveness_proof(4) and incomplete_comprehensiveness(3), every registered comprehensiveness_proof points to a valid Lion proof program (proof/prove + proof/valid? + counterfactual assuming) with covered >= universe > 0, and every research run added at or after 20261205-094500 ships a verified Lion proof of comprehensiveness, and that each proof still holds, proved in Lion, against research/universes/<run>.json: a universe built without seeing the proof (disk-derived via read-only repo/files and repo/json that cannot read research/probes/ or research/steps/), whose every item the probe's accounted(kind, id) relation must cover; runs framed at or after 20261209-200000 must ship one.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { over } from "@lionlang/core/modules/lib/shared";
import { Effect, Schema } from "effect";
import type { PolicyExtensionSpec } from "./types.ts";

export interface ComprehensivenessProofRecord {
  readonly covered: number;
  readonly probePath: string;
  readonly run: string;
  readonly stepFile: string;
  readonly universe: number;
}

export interface ComprehensivenessIssue {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

export interface UniverseGap {
  readonly missing: readonly string[];
  readonly proved: boolean;
}

const RESEARCH_STEPS_REL = "research/steps";

const FRAME_FILES = [
  "research/steps/01-frame.src.json",
  "research/steps/01-frame.json",
] as const;

const MANDATE_STEP_CUTOFF = "20261205-094500";

const UNIVERSE_STEP_CUTOFF = "20261209-200000";

const UNIVERSES_REL = "research/universes";

const UNIVERSE_UNREADABLE = ["research/probes", "research/steps"] as const;

/** Returns true iff universe > 0 and covered >= universe. */
export const isValidComprehensivenessCounts = (
  universe: number,
  covered: number
): boolean => universe > 0 && covered >= universe;

const stepAtOrAfter = (stepFile: string, cutoff: string): boolean => {
  const prefix = stepFile.slice(0, 15);
  return (
    stepFile.indexOf("-") !== -1 &&
    /^\d{8}-\d{6}$/.test(prefix) &&
    prefix >= cutoff
  );
};

/** Returns true iff a timestamp-slug research step filename was introduced on or after the comprehensiveness mandate cutoff (20261205-094500). */
export const stepRequiresComprehensivenessProof = (stepFile: string): boolean =>
  stepAtOrAfter(stepFile, MANDATE_STEP_CUTOFF);

const findFrameRelationArity = (program: unknown, relName: string): number => {
  if (!Array.isArray(program)) {
    return 0;
  }
  for (const form of program) {
    if (
      Array.isArray(form) &&
      form[0] === "relation" &&
      form[1] === relName &&
      Array.isArray(form[2])
    ) {
      return form[2].length;
    }
  }
  return 0;
};

const unquoted = (value: unknown): unknown =>
  Array.isArray(value) && value[0] === "quote" ? value[1] : value;

const scanStepFacts = (
  stepFile: string,
  program: unknown,
  proofs: Map<string, ComprehensivenessProofRecord>,
  mandatedRuns: Set<string>
): void => {
  if (!Array.isArray(program)) {
    return;
  }
  const isMandated = stepRequiresComprehensivenessProof(stepFile);
  for (const form of program) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const rawAtom of form.slice(1)) {
      if (!Array.isArray(rawAtom)) {
        continue;
      }
      const atom = rawAtom.map(unquoted);
      if (
        isMandated &&
        atom[0] === "weighed_in" &&
        typeof atom[2] === "string"
      ) {
        mandatedRuns.add(atom[2]);
      }
      if (
        atom[0] === "comprehensiveness_proof" &&
        typeof atom[1] === "string" &&
        typeof atom[2] === "number" &&
        typeof atom[3] === "number" &&
        typeof atom[4] === "string"
      ) {
        proofs.set(atom[1], {
          covered: atom[3],
          probePath: atom[4],
          run: atom[1],
          stepFile,
          universe: atom[2],
        });
      }
    }
  }
};

/** Validates that a registered comprehensiveness proof path exists inside research/probes/ and contains proof/prove, proof/valid?, and counterfactual assuming checks. */
export const validateComprehensivenessProbeFile = (
  repoRoot: string,
  record: ComprehensivenessProofRecord
): string | undefined => {
  if (!isValidComprehensivenessCounts(record.universe, record.covered)) {
    return `invalid coverage counts covered=${record.covered} universe=${record.universe}`;
  }
  if (
    !(
      record.probePath.startsWith("research/probes/") &&
      record.probePath.endsWith(".json")
    ) ||
    record.probePath.includes("..")
  ) {
    return `probe path must live under research/probes/*.json, got ${record.probePath}`;
  }
  const fullPath = join(repoRoot, record.probePath);
  if (!existsSync(fullPath)) {
    return `missing Lion comprehensiveness proof file ${record.probePath}`;
  }
  const raw = readFileSync(fullPath, "utf8");
  if (!raw.includes('"proof/prove"')) {
    return "comprehensiveness proof must include proof/prove obligations";
  }
  if (!raw.includes('"proof/valid?"')) {
    return "comprehensiveness proof must verify obligations with proof/valid?";
  }
  if (!raw.includes('"assuming"')) {
    return "comprehensiveness proof must include a counterfactual assuming omission check";
  }
  return undefined;
};

/** True iff an independent universe may read this repository-relative path: not absolute, no `..`, no node_modules or .git segment, and nothing under research/probes/ or research/steps/, so the universe cannot see the proof it judges. */
export const isUniverseReadable = (path: string): boolean => {
  const segs = path.split("/");
  return !(
    path.startsWith("/") ||
    segs.some((s) => s === ".." || s === "node_modules" || s === ".git") ||
    UNIVERSE_UNREADABLE.some((d) => path === d || path.startsWith(`${d}/`))
  );
};

const universeReadablePath = (path: string): string => {
  const clean = path.replace(/^\.\//, "");
  if (!isUniverseReadable(clean)) {
    throw new Error(`an independent universe may not read ${path}`);
  }
  return clean;
};

const listUniverseFiles = (
  repoRoot: string,
  path: string
): readonly string[] => {
  const rel = universeReadablePath(path);
  const full = join(repoRoot, rel);
  if (!existsSync(full)) {
    return [];
  }
  if (statSync(full).isFile()) {
    return [rel];
  }
  return (readdirSync(full, { recursive: true }) as string[])
    .map((f) => join(rel, f))
    .filter(
      (f) => isUniverseReadable(f) && statSync(join(repoRoot, f)).isFile()
    )
    .sort();
};

/** stdlib plus read-only repo/files and repo/json confined by universeReadablePath. */
const universeEnvironment = (repoRoot: string): Record<string, unknown> => ({
  ...stdlib,
  "repo/files": over([Schema.String], (path) =>
    listUniverseFiles(repoRoot, path)
  ),
  "repo/json": over(
    [Schema.String],
    (path) =>
      JSON.parse(
        readFileSync(join(repoRoot, universeReadablePath(path)), "utf8")
      ) as unknown
  ),
});

/** Reads an evaluated universe, a record of kind -> list of string ids, as [kind, id] pairs; anything else gives none. */
export const universeItemPairs = (
  value: unknown
): readonly (readonly [string, string])[] => {
  const pairs = [] as [string, string][];
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return pairs;
  }
  for (const entry of Object.entries(value as Record<string, unknown>)) {
    const kind = entry[0];
    const ids = entry[1];
    if (!Array.isArray(ids)) {
      return [];
    }
    for (const id of ids) {
      if (typeof id !== "string") {
        return [];
      }
      pairs.push([kind, id]);
    }
  }
  return pairs;
};

/** Runs a comprehensiveness probe, adds the independent universe as independent_item(kind, id) facts, and proves in Lion (proof/prove + proof/valid?) that the probe's accounted(kind, id) covers every one; returns the proof's verdict and the items it leaves out. */
export const independentUniverseGap = (
  probeProgram: unknown,
  items: readonly (readonly [string, string])[]
): UniverseGap => {
  const db = new LogicDatabase();
  Effect.runSync(run(probeProgram as never, stdlib, { database: db }));
  if (!db.relations.has("accounted")) {
    throw new Error(
      "the probe declares no accounted(kind, id) relation saying which items it accounts for"
    );
  }
  const check = [
    "begin",
    ["relation", "independent_item", ["kind", "id"]],
    ["relation", "independent_unaccounted", ["kind", "id"]],
    [
      "rule",
      ["independent_unaccounted", "?k", "?i"],
      ["independent_item", "?k", "?i"],
      ["not", ["accounted", "?k", "?i"]],
    ],
    [
      "fact",
      ...items.map((pair) => [
        "independent_item",
        ["quote", pair[0]],
        ["quote", pair[1]],
      ]),
    ],
    {
      missing: [
        "find",
        { id: "?i", kind: "?k" },
        ["independent_unaccounted", "?k", "?i"],
      ],
      proved: [
        "proof/valid?",
        ["proof/prove", ["not", ["independent_unaccounted", "?k", "?i"]]],
      ],
    },
  ];
  const out = Effect.runSync(run(check as never, stdlib, { database: db })) as {
    readonly missing: readonly { readonly id: string; readonly kind: string }[];
    readonly proved: boolean;
  };
  return {
    missing: out.missing.map((m) => `${m.kind}:${m.id}`),
    proved: out.proved,
  };
};

/** Returns why a registered proof does not count against its independent universe research/universes/<run>.json, or undefined; a run framed before the universe cutoff without one is not judged. */
export const checkProofAgainstIndependentUniverse = (
  repoRoot: string,
  record: ComprehensivenessProofRecord
): string | undefined => {
  const universePath = `${UNIVERSES_REL}/${record.run}.json`;
  if (!existsSync(join(repoRoot, universePath))) {
    return stepAtOrAfter(record.stepFile, UNIVERSE_STEP_CUTOFF)
      ? `missing independent universe ${universePath} (build it without the proof: from disk with repo/files/repo/json, or by an agent given only the question)`
      : undefined;
  }
  try {
    const env = universeEnvironment(repoRoot);
    const value = Effect.runSync(
      run(
        Effect.runSync(
          readJson(readFileSync(join(repoRoot, universePath), "utf8"))
        ) as never,
        env as never,
        { database: new LogicDatabase() }
      )
    );
    const items = universeItemPairs(value);
    if (items.length === 0) {
      return `${universePath} must evaluate to a non-empty record of kind -> list of string ids`;
    }
    const gap = independentUniverseGap(
      Effect.runSync(
        readJson(readFileSync(join(repoRoot, record.probePath), "utf8"))
      ),
      items
    );
    if (!gap.proved) {
      return `proof does not hold against independent universe ${universePath}: accounted(kind, id) leaves out ${(gap.missing.slice(0, 8)).join(", ")}`;
    }
  } catch (err) {
    return `independent universe check failed for ${universePath}: ${(String(err).split("\n")).at(0)}`;
  }
  return undefined;
};

/** Collects research_comp_frame_relation and research_comp_issue Lion fact atoms for the repository. */
export const collectResearchComprehensivenessProofAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rel of FRAME_FILES) {
    const full = join(repoRoot, rel);
    if (existsSync(full)) {
      const parsed = JSON.parse(readFileSync(full, "utf8"));
      const cpArity = findFrameRelationArity(parsed, "comprehensiveness_proof");
      const icArity = findFrameRelationArity(
        parsed,
        "incomplete_comprehensiveness"
      );
      atoms.push([
        "research_comp_frame_relation",
        ["quote", rel],
        ["quote", "comprehensiveness_proof"],
        cpArity === 4 ? 4 : 0,
      ]);
      atoms.push([
        "research_comp_frame_relation",
        ["quote", rel],
        ["quote", "incomplete_comprehensiveness"],
        icArity === 3 ? 3 : 0,
      ]);
    }
  }
  const stepsDir = join(repoRoot, RESEARCH_STEPS_REL);
  if (!existsSync(stepsDir)) {
    return atoms;
  }
  const proofs = new Map<string, ComprehensivenessProofRecord>();
  const mandatedRuns = new Set<string>();
  const stepFiles = readdirSync(stepsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (const sf of stepFiles) {
    const parsed = JSON.parse(readFileSync(join(stepsDir, sf), "utf8"));
    scanStepFacts(sf, parsed, proofs, mandatedRuns);
  }
  for (const run of Array.from(mandatedRuns).sort()) {
    if (!proofs.has(run)) {
      atoms.push([
        "research_comp_issue",
        ["quote", "missing-proof"],
        ["quote", run],
        [
          "quote",
          "no comprehensiveness_proof fact registered for research run",
        ],
      ]);
    }
  }
  for (const rec of Array.from(proofs.values())) {
    const err =
      validateComprehensivenessProbeFile(repoRoot, rec) ??
      checkProofAgainstIndependentUniverse(repoRoot, rec);
    if (err !== undefined) {
      atoms.push([
        "research_comp_issue",
        ["quote", "invalid-proof"],
        ["quote", rec.run],
        ["quote", err],
      ]);
    }
  }
  return atoms;
};

export const researchComprehensivenessProofExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) =>
    collectResearchComprehensivenessProofAtoms(repoRoot),
  name: "research-comprehensiveness-proof",
};
