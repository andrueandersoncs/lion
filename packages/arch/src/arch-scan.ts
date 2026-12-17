/**
 * Symlink-safe code-snippet anchor path resolution, credential hygiene,
 * static file/workspace import scanning, and sanitized git-ref loading.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isPlainObject } from "@lionlang/core";
import {
  effectiveSnippetCap,
  type ReflexionStatus,
  SNIPPET_MAX_CHARS,
} from "./arch-kernel.ts";

const CREDENTIAL_URI_RE = /:\/\/([^\s:/$]+):([^\s/@$]+)@/g;
const CREDENTIAL_TOKEN_RE =
  /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{16,}|(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[^\s"'$}{]{8,})/gi;
const TS_IMPORT_RE = /from\s+["']([^"']+)["']/g;

const REPO_GIT_ENV_KEYS = new Set<string>([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
]);

export interface CodeAnchorRecord {
  readonly known?: string | undefined;
  readonly path?: string | undefined;
  readonly snippet?: string | undefined;
  readonly subject: string;
}

export interface AnchorProblem {
  readonly kind:
    | "missing_file"
    | "symlink_rejected"
    | "case_mismatch"
    | "path_invalid"
    | "self_reference"
    | "snippet_missing"
    | "credential_secret"
    | "reflexion_divergence";
  readonly message: string;
  readonly path?: string | undefined;
  readonly subject: string;
}

export interface ModeledEdge {
  readonly kind: string;
  readonly src: string;
  readonly tgt: string;
}

export interface StaticEdge {
  readonly src: string;
  readonly tgt: string;
}

export interface ReflexionEdge {
  readonly kind: string;
  readonly src: string;
  readonly status: ReflexionStatus;
  readonly tgt: string;
}

export interface AnchorCheckSummary {
  readonly checkedAnchors: number;
  readonly knownAnchors: number;
  readonly ok: boolean;
  readonly problems: readonly AnchorProblem[];
  readonly reflexion: readonly ReflexionEdge[];
}

/** Returns a copy of sourceEnv stripped of repository-pinning GIT_* hook variables. */
export const cleanGitEnv = (
  sourceEnv?: Readonly<Record<string, string | undefined>>
): NodeJS.ProcessEnv => {
  const base = sourceEnv ?? process.env;
  const pairs: [string, string | undefined][] = [];
  for (const entry of Object.entries(base)) {
    if (!REPO_GIT_ENV_KEYS.has(entry[0])) {
      pairs.push(entry);
    }
  }
  return Object.fromEntries(pairs) as NodeJS.ProcessEnv;
};

/** Returns true iff text contains an embedded URI credential or API secret pattern (ignoring ${VAR} placeholders). */
export const containsCredentialSecret = (text: string): boolean => {
  CREDENTIAL_URI_RE.lastIndex = 0;
  CREDENTIAL_TOKEN_RE.lastIndex = 0;
  return CREDENTIAL_URI_RE.test(text) || CREDENTIAL_TOKEN_RE.test(text);
};

/** Redacts credential secrets and caps a code snippet excerpt cleanly for PR Markdown reports. */
export const scrubCredentialSnippet = (
  text: string,
  maxChars: number = SNIPPET_MAX_CHARS
): string => {
  const cap = effectiveSnippetCap(maxChars);
  CREDENTIAL_URI_RE.lastIndex = 0;
  CREDENTIAL_TOKEN_RE.lastIndex = 0;
  const clean = text
    .trim()
    .replace(CREDENTIAL_URI_RE, "://[REDACTED]@")
    .replace(CREDENTIAL_TOKEN_RE, "[REDACTED]");
  if (clean.length <= cap) {
    return clean;
  }
  return `${clean.slice(0, cap - 3)}...`;
};

/** Finds the nearest directory at or above startDir holding .git (directory or worktree file). */
export const findGitRoot = (startDir: string): string | undefined => {
  let cur = resolve(startDir);
  while (true) {
    if (existsSync(join(cur, ".git"))) {
      return cur;
    }
    const parent = dirname(cur);
    if (parent === cur) {
      return undefined;
    }
    cur = parent;
  }
};

