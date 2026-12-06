import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { parseMirrorsArgs } from "../../mirrors.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  buildAdviceSnapshot,
  formatMirrorsReport,
  verifyAdviceSnapshotFile,
  writeAdviceSnapshot,
} from "../mirrors-advice.ts";
import {
  isAcceptedMigrationArrow,
  isHandListCandidate,
  isSupportedAdviceVersion,
  isVerifiedAdviceClass,
  laplaceDenominator,
  laplaceEffectiveCount,
  MIRRORS_ADVICE_VERSION,
  MIRRORS_DIGITS_BITS,
  MIRRORS_MARK_BITS,
  MIRRORS_RARITY_MIN_BITS,
  migrationDirectionalityBps,
  mirrorsWriteTimeExitCode,
  shouldEmitAdviceForFamily,
} from "../mirrors-kernel.ts";
import {
  computeLcaFolder,
  isMigrationProdFile,
  migrationArrowLabel,
  mineGitMigrationArrows,
  normalizeMigrationImport,
  parseMigrationDiffLog,
} from "../mirrors-migrations.ts";
import {
  analyzeMirrorsRestatements,
  buildSurprisalStats,
  classifyMirrorsPathExclusion,
  handListSurprisalBits,
  isProseString,
  isThirdPartyOrPlatformString,
  regexSurprisalBits,
  surprisalOfValue,
  tokenSurprisalBits,
  tokensOf,
} from "../mirrors-restatements.ts";
import { REPOSITORY } from "../sources.ts";

const MIRRORS_TLA_PATH = join(
  REPOSITORY,
  "packages/metrics/mirrors-tla.lion.json"
);

const nonNegIntArb = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ maximum: 100, minimum: 0 }))
);

const slugTokenArb = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-zA-Z0-9]{5,14}$/))
);

const verifiedClassArb = Schema.Literals([
  "hand-list",
  "exact-rule",
  "structured-scalar",
  "json-parser",
  "migration-arrow",
]);

const unverifiedClassArb = Schema.Literals([
  "raw-literal",
  "tailwind-utility",
  "story-fixture",
  "side-effect-motif",
  "unnamed-string",
]);

describe("mirrors verified kernel invariants", () => {
  it.prop(
    "own-occurrence subtraction prevents copies from vouching for their own rarity and denominator stays strictly positive",
    {
      own: nonNegIntArb,
      prior: nonNegIntArb,
      proj: nonNegIntArb,
      unique: nonNegIntArb,
    },
    ({ own, prior, proj, unique }) => {
      const eff = laplaceEffectiveCount(proj, own, prior);
      expect(eff).toBeGreaterThanOrEqual(prior);
      if (own >= proj) {
        expect(eff).toBe(prior);
      } else {
        expect(eff).toBe(proj - own + prior);
      }
      const denom = laplaceDenominator(proj, prior, unique);
      expect(denom).toBeGreaterThanOrEqual(0.5);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "strictly allows only the 5 verified advice classes, enforces >=3 items & >=18 bits for hand-lists, and always exits 0",
    {
      badCls: unverifiedClassArb,
      bits: nonNegIntArb,
      goodCls: verifiedClassArb,
      items: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      match: Schema.Boolean,
      stale: Schema.Boolean,
    },
    ({ badCls, bits, goodCls, items, match, stale }) => {
      expect(isVerifiedAdviceClass(goodCls)).toBe(true);
      expect(isVerifiedAdviceClass(badCls)).toBe(false);
      expect(isHandListCandidate(items, bits)).toBe(
        items >= 3 && bits >= MIRRORS_RARITY_MIN_BITS
      );
      expect(mirrorsWriteTimeExitCode(match, stale)).toBe(0);
      expect(
        shouldEmitAdviceForFamily(
          MIRRORS_ADVICE_VERSION,
          goodCls,
          false,
          false,
          false
        )
      ).toBe(true);
      expect(
        shouldEmitAdviceForFamily(
          MIRRORS_ADVICE_VERSION,
          badCls,
          false,
          false,
          false
        )
      ).toBe(false);
      expect(
        shouldEmitAdviceForFamily(
          MIRRORS_ADVICE_VERSION,
          goodCls,
          true,
          false,
          false
        )
      ).toBe(false);
      expect(
        shouldEmitAdviceForFamily(
          MIRRORS_ADVICE_VERSION,
          goodCls,
          false,
          true,
          false
        )
      ).toBe(false);
      expect(
        shouldEmitAdviceForFamily(
          MIRRORS_ADVICE_VERSION,
          goodCls,
          false,
          false,
          true
        )
      ).toBe(false);
      expect(shouldEmitAdviceForFamily(1, goodCls, false, false, false)).toBe(
        false
      );
      expect(isSupportedAdviceVersion(2)).toBe(true);
      expect(isSupportedAdviceVersion(1)).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "symmetric or reverse-dominant import swaps never become accepted migration arrows",
    {
      commits: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      externalWrap: Schema.Boolean,
      files: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      forward: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 20, minimum: 0 }))
      ),
      extraReverse: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 20, minimum: 0 }))
      ),
      sameSymbol: Schema.Boolean,
    },
    ({ commits, externalWrap, extraReverse, files, forward, sameSymbol }) => {
      const reverse = forward + extraReverse;
      const dirBps = migrationDirectionalityBps(forward, reverse);
      expect(dirBps).toBeLessThanOrEqual(5000);
      expect(
        isAcceptedMigrationArrow(
          forward,
          reverse,
          files,
          commits,
          sameSymbol,
          externalWrap
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 50 } }
  );
});

