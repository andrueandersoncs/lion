/**
 * Pure llms.txt and llms-full.txt generator for @lionlang/site-runtime.
 */

import { decodeHtmlEntities } from "@lionlang/ui/html";

export interface PackageVersions {
  readonly cli: string;
  readonly core: string;
  readonly typesafeAi: string;
  readonly ui: string;
}

export interface LlmsExample {
  readonly error?: string;
  readonly name: string;
  readonly ok: boolean;
  readonly source: string;
  readonly value?: string;
}

export interface LlmsDoc {
  readonly examples: readonly LlmsExample[];
  readonly id: string;
  readonly kindLabel: string;
  readonly kindTitle: string;
  readonly rawBody: string;
  readonly summary: string;
  readonly title: string;
  readonly uiMarkdown?: readonly string[];
}

export interface LlmsKindGroup {
  readonly docs: readonly {
    readonly id: string;
    readonly summary: string;
    readonly title: string;
  }[];
  readonly title: string;
}

export const SITE_URL = "https://lionlang.dev";

export const REPO_URL = "https://github.com/andrueandersoncs/lion";

const dedent = (text: string) => {
  const lines = text
    .replace(LEADING_BLANK_LINES, "")
    .replace(TRAILING_SPACE, "")
    .split("\n");
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => line.match(INDENT)?.[0]?.length ?? 0);
  const indent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(indent)).join("\n");
};

const renderInline = (html: string): string => {
  let out = html;
  out = out.replace(
    /<a\s+[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_, href: string, inner: string) => {
      const target = decodeHtmlEntities(href);
      const url = target.startsWith("#")
        ? `${SITE_URL}/docs.html${target}`
        : target;
      return `[${renderInline(inner)}](${url})`;
    }
  );
  out = out.replace(
    /<(?:code|kbd)[^>]*>([\s\S]*?)<\/(?:code|kbd)>/gi,
    (_, inner: string) =>
      `\`${decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))}\``
  );
  out = out.replace(
    /<strong[^>]*>([\s\S]*?)<\/strong>/gi,
    (_, inner: string) => `**${renderInline(inner)}**`
  );
  out = out.replace(
    /<em[^>]*>([\s\S]*?)<\/em>/gi,
    (_, inner: string) => `*${renderInline(inner)}*`
  );
  out = out.replace(/<br\s*\/?>/gi, " ");
  out = out.replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(out).replace(/\s+/g, " ").trim();
};

