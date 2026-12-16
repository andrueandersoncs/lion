// Inventory reconciliation only. The package equivalence check runs separately.
// The atlas's 40 section titles identify bundles of claims, not 40 endpoints.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { revision } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";

const read = (p) => readFileSync(p, "utf8");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const file = join(import.meta.dirname, "facets.json");
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" },
  });
function pinned(name, sha) {
  const bytes = read(`.lion/kernel-audit/${name}.json`);
  invariant.equal(digest(bytes), sha, name);
  return JSON.parse(bytes);
}
const { families, rev, regs } = pinned(
  "inventory",
  "af769448109ef3123f6bbc208b1050dc029646f7a13fc0cd8f4a91f203fd0580"
);
const rows = pinned(
  "rows",
  "18117e9ef9b2ac03b4dd4a3a45c11f24a974f3aa52d193428b7bd1de532399d5"
);
const old = pinned(
  "coverage",
  "5f6d4d26804336579c534ce45937c8078f9fa45ccbd6a9095a3891e5a5b61e14"
);
const sections = families.flatMap((f) =>
  f.sections.map((s) => ({ ...s, family: f.id }))
);
const ids = sections.map((s) => [s.family, s.title]);
invariant.deepEqual(
  ids,
  rows.filter((r) => r.area === "Atlas").map((r) => [r.source, r.name])
);
invariant.equal(new Set(ids.map((id) => JSON.stringify(id))).size, 40);
const root = "packages/core/src/";
const core = (name, ...anchors) => [`${root + name}.ts`, ...anchors];
const pkg = (name, ...anchors) => [
  `packages/${name.replace("/", "/src/")}.ts`,
  ...anchors,
];
const logic = (name, ...anchors) => core(`logic/${name}`, ...anchors);
const absentCore = (name) => `${root}logic/${name}.ts`;
const absentCli = (name) => `packages/cli/src/${name}.ts`;

