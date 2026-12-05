// Generated from specs/cli/arch-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Symlink-safe code-snippet anchor verifier, two-sided Reflexion checker, canonical declarative JSON formatter, Markdown PR diff reporter, and zero-server deflate-raw fragment encoder/decoder for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { exceedsShareUrlBudget, isShareableFormatVersion, isValidShareWord, SHARE_LINK_FORMAT } from "@lionlang/ui/artifact";
import { type ArchCatalogMessage, type ArchCatalogSnapshot, type ArchDiffChangeRecord, type ArchitectureDiffBlastRadiusReport, checkDirectionalSchemaCompat, computeArchitectureDiffBlastRadius, renderArchitectureDiffMarkdown, type SchemaCompatCheckResult } from "./arch-diff.ts";
import { classifyReflexionEdgeStatus, effectiveSnippetCap, isDeclarativeCommutativeHead, SNIPPET_MAX_CHARS } from "./arch-kernel.ts";

export interface CodeAnchorRecord {
  readonly known?: string | undefined;
  readonly path?: string | undefined;
  readonly snippet?: string | undefined;
  readonly subject: string;
}

export interface AnchorProblem {
  readonly kind: "missing_file" | "symlink_rejected" | "case_mismatch" | "path_invalid" | "self_reference" | "snippet_missing" | "credential_secret" | "reflexion_divergence";
  readonly message: string;
  readonly path?: string | undefined;
  readonly subject: string;
}

export interface ReflexionEdge {
  readonly kind: string;
  readonly src: string;
  readonly status: string;
  readonly tgt: string;
}

export interface AnchorCheckSummary {
  readonly checkedAnchors: number;
  readonly knownAnchors: number;
  readonly ok: boolean;
  readonly problems: readonly AnchorProblem[];
  readonly reflexion: readonly ReflexionEdge[];
}

export interface ShareFragmentResult {
  readonly bytes: number;
  readonly exceedsBudget: boolean;
  readonly fragment: string;
  readonly url: string;
}

export interface MarkdownDiffOptions {
  readonly afterEvidence?: readonly CodeAnchorRecord[] | undefined;
  readonly baseLabel?: string | undefined;
  readonly beforeEvidence?: readonly CodeAnchorRecord[] | undefined;
  readonly headLabel?: string | undefined;
  readonly shareUrl?: string | undefined;
  readonly snippetCap?: number | undefined;
}

const CREDENTIAL_URI_RE: RegExp = /:\/\/([^\s:/$]+):([^\s/@$]+)@/g;

