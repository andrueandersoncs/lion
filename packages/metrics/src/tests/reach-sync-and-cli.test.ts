/**
 * Property-based tests for monotone cross-worktree reach-map sync
 * (`reach-map-merge-kernel.ts`, `reach-map-ops.ts`, `reach.ts`) and strict
 * multi-value CLI parsing in `affected.ts` and `mutate.ts`.
 */
import { spawnSync } from "node:child_process";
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
import { Arbitrary } from "effect";
import { parseAffectedArgs } from "../../affected.ts";
import { parseMutateArgs } from "../../mutate.ts";
import type { Reached, ReachMap } from "../affected.ts";
import { validateAffectedArgs } from "../affected-cli.ts";
import {
  classifyLongOptionToken,
  extractInlineOptionValue,
  extractOptionName,
} from "../cli-args-kernel.ts";
import { cleanGitEnv } from "../git-env.ts";
import { mergeReachMap, readRawMap, unionReachMaps } from "../reach.ts";
import {
  mergeOrderForMaps,
  shouldPreserveReachEntry,
  shouldPruneOnRefresh,
} from "../reach-map-merge-kernel.ts";
import { between, element, word } from "./generators.ts";

const bool = element([true, false] as const);

const makeReached = (pkg: string, name: string, seconds: number): Reached => ({
  package: `packages/${pkg}`,
  packages: [],
  reaches: [`packages/${pkg}/src/tests/${name}.test.ts`],
  repository: false,
  seconds,
  test: `packages/${pkg}/src/tests/${name}.test.ts`,
});