// Assign a primary scope, then keep every exception and secondary boundary.
// Anchor lists are reviewed choices. A symbol match never verifies the prose.
const plan = [
  [
    "Functional Core",
    "core",
    [
      core("evaluation/compiled", "compile"),
      core("evaluation/evaluate", "run"),
      core("evaluation/base-forms/array", "compileArray"),
      core("evaluation/special-forms/lambda", "compileLambda"),
      core("evaluation/meta-eval", "metaEval"),
    ],
    "The nine functional heads and ordinary application have distinct dispatch. The public list has 31 forms.",
  ],
  [
    "Scheme / Racket",
    "core",
    [
      core("modules/lib/continuations", "shift", "reset"),
      core("modules/func", "module"),
    ],
    "One-shot continuations and application use the inherited runtime. Foreign callbacks require the same host.",
  ],
  [
    "Universal Exact",
    "core",
    [
      core("numbers/exact", "Exact"),
      core("numbers/calendar-kernel", "civilFromDays"),
      core("modules/quantity", "module"),
      core("evaluation/reading", "readJson", "writeJson"),
    ],
    "Exact arithmetic inherits its input conversions and limits.",
  ],
  [
    "Standard Library",
    "core",
    [
      core("modules/index", "stdlib", "safeStdlib", "pureStdlib"),
      core("evaluation/sandbox", "ExecutionMeter"),
      core("evaluation/profile", "profileRun"),
      core("evaluation/wire", "encodeWireDag"),
    ],
    "210 callables in 16 namespaces. Nine exclusions from safeStdlib. pureStdlib is internal.",
  ],
  [
    "Universal Schemas",
    "core",
    [logic("fit", "fits"), core("modules/schema", "module")],
    "Checks, diagnostics and bindings remain different observations.",
  ],
  [
    "Recursive Schemas",
    "core",
    [
      logic("inclusion", "includes"),
      logic("listing", "candidatesOf"),
      core("evaluation/special-forms/lambda", "blameLambda"),
      core("evaluation/contract-elision-kernel", "shouldElideSite"),
      core("services/checking", "LionCheckingService"),
    ],
    "No general decidability claim for recursive or dependent schemas.",
  ],
  [
    "JSON Schema",
    "core",
    [
      logic(
        "json-schema",
        "toJsonSchema",
        "databaseToJsonSchema",
        "lionProgramJsonSchema"
      ),
      pkg("cli/runtime-commands", "schemaCommand"),
    ],
    "The CLI is a fixed client. Generated grammars cannot guarantee the behavior of an external decoder.",
  ],
  [
    "19 Logic",
    "core",
    [
      core("evaluation/special-forms/logic", "evaluateFact"),
      logic("weights", "deriveRows"),
      logic("strata", "hasRecursiveNegation"),
      logic("model", "Model"),
    ],
    "The title is not the current grammar. Check the registered forms and options.",
  ],
  [
    "Aggregates,",
    "core",
    [
      core("modules/aggregate", "module"),
      logic("magic", "rewriteQueries"),
      logic("explain", "whyGoal"),
      logic("range-index", "extractRangeBounds"),
      logic("btree-index", "SortedColumnIndex"),
      logic("wcoj-join", "genericJoinMatches"),
      logic("database", "explainFact"),
      logic("verify", "certifyMergeAci"),
    ],
    "21 aggregate callables. Preservation gives no complexity bound or new convergence guarantee.",
  ],
  [
    "12 First-Class",
    "core",
    [
      core("modules/graph", "module"),
      logic("ontology", "discoverForeignKeys", "searchOntology"),
      logic("secondary-index", "createInvertedTextIndex"),
    ],
    "12 graph functions and ontology queries. The text index scores token overlap. No db/search or ossie route in the audited registries. No evidence for the advertised fused ranking.",
    [absentCore("fts"), absentCore("search-index"), absentCli("ossie")],
  ],
  [
    "Time-Travel",
    "core",
    [
      core("modules/db", "module"),
      logic("datomic", "viewDatabaseAsOf"),
      logic("pull", "pullFromDatabase"),
      logic("pull-kernel", "shouldRecursePull"),
      logic("database", "exciseDatabase"),
    ],
    "15 db callables. An excision operation cannot establish physical erasure on an external store.",
  ],
  [
    "Runnable Snapshots",
    "core",
    [
      logic("snapshot-write", "saveDatabase"),
      logic("watch", "watchQuery"),
      logic("reconcile", "reconcileUntilIdle"),
      logic("database", "listenDatabase"),
      logic("datomic", "createQueryStatsObserver"),
    ],
    "The query.stats option uses createQueryStatsObserver. No separate queryDatabaseWithStats binding is assumed. Delivery requires a fixed environment.",
  ],
  [
    "Trusted Proof",
    "core",
    [
      logic("proof", "verifyProof", "KINDED_PROOF_VERIFIERS"),
      core("modules/proof", "PROVE_MODE_HANDLERS"),
    ],
    "27 kind keys include the rejecting finite-exhaustion key. Rules use proof/prove. No correctness claim for the kernel.",
  ],
  [
    "Automated Induction",
    "core",
    [logic("induction", "proveByInduction"), logic("verify", "proveLaws")],
    "Induction and laws have implementations. No registered calc, simp or transport tactic or rewrite certificate route.",
    [absentCore("calc"), absentCore("simp"), absentCore("transport")],
  ],
  [
    "Graduated Verification",
    "core",
    [
      logic(
        "verify",
        "verifyFunction",
        "createReleaseCertificate",
        "verifyReleaseCertificate"
      ),
      logic("envelope", "createProofEnvelope", "verifyProofEnvelope"),
      logic("proof", "sensitivityGoal"),
    ],
    "The release verifier is separate from proof-kind dispatch. No check-certificate command or proof/transport binding. Signing depends on host keys.",
  ],
  [
    "Native CDCL",
    "core",
    [logic("sat", "solveSat", "checkRupCertificate")],
    "Use sat mode. A checker and its solver can share a bug.",
  ],
  [
    "Native Lazy",
    "core",
    [
      logic("smt", "solveSmt"),
      logic("smt-theories", "checkAdtAxiomCertificate"),
      logic("euf", "EGraph"),
      logic("sos-kernel", "checkSosCertificate"),
    ],
    "Use smt mode. Theory fragments, limits and incomplete answers remain inherited.",
  ],
  [
    "Exact Symbolic",
    "core",
    [
      logic("solver", "linearBoundsOf", "ratioBoundsOf", "quadraticBoundsOf"),
      logic("polynomial", "polyAdd"),
      logic("symbolic", "formulaOf"),
    ],
    "Preserve the actual bounds and optimization results, including failures to attain a bound.",
  ],
  [
    "Two-State",
    "core",
    [
      logic("bmc", "proveBoundedModelCheck", "proveInductiveInvariant"),
      logic("pdr", "runPdrStrengthening"),
    ],
    "Use bmc and invariant modes. Finite bounds are not unbounded safety guarantees.",
  ],
  [
    "LTL-to-",
    "core",
    [
      logic(
        "ltl",
        "expandTableau",
        "buildGbaAcceptSets",
        "findFairAcceptingScc"
      ),
      logic("temporal", "proveLiveness"),
      logic("symbolic-temporal", "proveSymbolicLiveness"),
    ],
    "expandTableau constructs the automaton. The historical buildGba label is not assumed to be an entry point.",
  ],
  [
    "Stuttering",
    "core",
    [
      logic("temporal", "proveRefinement"),
      logic("terms", "canonicalizeScalarsets"),
      logic("trace", "validateTrace"),
    ],
    "Use refines and trace modes. No proof/transport binding. A trace checks one execution.",
  ],
  [
    "Prolly Merkle",
    "core",
    [
      logic("prolly", "buildProllyTree", "syncProllyTrees"),
      logic("object-store", "ObjectStoreJournalStore"),
      pkg("store/storage", "SqliteObjectStore", "openObjectStoreFromSpec"),
      pkg("store/s3-object-store", "S3ObjectStore"),
    ],
    "Storage and S3 counterparts are external. No evidence for the claimed paged RelationSpine or durable behavior of a deployed adapter.",
    [absentCore("spine"), absentCli("storage"), absentCli("s3-object-store")],
  ],
  [
    "WAL Journal",
    "core",
    [
      logic("journal", "openJournal", "openReadReplica"),
      logic("calm", "extractMonotonicDelta", "proveCalm"),
      logic("calm-analysis", "analyzeCalm"),
    ],
    "Local journals and monotonic synchronization do not establish the advertised Raft service.",
    [absentCore("quorum")],
  ],
  [
    "Object-Store SPANN",
    "unsubstantiated",
    [
      logic("secondary-index", "createVectorIndex", "createInvertedTextIndex"),
      pkg("ui/search", "DEFAULT_BM25_K1"),
    ],
    "The core vector and text indexes and separate UI search cannot establish an object-store ANN and hybrid-ranking pipeline.",
    [absentCli("vector-ann")],
  ],
  [
    "Sandboxed HTTP",
    "client",
    [
      pkg("server/server", "startLionServer"),
      pkg("server/http-utils", "classifyLoopbackHttpAdmission"),
      pkg("server/client", "LionClient"),
      pkg("cli/mcp", "serveMcpStdio"),
      ["clients/python/lion_client/client.py", "class LionClient:"],
      ["packages/examples/cloudflare-do.ts", "LionTenantActor"],
    ],
    "Server package and five MCP tools. Loopback checks do not establish a fair tenant scheduler. No serve command or evidence for the claimed tenant host.",
    [absentCli("server"), absentCli("tenants"), absentCli("admission")],
  ],
  [
    "Self-Hosted",
    "client",
    [
      ["specs/lion-compiler.lion.json", "lion-compiler"],
      pkg("metrics/lion-compiler", "emitModuleRaw"),
      pkg("metrics/extract-ts", "verifyAndExtractSpec"),
      pkg("metrics/spec-grammar-rules", "INVALID_OPERATOR_HINTS"),
      ["packages/metrics/extract.ts", "isBootstrapTargetPath"],
    ],
    "The toolchain is a fixed client. 99 specs and 47 core targets. Neither self-hosting nor translator soundness follows from package identity.",
  ],
  [
    "Static Analysis",
    "core",
    [
      core("analysis/analyze", "analyze"),
      core("analysis/lint", "lintProgram"),
      core("analysis/autofix", "suggestFixes"),
    ],
    "15 lint outputs. A proposed edit need not preserve program meaning.",
  ],
  [
    "Typed-Hole",
    "client",
    [
      pkg("cli/index", "CLI_SUBCOMMAND_REGISTRY"),
      pkg("cli/holes-command", "holesCommand"),
      pkg("cli/fmt-command", "runFmtCli"),
    ],
    "holes, fmt and check exist. The larger advertised refactoring command suite is absent from the audited registry.",
    [absentCli("ast-commands")],
  ],
  [
    "Declarative UI",
    "client",
    [
      pkg("ui/bindings", "makeUiBindings"),
      pkg("ui/vdom", "patchDom"),
      pkg("ui/vdom-verify", "verifyDomVNode"),
      pkg("ui/browser-runtime", "createBrowserHostBridge"),
      pkg("ui/session", "createUiSession"),
    ],
    "50 UI bindings include the node predicate. Browser state and events belong to the client.",
  ],
  [
    "Formal UI/UX",
    "client",
    [
      pkg("ui/verify", "verifyUiUx"),
      pkg("ui/skills", "calibrateSkills"),
      pkg("ui/compile", "compileToReact"),
      pkg("ui/oracle", "verifyBrowserSnapshots"),
    ],
    "10 skills and library APIs. No ui command in the Lion CLI. No universal browser or quality guarantee.",
  ],
  [
    "Graph-as-Code Layout",
    "client",
    [
      pkg("ui/graph-layout-ops", "computeGroupRegions"),
      pkg("ui/artifact", "buildPublicArtifactHtml"),
      pkg("ui/static-viewer", "decodeFragmentBrowser"),
    ],
    "Layout and delivered artifacts depend on browser, fonts and geometry.",
  ],
  [
    "@lionlang/repl",
    "client",
    [
      pkg("repl/editor/semantic-graph-element", "LionSemanticGraphElement"),
      pkg("repl/editor/proof-inspector", "extractProofInspection"),
      pkg("repl/editor/moldable-inspector", "MOLDABLE_VIEW_REGISTRY"),
      pkg("repl/editor/graph-portals", "computePortalProjection"),
      pkg("repl/editor/use-live-server", "createLiveServerController"),
    ],
    "Inspector and server behavior depend on the same workers and remote state. No serve CLI route.",
  ],
  [
    "TypeSafe AI",
    "client",
    [
      pkg("typesafe-ai/index", "makeTypeSafeBindings"),
      pkg("typesafe-ai/shadow-proxy", "createShadowSystemOneProxy"),
      pkg("typesafe-ai/shadow-kernel", "meetsGraduationGate"),
    ],
    "Model replies and audit phase must be held fixed.",
  ],
  [
    "Code-Attached",
    "unsubstantiated",
    [pkg("cli/ingest", "ingestCsvText", "ingestInMemory")],
    "Structured row ingestion does not establish the prose citation workflow.",
    [absentCli("citation-ingest")],
  ],
  [
    "Diátaxis",
    "governance",
    [
      ["packages/site-runtime/build-docs.ts", "loadDocsModel"],
      pkg("site-runtime/docs-model", "loadDocsModel"),
      pkg("site-runtime/render-blog", "renderBlogFiles"),
      pkg("site-runtime/llms-txt", "renderLlmsTxt"),
    ],
    "Publishing and accuracy of rendered documentation are external obligations.",
  ],
  [
    "3 Formal",
    "governance",
    ["lion-arch", "lion-reasoning", "lion-research"].map((name) => [
      `skills/${name}/SKILL.md`,
      `name: ${name}`,
    ]),
    "Skills describe workflows. Two skill texts changed since the audit.",
  ],
  [
    "Quality Proofs",
    "governance",
    [
      pkg("metrics/quality", "measureQuality"),
      pkg("metrics/mutation", "mutated"),
      ["packages/metrics/scoreboard.ts", "runMetricsCli"],
    ],
    "Metrics, timing and suite results need their own inputs and fresh executions.",
  ],
  [
    "Declarative Policy",
    "governance",
    [
      pkg("metrics/policy", "evaluateRepoPolicy"),
      pkg("metrics/release", "computePublishWaves"),
      ["policy/repo-invariants.json", "workspace_pkg"],
    ],
    "20 policy names are distinct from extension counts. No authority to publish follows.",
  ],
  [
    "Formal Verification &",
    "client",
    [
      "verified-escrow-protocol",
      "verified-ui-ux-studio",
      "consensus-liveness-refinement",
    ].map((n) => [`packages/examples/${n}.json`, "proof/prove"]),
    "Examples are fixed programs. Model assumptions and deployment claims receive no extra proof.",
  ],
  [
    "Graph-as-Code,",
    "client",
    [
      ["packages/examples/cloudflare-do.ts", "LionTenantActor"],
      ["packages/examples/engineering-dev-graph.json", "impacts"],
    ],
    "Graph demos and an edge host require their own data and external effects.",
  ],
];

