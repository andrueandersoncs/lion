// Generated from specs/metrics/policy-research-live-probes.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension guarding research/probes/capabilities/*.json, research/steps/01-frame.{src.,}json, and zero unresolved static Lion probes contradictions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface LiveProbeIssue {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

export interface ProbeContradictionTie {
  readonly feature: string;
  readonly published: string;
}

interface ScannedProbeClaim {
  readonly feature: string;
  readonly has: boolean;
  readonly source: string;
}

interface ProbeInspectionContext {
  readonly coveredFeatures: Set<string>;
  readonly issues: LiveProbeIssue[];
  readonly knownFeatures: ReadonlySet<string>;
  readonly runsDir: string;
  readonly seenFeatures: Map<string, string>;
  readonly seenIds: Map<string, string>;
}

const CAPABILITIES_DIR_REL = "research/probes/capabilities";

const RESEARCH_STEPS_REL = "research/steps";

const RESEARCH_RUNS_REL = "research/runs";

const FRAME_FILES = ["research/steps/01-frame.src.json", "research/steps/01-frame.json"] as const;

const FORBIDDEN_PROBE_OPS = new Set(["repo/run"]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  (((typeof v) === "object") && (v !== null)) && !(Array.isArray(v));

const unwrapQuote = (v: unknown): unknown =>
  (Array.isArray(v) && (v[0] === "quote")) && (v.length === 2) ? v[1] : v;

const findForbiddenOps = (expr: unknown, out: Set<string>): void => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if (((typeof head) === "string") && FORBIDDEN_PROBE_OPS.has(head)) {
    out.add(head);
  }
  for (let i = 1; i < expr.length; i += 1) {
    findForbiddenOps(expr[i], out);
  }
};

const readFrameRelationArity = (repoRoot: string, relPath: string, relName: string): number => {
  const full = join(repoRoot, relPath);
  if (!(existsSync(full))) {
    return 0;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(full, "utf8"));
    if (!(Array.isArray(parsed)) || (parsed[0] !== "begin")) {
      return 0;
    }
    for (const form of parsed.slice(1)) {
      if (((Array.isArray(form) && (form[0] === "relation")) && (form[1] === relName)) && Array.isArray(form[2])) {
        return form[2].length;
      }
    }
    return 0;
  } catch {
    return 0;
  }
};

const recordSourceFact = (atom: readonly unknown[], lionProbeSourcePublished: Map<string, number>): void => {
  if (atom.length < 7) {
    return;
  }
  const id = unwrapQuote(atom[1]);
  const publisher = unwrapQuote(atom[4]);
  const published = unwrapQuote(atom[6]);
  if ((((typeof id) === "string") && (publisher === "Lion probes")) && ((typeof published) === "number")) {
    lionProbeSourcePublished.set(id, published);
  }
};

const recordClaimFact = (atom: readonly unknown[], knownFeatures: Set<string>, claims: ScannedProbeClaim[]): void => {
  if (atom.length < 5) {
    return;
  }
  const source = unwrapQuote(atom[2]);
  const says = unwrapQuote(atom[4]);
  if (((((typeof source) === "string") && isRecord(says)) && ((typeof says.lion) === "string")) && ((typeof says.has) === "boolean")) {
    knownFeatures.add(says.lion);
    claims.push({ "feature": says.lion, "has": says.has, source });
  }
};