const CREDENTIAL_TOKEN_RE: RegExp = /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{16,}|(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[^\s"'$}{]{8,})/gi;

const TS_IMPORT_RE: RegExp = /from\s+["']([^"']+)["']/g;

const GIT_ENV_STRIP_KEYS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"] as const;

/** Returns a sanitized environment object stripping inherited git hook repository overrides. */
export const cleanGitEnv = (): NodeJS.ProcessEnv => {
  const strip = new Set<string>(GIT_ENV_STRIP_KEYS);
  const pairs = [] as [string, string | undefined][];
  for (const entry of Object.entries((process.env as Record<string, string | undefined>))) {
    if (!((strip).has(entry[0]))) {
      (pairs).push(entry);
    }
  }
  return Object.fromEntries(pairs) as NodeJS.ProcessEnv;
};

/** Returns true iff text contains an embedded URI credential or API secret pattern (ignoring ${VAR} placeholders). */
export const containsCredentialSecret = (text: string): boolean => {
  CREDENTIAL_URI_RE.lastIndex = 0;
  CREDENTIAL_TOKEN_RE.lastIndex = 0;
  const uriHit = CREDENTIAL_URI_RE.test(text);
  const tokHit = CREDENTIAL_TOKEN_RE.test(text);
  return uriHit || tokHit;
};

/** Redacts credential secrets and caps a code snippet excerpt cleanly for PR Markdown reports. */
export const scrubCredentialSnippet = (text: string, maxChars: number = SNIPPET_MAX_CHARS): string => {
  const cap = effectiveSnippetCap(maxChars);
  const step1 = (text.trim()).replace(CREDENTIAL_URI_RE, "://[REDACTED]@");
  const clean = step1.replace(CREDENTIAL_TOKEN_RE, "[REDACTED]");
  if (clean.length <= cap) {
    return clean;
  }
  return `${clean.slice(0, (cap - 3))}...`;
};

/** Finds the nearest directory at or above startDir holding .git (directory or worktree file). */
export const findGitRoot = (startDir: string): string | undefined => {
  let cur = resolve(startDir);
  while (true) {
    {
      const gitPath = join(cur, ".git");
      if (existsSync(gitPath)) {
        return cur;
      }
      const parent = dirname(cur);
      if (parent === cur) {
        return undefined;
      }
      cur = parent;
    }
  }
};

/** Resolves a verbatim anchor path (relative to repoRoot or leading '/' relative to gitRoot), rejecting symlinks, '..', backslashes, case mismatches, and model-directory self-references. */
export const resolveAnchorFileSafe = (repoRoot: string, rawPath: string, denyDir = ".lion"): { readonly ok: true; readonly fullPath: string } | { readonly ok: false; readonly kind: AnchorProblem["kind"]; readonly message: string } => {
  if (rawPath.includes("\\")) {
    return { "kind": "path_invalid", "message": `\`${rawPath}\` must use / as its separator`, "ok": false };
  }
  const fromGit = rawPath.startsWith("/");
  const trimmed = fromGit ? rawPath.slice(1) : rawPath;
  const segments = trimmed.split("/");
  if (segments.some(((s) => (s === "") || (s === ".") || (s === "..")))) {
    return { "kind": "path_invalid", "message": `\`${rawPath}\` has an empty, . or .. segment`, "ok": false };
  }
  const rootReal = existsSync(repoRoot) ? realpathSync(repoRoot) : resolve(repoRoot);
  const gitRoot = fromGit ? findGitRoot(rootReal) : undefined;
  if (fromGit && ((gitRoot) === undefined)) {
    return { "kind": "path_invalid", "message": `\`${rawPath}\` starts with /, but no .git root exists`, "ok": false };
  }
  const base = fromGit ? (gitRoot as string) : rootReal;
  let cur = base;
  for (const seg of segments) {
    {
      if (!(existsSync(cur))) {
        return { "kind": "missing_file", "message": `\`${rawPath}\` does not exist`, "ok": false };
      }
      const entries = readdirSync(cur);
      if (!(entries.includes(seg))) {
        {
          const ciHit = entries.some(((e) => e.toLowerCase() === seg.toLowerCase()));
          return { "kind": (ciHit ? "case_mismatch" : "missing_file"), "message": (ciHit ? `\`${rawPath}\` failed exact case match` : `\`${rawPath}\` does not exist`), "ok": false };
        }
      }
      cur = join(cur, seg);
      if ((lstatSync(cur)).isSymbolicLink()) {
        return { "kind": "symlink_rejected", "message": `\`${rawPath}\` traverses a symbolic link`, "ok": false };
      }
    }
  }
  const targetReal = realpathSync(cur);
  const baseReal = realpathSync(base);
  const relFromBase = relative(baseReal, targetReal);
  if (relFromBase.startsWith("..") || isAbsolute(relFromBase)) {
    return { "kind": "symlink_rejected", "message": `\`${rawPath}\` resolves outside repository root`, "ok": false };
  }
  const denyNorm = denyDir.replace(/^\/+|\/+$/g, "");
  const relFromRepo = (relative(rootReal, targetReal)).replaceAll("\\", "/");
  if ((denyNorm.length > 0) && ((relFromRepo === denyNorm) || relFromRepo.startsWith(`${denyNorm}/`))) {
    return { "kind": "self_reference", "message": `\`${rawPath}\` is inside denied model directory \`${denyNorm}/\``, "ok": false };
  }
  if (!((statSync(cur)).isFile())) {
    return { "kind": "missing_file", "message": `\`${rawPath}\` is not a regular file`, "ok": false };
  }
  return { "fullPath": cur, "ok": true };
};

/** Extracts CodeAnchorRecord items from evidence JSON (plain anchor array, {anchors:[...]}, or Lion fact program). */
export const extractAnchorsFromJson = (parsed: unknown): readonly CodeAnchorRecord[] => {
  const out = [] as CodeAnchorRecord[];
  const unwrap = (v: unknown): unknown => Array.isArray(v) && ((v).length === 2) && (v[0] === "quote") ? v[1] : v;
  const pushObj = (item: unknown): void => {
  if ((typeof (item) === "object" && (item) !== null && !Array.isArray(item)) && !(((item) === null)) && !(Array.isArray(item))) {
    {
      const rec = item as Record<string, unknown>;
      const rawSubj = (rec).subject;
      const subject = typeof (rawSubj) === "string" ? rawSubj : "model";
      const rawKnown = (rec).known;
      const rawPath = (rec).path;
      const rawSnip = (rec).snippet;
      if (typeof (rawKnown) === "string") {
        (out).push({ "known": rawKnown, subject });
      } else if ((typeof (rawPath) === "string") && (typeof (rawSnip) === "string")) {
        (out).push({ "path": rawPath, "snippet": rawSnip, subject });
      }
    }
  }
};
  if ((typeof (parsed) === "object" && (parsed) !== null && !Array.isArray(parsed)) && !(((parsed) === null)) && !(Array.isArray(parsed))) {
    {
      const arr = ((parsed as Record<string, unknown>)).anchors;
      if (Array.isArray(arr)) {
        for (const item of arr) {
          pushObj(item);
        }
      }
      return out;
    }
  }
  if (Array.isArray(parsed)) {
    {
      if (parsed[0] === "begin") {
        for (const form of parsed.slice(1)) {
          if (Array.isArray(form) && (form[0] === "fact")) {
            for (const atom of form.slice(1)) {
              if (Array.isArray(atom)) {
                {
                  const rel = atom[0];
                  if ((rel === "anchor") && ((atom).length >= 4)) {
                    (out).push({ "path": String(unwrap(atom[2])), "snippet": String(unwrap(atom[3])), "subject": String(unwrap(atom[1])) });
                  } else if ((rel === "known_anchor") && ((atom).length >= 3)) {
                    (out).push({ "known": String(unwrap(atom[2])), "subject": String(unwrap(atom[1])) });
                  }
                }
              }
            }
          }
        }
      } else {
        for (const item of parsed) {
          pushObj(item);
        }
      }
    }
  }
  return out;
};

/** Extracts modeled directed edges (edge/imports/depends_on/calls/reads/writes) from a Lion JSON model program. */
export const extractModeledEdgesFromJson = (parsed: unknown): readonly { readonly kind: string; readonly src: string; readonly tgt: string }[] => {
  const out = [] as { readonly kind: string; readonly src: string; readonly tgt: string }[];
  const edgeRels = new Set<string>(["edge", "imports", "depends_on", "calls", "reads", "writes"]);
  const unwrap = (v: unknown): unknown => Array.isArray(v) && ((v).length === 2) && (v[0] === "quote") ? v[1] : v;
  if (Array.isArray(parsed) && (parsed[0] === "begin")) {
    for (const form of parsed.slice(1)) {
      if (Array.isArray(form) && (form[0] === "fact")) {
        for (const atom of form.slice(1)) {
          if (Array.isArray(atom) && (typeof (atom[0]) === "string") && (edgeRels).has(atom[0]) && ((atom).length >= 3)) {
            {
              const rel = atom[0] as string;
              const src = String(unwrap(atom[1]));
              const tgt = String(unwrap(atom[2]));
              const kind = (rel === "edge") && ((atom).length >= 4) ? String(unwrap(atom[3])) : rel;
              (out).push({ kind, src, tgt });
            }
          }
        }
      }
    }
  }
  return out;
};

/** Statically extracts directed module import edges from specs/**\/*.lion.json and TS files for two-sided Reflexion checking. */
export const extractStaticImportEdges = (repoRoot: string): readonly { readonly src: string; readonly tgt: string }[] => {
  const edges = [] as { readonly src: string; readonly tgt: string }[];
  const seen = new Set<string>();
  const recordEdge = (src: string, tgt: string): void => {
  const k = `${src}->${tgt}`;
  if (!((seen).has(k))) {
    {
      (seen).add(k);
      (edges).push({ src, tgt });
    }
  }
};
  const walk = (dir: string): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    {
      const ename = ent.name;
      if ((ename === "node_modules") || (ename === ".git") || (ename === "dist")) {
        continue;
      }
      const full = join(dir, ename);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && (ename.endsWith(".ts") || ename.endsWith(".lion.json"))) {
        {
          const src = (relative(repoRoot, full)).replaceAll("\\", "/");
          const text = readFileSync(full, "utf8");
          if (ename.endsWith(".lion.json")) {
            try {
              {
                const obj = JSON.parse(text) as Record<string, unknown>;
                const imps = (obj).imports;
                if (Array.isArray(imps)) {
                  for (const imp of imps) {
                    {
                      const tgt = ((imp as Record<string, unknown>)).from;
                      if (typeof (tgt) === "string") {
                        recordEdge(src, tgt);
                      }
                    }
                  }
                }
              }
            } catch (_err) {
              {

              }
            }
          } else {
            {
              TS_IMPORT_RE.lastIndex = 0;
              let m = TS_IMPORT_RE.exec(text);
              while (!(((m) === null))) {
                {
                  const tgt = m[1];
                  if (typeof (tgt) === "string") {
                    recordEdge(src, tgt);
                  }
                  m = TS_IMPORT_RE.exec(text);
                }
              }
            }
          }
        }
      }
    }
  }
};
  walk(repoRoot);
  return edges;
};