const count = (xs) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(xs, (x) => x)).map(([k, v]) => [k, v.length])
  );
const registry = Object.groupBy(rows, (r) => r.area);
const has = (area, name) => registry[area].some((r) => r.name === name);
const counterparts = {
  "packages/cli/src/server.ts": "packages/server/src/server.ts",
  "packages/cli/src/storage.ts": "packages/store/src/storage.ts",
  "packages/cli/src/s3-object-store.ts":
    "packages/store/src/s3-object-store.ts",
};
const inventoryPath = "packages/examples/capability-atlas.json";
function tree(commit) {
  return new Map(
    git("ls-tree", "-rtz", commit)
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const [metadata, path] = line.split("\t");
        return [path, metadata.split(" ")[2]];
      })
  );
}
function declarations(path, code) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  invariant.equal(source.parseDiagnostics.length, 0, path);
  const names = new Map();
  for (const stmt of source.statements) {
    const members = ts.isVariableStatement(stmt)
      ? stmt.declarationList.declarations
      : [stmt];
    for (const item of members) {
      if (!(item.name && ts.isIdentifier(item.name))) {
        continue;
      }
      const tag =
        ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)
          ? "type"
          : "declaration";
      names.set(item.name.text, tag);
    }
  }
  return names;
}

function compareFiles(graph) {
  const before = tree(rev);
  const current = tree(revision);
  const sources = {};
  const modules = new Map();
  const inspect = (path) => {
    if (modules.has(path)) {
      return modules.get(path);
    }
    const pair = [before.get(path), current.get(path)];
    invariant(pair.every(Boolean), path);
    if (path.startsWith(root)) {
      invariant(
        Object.hasOwn(graph, path.slice("packages/core/".length)),
        path
      );
    }
    const bytes = readFileSync(path);
    const oid = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    invariant.equal(oid, pair[1], path);
    const text = bytes.toString();
    const earlier = pair[0] === pair[1] ? text : git("show", `${rev}:${path}`);
    if (path.endsWith(".ts")) {
      invariant.equal(pair[0], pair[1], path);
    }
    const names = path.endsWith(".ts") ? declarations(path, text) : new Map();
    const data = { text, earlier, names };
    sources[path] = pair;
    modules.set(path, data);
    return data;
  };
  const citations = families.flatMap((f) =>
    f.paths.map(([p, exists]) => {
      const path = p.replace(/\/$/, "");
      invariant.equal(before.has(path), exists, path);
      invariant.equal(current.has(path), exists, path);
      if (!exists) {
        return [
          f.id,
          p,
          Object.hasOwn(counterparts, p) ? "counterpart" : "missing",
        ];
      }
      if (p.endsWith("/")) {
        invariant.equal(before.get(path), current.get(path));
        invariant(
          Object.keys(graph).some(
            (k) =>
              p.startsWith(root) &&
              k.startsWith(p.slice("packages/core/".length))
          )
        );
        sources[p] = [before.get(path), current.get(path)];
      } else {
        inspect(p);
      }
      return [f.id, p, p.startsWith(root) ? "core" : "outside"];
    })
  );
  invariant.deepEqual(
    citations
      .filter((c) => ["missing", "counterpart"].includes(c[2]))
      .map((c) => c[1]),
    old.unresolvedAtlasPaths
  );
  const atlas = JSON.parse(inspect(inventoryPath).text)
    .filter((r) => r[0] === "fact")
    .flatMap((r) => r.slice(1))
    .filter((r) => r[0] === "cap_family");
  invariant.equal(sources[inventoryPath][0], sources[inventoryPath][1]);
  invariant.deepEqual(
    atlas.map((r) => [r[1], r[12][1], r[13][1]]),
    families.map((f) => [f.id, f.paths.map((x) => x[0]), f.sections])
  );
  return { citations, sources, inspect };
}

