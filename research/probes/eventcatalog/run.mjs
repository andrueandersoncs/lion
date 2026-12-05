import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();

const corePkg = JSON.parse(
  readFileSync(resolve(root, "packages/core/package.json"), "utf8")
);
const cliBin = resolve(root, "packages/cli/dist/bin.mjs");

const runLion = (program) => {
  const out = execFileSync("bun", [cliBin, "-e", JSON.stringify(program)], {
    cwd: root,
    encoding: "utf8",
  });
  return JSON.parse(out);
};

// 1. Semantic schema compatibility via @lionlang/core schema/includes?
const schemaCompatProgram = [
  "begin",
  [
    "schema",
    "OldOpen",
    ["schema/open", { orderId: "value/string?", amount: "value/integer?" }],
  ],
  [
    "schema",
    "NewOpenAddReq",
    [
      "schema/open",
      {
        orderId: "value/string?",
        amount: "value/integer?",
        currency: "value/string?",
      },
    ],
  ],
  ["schema", "NewOpenRemReq", ["schema/open", { orderId: "value/string?" }]],
  ["schema", "ClosedOld", { orderId: "value/string?" }],
  ["schema", "ClosedNew", { orderId: "value/string?", note: "value/string?" }],
  ["schema", "StatusOld", ["schema/anyOf", "open", "paid"]],
  ["schema", "StatusNew", ["schema/anyOf", "open", "paid", "refunded"]],
  [
    "schema",
    "QtyOld",
    [
      "schema/allOf",
      "value/integer?",
      ["lambda", ["x"], ["number/greaterThanOrEqualTo", "x", 1]],
    ],
  ],
  [
    "schema",
    "QtyTight",
    [
      "schema/allOf",
      "value/integer?",
      ["lambda", ["x"], ["number/greaterThanOrEqualTo", "x", 10]],
    ],
  ],
  {
    open_add_req_backward: ["schema/includes?", "OldOpen", "NewOpenAddReq"],
    open_add_req_forward: ["schema/includes?", "NewOpenAddReq", "OldOpen"],
    open_rem_req_backward: ["schema/includes?", "OldOpen", "NewOpenRemReq"],
    open_rem_req_forward: ["schema/includes?", "NewOpenRemReq", "OldOpen"],
    closed_add_backward: ["schema/includes?", "ClosedOld", "ClosedNew"],
    closed_add_forward: ["schema/includes?", "ClosedNew", "ClosedOld"],
    enum_widen_backward: ["schema/includes?", "StatusOld", "StatusNew"],
    enum_widen_forward: ["schema/includes?", "StatusNew", "StatusOld"],
    range_tighten_backward: ["schema/includes?", "QtyOld", "QtyTight"],
    range_tighten_forward: ["schema/includes?", "QtyTight", "QtyOld"],
  },
];
const schemaCompat = runLion(schemaCompatProgram);
const expectedCompat = {
  open_add_req_backward: false,
  open_add_req_forward: true,
  open_rem_req_backward: true,
  open_rem_req_forward: false,
  closed_add_backward: false,
  closed_add_forward: false,
  enum_widen_backward: true,
  enum_widen_forward: false,
  range_tighten_backward: false,
  range_tighten_forward: true,
};
const compatMatches = Object.keys(expectedCompat).filter(
  (k) => schemaCompat[k] === expectedCompat[k]
).length;

// 2. Architecture model (.lion/model.json), arch-ops.ts, db-diff-ops.ts, policy invariants
const archModel = JSON.parse(
  readFileSync(resolve(root, ".lion/model.json"), "utf8")
);
const archFacts = archModel
  .filter((f) => Array.isArray(f) && f[0] === "fact")
  .flatMap((f) => f.slice(1));
const archNodes = archFacts.filter((a) => a[0] === "node").length;
const archEdges = archFacts.filter((a) => a[0] === "edge").length;
const archGroups = archFacts.filter((a) => a[0] === "group").length;
const archForbidden = archFacts.filter((a) => a[0] === "forbidden_edge").length;

const policyInvariants = readdirSync(resolve(root, "policy/invariants")).filter(
  (f) => f.endsWith(".json")
);
const archOpsSrc = readFileSync(
  resolve(root, "packages/cli/src/arch-ops.ts"),
  "utf8"
);
const dbDiffSrc = readFileSync(
  resolve(root, "packages/cli/src/db-diff-ops.ts"),
  "utf8"
);
const hasVerifyAnchors = archOpsSrc.includes(
  "export const verifyAnchorsInRepo"
);
const hasPrDiffReport = archOpsSrc.includes(
  "export const renderMarkdownPrDiffReport"
);
const hasArchBlastRadius =
  archOpsSrc.includes("schema_breaking_change") ||
  dbDiffSrc.includes("schema_breaking_change") ||
  archOpsSrc.includes("message_removed") ||
  dbDiffSrc.includes("message_removed");

