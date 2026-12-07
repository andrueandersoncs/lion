/**
 * Property-based tests for the Lion-native Diátaxis documentation model
 * (`docs-model/schema.json`, `docs-model/render-repo.json`) and the static
 * `@lionlang/ui` HTML/Markdown renderer (`render-ui-html.ts`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { copyOf, LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import type { UiNode } from "@lionlang/ui/types";
import { Arbitrary, Effect, Schema } from "effect";
import ts from "typescript";
import {
  checkDocsModelViolations,
  extractCoveredReleases,
  type RepoDocsOutput,
} from "../docs-model.ts";
import {
  type BlogBlock,
  loadBlogPosts,
  renderBlogBlockHtml,
} from "../render-blog.ts";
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
const BUILD_DOCS_SPEC = JSON.parse(
  readFileSync(
    join(REPOSITORY, "specs/site-runtime/build-docs.lion.json"),
    "utf8"
  )
) as {
  readonly constants?: readonly { readonly name: string }[];
  readonly functions?: readonly {
    readonly body: unknown;
    readonly name: string;
  }[];
};
const RENDER_BLOG_SPEC = JSON.parse(
  readFileSync(
    join(REPOSITORY, "specs/site-runtime/render-blog.lion.json"),
    "utf8"
  )
) as {
  readonly constants?: readonly {
    readonly name: string;
    readonly value?: unknown;
  }[];
  readonly functions?: readonly {
    readonly body: unknown;
    readonly name: string;
  }[];
  readonly types?: Readonly<Record<string, string>>;
};
const BLOG_BLOCK_KIND_RE = /\bkind:\s*"([^"]+)"/g;
const BLOG_CALLOUT_TONE_LINE_RE = /\btone\?:\s*([^;]+);/;
const QUOTED_STRING_LITERAL_RE = /"([^"]+)"/g;

const extractSchemaAnyOf = (schemaName: string): readonly string[] => {
  if (!Array.isArray(SCHEMA_PROGRAM)) {
    return [];
  }
  const decl = SCHEMA_PROGRAM.find(
    (stmt): stmt is unknown[] =>
      Array.isArray(stmt) && stmt[0] === "schema" && stmt[1] === schemaName
  );
  if (!(decl && Array.isArray(decl[2]) && decl[2][0] === "schema/anyOf")) {
    return [];
  }
  return decl[2]
    .slice(1)
    .filter((entry): entry is string => typeof entry === "string");
};

const extractSchemaBlockKinds = (): readonly string[] =>
  extractSchemaAnyOf("BlockKind");

const extractSchemaBlogBlockKinds = (): readonly string[] =>
  extractSchemaAnyOf("BlogBlockKind");

const extractSchemaBlogCalloutTones = (): readonly string[] =>
  extractSchemaAnyOf("BlogCalloutTone");

const extractSchemaBlogBlockBranchKeys = (kind: string): readonly string[] => {
  if (!Array.isArray(SCHEMA_PROGRAM)) {
    return [];
  }
  const decl = SCHEMA_PROGRAM.find(
    (stmt): stmt is unknown[] =>
      Array.isArray(stmt) && stmt[0] === "schema" && stmt[1] === "BlogBlock"
  );
  if (!(decl && Array.isArray(decl[2]) && decl[2][0] === "schema/anyOf")) {
    return [];
  }
  const branch = decl[2]
    .slice(1)
    .find(
      (entry): entry is Record<string, unknown> =>
        entry !== null &&
        typeof entry === "object" &&
        "kind" in entry &&
        (entry as { readonly kind?: unknown }).kind === kind
    );
  return branch ? Object.keys(branch) : [];
};

const extractRenderBlogTypeCalloutTones = (): readonly string[] => {
  const def = RENDER_BLOG_SPEC.types?.BlogBlock ?? "";
  const match = BLOG_CALLOUT_TONE_LINE_RE.exec(def);
  if (!match?.[1]) {
    return [];
  }
  return [...match[1].matchAll(QUOTED_STRING_LITERAL_RE)].map(
    (m) => m[1] as string
  );
};

const extractRenderBlogCssText = (): string => {
  const entry = RENDER_BLOG_SPEC.constants?.find((c) => c.name === "BLOG_CSS");
  if (
    Array.isArray(entry?.value) &&
    entry.value[0] === "quote" &&
    typeof entry.value[1] === "string"
  ) {
    return entry.value[1];
  }
  return "";
};

const extractSchemaBlogBlockUnionKinds = (): readonly string[] => {
  if (!Array.isArray(SCHEMA_PROGRAM)) {
    return [];
  }
  const decl = SCHEMA_PROGRAM.find(
    (stmt): stmt is unknown[] =>
      Array.isArray(stmt) && stmt[0] === "schema" && stmt[1] === "BlogBlock"
  );
  if (!(decl && Array.isArray(decl[2]) && decl[2][0] === "schema/anyOf")) {
    return [];
  }
  return decl[2]
    .slice(1)
    .map((branch) =>
      branch !== null && typeof branch === "object" && "kind" in branch
        ? (branch as { readonly kind?: unknown }).kind
        : undefined
    )
    .filter((kind): kind is string => typeof kind === "string");
};

const buildValidBlogBlock = (
  kind: string,
  text: string,
  multiLine: boolean
): BlogBlock => {
  switch (kind) {
    case "heading":
      return { kind: "heading", level: multiLine ? 3 : 2, text };
    case "prose":
      return { kind: "prose", text: multiLine ? [text, text] : text };
    case "metrics":
      return {
        items: [{ label: text, note: text, value: "42" }],
        kind: "metrics",
      };
    case "table":
      return { columns: [text], kind: "table", rows: [[text]] };
    case "code":
      return { code: text, kind: "code", label: text, lang: "ts" };
    case "callout":
      return { kind: "callout", text, title: text, tone: "info" };
    case "list":
      return { items: [text], kind: "list", ordered: multiLine };
    default:
      throw new Error(`Unexpected BlogBlockKind: ${kind}`);
  }
};

const extractRenderBlogTypeBlockKinds = (): readonly string[] => {
  const def = RENDER_BLOG_SPEC.types?.BlogBlock ?? "";
  return [...def.matchAll(BLOG_BLOCK_KIND_RE)].map((m) => m[1] as string);
};

const extractRenderBlogHandledKinds = (): readonly string[] => {
  const fn = RENDER_BLOG_SPEC.functions?.find(
    (entry) => entry.name === "renderBlogBlockHtml"
  );
  if (!(fn && Array.isArray(fn.body))) {
    return [];
  }
  const kinds: string[] = [];
  for (const stmt of fn.body) {
    if (!Array.isArray(stmt) || stmt[0] !== "if") {
      continue;
    }
    const cond = stmt[1];
    if (
      Array.isArray(cond) &&
      cond[0] === "=" &&
      Array.isArray(cond[1]) &&
      cond[1][0] === "." &&
      cond[1][1] === "block" &&
      cond[1][2] === "kind" &&
      Array.isArray(cond[2]) &&
      cond[2][0] === "quote" &&
      typeof cond[2][1] === "string"
    ) {
      kinds.push(cond[2][1]);
    }
  }
  return kinds;
};

const extractExpandSingleBlockCases = (): readonly string[] => {
  const fn = BUILD_DOCS_SPEC.functions?.find(
    (entry) => entry.name === "expandSingleBlock"
  );
  if (!(fn && Array.isArray(fn.body))) {
    return [];
  }
  const switchStmt = fn.body.find(
    (stmt): stmt is unknown[] => Array.isArray(stmt) && stmt[0] === "switch"
  );
  if (!switchStmt) {
    return [];
  }
  const cases: string[] = [];
  for (const clause of switchStmt.slice(2)) {
    if (!Array.isArray(clause) || clause[0] !== "case") {
      continue;
    }
    const labels = clause[1];
    if (!Array.isArray(labels)) {
      continue;
    }
    for (const label of labels) {
      if (
        Array.isArray(label) &&
        label[0] === "quote" &&
        typeof label[1] === "string"
      ) {
        cases.push(label[1]);
      }
    }
  }
  return cases;
};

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

const validBlockKindArb = element([
  "example",
  "code",
  "ui",
  "docs-map",
] as const);

const retiredOrInvalidBlockKindArb = Arbitrary.map(
  Arbitrary.all([
    element([
      "html",
      "heading",
      "prose",
      "markdown",
      "text",
      "invalid",
    ] as const),
    word,
    int(1, 99),
  ]),
  ([kind, w, n]) => (kind === "invalid" ? `invalid-${w}-${n}` : kind)
);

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

  it.prop(
    "renders declarative ui/prose lists, ui/heading text, structured ui/table rows, and ui/kv entries cleanly to Markdown",
    {
      entryName: element(["number/add", "proof/valid?", "run"]),
      ordered: element([true, false] as const),
      title: word,
    },
    ({ entryName, ordered, title }) => {
      const tree: UiNode = {
        $ui: "prose",
        children: [
          {
            $ui: "heading",
            children: [],
            props: { id: `h-${title}`, level: 2, text: `Section ${title}` },
          },
          {
            $ui: "table",
            children: [],
            props: {
              columns: ["Symbol", "Notes"],
              inline: true,
              rows: [
                { cells: [`\`${entryName}\`\nalt`, "exact"], entry: entryName },
              ],
            },
          },
          {
            $ui: "kv",
            children: [],
            props: {
              inline: true,
              items: [
                {
                  entry: entryName,
                  label: `\`${entryName}\``,
                  value: ["Para 1", "Para 2"],
                },
              ],
              variant: "entries",
            },
          },
        ],
        props: {
          items: [{ entry: entryName, text: "First item" }, "Second item"],
          ordered,
        },
      };
      const md = renderUiNodeToMarkdown(tree);
      expect(md).toContain(`### Section ${title}`);
      expect(md).toContain(ordered ? "1. First item" : "- First item");
      expect(md).toContain(`| \`${entryName}\` / alt | exact |`);
      expect(md).toContain(`#### \`${entryName}\``);
      expect(md).toContain("Para 1\n\nPara 2");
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
              "ui",
              [
                "quote",
                {
                  program: ["ui/prose", ["quote", { text: ["Hello"] }]],
                },
              ],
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
    "accepts active BlockKind variants and rejects retired html/heading/prose or unknown doc_block kinds",
    {
      badKind: retiredOrInvalidBlockKindArb,
      id: Arbitrary.map(
        Arbitrary.all([word, int(1, 999)]),
        ([w, n]) => `${w}-${n}`
      ),
      quadrant: quadArb,
      seq: int(1, 50),
      validKind: validBlockKindArb,
    },
    ({ badKind, id, quadrant, seq, validKind }) =>
      Effect.gen(function* () {
        const database = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "doc_page",
              ["quote", id],
              ["quote", quadrant],
              1,
              "Title",
              "Summary",
            ],
          ],
          stdlib,
          { database }
        );
        const rejected = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "doc_block",
                ["quote", id],
                seq,
                ["quote", badKind],
                ["quote", { html: "<p>legacy</p>" }],
              ],
            ],
            stdlib,
            { database }
          )
        );
        expect(rejected._tag).toBe("Failure");

        const accepted = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "doc_block",
                ["quote", id],
                seq,
                ["quote", validKind],
                ["quote", {}],
              ],
            ],
            stdlib,
            { database }
          )
        );
        expect(accepted._tag).toBe("Success");
      }),
    OPTIONS
  );

  it.effect.prop(
    "keeps build-docs expandSingleBlock switch cases aligned with active BlockKind schema without retired html/heading/prose branches",
    {
      id: word,
      quadrant: quadArb,
      seq: int(1, 50),
    },
    ({ id, quadrant, seq }) =>
      Effect.gen(function* () {
        const schemaBlockKinds = extractSchemaBlockKinds();
        const cases = extractExpandSingleBlockCases();
        expect(schemaBlockKinds.length).toBeGreaterThan(0);
        expect([...cases].sort()).toEqual([...schemaBlockKinds].sort());
        expect(schemaBlockKinds).not.toContain("html");
        expect(schemaBlockKinds).not.toContain("heading");
        expect(schemaBlockKinds).not.toContain("prose");
        expect(cases).not.toContain("html");
        expect(cases).not.toContain("heading");
        expect(cases).not.toContain("prose");
        expect(
          BUILD_DOCS_SPEC.functions?.some((f) => f.name === "wrapPlainTables")
        ).toBe(false);
        expect(
          BUILD_DOCS_SPEC.constants?.some((c) => c.name === "RAW_TABLE")
        ).toBe(false);

        const caseKind = cases[seq % cases.length] as string;
        const database = yield* newSchemaDb();
        yield* run(
          [
            "fact",
            [
              "doc_page",
              ["quote", id],
              ["quote", quadrant],
              1,
              "Title",
              "Summary",
            ],
          ],
          stdlib,
          { database }
        );
        const exit = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "doc_block",
                ["quote", id],
                seq,
                ["quote", caseKind],
                ["quote", {}],
              ],
            ],
            stdlib,
            { database }
          )
        );
        expect(exit._tag).toBe("Success");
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
              "ui",
              [
                "quote",
                {
                  program: ["ui/prose", ["quote", { text: ["Ref"] }]],
                },
              ],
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

  it.prop(
    "extractCoveredReleases reads declarative ui/* release metadata and ignores retired legacy raw html blocks",
    {
      cliVer: versionArb,
      coreVer: versionArb,
      useUi: Schema.Boolean,
    },
    ({ cliVer, coreVer, useUi }) => {
      const releaseBlock = useUi
        ? {
            kind: "ui",
            page_id: "releases",
            payload: {
              program: [
                "ui/heading",
                [
                  "quote",
                  {
                    cliRelease: cliVer,
                    level: 2,
                    release: coreVer,
                    text: `Release ${coreVer}`,
                  },
                ],
              ],
            },
            seq: 1,
          }
        : {
            kind: "html",
            page_id: "releases",
            payload: {
              html: `<h2 data-release="${coreVer}" data-cli-release="${cliVer}">Release ${coreVer}</h2>`,
            },
            seq: 1,
          };
      const page = {
        blocks: [
          releaseBlock,
          {
            kind: "example",
            page_id: "releases",
            payload: { name: "demo", source: '["number/add", 1, 2]' },
            seq: 2,
          },
        ],
        id: "releases",
        quadrant: "reference",
        sort_order: 1,
        summary: "Releases",
        title: "Releases",
      };
      const covered = extractCoveredReleases(page);
      if (useUi) {
        expect(covered).toEqual([
          ["@lionlang/core", coreVer],
          ["@lionlang/cli", cliVer],
        ]);
      } else {
        expect(covered).toEqual([]);
      }
    },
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

  it.effect.prop(
    "keeps BlogBlockKind, discriminated BlogBlock schema, render-blog BlogBlock union, and renderBlogBlockHtml branches aligned while rejecting retired html, unknown kinds, smuggled html props, and missing payload fields",
    {
      badKind: Arbitrary.map(
        Arbitrary.all([
          element(["html", "raw", "iframe", "invalid"] as const),
          word,
          int(1, 99),
        ]),
        ([kind, w, n]) => (kind === "invalid" ? `invalid-${w}-${n}` : kind)
      ),
      multiLine: Schema.Boolean,
      pick: int(0, 50),
      slug: Arbitrary.map(
        Arbitrary.all([word, int(1, 99)]),
        ([w, n]) => `${w}-${n}`
      ),
      text: unsafeFragment,
    },
    ({ badKind, multiLine, pick, slug, text }) =>
      Effect.gen(function* () {
        const schemaKinds = extractSchemaBlogBlockKinds();
        const unionKinds = extractSchemaBlogBlockUnionKinds();
        const typeKinds = extractRenderBlogTypeBlockKinds();
        const handledKinds = extractRenderBlogHandledKinds();
        expect(schemaKinds.length).toBeGreaterThan(0);
        expect([...unionKinds].sort()).toEqual([...schemaKinds].sort());
        expect([...typeKinds].sort()).toEqual([...schemaKinds].sort());
        expect([...handledKinds].sort()).toEqual([...schemaKinds].sort());
        expect(schemaKinds).not.toContain("html");
        expect(unionKinds).not.toContain("html");
        expect(typeKinds).not.toContain("html");
        expect(handledKinds).not.toContain("html");

        const validKind = schemaKinds[pick % schemaKinds.length] as string;
        const validBlock = buildValidBlogBlock(validKind, text, multiLine);

        const dbAccepted = yield* newSchemaDb();
        const includesKind = yield* run(
          [
            "schema/includes?",
            "BlogBlock",
            ["schema/open", { kind: "BlogBlockKind" }],
          ],
          stdlib,
          { database: dbAccepted }
        );
        expect(includesKind).toBe(true);
        const excludesHtml = yield* run(
          ["schema/includes?", ["schema/open", { kind: "html" }], "BlogBlock"],
          stdlib,
          { database: dbAccepted }
        );
        expect(excludesHtml).toBe(false);

        const accepted = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [validBlock]],
              ],
            ],
            stdlib,
            { database: dbAccepted }
          )
        );
        expect(accepted._tag).toBe("Success");
        const rendered = renderBlogBlockHtml(validBlock);
        expect(rendered).not.toContain("<script>");
        expect(rendered).not.toContain("<img ");

        const dbRejected = yield* newSchemaDb();
        const rejectedKind = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [validBlock, { html: text, kind: badKind }]],
              ],
            ],
            stdlib,
            { database: dbRejected }
          )
        );
        expect(rejectedKind._tag).toBe("Failure");

        const rejectedSmuggledHtml = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [{ ...validBlock, html: text }]],
              ],
            ],
            stdlib,
            { database: dbRejected }
          )
        );
        expect(rejectedSmuggledHtml._tag).toBe("Failure");

        const rejectedMissingFields = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [{ kind: validKind }]],
              ],
            ],
            stdlib,
            { database: dbRejected }
          )
        );
        expect(rejectedMissingFields._tag).toBe("Failure");
      }),
    OPTIONS
  );

  it.effect.prop(
    "keeps BlogCalloutTone schema, render-blog BlogBlock tone union, CSS modifiers, and code label schema aligned while rejecting retired tones and code caption",
    {
      badTone: Arbitrary.map(
        Arbitrary.all([
          element(["green", "note", "danger", "invalid"] as const),
          word,
          int(1, 99),
        ]),
        ([tone, w, n]) => (tone === "invalid" ? `invalid-${w}-${n}` : tone)
      ),
      omitTone: Schema.Boolean,
      pickTone: int(0, 50),
      slug: Arbitrary.map(
        Arbitrary.all([word, int(1, 99)]),
        ([w, n]) => `${w}-${n}`
      ),
      text: unsafeFragment,
      title: unsafeFragment,
    },
    ({ badTone, omitTone, pickTone, slug, text, title }) =>
      Effect.gen(function* () {
        const schemaTones = extractSchemaBlogCalloutTones();
        const typeTones = extractRenderBlogTypeCalloutTones();
        const cssText = extractRenderBlogCssText();
        const codeKeys = extractSchemaBlogBlockBranchKeys("code");

        expect(schemaTones.length).toBeGreaterThan(0);
        expect([...typeTones].sort()).toEqual([...schemaTones].sort());
        expect(schemaTones).not.toContain("green");
        expect(schemaTones).not.toContain("note");
        expect(codeKeys).toContain("label");
        expect(codeKeys).not.toContain("caption");
        for (const tone of schemaTones) {
          if (tone !== "amber") {
            expect(cssText).toContain(`.blog-callout-${tone}`);
          }
        }

        const chosenTone = omitTone
          ? undefined
          : (schemaTones[pickTone % schemaTones.length] as
              | "amber"
              | "emerald"
              | "info"
              | "warn");
        const calloutBlock: BlogBlock =
          chosenTone === undefined
            ? { kind: "callout", text, title }
            : { kind: "callout", text, title, tone: chosenTone };
        const codeBlock: BlogBlock = {
          code: text,
          kind: "code",
          label: title,
          lang: "json",
        };

        const dbAccepted = yield* newSchemaDb();
        const accepted = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [calloutBlock, codeBlock]],
              ],
            ],
            stdlib,
            { database: dbAccepted }
          )
        );
        expect(accepted._tag).toBe("Success");

        const expectedClass =
          chosenTone === undefined || chosenTone === "amber"
            ? "blog-callout"
            : `blog-callout blog-callout-${chosenTone}`;
        const calloutHtml = renderBlogBlockHtml(calloutBlock);
        expect(calloutHtml).toContain(`<aside class="${expectedClass}">`);
        expect(calloutHtml).not.toContain("<script>");
        expect(calloutHtml).not.toContain("<img ");

        const codeHtml = renderBlogBlockHtml(codeBlock);
        expect(codeHtml).toContain('<div class="blog-code-label">');
        expect(codeHtml).not.toContain("<script>");

        const dbRejected = yield* newSchemaDb();
        const rejectedTone = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                ["quote", [{ kind: "callout", text, title, tone: badTone }]],
              ],
            ],
            stdlib,
            { database: dbRejected }
          )
        );
        expect(rejectedTone._tag).toBe("Failure");
        expect(() =>
          renderBlogBlockHtml({
            kind: "callout",
            text,
            title,
            tone: badTone,
          } as unknown as BlogBlock)
        ).toThrow(`Unsupported blog callout tone: ${badTone}`);

        const rejectedCaption = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "blog_post",
                slug,
                "2026-12-06",
                "Title",
                "Summary",
                ["quote", ["blog"]],
                [
                  "quote",
                  [{ caption: title, code: text, kind: "code", lang: "json" }],
                ],
              ],
            ],
            stdlib,
            { database: dbRejected }
          )
        );
        expect(rejectedCaption._tag).toBe("Failure");
      }),
    OPTIONS
  );
});

const LION_PROGRAM_HEADS = new Set([
  "begin",
  "fact",
  "rule",
  "query",
  "find",
  "assuming",
  "relation",
  "schema",
  "define",
]);

const containsReplHoleForm = (node: unknown): boolean => {
  if (Array.isArray(node)) {
    if (node[0] === "hole") {
      return true;
    }
    return node.some(containsReplHoleForm);
  }
  if (typeof node === "object" && node !== null) {
    if ("$hole" in node) {
      return true;
    }
    return Object.values(node).some(containsReplHoleForm);
  }
  return false;
};

const BLOG_TS_COMPILER_OPTIONS: ts.CompilerOptions = {
  allowImportingTsExtensions: true,
  esModuleInterop: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  paths: {
    "@lionlang/metrics/*": [join(REPOSITORY, "packages/metrics/src/*.ts")],
  },
  skipLibCheck: true,
  strict: true,
  target: ts.ScriptTarget.ES2022,
};

let cachedBlogTsProgram: ts.Program | undefined;

const typecheckBlogTsSnippets = (
  snippets: readonly { readonly code: string; readonly name: string }[]
): ReadonlyMap<string, readonly string[]> => {
  const virtualFiles = new Map<string, string>();
  const fileNames: string[] = [];
  for (const snippet of snippets) {
    const absPath = join(REPOSITORY, `__blog_snippet_${snippet.name}.ts`);
    virtualFiles.set(absPath, snippet.code);
    fileNames.push(absPath);
  }
  const baseHost = ts.createCompilerHost(BLOG_TS_COMPILER_OPTIONS);
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists: (fileName) =>
      virtualFiles.has(fileName) || baseHost.fileExists(fileName),
    getSourceFile: (fileName, languageVersion, onError, shouldCreate) => {
      const virtual = virtualFiles.get(fileName);
      if (virtual !== undefined) {
        return ts.createSourceFile(fileName, virtual, languageVersion, true);
      }
      return baseHost.getSourceFile(
        fileName,
        languageVersion,
        onError,
        shouldCreate
      );
    },
    readFile: (fileName) =>
      virtualFiles.get(fileName) ?? baseHost.readFile(fileName),
  };
  const program = ts.createProgram(
    fileNames,
    BLOG_TS_COMPILER_OPTIONS,
    host,
    cachedBlogTsProgram
  );
  cachedBlogTsProgram = program;
  const byName = new Map<string, string[]>();
  for (const snippet of snippets) {
    const absPath = join(REPOSITORY, `__blog_snippet_${snippet.name}.ts`);
    const sf = program.getSourceFile(absPath);
    const diags =
      sf === undefined
        ? [`Missing virtual source file for ${snippet.name}`]
        : ts
            .getPreEmitDiagnostics(program, sf)
            .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    byName.set(snippet.name, diags);
  }
  return byName;
};

describe("blog code snippets verification", () => {
  it.effect(
    "evaluates every runnable Lion JSON snippet and typechecks every @lionlang/* TypeScript snippet in docs-model/blog/*.json",
    () =>
      Effect.gen(function* () {
        const blogFiles = readdirSync(join(REPOSITORY, "docs-model/blog"))
          .filter((f) => f.endsWith(".json"))
          .sort();
        expect(blogFiles.length).toBeGreaterThan(0);

        const database = yield* newSchemaDb();
        const posts = yield* Effect.promise(() =>
          loadBlogPosts(join(REPOSITORY, "docs-model"), database)
        );
        expect(posts.length).toBe(blogFiles.length);

        const tsSnippets: { readonly code: string; readonly name: string }[] =
          [];
        let jsonProgramsEvaluated = 0;

        const allowedBlogKinds = new Set(extractSchemaBlogBlockKinds());
        const allowedBlogTones = new Set(extractSchemaBlogCalloutTones());
        for (const post of posts) {
          for (const [idx, block] of post.blocks.entries()) {
            expect(allowedBlogKinds.has(block.kind)).toBe(true);
            expect(block.kind).not.toBe("html");
            if (block.kind === "callout" && block.tone !== undefined) {
              expect(allowedBlogTones.has(block.tone)).toBe(true);
            }
            expect(renderBlogBlockHtml(block).length).toBeGreaterThan(0);
            if (block.kind !== "code") {
              continue;
            }
            const lang = (block.lang ?? "").toLowerCase();
            if (lang === "json") {
              const parsed = JSON.parse(block.code) as unknown;
              if (
                Array.isArray(parsed) &&
                typeof parsed[0] === "string" &&
                LION_PROGRAM_HEADS.has(parsed[0]) &&
                !containsReplHoleForm(parsed)
              ) {
                yield* run(parsed, stdlib);
                jsonProgramsEvaluated += 1;
              }
            } else if (
              (lang === "ts" || lang === "typescript") &&
              block.code.includes("@lionlang/")
            ) {
              tsSnippets.push({
                code: block.code,
                name: `${post.slug}_${idx}`,
              });
            }
          }
        }

        expect(jsonProgramsEvaluated).toBeGreaterThan(0);
        expect(tsSnippets.length).toBeGreaterThan(0);

        const diagMap = typecheckBlogTsSnippets(tsSnippets);
        for (const snippet of tsSnippets) {
          expect(diagMap.get(snippet.name)).toEqual([]);
        }
      })
  );

  it.prop(
    "typecheckBlogTsSnippets catches drifted @lionlang/* imports and nonexistent result properties while passing valid code",
    {
      badProp: word,
      suffix: int(1, 999),
    },
    ({ badProp, suffix }) => {
      const badName = `bad_${badProp}_${suffix}`;
      const goodName = `good_${badProp}_${suffix}`;
      const diagMap = typecheckBlogTsSnippets([
        {
          code: `import { MemoryObjectStore } from "@lionlang/core/logic/object-store";\nconst s = new MemoryObjectStore();\nvoid s.nonexistent_${badProp}_${suffix};\n`,
          name: badName,
        },
        {
          code: `import { MemoryObjectStore } from "@lionlang/core/logic/object-store";\nconst s = new MemoryObjectStore();\nvoid s.size;\n`,
          name: goodName,
        },
      ]);
      expect((diagMap.get(badName) ?? []).length).toBeGreaterThan(0);
      expect(diagMap.get(goodName)).toEqual([]);
    },
    { arbitrary: { runs: 10 } }
  );
});