function route(symbol, paths, inspect) {
  if (symbol.startsWith("lion ")) {
    const command = symbol.slice(5);
    return [has("Commands", command) ? "Commands" : "no command", command];
  }
  for (const area of ["Forms", "Library", "UI bindings", "TypeSafe"]) {
    if (has(area, symbol)) {
      return [area, symbol];
    }
  }
  if (symbol.startsWith("proof/")) {
    const name = symbol.slice(6);
    return has("Proof modes", name)
      ? ["proof/prove mode", name]
      : ["no library binding", symbol];
  }
  for (const [path] of paths) {
    const { names } = inspect(path);
    if (names.has(symbol)) {
      return [names.get(symbol), path];
    }
  }
  if (symbol.startsWith("bun run ")) {
    const { text, earlier } = inspect("package.json");
    const script = symbol.split(" ")[2];
    const cmd = JSON.parse(text).scripts[script];
    invariant(cmd);
    invariant.equal(cmd, JSON.parse(earlier).scripts[script]);
    return ["script", cmd];
  }
  if (symbol.endsWith(".ts")) {
    const path = `packages/metrics/${symbol}`;
    inspect(path);
    return ["file", path];
  }
  if (symbol.startsWith("skills/")) {
    const path = `${symbol}/SKILL.md`;
    invariant(paths.some(([p]) => p === path));
    return ["workflow", path];
  }
  const example = `${symbol}.json`;
  if (has("Examples", example) || symbol === "hypergraph-schedule") {
    const path = `packages/examples/${example}`;
    inspect(path);
    return ["file", path];
  }
  const labels = {
    "lion-compiler.lion.json": "specs/lion-compiler.lion.json",
    "spec-grammar-rules": "packages/metrics/src/spec-grammar-rules.ts",
    lion_client: "clients/python/lion_client/client.py",
    "<lion-semantic-graph>":
      "packages/repl/src/editor/semantic-graph-element.ts",
  };
  if (Object.hasOwn(labels, symbol)) {
    invariant(paths.some(([p]) => p === labels[symbol]));
    return ["source", labels[symbol]];
  }
  invariant(
    !registry["JS exports"].some((r) => r.name.endsWith(` / ${symbol}`)),
    `public name needs a source anchor: ${symbol}`
  );
  const related = {
    queryDatabaseWithStats: "createQueryStatsObserver",
    buildGba: "expandTableau",
  };
  if (Object.hasOwn(related, symbol)) {
    const name = related[symbol];
    const hits = paths.filter(([path]) => inspect(path).names.has(name));
    invariant.equal(hits.length, 1, symbol);
    return ["related", `${hits[0][0]}#${name}`];
  }
  return ["unmatched", null];
}

