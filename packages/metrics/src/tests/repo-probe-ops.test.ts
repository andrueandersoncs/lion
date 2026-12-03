/**
 * Property-based tests for the modular `repo-probe-ops-parity` policy extension
 * (`policy/invariants/repo-probe-ops-parity.json` +
 * `packages/metrics/src/policy/repo-probe-ops.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectRepoProbeOpAtoms,
  extractConstStringArray,
  repoProbeOpsParityExtension,
} from "../policy/repo-probe-ops.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const OP_SUFFIX_RE = /^[a-z][a-z0-9-]{1,8}$/;
const opSuffixArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(OP_SUFFIX_RE))
);

const emptyFacts = (extraAtoms: readonly unknown[]): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  extraAtoms,
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [],
});

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular repo-probe-ops-parity policy extension", () => {
  it.effect.prop(
    "flags repo-probe-op-drift with kernel-verified why proofs iff any consumer drops a canonical repo/* op",
    {
      dropFrom: Arbitrary.schema(
        Schema.Literals(["none", "cache", "at-risk", "doc-probes"])
      ),
      opSuffix: opSuffixArb,
    },
    ({ dropFrom, opSuffix }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const customOp = `repo/${opSuffix}`;
        const fileOps = ["repo/read", "repo/files", customOp];
        const root = mkdtempSync(join(tmpdir(), "lion-probe-op-parity-"));
        try {
          mkdirSync(join(root, "packages/history/src"), { recursive: true });
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(root, "packages/site-runtime/src"), {
            recursive: true,
          });

          writeFileSync(
            join(root, "packages/history/src/repo.ts"),
            `export const REPO_FILE_OPS = ${JSON.stringify(fileOps)} as const;\nexport const REPO_PATH_OPS = [...REPO_FILE_OPS, "repo/run"] as const;\n`
          );

          const cacheContent =
            dropFrom === "cache"
              ? `const READ_OPS = new Set(["repo/read", "repo/files"]);\n`
              : `import { REPO_FILE_OPS } from "./repo.ts";\nconst READ_OPS = new Set<string>(REPO_FILE_OPS);\n`;
          writeFileSync(
            join(root, "packages/history/src/cache.ts"),
            cacheContent
          );

          const atRiskOps =
            dropFrom === "at-risk"
              ? ["repo/read", "repo/files", "repo/run"]
              : [...fileOps, "repo/run"];
          writeFileSync(
            join(root, "packages/metrics/src/at-risk.ts"),
            `export const AT_RISK_READ_OPS = ${JSON.stringify(atRiskOps)} as const;\n`
          );

          const docProbeOps =
            dropFrom === "doc-probes" ? ["repo/read", "repo/files"] : fileOps;
          writeFileSync(
            join(root, "packages/site-runtime/src/doc-probes.ts"),
            `export const DOC_PROBE_FILE_OPS = ${JSON.stringify(docProbeOps)} as const;\n`
          );

          expect(
            extractConstStringArray(
              `// const X = ["repo/commented"];\nexport const X = ${JSON.stringify(fileOps)} as const;`,
              "X"
            )
          ).toEqual([...fileOps].sort());

          const atoms = collectRepoProbeOpAtoms(root);
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts(atoms)
          );
          const driftHits = report.violations.filter(
            (v) => v.kind === "repo-probe-op-drift"
          );

          if (dropFrom === "none") {
            expect(driftHits).toEqual([]);
          } else {
            const expectedConsumer: Record<
              Exclude<typeof dropFrom, "none">,
              string
            > = {
              "at-risk": "packages/metrics/src/at-risk.ts",
              cache: "packages/history/src/cache.ts",
              "doc-probes": "packages/site-runtime/src/doc-probes.ts",
            };
            expect(driftHits.length).toBe(1);
            const hit = driftHits[0];
            expect(hit?.subject).toBe(expectedConsumer[dropFrom]);
            expect(hit?.detail).toBe(customOp);
            expect(hit?.proofValid).toBe(true);
            expect(
              formatPolicyHint({
                detail: customOp,
                kind: "repo-probe-op-drift",
                subject: expectedConsumer[dropFrom],
              })
            ).toContain(customOp);
            expect(
              repoProbeOpsParityExtension.formatHint?.({
                detail: customOp,
                kind: "repo-probe-op-drift",
                subject: expectedConsumer[dropFrom],
              })
            ).toContain("REPO_FILE_OPS");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
