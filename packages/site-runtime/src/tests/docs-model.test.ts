/**
 * Property-based tests for the Lion-native Diátaxis documentation model
 * (`docs-model/schema.json`, `docs-model/render-repo.json`) and the static
 * `@lionlang/ui` HTML/Markdown renderer (`render-ui-html.ts`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { copyOf, LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import type { UiNode } from "@lionlang/ui/types";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkDocsModelViolations,
  type RepoDocsOutput,
} from "../docs-model.ts";
import {
  renderUiNodeToHtml,
  renderUiNodeToMarkdown,
} from "../render-ui-html.ts";

const REPOSITORY = join(import.meta.dirname, "../../../..");
const SCHEMA_PROGRAM = JSON.parse(
  readFileSync(join(REPOSITORY, "docs-model/schema.json"), "utf8")
) as unknown;
const RENDER_REPO_PROGRAM = JSON.parse(
  readFileSync(join(REPOSITORY, "docs-model/render-repo.json"), "utf8")
) as unknown;

const OPTIONS = { arbitrary: { runs: 100 } };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const word = element([
  "alpha",
  "beta",
  "gamma",
  "delta",
  "solver",
  "proof",
  "kernel",
  "lattice",
  "graph",
  "policy",
]);

const unsafeFragment = element([
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "a & b < c > d",
  "plain text",
]);

const quadArb = element([
  "tutorials",
  "how-to",
  "reference",
  "explanation",
] as const);

const invalidQuadArb = Arbitrary.map(
  Arbitrary.all([word, int(1, 99)]),
  ([w, n]) => `invalid-${w}-${n}`
);

const symArb = Arbitrary.map(
  Arbitrary.all([word, word, int(1, 99)]),
  ([mod, fn, n]) => `${mod}/${fn}${n}`
);

const versionArb = Arbitrary.map(
  Arbitrary.all([int(0, 9), int(0, 20), int(0, 9)]),
  ([a, b, c]) => `${a}.${b}.${c}`
);

const baseSchemaDbPromise: Promise<LogicDatabase> = Effect.runPromise(
  Effect.gen(function* () {
    const database = new LogicDatabase();
    yield* run(SCHEMA_PROGRAM, stdlib, { database });
    return database;
  })
);

const newSchemaDb = () =>
  Effect.map(
    Effect.promise(() => baseSchemaDbPromise),
    (baseDb) => copyOf(baseDb, [], true)
  );

describe("render-ui-html", () => {
  it.prop(
    "escapes raw HTML and neutralizes non-http(s) links across generated UI trees",
    {
      alertTitle: unsafeFragment,
      badHref: element([
        "javascript:alert(1)",
        "data:text/html,boom",
        "vbscript:x",
      ]),
      cell: unsafeFragment,
      label: unsafeFragment,
      value: int(-500, 500),
    },
    ({ alertTitle, badHref, cell, label, value }) => {
      const tree: UiNode = {
        $ui: "stack",
        children: [
          {
            $ui: "grid",
            children: [
              {
                $ui: "metric",
                children: [],
                props: { hint: cell, label, value },
              },
            ],
            props: { columns: 2, gap: "sm" },
          },
          {
            $ui: "alert",
            children: [cell],
            props: { title: alertTitle, tone: "info" },
          },
          {
            $ui: "table",
            children: [],
            props: { columns: [label], rows: [[cell]] },
          },
          {
            $ui: "link",
            children: [label],
            props: { href: badHref, label },
          },
          {
            $ui: "proof",
            children: [],
            props: {
              data: { kind: "calc", proved: true },
              title: alertTitle,
            },
          },
        ],
        props: { gap: "md" },
      };

      const html = renderUiNodeToHtml(tree);
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img ");
      expect(html).not.toContain('href="javascript:');
      expect(html).not.toContain('href="data:');
      expect(html).not.toContain('href="vbscript:');
      expect(html).toContain('href="#"');
      expect(html).toContain(String(value));
      expect(html).toContain("verified");

      const md = renderUiNodeToMarkdown(tree);
      expect(md).toContain(String(value));
      expect(md).toContain("| --- |");
      expect(md).toContain("verified");
    },
    OPTIONS
  );
});

describe("docs-model Datalog invariants", () => {
  it.effect.prop(
    "detects empty pages and clears the violation once a doc_block is asserted",
    {
      id: Arbitrary.map(
        Arbitrary.all([word, int(1, 999)]),
        ([w, n]) => `${w}-${n}`
      ),
      quadrant: quadArb,
      seq: int(1, 50),
    },
    ({ id, quadrant, seq }) =>
      Effect.gen(function* () {
        const database = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "doc_page",
              ["quote", id],
              ["quote", quadrant],
              seq,
              "Title",
              "Summary",
            ],
          ],
          stdlib,
          { database }
        );
        const before = yield* Effect.promise(() =>
          checkDocsModelViolations(database)
        );
        expect(
          before.some((v) => v.kind === "empty-doc-page" && v.subject === id)
        ).toBe(true);

        yield* run(
          [
            "fact",
            [
              "doc_block",
              ["quote", id],
              1,
              "html",
              ["quote", { html: "<p>Hello</p>" }],
            ],
          ],
          stdlib,
          { database }
        );
        const after = yield* Effect.promise(() =>
          checkDocsModelViolations(database)
        );
        expect(
          after.some((v) => v.kind === "empty-doc-page" && v.subject === id)
        ).toBe(false);
      }),
    OPTIONS
  );

  it.effect.prop(
    "rejects doc_page facts whose quadrant is outside the DiataxisQuadrant schema",
    {
      badQuadrant: invalidQuadArb,
      id: word,
    },
    ({ badQuadrant, id }) =>
      Effect.gen(function* () {
        const database = yield* newSchemaDb();
        const exit = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "doc_page",
                ["quote", id],
                ["quote", badQuadrant],
                1,
                "Title",
                "Summary",
              ],
            ],
            stdlib,
            { database }
          )
        );
        expect(exit._tag).toBe("Failure");
      }),
    OPTIONS
  );

  it.effect.prop(
    "flags uncovered symbols and releases until example, reference, and release facts satisfy Datalog rules",
    {
      sym: symArb,
      version: versionArb,
    },
    ({ sym, version }) =>
      Effect.gen(function* () {
        const database = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            ["doc_page", "ref-page", "reference", 1, "Ref", "Ref summary"],
            [
              "doc_block",
              "ref-page",
              1,
              "html",
              ["quote", { html: "<p>Ref</p>" }],
            ],
            ["code_symbol", "stdlib-fn", ["quote", sym]],
            ["doc_release", "@lionlang/core", ["quote", version]],
          ],
          stdlib,
          { database }
        );

        const missing = yield* Effect.promise(() =>
          checkDocsModelViolations(database)
        );
        expect(
          missing.some(
            (v) => v.kind === "missing-example-coverage" && v.subject === sym
          )
        ).toBe(true);
        expect(
          missing.some(
            (v) => v.kind === "missing-reference-entry" && v.subject === sym
          )
        ).toBe(true);
        expect(
          missing.some(
            (v) =>
              v.kind === "missing-release-doc" &&
              v.subject === "@lionlang/core" &&
              v.detail === version
          )
        ).toBe(true);

        yield* run(
          [
            "fact",
            ["example_mentions", "ref-page", "demo", ["quote", sym]],
            ["reference_mentions", "ref-page", ["quote", sym]],
            ["doc_release_covered", "@lionlang/core", ["quote", version]],
          ],
          stdlib,
          { database }
        );
        const cleared = yield* Effect.promise(() =>
          checkDocsModelViolations(database)
        );
        expect(cleared).toHaveLength(0);
      }),
    OPTIONS
  );
});

describe("docs-model render-repo.json", () => {
  it.effect.prop(
    "renders guidelines in sort_order into AGENTS.md and per-guideline files, and readme sections in seq order",
    {
      guidelineCount: int(1, 5),
      sectionCount: int(1, 5),
      tag: word,
    },
    ({ guidelineCount, sectionCount, tag }) =>
      Effect.gen(function* () {
        const database = yield* newSchemaDb();
        const facts: unknown[] = [
          [
            "agents_config",
            "agents_before_guidelines",
            ["quote", `# AGENTS ${tag}`],
          ],
          [
            "agents_config",
            "agents_after_guidelines",
            ["quote", `## After ${tag}`],
          ],
          ["agents_config", "claude_body", ["quote", `# CLAUDE ${tag}\n`]],
        ];
        // Insert in reverse order to verify Lion query sorting.
        for (let i = guidelineCount; i >= 1; i -= 1) {
          facts.push([
            "guideline",
            ["quote", `g-${tag}-${i}`],
            ["quote", `Title ${tag} ${i}`],
            ["quote", `g-${tag}-${i}.md`],
            ["quote", `guidelines/g-${tag}-${i}.md`],
            ["quote", `before step ${i}`],
            ["quote", `Summary ${i}`],
            ["quote", `# Body ${tag} ${i}\n`],
            i,
          ]);
        }
        for (let s = sectionCount; s >= 1; s -= 1) {
          facts.push([
            "readme_section",
            s,
            ["quote", `Sec ${s}`],
            ["quote", `## Section ${tag} ${s}\n`],
          ]);
        }
        yield* run(["fact", ...facts], stdlib, { database });

        const out = (yield* run(RENDER_REPO_PROGRAM, stdlib, {
          database,
        })) as RepoDocsOutput;

        expect(out.agents).toContain("Generated from Lion docs-model/");
        expect(out.claude).toContain(`# CLAUDE ${tag}`);
        expect(out.guidelines).toHaveLength(guidelineCount);

        let lastPos = -1;
        for (let i = 1; i <= guidelineCount; i += 1) {
          const entry = out.guidelines[i - 1];
          expect(entry?.path).toBe(`guidelines/g-${tag}-${i}.md`);
          expect(entry?.content).toContain(`# Body ${tag} ${i}`);
          const pos = out.agents.indexOf(`Title ${tag} ${i}`);
          expect(pos).toBeGreaterThan(lastPos);
          lastPos = pos;
        }

        let lastSec = -1;
        for (let s = 1; s <= sectionCount; s += 1) {
          const pos = out.readme.indexOf(`## Section ${tag} ${s}`);
          expect(pos).toBeGreaterThan(lastSec);
          lastSec = pos;
        }
      }),
    OPTIONS
  );

  it.effect.prop(
    "renders line-array ProseText bodies identically to newline-joined strings across agents_config, guideline, and readme_section",
    {
      agentsLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      claudeLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      guidelineLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      readmeLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
    },
    ({ agentsLines, claudeLines, guidelineLines, readmeLines }) =>
      Effect.gen(function* () {
        const renderWith = (asArray: boolean) =>
          Effect.gen(function* () {
            const database = yield* newSchemaDb();
            const encode = (lines: readonly string[]) =>
              asArray ? ["quote", [...lines]] : ["quote", lines.join("\n")];
            yield* run(
              [
                "fact",
                [
                  "agents_config",
                  "agents_before_guidelines",
                  encode(agentsLines),
                ],
                [
                  "agents_config",
                  "agents_after_guidelines",
                  encode(agentsLines),
                ],
                ["agents_config", "claude_body", encode(claudeLines)],
                [
                  "guideline",
                  "g1",
                  "Guideline 1",
                  "g1.md",
                  "guidelines/g1.md",
                  "before work",
                  "Summary 1",
                  encode(guidelineLines),
                  1,
                ],
                ["readme_section", 1, "Intro", encode(readmeLines)],
              ],
              stdlib,
              { database }
            );
            return (yield* run(RENDER_REPO_PROGRAM, stdlib, {
              database,
            })) as RepoDocsOutput;
          });

        const fromArray = yield* renderWith(true);
        const fromString = yield* renderWith(false);
        expect(fromArray).toEqual(fromString);
      }),
    OPTIONS
  );

  it.effect.prop(
    "enforces blog_post Datalog invariants (non-empty summary and non-empty blocks)",
    {
      slug: Arbitrary.map(
        Arbitrary.all([word, int(1, 99)]),
        ([w, n]) => `${w}-${n}`
      ),
      title: word,
      validSummary: word,
      whitespace: element(["", "   ", "\t\n"]),
    },
    ({ slug, title, validSummary, whitespace }) =>
      Effect.gen(function* () {
        const dbEmptySummary = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "blog_post",
              slug,
              "2026-12-04",
              title,
              whitespace,
              ["quote", ["agents"]],
              ["quote", [{ kind: "prose", text: "Hello" }]],
            ],
          ],
          stdlib,
          { database: dbEmptySummary }
        );
        const emptySummaryViolations = yield* Effect.promise(() =>
          checkDocsModelViolations(dbEmptySummary)
        );
        expect(
          emptySummaryViolations.some(
            (v) => v.kind === "blog-post-empty-summary" && v.subject === slug
          )
        ).toBe(true);

        const dbEmptyBlocks = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "blog_post",
              slug,
              "2026-12-04",
              title,
              validSummary,
              ["quote", ["agents"]],
              ["quote", []],
            ],
          ],
          stdlib,
          { database: dbEmptyBlocks }
        );
        const emptyBlocksViolations = yield* Effect.promise(() =>
          checkDocsModelViolations(dbEmptyBlocks)
        );
        expect(
          emptyBlocksViolations.some(
            (v) => v.kind === "blog-post-empty-blocks" && v.subject === slug
          )
        ).toBe(true);

        const dbValid = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "blog_post",
              slug,
              "2026-12-04",
              title,
              validSummary,
              ["quote", ["agents"]],
              ["quote", [{ kind: "prose", text: "Measured result." }]],
            ],
          ],
          stdlib,
          { database: dbValid }
        );
        const validViolations = yield* Effect.promise(() =>
          checkDocsModelViolations(dbValid)
        );
        expect(
          validViolations.filter((v) => v.kind.startsWith("blog-post-"))
        ).toEqual([]);
      }),
    OPTIONS
  );
});