function reconcile(
  section,
  [prefix, scope, paths, limit, missing = []],
  inspect
) {
  const { title, family, symbols } = section;
  invariant(title.startsWith(prefix), prefix);
  invariant.equal(sections.filter((s) => s.title.startsWith(prefix)).length, 1);
  for (const path of missing) {
    invariant(
      families
        .find((f) => f.id === family)
        .paths.some(([p, ok]) => !ok && path === p),
      path
    );
    if (Object.hasOwn(counterparts, path)) {
      invariant(paths.some(([p]) => p === counterparts[path]));
    }
  }
  const anchors = paths.map(([path, ...names]) => {
    invariant(names.length);
    const data = inspect(path);
    for (const name of names) {
      if (
        path.endsWith(".ts") &&
        ![
          "packages/site-runtime/build-docs.ts",
          "packages/metrics/scoreboard.ts",
        ].includes(path)
      ) {
        invariant(data.names.has(name), `${path}#${name}`);
      } else {
        invariant(
          data.text.includes(name) && data.earlier.includes(name),
          `${path}#${name}`
        );
      }
    }
    return [path, ...names];
  });
  const resolved = symbols.map((s) => [s, ...route(s, paths, inspect)]);
  return { family, title, scope, anchors, missing, symbols: resolved, limit };
}

