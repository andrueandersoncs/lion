import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatLionProgram, type JsonExpr } from "@lionlang/core";
import { escapeHtml, escapeHtmlAttr } from "@lionlang/ui/html";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { assetVersion, stampPage, syncStaticAssets } from "./site.ts";
import {
  type DocBlock,
  type DocPage,
  evaluateUiBlock,
  loadDocsModel,
} from "./src/docs-model.ts";
import { evaluateSource } from "./src/evaluate.ts";
import {
  effectiveExampleMs,
  formatSlowExampleDetail,
  HARD_WALL_EXAMPLE_MS,
  MAX_SLOW_EXAMPLE_RETRIES,
  slowExampleBudgetMs,
  slowExampleRetryDelayMs,
} from "./src/example-speed.ts";
import {
  htmlToMarkdown,
  type LlmsDoc,
  type LlmsExample,
  type LlmsKindGroup,
  type PackageVersions,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from "./src/llms-txt.ts";
import { packageReadme } from "./src/package-readme.ts";
import { renderBlogFiles } from "./src/render-blog.ts";
import {
  type BuiltDoc,
  checkInternalLinks,
  identifyDocHeadings,
  renderCodeBlockHtml,
  renderDocsMap,
  renderDocsPageHtml,
  type SearchEntry,
} from "./src/render-docs-page.ts";
import { renderIndexHtml } from "./src/render-index.ts";
import {
  renderUiNodeToHtml,
  renderUiNodeToMarkdown,
} from "./src/render-ui-html.ts";
import {
  ARTIFACT_SPECS,
  countUiPrimitives,
  expandSiteCatalogTokens,
  renderArtifactCatalogHtml,
} from "./src/site-catalog.ts";

interface ExpandedBlocks {
  readonly examples: LlmsExample[];
  readonly htmlParts: string[];
  readonly rawParts: string[];
  readonly uiMarkdown: string[];
}

const REPOSITORY = join(import.meta.dirname, "../..");
const MAX_AGENT_DOC_LINES = 200;
const GENERATED_HEADER_RE =
  /^<!-- Generated from Lion docs-model\/[^\n]*-->\n\n/;

const fail = (message: string): never => {
  throw new Error(message);
};

const warmupEvaluator = () =>
  evaluateSource({
    id: 0,
    source: JSON.stringify([
      "begin",
      ["rel", "w", ["quote", ["int"]]],
      ["fact", "w", 1],
      ["query", ["w", "?x"]],
      [
        "prove",
        {
          kind: ["quote", "sat"],
          cnf: ["quote", [[1], [-1]]],
        },
      ],
    ]),
  });

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const formatExampleSource = (raw: string): string => {
  try {
    return formatLionProgram(JSON.parse(raw) as JsonExpr).trimEnd();
  } catch {
    return raw;
  }
};

const runExampleBlock = async (pageId: string, block: DocBlock) => {
  const name = typeof block.payload.name === "string" ? block.payload.name : "";
  const expectMode =
    typeof block.payload.expect === "string" ? block.payload.expect : undefined;
  const source =
    typeof block.payload.source === "string"
      ? formatExampleSource(block.payload.source)
      : formatLionProgram(block.payload.program as JsonExpr).trimEnd();
  if (!name) {
    return fail(
      `An example block in "${pageId}" (seq ${block.seq}) has no name.`
    );
  }
  const runTimed = async () => {
    const cpuStart = process.cpuUsage();
    const res = await evaluateSource({ id: 0, source });
    const cpuDelta = process.cpuUsage(cpuStart);
    const cpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
    const wallMs = res.ms ?? 0;
    return {
      cpuMs,
      effectiveMs: effectiveExampleMs(wallMs, cpuMs),
      res,
      wallMs,
    };
  };
  let attempts = 1;
  let best = await runTimed();
  let response = best.res;
  const where = `Example "${name}" in "${pageId}"`;
  if (expectMode === "error" && response.ok) {
    return fail(`${where} should fail, but returned ${response.value}.`);
  }
  if (expectMode !== "error" && !response.ok) {
    return fail(`${where} failed: ${response.error}`);
  }
  const SLOW_EXAMPLE_MS = slowExampleBudgetMs();
  for (
    let attempt = 0;
    best.effectiveMs > SLOW_EXAMPLE_MS &&
    best.wallMs <= HARD_WALL_EXAMPLE_MS &&
    attempt < MAX_SLOW_EXAMPLE_RETRIES;
    attempt += 1
  ) {
    await sleepMs(slowExampleRetryDelayMs(attempt));
    attempts += 1;
    const retry = await runTimed();
    if (retry.res.ok === response.ok && retry.effectiveMs < best.effectiveMs) {
      best = retry;
      response = retry.res;
    }
  }
  const ms = best.effectiveMs;
  if (ms > SLOW_EXAMPLE_MS) {
    return fail(
      `${where} took ${formatSlowExampleDetail({ attempts, cpuMs: best.cpuMs, effectiveMs: ms, wallMs: best.wallMs })} (budget ${SLOW_EXAMPLE_MS} ms), too slow for the browser.`
    );
  }
  return { name, response, source };
};

const renderExampleHtml = ({
  name,
  response,
  source,
}: Awaited<ReturnType<typeof runExampleBlock>>) => {
  const result = response.ok ? response.value : response.error;
  const status = response.ok ? "ok" : "error";
  return renderUiToHtml({
    $ui: "playground",
    children: [],
    props: { name, result, source, status },
  });
};

const readPackageVersions = (): PackageVersions => {
  const versionOf = (pkg: string) =>
    (
      JSON.parse(
        readFileSync(join(REPOSITORY, "packages", pkg, "package.json"), "utf8")
      ) as { readonly version: string }
    ).version;
  return {
    cli: versionOf("cli"),
    core: versionOf("core"),
    typesafeAi: versionOf("typesafe-ai"),
    ui: versionOf("ui"),
  };
};

const stripGeneratedHeader = (markdown: string): string =>
  markdown.replace(GENERATED_HEADER_RE, "");

const checkLineBudget = (label: string, text: string): void => {
  const count = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  if (count >= MAX_AGENT_DOC_LINES) {
    fail(
      `${label} is ${count} lines, which must stay under ${MAX_AGENT_DOC_LINES} lines.`
    );
  }
};

const expandSingleBlock = async (
  pageId: string,
  block: DocBlock,
  database: ReturnType<typeof loadDocsModel>["database"],
  acc: ExpandedBlocks
) => {
  switch (block.kind) {
    case "code": {
      const lang =
        typeof block.payload.lang === "string" ? block.payload.lang : "";
      const code =
        typeof block.payload.code === "string" ? block.payload.code : "";
      acc.htmlParts.push(renderCodeBlockHtml(block));
      acc.rawParts.push(
        `<code-block lang="${escapeHtmlAttr(lang)}">${escapeHtml(code)}</code-block>`
      );
      return;
    }
    case "docs-map": {
      acc.htmlParts.push("<docs-map></docs-map>");
      acc.rawParts.push("<docs-map></docs-map>");
      return;
    }
    case "example": {
      const evaluated = await runExampleBlock(pageId, block);
      acc.htmlParts.push(renderExampleHtml(evaluated));
      acc.rawParts.push(
        `<lion-example name="${escapeHtmlAttr(evaluated.name)}">${escapeHtml(evaluated.source)}</lion-example>`
      );
      acc.examples.push(
        evaluated.response.ok
          ? {
              name: evaluated.name,
              ok: true,
              source: evaluated.source,
              value: evaluated.response.value,
            }
          : {
              error: evaluated.response.error,
              name: evaluated.name,
              ok: false,
              source: evaluated.source,
            }
      );
      return;
    }
    case "ui": {
      const uiNode = evaluateUiBlock(block.payload.program, database);
      const name =
        typeof block.payload.name === "string"
          ? block.payload.name
          : `ui-${block.seq}`;
      const uiCount = countUiPrimitives();
      const renderedHtml = expandSiteCatalogTokens(
        renderUiNodeToHtml(uiNode),
        ARTIFACT_SPECS,
        uiCount
      );
      let renderedMd = renderUiNodeToMarkdown(uiNode);
      if (renderedMd.includes("{{ARTIFACT_CATALOG_HTML}}")) {
        renderedMd = renderedMd.replaceAll(
          "{{ARTIFACT_CATALOG_HTML}}",
          htmlToMarkdown(renderArtifactCatalogHtml(ARTIFACT_SPECS))
        );
      }
      if (renderedMd.includes("{{UI_PRIMITIVE_COUNT}}")) {
        renderedMd = renderedMd.replaceAll(
          "{{UI_PRIMITIVE_COUNT}}",
          String(uiCount)
        );
      }
      acc.htmlParts.push(
        `<div class="lion-ui-block" data-ui-block="${escapeHtmlAttr(name)}">${renderedHtml}</div>`
      );
      acc.uiMarkdown.push(renderedMd);
      acc.rawParts.push("<lion-ui-block></lion-ui-block>");
      return;
    }
    default:
      return;
  }
};

const expandPageBlocks = async (
  page: DocPage,
  database: ReturnType<typeof loadDocsModel>["database"]
) => {
  const acc: ExpandedBlocks = {
    examples: [],
    htmlParts: [],
    rawParts: [],
    uiMarkdown: [],
  };
  for (const block of page.blocks) {
    await expandSingleBlock(page.id, block, database, acc);
  }
  return {
    body: acc.htmlParts.join("\n"),
    examples: acc.examples,
    rawBody: acc.rawParts.join("\n"),
    uiMarkdown: acc.uiMarkdown,
  };
};

const build = async () => {
  const model = loadDocsModel(REPOSITORY);
  if (model.violations.length > 0) {
    const lines = model.violations.map(
      (v) => `  - [${v.kind}] ${v.subject} (${v.detail})`
    );
    fail(`Lion docs-model Datalog violations:\n${lines.join("\n")}`);
  }
  checkLineBudget("AGENTS.md", model.repo.agents);
  checkLineBudget("CLAUDE.md", model.repo.claude);
  const quadrantById = new Map(model.quadrants.map((q) => [q.id, q]));
  const docs: BuiltDoc[] = model.pages.map((page) => ({
    body: "",
    headings: [],
    id: page.id,
    kind: quadrantById.get(page.quadrant),
    summary: page.summary,
    title: page.title,
  }));
  const used = new Set(docs.flatMap((doc) => [doc.id, `${doc.id}-title`]));
  const search: SearchEntry[] = [];
  const llmsDocs: LlmsDoc[] = [];
  await warmupEvaluator();
  for (let i = 0; i < model.pages.length; i += 1) {
    const page = model.pages[i];
    const doc = docs[i];
    if (!(page && doc)) {
      continue;
    }
    search.push({
      t: doc.title,
      d: doc.title,
      k: doc.kind?.id ?? "overview",
      h: doc.id,
    });
    const expanded = await expandPageBlocks(page, model.database);
    doc.body = expanded.body;
    llmsDocs.push({
      examples: expanded.examples,
      id: doc.id,
      kindLabel: doc.kind?.label ?? "Overview",
      kindTitle: doc.kind?.title ?? "Overview",
      rawBody: expanded.rawBody,
      summary: doc.summary,
      title: doc.title,
      uiMarkdown: expanded.uiMarkdown,
    });
  }
  const mapHtml = renderDocsMap(docs, model.quadrants);
  for (const doc of docs) {
    doc.body = doc.body.replace("<docs-map></docs-map>", mapHtml);
    identifyDocHeadings(doc, used, search);
  }
  const version = assetVersion();
  const packageVersions = readPackageVersions();
  const html = stampPage(
    "docs.html",
    renderDocsPageHtml(docs, model.quadrants, search),
    version
  );
  checkInternalLinks(html);
  const indexHtml = stampPage(
    "index.html",
    renderIndexHtml({
      artifacts: ARTIFACT_SPECS,
      starter: JSON.parse(
        readFileSync(
          join(REPOSITORY, "packages/examples/everyday-oracle.json"),
          "utf8"
        )
      ),
      packageVersions,
      uiPrimitiveCount: countUiPrimitives(),
    }),
    version
  );
  checkInternalLinks(indexHtml);
  const groups: LlmsKindGroup[] = model.quadrants.map((kind) => ({
    docs: docs
      .filter((doc) => doc.kind?.id === kind.id)
      .map((doc) => ({ id: doc.id, summary: doc.summary, title: doc.title })),
    title: kind.title,
  }));
  const llmsTxt = renderLlmsTxt(groups, packageVersions);
  const llmsFullTxt = renderLlmsFullTxt(llmsTxt, llmsDocs);
  const blogFiles = renderBlogFiles(model.blogPosts, version);
  return {
    blogFiles,
    html,
    indexHtml,
    llmsFullTxt,
    llmsTxt,
    repo: model.repo,
  };
};

const repoOnly = process.argv.includes("--repo-only");
const checkOnly = process.argv.includes("--check");

const buildRepoOnly = () => {
  const model = loadDocsModel(REPOSITORY);
  if (model.violations.length > 0) {
    const lines = model.violations.map(
      (v) => `  - [${v.kind}] ${v.subject} (${v.detail})`
    );
    fail(`Lion docs-model Datalog violations:\n${lines.join("\n")}`);
  }
  checkLineBudget("AGENTS.md", model.repo.agents);
  checkLineBudget("CLAUDE.md", model.repo.claude);
  return model.repo;
};

const buildOutputs = async (): Promise<
  readonly (readonly [path: string, text: string])[]
> => {
  if (repoOnly) {
    const repo = buildRepoOnly();
    return [
      ["README.md", repo.readme],
      [
        "packages/core/README.md",
        packageReadme(stripGeneratedHeader(repo.readme)),
      ],
      ["AGENTS.md", repo.agents],
      ["CLAUDE.md", repo.claude],
      ...repo.guidelines.map(
        (g) => [g.path, g.content] as readonly [string, string]
      ),
    ];
  }
  if (!checkOnly) {
    syncStaticAssets();
  }
  const built = await build();
  return [
    ["docs/index.html", built.indexHtml],
    ["docs/docs.html", built.html],
    ...built.blogFiles,
    ["docs/llms.txt", built.llmsTxt],
    ["docs/llms-full.txt", built.llmsFullTxt],
    ["README.md", built.repo.readme],
    [
      "packages/core/README.md",
      packageReadme(stripGeneratedHeader(built.repo.readme)),
    ],
    ["AGENTS.md", built.repo.agents],
    ["CLAUDE.md", built.repo.claude],
    ...built.repo.guidelines.map(
      (g) => [g.path, g.content] as readonly [string, string]
    ),
  ];
};

const currentOf = (path: string): string => {
  try {
    return readFileSync(join(REPOSITORY, path), "utf8");
  } catch {
    return "";
  }
};

const outputEntries = await buildOutputs();

for (const [path, text] of outputEntries) {
  const current = currentOf(path) === text;
  if (checkOnly) {
    if (current) {
      console.log(`${path} is current.`);
    } else {
      console.error(
        `${path} is out of date. Run \`bun run docs\` and commit the result.`
      );
      process.exitCode = 1;
    }
  } else if (current) {
    console.log(`${path} is already current.`);
  } else {
    const full = join(REPOSITORY, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    console.log(`Wrote ${path}.`);
  }
}
