/**
 * Property-based tests for Lion's universal commutative, fail-closed 3-way
 * Lion/JSON AST merge engine, fail-closed merge-driver dispatch, and
 * auto-discovered modular Mission Control proof shards.
 */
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
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  findSemanticMergeRule,
  installMergeDriver,
  mergeFrictionJson,
} from "../merge-driver.ts";
import { discoverOpsProofPaths, type OpsProofCheckResult } from "../ops-ui.ts";
import { resolveFrictionConflictsInRepo } from "../regen.ts";
import { REPOSITORY } from "../sources.ts";
import {
  isUniversalLionJsonPath,
  mergeUniversalLionJson,
} from "../universal-json-merge.ts";
import {
  chooseBlockMergeOrder,
  decideJsonDriverFallback,
  isUniversalLionJsonMergeCandidate,
  resolveThreeWayKeyedOutcome,
} from "../universal-json-merge-kernel.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{1,10}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 1 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("universal commutative fail-closed Lion/JSON 3-way AST merge", () => {
  it.prop(
    "kernel predicates uphold 3-way symmetry, fail-closed divergence, commutative block ordering, and non-generated driver safety",
    {
      basePresent: boolArb,
      cmp: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: -50 }))
      ),
      hasRule: boolArb,
      isGen: boolArb,
      oursEqBase: boolArb,
      oursEqTheirs: boolArb,
      oursPresent: boolArb,
      theirsEqBase: boolArb,
      theirsPresent: boolArb,
    },
    ({
      basePresent,
      cmp,
      hasRule,
      isGen,
      oursEqBase,
      oursEqTheirs,
      oursPresent,
      theirsEqBase,
      theirsPresent,
    }) => {
      const outcome = resolveThreeWayKeyedOutcome(
        basePresent,
        oursPresent,
        theirsPresent,
        oursEqBase,
        theirsEqBase,
        oursEqTheirs
      );
      if (oursEqTheirs) {
        expect(outcome).not.toBe("conflict");
      }
      if (cmp !== 0) {
        expect(chooseBlockMergeOrder(cmp)).not.toBe(
          chooseBlockMergeOrder(-cmp)
        );
      }
      const driverAction = decideJsonDriverFallback(hasRule, isGen);
      if (!(hasRule || isGen)) {
        expect(driverAction).toBe("fail-closed");
      }
      expect(
        isUniversalLionJsonMergeCandidate(
          "packages/metrics/ops/formal-spec.lion.json",
          false
        )
      ).toBe(true);
      expect(
        isUniversalLionJsonMergeCandidate("policy/spec-targets.json", true)
      ).toBe(false);
      expect(isUniversalLionJsonMergeCandidate("tsconfig.json", false)).toBe(
        false
      );
    },
    { arbitrary: { runs: 120 } }
  );

  it.prop(
    "Lion begin programs with trailing array/make proof suites merge commutatively while preserving intra-branch declaration dependencies and failing closed on same-symbol divergence",
    {
      conflictSameProof: boolArb,
      oursId: identArb,
      oursVal: smallInt,
      theirsId: identArb,
      theirsVal: smallInt,
    },
    ({ conflictSameProof, oursId, oursVal, theirsId, theirsVal }) => {
      const baseProg = [
        "begin",
        ["define", "base_x", 1],
        [
          "array/make",
          {
            detail: ["quote", "base check"],
            holds: ["=", "base_x", 1],
            kind: ["quote", "proof/prove"],
            name: ["quote", "base_check"],
            valid: true,
          },
        ],
      ];
      // Ours deliberately adds z_helper BEFORE a_proof (reverse alphabetical)
      // to verify intra-branch dependency order is never inverted.
      const oursHelper = `z_o_${oursId}`;
      const oursProof = `a_o_${oursId}`;
      const theirsHelper = `z_t_${theirsId}`;
      const theirsProof = `a_t_${theirsId}`;

      const oursProg = [
        "begin",
        ["define", "base_x", conflictSameProof ? 2 : 1],
        ["define", oursHelper, oursVal],
        ["define", oursProof, ["=", oursHelper, oursVal]],
        [
          "array/make",
          {
            detail: ["quote", "base check"],
            holds: ["=", "base_x", 1],
            kind: ["quote", "proof/prove"],
            name: ["quote", "base_check"],
            valid: true,
          },
          {
            detail: ["quote", `ours ${oursId}`],
            holds: oursProof,
            kind: ["quote", "proof/prove"],
            name: ["quote", oursProof],
            valid: true,
          },
        ],
      ];
      const theirsProg = [
        "begin",
        ["define", "base_x", conflictSameProof ? 3 : 1],
        ["define", theirsHelper, theirsVal],
        ["define", theirsProof, ["=", theirsHelper, theirsVal]],
        [
          "array/make",
          {
            detail: ["quote", "base check"],
            holds: ["=", "base_x", 1],
            kind: ["quote", "proof/prove"],
            name: ["quote", "base_check"],
            valid: true,
          },
          {
            detail: ["quote", `theirs ${theirsId}`],
            holds: theirsProof,
            kind: ["quote", "proof/prove"],
            name: ["quote", theirsProof],
            valid: true,
          },
        ],
      ];

      const baseText = `${JSON.stringify(baseProg, null, 2)}\n`;
      const oursText = `${JSON.stringify(oursProg, null, 2)}\n`;
      const theirsText = `${JSON.stringify(theirsProg, null, 2)}\n`;

      const fwd = mergeUniversalLionJson(baseText, oursText, theirsText);
      const rev = mergeUniversalLionJson(baseText, theirsText, oursText);

      if (conflictSameProof) {
        expect(fwd.ok).toBe(false);
        expect(rev.ok).toBe(false);
        return;
      }

      expect(fwd.ok).toBe(true);
      expect(rev.ok).toBe(true);
      if (!(fwd.ok && rev.ok)) {
        return;
      }
      // Strictly commutative: merge(B, O, T) === merge(B, T, O)
      expect(fwd.merged).toBe(rev.merged);
      // Idempotent on merged result
      const idem = mergeUniversalLionJson(baseText, fwd.merged, fwd.merged);
      expect(idem.ok).toBe(true);
      expect(idem.merged).toBe(fwd.merged);

      // Merged Lion program MUST actually evaluate cleanly in Lion without unbound symbols!
      const parsedMerged = JSON.parse(fwd.merged);
      const evaluated = Effect.runSync(
        run(parsedMerged, stdlib)
      ) as readonly OpsProofCheckResult[];
      expect(evaluated).toHaveLength(3);
      expect(evaluated.every((r) => r.holds && r.valid)).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Lion spec modules (specs/**/*.lion.json) merge disjoint imports, same-from import sets, constants, functions, and theorems commutatively while failing closed on same-function divergence",
    {
      conflictSameFn: boolArb,
      oursFn: identArb,
      theirsFn: identArb,
    },
    ({ conflictSameFn, oursFn, theirsFn }) => {
      const baseSpec = {
        constants: [{ export: true, name: "BASE_C", value: 1 }],
        functions: [
          {
            body: ["number/add", "x", 1],
            export: true,
            name: "baseFn",
            params: [["x", "number"]],
            returns: "number",
          },
        ],
        imports: [{ from: "./shared.ts", names: ["alpha"] }],
        module: "demo-spec",
        target: "packages/metrics/src/demo-spec.ts",
        tier: "verified-kernel",
      };
      const oFnName = `fn_o_${oursFn}`;
      const tFnName = `fn_t_${theirsFn}`;
      const oursSpec = {
        ...baseSpec,
        constants: [
          ...baseSpec.constants,
          { export: false, name: `C_O_${oursFn}`, value: 2 },
        ],
        functions: [
          {
            ...baseSpec.functions[0],
            body: conflictSameFn
              ? ["number/add", "x", 2]
              : baseSpec.functions[0]?.body,
          },
          {
            body: 10,
            export: true,
            name: oFnName,
            params: [],
            returns: "number",
          },
        ],
        imports: [
          { from: "./shared.ts", names: ["alpha", `imp_o_${oursFn}`] },
          { from: `./o-${oursFn}.ts`, names: ["helperO"] },
        ],
      };
      const theirsSpec = {
        ...baseSpec,
        constants: [
          ...baseSpec.constants,
          { export: false, name: `C_T_${theirsFn}`, value: 3 },
        ],
        functions: [
          {
            ...baseSpec.functions[0],
            body: conflictSameFn
              ? ["number/add", "x", 3]
              : baseSpec.functions[0]?.body,
          },
          {
            body: 20,
            export: true,
            name: tFnName,
            params: [],
            returns: "number",
          },
        ],
        imports: [
          { from: "./shared.ts", names: ["alpha", `imp_t_${theirsFn}`] },
          { from: `./t-${theirsFn}.ts`, names: ["helperT"] },
        ],
      };

      const baseText = `${JSON.stringify(baseSpec, null, 2)}\n`;
      const oursText = `${JSON.stringify(oursSpec, null, 2)}\n`;
      const theirsText = `${JSON.stringify(theirsSpec, null, 2)}\n`;

      const fwd = mergeUniversalLionJson(baseText, oursText, theirsText);
      const rev = mergeUniversalLionJson(baseText, theirsText, oursText);

      if (conflictSameFn) {
        expect(fwd.ok).toBe(false);
        expect(rev.ok).toBe(false);
        return;
      }

      expect(fwd.ok).toBe(true);
      expect(rev.ok).toBe(true);
      if (!(fwd.ok && rev.ok)) {
        return;
      }
      expect(fwd.merged).toBe(rev.merged);

      const merged = JSON.parse(fwd.merged) as {
        readonly functions: readonly { readonly name: string }[];
        readonly imports: readonly {
          readonly from: string;
          readonly names: readonly string[];
        }[];
      };
      expect(merged.functions.map((f) => f.name)).toContain(oFnName);
      expect(merged.functions.map((f) => f.name)).toContain(tFnName);
      const sharedImport = merged.imports.find((i) => i.from === "./shared.ts");
      expect(sharedImport?.names).toContain(`imp_o_${oursFn}`);
      expect(sharedImport?.names).toContain(`imp_t_${theirsFn}`);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "plain JSON object registries and keyed JSON arrays merge commutatively and fail closed on same-leaf conflicts",
    {
      conflictSameLeaf: boolArb,
      oursKey: identArb,
      theirsKey: identArb,
    },
    ({ conflictSameLeaf, oursKey, theirsKey }) => {
      const base = {
        entries: [{ id: "shared", score: 1, tag: "v0" }],
        nested: { existing: 1 },
      };
      const ours = {
        entries: [
          { id: "shared", score: conflictSameLeaf ? 2 : 1, tag: "v-ours" },
          { id: `o-${oursKey}`, score: 10, tag: "o" },
        ],
        nested: { existing: 1, [`k_o_${oursKey}`]: true },
      };
      const theirs = {
        entries: [
          { id: "shared", score: conflictSameLeaf ? 3 : 2, tag: "v0" },
          { id: `t-${theirsKey}`, score: 20, tag: "t" },
        ],
        nested: { existing: 1, [`k_t_${theirsKey}`]: false },
      };
      const bText = `${JSON.stringify(base, null, 2)}\n`;
      const oText = `${JSON.stringify(ours, null, 2)}\n`;
      const tText = `${JSON.stringify(theirs, null, 2)}\n`;

      const fwd = mergeUniversalLionJson(bText, oText, tText);
      const rev = mergeUniversalLionJson(bText, tText, oText);
      if (conflictSameLeaf) {
        expect(fwd.ok).toBe(false);
        expect(rev.ok).toBe(false);
        return;
      }
      expect(fwd.ok).toBe(true);
      expect(rev.ok).toBe(true);
      if (!(fwd.ok && rev.ok)) {
        return;
      }
      expect(fwd.merged).toBe(rev.merged);
      const parsed = JSON.parse(fwd.merged) as {
        readonly entries: readonly {
          readonly id: string;
          readonly score: number;
          readonly tag: string;
        }[];
        readonly nested: Record<string, unknown>;
      };
      const shared = parsed.entries.find((e) => e.id === "shared");
      expect(shared).toEqual({ id: "shared", score: 2, tag: "v-ours" });
      expect(parsed.nested[`k_o_${oursKey}`]).toBe(true);
      expect(parsed.nested[`k_t_${theirsKey}`]).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "SEMANTIC_MERGE_RULES routes *.lion.json and non-generated *.json to universal-lion-json while keeping specialized rules and generated artifacts intact, and live git resolves conflicts cleanly",
    {
      oursId: identArb,
      theirsId: identArb,
    },
    ({ oursId, theirsId }) => {
      expect(
        findSemanticMergeRule(
          "packages/metrics/ops/proofs/structural-merge-and-lock.formal.lion.json"
        )?.name
      ).toBe("universal-lion-json");
      expect(
        findSemanticMergeRule("specs/metrics/ops-ui.lion.json")?.name
      ).toBe("universal-lion-json");
      expect(
        findSemanticMergeRule("research/frontier/taxonomy.json")?.name
      ).toBe("universal-lion-json");
      expect(findSemanticMergeRule("policy/spec-targets.json")).toBeUndefined();
      expect(
        findSemanticMergeRule("packages/examples/capability-atlas.json")
      ).toBeUndefined();
      expect(isUniversalLionJsonPath("tsconfig.json")).toBe(false);
      // Specialized rules MUST retain priority over universal catch-all
      expect(findSemanticMergeRule("policy/repo-invariants.json")?.name).toBe(
        "policy-invariants"
      );
      expect(findSemanticMergeRule("packages/core/package.json")?.name).toBe(
        "package-json-exports"
      );
      expect(
        findSemanticMergeRule("packages/metrics/ops/formal-spec.lion.json")
          ?.name
      ).toBe("ops-proof-programs");

      const root = mkdtempSync(join(tmpdir(), "lion-universal-json-git-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        mkdirSync(join(root, "specs"), { recursive: true });
        mkdirSync(join(root, "research/frontier"), { recursive: true });
        const specPath = "specs/demo.lion.json";
        const regPath = "research/frontier/taxonomy.json";

        const baseSpec = {
          functions: [{ body: 1, export: true, name: "baseFn", params: [] }],
          module: "demo",
          target: "packages/metrics/src/demo.ts",
        };
        const baseReg = { domains: [{ id: "d0", weight: 1 }] };
        writeFileSync(
          join(root, specPath),
          `${JSON.stringify(baseSpec, null, 2)}\n`
        );
        writeFileSync(
          join(root, regPath),
          `${JSON.stringify(baseReg, null, 2)}\n`
        );
        writeFileSync(join(root, "notes.txt"), "base\n");
        git("add", "-A");
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          join(root, specPath),
          `${JSON.stringify(
            {
              ...baseSpec,
              functions: [
                ...baseSpec.functions,
                { body: 2, export: true, name: `o_${oursId}`, params: [] },
              ],
            },
            null,
            2
          )}\n`
        );
        writeFileSync(
          join(root, regPath),
          `${JSON.stringify(
            { domains: [...baseReg.domains, { id: `o_${oursId}`, weight: 2 }] },
            null,
            2
          )}\n`
        );
        git("add", "-A");
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          join(root, specPath),
          `${JSON.stringify(
            {
              ...baseSpec,
              functions: [
                ...baseSpec.functions,
                { body: 3, export: true, name: `t_${theirsId}`, params: [] },
              ],
            },
            null,
            2
          )}\n`
        );
        writeFileSync(
          join(root, regPath),
          `${JSON.stringify(
            {
              domains: [...baseReg.domains, { id: `t_${theirsId}`, weight: 3 }],
            },
            null,
            2
          )}\n`
        );
        git("add", "-A");
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const resolved = resolveFrictionConflictsInRepo(
          root,
          [specPath, regPath],
          mergeFrictionJson,
          env
        );
        expect(resolved.failed).toEqual([]);
        expect(resolved.remaining).toEqual([]);
        expect(resolved.resolved).toEqual([specPath, regPath]);

        const mergedSpec = readFileSync(join(root, specPath), "utf8");
        expect(mergedSpec).toContain(`o_${oursId}`);
        expect(mergedSpec).toContain(`t_${theirsId}`);
        expect(mergedSpec).not.toContain("<<<<<<<");

        // Also confirm merge-generated.ts fails closed on non-generated handwritten files
        const driverScript = join(
          REPOSITORY,
          "packages/metrics/merge-generated.ts"
        );
        expect(
          installMergeDriver(root, `bun run ${driverScript} %O %A %B %P`, env)
        ).toBe(true);
        const fakeBase = join(root, "b.tmp");
        const fakeOurs = join(root, "o.tmp");
        const fakeTheirs = join(root, "t.tmp");
        writeFileSync(fakeBase, "base\n");
        writeFileSync(fakeOurs, "ours\n");
        writeFileSync(fakeTheirs, "theirs\n");
        const failClosed = spawnSync(
          "bun",
          ["run", driverScript, fakeBase, fakeOurs, fakeTheirs, "notes.txt"],
          { cwd: root, encoding: "utf8", env }
        );
        expect(failClosed.status).toBe(1);
        expect(readFileSync(fakeOurs, "utf8")).toContain("<<<<<<<");
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );

  const liveFormalShardRes = Effect.runSync(
    run(
      JSON.parse(
        readFileSync(
          join(
            REPOSITORY,
            "packages/metrics/ops/proofs/structural-merge-and-lock.formal.lion.json"
          ),
          "utf8"
        )
      ),
      stdlib
    )
  ) as readonly OpsProofCheckResult[];
  const liveTlaShardRes = Effect.runSync(
    run(
      JSON.parse(
        readFileSync(
          join(
            REPOSITORY,
            "packages/metrics/ops/proofs/structural-merge-and-lock.tla.lion.json"
          ),
          "utf8"
        )
      ),
      stdlib
    )
  ) as readonly OpsProofCheckResult[];

  it.prop(
    "discoverOpsProofPaths auto-discovers modular packages/metrics/ops/proofs/*.lion.json shards and all structural-merge-and-lock shard proofs evaluate valid in Lion",
    { shardSuffix: identArb },
    ({ shardSuffix }) => {
      const livePaths = discoverOpsProofPaths(REPOSITORY);
      expect(
        livePaths.some((p) =>
          p.endsWith(
            "packages/metrics/ops/proofs/structural-merge-and-lock.formal.lion.json"
          )
        )
      ).toBe(true);
      expect(
        livePaths.some((p) =>
          p.endsWith(
            "packages/metrics/ops/proofs/structural-merge-and-lock.tla.lion.json"
          )
        )
      ).toBe(true);
      expect(liveFormalShardRes).toHaveLength(4);
      expect(liveTlaShardRes).toHaveLength(4);
      expect(
        [...liveFormalShardRes, ...liveTlaShardRes].every(
          (r) => r.holds && r.valid
        )
      ).toBe(true);

      // Verify synthetic shard directory auto-discovery sorts deterministically
      const tmp = mkdtempSync(join(tmpdir(), "lion-ops-shards-"));
      try {
        const proofsDir = join(tmp, "packages/metrics/ops/proofs");
        mkdirSync(proofsDir, { recursive: true });
        writeFileSync(
          join(tmp, "packages/metrics/ops/formal-spec.lion.json"),
          "[]"
        );
        writeFileSync(
          join(tmp, "packages/metrics/ops/tla-model.lion.json"),
          "[]"
        );
        writeFileSync(join(proofsDir, `z-${shardSuffix}.lion.json`), "[]");
        writeFileSync(join(proofsDir, `a-${shardSuffix}.lion.json`), "[]");
        writeFileSync(join(proofsDir, "README.md"), "ignored");
        const discovered = discoverOpsProofPaths(tmp);
        expect(discovered).toHaveLength(4);
        expect(discovered[2]?.endsWith(`a-${shardSuffix}.lion.json`)).toBe(
          true
        );
        expect(discovered[3]?.endsWith(`z-${shardSuffix}.lion.json`)).toBe(
          true
        );
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 5 } }
  );
});