function census() {
  // Re-enumerate the live, built package registries and the CLI inventory.
  // closure.mjs compares every area with the pinned rows before returning.
  const live = JSON.parse(
    execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, "../parity/closure.mjs")],
      { encoding: "utf8" }
    )
  );
  invariant.equal(live.inventory.rows, rows.length);
  invariant.equal(live.rejected, 8);
  invariant.equal(live.inventory.exclusions, regs.unsafe.length);
  invariant.deepEqual(
    regs.functions.toSorted(),
    registry.Library.map((r) => r.name).sort()
  );
  const namespaces = count(regs.functions.map((n) => n.split("/")[0]));
  invariant.equal(Object.keys(namespaces).length, 16);
  invariant.deepEqual(
    [namespaces.graph, namespaces.aggregate, namespaces.db],
    [12, 21, 15]
  );
  const absent = {
    Library: ["db/search", "proof/calc", "proof/simp", "proof/transport"],
    Commands: [
      "ossie",
      "serve",
      "ui",
      "view",
      "edit",
      "rename",
      "move",
      "done",
      "abort",
      "find",
      "refs",
      "merge-file",
      "verify",
      "check-certificate",
      "doc",
    ],
    "Certificate keys": [
      "calc",
      "rewrite",
      "rewrite-eq",
      "transport",
      "lion-release-certificate",
    ],
    "JS exports": [
      "core / pureStdlib",
      "core / ObjectStoreVectorIndex",
      "core / QuorumNode",
      "core / LsmSpine",
    ],
  };
  const present = {
    Options: ["query.stats"],
    Commands: ["ingest", "holes", "fmt", "check", "schema", "mcp"],
    "Certificate keys": ["finite-exhaustion"],
    "JS exports": [
      "core / createInvertedTextIndex",
      "core / createVectorIndex",
      "core / verifyReleaseCertificate",
      "server / startLionServer",
      "store / SqliteObjectStore",
      "store / S3ObjectStore",
    ],
  };
  for (const [ok, groups] of [
    [true, present],
    [false, absent],
  ]) {
    for (const [area, names] of Object.entries(groups)) {
      for (const name of names) {
        invariant.equal(has(area, name), ok, `${area} ${name}`);
      }
    }
  }
  return {
    graph: live.scope.digest,
    inventory: live.inventory,
    areas: old.areas,
    namespaces,
    present,
    absent,
  };
}

