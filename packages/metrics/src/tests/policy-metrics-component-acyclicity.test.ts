import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import { auditLockfileWorkspaceVersions as auditLockfileFromRoot } from "../lockfile-workspace-versions.ts";
import {
  isDisallowedMetricsComponentEdge,
  isMetricsComponentEdgeAllowed,
  METRICS_EXTERNAL_LAYER,
  METRICS_POLICY_LAYER,
  METRICS_ROOT_LAYER,
  METRICS_TOP_LAYER,
  metricsCycleEdgeCountAfterRemoval,
} from "../metrics-component-acyclicity-kernel.ts";
import {
  discoverPolicyExtensions as discoverExtsFacade,
  discoverPolicyExtensionFiles as discoverFilesFacade,
  isPolicyExtensionSpec as isSpecFacade,
  loadPolicyExtensions as loadExtsFacade,
  loadPolicyExtensionsFromDir as loadExtsFromDirFacade,
  POLICY_EXTENSIONS as POLICY_EXTENSIONS_FACADE,
} from "../policy/extensions.ts";
import { auditLockfileWorkspaceVersions as auditLockfileFacade } from "../policy/lockfile-workspace-version-sync.ts";
import {
  auditMetricsComponentAcyclicity,
  collectMetricsComponentAcyclicityAtoms,
  formatMetricsComponentAcyclicityHint,
  metricsComponentAcyclicityExtension,
  metricsComponentLayerOf,
} from "../policy/metrics-component-acyclicity.ts";
import { readTextOrEmpty as readTextOrEmptyFacade } from "../policy/site-catalog-sync.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import {
  discoverPolicyExtensionFiles,
  discoverPolicyExtensions,
  isPolicyExtensionSpec,
  loadPolicyExtensions,
  loadPolicyExtensionsFromDir,
  POLICY_EXTENSIONS,
} from "../policy-extensions.ts";
import { readTextOrEmpty } from "../repo-helpers.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const layerArb = Schema.Int.check(
  Schema.isBetween({ minimum: -2, maximum: 4 })
);
const metricsLayerArb = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 2 })
);
const nonNegIntArb = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 40 })
);