// 3. Docs-model ontology vs MDX
const docsModelSchema = readFileSync(
  resolve(root, "docs-model/schema.json"),
  "utf8"
);
const countExtInDir = (dir, ext) => {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      count += countExtInDir(full, ext);
    } else if (entry.name.endsWith(ext)) {
      count += 1;
    }
  }
  return count;
};
const docsPagesCount = countExtInDir(
  resolve(root, "docs-model/pages"),
  ".json"
);
const docsBlogs = readdirSync(resolve(root, "docs-model/blog")).filter((f) =>
  f.endsWith(".json")
);
const docsRepo = readdirSync(resolve(root, "docs-model/repo")).filter((f) =>
  f.endsWith(".json")
);
const docsModelMdxCount = countExtInDir(resolve(root, "docs-model"), ".mdx");

// 4. Contract-spec discovery & ingestion (AsyncAPI, OpenAPI, JSON Schema, Avro)
const ingestSrc = readFileSync(
  resolve(root, "packages/cli/src/ingest.ts"),
  "utf8"
);
const ossieSrc = readFileSync(
  resolve(root, "packages/cli/src/ossie.ts"),
  "utf8"
);
const combinedIngest = `${ingestSrc}\n${ossieSrc}`;
const supportsAsyncApi = /asyncapi/i.test(combinedIngest);
const supportsOpenApi = /openapi/i.test(combinedIngest);
const supportsAvro = /\bavro\b|\.avsc/i.test(combinedIngest);
const supportsJsonSchemaIngest = /json-schema|jsonSchemaIngest|\$schema/i.test(
  combinedIngest
);
const contractSpecImportersSupported = [
  supportsAsyncApi,
  supportsOpenApi,
  supportsAvro,
  supportsJsonSchemaIngest,
].filter(Boolean).length;

// 5. MCP server capabilities (tools, strict args, compact JSON, resources/list, ui:// apps, subgraph scoping)
const mcpTools = JSON.parse(
  readFileSync(resolve(root, "packages/cli/src/mcp-tools.json"), "utf8")
);
const mcpStrictTools = mcpTools.filter(
  (t) => t.inputSchema?.additionalProperties === false
).length;
const mcpSrc = readFileSync(resolve(root, "packages/cli/src/mcp.ts"), "utf8");
const mcpCompactJson =
  mcpSrc.includes("JSON.stringify(encoded)") &&
  !mcpSrc.includes("JSON.stringify(encoded, null, 2)");
const mcpHasResourcesList = mcpSrc.includes('case "resources/list"');
const mcpHasResourcesRead = mcpSrc.includes('case "resources/read"');
const mcpHasUiAppResource = mcpSrc.includes("ui://");
const mcpHasSubgraphScope =
  mcpSrc.includes("db/filter") || mcpSrc.includes("scopeDomain");

// 6. @lionlang/ui architecture graph, zero-movement diff, artifacts, progressive detail zoom & team swimlanes
const uiArtifactSrc = readFileSync(
  resolve(root, "packages/ui/src/artifact.ts"),
  "utf8"
);
const uiGraphOpsSrc = readFileSync(
  resolve(root, "packages/ui/src/graph-layout-ops.ts"),
  "utf8"
);
const uiStaticViewerSrc = readFileSync(
  resolve(root, "packages/ui/src/static-viewer.ts"),
  "utf8"
);
const uiHasArtifactHtml = uiArtifactSrc.includes("buildPublicArtifactHtml");
const uiHasUnionDiff = uiGraphOpsSrc.includes("unionGraphForDiff");
const uiHasGroupRegions = uiGraphOpsSrc.includes("computeGroupRegions");
const uiHasThreeLevelDetailZoom =
  (uiGraphOpsSrc.includes('"overview"') &&
    uiGraphOpsSrc.includes('"services"') &&
    uiGraphOpsSrc.includes('"full"')) ||
  (uiStaticViewerSrc.includes('"overview"') &&
    uiStaticViewerSrc.includes('"services"') &&
    uiStaticViewerSrc.includes('"full"'));
const uiHasTeamFlowSwimlanes =
  uiGraphOpsSrc.includes("swimlane") || uiStaticViewerSrc.includes("swimlane");

// 7. Core dependencies & licensing
const coreDeps = {
  ...(corePkg.dependencies ?? {}),
  ...(corePkg.devDependencies ?? {}),
};
const coreHasBslOrAstroOrJiti = Boolean(
  coreDeps["@eventcatalog/core"] ||
    coreDeps.astro ||
    coreDeps["@xyflow/react"] ||
    coreDeps.jiti
);

