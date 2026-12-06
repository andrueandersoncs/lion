import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { describe, expect } from "vitest";
import { cleanGitEnv } from "../git-env.ts";
import {
  findSemanticMergeRule,
  installMergeDriver,
  SEMANTIC_MERGE_RULES,
} from "../merge-driver.ts";
import {
  clearOpsProofMemoryCache,
  computeOpsProofCacheKey,
  decideProofLockAction,
  isValidOpsProofCheckArray,
  type OpsProofCheckEntry,
  readCachedOpsProofProgram,
  runCachedOpsProofProgram,
  shouldServeCachedProof,
} from "../ops-proof-cache.ts";
import {
  classifyThreeWayAstMerge,
  isOpsProofProgramPath,
  mergeOpsProofProgramJson,
  OPS_FORMAL_SPEC_PATH,
  OPS_TLA_MODEL_PATH,
} from "../ops-proof-merge.ts";
import {
  discoverOpsProofPaths,
  runOpsFormalVerification,
  runOpsFormalVerificationAsync,
} from "../ops-ui.ts";
import { REPOSITORY } from "../sources.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{2,14}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 10_000, minimum: -10 }))
);

const makeProofDoc = (
  defines: readonly (readonly [string, unknown])[],
  checks: readonly (readonly [string, string])[]
): string =>
  `${JSON.stringify(
    [
      "begin",
      ...defines.map(([name, expr]) => ["define", name, expr]),
      [
        "array/make",
        ...checks.map(([name, ref]) => ({
          detail: ["quote", `detail for ${name}`],
          holds: ["=", ["object/get", ref, "proved"], true],
          kind: ["quote", "proof/prove"],
          name: ["quote", name],
          valid: ["proof/valid?", ref],
        })),
      ],
    ],
    null,
    2
  )}\n`;