describe("monotone cross-worktree reach-map sync", () => {
  it.prop(
    "additive mergeReachMap (pruneMissing=false) never drops sibling worktrees' entries while overwriting updated entries",
    {
      localNames: Arbitrary.array(word, { maxLength: 4, minLength: 1 }),
      siblingNames: Arbitrary.array(word, { maxLength: 4, minLength: 1 }),
      updatedSeconds: between(1, 50),
    },
    ({ localNames, siblingNames, updatedSeconds }) => {
      const localUnique = [...new Set(localNames)].map((n) => `local-${n}`);
      const siblingUnique = [...new Set(siblingNames)].map(
        (n) => `sibling-${n}`
      );
      const existing: ReachMap = {
        commit: "aaaa111",
        tests: [
          ...localUnique.map((n) => makeReached("metrics", n, 1)),
          ...siblingUnique.map((n) => makeReached("core", n, 2)),
        ],
      };
      const target = localUnique[0] as string;
      const updated = [makeReached("metrics", target, updatedSeconds)];
      // Current worktree only has `localUnique` on disk (none of `siblingUnique`).
      const presentLocally = new Set(
        localUnique.map((n) => `packages/metrics/src/tests/${n}.test.ts`)
      );

      const merged = mergeReachMap(
        existing,
        updated,
        presentLocally,
        "aaaa111",
        { pruneMissing: false }
      );

      for (const s of siblingUnique) {
        const path = `packages/core/src/tests/${s}.test.ts`;
        expect(merged.tests.some((t) => t.test === path)).toBe(true);
      }
      const updatedEntry = merged.tests.find(
        (t) => t.test === `packages/metrics/src/tests/${target}.test.ts`
      );
      expect(updatedEntry?.seconds).toBe(updatedSeconds);
    }
  );

  it.prop(
    "unionReachMaps preserves every test key from both maps, lets overlay win on collisions, and is idempotent",
    {
      baseOnly: Arbitrary.array(word, { maxLength: 3 }),
      overlayOnly: Arbitrary.array(word, { maxLength: 3 }),
      sharedKey: word,
      baseSec: between(1, 20),
      overlaySec: between(21, 40),
    },
    ({ baseOnly, overlayOnly, sharedKey, baseSec, overlaySec }) => {
      const base: ReachMap = {
        commit: "base111",
        tests: [
          makeReached("a", `shared-${sharedKey}`, baseSec),
          ...[...new Set(baseOnly)].map((n) => makeReached("a", `b-${n}`, 1)),
        ],
      };
      const overlay: ReachMap = {
        commit: "over222",
        tests: [
          makeReached("a", `shared-${sharedKey}`, overlaySec),
          ...[...new Set(overlayOnly)].map((n) =>
            makeReached("b", `o-${n}`, 2)
          ),
        ],
      };
      const merged = unionReachMaps(base, overlay);
      expect(merged.commit).toBe("over222");
      expect(unionReachMaps(merged, merged)).toEqual(merged);
      expect(
        merged.tests.find(
          (t) => t.test === `packages/a/src/tests/shared-${sharedKey}.test.ts`
        )?.seconds
      ).toBe(overlaySec);
      for (const entry of base.tests) {
        expect(merged.tests.some((t) => t.test === entry.test)).toBe(true);
      }
      for (const entry of overlay.tests) {
        expect(merged.tests.some((t) => t.test === entry.test)).toBe(true);
      }
    }
  );

  it.prop(
    "kernel laws: shouldPreserveReachEntry, shouldPruneOnRefresh, and mergeOrderForMaps match monotone cross-worktree semantics",
    {
      isCommand: bool,
      isPresent: bool,
      pruneMissing: bool,
      localMtime: between(1, 10_000),
      sharedMtime: between(1, 10_000),
    },
    ({ isCommand, isPresent, pruneMissing, localMtime, sharedMtime }) => {
      expect(shouldPreserveReachEntry(isCommand, isPresent, false)).toBe(true);
      if (isCommand || isPresent) {
        expect(
          shouldPreserveReachEntry(isCommand, isPresent, pruneMissing)
        ).toBe(true);
      }
      expect(shouldPruneOnRefresh(true, pruneMissing)).toBe(false);
      expect(mergeOrderForMaps(localMtime, sharedMtime)).toBe(
        localMtime > sharedMtime ? "local-wins" : "shared-wins"
      );
    }
  );

  it.prop(
    "readRawMap union-merges diverged local and shared maps with newer mtime winning on collisions",
    {
      localOnlyName: word,
      sharedOnlyName: word,
      sharedNewer: bool,
    },
    ({ localOnlyName, sharedOnlyName, sharedNewer }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-reach-union-"));
      try {
        spawnSync("git", ["init", "-q"], { cwd: dir, env: cleanGitEnv() });
        const localDir = join(dir, "out/reach");
        mkdirSync(localDir, { recursive: true });
        const localPath = join(localDir, "map.json");
        const sharedPath = join(dir, ".git", "lion-reach-map.json");
        const localMap: ReachMap = {
          commit: "local01",
          tests: [
            makeReached("metrics", `l-${localOnlyName}`, 3),
            makeReached("metrics", "collide", 10),
          ],
        };
        const sharedMap: ReachMap = {
          commit: "share02",
          tests: [
            makeReached("metrics", `s-${sharedOnlyName}`, 4),
            makeReached("metrics", "collide", 20),
          ],
        };
        writeFileSync(localPath, JSON.stringify(localMap));
        writeFileSync(sharedPath, JSON.stringify(sharedMap));
        const older = new Date(1_700_000_000_000);
        const newer = new Date(1_700_000_060_000);
        utimesSync(
          localPath,
          sharedNewer ? older : newer,
          sharedNewer ? older : newer
        );
        utimesSync(
          sharedPath,
          sharedNewer ? newer : older,
          sharedNewer ? newer : older
        );

        const merged = readRawMap(dir);
        expect(merged).toBeDefined();
        expect(
          merged?.tests.some(
            (t) =>
              t.test === `packages/metrics/src/tests/l-${localOnlyName}.test.ts`
          )
        ).toBe(true);
        expect(
          merged?.tests.some(
            (t) =>
              t.test ===
              `packages/metrics/src/tests/s-${sharedOnlyName}.test.ts`
          )
        ).toBe(true);
        expect(
          merged?.tests.find(
            (t) => t.test === "packages/metrics/src/tests/collide.test.ts"
          )?.seconds
        ).toBe(sharedNewer ? 20 : 10);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});

describe("strict multi-value CLI parsing (affected & mutate)", () => {
  it.prop(
    "parseAffectedArgs merges --only=val, repeated --only, and space-separated positional targets without dropping any",
    {
      t1: word,
      t2: word,
      t3: word,
    },
    ({ t1, t2, t3 }) => {
      const f1 = `a-${t1}.test.ts`;
      const f2 = `b-${t2}.test.ts`;
      const f3 = `c-${t3}.test.ts`;
      const parsed = parseAffectedArgs([
        "--map",
        `--only=${f1}`,
        "--only",
        f2,
        f3,
      ]);
      expect(parsed.map).toBe(true);
      expect(parsed.only).toBe(`${f1},${f2},${f3}`);
      expect(parsed.unexpectedArgs).toEqual([]);
      expect(parsed.unknownFlags).toEqual([]);
    }
  );

  it.prop(
    "parseAffectedArgs surfaces unknown flags and unexpected positional args without --only, and validateAffectedArgs rejects them",
    {
      typo: word,
      stray: word,
    },
    ({ typo, stray }) => {
      const unknownFlag = `bogus-${typo}`;
      const parsedUnknown = parseAffectedArgs(["--map", `--${unknownFlag}`]);
      expect(parsedUnknown.unknownFlags).toEqual([unknownFlag]);
      expect(validateAffectedArgs(parsedUnknown)).toContain(`--${unknownFlag}`);

      const parsedStray = parseAffectedArgs(["--map", `stray-${stray}`]);
      expect(parsedStray.unexpectedArgs).toEqual([`stray-${stray}`]);
      expect(validateAffectedArgs(parsedStray)).toContain(`stray-${stray}`);

      const parsedValid = parseAffectedArgs(["--map", "--unmapped"]);
      expect(validateAffectedArgs(parsedValid)).toBeUndefined();
    }
  );

  it.prop(
    "parseMutateArgs combines repeated --in and --in=val options and flags unknown CLI flags",
    {
      p1: word,
      p2: word,
      badFlag: word,
    },
    ({ p1, p2, badFlag }) => {
      const parsed = parseMutateArgs([
        `--in=${p1}`,
        "--in",
        p2,
        "--ignore-stale",
        `--bad-${badFlag}`,
      ]);
      expect(parsed.inFiles).toBe(`${p1},${p2}`);
      expect(parsed.ignoreStale).toBe(true);
      expect(parsed.unknownFlags).toEqual([`bad-${badFlag}`]);
    }
  );

  it.prop(
    "cli-args-kernel classifies --opt=val and preserves '=' in values",
    {
      left: word,
      right: word,
    },
    ({ left, right }) => {
      const tok = `--only=${left}=${right}`;
      expect(classifyLongOptionToken(tok, ["only"])).toBe("option-inline");
      expect(extractOptionName(tok)).toBe("only");
      expect(extractInlineOptionValue(tok)).toBe(`${left}=${right}`);
    }
  );
});