// 8. Empirical comparison of EventCatalog's own duplicated schema-compatibility rule tables
const ecBreakingRulesSrc = readFileSync(
  resolve(root, "research/sources/even-breaking-rules-src.txt"),
  "utf8"
);
const ecDiffRulesSrc = readFileSync(
  resolve(root, "research/sources/even-diff-rules.txt"),
  "utf8"
);
const extractRuleSet = (strategy) => {
  const m = ecBreakingRulesSrc.match(
    new RegExp(`${strategy}:\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`)
  );
  if (!m) {
    return "";
  }
  return m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .sort()
    .join("|");
};
const ecStrategies = ["BACKWARD", "FORWARD", "FULL"];
const ecUniqueRuleSets = new Set(ecStrategies.map(extractRuleSet)).size;
const ecDiffPolarityCount = [
  "WIDENS",
  "NARROWS",
  "INCOMPATIBLE",
  "SAFE",
].filter((name) => ecDiffRulesSrc.includes(`const ${name} =`)).length;

const lines = [
  `Lion EventCatalog Host Audit (commit ${commit}, @lionlang/core ${corePkg.version})`,
  "---",
  `[core-schema-compat] @lionlang/core schema/includes? matched ${compatMatches} of 10 formal directional schema-compatibility checks (BACKWARD = Old <= New, FORWARD = New <= Old).`,
  `[core-schema-compat] open_add_req: backward=${schemaCompat.open_add_req_backward} forward=${schemaCompat.open_add_req_forward}; open_rem_req: backward=${schemaCompat.open_rem_req_backward} forward=${schemaCompat.open_rem_req_forward}; closed_add: backward=${schemaCompat.closed_add_backward} forward=${schemaCompat.closed_add_forward}; enum_widen: backward=${schemaCompat.enum_widen_backward} forward=${schemaCompat.enum_widen_forward}; range_tighten: backward=${schemaCompat.range_tighten_backward} forward=${schemaCompat.range_tighten_forward}.`,
  `[arch-model] .lion/model.json models ${archNodes} workspace nodes, ${archEdges} observed dependency edges, ${archGroups} architectural groups, and ${archForbidden} forbidden_edge layer rules; policy/invariants holds ${policyInvariants.length} modular declarative Datalog policy invariants.`,
  `[arch-diff] packages/cli/src/arch-ops.ts exports verifyAnchorsInRepo=${hasVerifyAnchors} and renderMarkdownPrDiffReport=${hasPrDiffReport}; baseline-graph message blast-radius classifier (schema_breaking_change / message_removed / producer_removed / consumer_removed) present=${hasArchBlastRadius}.`,
  `[docs-model] docs-model/ holds ${docsPagesCount} page JSON files, ${docsBlogs.length} blog JSON files, ${docsRepo.length} repo JSON files, and ${docsModelMdxCount} .mdx files; docs-model/schema.json enforces DiataxisQuadrant=${docsModelSchema.includes("DiataxisQuadrant")} and BlockKind=${docsModelSchema.includes("BlockKind")}.`,
  `[cli-ingest] packages/cli/src/ingest.ts and ossie.ts support ${contractSpecImportersSupported} of 4 contract-specification importers (asyncapi=${supportsAsyncApi}, openapi=${supportsOpenApi}, avro=${supportsAvro}, json_schema=${supportsJsonSchemaIngest}).`,
  `[cli-mcp] packages/cli/src/mcp-tools.json declares ${mcpTools.length} MCP tools with ${mcpStrictTools} enforcing additionalProperties: false; mcp.ts uses compact JSON serialization=${mcpCompactJson}, resources/list=${mcpHasResourcesList}, resources/read=${mcpHasResourcesRead}, ui:// MCP App views=${mcpHasUiAppResource}, and db/filter domain/system subgraph scoping=${mcpHasSubgraphScope}.`,
  `[ui-graph] packages/ui/src/ exports buildPublicArtifactHtml=${uiHasArtifactHtml}, unionGraphForDiff=${uiHasUnionDiff}, and computeGroupRegions=${uiHasGroupRegions}; 3-level progressive architecture detail zoom (overview/services/full) present=${uiHasThreeLevelDetailZoom}; domain/team flow swimlanes present=${uiHasTeamFlowSwimlanes}.`,
  `[license-core] @lionlang/core package.json license is ${corePkg.license}; core depends on @eventcatalog/core, astro, @xyflow/react, or jiti=${coreHasBslOrAstroOrJiti}.`,
  `[ec-compat-audit] @eventcatalog/breaking-changes declares ${ecStrategies.length} non-NONE strategies (BACKWARD, FORWARD, FULL) with ${ecUniqueRuleSets} unique rule set; @eventcatalog/diff declares ${ecDiffPolarityCount} asymmetric rule polarity classes (WIDENS, NARROWS, INCOMPATIBLE, SAFE).`,
];

console.log(lines.join("\n"));
