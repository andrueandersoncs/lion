/**
 * Property-based tests for dynamic `POLICY_EXTENSIONS` auto-discovery,
 * shared lexical-binding-aware `probe-ast.ts` (`at-risk.ts` +
 * `probe-path-existence.ts` including `repo/exports`), and TypeScript AST
 * parsing in `repo-probe-ops.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { pathsOf } from "../at-risk.ts";
import {
  discoverPolicyExtensionFiles,
  loadPolicyExtensions,
  POLICY_EXTENSIONS,
} from "../policy/extensions.ts";
import { extractStaticProbeFilePaths } from "../policy/probe-path-existence.ts";
import {
  collectRepoProbeOpAtoms,
  extractConstStringArray,
} from "../policy/repo-probe-ops.ts";

const IDENT_RE = /^[a-z][a-z0-9]{2,8}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const flagArb = Arbitrary.schema(Schema.Boolean);

describe("dynamic policy extension discovery, shared probe AST, and TS AST repo-probe-ops", () => {
  it.effect.prop(
    "discoverPolicyExtensionFiles and loadPolicyExtensions auto-discover extension modules, ignore types/extensions/tests, and reject duplicates",
    {
      duplicateName: flagArb,
      stemA: identArb,
      stemB: identArb,
    },
    ({ duplicateName, stemA, stemB }) =>
      Effect.promise(async () => {
        const liveNames = POLICY_EXTENSIONS.map((e) => e.name);
        for (const required of [
          "composite-vitest-tsconfig",
          "probe-path-existence",
          "repo-probe-ops-parity",
          "unscaled-test-timeout",
        ]) {
          expect(liveNames).toContain(required);
        }

        const root = mkdtempSync(join(tmpdir(), "lion-ext-discover-"));
        try {
          const nameA = `a-${stemA}`;
          const nameB = duplicateName ? nameA : `b-${stemB}`;
          writeFileSync(join(root, "types.ts"), "export type X = string;\n");
          writeFileSync(join(root, "extensions.ts"), "export const x = 1;\n");
          writeFileSync(join(root, "foo.test.ts"), "export const x = 1;\n");
          writeFileSync(
            join(root, `${nameA}.ts`),
            `export const extA = { collectAtoms: () => [], name: ${JSON.stringify(nameA)} };\n`
          );
          writeFileSync(
            join(root, `z-${stemB}.ts`),
            `export const extB = { collectAtoms: () => [], name: ${JSON.stringify(nameB)} };\n`
          );

          const discovered = discoverPolicyExtensionFiles(root);
          expect(discovered).toEqual([`${nameA}.ts`, `z-${stemB}.ts`].sort());

          if (duplicateName) {
            await expect(loadPolicyExtensions(root)).rejects.toThrow(
              "Duplicate PolicyExtensionSpec"
            );
          } else {
            const loaded = await loadPolicyExtensions(root);
            expect(loaded.map((e) => e.name).sort()).toEqual(
              [nameA, nameB].sort()
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "at-risk pathsOf and probe-path-existence share lexical binding tracking and cover repo/exports",
    {
      bound: flagArb,
      op: Arbitrary.schema(
        Schema.Literals(["repo/exports", "repo/json", "repo/read"])
      ),
      stem: identArb,
    },
    ({ bound, op, stem }) => {
      const target = `packages/metrics/src/${stem}.ts`;
      const program = bound ? ["lambda", ["file"], [op, "file"]] : [op, target];
      expect(pathsOf(program, {})).toEqual(bound ? ["."] : [target]);
      expect(extractStaticProbeFilePaths(program)).toEqual(
        bound ? [] : [target]
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "repo-probe-ops TS AST parser handles comments, multiline spreads, as const, and Set wrappers accurately",
    {
      includeCommentDecoy: flagArb,
      opName: identArb,
    },
    ({ includeCommentDecoy, opName }) => {
      const op = `repo/${opName}`;
      const comment = includeCommentDecoy
        ? '// "repo/commented-decoy"\n/* "repo/block-decoy" */\n'
        : "";
      const repoSrc = [
        comment,
        `export const REPO_FILE_OPS = [\n  ${comment ? "/* inline */ " : ""}"repo/read",\n  "${op}",\n] as const;`,
        `export const REPO_PATH_OPS = [\n  ...REPO_FILE_OPS,\n  "repo/run",\n] as const;`,
      ].join("\n");
      expect(extractConstStringArray(repoSrc, "REPO_FILE_OPS")).toEqual(
        [op, "repo/read"].sort()
      );

      const root = mkdtempSync(join(tmpdir(), "lion-ast-probe-ops-"));
      try {
        mkdirSync(join(root, "packages/history/src"), { recursive: true });
        writeFileSync(join(root, "packages/history/src/repo.ts"), repoSrc);
        writeFileSync(
          join(root, "packages/history/src/cache.ts"),
          [
            comment,
            'import {\n  REPO_PATH_OPS,\n} from "./repo.ts";',
            'const CACHE_READ_OPS: ReadonlySet<string> = new Set(\n  REPO_PATH_OPS.filter((x) => x !== "repo/run")\n);',
            "export const ok = CACHE_READ_OPS.size;",
          ].join("\n")
        );
        const atoms = collectRepoProbeOpAtoms(root);
        const cacheOps = atoms
          .filter(
            (
              a
            ): a is readonly [
              string,
              readonly [string, string],
              readonly [string, string],
              readonly [string, string],
            ] =>
              Array.isArray(a) &&
              a[0] === "consumer_repo_probe_op" &&
              Array.isArray(a[1]) &&
              a[1][1] === "packages/history/src/cache.ts"
          )
          .map((a) => a[3][1])
          .sort();
        expect(cacheOps).toEqual([op, "repo/read"].sort());
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );
});
