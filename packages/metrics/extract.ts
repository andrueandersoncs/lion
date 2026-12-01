// Verified Lion -> TypeScript Extractor:
//
//   bun run extract              verify all specs/*.lion.json in Lion and write generated .ts
//   bun run extract --check      verify all specs/*.lion.json and fail if any generated .ts drifted
//   bun run extract --bootstrap  prove Stage-1 === Stage-2 self-hosting compiler fixed point
import { join } from "node:path";
import { Effect } from "effect";
import {
  runAllExtractions,
  verifyBootstrapFixedPoint,
} from "./src/extract-ts.ts";
import { load } from "./src/lion.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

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

const main = Effect.gen(function* () {
  const bootstrap = process.argv.includes("--bootstrap");
  const checkOnly = process.argv.includes("--check");
  const lion = yield* load(join(REPOSITORY, CORE));

  if (bootstrap) {
    yield* runBootstrap(lion);
    return;
  }

  const { drift, ok, results } = yield* runAllExtractions(
    lion,
    REPOSITORY,
    checkOnly
  );

  let totalTheorems = 0;
  for (const res of results) {
    totalTheorems += res.theorems.length;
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
});

Effect.runPromise(main);