function check(saved, expected) {
  invariant.deepEqual(
    saved.sections.map((s) => [s.family, s.title]),
    ids
  );
  for (const [i, entry] of saved.sections.entries()) {
    invariant.deepEqual(entry, expected.sections[i], entry.title);
  }
  invariant.deepEqual(
    saved,
    expected,
    "authority, registry or revision changed"
  );
}
function controls(data) {
  const { sections: entries } = data;
  const replace = (i, patch) => ({
    ...data,
    sections: entries.with(i, { ...entries[i], ...patch }),
  });
  const faults = [
    { ...data, sections: entries.slice(1) },
    { ...data, sections: entries.with(0, entries[1]) },
    replace(1, { family: entries[9].family }),
    replace(2, { anchors: entries[0].anchors }),
    replace(23, { scope: "core" }),
    replace(13, { missing: [] }),
    replace(15, { symbols: [] }),
    { ...data, revisions: [rev, rev] },
    {
      ...data,
      sources: { ...data.sources, [inventoryPath]: ["stale", "stale"] },
    },
  ];
  for (const fault of faults) {
    invariant.throws(() => check(fault, data), invariant.AssertionError);
  }
  return faults.length;
}

export function atlas(write = false) {
  const registries = census();
  const { graph } = closure(resolve("packages/core"), true);
  const { citations, sources, inspect } = compareFiles(graph);
  invariant.equal(plan.length, sections.length);
  const evidence = sections.map((s, i) => reconcile(s, plan[i], inspect));
  for (const [family, path, status] of citations) {
    if (status !== "outside" && status !== "core") {
      continue;
    }
    invariant(
      evidence.some(
        (s) =>
          s.family === family &&
          s.anchors.some(([p]) =>
            path.endsWith("/") ? p.startsWith(path) : p === path
          )
      ),
      path
    );
  }
  invariant.deepEqual(
    evidence.flatMap((e) => e.missing).sort(),
    old.unresolvedAtlasPaths.toSorted()
  );
  const allSymbols = evidence.flatMap((r) => r.symbols);
  invariant.equal(allSymbols.length, 237);
  invariant.deepEqual(
    ids.map((_, i) => evidence[i].symbols.map((s) => s[0])),
    sections.map((s) => s.symbols)
  );
  const summary = {
    sections: evidence.length,
    primary: count(evidence.map((s) => s.scope)),
    symbols: allSymbols.length,
    routes: count(allSymbols.map((s) => s[1])),
    citations: count(citations.map((c) => c[2])),
    distinctCitations: new Set(citations.map((c) => c[1])).size,
    inspected: Object.keys(sources).length,
    changed: Object.keys(sources).filter(
      (k) => sources[k][0] !== sources[k][1]
    ),
  };
  const data = {
    revisions: [rev, revision],
    summary,
    interpretation: [
      "Each family and title is an exact historical identity. Primary scope describes the principal executable component. A section may include multiple boundaries and unsupported claims.",
      "Core behavior is inherited only under the separate checked package equality and the same context. Client software, examples and host services must be fixed. Governance includes documentation, skills, metrics and release processes outside language parity.",
      "Unsubstantiated identifies an advertised workflow without a matching audited endpoint. Its anchors identify related, narrower implementations. Neither a missing path nor an unmatched name proves impossibility.",
      "Sources map paths to Git object IDs in revision order. Each section lists checked source anchors and the routes of all atlas symbols. Declarations can be private. Type and source labels imply no public binding. Registry matches use the frozen audit and current built inventory.",
      "Symbol tuples give the advertised label, route and matching name or source. Related identifies a nearby declaration without asserting semantic equivalence. Unmatched means no exact match in the selected anchors or audited public names. Script matches identify the root command only.",
      "Counterparts provide similar functionality in other packages. They do not certify historical semantics. No evidence of correctness, safety, performance, deployment or new derivation is awarded here.",
    ],
    registries,
    citations,
    counterparts,
    sources,
    sections: evidence,
  };
  const bytes = `${JSON.stringify(data, null, 2)}\n`;
  const rejected = controls(data);
  if (write) {
    writeFileSync(file, bytes);
  }
  const saved = read(file);
  check(JSON.parse(saved), data);
  invariant(saved === bytes);
  return { ...summary, rejected, sha256: digest(bytes) };
}
if (import.meta.main) {
  console.log(JSON.stringify(atlas(process.argv.includes("--write"))));
}
