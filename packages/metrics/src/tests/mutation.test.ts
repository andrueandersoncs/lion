/**
 * Applying a mutation to text, checked against cutting the text by hand,
 * and checking mutations in several trees at once, each a folder of files
 * here, with tests that say which files they notice.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { parseMutateArgs } from "../../mutate.ts";
import {
  applyReanchorsToMutationsSpec,
  applyReanchorsToSource,
  checkAll,
  collectMutatedParseDiagnostics,
  findMutatedSourceParseErrors,
  findStaleMutations,
  mutated,
  planMutationReanchors,
  reanchorMutation,
  suggestMutationCandidates,
  summarizeMutationVerdicts,
  type Verdict,
} from "../mutation.ts";
import { MUTATIONS } from "../mutations.ts";
import { REPOSITORY } from "../sources.ts";
import { between, element, text } from "./generators.ts";

// The text around a mutation never holds the letters the mutation looks for.
const around = text(/^[ab \n]{0,12}$/);
const find = text(/^[xyz]{1,4}$/);
const replace = text(/^[a-z ]{0,6}$/);
const specMutName = text(/^[a-z]{4,10}$/);
const specMutFind = text(/^[a-z0-9_() ]{4,16}$/);

describe("mutated", () => {
  it.prop(
    "replaces the one place the text occurs, and nothing else",
    { after: around, before: around, find, replace },
    ({ after, before, find: found, replace: replacement }) => {
      expect(
        mutated(`${before}${found}${after}`, {
          find: found,
          replace: replacement,
        })
      ).toBe(`${before}${replacement}${after}`);
    }
  );

  it.prop(
    "is stale when the text occurs more than once, or not at all",
    {
      copies: Arbitrary.array(around, { maxLength: 3 }),
      find,
      first: around,
      replace,
    },
    ({ copies, find: found, first, replace: replacement }) => {
      // One piece gives no occurrence; three or more give at least two.
      const pieces = copies.length === 1 ? [first] : [first, ...copies, first];
      const source = pieces.length === 1 ? first : pieces.join(found);
      const occurrences = pieces.length - 1;
      expect(mutated(source, { find: found, replace: replacement })).toBe(
        occurrences === 1 ? `${first}${replacement}${first}` : undefined
      );
    }
  );
});

describe("checkAll", () => {
  it.effect.prop(
    "breaks each file in a tree of its own, and leaves every tree as it was",
    {
      files: Arbitrary.array(Arbitrary.all({ after: around, before: around }), {
        minLength: 1,
        maxLength: 6,
      }),
      find,
      replace,
      trees: between(1, 3),
    },
    ({ files, find: found, replace: replacement, trees }) =>
      Effect.promise(async () => {
        const roots = Array.from({ length: trees }, () =>
          mkdtempSync(join(tmpdir(), "lion-mutation-"))
        );
        const whole = ({ after, before }: (typeof files)[number]) =>
          `${before}${found}${after}`;
        for (const root of roots) {
          for (const [at, file] of files.entries()) {
            writeFileSync(join(root, `${at}.txt`), whole(file));
          }
        }
        const mutations = files.map((_, at) => ({
          file: `${at}.txt`,
          find: found,
          name: `file ${at}`,
          replace: replacement,
          tests: [`${at}`],
        }));
        // The tests "pass" on a file with an even number: that one is missed.
        const seen: string[] = [];
        const visited = new Set<string>();
        const verdicts = await checkAll(
          mutations,
          roots,
          () => undefined,
          (root, [at = ""]) => {
            seen.push(readFileSync(join(root, `${at}.txt`), "utf8"));
            const baseline = !visited.has(at);
            visited.add(at);
            return Promise.resolve(baseline || Number(at) % 2 === 0);
          }
        );
        expect(verdicts).toEqual(
          files.map((_, at) => (at % 2 === 0 ? "missed" : "caught"))
        );
        // The unmodified baseline and each seeded defect ran on the same tree.
        expect([...seen].sort()).toEqual(
          files
            .flatMap(({ after, before }) => [
              `${before}${found}${after}`,
              `${before}${replacement}${after}`,
            ])
            .sort()
        );
        for (const root of roots) {
          for (const [at, file] of files.entries()) {
            expect(readFileSync(join(root, `${at}.txt`), "utf8")).toBe(
              whole(file)
            );
          }
          rmSync(root, { recursive: true });
        }
      })
  );
});

describe("findStaleMutations", () => {
  it.prop(
    "flags exactly the targeted mutations whose find anchor does not occur once",
    {
      counts: Arbitrary.array(between(0, 3), { maxLength: 6, minLength: 1 }),
      filterFirstOnly: between(0, 1),
      find,
      replace,
    },
    ({ counts, filterFirstOnly, find: found, replace: replacement }) => {
      const files = new Map<string, string>();
      const mutations = counts.map((count, at) => {
        const file = `file_${at}.ts`;
        files.set(
          file,
          count === 0 ? "ab" : new Array(count).fill(found).join(" ab ")
        );
        return {
          file,
          find: found,
          name: `mutation ${at}`,
          replace: replacement,
        };
      });
      const targetFiles =
        filterFirstOnly === 1 ? new Set(["file_0.ts"]) : undefined;
      const stale = findStaleMutations(mutations, ".", targetFiles, (file) =>
        files.get(file)
      );
      const expected = counts
        .map((matches, at) => ({
          file: `file_${at}.ts`,
          matches,
          name: `mutation ${at}`,
        }))
        .filter(
          (entry) =>
            (targetFiles === undefined || targetFiles.has(entry.file)) &&
            entry.matches !== 1
        );
      expect(stale).toEqual(expected);
    }
  );
});

const JS_RESERVED_WORDS: ReadonlySet<string> = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "false",
  "for",
  "from",
  "get",
  "if",
  "import",
  "in",
  "let",
  "new",
  "null",
  "of",
  "public",
  "return",
  "set",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const ident = Arbitrary.filter(
  text(/^[a-z]{2,6}$/),
  (name) => !JS_RESERVED_WORDS.has(name)
);

describe("reanchorMutation", () => {
  it.prop(
    "recovers unique formatting-drifted anchors (extra parens, quoted object keys, whitespace) and refuses ambiguous or broken replacements",
    {
      key: ident,
      num: between(1, 50),
      val: ident,
    },
    ({ key, num, val }) => {
      const extracted = `export const f = (x: number) => {\n  if (((x === ${num}))) {\n    return { "${key}": "${val}" };\n  }\n  return null;\n};\n`;
      const handWrittenFind = `if (x === ${num}) {\n    return { ${key}: '${val}' };`;
      const replace = `if (x !== ${num}) {\n    return { ${key}: '${val}' };`;
      const anchored = reanchorMutation(extracted, {
        find: handWrittenFind,
        replace,
      });
      expect(anchored).toBeDefined();
      if (anchored !== undefined) {
        const broken = mutated(extracted, { find: anchored, replace });
        expect(broken).toBeDefined();
        expect(broken).toContain(`x !== ${num}`);
      }
      // Ambiguous duplicate occurrence is refused
      const duplicated = `${extracted}\n${extracted}`;
      expect(
        reanchorMutation(duplicated, { find: handWrittenFind, replace })
      ).toBeUndefined();
    }
  );

  it.prop(
    "planMutationReanchors separates recoverable formatting drift from manual spec-annotated anchors and applyReanchorsToSource rewrites both object and helper calls",
    {
      key: ident,
      num: between(1, 50),
      val: ident,
    },
    ({ key, num, val }) => {
      const extracted = `// Generated from specs/${key}.lion.json by \`bun run extract\`.\nexport const f = (x: number) => {\n  if (((x === ${num}))) {\n    return { "${key}": "${val}" };\n  }\n  return null;\n};\n`;
      const handFind = `if (x === ${num}) {\n    return { ${key}: '${val}' };`;
      const handReplace = `if (x !== ${num}) {\n    return { ${key}: '${val}' };`;
      const plan = planMutationReanchors(
        [
          {
            file: `packages/core/src/${key}.ts`,
            find: handFind,
            name: "auto-case",
            replace: handReplace,
          },
          {
            file: `packages/core/src/${key}.ts`,
            find: "completelyMissingSymbol()",
            name: "manual-case",
            replace: "false",
          },
        ],
        ".",
        () => extracted
      );
      expect(plan.recoverable).toHaveLength(1);
      expect(plan.recoverable[0]?.name).toBe("auto-case");
      expect(plan.manual).toEqual([
        {
          file: `packages/core/src/${key}.ts`,
          find: "completelyMissingSymbol()",
          name: "manual-case",
          spec: `specs/${key}.lion.json`,
        },
      ]);

      const source = `const M = [\n  {\n    name: "auto-case",\n    file: "a.ts",\n    find: ${JSON.stringify(handFind)},\n    replace: ${JSON.stringify(handReplace)},\n  },\n  helper("auto-case", ${JSON.stringify(handFind)}, ${JSON.stringify(handReplace)}),\n  ["auto-case", "a.ts", ${JSON.stringify(handFind)}, ${JSON.stringify(handReplace)}],\n];\n`;
      const rewritten = applyReanchorsToSource(source, plan.recoverable);
      expect(rewritten.applied).toBe(3);
      expect(rewritten.updated).toContain(
        JSON.stringify(plan.recoverable[0]?.nextFind)
      );
    }
  );

  it.prop(
    "AST tokenization ignores comment apostrophes and template literals before the target anchor",
    {
      key: ident,
      num: between(1, 50),
      val: ident,
    },
    ({ key, num, val }) => {
      const extracted = [
        `/** A row's ${key} doesn't break tokenization. */`,
        `const label = \`item-\${${num}}-end\`;`,
        `// another comment's apostrophe`,
        `export const check_${key} = (x: number) => {`,
        `  if (!((x === ${num}))) {`,
        `    return { "${key}": "${val}", label };`,
        "  }",
        "  return null;",
        "};",
        "",
      ].join("\n");
      const find = `if (!x === ${num}) {`.replace("!x === ", "!(x === ");
      const replace = `if (x === ${num}) {`;
      const anchored = reanchorMutation(extracted, { find, replace });
      expect(anchored).toBe(`if (!((x === ${num}))) {`);
      const broken = mutated(extracted, {
        find: anchored as string,
        replace,
      });
      expect(broken).toContain(replace);
    }
  );

  it.prop(
    "reanchors optional-chaining drift where extracted code uses ?. instead of .",
    {
      field: ident,
      nested: ident,
      obj: ident,
    },
    ({ field, nested, obj }) => {
      const extracted = `export const read = (${obj}: any) => {\n  const x = ${obj}?.${field}?.${nested};\n  return x;\n};\n`;
      const find = `const x = ${obj}.${field}.${nested};`;
      const replace = "const x = undefined;";
      const anchored = reanchorMutation(extracted, { find, replace });
      expect(anchored).toBe(`const x = ${obj}?.${field}?.${nested};`);
      const broken = mutated(extracted, {
        find: anchored as string,
        replace,
      });
      expect(broken).toContain(replace);
    }
  );
});