export const scanResearchStepsForProbes = (repoRoot: string): {
  readonly knownFeatures: ReadonlySet<string>;
  readonly staticContradictions: readonly ProbeContradictionTie[];
} => {
  const stepsDir = join(repoRoot, RESEARCH_STEPS_REL);
  const knownFeatures = new Set<string>();
  if (!(existsSync(stepsDir))) {
    return { knownFeatures, "staticContradictions": [] };
  }
  const lionProbeSourcePublished = new Map<string, number>();
  const claims: ScannedProbeClaim[] = [];
  const scanFact = (atom: unknown) => {
  if (!(Array.isArray(atom)) || (atom.length === 0)) {
    return;
  }
  if (atom[0] === "source") {
    recordSourceFact(atom, lionProbeSourcePublished);
  } else if ((atom[0] === "offers") && (atom.length >= 3)) {
    const feature = unwrapQuote(atom[2]);
    if ((typeof feature) === "string") {
      knownFeatures.add(feature);
    }
  } else if (atom[0] === "claim") {
    recordClaimFact(atom, knownFeatures, claims);
  }
};
  const visitProgram = (root: unknown) => {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!(Array.isArray(node)) || (node.length === 0)) {
      continue;
    }
    if (node[0] === "fact") {
      for (let i = 1; i < node.length; i += 1) {
        scanFact(node[i]);
      }
      continue;
    }
    if (node[0] === "begin") {
      for (let i = 1; i < node.length; i += 1) {
        stack.push(node[i]);
      }
    }
  }
};
  for (const file of ((readdirSync(stepsDir)).filter(((f) => f.endsWith(".json") && !(f.endsWith(".src.json"))))).sort()) {
    try {
      visitProgram(JSON.parse(readFileSync(join(stepsDir, file), "utf8")));
    } catch {
      {

      }
    }
  }
  const maxPubByFeature = new Map<string, number>();
  for (const c of claims) {
    const pub = lionProbeSourcePublished.get(c.source);
    if (pub === undefined) {
      continue;
    }
    const prev = maxPubByFeature.get(c.feature);
    if ((prev === undefined) || (pub > prev)) {
      maxPubByFeature.set(c.feature, pub);
    }
  }
  const valuesAtMax = new Map<string, Set<boolean>>();
  for (const c of claims) {
    const pub = lionProbeSourcePublished.get(c.source);
    if ((pub === undefined) || (pub !== maxPubByFeature.get(c.feature))) {
      continue;
    }
    const bucket = valuesAtMax.get(c.feature) ?? new Set<boolean>();
    bucket.add(c.has);
    valuesAtMax.set(c.feature, bucket);
  }
  const staticContradictions: ProbeContradictionTie[] = [];
  for (const [feature, vals] of valuesAtMax.entries()) {
    if (vals.has(true) && vals.has(false)) {
      staticContradictions.push({ feature, "published": String((maxPubByFeature.get(feature) ?? "")) });
    }
  }
  staticContradictions.sort(((a, b) => a.feature.localeCompare(b.feature)));
  return { knownFeatures, staticContradictions };
};

const checkDuplicateKey = (map: Map<string, string>, key: string, rel: string, subject: string, kind: string, detailOf: (prevFile: string) => string, issues: LiveProbeIssue[]): void => {
  const prev = map.get(key);
  if (prev === undefined) {
    map.set(key, rel);
  } else {
    issues.push({ "detail": detailOf(prev), kind, subject });
  }
};

const validateProbeEntry = (entry: unknown, rel: string, index: number, ctx: ProbeInspectionContext): void => {
  const slot = `${rel}[${index}]`;
  if (!(isRecord(entry))) {
    ctx.issues.push({ "detail": "probe entry must be a JSON object", "kind": "invalid-entry", "subject": slot });
    return;
  }
  const id = (typeof entry.id) === "string" ? entry.id.trim() : "";
  const run = (typeof entry.run) === "string" ? entry.run.trim() : "";
  const feature = (typeof entry.feature) === "string" ? entry.feature.trim() : "";
  if (!(((id && run) && feature)) || (entry.program === undefined)) {
    ctx.issues.push({ "detail": "probe must declare non-empty string id, run, feature, and program", "kind": "missing-fields", "subject": (id ? `${rel}::${id}` : slot) });
    return;
  }
  const subject = `${rel}::${id}`;
  checkDuplicateKey(ctx.seenIds, id, rel, subject, "duplicate-id", ((prev) => `duplicate probe id (already declared in ${prev})`), ctx.issues);
  checkDuplicateKey(ctx.seenFeatures, feature, rel, subject, "duplicate-feature", ((prev) => `duplicate capability probe for feature "${feature}" (already declared in ${prev})`), ctx.issues);
  ctx.coveredFeatures.add(feature);
  if (existsSync(ctx.runsDir) && !(existsSync(join(ctx.runsDir, run)))) {
    ctx.issues.push({ "detail": `references unknown research run folder "research/runs/${run}"`, "kind": "unknown-run", subject });
  }
  if ((ctx.knownFeatures.size > 0) && !(ctx.knownFeatures.has(feature))) {
    ctx.issues.push({ "detail": `feature "${feature}" does not match any offers or {"lion": ..., "has": ...} claim in research/steps/`, "kind": "unmatched-feature", subject });
  }
  const forbidden = new Set<string>();
  findForbiddenOps(entry.program, forbidden);
  for (const op of forbidden) {
    ctx.issues.push({ "detail": `uses forbidden shell/effectful op "${op}" inside an offline capability probe`, "kind": "forbidden-op", subject });
  }
};

