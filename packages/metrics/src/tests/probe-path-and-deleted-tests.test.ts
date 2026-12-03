/**
 * Property-based tests for modular `probe-path-existence` policy extension
 * (`dead-probe-file-ref`) and deleted-test pruning in `planPackageRuns`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { planPackageRuns } from "../affected-cli.ts";
import { load } from "../lion.ts";
import {
  collectProbeFileRefs,
  extractStaticProbeFilePaths,
  probePathExistenceExtension,
} from "../policy/probe-path-existence.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const IDENT_RE = /^[a-z][a-z0-9]{2,8}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const flagArb = Arbitrary.schema(Schema.Boolean);

const emptyFacts = (): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [],
});

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular dead-probe-file-ref policy and deleted-test pruning", () => {
  it.effect.prop(
    "probePathExistenceExtension flags dead-probe-file-ref with kernel-verified why proofs iff a static repo/read or repo/json path is missing while ignoring bound variables",
    {
      fileExists: flagArb,
      op: Arbitrary.schema(Schema.Literals(["repo/read", "repo/json"])),
      stem: identArb,
    },
    ({ fileExists, op, stem }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-probe-paths-"));
        try {
          const targetRel = `packages/demo/src/${stem}.ts`;
          mkdirSync(join(root, "history/research/probes"), { recursive: true });
          if (fileExists) {
            mkdirSync(join(root, "packages/demo/src"), { recursive: true });
            writeFileSync(join(root, targetRel), "export const x = 1;\n");
          }
          const dynamicProbe = ["lambda", ["file"], [op, "file"]];
          expect(extractStaticProbeFilePaths(dynamicProbe)).toEqual([]);

          writeFileSync(
            join(root, "history/research/probes/demo.json"),
            JSON.stringify([
              {
                area: "tests",
                case: `static-${stem}`,
                program: [op, targetRel],
              },
              {
                area: "tests",
                case: `dynamic-${stem}`,
                program: dynamicProbe,
              },
            ])
          );

          const refs = collectProbeFileRefs(root);
          expect(refs).toEqual([
            {
              exists: fileExists,
              path: targetRel,
              probe: `demo.json:static-${stem}`,
            },
          ]);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms: probePathExistenceExtension.collectAtoms(root, []),
          });
          const hit = report.violations.find(
            (v) =>
              v.kind === "dead-probe-file-ref" &&
              v.subject === `demo.json:static-${stem}`
          );
          if (fileExists) {
            expect(hit).toBeUndefined();
            expect(report.ok).toBe(true);
          } else {
            expect(report.ok).toBe(false);
            expect(hit).toBeDefined();
            expect(hit?.detail).toBe(targetRel);
            expect(hit?.proofValid).toBe(true);
            if (hit !== undefined) {
              expect(formatPolicyHint(hit)).toContain(targetRel);
            }
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "planPackageRuns filters out deleted test files via fileExists and omits vitest when all picked files were deleted",
    {
      keepA: flagArb,
      keepB: flagArb,
      stem: identArb,
    },
    ({ keepA, keepB, stem }) => {
      const a = `packages/metrics/src/tests/${stem}-a.test.ts`;
      const b = `packages/metrics/src/tests/${stem}-b.test.ts`;
      const existing = new Set<string>([
        ...(keepA ? [a] : []),
        ...(keepB ? [b] : []),
      ]);
      const plans = planPackageRuns(
        [
          {
            package: "packages/metrics",
            packages: [],
            reaches: [],
            repository: false,
            seconds: 1,
            test: a,
          },
          {
            package: "packages/metrics",
            packages: [],
            reaches: [],
            repository: false,
            seconds: 1,
            test: b,
          },
        ],
        { fileExists: (rel) => existing.has(rel) }
      );
      if (keepA || keepB) {
        expect(plans).toHaveLength(1);
        const expectedFiles = [
          ...(keepA ? [`src/tests/${stem}-a.test.ts`] : []),
          ...(keepB ? [`src/tests/${stem}-b.test.ts`] : []),
        ];
        expect(plans[0]?.commands).toEqual([
          ["bunx", "vitest", "run", ...expectedFiles],
        ]);
      } else {
        expect(plans).toEqual([]);
      }
    },
    { arbitrary: { runs: 25 } }
  );
});