/** Resolves a verbatim anchor path (relative to repoRoot or leading '/' relative to gitRoot), rejecting symlinks, '..', backslashes, case mismatches, and model-directory self-references. */
export const resolveAnchorFileSafe = (
  repoRoot: string,
  rawPath: string,
  denyDir = ".lion"
):
  | { readonly ok: true; readonly fullPath: string }
  | {
      readonly ok: false;
      readonly kind: AnchorProblem["kind"];
      readonly message: string;
    } => {
  if (rawPath.includes("\\")) {
    return {
      kind: "path_invalid",
      message: `\`${rawPath}\` must use / as its separator`,
      ok: false,
    };
  }
  const fromGit = rawPath.startsWith("/");
  const trimmed = fromGit ? rawPath.slice(1) : rawPath;
  const segments = trimmed.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return {
      kind: "path_invalid",
      message: `\`${rawPath}\` has an empty, . or .. segment`,
      ok: false,
    };
  }
  const rootReal = existsSync(repoRoot)
    ? realpathSync(repoRoot)
    : resolve(repoRoot);
  const gitRoot = fromGit ? findGitRoot(rootReal) : undefined;
  if (fromGit && gitRoot === undefined) {
    return {
      kind: "path_invalid",
      message: `\`${rawPath}\` starts with /, but no .git root exists`,
      ok: false,
    };
  }
  const base = fromGit ? (gitRoot as string) : rootReal;
  let cur = base;
  for (const seg of segments) {
    if (!existsSync(cur)) {
      return {
        kind: "missing_file",
        message: `\`${rawPath}\` does not exist`,
        ok: false,
      };
    }
    const entries = readdirSync(cur);
    if (!entries.includes(seg)) {
      const ciHit = entries.some((e) => e.toLowerCase() === seg.toLowerCase());
      return {
        kind: ciHit ? "case_mismatch" : "missing_file",
        message: ciHit
          ? `\`${rawPath}\` failed exact case match`
          : `\`${rawPath}\` does not exist`,
        ok: false,
      };
    }
    cur = join(cur, seg);
    if (lstatSync(cur).isSymbolicLink()) {
      return {
        kind: "symlink_rejected",
        message: `\`${rawPath}\` traverses a symbolic link`,
        ok: false,
      };
    }
  }
  const targetReal = realpathSync(cur);
  const baseReal = realpathSync(base);
  const relFromBase = relative(baseReal, targetReal);
  if (relFromBase.startsWith("..") || isAbsolute(relFromBase)) {
    return {
      kind: "symlink_rejected",
      message: `\`${rawPath}\` resolves outside repository root`,
      ok: false,
    };
  }
  const denyNorm = denyDir.replace(/^\/+|\/+$/g, "");
  const relFromRepo = relative(rootReal, targetReal).replaceAll("\\", "/");
  if (
    denyNorm.length > 0 &&
    (relFromRepo === denyNorm || relFromRepo.startsWith(`${denyNorm}/`))
  ) {
    return {
      kind: "self_reference",
      message: `\`${rawPath}\` is inside denied model directory \`${denyNorm}/\``,
      ok: false,
    };
  }
  if (!statSync(cur).isFile()) {
    return {
      kind: "missing_file",
      message: `\`${rawPath}\` is not a regular file`,
      ok: false,
    };
  }
  return { fullPath: cur, ok: true };
};

const extractImportsFromText = (fileName: string, text: string): string[] => {
  const specs: string[] = [];
  if (fileName.endsWith(".lion.json")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isPlainObject(parsed) && Array.isArray(parsed.imports)) {
        for (const imp of parsed.imports) {
          if (isPlainObject(imp) && typeof imp.from === "string") {
            specs.push(imp.from);
          }
        }
      }
    } catch {
      // Ignore malformed JSON during best-effort static scanning
    }
    return specs;
  }
  TS_IMPORT_RE.lastIndex = 0;
  let match = TS_IMPORT_RE.exec(text);
  while (match !== null) {
    const spec = match[1];
    if (typeof spec === "string") {
      specs.push(spec);
    }
    match = TS_IMPORT_RE.exec(text);
  }
  return specs;
};

