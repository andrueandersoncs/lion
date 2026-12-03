// Verified Lion -> TypeScript Extractor:
//
//   bun run extract                   verify all specs/*.lion.json in Lion and write generated .ts
//   bun run extract --check           verify all specs/*.lion.json and fail if any generated .ts drifted
//   bun run extract --changed         verify and extract only specs affected by working-tree changes
//   bun run extract --changed --check check only specs affected by working-tree changes
//   bun run extract --spec <path>     verify and extract specific spec file(s) (repeatable)
//   bun run extract --bootstrap       prove Stage-1 === Stage-2 self-hosting compiler fixed point
//   bun run extract --scaffold-kernel <pkg>/<name>  scaffold a verified-kernel spec + print DSL cheatsheet
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
import {
  isValidKernelSpecSlug,
  kernelSpecPathFor,
  kernelTargetPathFor,
  SPEC_DSL_CHEATSHEET,
  specTheoremFailureHint,
} from "./src/spec-dsl-hints.ts";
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

export const scaffoldVerifiedKernel = (
  repoRoot: string,
  rawSlug: string
): {
  readonly ok: boolean;
  readonly message: string;
  readonly specPath?: string;
} => {
  const slashIdx = rawSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx !== rawSlug.lastIndexOf("/")) {
    return {
      message: `Expected <pkg>/<name> for --scaffold-kernel (got "${rawSlug}").`,
      ok: false,
    };
  }
  const pkg = rawSlug.slice(0, slashIdx).trim();
  const name = rawSlug.slice(slashIdx + 1).trim();
  if (!isValidKernelSpecSlug(pkg, name)) {
    return {
      message: `Invalid --scaffold-kernel slug "${rawSlug}".`,
      ok: false,
    };
  }
  const specPath = kernelSpecPathFor(pkg, name);
  const targetPath = kernelTargetPathFor(pkg, name);
  const absSpec = join(repoRoot, specPath);
  if (existsSync(absSpec)) {
    return {
      message: `Spec already exists at ${specPath} (refusing to overwrite).`,
      ok: false,
      specPath,
    };
  }
  const starter = {
    description: `Verified functional-core kernel for @lionlang/${pkg} (${name}).`,
    functions: [
      {
        body: ["number/greaterThanOrEqualTo", "value", "minValue"],
        doc: "Example predicate: returns true iff value >= minValue.",
        name: "meetsMinimum",
        params: [
          ["value", "number"],
          ["minValue", "number"],
        ],
        returns: "boolean",
      },
    ],
    module: `${pkg}-${name}`,
    target: targetPath,
    theorems: [
      {
        goal: [
          "not",
          [
            "exists",
            ["?v", "?m"],
            [
              "and",
              ["schema/fits?", "?v", "value/integer?"],
              ["schema/fits?", "?m", "value/integer?"],
              ["number/lessThan", "?v", "?m"],
              ["=", ["meetsMinimum", "?v", "?m"], true],
            ],
          ],
        ],
        name: "meetsMinimum rejects any value strictly below minValue",
      },
    ],
    tier: "verified-kernel",
  };
  mkdirSync(dirname(absSpec), { recursive: true });
  writeFileSync(absSpec, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
  return {
    message: `Created ${specPath} -> ${targetPath}\nNext: bun run extract --spec ${specPath}\n${SPEC_DSL_CHEATSHEET}`,
    ok: true,
    specPath,
  };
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
      if (t.error) {
        const hint = specTheoremFailureHint(t.error);
        if (hint.length > 0) {
          console.error(`    hint: ${hint}`);
        }
      }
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
  const argv = process.argv.slice(2);
  const scaffoldIdx = argv.indexOf("--scaffold-kernel");
  if (scaffoldIdx >= 0) {
    const slug = argv[scaffoldIdx + 1] ?? "";
    const out = scaffoldVerifiedKernel(REPOSITORY, slug);
    if (out.ok) {
      console.log(out.message);
    } else {
      console.error(out.message);
      process.exitCode = 1;
    }
    return;
  }
  const bootstrap = argv.includes("--bootstrap");
  const checkOnly = argv.includes("--check");
  const changedOnly = argv.includes("--changed");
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
