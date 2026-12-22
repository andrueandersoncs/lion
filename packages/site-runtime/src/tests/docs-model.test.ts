/**
 * Property-based tests for the Lion-native Diátaxis documentation model
 * (`docs-model/schema.json`, `docs-model/render-repo.json`) and the static
 * `@lionlang/ui` HTML/Markdown renderer (`render-ui-html.ts`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createKernel, DatalogEngine, type JsonExpr } from "@lionlang/core";
import type { UiNode } from "@lionlang/ui/types";
import { Arbitrary, Schema } from "effect";
import ts from "typescript";
import {
  checkDocsModelViolations,
  evalInDocsDb,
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
) as JsonExpr;
const RENDER_REPO_PROGRAM = JSON.parse(
  readFileSync(join(REPOSITORY, "docs-model/render-repo.json"), "utf8")
) as JsonExpr;
const BUILD_DOCS_TS = readFileSync(
  join(REPOSITORY, "packages/site-runtime/build-docs.ts"),
  "utf8"
);
const RENDER_BLOG_TS = readFileSync(
  join(REPOSITORY, "packages/site-runtime/src/render-blog.ts"),
  "utf8"
);
const RENDER_BLOG_TYPE_MATCH =
  /export type BlogBlock\s*=([\s\S]*?)\nexport (?:type|interface|const) /m.exec(
    RENDER_BLOG_TS
  );
const RENDER_BLOG_TYPE_TEXT = RENDER_BLOG_TYPE_MATCH?.[1] ?? "";
const BLOG_CSS_MATCH = /const BLOG_CSS\s*=\s*"([^"]*)";/.exec(RENDER_BLOG_TS);
const BLOG_BLOCK_KIND_RE = /\bkind:\s*"([^"]+)"/g;
const BLOG_CALLOUT_TONE_LINE_RE = /\btone\?:\s*([^;]+);/;
const QUOTED_STRING_LITERAL_RE = /"([^"]+)"/g;

const findRelColSchema = (relName: string, colIdx: number): unknown => {
  if (!Array.isArray(SCHEMA_PROGRAM)) {
    return undefined;
  }
  const decl = SCHEMA_PROGRAM.find(
    (stmt): stmt is readonly unknown[] =>
      Array.isArray(stmt) && stmt[0] === "rel" && stmt[1] === relName
  );
  if (
    !(
      decl &&
      Array.isArray(decl[2]) &&
      decl[2][0] === "quote" &&
      Array.isArray(decl[2][1])
    )
  ) {
    return undefined;
  }
  return (decl[2][1] as readonly unknown[])[colIdx];
};

const flattenOrBranches = (node: unknown): readonly unknown[] => {
  if (Array.isArray(node) && node[0] === "or" && node.length === 3) {
    return [...flattenOrBranches(node[1]), ...flattenOrBranches(node[2])];
  }
  return [node];
};

const extractSchemaBlockKinds = (): readonly string[] => {
  const s = findRelColSchema("doc_block", 2);
  if (Array.isArray(s) && s[0] === "enum") {
    return s.slice(1).filter((x): x is string => typeof x === "string");
  }
  return [];
};

const extractBlogBlockBranches = (): readonly Record<string, unknown>[] => {
  const blocksCol = findRelColSchema("blog_post", 5);
  if (!(Array.isArray(blocksCol) && blocksCol[0] === "arr")) {
    return [];
  }
  const elem = blocksCol[1];
  const unionRoot = Array.isArray(elem) && elem[0] === "and" ? elem[1] : elem;
  const branches: Record<string, unknown>[] = [];
  for (const branch of flattenOrBranches(unionRoot)) {
    if (
      Array.isArray(branch) &&
      branch[0] === "obj" &&
      typeof branch[1] === "object" &&
      branch[1] !== null
    ) {
      branches.push(branch[1] as Record<string, unknown>);
    }
  }
  return branches;
};

const extractSchemaBlogBlockKinds = (): readonly string[] => {
  const kinds: string[] = [];
  for (const fields of extractBlogBlockBranches()) {
    const kindSpec = fields.kind;
    if (
      Array.isArray(kindSpec) &&
      kindSpec[0] === "lit" &&
      typeof kindSpec[1] === "string"
    ) {
      kinds.push(kindSpec[1]);
    }
  }
  return kinds;
};

const extractSchemaBlogCalloutTones = (): readonly string[] => {
  for (const fields of extractBlogBlockBranches()) {
    const kindSpec = fields.kind;
    if (Array.isArray(kindSpec) && kindSpec[1] === "callout") {
      const toneSpec = fields.tone;
      if (
        Array.isArray(toneSpec) &&
        toneSpec[0] === "opt" &&
        Array.isArray(toneSpec[1]) &&
        toneSpec[1][0] === "enum"
      ) {
        return toneSpec[1]
          .slice(1)
          .filter((x): x is string => typeof x === "string");
      }
    }
  }
  return [];
};

const extractSchemaBlogBlockBranchKeys = (kind: string): readonly string[] => {
  for (const fields of extractBlogBlockBranches()) {
    const kindSpec = fields.kind;
    if (Array.isArray(kindSpec) && kindSpec[1] === kind) {
      return Object.keys(fields);
    }
  }
  return [];
};

const extractRenderBlogTypeCalloutTones = (): readonly string[] => {
  const match = BLOG_CALLOUT_TONE_LINE_RE.exec(RENDER_BLOG_TYPE_TEXT);
  if (!match?.[1]) {
    return [];
  }
  return [...match[1].matchAll(QUOTED_STRING_LITERAL_RE)].map(
    (m) => m[1] as string
  );
};

const extractRenderBlogCssText = (): string =>
  BLOG_CSS_MATCH?.[1] ? JSON.parse(`"${BLOG_CSS_MATCH[1]}"`) : "";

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

const extractRenderBlogTypeBlockKinds = (): readonly string[] =>
  [...RENDER_BLOG_TYPE_TEXT.matchAll(BLOG_BLOCK_KIND_RE)].map(
    (m) => m[1] as string
  );

const extractRenderBlogHandledKinds = (): readonly string[] => {
  const fnMatch = /export const renderBlogBlockHtml[\s\S]*?\n\};\n/m.exec(
    RENDER_BLOG_TS
  );
  if (!fnMatch) {
    return [];
  }
  return [...fnMatch[0].matchAll(/block\.kind === "([^"]+)"/g)].map(
    (m) => m[1] as string
  );
};

const extractExpandSingleBlockCases = (): readonly string[] => {
  const fnMatch = /const expandSingleBlock[\s\S]*?\n\};\n/m.exec(BUILD_DOCS_TS);
  if (!fnMatch) {
    return [];
  }
  return [...fnMatch[0].matchAll(/case "([^"]+)":/g)].map(
    (m) => m[1] as string
  );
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

const baseSchemaDb = new DatalogEngine();
evalInDocsDb(SCHEMA_PROGRAM, baseSchemaDb);

const newSchemaDb = (): DatalogEngine => baseSchemaDb.clone();

const tryEval = (expr: JsonExpr, db: DatalogEngine): boolean => {
  try {
    evalInDocsDb(expr, db);
    return true;
  } catch {
    return false;
  }
};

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
      expect(html).toContain("proved · unchecked");

      const md = renderUiNodeToMarkdown(tree);
      expect(md).toContain(String(value));
      expect(md).toContain("| --- |");
      expect(md).toContain("proved · unchecked");
    },
    OPTIONS
  );

  it.prop(
    "renders declarative ui/prose lists, ui/heading text, structured ui/table rows, and ui/kv entries cleanly to Markdown",
    {
      entryName: element(["+", "verify", "createKernel"]),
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
  it.prop(
    "detects empty pages and clears the violation once a doc_block is asserted",
    {
      id: Arbitrary.map(
        Arbitrary.all([word, int(1, 999)]),
        ([w, n]) => `${w}-${n}`
      ),
      quadrant: quadArb,
      seq: int(1, 50),
    },
    ({ id, quadrant, seq }) => {
      const database = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "doc_page",
          ["quote", id],
          ["quote", quadrant],
          seq,
          ["quote", "Title"],
          ["quote", "Summary"],
        ],
        database
      );
      const before = checkDocsModelViolations(database);
      expect(
        before.some((v) => v.kind === "empty-doc-page" && v.subject === id)
      ).toBe(true);

      evalInDocsDb(
        [
          "fact",
          "doc_block",
          ["quote", id],
          1,
          ["quote", "ui"],
          [
            "quote",
            {
              program: ["ui/prose", ["quote", { text: ["Hello"] }]],
            },
          ],
        ],
        database
      );
      const after = checkDocsModelViolations(database);
      expect(
        after.some((v) => v.kind === "empty-doc-page" && v.subject === id)
      ).toBe(false);
    },
    OPTIONS
  );

  it.prop(
    "rejects doc_page facts whose quadrant is outside the DiataxisQuadrant schema",
    {
      badQuadrant: invalidQuadArb,
      id: word,
    },
    ({ badQuadrant, id }) => {
      const database = newSchemaDb();
      const ok = tryEval(
        [
          "fact",
          "doc_page",
          ["quote", id],
          ["quote", badQuadrant],
          1,
          ["quote", "Title"],
          ["quote", "Summary"],
        ],
        database
      );
      expect(ok).toBe(false);
    },
    OPTIONS
  );

  it.prop(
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
    ({ badKind, id, quadrant, seq, validKind }) => {
      const database = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "doc_page",
          ["quote", id],
          ["quote", quadrant],
          1,
          ["quote", "Title"],
          ["quote", "Summary"],
        ],
        database
      );
      expect(
        tryEval(
          [
            "fact",
            "doc_block",
            ["quote", id],
            seq,
            ["quote", badKind],
            ["quote", { html: "<p>legacy</p>" }],
          ],
          database
        )
      ).toBe(false);

      expect(
        tryEval(
          [
            "fact",
            "doc_block",
            ["quote", id],
            seq,
            ["quote", validKind],
            ["quote", {}],
          ],
          database
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "keeps build-docs expandSingleBlock switch cases aligned with active BlockKind schema without retired html/heading/prose branches",
    {
      id: word,
      quadrant: quadArb,
      seq: int(1, 50),
    },
    ({ id, quadrant, seq }) => {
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
      expect(BUILD_DOCS_TS.includes("wrapPlainTables")).toBe(false);
      expect(BUILD_DOCS_TS.includes("RAW_TABLE")).toBe(false);

      const caseKind = cases[seq % cases.length] as string;
      const database = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "doc_page",
          ["quote", id],
          ["quote", quadrant],
          1,
          ["quote", "Title"],
          ["quote", "Summary"],
        ],
        database
      );
      expect(
        tryEval(
          [
            "fact",
            "doc_block",
            ["quote", id],
            seq,
            ["quote", caseKind],
            ["quote", {}],
          ],
          database
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "flags uncovered symbols and releases until example, reference, and release facts satisfy Datalog rules",
    {
      sym: symArb,
      version: versionArb,
    },
    ({ sym, version }) => {
      const database = newSchemaDb();
      evalInDocsDb(
        [
          "begin",
          [
            "fact",
            "doc_page",
            ["quote", "ref-page"],
            ["quote", "reference"],
            1,
            ["quote", "Ref"],
            ["quote", "Ref summary"],
          ],
          [
            "fact",
            "doc_block",
            ["quote", "ref-page"],
            1,
            ["quote", "ui"],
            [
              "quote",
              {
                program: ["ui/prose", ["quote", { text: ["Ref"] }]],
              },
            ],
          ],
          ["fact", "code_symbol", ["quote", "stdlib-fn"], ["quote", sym]],
          [
            "fact",
            "doc_release",
            ["quote", "@lionlang/core"],
            ["quote", version],
          ],
        ],
        database
      );

      const missing = checkDocsModelViolations(database);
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

      evalInDocsDb(
        [
          "begin",
          [
            "fact",
            "example_mentions",
            ["quote", "ref-page"],
            ["quote", "demo"],
            ["quote", sym],
          ],
          ["fact", "reference_mentions", ["quote", "ref-page"], ["quote", sym]],
          [
            "fact",
            "doc_release_covered",
            ["quote", "@lionlang/core"],
            ["quote", version],
          ],
        ],
        database
      );
      const cleared = checkDocsModelViolations(database);
      expect(cleared).toHaveLength(0);
    },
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
            payload: { name: "demo", source: '["+", 1, 2]' },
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
  it.prop(
    "renders guidelines in sort_order into AGENTS.md and per-guideline files, and readme sections in seq order",
    {
      guidelineCount: int(1, 5),
      sectionCount: int(1, 5),
      tag: word,
    },
    ({ guidelineCount, sectionCount, tag }) => {
      const database = newSchemaDb();
      const stmts: JsonExpr[] = [
        "begin",
        [
          "fact",
          "agents_config",
          ["quote", "agents_before_guidelines"],
          ["quote", `# AGENTS ${tag}`],
        ],
        [
          "fact",
          "agents_config",
          ["quote", "agents_after_guidelines"],
          ["quote", `## After ${tag}`],
        ],
        [
          "fact",
          "agents_config",
          ["quote", "claude_body"],
          ["quote", `# CLAUDE ${tag}\n`],
        ],
      ];
      // Insert in reverse order to verify Lion query sorting.
      for (let i = guidelineCount; i >= 1; i -= 1) {
        stmts.push([
          "fact",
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
        stmts.push([
          "fact",
          "readme_section",
          s,
          ["quote", `Sec ${s}`],
          ["quote", `## Section ${tag} ${s}\n`],
        ]);
      }
      evalInDocsDb(stmts, database);

      const out = evalInDocsDb(RENDER_REPO_PROGRAM, database) as RepoDocsOutput;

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
    },
    OPTIONS
  );

  it.prop(
    "renders line-array ProseText bodies identically to newline-joined strings across agents_config, guideline, and readme_section",
    {
      agentsLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      claudeLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      guidelineLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
      readmeLines: Arbitrary.array(word, { maxLength: 6, minLength: 1 }),
    },
    ({ agentsLines, claudeLines, guidelineLines, readmeLines }) => {
      const renderWith = (asArray: boolean): RepoDocsOutput => {
        const database = newSchemaDb();
        const encode = (lines: readonly string[]): JsonExpr =>
          asArray ? ["quote", [...lines]] : ["quote", lines.join("\n")];
        evalInDocsDb(
          [
            "begin",
            [
              "fact",
              "agents_config",
              ["quote", "agents_before_guidelines"],
              encode(agentsLines),
            ],
            [
              "fact",
              "agents_config",
              ["quote", "agents_after_guidelines"],
              encode(agentsLines),
            ],
            [
              "fact",
              "agents_config",
              ["quote", "claude_body"],
              encode(claudeLines),
            ],
            [
              "fact",
              "guideline",
              ["quote", "g1"],
              ["quote", "Guideline 1"],
              ["quote", "g1.md"],
              ["quote", "guidelines/g1.md"],
              ["quote", "before work"],
              ["quote", "Summary 1"],
              encode(guidelineLines),
              1,
            ],
            [
              "fact",
              "readme_section",
              1,
              ["quote", "Intro"],
              encode(readmeLines),
            ],
          ],
          database
        );
        return evalInDocsDb(RENDER_REPO_PROGRAM, database) as RepoDocsOutput;
      };

      expect(renderWith(true)).toEqual(renderWith(false));
    },
    OPTIONS
  );

  it.prop(
    "enforces blog_post Datalog invariants (ISO date, non-empty title, non-empty summary, and non-empty blocks)",
    {
      slug: Arbitrary.map(
        Arbitrary.all([word, int(1, 99)]),
        ([w, n]) => `${w}-${n}`
      ),
      title: word,
      validSummary: word,
      whitespace: element(["", "   ", "\t\n"]),
    },
    ({ slug, title, validSummary, whitespace }) => {
      const dbSwappedDate = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "blog_post",
          ["quote", slug],
          ["quote", `Lion Release: ${title}`],
          ["quote", "2026-12-04"],
          ["quote", validSummary],
          ["quote", ["agents"]],
          ["quote", [{ kind: "prose", text: "Hello" }]],
        ],
        dbSwappedDate
      );
      expect(
        checkDocsModelViolations(dbSwappedDate).some(
          (v) => v.kind === "blog-post-invalid-date" && v.subject === slug
        )
      ).toBe(true);

      const dbEmptyTitle = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "blog_post",
          ["quote", slug],
          ["quote", "2026-12-04"],
          ["quote", whitespace],
          ["quote", validSummary],
          ["quote", ["agents"]],
          ["quote", [{ kind: "prose", text: "Hello" }]],
        ],
        dbEmptyTitle
      );
      expect(
        checkDocsModelViolations(dbEmptyTitle).some(
          (v) => v.kind === "blog-post-empty-title" && v.subject === slug
        )
      ).toBe(true);

      const dbEmptySummary = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "blog_post",
          ["quote", slug],
          ["quote", "2026-12-04"],
          ["quote", title],
          ["quote", whitespace],
          ["quote", ["agents"]],
          ["quote", [{ kind: "prose", text: "Hello" }]],
        ],
        dbEmptySummary
      );
      expect(
        checkDocsModelViolations(dbEmptySummary).some(
          (v) => v.kind === "blog-post-empty-summary" && v.subject === slug
        )
      ).toBe(true);

      const dbEmptyBlocks = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "blog_post",
          ["quote", slug],
          ["quote", "2026-12-04"],
          ["quote", title],
          ["quote", validSummary],
          ["quote", ["agents"]],
          ["quote", []],
        ],
        dbEmptyBlocks
      );
      expect(
        checkDocsModelViolations(dbEmptyBlocks).some(
          (v) => v.kind === "blog-post-empty-blocks" && v.subject === slug
        )
      ).toBe(true);

      const dbValid = newSchemaDb();
      evalInDocsDb(
        [
          "fact",
          "blog_post",
          ["quote", slug],
          ["quote", "2026-12-04"],
          ["quote", title],
          ["quote", validSummary],
          ["quote", ["agents"]],
          ["quote", [{ kind: "prose", text: "Measured result." }]],
        ],
        dbValid
      );
      expect(
        checkDocsModelViolations(dbValid).filter((v) =>
          v.kind.startsWith("blog-post-")
        )
      ).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "keeps BlogBlock schema, render-blog BlogBlock union, and renderBlogBlockHtml branches aligned while rejecting retired html, unknown kinds, smuggled html props, and missing payload fields",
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
    ({ badKind, multiLine, pick, slug, text }) => {
      const schemaKinds = extractSchemaBlogBlockKinds();
      const typeKinds = extractRenderBlogTypeBlockKinds();
      const handledKinds = extractRenderBlogHandledKinds();
      expect(schemaKinds.length).toBeGreaterThan(0);
      expect([...typeKinds].sort()).toEqual([...schemaKinds].sort());
      expect([...handledKinds].sort()).toEqual([...schemaKinds].sort());
      expect(schemaKinds).not.toContain("html");
      expect(typeKinds).not.toContain("html");
      expect(handledKinds).not.toContain("html");

      const validKind = schemaKinds[pick % schemaKinds.length] as string;
      const validBlock = buildValidBlogBlock(validKind, text, multiLine);

      const dbAccepted = newSchemaDb();
      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            ["quote", [validBlock as unknown as JsonExpr]],
          ],
          dbAccepted
        )
      ).toBe(true);
      const rendered = renderBlogBlockHtml(validBlock);
      expect(rendered).not.toContain("<script>");
      expect(rendered).not.toContain("<img ");

      const dbRejected = newSchemaDb();
      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            [
              "quote",
              [
                validBlock as unknown as JsonExpr,
                { html: text, kind: badKind },
              ],
            ],
          ],
          dbRejected
        )
      ).toBe(false);

      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            [
              "quote",
              [
                {
                  ...(validBlock as unknown as Record<string, JsonExpr>),
                  html: text,
                },
              ],
            ],
          ],
          dbRejected
        )
      ).toBe(false);

      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            ["quote", [{ kind: validKind }]],
          ],
          dbRejected
        )
      ).toBe(false);
    },
    OPTIONS
  );

  it.prop(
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
    ({ badTone, omitTone, pickTone, slug, text, title }) => {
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

      const dbAccepted = newSchemaDb();
      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            [
              "quote",
              [
                calloutBlock as unknown as JsonExpr,
                codeBlock as unknown as JsonExpr,
              ],
            ],
          ],
          dbAccepted
        )
      ).toBe(true);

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

      const dbRejected = newSchemaDb();
      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            ["quote", [{ kind: "callout", text, title, tone: badTone }]],
          ],
          dbRejected
        )
      ).toBe(false);
      expect(() =>
        renderBlogBlockHtml({
          kind: "callout",
          text,
          title,
          tone: badTone,
        } as unknown as BlogBlock)
      ).toThrow(`Unsupported blog callout tone: ${badTone}`);

      expect(
        tryEval(
          [
            "fact",
            "blog_post",
            ["quote", slug],
            ["quote", "2026-12-06"],
            ["quote", "Title"],
            ["quote", "Summary"],
            ["quote", ["blog"]],
            [
              "quote",
              [{ caption: title, code: text, kind: "code", lang: "json" }],
            ],
          ],
          dbRejected
        )
      ).toBe(false);
    },
    OPTIONS
  );
});

const LION_PROGRAM_HEADS = new Set([
  "begin",
  "let",
  "rel",
  "fact",
  "rule",
  "query",
  "assuming",
  "prove",
  "check-system",
]);

const containsCanonicalHoleForm = (node: unknown): boolean => {
  if (Array.isArray(node)) {
    if (node[0] === "hole") {
      return true;
    }
    return node.some(containsCanonicalHoleForm);
  }
  if (typeof node === "object" && node !== null) {
    return Object.values(node).some(containsCanonicalHoleForm);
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
  it("evaluates every runnable Lion JSON snippet and typechecks every @lionlang/* TypeScript snippet in docs-model/blog/*.json", () => {
    const blogFiles = readdirSync(join(REPOSITORY, "docs-model/blog"))
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(blogFiles.length).toBeGreaterThan(0);

    const database = newSchemaDb();
    const posts = loadBlogPosts(join(REPOSITORY, "docs-model"), database);
    expect(posts.length).toBe(blogFiles.length);
    expect(
      checkDocsModelViolations(database).filter((v) =>
        v.kind.startsWith("blog-post-")
      )
    ).toEqual([]);

    const tsSnippets: { readonly code: string; readonly name: string }[] = [];
    let jsonProgramsEvaluated = 0;

    const allowedBlogKinds = new Set(extractSchemaBlogBlockKinds());
    const allowedBlogTones = new Set(extractSchemaBlogCalloutTones());
    for (const post of posts) {
      expect(post.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(post.title.trim().length).toBeGreaterThan(0);
      expect(post.title).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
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
          const parsed = JSON.parse(block.code) as JsonExpr;
          if (
            Array.isArray(parsed) &&
            typeof parsed[0] === "string" &&
            LION_PROGRAM_HEADS.has(parsed[0]) &&
            !containsCanonicalHoleForm(parsed)
          ) {
            const out = createKernel().eval(parsed);
            expect(out.tag).toBe("ok");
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
  });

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
          code: `import { DatalogEngine } from "@lionlang/core";\nconst db = new DatalogEngine();\nvoid db.nonexistent_${badProp}_${suffix};\n`,
          name: badName,
        },
        {
          code: `import { DatalogEngine } from "@lionlang/core";\nconst db = new DatalogEngine();\nvoid db.version;\n`,
          name: goodName,
        },
      ]);
      expect((diagMap.get(badName) ?? []).length).toBeGreaterThan(0);
      expect(diagMap.get(goodName)).toEqual([]);
    },
    { arbitrary: { runs: 10 } }
  );
});

it.prop(
  "Markdown and HTML never promote an unchecked or rejected proof",
  { proved: Schema.Boolean },
  ({ proved }) => {
    for (const [valid, status] of [
      [true, "verified"],
      [false, "rejected"],
      [undefined, "unchecked"],
    ] as const) {
      const proof: UiNode = {
        $ui: "proof",
        props: { valid, data: { proved } },
        children: [],
      };
      for (const render of [renderUiNodeToMarkdown, renderUiNodeToHtml]) {
        expect(render(proof)).toContain(
          `${proved ? "proved" : "refuted"} · ${status}`
        );
      }
    }
  }
);