const discoverWorkspacePackageMap = (repoRoot: string): ReadonlyMap<string, string> => {
  const dirToPkg = new Map<string, string>();
  const pkgsDir = join(repoRoot, "packages");
  if (!(existsSync(pkgsDir))) {
    return dirToPkg;
  }
  for (const ent of readdirSync(pkgsDir, { "withFileTypes": true })) {
    if (ent.isDirectory()) {
      {
        const pkgJsonPath = join(pkgsDir, ent.name, "package.json");
        if (existsSync(pkgJsonPath)) {
          try {
            {
              const raw = readFileSync(pkgJsonPath, "utf8");
              const parsed = JSON.parse(raw) as Record<string, unknown>;
              const pName = (parsed).name;
              if ((typeof (pName) === "string") && (pName.length > 0)) {
                (dirToPkg).set(ent.name, pName);
              }
            }
          } catch (_err) {
            {

            }
          }
        }
      }
    }
  }
  return dirToPkg;
};

/** Statically extracts cross-package workspace import edges across packages/*\/ non-test .ts and .lion.json files for monorepo-level Reflexion checking. */
export const extractStaticWorkspaceEdges = (repoRoot: string): readonly { readonly src: string; readonly tgt: string }[] => {
  const dirToPkg = discoverWorkspacePackageMap(repoRoot);
  const edges = [] as { readonly src: string; readonly tgt: string }[];
  if (dirToPkg.size === 0) {
    return edges;
  }
  const pkgNames = new Set<string>(Array.from(dirToPkg.values()));
  const pkgsRoot = join(repoRoot, "packages");
  const seen = new Set<string>();
  const resolvePkg = (spec: string, fileDir: string, srcDir: string): string | undefined => {
  if (spec.startsWith("..")) {
    {
      const resolved = resolve(fileDir, spec);
      const relPkg = (relative(pkgsRoot, resolved)).replaceAll("\\", "/");
      const firstSeg = (relPkg.split("/"))[0] ?? "";
      if ((firstSeg !== srcDir) && (dirToPkg).has(firstSeg)) {
        return (dirToPkg).get(firstSeg);
      }
      return undefined;
    }
  }
  if ((pkgNames).has(spec)) {
    return spec;
  }
  const parts = spec.split("/");
  const p0 = parts[0] ?? "";
  if (p0.startsWith("@") && (parts.length >= 2)) {
    {
      const scoped = `${p0}/${parts[1] ?? ""}`;
      if ((pkgNames).has(scoped)) {
        return scoped;
      }
    }
  }
  return undefined;
};
  const recordPkgEdge = (srcPkg: string, tgtPkg: string | undefined): void => {
  if (!(((tgtPkg) === undefined)) && (tgtPkg !== srcPkg)) {
    {
      const k = `${srcPkg}->${tgtPkg}`;
      if (!((seen).has(k))) {
        {
          (seen).add(k);
          (edges).push({ "src": srcPkg, "tgt": tgtPkg });
        }
      }
    }
  }
};
  for (const pair of dirToPkg.entries()) {
    {
      const srcDir = pair[0];
      const srcPkg = pair[1];
      const walkPkg = (dir: string): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    {
      const ename = ent.name;
      if ((ename === "node_modules") || (ename === ".git") || (ename === "dist") || (ename === "tests") || (ename === ".cache")) {
        continue;
      }
      const full = join(dir, ename);
      if (ent.isDirectory()) {
        walkPkg(full);
      } else if (ent.isFile() && !(ename.endsWith(".test.ts")) && (ename.endsWith(".ts") || ename.endsWith(".lion.json"))) {
        {
          const text = readFileSync(full, "utf8");
          const fDir = dirname(full);
          if (ename.endsWith(".lion.json")) {
            try {
              {
                const obj = JSON.parse(text) as Record<string, unknown>;
                const imps = (obj).imports;
                if (Array.isArray(imps)) {
                  for (const imp of imps) {
                    {
                      const spec = ((imp as Record<string, unknown>)).from;
                      if (typeof (spec) === "string") {
                        recordPkgEdge(srcPkg, resolvePkg(spec, fDir, srcDir));
                      }
                    }
                  }
                }
              }
            } catch (_err) {
              {

              }
            }
          } else {
            {
              TS_IMPORT_RE.lastIndex = 0;
              let m = TS_IMPORT_RE.exec(text);
              while (!(((m) === null))) {
                {
                  const spec = m[1];
                  if (typeof (spec) === "string") {
                    recordPkgEdge(srcPkg, resolvePkg(spec, fDir, srcDir));
                  }
                  m = TS_IMPORT_RE.exec(text);
                }
              }
            }
          }
        }
      }
    }
  }
};
      walkPkg(join(pkgsRoot, srcDir));
    }
  }
  edges.sort(((a, b) => (`${a.src}->${a.tgt}`).localeCompare(`${b.src}->${b.tgt}`)));
  return edges;
};