describe("summarizeMutationVerdicts and parseMutateArgs", () => {
  const verdictArb: Arbitrary.Arbitrary<Verdict> = element([
    "caught",
    "missed",
    "stale",
  ]);

  const boolArb = element([false, true]);

  it.prop(
    "summarizeMutationVerdicts counts every verdict and passes iff missed===0 and (ignoreStale || stale===0)",
    {
      ignoreStale: boolArb,
      verdicts: Arbitrary.array(verdictArb, { maxLength: 16 }),
    },
    ({ ignoreStale, verdicts }) => {
      const summary = summarizeMutationVerdicts(verdicts, ignoreStale);
      const caught = verdicts.filter((v) => v === "caught").length;
      const missed = verdicts.filter((v) => v === "missed").length;
      const stale = verdicts.filter((v) => v === "stale").length;
      expect(summary).toStrictEqual({
        caught,
        missed,
        passed: missed === 0 && (ignoreStale || stale === 0),
        stale,
        total: verdicts.length,
      });
    }
  );

  it.prop(
    "parseMutateArgs preserves --ignore-stale, --in, --reanchor, --suggest, --write, and positional filters",
    {
      ignoreStale: boolArb,
      inFile: ident,
      reanchor: boolArb,
      suggest: boolArb,
      word: ident,
    },
    ({ ignoreStale, inFile, reanchor, suggest, word }) => {
      const argv = [
        ...(ignoreStale ? ["--ignore-stale"] : []),
        ...(reanchor ? ["--reanchor", "--write"] : []),
        ...(suggest ? ["--suggest"] : []),
        "--in",
        inFile,
        word,
      ];
      const parsed = parseMutateArgs(argv);
      expect(parsed.ignoreStale).toBe(ignoreStale);
      expect(parsed.reanchor).toBe(reanchor);
      expect(parsed.suggest).toBe(suggest);
      expect(parsed.write).toBe(reanchor);
      expect(parsed.inFiles).toBe(inFile);
      expect(parsed.rest).toStrictEqual([word]);
    }
  );

  it.prop(
    "suggestMutationCandidates ranks refactored lines by identifier overlap and skips comment lines",
    {
      fnName: ident,
      limit: between(1, 3),
      param: ident,
    },
    ({ fnName, limit, param }) => {
      const targetLine = `  return check_${fnName}(ctx.${param}, true);`;
      const source = [
        `// check_${fnName}(${param}) comment should be skipped`,
        "const unrelated = 123;",
        targetLine,
        `const partial = check_${fnName}(0);`,
      ].join("\n");
      const suggestions = suggestMutationCandidates(
        source,
        { find: `check_${fnName}(${param})` },
        limit
      );
      expect(suggestions.length).toBeGreaterThanOrEqual(1);
      expect(suggestions.length).toBeLessThanOrEqual(limit);
      expect(suggestions[0]?.line).toBe(3);
      expect(suggestions[0]?.score).toBe(1);
      for (let i = 1; i < suggestions.length; i += 1) {
        expect(suggestions[i - 1]?.score).toBeGreaterThanOrEqual(
          suggestions[i]?.score ?? 0
        );
      }
    }
  );

  it.prop(
    "applyReanchorsToMutationsSpec updates matching mutation find forms in mutations.lion.json without touching unrelated entries",
    {
      mutName: specMutName,
      nextFind: specMutFind,
      oldFind: specMutFind,
      otherName: specMutName,
    },
    ({ mutName, nextFind, oldFind, otherName }) => {
      if (mutName === otherName) {
        return;
      }
      const specText = JSON.stringify(
        {
          constants: [
            {
              name: "MUTATIONS",
              value: [
                "array/make",
                {
                  file: ["quote", "packages/core/src/a.ts"],
                  find: ["quote", oldFind],
                  name: ["quote", mutName],
                  replace: ["quote", ""],
                },
                {
                  file: ["quote", "packages/core/src/b.ts"],
                  find: ["quote", "keep-me"],
                  name: ["quote", otherName],
                  replace: ["quote", ""],
                },
                [
                  "object/spread",
                  ["prop", "name", ["quote", `${mutName}-spread`]],
                  ["prop", "find", ["quote", oldFind]],
                  ["...", "EXTRA_TESTS"],
                ],
              ],
            },
          ],
          module: "metrics-mutations",
        },
        null,
        2
      );
      const res = applyReanchorsToMutationsSpec(specText, [
        {
          file: "packages/core/src/a.ts",
          name: mutName,
          nextFind,
          previousFind: oldFind,
        },
        {
          file: "packages/core/src/a.ts",
          name: `${mutName}-spread`,
          nextFind,
          previousFind: oldFind,
        },
      ]);
      expect(res.applied).toBe(2);
      const parsed = JSON.parse(res.updated) as {
        constants: Array<{
          value: Array<Record<string, unknown> | unknown[]>;
        }>;
      };
      const entries = parsed.constants[0]?.value ?? [];
      expect((entries[1] as { find: unknown }).find).toEqual([
        "quote",
        nextFind,
      ]);
      expect((entries[2] as { find: unknown }).find).toEqual([
        "quote",
        "keep-me",
      ]);
      expect((entries[3] as unknown[])[2]).toEqual([
        "prop",
        "find",
        ["quote", nextFind],
      ]);
    }
  );
});

