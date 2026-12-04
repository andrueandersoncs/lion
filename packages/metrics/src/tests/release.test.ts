import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  computePublishWaves,
  discoverPublicPackages,
  findLockfileDrift,
  findReleaseCommitForPackage,
  type PublicPackageInfo,
  parseReleaseArgs,
} from "../release.ts";
import {
  bumpSemver,
  classifyDepSpecDrift,
  classifyReleaseTagAction,
  findPackedManifestDrift,
  formatReleaseTagName,
  isRegistryPropagated,
  isUnresolvedProtocolSpec,
  shouldSkipPublishedVersion,
} from "../release-kernel.ts";
import { REPOSITORY } from "../sources.ts";

const semverPart = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 50 })
);

const bumpKind = Schema.Literals(["major", "minor", "patch"]);
const CIRCULAR_RE = /Circular/;
const HARDCODED_CLI_VERSION_RE = /export const VERSION\s*=\s*["']\d+\.\d+/;
const HARDCODED_MCP_VERSION_RE =
  /serverInfo:\s*\{\s*name:\s*["']lion-mcp["'],\s*version:\s*["']\d+\.\d+/;
const GIT_SHA_RE = /^[0-9a-f]{40}$/;

describe("release-kernel and release CLI", () => {
  it.prop(
    "bumpSemver strictly advances the requested component and resets lower components",
    {
      kind: bumpKind,
      major: semverPart,
      minor: semverPart,
      patch: semverPart,
    },
    ({ kind, major, minor, patch }) => {
      const next = bumpSemver(major, minor, patch, kind);
      const parts = next.split(".").map((s) => Number.parseInt(s, 10));
      expect(parts).toHaveLength(3);
      if (kind === "major") {
        expect(parts).toEqual([major + 1, 0, 0]);
      } else if (kind === "minor") {
        expect(parts).toEqual([major, minor + 1, 0]);
      } else {
        expect(parts).toEqual([major, minor, patch + 1]);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "isUnresolvedProtocolSpec and classifyDepSpecDrift detect workspace:/catalog: and stale internal deps",
    {
      major: semverPart,
      minor: semverPart,
      protocol: Schema.Literals(["workspace:*", "workspace:^", "catalog:"]),
      stale: Schema.Boolean,
    },
    ({ major, minor, protocol, stale }) => {
      const expected = `${major}.${minor}.0`;
      const actual = stale ? `${major}.${minor + 1}.0` : expected;
      expect(isUnresolvedProtocolSpec(protocol)).toBe(true);
      expect(isUnresolvedProtocolSpec(expected)).toBe(false);
      expect(classifyDepSpecDrift(protocol, expected)).toBe(
        "unresolved-protocol"
      );
      expect(classifyDepSpecDrift(actual, expected)).toBe(
        stale ? "stale-internal" : "ok"
      );
      expect(classifyDepSpecDrift(actual, "")).toBe("ok");
      expect(isRegistryPropagated(actual, expected)).toBe(!stale);
      expect(isRegistryPropagated("", "")).toBe(false);
      expect(
        shouldSkipPublishedVersion(
          [expected, `${major}.${minor + 2}.0`],
          actual
        )
      ).toBe(!stale);
      expect(shouldSkipPublishedVersion([expected], "")).toBe(false);
      expect(shouldSkipPublishedVersion([], expected)).toBe(false);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "findPackedManifestDrift reports exact errors iff version mismatches, protocol is unresolved, or internal dep is stale",
    {
      coreMinor: semverPart,
      hasUnresolved: Schema.Boolean,
      staleInternal: Schema.Boolean,
      wrongSelfVersion: Schema.Boolean,
    },
    ({ coreMinor, hasUnresolved, staleInternal, wrongSelfVersion }) => {
      const coreVer = `0.${coreMinor}.0`;
      const uiVer = "0.3.0";
      const packedVer = wrongSelfVersion ? "0.2.0" : uiVer;
      const deps: Record<string, string> = {
        "@lionlang/core": staleInternal ? `0.${coreMinor + 1}.0` : coreVer,
        effect: hasUnresolved ? "catalog:" : "4.1.2",
      };
      const errors = findPackedManifestDrift(
        "@lionlang/ui",
        uiVer,
        packedVer,
        deps,
        { "@lionlang/core": coreVer, "@lionlang/ui": uiVer }
      );
      const expectedCount =
        (wrongSelfVersion ? 1 : 0) +
        (hasUnresolved ? 1 : 0) +
        (staleInternal ? 1 : 0);
      expect(errors).toHaveLength(expectedCount);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "computePublishWaves partitions any DAG into sorted topological waves with every dep strictly earlier",
    {
      edge01: Schema.Boolean,
      edge02: Schema.Boolean,
      edge12: Schema.Boolean,
      edge13: Schema.Boolean,
      edge23: Schema.Boolean,
    },
    ({ edge01, edge02, edge12, edge13, edge23 }) => {
      const pkgs: PublicPackageInfo[] = [
        {
          deps: ["effect"],
          dir: "packages/p0",
          name: "@p/0",
          version: "1.0.0",
        },
        {
          deps: edge01 ? ["@p/0"] : [],
          dir: "packages/p1",
          name: "@p/1",
          version: "1.0.0",
        },
        {
          deps: [...(edge02 ? ["@p/0"] : []), ...(edge12 ? ["@p/1"] : [])],
          dir: "packages/p2",
          name: "@p/2",
          version: "1.0.0",
        },
        {
          deps: [...(edge13 ? ["@p/1"] : []), ...(edge23 ? ["@p/2"] : [])],
          dir: "packages/p3",
          name: "@p/3",
          version: "1.0.0",
        },
      ];
      const waves = computePublishWaves(pkgs);
      const waveOf = new Map<string, number>();
      let count = 0;
      for (const [wIdx, wave] of waves.entries()) {
        const names = wave.map((p) => p.name);
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
        for (const p of wave) {
          waveOf.set(p.name, wIdx);
          count += 1;
        }
      }
      expect(count).toBe(pkgs.length);
      for (const pkg of pkgs) {
        const myWave = waveOf.get(pkg.name) ?? -1;
        for (const dep of pkg.deps) {
          if (waveOf.has(dep)) {
            expect(waveOf.get(dep) ?? 999).toBeLessThan(myWave);
          }
        }
      }
    },
    { arbitrary: { runs: 32 } }
  );

  it.prop(
    "computePublishWaves rejects cyclic public package graphs",
    {
      prefix: Schema.Literals(["a", "b", "c"]),
    },
    ({ prefix }) => {
      const cyclic: PublicPackageInfo[] = [
        {
          deps: [`@${prefix}/y`],
          dir: "packages/x",
          name: `@${prefix}/x`,
          version: "1.0.0",
        },
        {
          deps: [`@${prefix}/x`],
          dir: "packages/y",
          name: `@${prefix}/y`,
          version: "1.0.0",
        },
      ];
      expect(() => computePublishWaves(cyclic)).toThrow(CIRCULAR_RE);
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "parseReleaseArgs validates subcommands, known flags, and --wait-timeout",
    {
      cmd: Schema.Literals(["status", "verify", "publish", "tag"]),
      dryRun: Schema.Boolean,
      fixDrift: Schema.Boolean,
      tag: Schema.Boolean,
      timeout: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 600 })),
      waitRegistry: Schema.Boolean,
    },
    ({ cmd, dryRun, fixDrift, tag, timeout, waitRegistry }) => {
      const argv: string[] = [cmd, `--wait-timeout=${timeout}`];
      if (dryRun) {
        argv.push("--dry-run");
      }
      if (fixDrift) {
        argv.push("--fix-drift");
      }
      if (tag) {
        argv.push("--tag");
      }
      if (waitRegistry) {
        argv.push("--wait-registry");
      }
      const parsed = parseReleaseArgs(argv);
      expect(parsed.command).toBe(cmd);
      expect(parsed.dryRun).toBe(dryRun);
      expect(parsed.fixDrift).toBe(fixDrift);
      expect(parsed.tag).toBe(tag);
      expect(parsed.waitRegistry).toBe(waitRegistry);
      expect(parsed.waitTimeoutSeconds).toBe(timeout);

      expect(() => parseReleaseArgs([cmd, "--bogus-flag"])).toThrow();
      expect(() => parseReleaseArgs(["unknown-cmd"])).toThrow();
      expect(() => parseReleaseArgs([cmd, "--wait-timeout=0"])).toThrow();
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "classifyReleaseTagAction enforces npm-gated tagging, release-note commit binding, idempotency, and drift detection",
    {
      hasReleaseCommit: Schema.Boolean,
      isLiveOnNpm: Schema.Boolean,
      major: semverPart,
      minor: semverPart,
      tagState: Schema.Literals(["missing", "matching", "drifted"]),
    },
    ({ hasReleaseCommit, isLiveOnNpm, major, minor, tagState }) => {
      const version = `${major}.${minor}.0`;
      const pkg = "@lionlang/rex";
      expect(formatReleaseTagName(pkg, version)).toBe(`${pkg}@${version}`);
      const liveVersions = isLiveOnNpm ? [version, "0.0.1"] : ["0.0.1"];
      const releaseCommit = hasReleaseCommit ? "deadbeef1234" : "";
      let existingTag = "cafebabe9999";
      if (tagState === "missing") {
        existingTag = "";
      } else if (tagState === "matching") {
        existingTag = releaseCommit;
      }
      const action = classifyReleaseTagAction(
        pkg,
        version,
        liveVersions,
        existingTag,
        releaseCommit
      );
      if (!isLiveOnNpm) {
        expect(action).toBe("blocked-unpublished");
      } else if (!hasReleaseCommit) {
        expect(action).toBe("blocked-no-release-note");
      } else if (tagState === "matching") {
        expect(action).toBe("already-tagged");
      } else if (tagState === "missing") {
        expect(action).toBe("create-tag");
      } else {
        expect(action).toBe("repoint-drifted-tag");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "CLI derives VERSION directly from ../package.json with zero hardcoded version literals and findReleaseCommitForPackage resolves committed history/releases commits",
    { _tick: Schema.Literal(1) },
    () => {
      const cliIdx = readFileSync(
        join(REPOSITORY, "packages/cli/src/index.ts"),
        "utf8"
      );
      const cliMcp = readFileSync(
        join(REPOSITORY, "packages/cli/src/mcp.ts"),
        "utf8"
      );
      expect(cliIdx).toContain("../package.json");
      expect(cliIdx).not.toMatch(HARDCODED_CLI_VERSION_RE);
      expect(cliMcp).toContain("../package.json");
      expect(cliMcp).not.toMatch(HARDCODED_MCP_VERSION_RE);

      const rexReleaseSha = findReleaseCommitForPackage(
        REPOSITORY,
        "@lionlang/rex",
        "0.1.0"
      );
      expect(rexReleaseSha).toMatch(GIT_SHA_RE);
    },
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "live repository dynamically discovers every non-private workspace package with zero lockfile drift and strict topological publish waves",
    { _tick: Schema.Literal(1) },
    () => {
      const expectedPublicNames = readdirSync(join(REPOSITORY, "packages"), {
        withFileTypes: true,
      })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            existsSync(join(REPOSITORY, "packages", entry.name, "package.json"))
        )
        .map((entry) => {
          const manifest = JSON.parse(
            readFileSync(
              join(REPOSITORY, "packages", entry.name, "package.json"),
              "utf8"
            )
          ) as { readonly name?: string; readonly private?: boolean };
          return manifest.private === true ? undefined : manifest.name;
        })
        .filter((name): name is string => typeof name === "string")
        .sort((a, b) => a.localeCompare(b));

      const pkgs = discoverPublicPackages(REPOSITORY);
      expect(pkgs.map((p) => p.name)).toEqual(expectedPublicNames);
      expect(pkgs.some((p) => p.name === "@lionlang/core")).toBe(true);
      expect(findLockfileDrift(REPOSITORY)).toEqual([]);

      const waves = computePublishWaves(pkgs);
      const waveOf = new Map<string, number>();
      for (const [waveIdx, wave] of waves.entries()) {
        for (const pkg of wave) {
          waveOf.set(pkg.name, waveIdx);
        }
      }
      expect(waveOf.size).toBe(pkgs.length);
      for (const pkg of pkgs) {
        const pkgWave = waveOf.get(pkg.name) ?? -1;
        for (const dep of pkg.deps) {
          if (waveOf.has(dep)) {
            expect(waveOf.get(dep) ?? 999).toBeLessThan(pkgWave);
          }
        }
      }
    },
    { arbitrary: { runs: 1 } }
  );
});
