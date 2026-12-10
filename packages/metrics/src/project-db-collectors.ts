/**
 * Lossless cross-domain fact collectors for the Unified Lion Project Database.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { cleanGitEnv, resolveGitCommonDir } from "./git-env.ts";
import {
  isProdProjectDbWriteBlocked,
  shouldUseEnvProjectDb,
} from "./merge-queue-lock-kernel.ts";
import { readMap } from "./reach.ts";
import { REPOSITORY } from "./sources.ts";

interface RawHistoryClaim {
  readonly says?: {
    readonly area?: unknown;
    readonly because?: unknown;
    readonly behavior?: unknown;
    readonly chose?: unknown;
    readonly decision?: unknown;
    readonly feature?: unknown;
    readonly holds?: unknown;
    readonly is?: unknown;
    readonly kind?: unknown;
    readonly predicts?: readonly { readonly behavior?: unknown }[];
    readonly present?: unknown;
    readonly rule?: unknown;
    readonly statement?: unknown;
  };
}

export const PROJECT_DB_SCHEMA_VERSION = 3;

const q = (s: string): readonly ["quote", string] => ["quote", s] as const;

const unwrapAtomStr = (v: unknown): string => {
  if (Array.isArray(v) && v[0] === "quote" && typeof v[1] === "string") {
    return v[1];
  }
  if (typeof v === "string") {
    return v;
  }
  if (typeof v === "number" || typeof v === "boolean") {
    return String(v);
  }
  return "";
};

const walkJsonFiles = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      out.push(full);
    }
  }
  return out.sort();
};

/** Computes a short SHA-256 content hash for a repo file (or empty string if missing). */
export const hashRepoFile = (repoRoot: string, relPath: string): string => {
  const full = join(repoRoot, relPath);
  if (!(existsSync(full) && statSync(full).isFile())) {
    return "";
  }
  return createHash("sha256")
    .update(readFileSync(full))
    .digest("hex")
    .slice(0, 16);
};

/** Computes a deterministic cache key reflecting HEAD + working-tree status for WAL refresh. */
export const computeProjectTreeKey = (repoRoot: string): string => {
  const head = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (head.status === 0 && (head.stdout ?? "").trim().length > 0) {
    const status = spawnSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: cleanGitEnv(),
    });
    const dirtyDigest = createHash("sha256")
      .update(status.stdout ?? "")
      .digest("hex")
      .slice(0, 12);
    return `${((head.stdout ?? "").trim()).slice(0, 12)}:${dirtyDigest}`;
  }
  const h = createHash("sha256");
  for (const rel of ["history/notes", "policy/friction", "research/steps"]) {
    const dir = join(repoRoot, rel);
    if (existsSync(dir)) {
      h.update(rel);
      for (const f of readdirSync(dir).sort()) {
        h.update(f);
      }
    }
  }
  return `nogit:${(h.digest("hex")).slice(0, 16)}`;
};

const extractProbePathsFromExpr = (expr: unknown, out: Set<string>): void => {
  if (!Array.isArray(expr)) {
    return;
  }
  const head = expr[0];
  const isRepoRead =
    head === "repo/read" ||
    head === "repo/json" ||
    head === "repo/exports" ||
    head === "repo/files";
  if (isRepoRead) {
    const arg = expr[1];
    if (typeof arg === "string" && !arg.startsWith("?")) {
      out.add(arg);
    } else if (
      Array.isArray(arg) &&
      arg[0] === "quote" &&
      typeof arg[1] === "string"
    ) {
      out.add(arg[1]);
    }
  }
  for (const child of expr) {
    extractProbePathsFromExpr(child, out);
  }
};

