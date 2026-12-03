// Verified Lion -> TypeScript Extractor:
//
//   bun run extract                   verify all specs/*.lion.json in Lion and write generated .ts
//   bun run extract --check           verify all specs/*.lion.json and fail if any generated .ts drifted
//   bun run extract --changed         verify and extract only specs affected by working-tree changes
//   bun run extract --changed --check check only specs affected by working-tree changes
//   bun run extract --spec <path>     verify and extract specific spec file(s) (repeatable)
//   bun run extract --bootstrap       prove Stage-1 === Stage-2 self-hosting compiler fixed point
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import {
  listChangedSpecFiles,
  runAllExtractions,
  verifyBootstrapFixedPoint,
} from "./src/extract-batch.ts";
import type { ExtractionResult } from "./src/extract-ts.ts";
import { assertWorktreeGitHealthy } from "./src/git-env.ts";
import { load } from "./src/lion.ts";
import { findStaleMutations } from "./src/mutation.ts";
import { MUTATIONS } from "./src/mutations.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import { syncSpecTargetManifest } from "./src/spec-manifest.ts";

const runBootstrap = (lion: Parameters<typeof verifyBootstrapFixedPoint>[0]) =>
  Effect.gen(function* () {
    const report = yield* verifyBootstrapFixedPoint(lion, REPOSITORY);
    console.log(
      `[BOOTSTRAP] Stage 1 (${report.stage1Bytes} bytes) === Stage 2 (${report.stage2Bytes} bytes): ${report.selfFixedPoint}`
    );
    console.log(
      `[BOOTSTRAP] Self-hosted Stage 1 matches Stage 0 across ${report.specCount} specs (${report.theoremCount} kernel-checked theorems): ${report.allSpecsMatchStage0}`
    );
    for (const bad of report.mismatchedSpecs) {
      console.error(`  MISMATCH: ${bad}`);
    }
    if (!report.ok) {
      process.exitCode = 1;
    }
  });

export const resolveSpecArgs = (argv: readonly string[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--spec" && argv[i + 1] !== undefined) {
      const raw = argv[i + 1] as string;
      const candidate = existsSync(raw)
        ? resolve(raw)
        : resolve(REPOSITORY, raw);
      out.push(candidate);
      i += 1;
    }
  }
  return out;
};

const reportSingleSpec = (res: ExtractionResult): void => {
  const status = res.ok ? "VERIFIED" : "FAILED";
  console.log(
    `[${status}] ${res.specPath} -> ${res.target} (${res.theorems.length} theorems)`
  );
  for (const t of res.theorems) {
    if (!(t.proved && t.proofValid)) {
      console.error(
        `  FAIL [${t.kind}] ${t.name}: proved=${t.proved}, proof/valid?=${t.proofValid}${t.error ? ` (${t.error})` : ""}`
      );
    }
  }
  for (const diag of res.diagnostics ?? []) {
    console.error(`  ERROR ${diag}`);
  }
};

const reportExtractionResults = (
  results: readonly ExtractionResult[],
  drift: readonly string[],
  checkOnly: boolean,
  ok: boolean
): void => {
  let totalTheorems = 0;
  for (const res of results) {
    totalTheorems += res.theorems.length;
    reportSingleSpec(res);
  }
  for (const target of drift) {
    console.error(
      `  DRIFT: ${target} is out of sync with its Lion spec. Run \`bun run extract\`.`
    );
  }
  if (ok) {
    console.log(
      `Lion verified extraction ${checkOnly ? "CHECK PASSED" : "SUCCEEDED"} (${results.length} specs, ${totalTheorems} kernel-checked theorems)`
    );
  } else {
    process.exitCode = 1;
  }
  const targets = new Set(results.map((r) => r.target));
  const staleAnchors = findStaleMutations(MUTATIONS, REPOSITORY, targets);
  if (staleAnchors.length > 0) {
    const byFile = new Map<string, number>();
    for (const anchor of staleAnchors) {
      byFile.set(anchor.file, (byFile.get(anchor.file) ?? 0) + 1);
    }
    console.warn(
      `[WARN] ${staleAnchors.length} stale mutation anchor(s) across ${byFile.size} extracted file(s) in packages/metrics/src/mutations.ts:`
    );
    for (const [file, count] of [...byFile.entries()].sort()) {
      console.warn(`  ${file}: ${count} stale`);
    }
  }
};

export const selectSpecs = (
  argv: readonly string[],
  changedOnly: boolean
): readonly string[] | undefined => {
  const explicit = resolveSpecArgs(argv);
  if (explicit.length > 0) {
    return explicit;
  }
  return changedOnly ? listChangedSpecFiles(REPOSITORY) : undefined;
};

const main = Effect.gen(function* () {
  assertWorktreeGitHealthy(REPOSITORY);
  const bootstrap = process.argv.includes("--bootstrap");
  const checkOnly = process.argv.includes("--check");
  const changedOnly = process.argv.includes("--changed");
  const lion = yield* load(join(REPOSITORY, CORE));

  if (bootstrap) {
    yield* runBootstrap(lion);
    return;
  }

  const selectedSpecs = selectSpecs(process.argv.slice(2), changedOnly);
  if (selectedSpecs !== undefined && selectedSpecs.length === 0) {
    const manifestSync = syncSpecTargetManifest(REPOSITORY, checkOnly);
    if (!manifestSync.ok) {
      reportExtractionResults([], manifestSync.drift, checkOnly, false);
      return;
    }
    console.log(
      "Lion verified extraction CHECK PASSED (0 changed specs to verify)"
    );
    return;
  }

  const { drift, ok, results } = yield* runAllExtractions(
    lion,
    REPOSITORY,
    checkOnly,
    selectedSpecs
  );
  const combinedDrift = [...drift];
  if (selectedSpecs !== undefined && ok && changedOnly) {
    const manifestSync = syncSpecTargetManifest(REPOSITORY, checkOnly);
    combinedDrift.push(...manifestSync.drift);
  }
  reportExtractionResults(
    results,
    combinedDrift,
    checkOnly,
    ok && combinedDrift.length === 0
  );
});

if (import.meta.main) {
  await Effect.runPromise(main);
}