export const inspectCapabilityProbes = (repoRoot: string, knownFeatures: ReadonlySet<string>): {
  readonly coveredFeatures: ReadonlySet<string>;
  readonly issues: readonly LiveProbeIssue[];
} => {
  const dir = join(repoRoot, CAPABILITIES_DIR_REL);
  const ctx: ProbeInspectionContext = { "coveredFeatures": new Set<string>(), "issues": [], knownFeatures, "runsDir": join(repoRoot, RESEARCH_RUNS_REL), "seenFeatures": new Map<string, string>(), "seenIds": new Map<string, string>() };
  if (!(existsSync(dir))) {
    return { "coveredFeatures": ctx.coveredFeatures, "issues": ctx.issues };
  }
  const files = ((readdirSync(dir)).filter(((f) => f.endsWith(".json")))).sort();
  for (const file of files) {
    const rel = `${CAPABILITIES_DIR_REL}/${file}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (err) {
      ctx.issues.push({ "detail": `invalid JSON: ${err instanceof Error ? err.message : String(err)}`, "kind": "malformed-file", "subject": rel });
      continue;
    }
    if (!(Array.isArray(parsed))) {
      ctx.issues.push({ "detail": "must be a JSON array of capability probe objects", "kind": "malformed-file", "subject": rel });
      continue;
    }
    for (let i = 0; i < parsed.length; i += 1) {
      validateProbeEntry(parsed[i], rel, i, ctx);
    }
  }
  return { "coveredFeatures": ctx.coveredFeatures, "issues": ctx.issues };
};

export const collectResearchLiveProbesAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms: unknown[] = [];
  for (const frameFile of FRAME_FILES) {
    atoms.push(["research_live_probe_frame_relation", ["quote", frameFile], ["quote", "live_lion_has"], readFrameRelationArity(repoRoot, frameFile, "live_lion_has")]);
    atoms.push(["research_live_probe_frame_relation", ["quote", frameFile], ["quote", "probe_contradiction"], readFrameRelationArity(repoRoot, frameFile, "probe_contradiction")]);
  }
  const { knownFeatures, staticContradictions } = scanResearchStepsForProbes(repoRoot);
  const { coveredFeatures, issues } = inspectCapabilityProbes(repoRoot, knownFeatures);
  for (const issue of issues) {
    atoms.push(["research_live_probe_issue", ["quote", issue.kind], ["quote", issue.subject], ["quote", issue.detail]]);
  }
  for (const tie of staticContradictions) {
    if (!(coveredFeatures.has(tie.feature))) {
      atoms.push(["research_probe_contradiction_tie", ["quote", tie.feature], ["quote", tie.published]]);
    }
  }
  return atoms;
};

export const formatResearchLiveProbesHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "research-live-probe-frame-drift") {
    return `re-run \`(cd research && bun ../skills/lion-research/scripts/replay.mjs)\` so \`${violation.subject}\` declares \`live_lion_has\` (arity 3) and \`probe_contradiction\` (arity 1) (${violation.detail})`;
  }
  if (violation.kind === "research-live-probe-invalid") {
    return `fix capability probe \`${violation.subject}\`: ${violation.detail}`;
  }
  if (violation.kind === "research-probe-contradiction") {
    return `resolve same-timestamp \`Lion probes\` contradiction on "${violation.subject}" by adding a live capability probe in \`research/probes/capabilities/<run>.json\` (${violation.detail})`;
  }
  return undefined;
};

export const researchLiveProbesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchLiveProbesAtoms(repoRoot)), "formatHint": formatResearchLiveProbesHint, "name": "research-live-probes" };
