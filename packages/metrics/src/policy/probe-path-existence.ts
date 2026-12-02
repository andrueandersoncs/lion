/**
 * Modular policy extension checking that every static `repo/read` or
 * `repo/json` file path in `history/research/probes/*.json` (tracking lexical
 * `lambda`/`define`/`let`/`let*` bindings and ignoring `..` path-traversal
 * security probes) exists on disk, catching moved/deleted files during
 * `bun run policy` in under a second with kernel-verified `why` proofs.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ProbeFileRefFact {
  readonly exists: boolean;
  readonly path: string;
  readonly probe: string;
}

const STATIC_FILE_OPS = new Set(["repo/read", "repo/json"]);

const isTraversalTestPath = (path: string): boolean =>
  path.startsWith("..") || path.startsWith("/");

const staticPathArg = (
  term: unknown,
  bound: ReadonlySet<string>
): string | undefined => {
  if (
    Array.isArray(term) &&
    term.length === 2 &&
    term[0] === "quote" &&
    typeof term[1] === "string"
  ) {
    return term[1];
  }
  if (typeof term === "string" && !bound.has(term) && !term.startsWith("?")) {
    return term;
  }
  return undefined;
};

const addBoundParams = (
  params: unknown,
  bound: ReadonlySet<string>
): Set<string> => {
  const next = new Set(bound);
  if (typeof params === "string") {
    next.add(params);
  } else if (Array.isArray(params)) {
    for (const p of params) {
      if (typeof p === "string") {
        next.add(p);
      }
    }
  }
  return next;
};

const visitLet = (
  form: readonly unknown[],
  bound: ReadonlySet<string>,
  sequential: boolean,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const bindings = form[1];
  const next = new Set(bound);
  if (Array.isArray(bindings)) {
    for (const pair of bindings) {
      if (Array.isArray(pair) && pair.length >= 2) {
        visit(pair[1], sequential ? next : bound);
        if (typeof pair[0] === "string") {
          next.add(pair[0]);
        }
      }
    }
  }
  for (const bodyForm of form.slice(2)) {
    visit(bodyForm, next);
  }
};

const defineNameOf = (target: unknown): string | undefined => {
  if (typeof target === "string") {
    return target;
  }
  if (Array.isArray(target) && typeof target[0] === "string") {
    return target[0];
  }
  return undefined;
};

const visitBegin = (
  forms: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const next = new Set(bound);
  for (const form of forms) {
    visit(form, next);
    if (Array.isArray(form) && form[0] === "define") {
      const name = defineNameOf(form[1]);
      if (name !== undefined) {
        next.add(name);
      }
    }
  }
};

const visitSpecial = (
  term: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): boolean => {
  const head = term[0];
  if (head === "quote") {
    return true;
  }
  if (head === "lambda") {
    const inner = addBoundParams(term[1], bound);
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  if (head === "let" || head === "let*") {
    visitLet(term, bound, head === "let*", visit);
    return true;
  }
  if (head === "begin") {
    visitBegin(term.slice(1), bound, visit);
    return true;
  }
  if (head === "define") {
    const inner = Array.isArray(term[1])
      ? addBoundParams(term[1].slice(1), bound)
      : bound;
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  return false;
};

const recordStaticFileRef = (
  term: readonly unknown[],
  bound: ReadonlySet<string>,
  found: Set<string>
): void => {
  const head = term[0];
  if (typeof head !== "string" || !STATIC_FILE_OPS.has(head)) {
    return;
  }
  const path = staticPathArg(term[1], bound);
  if (path !== undefined && !isTraversalTestPath(path)) {
    found.add(path);
  }
};

/** Extracts static `repo/read` and `repo/json` file paths from a probe AST while ignoring bound variables. */
export const extractStaticProbeFilePaths = (
  program: unknown
): readonly string[] => {
  const found = new Set<string>();
  const visit = (term: unknown, bound: ReadonlySet<string>): void => {
    if (!Array.isArray(term)) {
      if (typeof term === "object" && term !== null) {
        for (const value of Object.values(term)) {
          visit(value, bound);
        }
      }
      return;
    }
    if (visitSpecial(term, bound, visit)) {
      return;
    }
    recordStaticFileRef(term, bound, found);
    for (const child of term) {
      visit(child, bound);
    }
  };
  visit(program, new Set());
  return [...found].sort();
};

const probeLabelOf = (
  fileName: string,
  entry: Record<string, unknown>
): string => {
  if (typeof entry.case === "string") {
    return `${fileName}:${entry.case}`;
  }
  if (typeof entry.feature === "string") {
    return `${fileName}:${entry.feature}`;
  }
  return `${fileName}:unknown`;
};

/** Collects `(probe, path, exists)` facts across all `history/research/probes/*.json` files. */
export const collectProbeFileRefs = (
  repoRoot: string
): readonly ProbeFileRefFact[] => {
  const probesDir = join(repoRoot, "history/research/probes");
  if (!existsSync(probesDir)) {
    return [];
  }
  const seen = new Set<string>();
  const facts: ProbeFileRefFact[] = [];
  for (const name of readdirSync(probesDir)
    .filter((file) => file.endsWith(".json"))
    .sort()) {
    const parsed = JSON.parse(
      readFileSync(join(probesDir, name), "utf8")
    ) as unknown;
    if (!Array.isArray(parsed)) {
      continue;
    }
    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const probe = probeLabelOf(name, record);
      for (const path of extractStaticProbeFilePaths(record.program)) {
        const key = `${probe}\0${path}`;
        if (!seen.has(key)) {
          seen.add(key);
          facts.push({
            exists: existsSync(join(repoRoot, path)),
            path,
            probe,
          });
        }
      }
    }
  }
  return facts;
};

export const probePathExistenceExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectProbeFileRefs(repoRoot).map((fact) => [
      "probe_file_ref",
      ["quote", fact.probe],
      ["quote", fact.path],
      fact.exists,
    ]),
  formatHint: (violation: PolicyViolationHintInput): string | undefined =>
    violation.kind === "dead-probe-file-ref"
      ? `update or remove stale static repo/read or repo/json path ${violation.detail} in probe ${violation.subject}`
      : undefined,
  name: "probe-path-existence",
};