const loadProbeBehaviorPaths = (repoRoot: string): Map<string, Set<string>> => {
  const map = new Map<string, Set<string>>();
  const files = walkJsonFiles(join(repoRoot, "history/research/probes"));
  const legacy = join(repoRoot, "history/research/probes.json");
  if (existsSync(legacy)) {
    files.push(legacy);
  }
  for (const file of files) {
    let entries = undefined as unknown;
    try {
      entries = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      continue;
    }
    if (!Array.isArray(entries)) {
      continue;
    }
    for (const item of entries) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const rec = item as {
        readonly case?: unknown;
        readonly feature?: unknown;
        readonly program?: unknown;
      };
      const key =
        typeof rec.case === "string"
          ? rec.case
          : typeof rec.feature === "string"
            ? rec.feature
            : undefined;
      if (key === undefined) {
        continue;
      }
      const paths = map.get(key) ?? new Set<string>();
      extractProbePathsFromExpr(rec.program, paths);
      if (paths.size > 0) {
        map.set(key, paths);
      }
    }
  }
  return map;
};

const walkLionFacts = (
  node: unknown,
  onFact: (factAtom: readonly unknown[]) => void
): void => {
  if (!Array.isArray(node)) {
    return;
  }
  if (node[0] === "fact") {
    for (const raw of node.slice(1)) {
      if (Array.isArray(raw) && typeof raw[0] === "string") {
        onFact(raw);
      }
    }
    return;
  }
  for (const child of node) {
    walkLionFacts(child, onFact);
  }
};

