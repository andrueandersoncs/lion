/**
 * Canonical 5-in-1 Lion JSON architecture extraction, verbatim anchor &
 * two-sided Reflexion verification, formatting, evidence splitting,
 * and Markdown PR diff reporting.
 */

import { readFileSync } from "node:fs";
import {
  formatLionProgram,
  isPlainObject,
  type JsonExpr,
} from "@lionlang/core";
import { extractFactTuples } from "./arch-datalog.ts";
import {
  classifyReflexionEdgeStatus,
  effectiveSnippetCap,
  SNIPPET_MAX_CHARS,
} from "./arch-kernel.ts";
import {
  type AnchorCheckSummary,
  type AnchorProblem,
  type CodeAnchorRecord,
  containsCredentialSecret,
  discoverWorkspacePackageMap,
  extractStaticImportEdges,
  extractStaticWorkspaceEdges,
  type ModeledEdge,
  type ReflexionEdge,
  resolveAnchorFileSafe,
  scrubCredentialSnippet,
} from "./arch-scan.ts";

export interface MarkdownDiffOptions {
  readonly afterEvidence?: readonly CodeAnchorRecord[] | undefined;
  readonly baseLabel?: string | undefined;
  readonly beforeEvidence?: readonly CodeAnchorRecord[] | undefined;
  readonly headLabel?: string | undefined;
  readonly shareUrl?: string | undefined;
  readonly snippetCap?: number | undefined;
}

const EDGE_RELS = new Set<string>([
  "edge",
  "imports",
  "depends_on",
  "calls",
  "reads",
  "writes",
]);

const isAnchorRel = (rel: unknown): boolean =>
  rel === "anchor" || rel === "known_anchor";

/** Extracts CodeAnchorRecord items from evidence JSON (plain anchor array, `{ anchors: [...] }`, or Lion fact program). */
export const extractAnchorsFromJson = (
  parsed: unknown
): readonly CodeAnchorRecord[] => {
  const out: CodeAnchorRecord[] = [];
  const pushObj = (item: unknown): void => {
    if (!isPlainObject(item)) {
      return;
    }
    const subject = typeof item.subject === "string" ? item.subject : "model";
    if (typeof item.known === "string") {
      out.push({ known: item.known, subject });
    } else if (
      typeof item.path === "string" &&
      typeof item.snippet === "string"
    ) {
      out.push({ path: item.path, snippet: item.snippet, subject });
    }
  };
  if (isPlainObject(parsed)) {
    if (Array.isArray(parsed.anchors)) {
      for (const item of parsed.anchors) {
        pushObj(item);
      }
    }
    return out;
  }
  if (!Array.isArray(parsed)) {
    return out;
  }
  if (parsed[0] === "begin" || parsed[0] === "fact") {
    for (const tuple of extractFactTuples(parsed)) {
      const rel = tuple[0];
      if (rel === "anchor" && tuple.length >= 4) {
        out.push({
          path: String(tuple[2]),
          snippet: String(tuple[3]),
          subject: String(tuple[1]),
        });
      } else if (rel === "known_anchor" && tuple.length >= 3) {
        out.push({
          known: String(tuple[2]),
          subject: String(tuple[1]),
        });
      }
    }
    return out;
  }
  for (const item of parsed) {
    pushObj(item);
  }
  return out;
};

/** Extracts modeled directed edges (`edge`/`imports`/`depends_on`/`calls`/`reads`/`writes`) from a Lion JSON model program. */
export const extractModeledEdgesFromJson = (
  parsed: unknown
): readonly ModeledEdge[] => {
  const out: ModeledEdge[] = [];
  for (const tuple of extractFactTuples(parsed)) {
    const rel = tuple[0];
    if (!EDGE_RELS.has(rel) || tuple.length < 3) {
      continue;
    }
    const src = String(tuple[1]);
    const tgt = String(tuple[2]);
    const kind = rel === "edge" && tuple.length >= 4 ? String(tuple[3]) : rel;
    out.push({ kind, src, tgt });
  }
  return out;
};

