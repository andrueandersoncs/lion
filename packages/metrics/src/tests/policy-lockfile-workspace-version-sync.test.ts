import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditLockfileWorkspaceVersions,
  collectLockfileWorkspaceVersionAtoms,
  parseLockfileWorkspaceVersions,
} from "../policy/lockfile-workspace-version-sync.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const semverPart = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 99 })
);

const POLICY_LOAD_ERROR_RE = /Policy failed to load/;

describe("lockfile-workspace-version-sync modular policy invariant", () => {
  it.prop(
    "auditLockfileWorkspaceVersions flags drift iff lockfile version differs or is missing",
    {
      major: semverPart,
      minor: semverPart,
      patch: semverPart,
      inSync: Schema.Boolean,
      missingFromLock: Schema.Boolean,
    },
    ({ major, minor, patch, inSync, missingFromLock }) => {
      const pkgVer = `${major}.${minor}.${patch}`;
      const staleVer = `${major}.${minor}.${patch + 1}`;
      const declared = { "@lionlang/core": pkgVer };
      const lockVersions: Record<string, string> = missingFromLock
        ? {}
        : { "@lionlang/core": inSync ? pkgVer : staleVer };
      const records = auditLockfileWorkspaceVersions(declared, lockVersions);
      expect(records).toHaveLength(1);
      const rec = records[0];
      expect(rec).toBeDefined();
      expect(rec?.pkgVersion).toBe(pkgVer);
      if (missingFromLock) {
        expect(rec?.lockfileVersion).toBe("(missing)");
      } else {
        expect(rec?.lockfileVersion).toBe(inSync ? pkgVer : staleVer);
      }
      expect(rec?.pkgVersion !== rec?.lockfileVersion).toBe(
        missingFromLock || !inSync
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "parseLockfileWorkspaceVersions parses JSONC trailing commas and skips root/unversioned workspaces",
    {
      coreMinor: semverPart,
      uiMinor: semverPart,
    },
    ({ coreMinor, uiMinor }) => {
      const coreVer = `0.${coreMinor}.0`;
      const uiVer = `0.${uiMinor}.0`;
      const lockText = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "lion-monorepo",
    },
    "packages/agent": {
      "name": "@lionlang/agent",
    },
    "packages/core": {
      "name": "@lionlang/core",
      "version": "${coreVer}",
    },
    "packages/ui": {
      "name": "@lionlang/ui",
      "version": "${uiVer}",
    },
  },
}`;
      const parsed = parseLockfileWorkspaceVersions(lockText);
      expect(parsed).toEqual({
        "@lionlang/core": coreVer,
        "@lionlang/ui": uiVer,
      });
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Datalog invariant fires lockfile-workspace-version-drift iff bun.lock disagrees with packages/*/package.json",
    {
      minor: semverPart,
      inSync: Schema.Boolean,
      omitFromLock: Schema.Boolean,
    },
    ({ minor, inSync, omitFromLock }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-lockfile-ver-"));
        try {
          const pkgVer = `0.${minor}.0`;
          const lockVer = inSync ? pkgVer : `0.${minor + 1}.0`;
          mkdirSync(join(root, "packages", "core"), { recursive: true });
          mkdirSync(join(root, "packages", "agent"), { recursive: true });
          writeFileSync(
            join(root, "packages", "core", "package.json"),
            JSON.stringify({ name: "@lionlang/core", version: pkgVer })
          );
          writeFileSync(
            join(root, "packages", "agent", "package.json"),
            JSON.stringify({ name: "@lionlang/agent", private: true })
          );
          const workspaces: Record<string, unknown> = {
            "": { name: "lion-monorepo" },
            "packages/agent": { name: "@lionlang/agent" },
          };
          if (!omitFromLock) {
            workspaces["packages/core"] = {
              name: "@lionlang/core",
              version: lockVer,
            };
          }
          writeFileSync(
            join(root, "bun.lock"),
            JSON.stringify({ lockfileVersion: 1, workspaces }, null, 2)
          );
          const extraAtoms = collectLockfileWorkspaceVersionAtoms(root);
          expect(extraAtoms).toHaveLength(1);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms,
          });
          const drift = violationsOfKind(
            report,
            "lockfile-workspace-version-drift"
          );
          const shouldFail = omitFromLock || !inSync;
          expect(drift.length > 0).toBe(shouldFail);
          for (const v of drift) {
            const hint = formatPolicyHint(v);
            expect(hint).toBeDefined();
            expect((hint ?? "").includes("bun install --lockfile-only")).toBe(
              true
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "live repository passes lockfile-workspace-version-sync policy with zero violations",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const extraAtoms = collectLockfileWorkspaceVersionAtoms(REPOSITORY);
        expect(extraAtoms.length).toBeGreaterThanOrEqual(4);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms,
        });
        const drift = violationsOfKind(
          report,
          "lockfile-workspace-version-drift"
        );
        expect(drift).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "violationsOfKind throws on policy-load-error and filters cleanly otherwise",
    {
      hasLoadError: Schema.Boolean,
      matchCount: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 5 })
      ),
      otherCount: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 5 })
      ),
    },
    ({ hasLoadError, matchCount, otherCount }) => {
      const violations = [
        ...Array.from({ length: matchCount }, (_, i) => ({
          detail: `drift-${i}`,
          kind: "lockfile-workspace-version-drift",
          proofValid: true,
          subject: `pkg-${i}`,
          why: null,
        })),
        ...Array.from({ length: otherCount }, (_, i) => ({
          detail: `other-${i}`,
          kind: "unrelated-kind",
          proofValid: true,
          subject: `other-${i}`,
          why: null,
        })),
        ...(hasLoadError
          ? [
              {
                detail: "Unbound variable: !=",
                kind: "policy-load-error",
                proofValid: false,
                subject: "policy/repo-invariants.json",
                why: null,
              },
            ]
          : []),
      ];
      const report = {
        factCount: 1,
        ok: violations.length === 0,
        violations,
      };
      if (hasLoadError) {
        expect(() =>
          violationsOfKind(report, "lockfile-workspace-version-drift")
        ).toThrow(POLICY_LOAD_ERROR_RE);
      } else {
        const filtered = violationsOfKind(
          report,
          "lockfile-workspace-version-drift"
        );
        expect(filtered).toHaveLength(matchCount);
        expect(
          filtered.every((v) => v.kind === "lockfile-workspace-version-drift")
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );
});