describe("ops proof content-hash cache & AST-union merge driver", () => {
  it.prop(
    "kernel-proved shouldServeCachedProof, decideProofLockAction, and classifyThreeWayAstMerge satisfy fail-closed laws",
    {
      ageMs: smallIntArb,
      disabled: Arbitrary.schema(Schema.Boolean),
      entryValid: Arbitrary.schema(Schema.Boolean),
      force: Arbitrary.schema(Schema.Boolean),
      holderAlive: Arbitrary.schema(Schema.Boolean),
      keyMatches: Arbitrary.schema(Schema.Boolean),
      lockExists: Arbitrary.schema(Schema.Boolean),
      oursEqBase: Arbitrary.schema(Schema.Boolean),
      oursEqTheirs: Arbitrary.schema(Schema.Boolean),
      preferOurs: Arbitrary.schema(Schema.Boolean),
      staleMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10_000, minimum: 1 }))
      ),
      theirsEqBase: Arbitrary.schema(Schema.Boolean),
    },
    ({
      ageMs,
      disabled,
      entryValid,
      force,
      holderAlive,
      keyMatches,
      lockExists,
      oursEqBase,
      oursEqTheirs,
      preferOurs,
      staleMs,
      theirsEqBase,
    }) => {
      const serve = shouldServeCachedProof(
        force,
        disabled,
        keyMatches,
        entryValid
      );
      expect(serve).toBe(!(force || disabled) && keyMatches && entryValid);

      const lockAct = decideProofLockAction(
        lockExists,
        holderAlive,
        ageMs,
        staleMs
      );
      if (!lockExists) {
        expect(lockAct).toBe(0);
      } else if (!holderAlive || ageMs >= staleMs) {
        expect(lockAct).toBe(2);
      } else {
        expect(lockAct).toBe(1);
      }

      const mergeCode = classifyThreeWayAstMerge(
        oursEqTheirs,
        theirsEqBase,
        oursEqBase,
        preferOurs
      );
      if (oursEqTheirs || theirsEqBase) {
        expect(mergeCode).toBe(0);
      } else if (oursEqBase) {
        expect(mergeCode).toBe(1);
      } else if (preferOurs) {
        expect(mergeCode).toBe(2);
      } else {
        expect(mergeCode).toBe(3);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "content-hash proof cache keys on exact (programBytes, coreHash), survives memory clears via disk, recovers from corrupt cache files, reclaims dead-PID locks, and honors force=true",
    {
      coreA: identArb,
      coreB: identArb,
      progA: identArb,
      progB: identArb,
    },
    ({ coreA, coreB, progA, progB }) => {
      const cacheDir = mkdtempSync(
        join(tmpdir(), "lion-ops-proof-cache-test-")
      );
      try {
        clearOpsProofMemoryCache();
        const bytesA = JSON.stringify(["begin", ["define", progA, 1]]);
        const bytesB = JSON.stringify(["begin", ["define", `${progB}_mut`, 2]]);
        const hashA = `core-${coreA}`;
        const hashB = `core-${coreB}-other`;

        const keyA = computeOpsProofCacheKey(bytesA, hashA);
        const keyA2 = computeOpsProofCacheKey(bytesA, hashA);
        const keyMutProg = computeOpsProofCacheKey(bytesB, hashA);
        const keyMutCore = computeOpsProofCacheKey(bytesA, hashB);

        expect(keyA).toMatch(SHA256_HEX_RE);
        expect(keyA2).toBe(keyA);
        expect(keyMutProg).not.toBe(keyA);
        expect(keyMutCore).not.toBe(keyA);

        let evalCalls = 0;
        const makeChecks = (tag: string): readonly OpsProofCheckEntry[] => [
          {
            detail: `verified ${tag}`,
            holds: true,
            kind: "proof/prove",
            name: `check_${tag}`,
            valid: true,
          },
        ];

        const first = runCachedOpsProofProgram(
          bytesA,
          () => {
            evalCalls += 1;
            return makeChecks("first");
          },
          REPOSITORY,
          { cacheDir, coreHash: hashA }
        );
        expect(evalCalls).toBe(1);
        expect(first[0]?.name).toBe("check_first");
        expect(isValidOpsProofCheckArray(first)).toBe(true);

        // Simulate a fresh Vitest worker process by clearing in-process memory cache.
        clearOpsProofMemoryCache();
        const fromDisk = runCachedOpsProofProgram(
          bytesA,
          () => {
            evalCalls += 1;
            return makeChecks("should_not_run");
          },
          REPOSITORY,
          { cacheDir, coreHash: hashA }
        );
        expect(evalCalls).toBe(1);
        expect(fromDisk).toEqual(first);

        // Changing coreHash invalidates immediately even for identical program bytes.
        clearOpsProofMemoryCache();
        const afterCoreChange = runCachedOpsProofProgram(
          bytesA,
          () => {
            evalCalls += 1;
            return makeChecks("core_changed");
          },
          REPOSITORY,
          { cacheDir, coreHash: hashB }
        );
        expect(evalCalls).toBe(2);
        expect(afterCoreChange[0]?.name).toBe("check_core_changed");

        // force=true bypasses both memory and disk caches and refreshes disk entry.
        const forced = runCachedOpsProofProgram(
          bytesA,
          () => {
            evalCalls += 1;
            return makeChecks("forced");
          },
          REPOSITORY,
          { cacheDir, coreHash: hashA, force: true }
        );
        expect(evalCalls).toBe(3);
        expect(forced[0]?.name).toBe("check_forced");

        clearOpsProofMemoryCache();
        const afterForce = readCachedOpsProofProgram(bytesA, REPOSITORY, {
          cacheDir,
          coreHash: hashA,
        });
        expect(afterForce.hit).toBe(true);
        expect(afterForce.results?.[0]?.name).toBe("check_forced");

        // Corrupt cache file + dead-PID lockfile must both recover cleanly without hanging.
        clearOpsProofMemoryCache();
        writeFileSync(join(cacheDir, `${keyA}.json`), "{corrupt-json", "utf8");
        writeFileSync(
          join(cacheDir, `${keyA}.lock`),
          JSON.stringify({ createdAtMs: Date.now(), pid: 999_999 }),
          "utf8"
        );
        const recovered = runCachedOpsProofProgram(
          bytesA,
          () => {
            evalCalls += 1;
            return makeChecks("recovered");
          },
          REPOSITORY,
          { cacheDir, coreHash: hashA, pollMs: 10, waitTimeoutMs: 5000 }
        );
        expect(evalCalls).toBe(4);
        expect(recovered[0]?.name).toBe("check_recovered");
        expect(existsSync(join(cacheDir, `${keyA}.lock`))).toBe(false);
      } finally {
        clearOpsProofMemoryCache();
        rmSync(cacheDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it("single-flight lock deduplicates two concurrent worker processes on a cold cache to exactly 1 evaluation", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "lion-ops-proof-sf-"));
    const countFile = join(cacheDir, "eval-count.txt");
    writeFileSync(countFile, "0", "utf8");
    try {
      const workerScript = `
        import { readFileSync, writeFileSync } from "node:fs";
        import { runCachedOpsProofProgram } from "./packages/metrics/src/ops-proof-cache.ts";
        const cacheDir = process.argv[1];
        const countFile = process.argv[2];
        const sab = new SharedArrayBuffer(4);
        const ia = new Int32Array(sab);
        const res = runCachedOpsProofProgram(
          '["begin",["define","sf_demo",1]]',
          () => {
            const cur = Number(readFileSync(countFile, "utf8").trim()) || 0;
            writeFileSync(countFile, String(cur + 1), "utf8");
            Atomics.wait(ia, 0, 0, 250);
            return [{ detail: "single-flight ok", holds: true, kind: "proof/prove", name: "sf_check", valid: true }];
          },
          process.cwd(),
          { cacheDir, coreHash: "sf-core-hash", pollMs: 25, waitTimeoutMs: 10000 }
        );
        process.stdout.write(JSON.stringify(res));
      `;
      const runChild = () =>
        new Promise<string>((resolve, reject) => {
          const child = spawn(
            "bun",
            ["-e", workerScript, cacheDir, countFile],
            {
              cwd: REPOSITORY,
              env: cleanGitEnv(),
              stdio: ["ignore", "pipe", "pipe"],
            }
          );
          let out = "";
          let err = "";
          child.stdout.on("data", (c) => {
            out += String(c);
          });
          child.stderr.on("data", (c) => {
            err += String(c);
          });
          child.on("error", reject);
          child.on("close", (code) => {
            if (code === 0) {
              resolve(out);
            } else {
              reject(new Error(`child exited ${code}: ${err}`));
            }
          });
        });

      const [outA, outB] = await Promise.all([runChild(), runChild()]);
      const resA = JSON.parse(outA) as readonly OpsProofCheckEntry[];
      const resB = JSON.parse(outB) as readonly OpsProofCheckEntry[];
      expect(resA).toEqual(resB);
      expect(resA[0]?.name).toBe("sf_check");
      expect(Number(readFileSync(countFile, "utf8").trim())).toBe(1);
    } finally {
      rmSync(cacheDir, { force: true, recursive: true });
    }
  });

  it.prop(
    "mergeOpsProofProgramJson satisfies idempotence, identity, disjoint-union commutativity, topological dependency ordering, and fail-closed conflict/dangling/cycle safety",
    {
      baseDef: identArb,
      oursDef: identArb,
      theirsDef: identArb,
    },
    ({ baseDef, oursDef, theirsDef }) => {
      const bKey = `base_${baseDef}`;
      const oKey = `ours_${oursDef}`;
      const tKey = `theirs_${theirsDef}`;

      const baseDoc = makeProofDoc(
        [[bKey, ["proof/prove", true]]],
        [[`chk_${bKey}`, bKey]]
      );
      const oursDoc = makeProofDoc(
        [
          [bKey, ["proof/prove", true]],
          [oKey, ["proof/prove", ["=", 1, 1]]],
        ],
        [
          [`chk_${bKey}`, bKey],
          [`chk_${oKey}`, oKey],
        ]
      );
      const theirsDoc = makeProofDoc(
        [
          [bKey, ["proof/prove", true]],
          [tKey, ["proof/prove", ["=", 2, 2]]],
        ],
        [
          [`chk_${bKey}`, bKey],
          [`chk_${tKey}`, tKey],
        ]
      );

      // Idempotence & left/right identity.
      const selfRes = mergeOpsProofProgramJson(baseDoc, baseDoc, baseDoc);
      expect(selfRes.ok).toBe(true);
      expect(selfRes.merged).toBe(baseDoc);

      const leftId = mergeOpsProofProgramJson(baseDoc, baseDoc, theirsDoc);
      expect(leftId.ok).toBe(true);
      expect(leftId.merged).toBe(theirsDoc);

      const rightId = mergeOpsProofProgramJson(baseDoc, oursDoc, baseDoc);
      expect(rightId.ok).toBe(true);
      expect(rightId.merged).toBe(oursDoc);

      // Disjoint concurrent additions merge cleanly and commute as sets.
      const ab = mergeOpsProofProgramJson(baseDoc, oursDoc, theirsDoc);
      const ba = mergeOpsProofProgramJson(baseDoc, theirsDoc, oursDoc);
      expect(ab.ok).toBe(true);
      expect(ba.ok).toBe(true);
      if (ab.ok && ba.ok) {
        const parsedAb = JSON.parse(ab.merged) as unknown[];
        const parsedBa = JSON.parse(ba.merged) as unknown[];
        const defNamesAb = new Set(
          parsedAb.slice(1, -1).map((d) => (d as unknown[])[1])
        );
        const defNamesBa = new Set(
          parsedBa.slice(1, -1).map((d) => (d as unknown[])[1])
        );
        expect(defNamesAb).toEqual(new Set([bKey, oKey, tKey]));
        expect(defNamesBa).toEqual(defNamesAb);

        const checkNamesAb = new Set(
          (parsedAb.at(-1) as unknown[])
            .slice(1)
            .map((c) => ((c as Record<string, unknown>).name as unknown[])[1])
        );
        const checkNamesBa = new Set(
          (parsedBa.at(-1) as unknown[])
            .slice(1)
            .map((c) => ((c as Record<string, unknown>).name as unknown[])[1])
        );
        expect(checkNamesAb).toEqual(
          new Set([`chk_${bKey}`, `chk_${oKey}`, `chk_${tKey}`])
        );
        expect(checkNamesBa).toEqual(checkNamesAb);
      }

      // Same-name divergence fails closed.
      const oursDiverged = makeProofDoc(
        [[bKey, ["proof/prove", ["=", 1, 1]]]],
        [[`chk_${bKey}`, bKey]]
      );
      const theirsDiverged = makeProofDoc(
        [[bKey, ["proof/prove", ["=", 2, 2]]]],
        [[`chk_${bKey}`, bKey]]
      );
      const conflictRes = mergeOpsProofProgramJson(
        baseDoc,
        oursDiverged,
        theirsDiverged
      );
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.conflicts).toContain(`define:${bKey}`);

      // One-side deletion of a define referenced by the other side's new check fails closed.
      const oursDeleted = makeProofDoc([], []);
      const theirsRefsBase = makeProofDoc(
        [[bKey, ["proof/prove", true]]],
        [
          [`chk_${bKey}`, bKey],
          [`chk_${tKey}`, bKey],
        ]
      );
      const danglingRes = mergeOpsProofProgramJson(
        baseDoc,
        oursDeleted,
        theirsRefsBase
      );
      expect(danglingRes.ok).toBe(false);
      expect(danglingRes.conflicts).toContain(
        `deleted-define-referenced:${bKey}`
      );

      // Helper added by ours and referenced by edited base define gets topologically ordered before base define.
      const helperKey = `helper_${oursDef}`;
      const oursWithHelper = makeProofDoc(
        [
          [helperKey, 42],
          [bKey, ["proof/prove", ["=", helperKey, 42]]],
        ],
        [[`chk_${bKey}`, bKey]]
      );
      const topoRes = mergeOpsProofProgramJson(
        baseDoc,
        oursWithHelper,
        theirsDoc
      );
      expect(topoRes.ok).toBe(true);
      if (topoRes.ok) {
        const parsedTopo = JSON.parse(topoRes.merged) as unknown[];
        const order = parsedTopo.slice(1, -1).map((d) => (d as unknown[])[1]);
        expect(order.indexOf(helperKey)).toBeLessThan(order.indexOf(bKey));
      }

      // Mutual define cycle introduced across branches fails closed.
      const cycleBase = makeProofDoc(
        [
          [oKey, 1],
          [tKey, 2],
        ],
        []
      );
      const cycleOurs = makeProofDoc(
        [
          [oKey, ["number/add", tKey, 1]],
          [tKey, 2],
        ],
        []
      );
      const cycleTheirs = makeProofDoc(
        [
          [oKey, 1],
          [tKey, ["number/add", oKey, 1]],
        ],
        []
      );
      const cycleRes = mergeOpsProofProgramJson(
        cycleBase,
        cycleOurs,
        cycleTheirs
      );
      expect(cycleRes.ok).toBe(false);
      expect(cycleRes.conflicts).toContain("define-cycle");
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "registers ops/{formal-spec,tla-model}.lion.json in SEMANTIC_MERGE_RULES and .gitattributes and cleanly resolves a real git merge conflict",
    {
      oursId: identArb,
      theirsId: identArb,
    },
    ({ oursId, theirsId }) => {
      expect(isOpsProofProgramPath(OPS_FORMAL_SPEC_PATH)).toBe(true);
      expect(isOpsProofProgramPath(OPS_TLA_MODEL_PATH)).toBe(true);
      expect(isOpsProofProgramPath("packages/metrics/ops/app.lion.json")).toBe(
        false
      );
      expect(findSemanticMergeRule(OPS_FORMAL_SPEC_PATH)?.name).toBe(
        "ops-proof-programs"
      );
      expect(findSemanticMergeRule(OPS_TLA_MODEL_PATH)?.name).toBe(
        "ops-proof-programs"
      );
      expect(SEMANTIC_MERGE_RULES.map((r) => r.name)).toContain(
        "ops-proof-programs"
      );

      const attrs = readFileSync(join(REPOSITORY, ".gitattributes"), "utf8");
      expect(attrs).toContain(`${OPS_FORMAL_SPEC_PATH} merge=lion-generated`);
      expect(attrs).toContain(`${OPS_TLA_MODEL_PATH} merge=lion-generated`);

      // Live repo files round-trip cleanly.
      for (const rel of [OPS_FORMAL_SPEC_PATH, OPS_TLA_MODEL_PATH]) {
        const live = readFileSync(join(REPOSITORY, rel), "utf8");
        const roundTrip = mergeOpsProofProgramJson(live, live, live);
        expect(roundTrip.ok).toBe(true);
        expect(roundTrip.merged).toBe(live);
      }

      // Real git merge with lion-generated merge driver merges concurrent additions cleanly.
      const repoDir = mkdtempSync(join(tmpdir(), "lion-ops-proof-git-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: repoDir, encoding: "utf8", env });
      try {
        expect(git("init", "-b", "main").status).toBe(0);
        expect(git("config", "user.email", "lion@test.local").status).toBe(0);
        expect(git("config", "user.name", "Lion Test").status).toBe(0);
        const driverCmd = `bun run ${join(REPOSITORY, "packages/metrics/merge-generated.ts")} %O %A %B %P`;
        expect(installMergeDriver(repoDir, driverCmd, env)).toBe(true);

        writeFileSync(
          join(repoDir, ".gitattributes"),
          `${OPS_FORMAL_SPEC_PATH} merge=lion-generated\n`,
          "utf8"
        );
        mkdirSync(join(repoDir, "packages/metrics/ops"), { recursive: true });
        const target = join(repoDir, OPS_FORMAL_SPEC_PATH);
        writeFileSync(
          target,
          makeProofDoc(
            [["base_thm", ["proof/prove", true]]],
            [["base_chk", "base_thm"]]
          ),
          "utf8"
        );
        expect(git("add", ".").status).toBe(0);
        expect(git("commit", "-m", "base").status).toBe(0);

        expect(git("checkout", "-b", "branch-theirs").status).toBe(0);
        writeFileSync(
          target,
          makeProofDoc(
            [
              ["base_thm", ["proof/prove", true]],
              [`theirs_${theirsId}`, ["proof/prove", ["=", 2, 2]]],
            ],
            [
              ["base_chk", "base_thm"],
              [`chk_theirs_${theirsId}`, `theirs_${theirsId}`],
            ]
          ),
          "utf8"
        );
        expect(git("commit", "-am", "theirs").status).toBe(0);

        expect(git("checkout", "main").status).toBe(0);
        writeFileSync(
          target,
          makeProofDoc(
            [
              ["base_thm", ["proof/prove", true]],
              [`ours_${oursId}`, ["proof/prove", ["=", 1, 1]]],
            ],
            [
              ["base_chk", "base_thm"],
              [`chk_ours_${oursId}`, `ours_${oursId}`],
            ]
          ),
          "utf8"
        );
        expect(git("commit", "-am", "ours").status).toBe(0);

        const mergeRes = git("merge", "--no-edit", "branch-theirs");
        expect(mergeRes.status, mergeRes.stderr + mergeRes.stdout).toBe(0);
        const mergedText = readFileSync(target, "utf8");
        expect(mergedText).not.toContain("<<<<<<<");
        const parsed = JSON.parse(mergedText) as unknown[];
        const defNames = new Set(
          parsed.slice(1, -1).map((d) => (d as unknown[])[1])
        );
        expect(defNames.has("base_thm")).toBe(true);
        expect(defNames.has(`ours_${oursId}`)).toBe(true);
        expect(defNames.has(`theirs_${theirsId}`)).toBe(true);
      } finally {
        rmSync(repoDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it("verifies all 166 Mission Control formal proofs & TLA+ checks including the 6 new cache/merge proofs and populates cross-worker disk cache hits", async () => {
    const first = runOpsFormalVerification(REPOSITORY);
    expect(first.length).toBeGreaterThanOrEqual(166);
    const failed = first.filter((c) => !(c.holds && c.valid));
    expect(failed).toEqual([]);

    const names = new Set(first.map((c) => c.name));
    for (const req of [
      "ops_proof_cache_key_soundness",
      "ops_proof_merge_conflict_fail_closed",
      "ops_proof_cache_single_flight_safety",
      "ops_proof_cache_stale_hit_bug_caught",
      "ops_proof_cache_liveness",
      "ops_proof_cache_refinement",
    ]) {
      expect(names.has(req), `expected proof ${req}`).toBe(true);
    }

    // Clear in-process memory cache to verify deterministic cross-worker disk cache hits for all discovered proof files (root + shards).
    clearOpsProofMemoryCache();
    const discoveredPaths = discoverOpsProofPaths(REPOSITORY);
    expect(discoveredPaths.length).toBeGreaterThanOrEqual(2);
    const cachedAll: OpsProofCheckEntry[] = [];
    for (const proofPath of discoveredPaths) {
      const bytes = readFileSync(proofPath, "utf8");
      const hit = readCachedOpsProofProgram(bytes, REPOSITORY);
      expect(hit.hit, `expected disk cache hit for ${proofPath}`).toBe(true);
      cachedAll.push(...(hit.results ?? []));
    }
    expect(cachedAll).toEqual(first);

    clearOpsProofMemoryCache();
    const warmDisk = runOpsFormalVerification(REPOSITORY);
    expect(warmDisk).toEqual(first);

    // Async API also serves directly from content-hash cache without re-evaluating.
    clearOpsProofMemoryCache();
    const warmAsync = await runOpsFormalVerificationAsync(REPOSITORY, false);
    expect(warmAsync).toEqual(first);
  });
});