/** Verifies all code-snippet anchors symlink-safely with exact case and anti-self-reference checks, credential linting, and optional two-sided Reflexion divergence detection. */
export const verifyAnchorsInRepo = (options: {
  readonly denyDir?: string | undefined;
  readonly evidence: readonly CodeAnchorRecord[];
  readonly modeledEdges?: readonly ModeledEdge[] | undefined;
  readonly reflexion?: boolean | undefined;
  readonly repoRoot: string;
  readonly strictSecrets?: boolean | undefined;
}): AnchorCheckSummary => {
  const problems: AnchorProblem[] = [];
  const fileCache = new Map<string, string>();
  let checkedAnchors = 0;
  let knownAnchors = 0;
  const denyDir = options.denyDir ?? ".lion";

  for (const anchor of options.evidence) {
    if (anchor.known !== undefined) {
      knownAnchors += 1;
      continue;
    }
    const aPath = anchor.path;
    const aSnip = anchor.snippet;
    const aSubj = anchor.subject;
    if (aPath === undefined || aSnip === undefined) {
      continue;
    }
    checkedAnchors += 1;
    if (options.strictSecrets !== false && containsCredentialSecret(aSnip)) {
      problems.push({
        kind: "credential_secret",
        message: `Anchor snippet for \`${aSubj}\` appears to contain a hardcoded credential`,
        path: aPath,
        subject: aSubj,
      });
    }
    const resolved = resolveAnchorFileSafe(options.repoRoot, aPath, denyDir);
    if (!resolved.ok) {
      problems.push({
        kind: resolved.kind,
        message: resolved.message,
        path: aPath,
        subject: aSubj,
      });
      continue;
    }
    let bytesStr = fileCache.get(resolved.fullPath);
    if (bytesStr === undefined) {
      bytesStr = readFileSync(resolved.fullPath).toString("latin1");
      fileCache.set(resolved.fullPath, bytesStr);
    }
    const needle = Buffer.from(aSnip, "utf8").toString("latin1");
    if (!bytesStr.includes(needle)) {
      problems.push({
        kind: "snippet_missing",
        message: `the snippet does not appear byte-for-byte in \`${aPath}\``,
        path: aPath,
        subject: aSubj,
      });
    }
  }

  const reflexion: ReflexionEdge[] = [];
  if (options.reflexion) {
    const modeled = options.modeledEdges ?? [];
    const wsMap = discoverWorkspacePackageMap(options.repoRoot);
    const wsNames = new Set<string>(wsMap.values());
    const useWorkspaceGranularity =
      wsNames.size > 0 &&
      modeled.some((e) => wsNames.has(e.src) || wsNames.has(e.tgt));
    const staticEdges = useWorkspaceGranularity
      ? extractStaticWorkspaceEdges(options.repoRoot)
      : extractStaticImportEdges(options.repoRoot);
    const modeledSet = new Set<string>(
      modeled.map((e) => `${e.src}->${e.tgt}`)
    );
    const staticSet = new Set<string>(
      staticEdges.map((e) => `${e.src}->${e.tgt}`)
    );
    const allKeys = [...new Set<string>([...modeledSet, ...staticSet])].sort();
    for (const key of allKeys) {
      const parts = key.split("->");
      const src = parts[0] ?? "";
      const tgt = parts[1] ?? "";
      const status = classifyReflexionEdgeStatus(
        modeledSet.has(key),
        staticSet.has(key)
      );
      reflexion.push({ kind: "import", src, status, tgt });
      if (status === "divergent") {
        problems.push({
          kind: "reflexion_divergence",
          message: `unmodeled static edge \`${src}\` -> \`${tgt}\``,
          path: src,
          subject: key,
        });
      }
    }
  }

  return {
    checkedAnchors,
    knownAnchors,
    ok: problems.length === 0,
    problems,
    reflexion,
  };
};

/** Deterministic, idempotent pretty-printer for canonical Lion JSON S-expression programs. */
export const formatCanonicalLionJson = (program: JsonExpr): string =>
  formatLionProgram(program);

/** Splits a Lion architecture program into separated canonical `model.json` and `evidence.json` programs. */
export const splitModelAndEvidence = (
  program: unknown
): { readonly evidence: unknown; readonly model: unknown } => {
  if (!Array.isArray(program) || program[0] !== "begin") {
    return { evidence: ["begin"], model: program };
  }
  const modelForms: unknown[] = ["begin"];
  const evidenceForms: unknown[] = ["begin"];
  const legacyEvidenceAtoms: unknown[] = [];

  for (const form of program.slice(1)) {
    if (Array.isArray(form) && form[0] === "fact") {
      if (typeof form[1] === "string") {
        if (isAnchorRel(form[1])) {
          evidenceForms.push(form);
        } else {
          modelForms.push(form);
        }
      } else {
        const kept: unknown[] = [];
        for (const atom of form.slice(1)) {
          if (Array.isArray(atom) && isAnchorRel(atom[0])) {
            legacyEvidenceAtoms.push(atom);
          } else {
            kept.push(atom);
          }
        }
        if (kept.length > 0) {
          modelForms.push(["fact", ...kept]);
        }
      }
    } else {
      modelForms.push(form);
    }
  }

  if (legacyEvidenceAtoms.length > 0) {
    evidenceForms.push(["fact", ...legacyEvidenceAtoms]);
  }
  return { evidence: evidenceForms, model: modelForms };
};