const REANCHORED_LOGIC_FILES = [
  "packages/core/src/logic/aggregates.ts",
  "packages/core/src/logic/symbolic.ts",
  "packages/core/src/logic/weights.ts",
  "packages/core/src/logic/maintain.ts",
  "packages/core/src/logic/certificate.ts",
  "packages/core/src/logic/fit.ts",
] as const;

describe("re-anchored logic module mutation anchors", () => {
  for (const targetFile of REANCHORED_LOGIC_FILES) {
    const source = readFileSync(join(REPOSITORY, targetFile), "utf8");
    const targetMutations = MUTATIONS.filter((m) => m.file === targetFile);

    it.prop(
      `every ${targetFile} mutation anchor matches extracted source uniquely and mutates it`,
      {
        mutation: element(targetMutations),
      },
      ({ mutation }) => {
        expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
        const broken = mutated(source, mutation);
        expect(broken).toBeDefined();
        expect(broken).not.toBe(source);
      }
    );

    it.prop(
      `findStaleMutations reports zero stale anchors for any non-empty subset of ${targetFile} mutations`,
      {
        indices: Arbitrary.array(between(0, targetMutations.length - 1), {
          maxLength: 16,
          minLength: 1,
        }),
      },
      ({ indices }) => {
        const subset = indices.map(
          (idx) => targetMutations[idx] as (typeof targetMutations)[number]
        );
        expect(
          findStaleMutations(subset, REPOSITORY, new Set([targetFile]))
        ).toEqual([]);
      }
    );
  }
});

