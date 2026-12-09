import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  COMPILER_FILES,
  computeExtractCompilerDigests,
  computeSpecAstHash,
  EXTRACT_NO_CACHE_ENV,
  EXTRACT_VERIFY_CACHE_REL_DIR,
  type ExtractVerifyCacheEntry,
  extractVerifyCacheEntryPath,
  runAllExtractions,
} from "../extract-batch.ts";
import {
  canSkipVerificationViaEarlyCutoff,
  classifyExtractVerifyCacheLookup,
  resolveBackdatedChangedRevision,
  shouldBypassExtractVerifyCache,
} from "../extract-bootstrap-kernel.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 25, minimum: 1 }))
);

const smallRev = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 1 }))
);

const makeKernelSpec = (
  moduleName: string,
  target: string,
  offset: number,
  description = "Synthetic verified kernel"
): LionModuleSpec => ({
  description,
  functions: [
    {
      body: ["number/add", "x", offset],
      doc: `Adds ${offset} to x.`,
      export: true,
      name: "bump",
      params: [["x", "number"]],
      returns: "number",
    },
  ],
  module: moduleName,
  target,
  theorems: [
    {
      goal: [
        "not",
        [
          "exists",
          ["?x"],
          [
            "and",
            ["schema/fits?", "?x", "value/integer?"],
            ["number/lessThanOrEqualTo", ["bump", "?x"], "?x"],
          ],
        ],
      ],
      name: "bump strictly increases every integer",
    },
  ],
  tier: "verified-kernel",
});

const seedSyntheticCompilerRoot = (compilerRoot: string): void => {
  for (const rel of COMPILER_FILES) {
    const abs = join(compilerRoot, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `// seed ${rel}\n`, "utf8");
  }
  const coreMod = join(compilerRoot, CORE, "seed.ts");
  mkdirSync(dirname(coreMod), { recursive: true });
  writeFileSync(coreMod, "export const seed = 1;\n", "utf8");
  const cliEntry = join(compilerRoot, "packages/metrics/extract.ts");
  mkdirSync(dirname(cliEntry), { recursive: true });
  writeFileSync(cliEntry, "// seed extract.ts\n", "utf8");
};

const writeSpecFile = (
  repoRoot: string,
  relPath: string,
  spec: LionModuleSpec,
  prettySpaces = 2
): string => {
  const abs = join(repoRoot, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, `${JSON.stringify(spec, null, prettySpaces)}\n`, "utf8");
  return abs;
};

