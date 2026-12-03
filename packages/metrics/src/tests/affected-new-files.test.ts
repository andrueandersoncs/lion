/**
 * Property-based tests for sound new-file consumer scoping in `affected`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { pick, type Reached, type ReachMap } from "../affected.ts";
import { resolveScopedNewFileConsumers } from "../affected-new-files.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { element, word } from "./generators.ts";

const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

describe("sound new_file consumer scoping", () => {
  it.effect.prop(
    "resolveScopedNewFileConsumers soundly scopes new modules with mapped static/directory consumers and falls back to full package otherwise",
    {
      mode: element([
        "direct-import",
        "dir-autodiscovery",
        "standalone-test",
        "unimported-orphan",
        "unmapped-dead-end",
      ] as const),
      slug: word,
    },
    ({ mode, slug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-new-file-scope-"));
        try {
          mkdirSync(join(root, "packages/a/src/plugins"), { recursive: true });
          mkdirSync(join(root, "packages/a/src/tests"), { recursive: true });

          const loaderRel = "packages/a/src/plugins/loader.ts";
          const existingRel = "packages/a/src/existing.ts";
          const deadEndRel = "packages/a/src/unmapped-consumer.ts";
          const unrelatedRel = "packages/a/src/unrelated.ts";
          const tLoader = "packages/a/src/tests/loader.test.ts";
          const tUnrelated = "packages/a/src/tests/unrelated.test.ts";

          writeFileSync(
            join(root, loaderRel),
            'import { readdirSync } from "node:fs";\nexport const load = () => readdirSync(import.meta.dirname);\n'
          );
          writeFileSync(join(root, existingRel), "export const ok = 1;\n");
          writeFileSync(join(root, unrelatedRel), "export const u = 2;\n");

          let newFileRel: string;
          const extraTests: Reached[] = [];

          if (mode === "direct-import") {
            newFileRel = `packages/a/src/helper-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const h = 1;\n");
            writeFileSync(
              join(root, existingRel),
              `import { h } from "./helper-${slug}.ts";\nexport const ok = h;\n`
            );
          } else if (mode === "dir-autodiscovery") {
            newFileRel = `packages/a/src/plugins/${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const p = 1;\n");
          } else if (mode === "standalone-test") {
            newFileRel = `packages/a/src/tests/new-${slug}.test.ts`;
            writeFileSync(join(root, newFileRel), "export const t = 1;\n");
            extraTests.push({
              package: "packages/a",
              packages: [],
              reaches: [],
              repository: false,
              seconds: 1,
              test: newFileRel,
            });
          } else if (mode === "unimported-orphan") {
            newFileRel = `packages/a/src/orphan-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const o = 1;\n");
          } else {
            newFileRel = `packages/a/src/dead-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const d = 1;\n");
            writeFileSync(
              join(root, deadEndRel),
              `import { d } from "./dead-${slug}.ts";\nexport const dead = d;\n`
            );
          }

          const map: ReachMap = {
            commit: "abc1234",
            files: [loaderRel, existingRel, unrelatedRel, tLoader, tUnrelated],
            tests: [
              {
                package: "packages/a",
                packages: [],
                reaches: [loaderRel, existingRel],
                repository: false,
                seconds: 1,
                test: tLoader,
              },
              {
                package: "packages/a",
                packages: [],
                reaches: [unrelatedRel],
                repository: false,
                seconds: 50,
                test: tUnrelated,
              },
              ...extraTests,
            ],
          };

          const scopedNewFiles = resolveScopedNewFileConsumers(
            root,
            [newFileRel],
            map
          );
          const picked = yield* pick(
            yield* Effect.promise(() => lion),
            map,
            [
              {
                files: [newFileRel],
                id: "now",
                ...(scopedNewFiles.length === 0 ? {} : { scopedNewFiles }),
              },
            ],
            []
          );

          const pickedTests = picked.tests.now ?? [];
          if (mode === "direct-import" || mode === "dir-autodiscovery") {
            expect(scopedNewFiles).toHaveLength(1);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([tLoader]);
          } else if (mode === "standalone-test") {
            expect(scopedNewFiles).toEqual([[newFileRel, [newFileRel]]]);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([newFileRel]);
          } else {
            expect(scopedNewFiles).toEqual([]);
            expect(picked.unmapped.now ?? []).toEqual([newFileRel]);
            expect(pickedTests).toEqual([tLoader, tUnrelated]);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