describe("IDF-surprisal restatement detector (4 verified classes + exclusions)", () => {
  it.prop(
    "own-occurrence subtraction gives rare domain tokens higher surprisal than common library identifiers",
    {
      rareToken: slugTokenArb,
      repeats: Schema.Int.pipe(
        Schema.check(Schema.isBetween({ maximum: 6, minimum: 2 }))
      ),
    },
    ({ rareToken, repeats }) => {
      const uniqueTok = `lionRare_${rareToken}`;
      const corpus = [
        `${`${uniqueTok} `.repeat(repeats)}const id = value; const type = name; const error = message;`,
        "export const result = data.map((item) => item.id);",
      ];
      const stats = buildSurprisalStats(corpus);
      const rareBitsWithOwn = tokenSurprisalBits(uniqueTok, stats, repeats);
      const rareBitsWithoutOwn = tokenSurprisalBits(uniqueTok, stats, 0);
      const commonBits = tokenSurprisalBits("id", stats, 0);

      expect(rareBitsWithOwn).toBeGreaterThan(rareBitsWithoutOwn);
      expect(rareBitsWithOwn).toBeGreaterThan(commonBits);
      expect(tokenSurprisalBits("42", stats, 0)).toBe(MIRRORS_DIGITS_BITS);
      expect(tokenSurprisalBits(":", stats, 0)).toBe(MIRRORS_MARK_BITS);
      expect(tokensOf(`${uniqueTok}-42`)).toEqual([uniqueTok, "-", "42"]);
      expect(surprisalOfValue(uniqueTok, stats, repeats)).toBeCloseTo(
        rareBitsWithOwn,
        6
      );
      expect(
        handListSurprisalBits(
          [uniqueTok, `${uniqueTok}A`, `${uniqueTok}B`],
          stats,
          repeats
        )
      ).toBeGreaterThan(MIRRORS_RARITY_MIN_BITS);
      expect(
        regexSurprisalBits(`/${uniqueTok}-[a-z0-9]+/i`, stats, 2)
      ).toBeGreaterThan(MIRRORS_RARITY_MIN_BITS);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "detects all 4 verified restatement classes while filtering tests, generated SDKs, Tailwind, URLs, and prose",
    {
      suffix: slugTokenArb,
    },
    ({ suffix }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-mirrors-restate-"));
      try {
        mkdirSync(join(dir, "packages/a/src"), { recursive: true });
        mkdirSync(join(dir, "packages/b/src"), { recursive: true });
        mkdirSync(join(dir, "packages/a/src/tests"), { recursive: true });
        mkdirSync(join(dir, "packages/a/src/migrations"), { recursive: true });

        const listItems = [
          `LION_QUARANTINE_${suffix}_ALPHA`,
          `LION_QUARANTINE_${suffix}_BETA`,
          `LION_QUARANTINE_${suffix}_GAMMA`,
        ];
        const scalarVal = `lion-protocol-sentinel:${suffix}:v2`;
        const regexLiteral = `/^lion_dispatch_${suffix}_[0-9]{4}$/`;

        const prodFile = `
export const GUARD_LIST = ${JSON.stringify(listItems)};
export const PROTOCOL_SENTINEL = ${JSON.stringify(scalarVal)};
export const DISPATCH_RE = ${regexLiteral};
export const TAILWIND_NOISE = ["flex items-center gap-2", "bg-slate-900 text-white", "rounded px-3 py-1"];
export const PLATFORM_NOISE = ["GET", "POST", "Content-Type", "https://example.com/api", "application/json"];
export const parseEnvelope = (raw: string) => {
  const obj = JSON.parse(raw);
  return obj && typeof obj === "object" ? obj : null;
};
`;
        writeFileSync(join(dir, "packages/a/src/alpha.ts"), prodFile, "utf8");
        writeFileSync(join(dir, "packages/b/src/beta.ts"), prodFile, "utf8");
        writeFileSync(
          join(dir, "packages/a/src/tests/alpha.test.ts"),
          prodFile,
          "utf8"
        );
        writeFileSync(
          join(dir, "packages/a/src/client.gen.ts"),
          `// @generated\n${prodFile}`,
          "utf8"
        );
        writeFileSync(
          join(dir, "packages/a/src/migrations/0001_init.ts"),
          prodFile,
          "utf8"
        );

        const report = analyzeMirrorsRestatements(dir);
        expect(report.scannedFiles).toBe(2);
        expect(report.excludedTestFiles).toBe(1);
        expect(report.excludedDerivedFiles).toBe(2);
        expect(report.handLists.length).toBe(1);
        expect(report.handLists[0]?.members).toEqual([...listItems].sort());
        expect(report.handLists[0]?.crossPackage).toBe(true);
        expect(report.exactRules.length).toBe(1);
        expect(report.structuredScalars.length).toBe(1);
        expect(report.jsonParsers.length).toBe(1);

        // Tailwind and platform literals must never appear in restatements
        const allMembers = report.allRestatements.flatMap((r) => r.members);
        expect(allMembers).not.toContain("flex items-center gap-2");
        expect(allMembers).not.toContain("Content-Type");
        expect(isThirdPartyOrPlatformString("flex items-center gap-2")).toBe(
          true
        );
        expect(isThirdPartyOrPlatformString("https://lionlang.dev")).toBe(true);
        expect(isThirdPartyOrPlatformString("application/json")).toBe(true);
        expect(isThirdPartyOrPlatformString("aria-label")).toBe(true);
        expect(
          isProseString("this is a long prose explanation with many spaces")
        ).toBe(true);
        expect(
          classifyMirrorsPathExclusion(dir, "packages/a/src/client.gen.ts", "")
        ).toBe("derived");
        expect(
          classifyMirrorsPathExclusion(
            dir,
            "packages/a/src/tests/x.test.ts",
            ""
          )
        ).toBe("test");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});

describe("scoped git-history directional import migration arrow miner", () => {
  it.prop(
    "mines directional A ==> B arrows scoped to exact LCA folder and rejects bidirectional churn",
    {
      cohort: slugTokenArb,
      oldMod: slugTokenArb,
      newMod: slugTokenArb,
    },
    ({ cohort, newMod, oldMod }) => {
      if (oldMod === newMod) {
        return;
      }
      const files = [
        `packages/metrics/src/${cohort}/a.ts`,
        `packages/metrics/src/${cohort}/b.ts`,
        `packages/metrics/src/${cohort}/sub/c.ts`,
      ];
      expect(computeLcaFolder(files)).toBe(`packages/metrics/src/${cohort}`);
      expect(isMigrationProdFile(files[0] as string)).toBe(true);
      expect(
        isMigrationProdFile(`packages/metrics/src/${cohort}/a.test.ts`)
      ).toBe(false);
      expect(
        normalizeMigrationImport(
          `packages/metrics/src/${cohort}/a.ts`,
          `./${oldMod}.ts`
        )
      ).toBe(`packages/metrics/src/${cohort}/${oldMod}`);

      // Build synthetic unified=0 git log with 3 files migrating same symbol oldMod ==> newMod
      // plus bidirectional churn between x <-> y that must be rejected
      const logLines = [
        "COMMIT c111111",
        `+++ b/packages/metrics/src/${cohort}/a.ts`,
        `-import { runCheck } from "./${oldMod}.ts";`,
        `+import { runCheck } from "./${newMod}.ts";`,
        `+++ b/packages/metrics/src/${cohort}/b.ts`,
        `-import { runCheck } from "./${oldMod}.ts";`,
        `+import { runCheck } from "./${newMod}.ts";`,
        "COMMIT c222222",
        `+++ b/packages/metrics/src/${cohort}/sub/c.ts`,
        `-import { runCheck } from "../${oldMod}.ts";`,
        `+import { runCheck } from "../${newMod}.ts";`,
        `+++ b/packages/metrics/src/${cohort}/a.ts`,
        `-import { churnA } from "./churnX.ts";`,
        `+import { churnA } from "./churnY.ts";`,
        "COMMIT c333333",
        `+++ b/packages/metrics/src/${cohort}/a.ts`,
        `-import { churnA } from "./churnY.ts";`,
        `+import { churnA } from "./churnX.ts";`,
      ].join("\n");

      const arrows = parseMigrationDiffLog(logLines);
      expect(arrows.length).toBe(1);
      expect(arrows[0]?.from).toBe(`packages/metrics/src/${cohort}/${oldMod}`);
      expect(arrows[0]?.to).toBe(`packages/metrics/src/${cohort}/${newMod}`);
      expect(arrows[0]?.scope).toBe(`packages/metrics/src/${cohort}`);
      expect(arrows[0]?.directionality).toBe(1);
      expect(arrows[0]?.sameSymbol).toBe(true);
      const firstArrow = arrows[0];
      expect(firstArrow).toBeDefined();
      if (firstArrow !== undefined) {
        expect(migrationArrowLabel(firstArrow)).toContain("==>");
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "mines real git commits end-to-end with sanitized git env and writes/verifies v2 .lion/advice.json",
    {
      sym: slugTokenArb,
    },
    ({ sym }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-mirrors-git-"));
      const env = {
        ...cleanGitEnv(process.env),
        GIT_AUTHOR_EMAIL: "test@lionlang.dev",
        GIT_AUTHOR_NAME: "Lion Test",
        GIT_COMMITTER_EMAIL: "test@lionlang.dev",
        GIT_COMMITTER_NAME: "Lion Test",
      };
      const git = (args: string[]) =>
        spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
      try {
        expect(git(["init", "-b", "main"]).status).toBe(0);
        mkdirSync(join(dir, "packages/demo/src/sub"), { recursive: true });
        writeFileSync(
          join(dir, "packages/demo/src/legacy.ts"),
          `export const ${sym} = () => 1;\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/modern.ts"),
          `export const ${sym} = () => 2;\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/f1.ts"),
          `import { ${sym} } from "./legacy.ts";\nexport const a = ${sym}();\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/f2.ts"),
          `import { ${sym} } from "./legacy.ts";\nexport const b = ${sym}();\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/sub/f3.ts"),
          `import { ${sym} } from "../legacy.ts";\nexport const c = ${sym}();\n`
        );
        expect(git(["add", "."]).status).toBe(0);
        expect(git(["commit", "-m", "initial"]).status).toBe(0);

        // Migrate all 3 files from legacy -> modern
        writeFileSync(
          join(dir, "packages/demo/src/f1.ts"),
          `import { ${sym} } from "./modern.ts";\nexport const a = ${sym}();\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/f2.ts"),
          `import { ${sym} } from "./modern.ts";\nexport const b = ${sym}();\n`
        );
        writeFileSync(
          join(dir, "packages/demo/src/sub/f3.ts"),
          `import { ${sym} } from "../modern.ts";\nexport const c = ${sym}();\n`
        );
        expect(git(["add", "."]).status).toBe(0);
        expect(git(["commit", "-m", "migrate legacy to modern"]).status).toBe(
          0
        );

        const mined = mineGitMigrationArrows(dir, 50);
        expect(mined.length).toBe(1);
        expect(mined[0]?.from).toBe("packages/demo/src/legacy");
        expect(mined[0]?.to).toBe("packages/demo/src/modern");
        expect(mined[0]?.scope).toBe("packages/demo/src");

        const snap = buildAdviceSnapshot(dir, 50);
        expect(snap.version).toBe(MIRRORS_ADVICE_VERSION);
        expect(snap.head.length).toBeGreaterThanOrEqual(7);
        expect(snap.arrows.length).toBe(1);
        expect(snap.importsOf["packages/demo/src/f1.ts"]).toEqual([
          "packages/demo/src/modern.ts",
        ]);
        expect("reaches" in snap).toBe(false);

        writeAdviceSnapshot(dir, snap);
        const verified = verifyAdviceSnapshotFile(dir);
        expect(verified.ok).toBe(true);
        expect(formatMirrorsReport(snap, 5)).toContain(
          "Lion Mirrors Snapshot (version 2"
        );

        // Reject tampered snapshot with quadratic reaches
        writeFileSync(
          join(dir, ".lion", "advice.json"),
          JSON.stringify({ ...snap, reaches: { a: ["b"] } }),
          "utf8"
        );
        expect(verifyAdviceSnapshotFile(dir).ok).toBe(false);

        // CLI flag validation rejects unknown flags
        expect(() => parseMirrorsArgs(["--unknown-flag"])).toThrow();
        expect(
          parseMirrorsArgs(["--write", "--top", "7", "--max-commits", "100"])
        ).toEqual({
          check: false,
          json: false,
          maxCommits: 100,
          top: 7,
          write: true,
        });
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );
});

describe("Lion formal specification & TLA+ behavioral model for mirrors", () => {
  it.effect.prop(
    "packages/metrics/mirrors-tla.lion.json proves bounds, symmetry refutation, own-occurrence subtraction, safety invariant, BMC counterexample, wf liveness + no_wf counterexample, and refinement",
    {
      _run: Schema.Literal("verify"),
    },
    () =>
      Effect.gen(function* () {
        const src = readFileSync(MIRRORS_TLA_PATH, "utf8");
        const program = yield* readJson(src);
        const result = (yield* run(program, stdlib)) as {
          readonly advice_refines_nonblocking_spec: {
            readonly proved: boolean;
            readonly valid: boolean;
          };
          readonly directionality_symmetry_refutation: {
            readonly proved: boolean;
            readonly valid: boolean;
          };
          readonly injected_missing_dedupe_bmc: {
            readonly proved: boolean;
            readonly traceLength: number;
          };
          readonly own_occurrence_subtraction_proof: {
            readonly proved: boolean;
            readonly valid: boolean;
          };
          readonly pretool_advice_safety_invariant: {
            readonly proved: boolean;
            readonly valid: boolean;
          };
          readonly raw_heuristic_fp_rate_bounds: {
            readonly maxPct: number;
            readonly minPct: number;
            readonly satisfiable: boolean;
            readonly valid: boolean;
          };
          readonly stale_snapshot_refresh_liveness_no_wf: {
            readonly proved: boolean;
          };
          readonly stale_snapshot_refresh_liveness_wf: {
            readonly proved: boolean;
            readonly valid: boolean;
          };
        };

        expect(result.raw_heuristic_fp_rate_bounds).toEqual({
          maxPct: 68.42,
          minPct: 52.63,
          satisfiable: true,
          valid: true,
        });
        expect(result.directionality_symmetry_refutation).toEqual({
          proved: true,
          valid: true,
        });
        expect(result.own_occurrence_subtraction_proof).toEqual({
          proved: true,
          valid: true,
        });
        expect(result.pretool_advice_safety_invariant).toEqual({
          proved: true,
          valid: true,
        });
        expect(result.injected_missing_dedupe_bmc.proved).toBe(false);
        expect(result.injected_missing_dedupe_bmc.traceLength).toBe(3);
        expect(result.stale_snapshot_refresh_liveness_wf).toEqual({
          proved: true,
          valid: true,
        });
        expect(result.stale_snapshot_refresh_liveness_no_wf.proved).toBe(false);
        expect(result.advice_refines_nonblocking_spec).toEqual({
          proved: true,
          valid: true,
        });

        // Live repo .lion/advice.json snapshot must also verify cleanly
        const liveCheck = verifyAdviceSnapshotFile(REPOSITORY);
        expect(liveCheck.ok).toBe(true);
      }),
    { arbitrary: { runs: 1 } }
  );
});