describe("metrics-component-acyclicity stratified invariant & formal proofs", () => {
  it.prop(
    "kernel predicates are exact Boolean complements and forbid all 2-cycles across stratified layers",
    { a: layerArb, b: layerArb, c: metricsLayerArb, d: metricsLayerArb },
    ({ a, b, c, d }) => {
      expect(isMetricsComponentEdgeAllowed(a, b)).toBe(
        !isDisallowedMetricsComponentEdge(a, b)
      );
      if (c !== d) {
        expect(
          isMetricsComponentEdgeAllowed(c, d) &&
            isMetricsComponentEdgeAllowed(d, c)
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "metricsCycleEdgeCountAfterRemoval shrinks monotonically in [0, u] and reaches 0 when r >= u",
    { u: nonNegIntArb, r: nonNegIntArb },
    ({ u, r }) => {
      const rem = metricsCycleEdgeCountAfterRemoval(u, r);
      expect(rem).toBeGreaterThanOrEqual(0);
      expect(rem).toBeLessThanOrEqual(u);
      if (r >= u) {
        expect(rem).toBe(0);
      } else {
        expect(rem).toBe(u - r);
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "auditMetricsComponentAcyclicity flags every upward metrics/(root) -> metrics/policy import and allows downward/intra-layer edges",
    {
      rootSlug: identArb,
      policySlug: identArb,
      topSlug: identArb,
      includeUpward: Schema.Boolean,
    },
    ({ rootSlug, policySlug, topSlug, includeUpward }) => {
      const rootFile = `packages/metrics/src/${rootSlug}.ts`;
      const policyFile = `packages/metrics/src/policy/${policySlug}.ts`;
      const topFile = `packages/metrics/${topSlug}.ts`;
      const otherPkgFile = `packages/core/src/modules/${rootSlug}.ts`;

      expect(metricsComponentLayerOf(rootFile)).toBe(METRICS_ROOT_LAYER);
      expect(metricsComponentLayerOf(policyFile)).toBe(METRICS_POLICY_LAYER);
      expect(metricsComponentLayerOf(topFile)).toBe(METRICS_TOP_LAYER);
      expect(metricsComponentLayerOf(otherPkgFile)).toBe(
        METRICS_EXTERNAL_LAYER
      );

      const files = [rootFile, policyFile, topFile, otherPkgFile];
      const edges: (readonly [string, string])[] = [
        [topFile, policyFile],
        [topFile, rootFile],
        [policyFile, rootFile],
        [rootFile, otherPkgFile],
        ...(includeUpward ? ([[rootFile, policyFile]] as const) : []),
      ];

      const violations = auditMetricsComponentAcyclicity(files, edges);
      if (includeUpward) {
        expect(violations).toEqual([
          {
            srcFile: rootFile,
            srcLayer: METRICS_ROOT_LAYER,
            tgtFile: policyFile,
            tgtLayer: METRICS_POLICY_LAYER,
          },
        ]);
      } else {
        expect(violations).toEqual([]);
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "Lion Datalog policy derives metrics-root-imports-policy with actionable hint iff upward atoms exist",
    {
      rootSlug: identArb,
      policySlug: identArb,
      hasUpward: Schema.Boolean,
    },
    ({ rootSlug, policySlug, hasUpward }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const srcFile = `packages/metrics/src/${rootSlug}.ts`;
        const tgtFile = `packages/metrics/src/policy/${policySlug}.ts`;
        const extraAtoms: readonly unknown[] = hasUpward
          ? [
              [
                "metrics_upward_component_import",
                ["quote", srcFile],
                ["quote", tgtFile],
              ],
            ]
          : [];
        const facts = emptyFacts({ extraAtoms });
        const result = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hits = violationsOfKind(result, "metrics-root-imports-policy");
        if (hasUpward) {
          expect(hits).toHaveLength(1);
          const first = hits[0];
          expect(first).toBeDefined();
          if (first !== undefined) {
            expect(first.subject).toBe(srcFile);
            expect(first.detail).toContain(tgtFile);
            const hint = formatPolicyHint(first);
            expect(hint).toContain("packages/metrics/src/");
            expect(formatMetricsComponentAcyclicityHint(first)).toContain(
              srcFile
            );
          }
        } else {
          expect(hits).toHaveLength(0);
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "backward-compatible facades delegate identically to metrics/(root) implementations",
    {
      pkgName: identArb,
      v1: nonNegIntArb,
      v2: nonNegIntArb,
    },
    ({ pkgName, v1, v2 }) => {
      const declared = { [`@lionlang/${pkgName}`]: `0.${v1}.0` };
      const locked = { [`@lionlang/${pkgName}`]: `0.${v2}.0` };
      expect(auditLockfileFacade(declared, locked)).toEqual(
        auditLockfileFromRoot(declared, locked)
      );
      expect(readTextOrEmptyFacade).toBe(readTextOrEmpty);
      expect(discoverFilesFacade).toBe(discoverPolicyExtensionFiles);
      expect(discoverExtsFacade).toBe(discoverPolicyExtensions);
      expect(isSpecFacade).toBe(isPolicyExtensionSpec);
      expect(loadExtsFacade).toBe(loadPolicyExtensions);
      expect(loadExtsFromDirFacade).toBe(loadPolicyExtensionsFromDir);
      expect(POLICY_EXTENSIONS_FACADE).toBe(POLICY_EXTENSIONS);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "enforces zero metrics/(root) -> metrics/policy upward edges on the live repository and passes all 7 Lion formal + TLA+ proofs",
    () =>
      Effect.gen(function* () {
        expect(metricsComponentAcyclicityExtension.name).toBe(
          "metrics-component-acyclicity"
        );
        const liveAtoms = collectMetricsComponentAcyclicityAtoms(REPOSITORY);
        expect(liveAtoms).toEqual([]);

        const tlaPath = join(
          REPOSITORY,
          "packages/metrics/src/metrics-component-acyclicity-tla.lion.json"
        );
        const tlaProg = JSON.parse(readFileSync(tlaPath, "utf8")) as unknown;
        const checks = (yield* run(tlaProg, stdlib)) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(checks).toHaveLength(7);
        for (const check of checks) {
          expect(check.holds).toBe(true);
          expect(check.valid).toBe(true);
        }
      })
  );
});
