/**
 * Property-based tests for lexical-binding-aware static repo call extraction,
 * dynamic-path cache soundness, supersession/retirement-aware probe expectation
 * resolution, and unified dynamic dist freshness.
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  REEXEC_ENV_VAR,
  shouldCheckDistFreshnessInCommand,
} from "../../history.ts";
import {
  discoverDistBuiltPackages as discoverFromCache,
  findStaleBuiltPackages as findStaleFromCache,
  probeInputPaths,
} from "../cache.ts";
import {
  checkBuiltDistFreshness,
  discoverDistBuiltPackages,
  findStaleBuiltPackages,
} from "../dist-freshness.ts";
import { probePathsOf, resolveActiveProbeExpectations } from "../plan.ts";
import type { Notes } from "../record.ts";
import { extractStaticRepoCalls } from "../repo.ts";

const IDENT_RE = /^[a-z][a-z0-9-]{2,10}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const flagArb = Arbitrary.schema(Schema.Boolean);

describe("lexical static repo calls, supersession-aware expectations, and unified dist freshness", () => {
  it.prop(
    "extractStaticRepoCalls distinguishes bound lambda/define/let variables from static file paths for both probeInputPaths and probePathsOf",
    {
      bindKind: Arbitrary.schema(
        Schema.Literals(["lambda", "let", "define", "static"])
      ),
      pathStem: identArb,
      varName: Arbitrary.schema(Schema.Literals(["file", "f", "path"])),
    },
    ({ bindKind, pathStem, varName }) => {
      const staticPath = `packages/metrics/src/${pathStem}.ts`;
      let program: unknown;
      if (bindKind === "lambda") {
        program = ["lambda", [varName], ["repo/read", varName]];
      } else if (bindKind === "let") {
        program = ["let", [[varName, staticPath]], ["repo/read", varName]];
      } else if (bindKind === "define") {
        program = [
          "begin",
          ["define", varName, staticPath],
          ["repo/read", varName],
        ];
      } else {
        program = ["repo/read", staticPath];
      }

      const calls = extractStaticRepoCalls(program);
      expect(calls).toHaveLength(1);
      if (bindKind === "static") {
        expect(calls[0]).toEqual({ arg: staticPath, op: "repo/read" });
        expect(probeInputPaths(program)).toContain(staticPath);
        expect(probePathsOf(program)).toEqual([staticPath]);
      } else {
        expect(calls[0]).toEqual({ arg: undefined, op: "repo/read" });
        expect(probeInputPaths(program)).toBeUndefined();
        expect(probePathsOf(program)).toEqual(["."]);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "resolveActiveProbeExpectations drops retired holds:false rule predictions and was:-superseded values regardless of note ordering",
    {
      caseName: identArb,
      retiredFirst: flagArb,
      ruleName: identArb,
      supersededFirst: flagArb,
    },
    ({ caseName, retiredFirst, ruleName, supersededFirst }) => {
      const ruleNote: Notes = {
        claims: [
          {
            quote: "rule",
            says: {
              area: "tests",
              holds: true,
              predicts: [{ behavior: `r-${caseName}`, is: "old-rule-val" }],
              rule: ruleName,
              statement: "old rule",
            },
          },
        ],
      };
      const retireNote: Notes = {
        claims: [
          {
            quote: "retire",
            says: {
              area: "tests",
              holds: false,
              rule: ruleName,
              statement: "old rule",
            },
          },
        ],
      };
      const origBehavior: Notes = {
        claims: [
          {
            quote: "orig",
            says: {
              area: "tests",
              behavior: `b-${caseName}`,
              is: "split",
            },
          },
        ],
      };
      const nextBehavior: Notes = {
        claims: [
          {
            quote: "next",
            says: {
              area: "tests",
              behavior: `b-${caseName}`,
              is: "combined",
              was: "split",
            },
          },
        ],
      };

      const notesList: Notes[] = [
        ...(retiredFirst ? [retireNote, ruleNote] : [ruleNote, retireNote]),
        ...(supersededFirst
          ? [nextBehavior, origBehavior]
          : [origBehavior, nextBehavior]),
      ];

      const active = resolveActiveProbeExpectations(notesList);
      expect(active.has(`behavior:r-${caseName}`)).toBe(false);
      expect(active.get(`behavior:b-${caseName}`)).toBe("combined");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "dist-freshness.ts dynamically discovers dist-producing packages and agrees with cache.ts delegates",
    {
      isStale: flagArb,
      pkgStem: identArb,
    },
    ({ isStale, pkgStem }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-unified-dist-"));
      try {
        const pkg = `pkg-${pkgStem}`;
        const baseSec = 1_700_000_000;
        mkdirSync(join(root, "packages", pkg, "src"), { recursive: true });
        mkdirSync(join(root, "packages", pkg, "dist"), { recursive: true });
        const pkgJsonPath = join(root, "packages", pkg, "package.json");
        writeFileSync(
          pkgJsonPath,
          JSON.stringify({
            name: `@lionlang/${pkg}`,
            scripts: { build: "tsdown" },
          })
        );
        utimesSync(pkgJsonPath, baseSec, baseSec);
        const srcPath = join(root, "packages", pkg, "src", "index.ts");
        const distPath = join(root, "packages", pkg, "dist", "index.mjs");
        writeFileSync(srcPath, "export const v = 1;\n");
        writeFileSync(distPath, "export const v = 1;\n");
        utimesSync(
          srcPath,
          baseSec + (isStale ? 10 : 0),
          baseSec + (isStale ? 10 : 0)
        );
        utimesSync(distPath, baseSec, baseSec);

        expect(discoverDistBuiltPackages(root)).toEqual([pkg]);
        expect(discoverFromCache(root)).toEqual([pkg]);
        expect(findStaleBuiltPackages(root)).toEqual(isStale ? [pkg] : []);
        expect(findStaleFromCache(root)).toEqual(isStale ? [pkg] : []);
        expect(checkBuiltDistFreshness(root).ok).toBe(!isStale);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "shouldCheckDistFreshnessInCommand skips redundant dist scans iff LION_DIST_REFRESHED, LION_HISTORY_REEXECED, or LION_ALLOW_STALE_DIST is 1",
    {
      allowStale: flagArb,
      distRefreshed: flagArb,
      reexeced: flagArb,
    },
    ({ allowStale, distRefreshed, reexeced }) => {
      const env: NodeJS.ProcessEnv = {
        ...(allowStale ? { LION_ALLOW_STALE_DIST: "1" } : {}),
        ...(distRefreshed ? { LION_DIST_REFRESHED: "1" } : {}),
        ...(reexeced ? { [REEXEC_ENV_VAR]: "1" } : {}),
      };
      expect(shouldCheckDistFreshnessInCommand(env)).toBe(
        !(allowStale || distRefreshed || reexeced)
      );
    },
    { arbitrary: { runs: 20 } }
  );
});