/** Verifies all code-snippet anchors symlink-safely with exact case and anti-self-reference checks, credential linting, and optional two-sided Reflexion divergence detection. */
export const verifyAnchorsInRepo = (options: { readonly denyDir?: string | undefined; readonly evidence: readonly CodeAnchorRecord[]; readonly modeledEdges?: readonly { readonly kind: string; readonly src: string; readonly tgt: string }[] | undefined; readonly reflexion?: boolean | undefined; readonly repoRoot: string; readonly strictSecrets?: boolean | undefined }): AnchorCheckSummary => {
  const problems = [] as AnchorProblem[];
  const fileCache = new Map<string, string>();
  let checkedAnchors = 0;
  let knownAnchors = 0;
  const denyDir = options.denyDir ?? ".lion";
  for (const a of options.evidence) {
    if (!(((a.known) === undefined))) {
      knownAnchors += 1;
    } else {
      {
        const aPath = a.path;
        const aSnip = a.snippet;
        const aSubj = a.subject;
        if (!(((aPath) === undefined)) && !(((aSnip) === undefined))) {
          {
            checkedAnchors += 1;
            if ((options.strictSecrets !== false) && containsCredentialSecret(aSnip)) {
              (problems).push({ "kind": "credential_secret", "message": `Anchor snippet for \`${aSubj}\` appears to contain a hardcoded credential`, "path": aPath, "subject": aSubj });
            }
            const res = resolveAnchorFileSafe(options.repoRoot, aPath, denyDir);
            if (!(res.ok)) {
              (problems).push({ "kind": res.kind, "message": res.message, "path": aPath, "subject": aSubj });
            } else {
              {
                const fullPath = res.fullPath;
                const cached = (fileCache).get(fullPath);
                const bytesStr = !(((cached) === undefined)) ? cached : (readFileSync(fullPath)).toString("latin1");
                if ((cached) === undefined) {
                  (fileCache).set(fullPath, bytesStr);
                }
                const needle = (Buffer.from(aSnip, "utf8")).toString("latin1");
                if (!(bytesStr.includes(needle))) {
                  (problems).push({ "kind": "snippet_missing", "message": `the snippet does not appear byte-for-byte in \`${aPath}\``, "path": aPath, "subject": aSubj });
                }
              }
            }
          }
        }
      }
    }
  }
  const reflexion = [] as ReflexionEdge[];
  if (Boolean(options.reflexion)) {
    {
      const modeled = options.modeledEdges ?? [];
      const wsMap = discoverWorkspacePackageMap(options.repoRoot);
      const wsNames = new Set<string>(Array.from(wsMap.values()));
      const useWorkspaceGranularity = (wsNames.size > 0) && modeled.some(((e) => (wsNames).has(e.src) || (wsNames).has(e.tgt)));
      const staticEdges = useWorkspaceGranularity ? extractStaticWorkspaceEdges(options.repoRoot) : extractStaticImportEdges(options.repoRoot);
      const modeledSet = new Set<string>(modeled.map(((e) => `${e.src}->${e.tgt}`)));
      const staticSet = new Set<string>(staticEdges.map(((e) => `${e.src}->${e.tgt}`)));
      const allSet = new Set<string>([...(Array.from(modeledSet)), ...(Array.from(staticSet))]);
      const allKeys = Array.from(allSet);
      allKeys.sort();
      for (const key of allKeys) {
        {
          const parts = key.split("->");
          const src = parts[0] ?? "";
          const tgt = parts[1] ?? "";
          const status = classifyReflexionEdgeStatus((modeledSet).has(key), (staticSet).has(key));
          (reflexion).push({ "kind": "import", src, status, tgt });
          if (status === "divergent") {
            (problems).push({ "kind": "reflexion_divergence", "message": `unmodeled static edge \`${src}\` -> \`${tgt}\``, "path": src, "subject": key });
          }
        }
      }
    }
  }
  return { checkedAnchors, knownAnchors, "ok": ((problems).length === 0), problems, reflexion };
};