/** Collects lossless hist/* facts plus backwards-compatible history_decision and history_release. */
export const collectUnifiedHistoryAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];
  const notesDir = join(repoRoot, "history/notes");
  const probePaths = loadProbeBehaviorPaths(repoRoot);
  const seenRuleFiles = new Set<string>();
  if (existsSync(notesDir)) {
    for (const file of readdirSync(notesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const id = file.slice(0, -5);
      let doc = undefined as
        | {
            readonly claims?: readonly RawHistoryClaim[];
            readonly title?: unknown;
          }
        | undefined;
      try {
        doc = JSON.parse(readFileSync(join(notesDir, file), "utf8")) as {
          readonly claims?: readonly RawHistoryClaim[];
          readonly title?: unknown;
        };
      } catch (err) {
        continue;
      }
      if (doc === undefined) {
        continue;
      }
      const title = typeof doc.title === "string" ? doc.title : id;
      let noteArea = "general";
      let firstChose = "";
      for (const claim of doc.claims ?? []) {
        const s = claim.says;
        if (s === undefined) {
          continue;
        }
        const area = typeof s.area === "string" ? s.area : "general";
        if (noteArea === "general" && area !== "general") {
          noteArea = area;
        }
        if (typeof s.decision === "string") {
          const chose = typeof s.chose === "string" ? s.chose : "";
          const because = typeof s.because === "string" ? s.because : "";
          if (firstChose === "") {
            firstChose = chose;
          }
          atoms.push([
            "hist/decision",
            q(id),
            q(s.decision),
            q(area),
            q(chose),
            q(because),
          ]);
        }
        if (typeof s.rule === "string") {
          const stmt = typeof s.statement === "string" ? s.statement : s.rule;
          atoms.push([
            "hist/rule",
            q(id),
            q(s.rule),
            q(area),
            q(stmt),
            s.holds !== false,
          ]);
          for (const pred of s.predicts ?? []) {
            if (typeof pred.behavior !== "string") {
              continue;
            }
            for (const p of probePaths.get(pred.behavior) ?? []) {
              const edgeKey = `${s.rule}\u0000${p}`;
              if (!seenRuleFiles.has(edgeKey)) {
                seenRuleFiles.add(edgeKey);
                atoms.push(["hist/rule_file", q(s.rule), q(p)]);
              }
            }
          }
        }
        if (typeof s.behavior === "string") {
          atoms.push([
            "hist/behavior",
            q(id),
            q(s.behavior),
            q(area),
            q(typeof s.is === "string" ? s.is : ""),
          ]);
        }
        if (typeof s.feature === "string") {
          atoms.push([
            "hist/feature",
            q(id),
            q(s.feature),
            q(typeof s.kind === "string" ? s.kind : "feature"),
            s.present !== false,
          ]);
        }
      }
      atoms.push(["hist/note", q(id), q(title), q(noteArea)]);
      atoms.push([
        "history_decision",
        q(id),
        q(title),
        q(noteArea),
        q(firstChose),
      ]);
    }
  }
  const releasesDir = join(repoRoot, "history/releases");
  if (existsSync(releasesDir)) {
    for (const file of readdirSync(releasesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const id = file.slice(0, -5);
      const rel = JSON.parse(readFileSync(join(releasesDir, file), "utf8")) as {
        readonly ships?: readonly {
          readonly name?: unknown;
          readonly version?: unknown;
        }[];
      };
      for (const item of rel.ships ?? []) {
        if (typeof item.name === "string" && typeof item.version === "string") {
          atoms.push(["hist/release", q(id), q(item.name), q(item.version)]);
          atoms.push(["history_release", q(id), q(item.name), q(item.version)]);
        }
      }
    }
  }
  return atoms;
};

/** Collects lossless res/* facts directly from research/steps/*.json. */
export const collectUnifiedResearchAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];
  const stepFiles = walkJsonFiles(join(repoRoot, "research/steps"));
  const fallbackModel = join(repoRoot, "research/model.json");
  const filesToScan =
    stepFiles.length > 0
      ? stepFiles
      : existsSync(fallbackModel)
        ? [fallbackModel]
        : [];
  const seenOffers = new Set<string>();
  for (const file of filesToScan) {
    let parsed = undefined as unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      continue;
    }
    walkLionFacts(parsed, (raw) => {
      const rel = raw[0];
      if (rel === "source" && raw.length >= 6) {
        const id = unwrapAtomStr(raw[1]);
        const title = unwrapAtomStr(raw[3]);
        const pub = unwrapAtomStr(raw[4]);
        const kind = unwrapAtomStr(raw[5]);
        atoms.push(["res/source", q(id), q(title), q(pub), q(kind)]);
        atoms.push(["research_source", q(id), q(title), q(pub), q(kind)]);
      } else if (rel === "assumption" && raw.length >= 3) {
        const id = unwrapAtomStr(raw[1]);
        const stmt = unwrapAtomStr(raw[2]);
        atoms.push(["res/assumption", q(id), q(stmt)]);
        atoms.push(["research_assumption", q(id), q(stmt)]);
      } else if (rel === "lead" && raw.length >= 3) {
        const id = unwrapAtomStr(raw[1]);
        const stmt = unwrapAtomStr(raw[2]);
        atoms.push(["res/lead", q(id), q(stmt)]);
        atoms.push(["research_lead", q(id), q(stmt)]);
      } else if (rel === "candidate" && raw.length >= 3) {
        atoms.push([
          "res/candidate",
          q(unwrapAtomStr(raw[1])),
          q(unwrapAtomStr(raw[2])),
          q(raw.length >= 4 ? unwrapAtomStr(raw[3]) : "general"),
        ]);
      } else if (rel === "caveat" && raw.length >= 5) {
        atoms.push([
          "res/caveat",
          q(unwrapAtomStr(raw[1])),
          q(unwrapAtomStr(raw[2])),
          q(unwrapAtomStr(raw[3])),
          q(unwrapAtomStr(raw[4])),
        ]);
      } else if (rel === "offers" && raw.length >= 3) {
        const cand = unwrapAtomStr(raw[1]);
        const feat = unwrapAtomStr(raw[2]);
        const key = `${cand}\u0000${feat}`;
        if (!seenOffers.has(key)) {
          seenOffers.add(key);
          atoms.push(["res/offer", q(cand), q(feat)]);
        }
      } else if (rel === "lion" && raw.length >= 3) {
        atoms.push([
          "res/lion_has",
          q(unwrapAtomStr(raw[1])),
          raw[2] === true || unwrapAtomStr(raw[2]) === "true",
        ]);
      }
    });
  }
  return atoms;
};

/** Collects pol/friction and pol/invariant_file facts from policy/. */
export const collectUnifiedPolicyAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];
  const frictionFiles: string[] = [];
  const legacyFriction = join(repoRoot, "policy/friction.json");
  if (existsSync(legacyFriction)) {
    frictionFiles.push(legacyFriction);
  }
  for (const f of walkJsonFiles(join(repoRoot, "policy/friction"))) {
    frictionFiles.push(f);
  }
  for (const file of frictionFiles) {
    let parsed = undefined as unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      continue;
    }
    walkLionFacts(parsed, (raw) => {
      if (raw[0] === "friction_lesson" && raw.length >= 7) {
        atoms.push([
          "pol/friction",
          q(unwrapAtomStr(raw[1])),
          q(unwrapAtomStr(raw[2])),
          q(unwrapAtomStr(raw[3])),
          q(unwrapAtomStr(raw[4])),
          q(unwrapAtomStr(raw[5])),
          q(unwrapAtomStr(raw[6])),
        ]);
      }
    });
  }
  for (const file of walkJsonFiles(join(repoRoot, "policy/invariants"))) {
    const rel = relative(repoRoot, file).replaceAll("\\", "/");
    const topic = rel.slice(18, -5);
    atoms.push(["pol/invariant_file", q(topic), q(rel)]);
  }
  return atoms;
};