const flattenDiffSection = (
  section: unknown
): {
  readonly added: readonly unknown[];
  readonly removed: readonly unknown[];
} => {
  const added: unknown[] = [];
  const removed: unknown[] = [];
  if (!isPlainObject(section)) {
    return { added, removed };
  }
  if (Array.isArray(section.added) || Array.isArray(section.removed)) {
    return {
      added: Array.isArray(section.added) ? section.added : added,
      removed: Array.isArray(section.removed) ? section.removed : removed,
    };
  }
  for (const [rel, val] of Object.entries(section)) {
    if (!isPlainObject(val)) {
      continue;
    }
    if (Array.isArray(val.added)) {
      for (const row of val.added) {
        added.push(Array.isArray(row) ? [rel, ...row] : [rel, row]);
      }
    }
    if (Array.isArray(val.removed)) {
      for (const row of val.removed) {
        removed.push(Array.isArray(row) ? [rel, ...row] : [rel, row]);
      }
    }
  }
  return { added, removed };
};

/** Renders a deterministic Markdown PR change report from a Lion database diff, separating semantic/derived impact from anchor-only churn with credential-scrubbed snippets. */
export const renderMarkdownPrDiffReport = (
  diff: Record<string, unknown>,
  options: MarkdownDiffOptions = {}
): string => {
  const cap = effectiveSnippetCap(options.snippetCap ?? SNIPPET_MAX_CHARS);
  const lines = ["# Architecture & Model Change", ""];
  const { added: addedFacts, removed: removedFacts } = flattenDiffSection(
    diff.facts
  );
  const { added: addedDerived, removed: removedDerived } = flattenDiffSection(
    diff.derived
  );
  const fmtEv = (a: CodeAnchorRecord): string =>
    a.known === undefined
      ? `${a.subject} at ${a.path ?? ""} | ${scrubCredentialSnippet(a.snippet ?? "", cap)}`
      : `${a.subject} known | ${scrubCredentialSnippet(a.known, cap)}`;
  const beforeKeys = new Set<string>((options.beforeEvidence ?? []).map(fmtEv));
  const afterKeys = new Set<string>((options.afterEvidence ?? []).map(fmtEv));
  const movedAdded = [...afterKeys].filter((k) => !beforeKeys.has(k)).sort();
  const movedRemoved = [...beforeKeys].filter((k) => !afterKeys.has(k)).sort();

  const semanticCount =
    addedFacts.length +
    removedFacts.length +
    addedDerived.length +
    removedDerived.length;
  if (semanticCount === 0) {
    lines.push(
      movedAdded.length + movedRemoved.length > 0
        ? `No semantic architecture change. Anchors moved: +${movedAdded.length} / -${movedRemoved.length}.`
        : "No semantic architecture change."
    );
  } else {
    lines.push(
      `**Base facts:** +${addedFacts.length} added, -${removedFacts.length} removed. **Derived impact:** +${addedDerived.length} added, -${removedDerived.length} removed.`
    );
  }
  if (addedFacts.length + removedFacts.length > 0) {
    lines.push("", "## Facts");
    for (const s of addedFacts.map((x) => JSON.stringify(x)).sort()) {
      lines.push(`- added \`${scrubCredentialSnippet(s, cap)}\``);
    }
    for (const s of removedFacts.map((x) => JSON.stringify(x)).sort()) {
      lines.push(`- removed \`${scrubCredentialSnippet(s, cap)}\``);
    }
  }
  if (addedDerived.length + removedDerived.length > 0) {
    lines.push("", "## Derived & Rule Impact");
    for (const s of addedDerived.map((x) => JSON.stringify(x)).sort()) {
      lines.push(`- newly derived \`${scrubCredentialSnippet(s, cap)}\``);
    }
    for (const s of removedDerived.map((x) => JSON.stringify(x)).sort()) {
      lines.push(`- no longer derived \`${scrubCredentialSnippet(s, cap)}\``);
    }
  }
  if (movedAdded.length + movedRemoved.length > 0) {
    lines.push(
      "",
      "## Anchors moved",
      "<details>",
      `<summary>${movedAdded.length + movedRemoved.length} anchor line(s) changed</summary>`,
      ""
    );
    for (const m of movedRemoved) {
      lines.push(`- removed \`${m}\``);
    }
    for (const m of movedAdded) {
      lines.push(`- added \`${m}\``);
    }
    lines.push("", "</details>");
  }
  if (options.shareUrl !== undefined) {
    lines.push("", `[Open in the viewer](${options.shareUrl})`);
  }
  return `${lines.join("\n")}\n`;
};