/** Canonically sorts pure declarative commutative fact/relation/rule blocks while strictly preserving imperative define/set!/begin statement order. */
export const canonicalizeDeclarativeForm = (program: unknown): unknown => {
  const sortObjKeys = (val: unknown): unknown => {
  if (Array.isArray(val)) {
    return val.map(((x) => sortObjKeys(x)));
  }
  if ((typeof (val) === "object" && (val) !== null && !Array.isArray(val)) && !(((val) === null))) {
    const rec = val as Record<string, unknown>;
    const sortedKeys = (Object.keys(rec)).sort();
    const entries = sortedKeys.map(((k) => [k, sortObjKeys((rec)[k])]));
    return Object.fromEntries(entries);
  }
  return val;
};
  if (!(Array.isArray(program)) || (program[0] !== "begin")) {
    return sortObjKeys(program);
  }
  const items = program.slice(1);
  const allDeclarative = items.every(((it) => (typeof (it) === "string") || (Array.isArray(it) && (typeof (it[0]) === "string") && isDeclarativeCommutativeHead(it[0]))));
  const normForm = (f: unknown): unknown => {
  const s = sortObjKeys(f);
  if (Array.isArray(s) && (s[0] === "fact")) {
    {
      const rows = s.slice(1);
      rows.sort(((a, b) => (JSON.stringify(a)).localeCompare(JSON.stringify(b))));
      return ["fact", ...(rows)];
    }
  }
  return s;
};
  const mapped = items.map(normForm);
  if (allDeclarative) {
    {
      const orderRank = (x: unknown): number => {
  if (!(Array.isArray(x))) {
    return 9;
  }
  if (x[0] === "schema") {
    return 1;
  }
  if (x[0] === "relation") {
    return 2;
  }
  if (x[0] === "fact") {
    return 3;
  }
  if (x[0] === "rule") {
    return 4;
  }
  if (x[0] === "invariant") {
    return 5;
  }
  return 8;
};
      mapped.sort(((a, b) => {
  const ra = orderRank(a);
  const rb = orderRank(b);
  if (ra !== rb) {
    return ra - rb;
  }
  return (JSON.stringify(a)).localeCompare(JSON.stringify(b));
}));
    }
  }
  return ["begin", ...(mapped)];
};

/** Formats a Lion JSON program into a deterministic, diff-friendly canonical one-fact-per-line string. */
export const formatCanonicalLionJson = (program: unknown): string => {
  const canon = canonicalizeDeclarativeForm(program);
  if (Array.isArray(canon) && (canon[0] === "begin")) {
    {
      const lines = ["[", "  \"begin\","];
      const forms = canon.slice(1);
      let i = 0;
      while (i < (forms).length) {
        {
          const f = forms[i];
          const comma = (i + 1) < (forms).length ? "," : "";
          if (Array.isArray(f) && (f[0] === "fact") && ((f).length > 2)) {
            {
              (lines).push("  [\"fact\",");
              let j = 1;
              while (j < (f).length) {
                {
                  const fc = (j + 1) < (f).length ? "," : "";
                  (lines).push(`    ${JSON.stringify(f[j])}${fc}`);
                  j += 1;
                }
              }
              (lines).push(`  ]${comma}`);
            }
          } else {
            (lines).push(`  ${JSON.stringify(f)}${comma}`);
          }
          i += 1;
        }
      }
      (lines).push("]");
      return `${lines.join("\n")}\n`;
    }
  }
  return `${JSON.stringify(canon, null, 2)}\n`;
};

