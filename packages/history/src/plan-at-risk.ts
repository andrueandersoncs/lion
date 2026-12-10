/**
 * At-risk standing probe discovery, active probe expectation resolution, standing constraint matching, and git-diff regression checking for bun run history plan and bun run history at-risk.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isPlainObject as isRecord } from "@lionlang/core/logic/terms";
import { Effect } from "effect";
import { ownEnvironment } from "./git.ts";
import {
  observe,
  type Probe,
  probeEnvironment,
  validateProbeFilePayload,
} from "./probes.ts";
import type { Notes } from "./record.ts";
import { readCommands } from "./repo.ts";
import { RESEARCH } from "./research.ts";

export interface PlanAssertion {
  readonly expected: boolean | string;
  readonly kind: "behavior" | "feature";
  readonly subject: string;
}

export interface LocatedProbe {
  readonly file: string;
  readonly probe: Probe;
}

export type AtRiskMode =
  | { readonly kind: "ref"; readonly ref: string }
  | { readonly kind: "staged" };

export const extractAssertions = (notes: Notes): readonly PlanAssertion[] => {
  const seen = new Set<string>();
  const out = [] as PlanAssertion[];
  const push = (assertion: PlanAssertion) => {
    const key = `${assertion.kind}:${assertion.subject}:${String(assertion.expected)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(assertion);
    }
  };
  for (const claim of notes.claims) {
    const says = claim.says;
    if (!isRecord(says)) {
      continue;
    }
    if (typeof says.behavior === "string" && typeof says.is === "string") {
      push({ expected: says.is, kind: "behavior", subject: says.behavior });
    }
    if (typeof says.feature === "string" && typeof says.present === "boolean") {
      push({ expected: says.present, kind: "feature", subject: says.feature });
    }
    if (
      typeof says.rule === "string" &&
      says.holds === true &&
      Array.isArray(says.predicts)
    ) {
      for (const pred of says.predicts) {
        if (
          isRecord(pred) &&
          typeof pred.behavior === "string" &&
          typeof pred.is === "string"
        ) {
          push({ expected: pred.is, kind: "behavior", subject: pred.behavior });
        }
      }
    }
  }
  return out;
};

export const planProbeKey = (probe: Probe): string =>
  "feature" in probe ? `feature:${probe.feature}` : `behavior:${probe.case}`;

const containsFormHead = (expr: unknown, head: string): boolean => {
  if (Array.isArray(expr)) {
    return (
      expr[0] === head || expr.some((item) => containsFormHead(item, head))
    );
  }
  if (isRecord(expr)) {
    return Object.values(expr).some((value) => containsFormHead(value, head));
  }
  return false;
};

const pathMatchesChanged = (probePath: string, changedFile: string): boolean =>
  probePath === "." ||
  changedFile === probePath ||
  changedFile.startsWith(`${probePath}/`);

export const findAtRiskProbesWith = (
  probes: readonly LocatedProbe[],
  changedFiles: readonly string[],
  pathsOf: (
    program: unknown,
    commands?: Readonly<Record<string, { readonly cwd?: string }>>,
    repository?: string
  ) => readonly string[],
  commands: Readonly<Record<string, { readonly cwd?: string }>> = {},
  repository?: string
): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  return probes.filter((__p0) => {
    const probe = __p0.probe;
    const paths = pathsOf(probe.program, commands, repository);
    return paths.some((probePath) =>
      changedFiles.some((changed) => pathMatchesChanged(probePath, changed))
    );
  });
};

export const findDirectAtRiskProbesWith = (
  probes: readonly LocatedProbe[],
  changedFiles: readonly string[],
  pathsOf: (
    program: unknown,
    commands?: Readonly<Record<string, { readonly cwd?: string }>>,
    repository?: string
  ) => readonly string[],
  excludeKeys?: ReadonlySet<string>,
  repository?: string
): readonly LocatedProbe[] => {
  if (changedFiles.length === 0) {
    return [];
  }
  const changedSet = new Set(changedFiles);
  const seen = new Set<string>();
  const out = [] as LocatedProbe[];
  for (const item of probes) {
    const key = planProbeKey(item.probe);
    if (
      seen.has(key) ||
      excludeKeys?.has(key) === true ||
      containsFormHead(item.probe.program, "repo/run")
    ) {
      continue;
    }
    const paths = pathsOf(item.probe.program, {}, repository);
    if (
      paths.some((probePath) => probePath !== "." && changedSet.has(probePath))
    ) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

const collectRetiredRuleNames = (
  notesList: readonly Notes[]
): ReadonlySet<string> => {
  const retired = new Set<string>();
  for (const notes of notesList) {
    for (const claim of notes.claims ?? []) {
      const says = claim.says;
      if (
        isRecord(says) &&
        typeof says.rule === "string" &&
        says.holds === false
      ) {
        retired.add(says.rule);
      }
    }
  }
  return retired;
};

const recordCandidate = (
  candidates: Map<string, (boolean | string)[]>,
  key: string,
  value: boolean | string
): void => {
  const list = candidates.get(key);
  if (list === undefined) {
    candidates.set(key, [value]);
  } else {
    list.push(value);
  }
};

const recordSuperseded = (
  superseded: Map<string, Set<boolean | string>>,
  key: string,
  oldValue: boolean | string
): void => {
  const set = superseded.get(key);
  if (set === undefined) {
    superseded.set(key, new Set([oldValue]));
  } else {
    set.add(oldValue);
  }
};

const collectClaimExpectations = (
  says: Record<string, unknown>,
  retiredRules: ReadonlySet<string>,
  candidates: Map<string, (boolean | string)[]>,
  superseded: Map<string, Set<boolean | string>>
): void => {
  if (typeof says.behavior === "string" && typeof says.is === "string") {
    const key = `behavior:${says.behavior}`;
    recordCandidate(candidates, key, says.is);
    if (typeof says.was === "string") {
      recordSuperseded(superseded, key, says.was);
    }
    return;
  }
  if (typeof says.feature === "string" && typeof says.present === "boolean") {
    const key = `feature:${says.feature}`;
    recordCandidate(candidates, key, says.present);
    if (says.present === false && typeof says.replaced_by === "string") {
      recordSuperseded(superseded, key, true);
    }
    return;
  }
  if (
    typeof says.rule === "string" &&
    says.holds === true &&
    !retiredRules.has(says.rule) &&
    Array.isArray(says.predicts)
  ) {
    for (const pred of says.predicts) {
      if (
        isRecord(pred) &&
        typeof pred.behavior === "string" &&
        typeof pred.is === "string"
      ) {
        recordCandidate(candidates, `behavior:${pred.behavior}`, pred.is);
      }
    }
  }
};

export const resolveActiveProbeExpectations = (
  notesList: readonly Notes[]
): ReadonlyMap<string, boolean | string> => {
  const retiredRules = collectRetiredRuleNames(notesList);
  const candidates = new Map<string, (boolean | string)[]>();
  const superseded = new Map<string, Set<boolean | string>>();
  for (const notes of notesList) {
    for (const claim of notes.claims ?? []) {
      if (isRecord(claim.says)) {
        collectClaimExpectations(
          claim.says,
          retiredRules,
          candidates,
          superseded
        );
      }
    }
  }
  const expected = new Map<string, boolean | string>();
  for (const __item7 of candidates) {
    const key = __item7[0];
    const values = __item7[1];
    const dropped = superseded.get(key);
    const active =
      dropped === undefined
        ? values
        : values.filter((value) => !dropped.has(value));
    const chosen = active.at(-1);
    if (chosen !== undefined) {
      expected.set(key, chosen);
    }
  }
  return expected;
};

export const evaluateLocatedAtRiskProbes = (
  repository: string,
  located: readonly LocatedProbe[],
  env: Record<string, unknown>,
  formatFailure: (
    key: string,
    file: string,
    expected: boolean | string,
    actual: unknown
  ) => string
): Effect.Effect<readonly string[], unknown> =>
  Effect.gen(function* () {
    if (located.length === 0) {
      return [];
    }
    const expectedMap = collectExpectedByProbeKey(repository);
    const errors = [] as string[];
    for (const __item9 of located) {
      const file = __item9.file;
      const probe = __item9.probe;
      const key = planProbeKey(probe);
      const expected = expectedMap.get(key);
      if (expected === undefined) {
        continue;
      }
      const obs = yield* observe(probe, env);
      const actual =
        "feature" in probe && isRecord(obs.says) && "present" in obs.says
          ? obs.says.present
          : obs.is;
      if (actual !== expected) {
        errors.push(formatFailure(key, file, expected, actual));
      }
    }
    return errors;
  });

export const readLocatedProbes = (
  repository: string
): readonly LocatedProbe[] => {
  const dir = join(repository, RESEARCH, "probes");
  if (!existsSync(dir)) {
    return [];
  }
  const out = [] as LocatedProbe[];
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const entries = validateProbeFilePayload(
      `${RESEARCH}/probes/${name}`,
      JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown
    );
    for (const probe of entries) {
      out.push({ file: `history/research/probes/${name}`, probe });
    }
  }
  return out;
};

const collectExpectedByProbeKey = (
  repository: string
): ReadonlyMap<string, boolean | string> => {
  const notesDir = join(repository, "history", "notes");
  if (!existsSync(notesDir)) {
    return new Map();
  }
  const notesList = readdirSync(notesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map(
      (name) => JSON.parse(readFileSync(join(notesDir, name), "utf8")) as Notes
    );
  return resolveActiveProbeExpectations(notesList);
};

export const parseAtRiskArgs = (args: readonly string[]): AtRiskMode =>
  args.includes("--staged")
    ? { kind: "staged" }
    : { kind: "ref", ref: args[0] ?? "HEAD" };

const runGitLines = (repository: string, args: readonly string[]): string[] => {
  const env =
    resolve(repository) === resolve(process.cwd())
      ? process.env
      : ownEnvironment();
  const res = spawnSync("git", args, {
    cwd: repository,
    encoding: "utf8",
    env,
  });
  return res.status === 0
    ? res.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : [];
};

export const gitChangedForMode = (
  repository: string,
  mode: AtRiskMode
): readonly string[] => {
  if (mode.kind === "staged") {
    return [
      ...new Set(
        runGitLines(repository, [
          "diff",
          "--cached",
          "--name-only",
          "--diff-filter=ACMR",
        ])
      ),
    ].sort();
  }
  return [
    ...new Set([
      ...runGitLines(repository, ["diff", "--name-only", mode.ref]),
      ...runGitLines(repository, ["diff", "--cached", "--name-only"]),
      ...runGitLines(repository, [
        "ls-files",
        "--others",
        "--exclude-standard",
      ]),
    ]),
  ].sort();
};

const normalizeAtRiskMode = (refOrMode: string | AtRiskMode): AtRiskMode =>
  typeof refOrMode === "string" ? { kind: "ref", ref: refOrMode } : refOrMode;

export const formatAtRiskMismatch =
  (prefix: string, suffix: string) =>
  (key: string, file: string, expected: unknown, actual: unknown) =>
    `${prefix}${key} (${file}): expected ${String(expected)}, got ${String(actual)}${suffix}`;

const evaluateAtRiskProbes = (
  repository: string,
  atRisk: readonly LocatedProbe[]
): Effect.Effect<readonly string[], unknown> =>
  evaluateLocatedAtRiskProbes(
    repository,
    atRisk,
    probeEnvironment(repository),
    formatAtRiskMismatch("[AT-RISK FAIL] ", "")
  );

export const checkAtRiskProbesWith = (
  repository: string,
  pathsOf: (
    program: unknown,
    commands?: Readonly<Record<string, { readonly cwd?: string }>>,
    repository?: string
  ) => readonly string[],
  refOrMode: string | AtRiskMode = "HEAD"
): Effect.Effect<{ readonly ok: boolean; readonly text: string }, unknown> =>
  Effect.gen(function* () {
    const mode = normalizeAtRiskMode(refOrMode);
    const scopeLabel =
      mode.kind === "staged"
        ? "staged files"
        : `files changed since ${mode.ref}`;
    const changed = gitChangedForMode(repository, mode);
    if (changed.length === 0) {
      return { ok: true, text: `No ${scopeLabel}; 0 at-risk probes to check.` };
    }
    const commands = readCommands(repository, RESEARCH);
    const atRisk = findAtRiskProbesWith(
      readLocatedProbes(repository),
      changed,
      pathsOf,
      commands,
      repository
    );
    if (atRisk.length === 0) {
      return {
        ok: true,
        text: `${changed.length} ${scopeLabel}; 0 existing repo probes reference them.`,
      };
    }
    const failures = yield* evaluateAtRiskProbes(repository, atRisk);
    if (failures.length === 0) {
      return {
        ok: true,
        text: `At-risk probe preflight PASSED (${atRisk.length} probe(s) reading ${changed.length} changed file(s) still hold).`,
      };
    }
    return {
      ok: false,
      text: [
        ...failures,
        `At-risk probe preflight FAILED (${failures.length} of ${atRisk.length} probe(s) regressed; update moved file paths or fix the regression).`,
      ].join("\n"),
    };
  });