describe("content-addressed per-spec verification cache with Salsa early-cutoff backdating", () => {
  it.prop(
    "verified cache decision kernel enforces unconditional bypass, exact hit, and early-cutoff soundness across all boolean states",
    {
      astSame: Schema.Boolean,
      bypass: Schema.Boolean,
      compilerSame: Schema.Boolean,
      depsSame: Schema.Boolean,
      emittedSame: Schema.Boolean,
      entryValid: Schema.Boolean,
      envNoCache: Schema.Boolean,
      isBootstrap: Schema.Boolean,
      isCompilerSelfSpec: Schema.Boolean,
      noCache: Schema.Boolean,
      stage0ParityOk: Schema.Boolean,
      verifierSame: Schema.Boolean,
    },
    ({
      astSame,
      bypass,
      compilerSame,
      depsSame,
      emittedSame,
      entryValid,
      envNoCache,
      isBootstrap,
      isCompilerSelfSpec,
      noCache,
      stage0ParityOk,
      verifierSame,
    }) => {
      expect(
        shouldBypassExtractVerifyCache(noCache, isBootstrap, envNoCache)
      ).toBe(noCache || isBootstrap || envNoCache);

      const lookup = classifyExtractVerifyCacheLookup(
        bypass,
        entryValid,
        astSame,
        depsSame,
        verifierSame,
        compilerSame,
        isCompilerSelfSpec
      );
      const skip = canSkipVerificationViaEarlyCutoff(
        lookup,
        emittedSame,
        stage0ParityOk
      );

      if (bypass) {
        expect(lookup).toBe("bypass");
        expect(skip).toBe(false);
      } else if (
        !(entryValid && astSame && depsSame && verifierSame) ||
        (!compilerSame && isCompilerSelfSpec)
      ) {
        expect(lookup).toBe("miss");
        expect(skip).toBe(false);
      } else if (compilerSame) {
        expect(lookup).toBe("hit");
        expect(skip).toBe(true);
      } else {
        expect(lookup).toBe("early_cutoff_candidate");
        expect(skip).toBe(emittedSame && stage0ParityOk);
      }
    },
    { arbitrary: { runs: 120 } }
  );

  it.prop(
    "resolveBackdatedChangedRevision preserves positive prior revision iff emitted output is unchanged and stays bounded",
    {
      delta: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 25, minimum: 0 }))
      ),
      emittedSame: Schema.Boolean,
      hasPrevEntry: Schema.Boolean,
      prevRev: smallRev,
    },
    ({ delta, emittedSame, hasPrevEntry, prevRev }) => {
      const curRev = prevRev + delta;
      const got = resolveBackdatedChangedRevision(
        prevRev,
        curRev,
        hasPrevEntry,
        emittedSame
      );
      expect(got).toBeGreaterThanOrEqual(1);
      expect(got).toBeLessThanOrEqual(curRev);
      if (hasPrevEntry && emittedSame) {
        expect(got).toBe(prevRev);
      } else {
        expect(got).toBe(curRev);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "runAllExtractions caches verified specs under .cache/extract-verify, ignores JSON formatting churn, and still detects on-disk target drift",
    { offset: smallPos },
    ({ offset }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const repoRoot = mkdtempSync(join(tmpdir(), "lion-extract-cache-"));
        const compilerRoot = mkdtempSync(
          join(tmpdir(), "lion-extract-compiler-")
        );
        try {
          seedSyntheticCompilerRoot(compilerRoot);
          const relPath = "specs/sample-kernel.lion.json";
          const target = "packages/metrics/src/sample-kernel.ts";
          const spec = makeKernelSpec("sample-kernel", target, offset);
          const specAbs = writeSpecFile(repoRoot, relPath, spec, 2);

          // 1. Cold run: verifies spec, writes target and cache entry under .cache/extract-verify.
          const cold = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [specAbs],
            { compilerRoot }
          );
          expect(cold.ok).toBe(true);
          expect(cold.drift).toEqual([]);
          expect(cold.cacheStats.bypassed).toBe(false);
          expect(cold.cacheStats.misses).toBe(1);
          expect(cold.cacheStats.exactHits).toBe(0);
          expect(cold.cacheStats.backdated).toBe(0);
          expect(cold.cacheStats.cacheDir).toBe(
            join(repoRoot, EXTRACT_VERIFY_CACHE_REL_DIR)
          );

          const entryPath = extractVerifyCacheEntryPath(
            cold.cacheStats.cacheDir,
            relPath
          );
          expect(existsSync(entryPath)).toBe(true);
          const savedEntry = JSON.parse(
            readFileSync(entryPath, "utf8")
          ) as ExtractVerifyCacheEntry;
          expect(savedEntry.verifiedRevision).toBe(1);
          expect(savedEntry.changedRevision).toBe(1);
          expect(savedEntry.astHash).toBe(computeSpecAstHash(relPath, spec));

          // 2. Reformat spec JSON (compact single-line): AST hash identical -> exact cache hit!
          writeSpecFile(repoRoot, relPath, spec, 0);
          const warm = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(warm.ok).toBe(true);
          expect(warm.drift).toEqual([]);
          expect(warm.cacheStats.exactHits).toBe(1);
          expect(warm.cacheStats.misses).toBe(0);
          expect(warm.results[0]?.code).toBe(cold.results[0]?.code);
          expect(warm.results[0]?.theorems).toEqual(cold.results[0]?.theorems);

          // 3. Hand-edit generated target on disk: cache hit still detects drift in --check mode!
          writeFileSync(join(repoRoot, target), "// drifted on disk\n", "utf8");
          const driftedCheck = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(driftedCheck.ok).toBe(false);
          expect(driftedCheck.drift).toEqual([target]);
          expect(driftedCheck.cacheStats.exactHits).toBe(1);

          // 4. Write mode heals drifted target directly from verified cache!
          const healed = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [specAbs],
            { compilerRoot }
          );
          expect(healed.ok).toBe(true);
          expect(healed.cacheStats.exactHits).toBe(1);
          expect(readFileSync(join(repoRoot, target), "utf8")).toBe(
            cold.results[0]?.code
          );
        } finally {
          rmSync(repoRoot, { force: true, recursive: true });
          rmSync(compilerRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "Salsa early cutoff skips re-verifying dependent specs on doc-only dependency edits and invalidates on semantic dependency edits",
    { offset: smallPos },
    ({ offset }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const repoRoot = mkdtempSync(join(tmpdir(), "lion-extract-deps-"));
        const compilerRoot = mkdtempSync(
          join(tmpdir(), "lion-extract-deps-comp-")
        );
        try {
          seedSyntheticCompilerRoot(compilerRoot);
          const depRel = "specs/dep-kernel.lion.json";
          const consumerRel = "specs/consumer-kernel.lion.json";

          const makeDep = (
            depOffset: number,
            desc: string,
            extraRuntimeHelper: boolean
          ): LionModuleSpec => ({
            description: desc,
            functions: [
              {
                body: ["number/add", "x", depOffset],
                doc: desc,
                export: true,
                name: "inc",
                params: [["x", "number"]],
                returns: "number",
              },
              ...(extraRuntimeHelper
                ? [
                    {
                      body: ["return", "x"],
                      export: false,
                      name: "debugOnly",
                      params: [["x", "number"]] as readonly [string, string][],
                      returns: "number",
                      runtimeOnly: true,
                    },
                  ]
                : []),
            ],
            module: "dep-kernel",
            target: "packages/metrics/src/dep-kernel.ts",
            theorems: [
              {
                goal: [
                  "not",
                  [
                    "exists",
                    ["?x"],
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["number/lessThanOrEqualTo", ["inc", "?x"], "?x"],
                    ],
                  ],
                ],
                name: "inc strictly increases integers",
              },
            ],
            tier: "verified-kernel",
          });

          const consumerSpec: LionModuleSpec = {
            description: "Consumer kernel importing dep-kernel",
            functions: [
              {
                body: ["inc", ["inc", "x"]],
                export: true,
                name: "incTwice",
                params: [["x", "number"]],
                returns: "number",
              },
            ],
            imports: [
              {
                from: "./dep-kernel.ts",
                fromSpec: depRel,
                names: ["inc"],
              },
            ],
            module: "consumer-kernel",
            target: "packages/metrics/src/consumer-kernel.ts",
            theorems: [
              {
                goal: [
                  "not",
                  [
                    "exists",
                    ["?x"],
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["number/lessThanOrEqualTo", ["incTwice", "?x"], "?x"],
                    ],
                  ],
                ],
                name: "incTwice strictly increases integers",
              },
            ],
            tier: "verified-kernel",
          };

          const depAbs = writeSpecFile(
            repoRoot,
            depRel,
            makeDep(offset, "initial dep doc", false)
          );
          const consumerAbs = writeSpecFile(
            repoRoot,
            consumerRel,
            consumerSpec
          );

          // Cold run: both specs verified.
          const cold = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [depAbs, consumerAbs],
            { compilerRoot }
          );
          expect(cold.ok).toBe(true);
          expect(cold.cacheStats.misses).toBe(2);
          expect(cold.cacheStats.exactHits).toBe(0);

          // Doc-only edit to dep-kernel: dep re-verifies, consumer hits early-cutoff cache!
          writeSpecFile(
            repoRoot,
            depRel,
            makeDep(offset, "revised dep doc only", false)
          );
          const docEdit = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [depAbs, consumerAbs],
            { compilerRoot }
          );
          expect(docEdit.ok).toBe(true);
          expect(docEdit.cacheStats.misses).toBe(1);
          expect(docEdit.cacheStats.exactHits).toBe(1);

          // Semantic edit to dep-kernel (change offset): both dep and consumer MUST re-verify!
          writeSpecFile(
            repoRoot,
            depRel,
            makeDep(offset + 1, "revised dep doc only", false)
          );
          const semEdit = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [depAbs, consumerAbs],
            { compilerRoot }
          );
          expect(semEdit.ok).toBe(true);
          expect(semEdit.cacheStats.misses).toBe(2);
          expect(semEdit.cacheStats.exactHits).toBe(0);
        } finally {
          rmSync(repoRoot, { force: true, recursive: true });
          rmSync(compilerRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "emitter-only compiler changes trigger Salsa early-cutoff backdating while verifier/core/CLI changes force full re-verification",
    {
      offset: smallPos,
      verifierSurface: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/src/extract-ts.ts",
          "packages/core/src/seed.ts",
          "packages/metrics/extract.ts",
        ])
      ),
    },
    ({ offset, verifierSurface }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const repoRoot = mkdtempSync(join(tmpdir(), "lion-extract-cutoff-"));
        const compilerRoot = mkdtempSync(
          join(tmpdir(), "lion-extract-cutoff-comp-")
        );
        try {
          seedSyntheticCompilerRoot(compilerRoot);
          const relPath = "specs/cutoff-kernel.lion.json";
          const spec = makeKernelSpec(
            "cutoff-kernel",
            "packages/metrics/src/cutoff-kernel.ts",
            offset
          );
          const specAbs = writeSpecFile(repoRoot, relPath, spec);

          // 1. Cold verification.
          const cold = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [specAbs],
            { compilerRoot }
          );
          expect(cold.ok).toBe(true);
          expect(cold.cacheStats.misses).toBe(1);
          const entryPath = extractVerifyCacheEntryPath(
            cold.cacheStats.cacheDir,
            relPath
          );
          const d0 = computeExtractCompilerDigests(repoRoot, compilerRoot);

          // 2. Edit emitter-only file: verifierHash unchanged, compilerHash changed -> early-cutoff backdate!
          writeFileSync(
            join(compilerRoot, "packages/metrics/src/extract-ts-core.ts"),
            `// emitter comment ${offset}\n`,
            "utf8"
          );
          const d1 = computeExtractCompilerDigests(repoRoot, compilerRoot);
          expect(d1.verifierHash).toBe(d0.verifierHash);
          expect(d1.emitterHash).not.toBe(d0.emitterHash);
          expect(d1.compilerHash).not.toBe(d0.compilerHash);

          const cutoff = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(cutoff.ok).toBe(true);
          expect(cutoff.cacheStats.backdated).toBe(1);
          expect(cutoff.cacheStats.misses).toBe(0);
          expect(cutoff.cacheStats.exactHits).toBe(0);

          const afterBackdate = JSON.parse(
            readFileSync(entryPath, "utf8")
          ) as ExtractVerifyCacheEntry;
          expect(afterBackdate.verifiedRevision).toBe(2);
          expect(afterBackdate.changedRevision).toBe(1);
          expect(afterBackdate.compilerHash).toBe(d1.compilerHash);

          // 3. Subsequent run hits exact cache immediately!
          const exactAfterBackdate = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(exactAfterBackdate.ok).toBe(true);
          expect(exactAfterBackdate.cacheStats.exactHits).toBe(1);
          expect(exactAfterBackdate.cacheStats.backdated).toBe(0);

          // 4. Edit a verifier/core/CLI surface: MUST invalidate and run full verification!
          writeFileSync(
            join(compilerRoot, verifierSurface),
            `// verifier change ${offset}\n`,
            "utf8"
          );
          const d2 = computeExtractCompilerDigests(repoRoot, compilerRoot);
          expect(d2.verifierHash).not.toBe(d1.verifierHash);

          const fullReverify = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(fullReverify.ok).toBe(true);
          expect(fullReverify.cacheStats.misses).toBe(1);
          expect(fullReverify.cacheStats.backdated).toBe(0);
          expect(fullReverify.cacheStats.exactHits).toBe(0);

          const afterReverify = JSON.parse(
            readFileSync(entryPath, "utf8")
          ) as ExtractVerifyCacheEntry;
          expect(afterReverify.verifiedRevision).toBe(3);
          expect(afterReverify.changedRevision).toBe(1);
        } finally {
          rmSync(repoRoot, { force: true, recursive: true });
          rmSync(compilerRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "bypasses cache unconditionally on noCache, isBootstrap, and LION_EXTRACT_NO_CACHE=1, and fails closed on tampered or corrupt cache entries",
    {
      bypassMode: Arbitrary.schema(
        Schema.Literals(["noCache", "isBootstrap", "env"])
      ),
      tamperKind: Arbitrary.schema(
        Schema.Literals(["corruptJson", "tamperedCode", "unprovedTheorem"])
      ),
    },
    ({ bypassMode, tamperKind }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const repoRoot = mkdtempSync(join(tmpdir(), "lion-extract-bypass-"));
        const compilerRoot = mkdtempSync(
          join(tmpdir(), "lion-extract-bypass-comp-")
        );
        const prevEnv = process.env[EXTRACT_NO_CACHE_ENV];
        try {
          seedSyntheticCompilerRoot(compilerRoot);
          const relPath = "specs/bypass-kernel.lion.json";
          const spec = makeKernelSpec(
            "bypass-kernel",
            "packages/metrics/src/bypass-kernel.ts",
            3
          );
          const specAbs = writeSpecFile(repoRoot, relPath, spec);

          if (bypassMode === "env") {
            process.env[EXTRACT_NO_CACHE_ENV] = "1";
          } else {
            delete process.env[EXTRACT_NO_CACHE_ENV];
          }
          const bypassed = yield* runAllExtractions(
            lion,
            repoRoot,
            false,
            [specAbs],
            {
              compilerRoot,
              isBootstrap: bypassMode === "isBootstrap",
              noCache: bypassMode === "noCache",
            }
          );
          expect(bypassed.ok).toBe(true);
          expect(bypassed.cacheStats.bypassed).toBe(true);
          expect(bypassed.cacheStats.misses).toBe(1);
          expect(bypassed.cacheStats.exactHits).toBe(0);
          expect(
            existsSync(
              extractVerifyCacheEntryPath(bypassed.cacheStats.cacheDir, relPath)
            )
          ).toBe(false);

          // Now populate cache normally, then tamper with entry and verify fail-closed recovery.
          delete process.env[EXTRACT_NO_CACHE_ENV];
          const seeded = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(seeded.ok).toBe(true);
          const entryPath = extractVerifyCacheEntryPath(
            seeded.cacheStats.cacheDir,
            relPath
          );
          if (tamperKind === "corruptJson") {
            writeFileSync(entryPath, "{not valid json", "utf8");
          } else {
            const parsed = JSON.parse(
              readFileSync(entryPath, "utf8")
            ) as ExtractVerifyCacheEntry;
            if (tamperKind === "tamperedCode") {
              writeFileSync(
                entryPath,
                JSON.stringify({ ...parsed, code: "// tampered\n" }),
                "utf8"
              );
            } else {
              writeFileSync(
                entryPath,
                JSON.stringify({
                  ...parsed,
                  theorems: parsed.theorems.map((t) => ({
                    ...t,
                    proofValid: false,
                  })),
                }),
                "utf8"
              );
            }
          }

          const recovered = yield* runAllExtractions(
            lion,
            repoRoot,
            true,
            [specAbs],
            { compilerRoot }
          );
          expect(recovered.ok).toBe(true);
          expect(recovered.cacheStats.misses).toBe(1);
          expect(recovered.cacheStats.exactHits).toBe(0);
        } finally {
          if (prevEnv === undefined) {
            delete process.env[EXTRACT_NO_CACHE_ENV];
          } else {
            process.env[EXTRACT_NO_CACHE_ENV] = prevEnv;
          }
          rmSync(repoRoot, { force: true, recursive: true });
          rmSync(compilerRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it("extract-batch.ts satisfies the live capability probe (sha256 + extract-verify)", () => {
    const eb = readFileSync(
      join(REPOSITORY, "packages/metrics/src/extract-batch.ts"),
      "utf8"
    );
    expect(eb).toContain("sha256");
    expect(eb).toContain("extract-verify");
  });
});