/** Collects doc/guideline and doc/page facts from docs-model/. */
export const collectUnifiedDocsAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];
  const guidelinesPath = join(repoRoot, "docs-model/repo/guidelines.json");
  if (existsSync(guidelinesPath)) {
    try {
      const parsed = JSON.parse(readFileSync(guidelinesPath, "utf8"));
      walkLionFacts(parsed, (raw) => {
        if (raw[0] === "guideline" && raw.length >= 6) {
          atoms.push([
            "doc/guideline",
            q(unwrapAtomStr(raw[1])),
            q(unwrapAtomStr(raw[2])),
            q(unwrapAtomStr(raw[4])),
            q(unwrapAtomStr(raw[5])),
          ]);
        }
      });
    } catch (err) {}
  }
  for (const file of walkJsonFiles(join(repoRoot, "docs-model/pages"))) {
    const rel = relative(repoRoot, file).replaceAll("\\", "/");
    const id = rel.slice(17, -5);
    const parts = id.split("/");
    const section = parts.length > 1 ? (parts[0] ?? "docs") : "docs";
    let title = id;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8")) as {
        readonly title?: unknown;
      };
      if (typeof doc.title === "string") {
        title = doc.title;
      }
    } catch (err) {}
    atoms.push(["doc/page", q(id), q(section), q(title), q(rel)]);
  }
  return atoms;
};

/** Collects code/spec_target, code/reaches, and code/file_hash facts. */
export const collectUnifiedCodeAtoms = (
  repoRoot: string,
  options: {
    readonly hashPaths?: readonly string[];
    readonly includeReach?: boolean;
  } = {}
): unknown[] => {
  const atoms: unknown[] = [];
  const specTargets = new Set<string>();
  for (const file of walkJsonFiles(join(repoRoot, "specs"))) {
    if (!file.endsWith(".lion.json")) {
      continue;
    }
    try {
      const spec = JSON.parse(readFileSync(file, "utf8")) as {
        readonly target?: unknown;
      };
      if (typeof spec.target === "string") {
        const specRel = relative(repoRoot, file).replaceAll("\\", "/");
        atoms.push(["code/spec_target", q(specRel), q(spec.target)]);
        specTargets.add(spec.target);
      }
    } catch (err) {}
  }
  if (options.includeReach !== false) {
    try {
      const reach = readMap();
      if (reach !== undefined) {
        const seen = new Set<string>();
        for (const t of reach.tests) {
          for (const src of t.reaches) {
            const key = `${t.test}\u0000${src}`;
            if (!seen.has(key)) {
              seen.add(key);
              atoms.push(["code/reaches", q(t.test), q(src)]);
            }
          }
        }
      }
    } catch (err) {}
  }
  const toHash = new Set<string>(options.hashPaths ?? []);
  for (const t of specTargets) {
    toHash.add(t);
  }
  for (const rel of toHash) {
    const hash = hashRepoFile(repoRoot, rel);
    if (hash.length > 0) {
      atoms.push(["code/file_hash", q(rel), q(hash)]);
    }
  }
  return atoms;
};