const renderTable = (tableHtml: string): string => {
  const rows: string[][] = [];
  for (const rowMatch of tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    for (const cellMatch of (rowMatch[1] ?? "").matchAll(
      /<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
    )) {
      cells.push(renderInline(cellMatch[1] ?? "").replaceAll("|", "\\|"));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  if (rows.length === 0) {
    return "";
  }
  const width = Math.max(...rows.map((row) => row.length));
  const padded = rows.map((row) => [
    ...row,
    ...Array.from({ length: Math.max(0, width - row.length) }, () => ""),
  ]);
  const [header, ...body] = padded;
  const lines = [
    `| ${(header ?? []).join(" | ")} |`,
    `| ${(Array.from({ length: width }, () => "---")).join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ];
  return `\n\n${lines.join("\n")}\n\n`;
};

const renderDefinitionList = (dlHtml: string): string => {
  const blocks: string[] = [];
  const token = /<(dt|dd)[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of dlHtml.matchAll(token)) {
    const tag = (match[1] ?? "").toLowerCase();
    const inner = match[2] ?? "";
    if (tag === "dt") {
      blocks.push(`\n#### ${renderInline(inner)}\n`);
    } else {
      blocks.push(`${htmlToMarkdown(inner)}\n`);
    }
  }
  return `\n${blocks.join("\n")}\n`;
};

const renderList = (listHtml: string, ordered: boolean): string => {
  const items: string[] = [];
  let index = 0;
  for (const match of listHtml.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    index += 1;
    const prefix = ordered ? `${index}. ` : "- ";
    items.push(`${prefix}${renderInline(match[1] ?? "")}`);
  }
  return `\n\n${items.join("\n")}\n\n`;
};

export const htmlToMarkdown = (
  html: string,
  examples: readonly LlmsExample[] = [],
  uiMarkdown: readonly string[] = []
): string => {
  const fencedBlocks: string[] = [];
  const stash = (block: string) => {
    const token = `@@LIONBLOCK${fencedBlocks.length}@@`;
    fencedBlocks.push(block);
    return `\n\n${token}\n\n`;
  };
  let out = html;
  let exampleIndex = 0;
  let uiIndex = 0;
  out = out.replace(UI_BLOCK_TAG, () => {
    const md = uiMarkdown[uiIndex] ?? "";
    uiIndex += 1;
    return md ? stash(md) : "";
  });
  out = out.replace(EXAMPLE_TAG, (_, _attrs: string, code: string) => {
    const evaluated = examples[exampleIndex];
    exampleIndex += 1;
    const source = evaluated?.source ?? dedent(decodeHtmlEntities(code));
    if (!evaluated) {
      return stash(`\`\`\`json\n${source}\n\`\`\``);
    }
    const label = evaluated.ok ? "Result" : "Error";
    const output = evaluated.ok
      ? (evaluated.value ?? "")
      : (evaluated.error ?? "");
    const fence = evaluated.ok ? "json" : "text";
    return stash(
      `**Example: ${evaluated.name}**\n\n\`\`\`json\n${source}\n\`\`\`\n\n${label}:\n\n\`\`\`${fence}\n${output}\n\`\`\``
    );
  });
  out = out.replace(CODE_BLOCK_TAG, (_, attrs: string, code: string) => {
    const lang = LANG_ATTR.exec(attrs)?.[1] ?? "";
    const body = dedent(decodeHtmlEntities(code));
    return stash(`\`\`\`${lang}\n${body}\n\`\`\``);
  });
  out = out.replace(/<docs-map\s*><\/docs-map>/gi, "");
  out = out.replace(/<table[^>]*>[\s\S]*?<\/table>/gi, (match) =>
    stash(renderTable(match).trim())
  );
  out = out.replace(/<dl[^>]*>([\s\S]*?)<\/dl>/gi, (_, inner: string) =>
    renderDefinitionList(inner)
  );
  out = out.replace(
    /<div\s+[^>]*class="[^"]*\bnote\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi,
    (_, inner: string) => {
      const text = htmlToMarkdown(inner)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
      return `\n\n${text}\n\n`;
    }
  );
  out = out.replace(
    /<h([2-4])[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, level: string, inner: string) =>
      `\n\n${("#").repeat(Number(level) + 1)} ${renderInline(inner)}\n\n`
  );
  out = out.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_, inner: string) =>
    renderList(inner, false)
  );
  out = out.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner: string) =>
    renderList(inner, true)
  );
  out = out.replace(
    /<p[^>]*>([\s\S]*?)<\/p>/gi,
    (_, inner: string) => `\n\n${renderInline(inner)}\n\n`
  );
  out = out.replace(/<[^>]+>/g, "");
  out = decodeHtmlEntities(out);
  for (let i = 0; i < fencedBlocks.length; i += 1) {
    out = out.replace(`@@LIONBLOCK${i}@@`, fencedBlocks[i] ?? "");
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

export const renderLlmsTxt = (
  groups: readonly LlmsKindGroup[],
  versions: PackageVersions
): string => {
  const docSections = groups
    .map((group) => {
      const items = group.docs
        .map(
          (doc) =>
            `- [${doc.title}](${SITE_URL}/docs.html#${doc.id}): ${doc.summary}`
        )
        .join("\n");
      return `### ${group.title}\n\n${items}`;
    })
    .join("\n\n");
  return `# Lion\n\n> Lion is a JSON-based Lisp with a built-in Datalog logic database, an exact symbolic solver and proof kernel, and an Effect v4 runtime. Every Lion program is valid JSON — storable in a database, diffable in Git, verifiable statically with \`lion check\`, and evaluable in memory or in a browser Web Worker.\n\nFull reference in one file: ${SITE_URL}/llms-full.txt\nInteractive documentation: ${SITE_URL}/docs.html\nResearch runs (live Lion UI): ${SITE_URL}/research.html\nImprovement record: ${SITE_URL}/improvement.html\nChangelog: ${SITE_URL}/changelog.html\nRepository: ${REPO_URL}\n\n## Core Syntax Rules (Read First)\n\n- Every program is valid JSON. No separate parser.\n- Arrays are calls: \`["number/add", 1, 2]\` -> \`3\`. Empty array \`[]\` evaluates to itself.\n- Literal lists must use \`["quote", [1, 2]]\` or \`["array/make", 1, 2]\`.\n- Strings resolve to bindings declared in an enclosing scope (stdlib, environment, \`define\`, \`relation\`, \`schema\`, lambda params); undeclared strings evaluate to themselves, EXCEPT:\n  - \`"?name"\` is a logic variable (\`"?_"\` is anonymous).\n  - A misspelled \`"module/name"\` (e.g. \`"number/ad"\`) is an error. Use \`["quote", "name"]\` when you mean a literal string that collides with a binding or variable.\n- Objects preserve their keys and evaluate each value.\n- Numbers use exact rational/decimal arithmetic (no floating-point rounding drift).\n- Always run \`lion check\` on generated programs before executing them to catch arity errors, typos, unreachable \`match\` branches, and unsafe rules with JSON-pointer locations.\n\n## Packages\n\n- \`@lionlang/core\` (v${versions.core}): Evaluator with symmetric caller/callee lambda return contracts, sandbox metering & permissions (\`safeStdlib\`, \`runWithMetrics\`), WAL journal with branching/OCC/group-commit/SWMR replicas (\`JournaledDatabase\`, \`ReadReplica\`) and Raft-style in-memory Quorum WAL consensus (\`quorum\`), history-independent Prolly trees & O(diff) Merkle range-sync (\`prolly\`), SlateDB-style \`ObjectStoreJournalStore\` with CAS fencing/mark-and-sweep GC/zero-copy clones & \`DurableObjectObjectStore\`, CALM monotonicity analysis with solver-certified custom ACI merge lambdas & lattice delta sync (\`calm\`), out-of-core paged LSM relation spines (\`spine\`), Draft 2020-12 constrained-decoding program & relation JSON Schema export (\`lionProgramJsonSchema\`), RFC 6902 autofix, Ed25519 \`ProofEnvelope\`, profiler, Datalog logic engine with three-valued Well-Founded Semantics, Worst-Case Optimal Generic Join, and TLA+ two-state \`was\` action invariants, symbolic solver with snoc-fold & two-lookahead list induction (\`proof/prove\`, \`proof/bounds\`, \`proof/rules\`, \`proof/sensitivity\`, \`proof/valid?\`), and graph algorithms (\`graph/\`).\n- \`@lionlang/ui\` (v${versions.ui}): Declarative, interactive, and streaming UI bindings (\`ui/stack\`, \`ui/card\`, \`ui/metric\`, \`ui/alert\`, \`ui/table\`, \`ui/slider\`, \`ui/input\`, \`ui/select\`, \`ui/toggle\`, \`ui/button\`, \`ui/why\`, \`ui/proof\`, \`ui/chart\`, \`ui/timeline\`, \`ui/diff\`, \`ui/source\`) plus a zero-dependency DOM renderer (\`@lionlang/ui/dom\`) and stateful \`createUiSession()\`.\n- \`@lionlang/cli\` (v${versions.cli}): The \`lion\` CLI & \`@lionlang/cli/client\` SDK (\`LionClient\`) — evaluate files/stdin/\`-e\`, emit Draft 2020-12 constrained-decoding JSON Schemas (\`lion schema\`, \`/v1/schema\`, \`lion_schema\`), host \`lion mcp\` and CORS-enabled \`lion serve\` with durable \`--store\` (\`file://\`, \`sqlite://\`, \`s3://\`), SWMR \`--replica\`, Raft-style Quorum WAL consensus (\`--quorum-node\`, \`--quorum-peer\`, \`/v1/quorum/*\`), multi-tenant hibernation (\`--multi-tenant\`), WAL group commit, Prolly Merkle diff & anti-entropy gossip (\`--peer\`, \`/v1/prolly/diff\`, \`/v1/sync/prolly\`), \`--spill-threshold\`, bearer auth (\`--auth-token\`), reactive SSE \`/v1/watch\`, \`lion check\`, \`lion inspect\`, \`lion diff --derived\`, live-server Fold Map graph editor with Prolly diff/sync & schema inspector (\`lion repl\`), and \`lion worker\`.\n- \`@lionlang/typesafe-ai\` (v${versions.typesafeAi}): Bindings for TypeSafe AI's Jev judgment primitives (\`typesafe/noul\`, \`typesafe/choice\`, \`typesafe/score\`, \`typesafe/system-one\`).\n\n## Quick Start\n\n### TypeScript / Effect\n\n\`\`\`bash\nnpm install @lionlang/core effect\n# or: bun add @lionlang/core effect\n\`\`\`\n\n\`\`\`ts\nimport { Effect } from "effect";\nimport { run } from "@lionlang/core/evaluation/evaluate";\nimport { stdlib } from "@lionlang/core/modules";\n\nconst result = await Effect.runPromise(\n  run(["number/add", 1, 2], { ...stdlib, taxRate: 0.08 })\n);\n\`\`\`\n\n### CLI\n\n\`\`\`bash\nnpx @lionlang/cli -e '["number/add", 1, 2]'\nnpx @lionlang/cli check program.json\nnpx @lionlang/cli setup.json --database store.json\nnpx @lionlang/cli inspect store.json --derived\nnpx @lionlang/cli diff before.json after.json --derived\nnpx @lionlang/cli repl\nnpx @lionlang/cli worker > lion-worker.js\n\`\`\`\n\n## Agent Skills\n\nInstall Lion's official agent skills into Claude Code, Codex, Cursor, or any skills-compatible agent:\n\n\`\`\`bash\nnpx skills add andrueandersoncs/lion\n\`\`\`\n\n- **lion-research** (${REPO_URL}/tree/main/skills/lion-research): Turn deep research, due diligence, or incident timelines into a proof-building Lion logic model with verbatim source quotes, contradiction/restatement detection, exact solver bounds, and a self-contained interactive \`explorer.html\`.\n- **lion-reasoning** (${REPO_URL}/tree/main/skills/lion-reasoning): Content-hashed working memory for coding agents — tracks observations against file hashes, detects stale evidence and contradicted hypotheses across long debugging, auditing, or optimization sessions.\n\n## High-Leverage Use Cases\n\n1. **Dynamic App Config & Validation**: Store schemas, pricing rules, and validation lambdas in Postgres JSONB or Git. Validate user-authored rules with \`lion check\`, evaluate in-memory on Effect, and edit visually in Fold Map.\n2. **Verifiable Authorization & Business Policies**: Express RBAC/ReBAC and compliance rules in Datalog + lambdas. Get exact \`why\` explanations for every allow/deny, test changes with \`assuming\`, enforce \`invariant\`s, and formally prove universal properties with \`proof/prove\` + \`proof/valid?\`.\n3. **Knowledge Bases, Ontologies & Deep Research Artifacts**: Model entities, relations, and quoted claims. Run \`graph/pageRank\`, \`graph/shortestPath\`, \`graph/cycles\`, \`graph/dominators\`, and \`graph/influence\`; measure epistemic fragility with \`proof/sensitivity\`; save via \`snapshot\`; ship live browser artifacts with \`lion worker\`.\n4. **Safe Logic for AI Agents**: Have LLMs emit JSON Lion programs instead of raw JS/Python; verify with \`lion check\`; use \`proof/bounds\` and \`proof/prove\` for exact math/constraints; combine with \`@lionlang/typesafe-ai\` for hybrid neural-symbolic workflows.\n\n## Documentation\n\n${docSections}\n`;
};

export const renderLlmsFullTxt = (
  llmsTxt: string,
  docs: readonly LlmsDoc[]
): string => {
  const renderedDocs = docs.map((doc) => {
    const body = htmlToMarkdown(doc.rawBody, doc.examples, doc.uiMarkdown);
    return [
      "---",
      "",
      `## ${doc.title}`,
      "",
      `URL: ${SITE_URL}/docs.html#${doc.id}`,
      `Section: ${doc.kindTitle} (${doc.kindLabel})`,
      "",
      `> ${doc.summary}`,
      "",
      body,
    ].join("\n");
  });
  return `${llmsTxt.trimEnd()}\n\n${renderedDocs.join("\n\n")}\n`;
};

const LEADING_BLANK_LINES = /^\s*\n/;

const TRAILING_SPACE = /\s+$/;

const INDENT = /^ */;

const EXAMPLE_TAG = /<lion-example([^>]*)>([\s\S]*?)<\/lion-example>/g;

const UI_BLOCK_TAG = /<lion-ui-block\s*><\/lion-ui-block>/g;

const CODE_BLOCK_TAG = /<code-block([^>]*)>([\s\S]*?)<\/code-block>/g;

const LANG_ATTR = /lang="([^"]*)"/;