describe("re-anchored lambda, solver, analyze, proof, and proof-kernel mutation anchors", () => {
  const targetFiles = [
    "packages/core/src/evaluation/special-forms/lambda.ts",
    "packages/core/src/logic/solver.ts",
    "packages/core/src/analysis/analyze.ts",
    "packages/core/src/logic/proof.ts",
    "packages/core/src/logic/proof-kernel.ts",
  ] as const;
  const targetFileSet = new Set<string>(targetFiles);
  const sources = new Map<string, string>(
    targetFiles.map((file) => [
      file,
      readFileSync(join(REPOSITORY, file), "utf8"),
    ])
  );
  const targetMutations = MUTATIONS.filter((m) => targetFileSet.has(m.file));

  it.prop(
    "every mutation anchor in lambda/solver/analyze/proof/proof-kernel matches extracted source uniquely and mutates it",
    {
      mutation: element(targetMutations),
    },
    ({ mutation }) => {
      expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
      const source = sources.get(mutation.file) as string;
      const broken = mutated(source, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(source);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset across lambda/solver/analyze/proof/proof-kernel",
    {
      indices: Arbitrary.array(between(0, targetMutations.length - 1), {
        maxLength: 24,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => targetMutations[idx] as (typeof targetMutations)[number]
      );
      expect(findStaleMutations(subset, REPOSITORY, targetFileSet)).toEqual([]);
    }
  );
});

describe("re-anchored compile, strata, begin, asking, and logic mutation anchors", () => {
  const targetFiles = [
    "packages/core/src/logic/compile.ts",
    "packages/core/src/logic/strata.ts",
    "packages/core/src/evaluation/special-forms/begin.ts",
    "packages/core/src/evaluation/asking.ts",
    "packages/core/src/evaluation/special-forms/logic.ts",
  ] as const;
  const targetFileSet = new Set<string>(targetFiles);
  const sources = new Map<string, string>(
    targetFiles.map((file) => [
      file,
      readFileSync(join(REPOSITORY, file), "utf8"),
    ])
  );
  const targetMutations = MUTATIONS.filter((m) => targetFileSet.has(m.file));

  it.prop(
    "every mutation anchor in compile/strata/begin/asking/logic matches extracted source uniquely and mutates it",
    {
      mutation: element(targetMutations),
    },
    ({ mutation }) => {
      expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
      const source = sources.get(mutation.file) as string;
      const broken = mutated(source, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(source);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset across compile/strata/begin/asking/logic",
    {
      indices: Arbitrary.array(between(0, targetMutations.length - 1), {
        maxLength: 24,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => targetMutations[idx] as (typeof targetMutations)[number]
      );
      expect(findStaleMutations(subset, REPOSITORY, targetFileSet)).toEqual([]);
    }
  );
});

describe("re-anchored final 10 singleton mutations and zero-stale full catalog", () => {
  const targetFiles = [
    "packages/core/src/logic/query-options.ts",
    "packages/core/src/logic/query-options-kernel.ts",
    "packages/core/src/logic/terms.ts",
    "packages/core/src/evaluation/special-forms/match.ts",
    "packages/core/src/logic/snapshot-write.ts",
    "packages/core/src/evaluation/special-forms/define.ts",
    "packages/core/src/evaluation/base-forms/primitive.ts",
    "packages/core/src/evaluation/edit-distance-kernel.ts",
    "packages/core/src/modules/lib/numerals.ts",
    "packages/core/src/modules/quantity.ts",
    "packages/core/src/logic/induction.ts",
    "packages/core/src/logic/aggregates.ts",
  ] as const;
  const targetFileSet = new Set<string>(targetFiles);
  const sources = new Map<string, string>(
    targetFiles.map((file) => [
      file,
      readFileSync(join(REPOSITORY, file), "utf8"),
    ])
  );
  const targetMutations = MUTATIONS.filter((m) => targetFileSet.has(m.file));

  it.prop(
    "every mutation anchor in the 10 re-anchored singleton modules matches extracted source uniquely and mutates it",
    {
      mutation: element(targetMutations),
    },
    ({ mutation }) => {
      expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
      const source = sources.get(mutation.file) as string;
      const broken = mutated(source, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(source);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset across the 10 re-anchored singleton modules",
    {
      indices: Arbitrary.array(between(0, targetMutations.length - 1), {
        maxLength: 24,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => targetMutations[idx] as (typeof targetMutations)[number]
      );
      expect(findStaleMutations(subset, REPOSITORY, targetFileSet)).toEqual([]);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset across the entire MUTATIONS catalog",
    {
      indices: Arbitrary.array(between(0, MUTATIONS.length - 1), {
        maxLength: 32,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => MUTATIONS[idx] as (typeof MUTATIONS)[number]
      );
      expect(findStaleMutations(subset, REPOSITORY)).toEqual([]);
    }
  );
});

describe("zero-stale full mutation catalog", () => {
  const sourceCache = new Map<string, string>();
  const readCached = (file: string): string => {
    const cached = sourceCache.get(file);
    if (cached !== undefined) {
      return cached;
    }
    const content = readFileSync(join(REPOSITORY, file), "utf8");
    sourceCache.set(file, content);
    return content;
  };

  it.prop(
    "every mutation across the entire catalog matches its target source uniquely and mutates it",
    {
      mutation: element(MUTATIONS),
    },
    ({ mutation }) => {
      expect(
        findStaleMutations([mutation], REPOSITORY, undefined, readCached)
      ).toEqual([]);
      const source = readCached(mutation.file);
      const broken = mutated(source, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(source);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset of the full catalog",
    {
      indices: Arbitrary.array(between(0, MUTATIONS.length - 1), {
        maxLength: 32,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => MUTATIONS[idx] as (typeof MUTATIONS)[number]
      );
      expect(
        findStaleMutations(subset, REPOSITORY, undefined, readCached)
      ).toEqual([]);
    }
  );
});

describe("full catalog zero-stale mutation anchors", () => {
  const sourceCache = new Map<string, string>();
  const readSource = (file: string): string => {
    const cached = sourceCache.get(file);
    if (cached !== undefined) {
      return cached;
    }
    const text = readFileSync(join(REPOSITORY, file), "utf8");
    sourceCache.set(file, text);
    return text;
  };

  it.prop(
    "every mutation anchor in MUTATIONS matches its file uniquely and mutates it",
    {
      mutation: element(MUTATIONS),
    },
    ({ mutation }) => {
      expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
      const source = readSource(mutation.file);
      const broken = mutated(source, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(source);
    }
  );

  it.prop(
    "findStaleMutations reports zero stale anchors for any non-empty subset of MUTATIONS",
    {
      indices: Arbitrary.array(between(0, MUTATIONS.length - 1), {
        maxLength: 32,
        minLength: 1,
      }),
    },
    ({ indices }) => {
      const subset = indices.map(
        (idx) => MUTATIONS[idx] as (typeof MUTATIONS)[number]
      );
      expect(findStaleMutations(subset, REPOSITORY)).toEqual([]);
    }
  );
});

describe("mutated source TypeScript parse-diagnostic checks", () => {
  const synthCase = Arbitrary.all({
    ext: element([".ts", ".tsx", ".mjs", ".js", ".json"] as const),
    kind: element([
      "valid",
      "unclosed-brace",
      "unclosed-paren",
      "stale",
    ] as const),
    name: ident,
    val: between(1, 50),
  });

  it.prop(
    "findMutatedSourceParseErrors flags exactly targeted non-stale TS/JS mutations with parse diagnostics",
    {
      cases: Arbitrary.array(synthCase, { maxLength: 8, minLength: 1 }),
      filterFirstOnly: element([false, true]),
    },
    ({ cases, filterFirstOnly }) => {
      const files = new Map<string, string>();
      const mutations = cases.map((entry, idx) => {
        const file = `src/mod_${idx}${entry.ext}`;
        if (entry.ext === ".json") {
          files.set(file, `{"v": ${entry.val}}`);
          return {
            file,
            find: `${entry.val}`,
            name: `json-${idx}`,
            replace: "{",
          };
        }
        const anchor = `({ value: arg + ${entry.val} })`;
        files.set(file, `export const ${entry.name} = (arg) => ${anchor};\n`);
        let replacement: string;
        switch (entry.kind) {
          case "valid":
            replacement = `({ value: arg - ${entry.val} })`;
            break;
          case "unclosed-brace":
            replacement = `({ value: arg + ${entry.val},`;
            break;
          case "unclosed-paren":
            replacement = `({ value: arg + ${entry.val} }`;
            break;
          default:
            replacement = "({ broken";
            break;
        }
        return {
          file,
          find:
            entry.kind === "stale" ? "missing_anchor_never_present" : anchor,
          name: `case-${idx}-${entry.kind}`,
          replace: replacement,
        };
      });
      const targetFiles = filterFirstOnly
        ? new Set([mutations[0]?.file ?? ""])
        : undefined;
      const errors = findMutatedSourceParseErrors(
        mutations,
        ".",
        targetFiles,
        (file) => files.get(file)
      );
      const expected = cases
        .map((entry, idx) => ({
          entry,
          file: `src/mod_${idx}${entry.ext}`,
          name:
            entry.ext === ".json" ? `json-${idx}` : `case-${idx}-${entry.kind}`,
        }))
        .filter(
          ({ entry, file }) =>
            (targetFiles === undefined || targetFiles.has(file)) &&
            entry.ext !== ".json" &&
            (entry.kind === "unclosed-brace" || entry.kind === "unclosed-paren")
        );
      expect(errors.map(({ file, name }) => ({ file, name }))).toEqual(
        expected.map(({ file, name }) => ({ file, name }))
      );
      for (const err of errors) {
        expect(err.diagnostics.length).toBeGreaterThan(0);
        for (const diag of err.diagnostics) {
          expect(diag.startsWith(`${err.file}:`)).toBe(true);
        }
      }
    }
  );

  const capabilityFile = "packages/metrics/src/capability.ts";
  const capabilitySource = readFileSync(
    join(REPOSITORY, capabilityFile),
    "utf8"
  );
  const capabilityMutations = MUTATIONS.filter(
    (m) => m.file === capabilityFile
  );

  it.prop(
    "every packages/metrics/src/capability.ts mutation matches uniquely and parses cleanly as TypeScript",
    {
      mutation: element(capabilityMutations),
    },
    ({ mutation }) => {
      expect(findStaleMutations([mutation], REPOSITORY)).toEqual([]);
      const broken = mutated(capabilitySource, mutation);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(capabilitySource);
      expect(
        collectMutatedParseDiagnostics(broken as string, mutation.file)
      ).toEqual([]);
    }
  );

  it.prop(
    "every mutated TS/JS source across all MUTATIONS parses with zero TypeScript parse diagnostics regardless of order",
    {
      offset: between(0, MUTATIONS.length - 1),
    },
    ({ offset }) => {
      const rotated = [
        ...MUTATIONS.slice(offset),
        ...MUTATIONS.slice(0, offset),
      ];
      expect(findMutatedSourceParseErrors(rotated, REPOSITORY)).toEqual([]);
    },
    { arbitrary: { runs: 2 } }
  );
});