/** Collects read-only imp/note summaries from improvement/notes/*.json while keeping the pinned judge isolated. */
export const collectUnifiedImprovementAtoms = (repoRoot: string): unknown[] => {
  const atoms: unknown[] = [];
  const notesDir = join(repoRoot, "improvement/notes");
  if (!existsSync(notesDir)) {
    return atoms;
  }
  for (const file of readdirSync(notesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const id = file.slice(0, -5);
    try {
      const doc = JSON.parse(readFileSync(join(notesDir, file), "utf8")) as {
        readonly label?: unknown;
        readonly tries?: unknown;
      };
      atoms.push([
        "imp/note",
        q(id),
        q(typeof doc.label === "string" ? doc.label : id),
        q(typeof doc.tries === "string" ? doc.tries : ""),
      ]);
    } catch (err) {}
  }
  return atoms;
};

const canonicalPathSafe = (p: string): string => {
  try {
    return realpathSync(p);
  } catch (err1) {
    try {
      return join(realpathSync(dirname(p)), basename(p));
    } catch (err2) {
      return resolve(p);
    }
  }
};

const resolveGitCommonDirSafe = (dir: string): string => {
  const common = resolveGitCommonDir(dir);
  return common === undefined ? "" : canonicalPathSafe(common);
};

/** Resolves the shared multi-worktree SQLite Project DB path: explicit override > scoped LION_PROJECT_DB > <git-common-dir>/lion-project.sqlite > out/lion-project.sqlite. */
export const resolveSharedProjectDbPath = (
  repoRoot: string = REPOSITORY,
  overridePath: string | undefined = undefined
): string => {
  if (overridePath !== undefined && overridePath.trim().length > 0) {
    return resolve(repoRoot, overridePath);
  }
  const repoCommonDir = resolveGitCommonDirSafe(repoRoot);
  const envPath = process.env.LION_PROJECT_DB;
  if (envPath !== undefined && envPath.trim().length > 0) {
    const resolvedEnv = resolve(repoRoot, envPath);
    const hostCommonDir = resolveGitCommonDirSafe(REPOSITORY);
    if (
      shouldUseEnvProjectDb(
        repoCommonDir,
        hostCommonDir,
        canonicalPathSafe(resolvedEnv),
        canonicalPathSafe(repoRoot)
      )
    ) {
      return resolvedEnv;
    }
  }
  if (repoCommonDir.length > 0) {
    return join(repoCommonDir, "lion-project.sqlite");
  }
  return join(repoRoot, "out", "lion-project.sqlite");
};

/** Returns true iff process environment indicates an active test runner (VITEST, BUN_TEST, or NODE_ENV=test). */
export const isTestRunnerEnvironment = (
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean => {
  const vitestVal = (env["VITEST"] ?? "").trim().toLowerCase();
  if (vitestVal.length > 0 && vitestVal !== "0" && vitestVal !== "false") {
    return true;
  }
  const bunTestVal = (env["BUN_TEST"] ?? "").trim().toLowerCase();
  if (bunTestVal === "1" || bunTestVal === "true") {
    return true;
  }
  const nodeEnv = (env["NODE_ENV"] ?? "").trim().toLowerCase();
  return nodeEnv === "test";
};

/** Resolves the canonical path of the live repository's shared <git-common-dir>/lion-project.sqlite store (used to fail-close accidental test writes). */
export const resolveLiveRepoProjectDbPath = (): string => {
  const hostCommonDir = resolveGitCommonDirSafe(REPOSITORY);
  if (hostCommonDir.length > 0) {
    return canonicalPathSafe(join(hostCommonDir, "lion-project.sqlite"));
  }
  return canonicalPathSafe(join(REPOSITORY, "out", "lion-project.sqlite"));
};

/** Fail-closed guard throwing when a test runner attempts a writable open/lock/commit targeting the live repository's shared lion-project.sqlite without explicit LION_ALLOW_PROD_DB_IN_TESTS=1 opt-in. */
export const assertSafeProjectDbWritePath = (
  storePath: string,
  readOnly = false,
  repoRoot: string = REPOSITORY,
  env: Readonly<Record<string, string | undefined>> = process.env
): void => {
  const inTest = isTestRunnerEnvironment(env);
  if (!inTest || readOnly) {
    return;
  }
  const allowOverride =
    (env["LION_ALLOW_PROD_DB_IN_TESTS"] ?? "").trim() === "1";
  const prodPath = resolveLiveRepoProjectDbPath();
  const candPath = canonicalPathSafe(resolve(repoRoot, storePath));
  if (
    isProdProjectDbWriteBlocked(
      inTest,
      readOnly,
      allowOverride,
      prodPath.length > 0 && candPath === prodPath
    )
  ) {
    throw new Error(
      `Refusing writable Project DB access to live repository store (${storePath}) inside a test runner. Pass an isolated temp storePath (e.g. join(tmpDir, "lion-project.sqlite")), open with { readOnly: true }, or set LION_ALLOW_PROD_DB_IN_TESTS=1.`
    );
  }
};

/** Fast target-scoped reached-test lookup using the cached reach map plus sibling src/tests/<stem>.test.ts discovery. */
export const collectReachedTestsForPaths = (
  repoRoot: string,
  targetPaths: readonly string[]
): readonly { readonly path: string; readonly test: string }[] => {
  if (targetPaths.length === 0) {
    return [];
  }
  const targetSet = new Set<string>(targetPaths);
  const seen = new Set<string>();
  const out: { readonly path: string; readonly test: string }[] = [];
  try {
    const reach = readMap();
    if (reach !== undefined) {
      for (const t of reach.tests) {
        for (const src of t.reaches) {
          if (targetSet.has(src)) {
            const key = `${src}\u0000${t.test}`;
            if (!seen.has(key)) {
              seen.add(key);
              out.push({ path: src, test: t.test });
            }
          }
        }
      }
    }
  } catch (reachErr) {}
  for (const rel of targetPaths) {
    if (!(rel.endsWith(".ts") || rel.endsWith(".tsx"))) {
      continue;
    }
    if (rel.endsWith(".test.ts")) {
      continue;
    }
    const dir = dirname(rel);
    const base = basename(rel);
    const stem = base.endsWith(".tsx") ? base.slice(0, -4) : base.slice(0, -3);
    const candidates = [
      `${dir}/tests/${stem}.test.ts`,
      `${dir}/src/tests/${stem}.test.ts`,
    ];
    for (const cand of candidates) {
      if (existsSync(join(repoRoot, cand))) {
        const key = `${rel}\u0000${cand}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ path: rel, test: cand });
        }
      }
    }
  }
  return out;
};

const PREFLIGHT_KIND_RANK_TABLE: Readonly<Record<string, number>> = {
  active_lock: 1,
  friction_trap: 2,
  spec_generated: 0,
};

const preflightKindRank = (kind: string): number =>
  PREFLIGHT_KIND_RANK_TABLE[kind] ?? 3;

const stripPathSuffix = (filePath: string, isTest: boolean): string => {
  const parts = filePath.split("/");
  const base = parts[parts.length - 1] ?? "";
  if (isTest) {
    const tIdx = base.indexOf(".test.");
    if (tIdx > 0) {
      return base.slice(0, tIdx);
    }
  }
  const dotIdx = base.lastIndexOf(".");
  return dotIdx > 0 ? base.slice(0, dotIdx) : base;
};

/** Scans Lion spec JSON files in <1ms to emit line-numbered constants, functions, insertFnBefore, and theorems anchors for project:prime --fast (db-first-v3). */
export const collectSpecOutlinesForPaths = (
  repoRoot: string,
  specPaths: readonly string[]
): readonly {
  readonly constantsLine: number;
  readonly functions: readonly string[];
  readonly insertFnLine: number;
  readonly specPath: string;
  readonly theoremsLine: number;
}[] => {
  const out: {
    readonly constantsLine: number;
    readonly functions: readonly string[];
    readonly insertFnLine: number;
    readonly specPath: string;
    readonly theoremsLine: number;
  }[] = [];
  for (const specPath of specPaths) {
    const full = join(repoRoot, specPath);
    if (!existsSync(full)) {
      continue;
    }
    const lines = readFileSync(full, "utf8").split("\n");
    let section = "";
    let constantsLine = 0;
    let insertFnLine = 0;
    let theoremsLine = 0;
    const functions: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (line.startsWith('  "constants":')) {
        section = "constants";
        constantsLine = i + 1;
        continue;
      }
      if (line.startsWith('  "functions":')) {
        section = "functions";
        continue;
      }
      if (line.startsWith('  "theorems":')) {
        section = "theorems";
        theoremsLine = i + 1;
        continue;
      }
      if (section === "functions" && (line === "  ]," || line === "  ]")) {
        insertFnLine = i + 1;
        section = "";
        continue;
      }
      if (section === "functions" && line.startsWith('      "name": "')) {
        const rest = line.slice(15);
        const qEnd = rest.indexOf('"');
        if (qEnd > 0) {
          functions.push(`${rest.slice(0, qEnd)}@L${i + 1}`);
        }
      }
    }
    out.push({
      constantsLine,
      functions,
      insertFnLine,
      specPath,
      theoremsLine,
    });
  }
  return out;
};

/** Formats the concise human-readable bun run project:prime preflight summary including prioritized findings, direct Quick test cmd, Spec DSL tip, and line-numbered Spec outline. */
export const formatProjectPrimeHuman = (
  summary: {
    readonly counts: {
      readonly docGuidelines: number;
      readonly docPages: number;
      readonly histDecisions: number;
      readonly histNotes: number;
      readonly histRules: number;
      readonly impNotes: number;
      readonly polFriction: number;
      readonly polInvariants: number;
      readonly resCandidates: number;
      readonly resSources: number;
      readonly specTargets: number;
    };
    readonly fast: boolean;
    readonly memoryGuardrails?:
      | readonly {
          readonly id: string;
          readonly kind: string;
          readonly text: string;
          readonly topic: string;
        }[]
      | undefined;
    readonly preflight: readonly {
      readonly detail: string;
      readonly kind: string;
      readonly path: string;
      readonly ref: string;
    }[];
    readonly revision: number;
    readonly staleObservations: readonly {
      readonly agentId: string;
      readonly currentHash: string;
      readonly observedHash: string;
      readonly path: string;
    }[];
    readonly storePath: string;
    readonly targetFiles: readonly string[];
  },
  repoRoot: string = REPOSITORY
): string => {
  const c = summary.counts;
  const lines: string[] = [
    `Lion Unified Project Database primed (rev ${summary.revision}, fast=${summary.fast}, store=${summary.storePath})`,
    `  hist: ${c.histNotes} notes, ${c.histDecisions} decisions, ${c.histRules} rules`,
    `  res:  ${c.resSources} sources, ${c.resCandidates} candidates`,
    `  pol:  ${c.polFriction} friction lessons, ${c.polInvariants} modular invariants`,
    `  doc:  ${c.docGuidelines} guidelines, ${c.docPages} Diátaxis pages`,
    `  code: ${c.specTargets} spec targets | imp: ${c.impNotes} notes (judge isolated)`,
  ];
  if (summary.targetFiles.length > 0) {
    const coreFindings = summary.preflight.filter(
      (f) => f.kind !== "reached_test"
    );
    const sortedCore = [...coreFindings].sort(
      (a, b) =>
        preflightKindRank(a.kind) - preflightKindRank(b.kind) ||
        a.path.localeCompare(b.path) ||
        a.ref.localeCompare(b.ref)
    );
    lines.push(
      `\nPreflight (${summary.targetFiles.length} path(s), ${sortedCore.length} core finding(s)):`
    );
    for (const f of sortedCore.slice(0, 40)) {
      lines.push(`  [${f.kind}] ${f.path} -> ${f.ref}: ${f.detail}`);
    }
    const targetStems = new Set<string>(
      summary.targetFiles.map((p) => stripPathSuffix(p, false))
    );
    const reachedSet = new Set<string>();
    for (const f of summary.preflight) {
      if (f.kind === "reached_test") {
        reachedSet.add(f.ref);
      }
    }
    const reachedTests = Array.from(reachedSet).sort((a, b) => {
      const aDirect = targetStems.has(stripPathSuffix(a, true)) ? 0 : 1;
      const bDirect = targetStems.has(stripPathSuffix(b, true)) ? 0 : 1;
      return aDirect - bDirect || a.localeCompare(b);
    });
    if (reachedTests.length > 0) {
      lines.push(
        `\nQuick test cmd: bunx vitest run ${(reachedTests.slice(0, 4)).join(" ")}`
      );
    }
    if (sortedCore.some((f) => f.kind === "spec_generated")) {
      lines.push(
        'Spec DSL tip: edit specs/*.lion.json (use "for-range", ["object/spread", ["...", x]], ["cond", ...]); verify with `bun run extract --changed && bun run extract --check && bun run policy && bun run check`.'
      );
      const specSet = new Set<string>();
      for (const f of sortedCore) {
        if (f.kind === "spec_generated") {
          specSet.add(f.ref);
        }
      }
      const outlines = collectSpecOutlinesForPaths(
        repoRoot,
        Array.from(specSet).slice(0, 4)
      );
      for (const ol of outlines) {
        const fnPreview =
          ol.functions.length <= 8
            ? ol.functions.join(", ")
            : `${(ol.functions.slice(0, 5)).join(", ")}, ..., ${(ol.functions.slice(-2)).join(", ")}`;
        lines.push(
          `Spec outline: ${ol.specPath} (constants@L${ol.constantsLine} | insertFnBefore=L${ol.insertFnLine} | theorems@L${ol.theoremsLine} | fns[${ol.functions.length}]: ${fnPreview})`
        );
      }
    }
  }
  if (summary.staleObservations.length > 0) {
    lines.push(`\nStale observations (${summary.staleObservations.length}):`);
    for (const s of summary.staleObservations) {
      lines.push(
        `  [STALE] agent=${s.agentId} path=${s.path} (${s.observedHash} -> ${s.currentHash})`
      );
    }
  }
  if (
    summary.memoryGuardrails !== undefined &&
    summary.memoryGuardrails.length > 0
  ) {
    lines.push(`\nMemory guardrails (${summary.memoryGuardrails.length}):`);
    for (const mg of summary.memoryGuardrails) {
      lines.push(`  [${mg.kind}:${mg.id}] (${mg.topic}) ${mg.text}`);
    }
  }
  return `${lines.join("\n")}\n`;
};

/** Computes a deterministic SHA-256 digest over all Project DB ontology and modular policy invariant files so persisted WAL stores automatically re-apply schemas whenever any relation or rule evolves. */
export const computeProjectSchemaDigest = (repoRoot: string): string => {
  const h = createHash("sha256");
  const policyRoot = existsSync(join(repoRoot, "policy/repo-invariants.json"))
    ? repoRoot
    : REPOSITORY;
  const staticPaths = [
    join(policyRoot, "policy/repo-invariants.json"),
    existsSync(join(repoRoot, "policy/project-db.json"))
      ? join(repoRoot, "policy/project-db.json")
      : join(REPOSITORY, "policy/project-db.json"),
    existsSync(join(repoRoot, "policy/work-queue.json"))
      ? join(repoRoot, "policy/work-queue.json")
      : join(REPOSITORY, "policy/work-queue.json"),
    existsSync(join(repoRoot, "packages/agent/src/board-ontology.json"))
      ? join(repoRoot, "packages/agent/src/board-ontology.json")
      : join(REPOSITORY, "packages/agent/src/board-ontology.json"),
    existsSync(join(repoRoot, "packages/metrics/src/message-rules.json"))
      ? join(repoRoot, "packages/metrics/src/message-rules.json")
      : join(REPOSITORY, "packages/metrics/src/message-rules.json"),
  ];
  const invariantFiles = walkJsonFiles(join(policyRoot, "policy/invariants"));
  const allFiles = [...staticPaths, ...invariantFiles];
  for (const filePath of allFiles) {
    if (existsSync(filePath)) {
      h.update(basename(filePath));
      h.update("\u0000");
      h.update(readFileSync(filePath));
      h.update("\n");
    }
  }
  return h.digest("hex").slice(0, 16);
};

/** Returns sorted unique predicate names referenced by candidate fact atoms that are not yet declared in the database relation table. */
export const collectMissingAtomRelations = (
  atoms: readonly unknown[],
  declaredRelations: ReadonlySet<string>
): readonly string[] => {
  const missing: Set<string> = new Set();
  for (const atom of atoms) {
    if (Array.isArray(atom)) {
      const rel = atom[0];
      if (
        typeof rel === "string" &&
        rel.length > 0 &&
        !declaredRelations.has(rel)
      ) {
        missing.add(rel);
      }
    }
  }
  return [...missing].sort();
};