/** Splits a Lion architecture program into separated canonical model.json and evidence.json programs. */
export const splitModelAndEvidence = (program: unknown): { readonly evidence: unknown; readonly model: unknown } => {
  if (!(Array.isArray(program)) || (program[0] !== "begin")) {
    return { "evidence": ["begin"], "model": program };
  }
  const modelForms = ["begin"] as unknown[];
  const evidenceFacts = [] as unknown[];
  for (const form of program.slice(1)) {
    if (Array.isArray(form) && (form[0] === "fact")) {
      {
        const kept = [] as unknown[];
        for (const atom of form.slice(1)) {
          if (Array.isArray(atom) && ((atom[0] === "anchor") || (atom[0] === "known_anchor"))) {
            (evidenceFacts).push(atom);
          } else {
            (kept).push(atom);
          }
        }
        if ((kept).length > 0) {
          (modelForms).push(["fact", ...(kept)]);
        }
      }
    } else {
      (modelForms).push(form);
    }
  }
  const evidenceProg = (evidenceFacts).length > 0 ? ["begin", ["fact", ...(evidenceFacts)]] : ["begin"];
  return { "evidence": evidenceProg, "model": modelForms };
};

/** Reads a file at gitRef:relPath using a hook-sanitized git environment, returning undefined when absent at base (for adoption PRs). */
export const loadGitRefFile = (repoRoot: string, gitRef: string, relPath: string): string | undefined => {
  try {
    return execFileSync("git", ["show", `${gitRef}:${relPath.replaceAll("\\", "/")}`], { "cwd": repoRoot, "encoding": "utf8", "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  } catch (_err) {
    return undefined;
  }
};

/** Encodes a viewer payload into a zero-server deflate-raw base64url URL fragment with format version and 16 KiB budget status. */
export const encodeShareFragment = (page: unknown, viewerUrl: string, lionVersion: string, route = "change"): ShareFragmentResult => {
  const envelope = JSON.stringify({ "format": SHARE_LINK_FORMAT, "lion": lionVersion, page });
  const deflated = deflateRawSync(Buffer.from(envelope, "utf8"), { "level": 9 });
  const b64 = (((deflated.toString("base64")).replaceAll("+", "-")).replaceAll("/", "_")).replace(/=+$/, "");
  const bytes = Buffer.byteLength(b64, "utf8");
  const url = `${viewerUrl}#${b64}~${route}`;
  return { bytes, "exceedsBudget": exceedsShareUrlBudget(bytes), "fragment": b64, url };
};

/** Decodes and allowlist-validates a zero-server deflate-raw base64url URL fragment payload. */
export const decodeShareFragment = (fragment: string): { readonly ok: true; readonly format: number; readonly lion: string; readonly page: unknown } | { readonly ok: false; readonly reason: string } => {
  try {
    {
      const rawPart = (fragment.split("~"))[0] ?? "";
      const b64 = (rawPart.replaceAll("-", "+")).replaceAll("_", "/");
      const text = (inflateRawSync(Buffer.from(b64, "base64"))).toString("utf8");
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const fmt = (parsed).format;
      const lionVer = (parsed).lion;
      if (!((typeof (fmt) === "number" && Number.isFinite(fmt))) || !((typeof (lionVer) === "string"))) {
        return { "ok": false, "reason": "Invalid fragment envelope" };
      }
      if (!(isShareableFormatVersion(fmt))) {
        return { "ok": false, "reason": `Unsupported fragment format version: ${fmt}` };
      }
      const checkWords = (x: unknown): boolean => {
  if (Array.isArray(x)) {
    return x.every(checkWords);
  }
  if ((typeof (x) === "object" && (x) !== null && !Array.isArray(x)) && !(((x) === null))) {
    return (Object.entries((x as Record<string, unknown>))).every(((entry) => {
  const k = entry[0];
  const v = entry[1];
  if (((k === "kind") || (k === "presence") || (k === "ch")) && (typeof (v) === "string") && !(isValidShareWord(k, v))) {
    return false;
  }
  return checkWords(v);
}));
  }
  return true;
};
      const page = (parsed).page;
      if (!(checkWords(page))) {
        return { "ok": false, "reason": "Fragment payload failed strict allowlist validation" };
      }
      return { "format": fmt, "lion": lionVer, "ok": true, page };
    }
  } catch (_err) {
    return { "ok": false, "reason": "Failed to decode deflate-raw fragment payload" };
  }
};

/** Renders a deterministic Markdown PR change report from a Lion database diff, separating semantic/derived impact from anchor-only churn with 120-char credential-scrubbed snippets. */
export const renderMarkdownPrDiffReport = (diff: Record<string, unknown>, options: MarkdownDiffOptions = {  }): string => {
  const cap = effectiveSnippetCap((options.snippetCap ?? SNIPPET_MAX_CHARS));
  const lines = ["# Architecture & Model Change", ""];
  const flattenDiffSection = (sec: unknown): { readonly added: readonly unknown[]; readonly removed: readonly unknown[] } => {
  const added = [] as unknown[];
  const removed = [] as unknown[];
  if (!((typeof (sec) === "object" && (sec) !== null && !Array.isArray(sec))) || ((sec) === null) || Array.isArray(sec)) {
    return { added, removed };
  }
  const rec = sec as Record<string, unknown>;
  const directAdded = (rec).added;
  const directRemoved = (rec).removed;
  if (Array.isArray(directAdded) || Array.isArray(directRemoved)) {
    return { "added": (Array.isArray(directAdded) ? directAdded : added), "removed": (Array.isArray(directRemoved) ? directRemoved : removed) };
  }
  for (const entry of Object.entries(rec)) {
    {
      const rel = entry[0];
      const val = entry[1];
      if ((typeof (val) === "object" && (val) !== null && !Array.isArray(val)) && !(((val) === null)) && !(Array.isArray(val))) {
        {
          const dRec = val as Record<string, unknown>;
          const rAdd = (dRec).added;
          const rRem = (dRec).removed;
          if (Array.isArray(rAdd)) {
            for (const row of rAdd) {
              (added).push((Array.isArray(row) ? [rel, ...(row)] : [rel, row]));
            }
          }
          if (Array.isArray(rRem)) {
            for (const row of rRem) {
              (removed).push((Array.isArray(row) ? [rel, ...(row)] : [rel, row]));
            }
          }
        }
      }
    }
  }
  return { added, removed };
};
  const factsFlat = flattenDiffSection((diff).facts);
  const addedFacts = factsFlat.added;
  const removedFacts = factsFlat.removed;
  const derivedFlat = flattenDiffSection((diff).derived);
  const addedDerived = derivedFlat.added;
  const removedDerived = derivedFlat.removed;
  const beforeEv = options.beforeEvidence ?? [];
  const afterEv = options.afterEvidence ?? [];
  const fmtEv = (a: CodeAnchorRecord): string => !(((a.known) === undefined)) ? `${a.subject} known | ${scrubCredentialSnippet(a.known, cap)}` : `${a.subject} at ${a.path ?? ""} | ${scrubCredentialSnippet((a.snippet ?? ""), cap)}`;
  const beforeKeys = new Set<string>(beforeEv.map(fmtEv));
  const afterKeys = new Set<string>(afterEv.map(fmtEv));
  const movedAdded = (Array.from(afterKeys)).filter(((k) => !((beforeKeys).has(k))));
  const movedRemoved = (Array.from(beforeKeys)).filter(((k) => !((afterKeys).has(k))));
  movedAdded.sort();
  movedRemoved.sort();
  const semanticCount = (addedFacts).length + ((removedFacts).length + ((addedDerived).length + (removedDerived).length));
  if (semanticCount === 0) {
    (lines).push((((movedAdded).length + (movedRemoved).length) > 0 ? `No semantic architecture change. Anchors moved: +${(movedAdded).length} / -${(movedRemoved).length}.` : "No semantic architecture change."));
  } else {
    (lines).push(`**Base facts:** +${(addedFacts).length} added, -${(removedFacts).length} removed. **Derived impact:** +${(addedDerived).length} added, -${(removedDerived).length} removed.`);
  }
  if (((addedFacts).length + (removedFacts).length) > 0) {
    {
      (lines).push("");
      (lines).push("## Facts");
      const aStrs = (addedFacts.map(((x) => JSON.stringify(x)))).sort();
      const rStrs = (removedFacts.map(((x) => JSON.stringify(x)))).sort();
      for (const s of aStrs) {
        (lines).push(`- added \`${scrubCredentialSnippet(s, cap)}\``);
      }
      for (const s of rStrs) {
        (lines).push(`- removed \`${scrubCredentialSnippet(s, cap)}\``);
      }
    }
  }
  if (((addedDerived).length + (removedDerived).length) > 0) {
    {
      (lines).push("");
      (lines).push("## Derived & Rule Impact");
      const daStrs = (addedDerived.map(((x) => JSON.stringify(x)))).sort();
      const drStrs = (removedDerived.map(((x) => JSON.stringify(x)))).sort();
      for (const s of daStrs) {
        (lines).push(`- newly derived \`${scrubCredentialSnippet(s, cap)}\``);
      }
      for (const s of drStrs) {
        (lines).push(`- no longer derived \`${scrubCredentialSnippet(s, cap)}\``);
      }
    }
  }
  if (((movedAdded).length + (movedRemoved).length) > 0) {
    {
      (lines).push("");
      (lines).push("## Anchors moved");
      (lines).push("<details>");
      (lines).push(`<summary>${(movedAdded).length + (movedRemoved).length} anchor line(s) changed</summary>`);
      (lines).push("");
      for (const m of movedRemoved) {
        (lines).push(`- removed \`${m}\``);
      }
      for (const m of movedAdded) {
        (lines).push(`- added \`${m}\``);
      }
      (lines).push("");
      (lines).push("</details>");
    }
  }
  const shareUrl = options.shareUrl;
  if (!(((shareUrl) === undefined))) {
    {
      (lines).push("");
      (lines).push(`[Open in the viewer](${shareUrl})`);
    }
  }
  return `${lines.join("\n")}\n`;
};

/** Projects a declarative Lion architecture program (node/group/member/edge facts) into an allowlist-valid static-viewer graph payload, or passes through an existing graph payload unchanged. */
export const projectArchitectureModelToGraph = (parsed: unknown, title = "Lion Architecture"): Record<string, unknown> => {
  if ((typeof (parsed) === "object" && (parsed) !== null && !Array.isArray(parsed)) && !(((parsed) === null)) && !(Array.isArray(parsed)) && Array.isArray(((parsed as Record<string, unknown>)).nodes)) {
    return parsed as Record<string, unknown>;
  }
  const nodeMap = new Map<string, Record<string, unknown>>();
  const groupMap = new Map<string, Record<string, unknown>>();
  const memberMap = new Map<string, string>();
  const edges = [] as Record<string, unknown>[];
  const unwrap = (v: unknown): unknown => Array.isArray(v) && ((v).length === 2) && (v[0] === "quote") ? v[1] : v;
  const safeKind = (raw: string, fallback: string): string => isValidShareWord("kind", raw) ? raw : fallback;
  const safePresence = (raw: string): string => isValidShareWord("presence", raw) ? raw : "observed";
  const presenceToCh = (pres: string): string => {
  if (pres === "planned") {
    return "add";
  }
  if (pres === "removed") {
    return "del";
  }
  return "same";
};
  if (Array.isArray(parsed) && (parsed[0] === "begin")) {
    for (const form of parsed.slice(1)) {
      if (Array.isArray(form) && (form[0] === "fact")) {
        for (const atom of form.slice(1)) {
          if (Array.isArray(atom) && (typeof (atom[0]) === "string")) {
            {
              const rel = atom[0] as string;
              if ((rel === "node") && ((atom).length >= 2)) {
                {
                  const id = String(unwrap(atom[1]));
                  const label = (atom).length >= 3 ? String(unwrap(atom[2])) : id;
                  const rawKind = (atom).length >= 4 ? String(unwrap(atom[3])) : "package";
                  const rawPres = (atom).length >= 5 ? String(unwrap(atom[4])) : "observed";
                  const pres = safePresence(rawPres);
                  const kind = safeKind(rawKind, "package");
                  (nodeMap).set(id, { "ch": presenceToCh(pres), "group": "", id, kind, label, "presence": pres, "subtitle": kind });
                }
              }
              if ((rel === "group") && ((atom).length >= 2)) {
                {
                  const gid = String(unwrap(atom[1]));
                  const glabel = (atom).length >= 3 ? String(unwrap(atom[2])) : gid;
                  const gparent = (atom).length >= 4 ? String(unwrap(atom[3])) : "";
                  (groupMap).set(gid, { "id": gid, "label": glabel, "parent": gparent });
                }
              }
              if ((rel === "member") && ((atom).length >= 3)) {
                (memberMap).set(String(unwrap(atom[1])), String(unwrap(atom[2])));
              }
              if ((rel === "edge") && ((atom).length >= 3)) {
                {
                  const src = String(unwrap(atom[1]));
                  const tgt = String(unwrap(atom[2]));
                  const rawKind = (atom).length >= 4 ? String(unwrap(atom[3])) : "import";
                  const rawPres = (atom).length >= 5 ? String(unwrap(atom[4])) : "observed";
                  const via = (atom).length >= 6 ? String(unwrap(atom[5])) : "";
                  const pres = safePresence(rawPres);
                  const kind = safeKind(rawKind, "import");
                  const eLabel = via.length > 0 ? `${kind} via ${via}` : kind;
                  (edges).push({ "ch": presenceToCh(pres), "from": src, kind, "label": eLabel, "presence": pres, "to": tgt });
                }
              }
            }
          }
        }
      }
    }
  }
  for (const nPair of nodeMap.entries()) {
    {
      const nid = nPair[0];
      const nObj = nPair[1];
      const grp = (memberMap).get(nid);
      if (!(((grp) === undefined))) {
        nObj.group = grp;
      }
    }
  }
  return { edges, "groups": Array.from(groupMap.values()), "nodes": Array.from(nodeMap.values()), title };
};

/** Computes baseline-graph blast-radius impact (schema_breaking_change, message_removed, producer_removed, consumer_removed) using @lionlang/core schema/includes? directional compatibility. */
export const diffArchitectureCatalogs = (baseline: ArchCatalogSnapshot, proposed: ArchCatalogSnapshot, strategy = "BACKWARD"): ArchitectureDiffBlastRadiusReport => {
  return computeArchitectureDiffBlastRadius(baseline, proposed, strategy);
};

/** Formats an ArchitectureDiffBlastRadiusReport as PR Markdown. */
export const renderArchitectureBlastRadiusMarkdown = (report: ArchitectureDiffBlastRadiusReport): string => {
  return renderArchitectureDiffMarkdown(report);
};

/** Checks directional schema compatibility via @lionlang/core schema/includes? with reader-default normalization. */
export const checkContractSchemaCompat = (oldSchema: unknown, newSchema: unknown, strategy = "BACKWARD"): SchemaCompatCheckResult => {
  return checkDirectionalSchemaCompat(oldSchema, newSchema, strategy);
};
