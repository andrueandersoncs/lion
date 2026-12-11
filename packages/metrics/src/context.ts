/**
 * Single-command task-context loader (`bun run context <path-or-topic>`).
 * Surfaces owning specs, `.lion/model.json` architecture layer & neighbors, active policy
 * baselines/invariants, matching `DECISIONS.md` entries, and targeted test/verification commands
 * in <80 lines so AI agents start every task grounded without exploratory churn.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { loadDecisionLedger } from "./decision-schema.ts";
import { listSpecFilesRecursive } from "./spec-manifest.ts";

export interface TaskContextReport {
  readonly baselines: readonly string[];
  readonly commands: readonly string[];
  readonly decisions: readonly string[];
  readonly layerInfo: readonly string[];
  readonly matchingTests: readonly string[];
  readonly owningSpecs: readonly string[];
  readonly policyInvariants: readonly string[];
  readonly query: string;
}

const walkTests = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!["node_modules", "dist", ".turbo"].includes(entry.name)) {
        walkTests(join(dir, entry.name), out);
      }
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
};

const findOwningSpecs = (
  repoRoot: string,
  queryLower: string,
  normalizedQuery: string
): readonly string[] => {
  const hits: string[] = [];
  for (const abs of listSpecFilesRecursive(repoRoot)) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    try {
      const parsed = JSON.parse(readFileSync(abs, "utf8")) as {
        readonly module?: string;
        readonly target?: string;
      };
      const target = parsed.target ?? "";
      if (
        target === normalizedQuery ||
        rel === normalizedQuery ||
        rel.toLowerCase().includes(queryLower) ||
        target.toLowerCase().includes(queryLower) ||
        (parsed.module ?? "").toLowerCase().includes(queryLower)
      ) {
        hits.push(`${rel} -> ${target}`);
      }
    } catch {}
  }
  return hits.slice(0, 10);
};

const readArchLayerInfo = (
  repoRoot: string,
  normalizedQuery: string
): readonly string[] => {
  const modelPath = join(repoRoot, ".lion", "model.json");
  if (!existsSync(modelPath)) {
    return [];
  }
  const pkgMatch = /^packages\/([^/]+)\//.exec(normalizedQuery);
  const pkgName = pkgMatch === null ? undefined : `@lionlang/${pkgMatch[1]}`;
  try {
    const raw = readFileSync(modelPath, "utf8");
    const lines: string[] = [];
    if (pkgName !== undefined) {
      const groupRe = new RegExp(
        `\\["member",\\s*"${pkgName.replace("/", "\\/")}",\\s*"([^"]+)"\\]`
      );
      const gm = groupRe.exec(raw);
      if (gm !== null) {
        lines.push(`package: ${pkgName} (group: ${gm[1]})`);
      }
      const edgeRe = new RegExp(
        `\\["edge",\\s*"${pkgName.replace("/", "\\/")}",\\s*"([^"]+)",\\s*"import"`,
        "g"
      );
      const deps = [
        ...new Set([...raw.matchAll(edgeRe)].map((m) => m[1])),
      ].sort();
      if (deps.length > 0) {
        lines.push(`cross-package imports: ${deps.join(", ")}`);
      }
    }
    return lines;
  } catch {
    return [];
  }
};

const readMatchingBaselines = (
  repoRoot: string,
  queryLower: string,
  normalizedQuery: string
): readonly string[] => {
  const lines: string[] = [];
  const sizePath = join(repoRoot, "policy", "file-size-baseline.json");
  if (existsSync(sizePath)) {
    const parsed = JSON.parse(readFileSync(sizePath, "utf8")) as {
      readonly ceiling?: number;
      readonly files?: Readonly<Record<string, number>>;
    };
    const exact = parsed.files?.[normalizedQuery];
    if (exact !== undefined) {
      lines.push(
        `file-size baseline: ${normalizedQuery} <= ${exact} lines (shrink-only; new-file ceiling ${parsed.ceiling ?? 600})`
      );
    }
  }
  const stubPath = join(repoRoot, "policy", "per-function-stub-baseline.json");
  if (existsSync(stubPath)) {
    const parsed = JSON.parse(readFileSync(stubPath, "utf8")) as {
      readonly functions?: Readonly<Record<string, readonly string[]>>;
    };
    for (const [spec, fns] of Object.entries(parsed.functions ?? {})) {
      if (spec.toLowerCase().includes(queryLower)) {
        lines.push(`per-fn stub baseline (${spec}): ${fns.join(", ")}`);
      }
    }
  }
  return lines.slice(0, 8);
};

const stemOf = (normalizedQuery: string): string =>
  basename(normalizedQuery, ".ts")
    .replace(/\.lion\.json$/, "")
    .replace(/-kernel$/, "")
    .toLowerCase();

const readMatchingPolicies = (
  repoRoot: string,
  queryLower: string,
  stem: string
): readonly string[] => {
  const invDir = join(repoRoot, "policy", "invariants");
  if (!existsSync(invDir)) {
    return [];
  }
  const hits: string[] = [];
  for (const name of readdirSync(invDir).sort()) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const rel = `policy/invariants/${name}`;
    const text = readFileSync(join(invDir, name), "utf8").toLowerCase();
    if (
      name.toLowerCase().includes(queryLower) ||
      text.includes(queryLower) ||
      (stem.length >= 3 &&
        (name.toLowerCase().includes(stem) || text.includes(stem)))
    ) {
      hits.push(rel);
    }
  }
  return hits.slice(0, 8);
};

const readMatchingDecisions = (
  repoRoot: string,
  queryLower: string,
  normalizedQuery: string,
  stem: string
): readonly string[] => {
  const structuredHits: string[] = [];
  for (const record of loadDecisionLedger(repoRoot)) {
    if (record.status !== "active") {
      continue;
    }
    const anchorMatch = record.anchors.some(
      (a) =>
        a.file === normalizedQuery ||
        a.file.toLowerCase().includes(queryLower) ||
        (stem.length >= 3 && a.file.toLowerCase().includes(stem))
    );
    const textMatch =
      record.id.toLowerCase().includes(queryLower) ||
      record.title.toLowerCase().includes(queryLower);
    if (anchorMatch || textMatch) {
      structuredHits.push(
        `[${record.id}] (${record.origin}) ${record.title} — ${record.chosen}`
      );
    }
  }
  const decPath = join(repoRoot, "DECISIONS.md");
  const bullets = existsSync(decPath)
    ? readFileSync(decPath, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim().startsWith("- **"))
        .map((b) => b.trim().replace(/^-\s+/, ""))
    : [];
  const mdHits = bullets.filter((b) => {
    const lower = b.toLowerCase();
    return (
      lower.includes(queryLower) || (stem.length >= 3 && lower.includes(stem))
    );
  });
  const combined = [...structuredHits, ...mdHits];
  return (combined.length > 0 ? combined : bullets.slice(0, 3)).slice(0, 6);
};

const findMatchingTests = (
  repoRoot: string,
  queryLower: string,
  normalizedQuery: string,
  stem: string
): readonly string[] => {
  const dir = dirname(normalizedQuery);
  const all = walkTests(join(repoRoot, "packages")).map((abs) =>
    relative(repoRoot, abs).replaceAll("\\", "/")
  );
  const stemHits: string[] = [];
  const dirHits: string[] = [];
  for (const rel of all.sort()) {
    const lower = rel.toLowerCase();
    if (
      lower.includes(queryLower) ||
      (stem.length >= 3 && lower.includes(stem))
    ) {
      stemHits.push(rel);
    } else if (dir !== "." && rel.startsWith(`${dir}/tests/`)) {
      dirHits.push(rel);
    }
  }
  return [...stemHits, ...dirHits].slice(0, 8);
};

/** Builds a compact, grounded task-context summary for a file path or topic keyword. */
export const buildTaskContext = (
  repoRoot: string,
  rawQuery: string
): TaskContextReport => {
  const normalizedQuery = rawQuery.replaceAll("\\", "/").replace(/^\.\//, "");
  const queryLower = normalizedQuery.toLowerCase();
  const stem = stemOf(normalizedQuery);
  const owningSpecs = findOwningSpecs(repoRoot, queryLower, normalizedQuery);
  const layerInfo = readArchLayerInfo(repoRoot, normalizedQuery);
  const baselines = readMatchingBaselines(
    repoRoot,
    queryLower,
    normalizedQuery
  );
  const policyInvariants = readMatchingPolicies(repoRoot, queryLower, stem);
  const decisions = readMatchingDecisions(
    repoRoot,
    queryLower,
    normalizedQuery,
    stem
  );
  const matchingTests = findMatchingTests(
    repoRoot,
    queryLower,
    normalizedQuery,
    stem
  );

  const commands: string[] = [];
  if (matchingTests.length > 0) {
    commands.push(`bunx vitest run ${matchingTests.slice(0, 3).join(" ")}`);
  }
  if (owningSpecs.length > 0) {
    const firstSpec = owningSpecs[0]?.split(" -> ")[0];
    if (firstSpec !== undefined) {
      commands.push(`bun run extract --spec ${firstSpec}`);
    }
  }
  commands.push(`bun run policy -- --files ${normalizedQuery}`);
  commands.push("bun run verify");

  return {
    baselines,
    commands,
    decisions,
    layerInfo,
    matchingTests,
    owningSpecs,
    policyInvariants,
    query: normalizedQuery,
  };
};

/** Formats a TaskContextReport into concise plain text (<80 lines). */
export const formatTaskContext = (ctx: TaskContextReport): string => {
  const lines: string[] = [`Lion Task Context: ${ctx.query}`];
  const pushSection = (title: string, items: readonly string[]) => {
    if (items.length === 0) {
      return;
    }
    lines.push(`\n${title}:`);
    for (const item of items) {
      lines.push(`  - ${item}`);
    }
  };
  pushSection("Owning specs", ctx.owningSpecs);
  pushSection("Architecture (.lion/model.json)", ctx.layerInfo);
  pushSection("Active baselines", ctx.baselines);
  pushSection("Governing policy invariants", ctx.policyInvariants);
  pushSection("Relevant DECISIONS.md entries", ctx.decisions);
  pushSection("Matching tests", ctx.matchingTests);
  pushSection("Suggested commands", ctx.commands);
  return lines.join("\n");
};