/** Statically extracts directed module import edges from `.ts` and `.lion.json` files for two-sided Reflexion checking. */
export const extractStaticImportEdges = (
  repoRoot: string
): readonly StaticEdge[] => {
  const edges: StaticEdge[] = [];
  const seen = new Set<string>();
  const recordEdge = (src: string, tgt: string): void => {
    const key = `${src}->${tgt}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push({ src, tgt });
    }
  };
  const walk = (dir: string): void => {
    if (!existsSync(dir)) {
      return;
    }
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const ename = ent.name;
      if (ename === "node_modules" || ename === ".git" || ename === "dist") {
        continue;
      }
      const full = join(dir, ename);
      if (ent.isDirectory()) {
        walk(full);
      } else if (
        ent.isFile() &&
        (ename.endsWith(".ts") || ename.endsWith(".lion.json"))
      ) {
        const src = relative(repoRoot, full).replaceAll("\\", "/");
        const text = readFileSync(full, "utf8");
        for (const tgt of extractImportsFromText(ename, text)) {
          recordEdge(src, tgt);
        }
      }
    }
  };
  walk(repoRoot);
  return edges;
};

/** Maps workspace subdirectory names under `packages/` to their `package.json` package names. */
export const discoverWorkspacePackageMap = (
  repoRoot: string
): ReadonlyMap<string, string> => {
  const dirToPkg = new Map<string, string>();
  const pkgsDir = join(repoRoot, "packages");
  if (!existsSync(pkgsDir)) {
    return dirToPkg;
  }
  for (const ent of readdirSync(pkgsDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) {
      continue;
    }
    const pkgJsonPath = join(pkgsDir, ent.name, "package.json");
    if (!existsSync(pkgJsonPath)) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
      if (
        isPlainObject(parsed) &&
        typeof parsed.name === "string" &&
        parsed.name.length > 0
      ) {
        dirToPkg.set(ent.name, parsed.name);
      }
    } catch {
      // Ignore unreadable package.json files
    }
  }
  return dirToPkg;
};

/** Statically extracts cross-package workspace import edges across `packages/*` non-test `.ts` and `.lion.json` files. */
export const extractStaticWorkspaceEdges = (
  repoRoot: string
): readonly StaticEdge[] => {
  const dirToPkg = discoverWorkspacePackageMap(repoRoot);
  const edges: StaticEdge[] = [];
  if (dirToPkg.size === 0) {
    return edges;
  }
  const pkgNames = new Set<string>(dirToPkg.values());
  const pkgsRoot = join(repoRoot, "packages");
  const seen = new Set<string>();

  const resolvePkg = (
    spec: string,
    fileDir: string,
    srcDir: string
  ): string | undefined => {
    if (spec.startsWith("..")) {
      const resolved = resolve(fileDir, spec);
      const relPkg = relative(pkgsRoot, resolved).replaceAll("\\", "/");
      const firstSeg = relPkg.split("/")[0] ?? "";
      return firstSeg === srcDir ? undefined : dirToPkg.get(firstSeg);
    }
    if (pkgNames.has(spec)) {
      return spec;
    }
    const parts = spec.split("/");
    const p0 = parts[0] ?? "";
    if (p0.startsWith("@") && parts.length >= 2) {
      const scoped = `${p0}/${parts[1] ?? ""}`;
      if (pkgNames.has(scoped)) {
        return scoped;
      }
    }
    return undefined;
  };

  const recordPkgEdge = (srcPkg: string, tgtPkg: string | undefined): void => {
    if (tgtPkg !== undefined && tgtPkg !== srcPkg) {
      const key = `${srcPkg}->${tgtPkg}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push({ src: srcPkg, tgt: tgtPkg });
      }
    }
  };

  for (const [srcDir, srcPkg] of dirToPkg.entries()) {
    const walkPkg = (dir: string): void => {
      if (!existsSync(dir)) {
        return;
      }
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const ename = ent.name;
        if (
          ename === "node_modules" ||
          ename === ".git" ||
          ename === "dist" ||
          ename === "tests" ||
          ename === ".cache"
        ) {
          continue;
        }
        const full = join(dir, ename);
        if (ent.isDirectory()) {
          walkPkg(full);
        } else if (
          ent.isFile() &&
          !ename.endsWith(".test.ts") &&
          (ename.endsWith(".ts") || ename.endsWith(".lion.json"))
        ) {
          const text = readFileSync(full, "utf8");
          const fDir = dirname(full);
          for (const spec of extractImportsFromText(ename, text)) {
            recordPkgEdge(srcPkg, resolvePkg(spec, fDir, srcDir));
          }
        }
      }
    };
    walkPkg(join(pkgsRoot, srcDir));
  }

  edges.sort((a, b) =>
    `${a.src}->${a.tgt}`.localeCompare(`${b.src}->${b.tgt}`)
  );
  return edges;
};

/** Reads a file at `gitRef:relPath` using a hook-sanitized git environment, returning undefined when absent at base (for adoption PRs). */
export const loadGitRefFile = (
  repoRoot: string,
  gitRef: string,
  relPath: string
): string | undefined => {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
  const commit = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${gitRef}^{commit}`
  ).trim();
  const name = relPath.replaceAll("\\", "/");
  return git(
    "ls-tree",
    "-z",
    "--full-tree",
    commit,
    "--",
    `:(top,literal)${name}`
  ) === ""
    ? undefined
    : git("show", `${commit}:${name}`);
};
