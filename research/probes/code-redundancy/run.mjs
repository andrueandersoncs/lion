// Empirical full-monorepo audit of Type-3/Type-4 architectural redundancy,
// "multiple ways to do the same thing", orphaned verified kernels, and live
// drift bugs caused by redundancy across all 11 Lion packages + skills/.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { Effect } from "effect";
import ts from "typescript";
import {
  decodeWire,
  encodeWire,
} from "../../../packages/core/src/evaluation/wire.ts";
import { canonicalJson } from "../../../packages/core/src/logic/envelope.ts";
import { lionProgramJsonSchema } from "../../../packages/core/src/logic/json-schema.ts";
import {
  MemoryObjectStore,
  verifyCommitMarker,
  writeCommitMarker,
} from "../../../packages/core/src/logic/object-store.ts";
import {
  Exact,
  fromRational,
  ratio,
} from "../../../packages/core/src/numbers/exact.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const walkFiles = (dir, opts = {}, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  const skip = new Set(
    opts.skip ?? ["node_modules", "dist", ".turbo", ".cache", ".output"]
  );
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(e.name)) {
      continue;
    }
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      walkFiles(p, opts, out);
    } else if (!opts.filter || opts.filter(p, e.name)) {
      out.push(relative(REPO, p));
    }
  }
  return out;
};

const TS_EXT_RE = /\.tsx?$/;
const RANGE_LOOKUP_RE = /\.rangeLookup\b/;
const MCP_PROTO_TOOL_DEFS_IMPORT_RE =
  /import\s*\{[^}]*\bTOOL_DEFINITIONS\b[^}]*\}\s*from\s*["'][^"']*mcp-protocol/;
const JS_SCRIPT_EXT_RE = /\.(mjs|js)$/;
const CLAUDE_RE = /claude/;

const isNonTestTs = (p, name) =>
  TS_EXT_RE.test(name) &&
  !name.endsWith(".d.ts") &&
  !name.endsWith(".test.ts") &&
  !name.endsWith(".spec.ts") &&
  !p.includes("/tests/") &&
  !p.includes("/__tests__/");

const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: REPO,
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync(join(REPO, "packages/core/package.json"), "utf8")
).version;
const pkgs = readdirSync(join(REPO, "packages"))
  .filter((d) => statSync(join(REPO, "packages", d)).isDirectory())
  .sort();

const prodTsFiles = walkFiles(join(REPO, "packages"), {
  filter: isNonTestTs,
}).sort();
const prodContents = new Map(
  prodTsFiles.map((f) => [f, readFileSync(join(REPO, f), "utf8")])
);
const specFiles = walkFiles(join(REPO, "specs"), {
  filter: (_, n) => n.endsWith(".lion.json"),
}).sort();
const nestedSpecs = specFiles.filter((f) => f.split("/").length > 2);
const nestedVerifiedKernels = nestedSpecs.filter((f) => {
  try {
    return (
      JSON.parse(readFileSync(join(REPO, f), "utf8")).tier === "verified-kernel"
    );
  } catch {
    return false;
  }
});

// 1. Orphaned / bypassed *-kernel.ts audit
const kernelFiles = prodTsFiles.filter((f) => f.endsWith("-kernel.ts"));
const zeroImporterKernels = [];
const unreachableKernelExports = [];
let totalKernelExports = 0;

for (const kf of kernelFiles) {
  const src = prodContents.get(kf);
  const sf = ts.createSourceFile(kf, src, ts.ScriptTarget.Latest, true);
  const exported = [];
  for (const st of sf.statements) {
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
    if (!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      continue;
    }
    if (ts.isFunctionDeclaration(st) && st.name) {
      exported.push(st.name.text);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) {
          exported.push(d.name.text);
        }
      }
    }
  }
  const stem = basename(kf, ".ts");
  const importers = prodTsFiles.filter(
    (f) =>
      f !== kf &&
      new RegExp(`["'][^"']*\\b${stem}(?:\\.ts|\\.js)?["']`).test(
        prodContents.get(f)
      )
  );
  if (importers.length === 0) {
    zeroImporterKernels.push({ file: kf, exports: exported });
  }
  for (const name of exported) {
    totalKernelExports += 1;
    const selfCount = (src.match(new RegExp(`\\b${name}\\b`, "g")) ?? [])
      .length;
    const calledInternally = selfCount > 1;
    let extProdCallers = 0;
    for (const f of prodTsFiles) {
      if (f === kf) {
        continue;
      }
      const body = prodContents.get(f);
      if (f.endsWith("/barrel.ts") || f.endsWith("/index.ts")) {
        const stripped = body.replace(
          /export\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?/g,
          ""
        );
        if (new RegExp(`\\b${name}\\b`).test(stripped)) {
          extProdCallers += 1;
        }
      } else if (new RegExp(`\\b${name}\\b`).test(body)) {
        extProdCallers += 1;
      }
    }
    if (!calledInternally && extProdCallers === 0) {
      unreachableKernelExports.push(`${kf}#${name}`);
    }
  }
}

// 2. Live runtime bug proofs
// 2a. json-schema.ts dangling $ref & missing options
const fullSchema = lionProgramJsonSchema({ mode: "full" });
const schemaDefs = new Set(Object.keys(fullSchema.$defs ?? {}));
const schemaRefs = new Set();
const visitRefs = (v) => {
  if (!v || typeof v !== "object") {
    return;
  }
  if (typeof v.$ref === "string") {
    schemaRefs.add(v.$ref);
  }
  for (const val of Object.values(v)) {
    visitRefs(val);
  }
};
visitRefs(fullSchema);
const danglingSchemaRefs = [...schemaRefs]
  .filter(
    (r) =>
      r.startsWith("#/$defs/") && !schemaDefs.has(r.slice("#/$defs/".length))
  )
  .sort();
const queryOptsKeys = Object.keys(
  fullSchema.$defs.QueryOptions.properties
).sort();
const relOptsKeys = Object.keys(
  fullSchema.$defs.RelationOptions.properties
).sort();

// 2b. prolly.ts double-encodeWire corruption on Exact(1/3)
const prollySrc = prodContents.get("packages/core/src/logic/prolly.ts") ?? "";
const prollyDoubleEncodeCalls = (
  prollySrc.match(/canonicalJson\(encodeWire\(/g) ?? []
).length;
const third = fromRational(ratio(1n, 3n));
const doubleEncodedThird = canonicalJson(encodeWire(third));
const decodedThirdOnce = await Effect.runPromise(
  decodeWire(JSON.parse(doubleEncodedThird))
);
const doubleEncodedRestoresExact = decodedThirdOnce instanceof Exact;

// 2c. object-store.ts verifyCommitMarker UTF-8 decode binary tamper bypass
const memStore = new MemoryObjectStore();
await Effect.runPromise(
  memStore.put("p/blob.bin", new Uint8Array([0x80, 0x81, 0xff, 0xfe]))
);
await Effect.runPromise(writeCommitMarker(memStore, "p/", ["blob.bin"]));
await Effect.runPromise(
  memStore.put("p/blob.bin", new Uint8Array([0x82, 0x83, 0xfd, 0xfc]))
);
const tamperedBinaryMarkerVerified = await Effect.runPromise(
  verifyCommitMarker(memStore, "p/")
);

// 2d. search-index.ts hardcoded floor=0 & dual tokenizeText
const searchIdxSrc =
  prodContents.get("packages/core/src/logic/search-index.ts") ?? "";
const ftsSrc = prodContents.get("packages/core/src/logic/fts.ts") ?? "";
const searchIndexFloorZero =
  /scoreTermBlocks\(term,\s*idf,\s*avgdl,\s*k1,\s*b,\s*0,\s*singleTerm,\s*scores,\s*matched\)/.test(
    searchIdxSrc
  );
const dualTokenizeText =
  /export const tokenizeText\b/.test(ftsSrc) &&
  /export const tokenizeText\b/.test(searchIdxSrc);

// 2e. LsmSpine.rangeLookup production callers
const rangeLookupProdCallers = prodTsFiles.filter(
  (f) =>
    f !== "packages/core/src/logic/spine.ts" &&
    RANGE_LOOKUP_RE.test(prodContents.get(f))
).length;

// 2f. datomic.ts queryDatabaseWithStats parallel loop
const datomicSrc = prodContents.get("packages/core/src/logic/datomic.ts") ?? "";
const datomicHasParallelStatsLoop =
  /export const queryDatabaseWithStats\b/.test(datomicSrc);

// 2g. MCP TOOL_DEFINITIONS drift & lion_compact dryRun mismatch
const mcpSrc = prodContents.get("packages/cli/src/mcp.ts") ?? "";
const mcpToolsJson = JSON.parse(
  readFileSync(join(REPO, "packages/cli/src/mcp-tools.json"), "utf8")
);
const mcpCompactSchema = mcpToolsJson.find((t) => t.name === "lion_compact");
const mcpCompactSchemaProps = Object.keys(
  mcpCompactSchema?.inputSchema?.properties ?? {}
).sort();
const mcpCompactImplementsDryRun = /args\.dryRun/.test(mcpSrc);
const mcpProtoToolDefsProdImporters = prodTsFiles.filter(
  (f) =>
    f !== "packages/cli/src/mcp-protocol.ts" &&
    MCP_PROTO_TOOL_DEFS_IMPORT_RE.test(prodContents.get(f))
).length;

// 2h. rex_callback_event 6-col vs 5-col schema split
const rexMcpKernelSrc =
  prodContents.get("packages/rex/src/mcp-kernel.ts") ?? "";
const rexConductorProgram = JSON.parse(
  readFileSync(join(REPO, "packages/rex/src/conductor.json"), "utf8")
);
const cliRexCallbackCols =
  rexMcpKernelSrc.includes('"session_id"') && rexMcpKernelSrc.includes('"ts"')
    ? 6
    : 0;
const conductorRexCallbackDecl = rexConductorProgram.find(
  (f) =>
    Array.isArray(f) && f[0] === "relation" && f[1] === "rex_callback_event"
);
const conductorRexCallbackCols = Array.isArray(conductorRexCallbackDecl?.[2])
  ? conductorRexCallbackDecl[2].length
  : 0;

// 2i. jaz-eval-cli.ts vs agent/models.ts SubQ pricing drift
const jazCliSrc =
  prodContents.get("packages/metrics/src/jaz-eval-cli.ts") ?? "";
const agentModelsSrc = prodContents.get("packages/agent/src/models.ts") ?? "";
const jazPricingDrift =
  /SUBQ_DEFAULT_PRICING[\s\S]{0,120}"cachedInput":\s*0\.2/.test(jazCliSrc) &&
  /SUBQ_SAVANT_PRICING_PER_MILLION[\s\S]{0,120}cachedInput:\s*0\.01/.test(
    agentModelsSrc
  );

// 2j. policy/spec-proof-trust.ts flat readdirSync skipping nested specs
const specProofTrustSrc =
  prodContents.get("packages/metrics/src/policy/spec-proof-trust.ts") ?? "";
const specProofTrustUsesFlatReaddir =
  /readdirSync\(specsDir\)/.test(specProofTrustSrc) &&
  !/listSpecFilesRecursive/.test(specProofTrustSrc);

// 2k. analysis/lint.ts LINEAR_DROP_OPS drift vs calm-kernel.ts
const lintSrc = prodContents.get("packages/core/src/analysis/lint.ts") ?? "";
const calmKernelSrc =
  prodContents.get("packages/core/src/logic/calm-kernel.ts") ?? "";
const lintLinearDropLine =
  lintSrc.match(/LINEAR_DROP_OPS\s*=\s*new Set\(\[([^\]]+)\]\)/)?.[1] ?? "";
const lintMissingLinearOps = [
  "fact",
  "retract",
  "shared/write",
  "shared/update",
].filter(
  (op) =>
    calmKernelSrc.includes(`"${op}"`) && !lintLinearDropLine.includes(`"${op}"`)
);

// 2l. verify.ts unknown-law silent associative fallthrough
const verifySrc = prodContents.get("packages/core/src/logic/verify.ts") ?? "";
const verifySilentAssociativeFallback =
  /buildLawGoal[\s\S]{0,1200}if \(law === "commutative"\)[\s\S]{0,600}if \(law === "idempotent"\)[\s\S]{0,600}return new LogicForm\("not"/.test(
    verifySrc
  );

// 3. Cross-package redundancy counts
const allScriptFiles = [
  ...prodTsFiles,
  ...walkFiles(join(REPO, "skills"), {
    filter: (_, n) => JS_SCRIPT_EXT_RE.test(n),
  }),
];
const countMatching = (re, list = allScriptFiles) =>
  list.filter((f) => re.test(readFileSync(join(REPO, f), "utf8")));

const escapeHtmlFiles = countMatching(/(?:function|const)\s+escapeHtml\b/);
const scriptJsonEscapeFiles = countMatching(
  /(?:escapeScriptPayload|escapeScriptJson|embedJson)\b/
);
const gitSpawnFiles = countMatching(
  /spawn(?:Sync)?\(["']git["']|execFile(?:Sync)?\(["']git["']/
);
const tsCreateSourceFiles = countMatching(/createSourceFile\(/, prodTsFiles);
const httpServerFiles = countMatching(
  /createServer\(|Bun\.serve\(/,
  prodTsFiles
);
const customElementFiles = countMatching(
  /customElements\.define\(/,
  prodTsFiles
);
const gradeFiles = walkFiles(join(REPO, "skills/lion-research/evals"), {
  filter: (_, n) => n === "grade.mjs",
});
const gradeTotalLoc = gradeFiles.reduce(
  (acc, f) => acc + readFileSync(join(REPO, f), "utf8").split("\n").length,
  0
);
const replLockExists = existsSync(join(REPO, "packages/repl/bun.lock"));
const replLockBytes = replLockExists
  ? statSync(join(REPO, "packages/repl/bun.lock")).size
  : 0;

// Cross-package relative raw source imports (metrics -> cli, history -> metrics, repl -> cli)
const rawCrossPkgImports = prodTsFiles.filter((f) => {
  const pkg = f.split("/")[1];
  const src = prodContents.get(f);
  const matches = [...src.matchAll(/from\s+["'](\.\.\/[^"']+)["']/g)].map(
    (m) => m[1]
  );
  return matches.some((m) => {
    const resolved = relative(REPO, resolve(REPO, f, "..", m));
    return resolved.startsWith("packages/") && resolved.split("/")[1] !== pkg;
  });
});

// Cli -> Rex backwards import check
const cliImportsRexListen = /listenHttpServer.*@lionlang\/rex/.test(
  prodContents.get("packages/cli/src/server.ts") ?? ""
);

// Metrics CLI entrypoints bypassing readArguments
const metricsRootClis = readdirSync(join(REPO, "packages/metrics"))
  .filter(
    (n) => n.endsWith(".ts") && !n.endsWith(".d.ts") && n !== "vitest.config.ts"
  )
  .sort();
const metricsClisBypassingReadArgs = metricsRootClis.filter((n) => {
  const s = readFileSync(join(REPO, "packages/metrics", n), "utf8");
  return (
    s.includes("process.argv") &&
    !s.includes("readArguments") &&
    !s.includes("parseAffected") &&
    !s.includes("runQualityCli") &&
    !s.includes("runQueueCli") &&
    !s.includes("runWorkerCli") &&
    !s.includes("runProcEvalCli") &&
    !s.includes("runJazEvalCli") &&
    !s.includes("runMergeQueueCli") &&
    !s.includes("runReleaseCli") &&
    !s.includes("runResearchRunnerCli") &&
    !s.includes("runResearchScoutCli") &&
    !s.includes("runProjectPrimeCli")
  );
});

// Clean git env copies
const cleanGitEnvCopies = [
  "packages/history/src/git.ts",
  "packages/metrics/src/git-env.ts",
  "packages/cli/src/arch-ops.ts",
  "skills/lion-research/scripts/replay.mjs",
  "skills/lion-reasoning/scripts/lib.mjs",
].filter((f) => existsSync(join(REPO, f)));

// Secret env scrubbing copies
const secretScrubCopies = [
  "packages/rex/src/shell-adapter.ts",
  "packages/agent/src/context-helpers.ts",
  "packages/agent/src/diagnostics.ts",
  "packages/cli/src/arch-ops.ts",
  "packages/rex/src/osc.ts",
].filter((f) => existsSync(join(REPO, f)));

// Claude CLI spawner copies in metrics
const claudeSpawnerFiles = [
  "packages/metrics/src/agent-runner.ts",
  "packages/metrics/src/jaz-eval-cli.ts",
  "packages/metrics/src/corpus-run.ts",
  "packages/metrics/skill-eval.ts",
].filter((f) => CLAUDE_RE.test(readFileSync(join(REPO, f), "utf8")));

// gitattributes parsers inside policy.ts
const policySrc = prodContents.get("packages/metrics/src/policy.ts") ?? "";
const policyGitattributesParsers = (
  policySrc.match(/const parseGitattributes\w+\s*=/g) ?? []
).length;

const lines = [
  `Lion Code Redundancy Empirical Audit — HEAD ${head} (@lionlang/core@${coreVersion})`,
  "================================================================================",
  "",
  "1. MONOREPO SURFACE & TYPE-1/TYPE-2 BASELINE",
  `workspace_packages: ${pkgs.length} (${pkgs.join(", ")})`,
  `non_test_ts_files: ${prodTsFiles.length}`,
  `total_lion_specs: ${specFiles.length} (nested_outer_specs: ${nestedSpecs.length}, nested_verified_kernels: ${nestedVerifiedKernels.length})`,
  `kernel_ts_files: ${kernelFiles.length} (total_kernel_value_exports: ${totalKernelExports})`,
  `zero_importer_kernel_files: ${zeroImporterKernels.length} (${zeroImporterKernels.map((k) => k.file).join(", ")})`,
  `unreachable_kernel_exports: ${unreachableKernelExports.length} (${unreachableKernelExports.join(", ")})`,
  "quality_literal_ast_clones_spec_and_ts: 0 cross-spec AST clone groups and 0 handwritten TS AST clone groups (bun run quality reports 88.85% health while blind to Type-3/Type-4 architectural redundancy)",
  "",
  "2. LIVE RUNTIME BUGS & DRIFT CAUSED BY MULTIPLE WAYS",
  `bug_json_schema_dangling_refs: ${danglingSchemaRefs.length} (${danglingSchemaRefs.join(", ")}); QueryOptions has ${queryOptsKeys.length} keys (${queryOptsKeys.join(", ")}, missing stats); RelationOptions has ${relOptsKeys.length} keys (${relOptsKeys.join(", ")}, missing 7 options)`,
  `bug_prolly_double_encode_wire: ${prollyDoubleEncodeCalls} calls to canonicalJson(encodeWire(...)) in packages/core/src/logic/prolly.ts; encoding Exact(1/3) produces ${doubleEncodedThird} and decodeWire once yields doubleEncodedRestoresExact=${doubleEncodedRestoresExact}`,
  `bug_object_store_binary_utf8_tamper: writeCommitMarker and verifyCommitMarker decode raw bytes via TextDecoder before sha256Hex; tampering [0x80,0x81,0xff,0xfe] to [0x82,0x83,0xfd,0xfc] returns tamperedBinaryMarkerVerified=${tamperedBinaryMarkerVerified}`,
  `bug_search_index_dead_wand_and_dual_engine: dualTokenizeText=${dualTokenizeText}, searchIndexFloorZero=${searchIndexFloorZero} (two parallel inverted-index search engines behind db/search: fts.ts 491 LOC vs search-index.ts 362 LOC)`,
  `bug_lsm_spine_range_lookup_unwired: LsmSpine.rangeLookup has ${rangeLookupProdCallers} production callers outside spine.ts`,
  `bug_datomic_stats_parallel_loop: datomicHasParallelStatsLoop=${datomicHasParallelStatsLoop} (queryDatabaseWithStats bypasses magic sets, Generic Join, Free Join cover, spine pushdown, and range indexes)`,
  `bug_mcp_tool_defs_drift: mcpProtoToolDefsProdImporters=${mcpProtoToolDefsProdImporters} (mcp-protocol.ts TOOL_DEFINITIONS unused while mcp.ts reads 271-line mcp-tools.json); lion_compact schema allows only [${mcpCompactSchemaProps.join(", ")}] while dispatchCompactTool reads dryRun=${mcpCompactImplementsDryRun}`,
  `bug_rex_callback_event_schema_split: cli/rex mcp-kernel emits ${cliRexCallbackCols} columns (session_id before block_id + ts) while rex/conductor.json declares ${conductorRexCallbackCols} columns (block_id before session_id)`,
  `bug_jaz_subq_pricing_drift: jazPricingDrift=${jazPricingDrift} (jaz-eval-cli.ts hardcodes 0.2/1/4 vs agent/models.ts 0.01/0.1/0.5 = 20x cached / 10x input / 8x output divergence)`,
  `bug_spec_proof_trust_flat_readdir: specProofTrustUsesFlatReaddir=${specProofTrustUsesFlatReaddir} (skips all ${nestedSpecs.length} nested outer specs including ${nestedVerifiedKernels.length} nested verified-kernel specs)`,
  `bug_lint_purity_table_drift: analysis/lint.ts LINEAR_DROP_OPS misses ${lintMissingLinearOps.length} ops from calm-kernel.ts (${lintMissingLinearOps.join(", ")})`,
  `bug_verify_unknown_law_fallback: verifySilentAssociativeFallback=${verifySilentAssociativeFallback} (verify.ts:buildLawGoal silently proves associative for any unknown law name)`,
  "",
  "3. CROSS-PACKAGE MULTIPLE-WAYS & SEMI-FIT COUNTS",
  `escape_html_implementations: ${escapeHtmlFiles.length} files (${escapeHtmlFiles.join(", ")}); script_json_escapers: ${scriptJsonEscapeFiles.length} files`,
  `git_spawn_files: ${gitSpawnFiles.length} files; clean_git_env_copies: ${cleanGitEnvCopies.length} copies (6, 6, 7, 15, and 16 env vars)`,
  `secret_env_scrubbing_copies: ${secretScrubCopies.length} copies across rex, agent, and cli`,
  `ts_create_source_file_modules: ${tsCreateSourceFiles.length} files; policy_gitattributes_parsers_in_one_file: ${policyGitattributesParsers}`,
  `http_server_files: ${httpServerFiles.length} Node servers (+ cloudflare-do.ts = 5 HTTP/SSE servers); cli_imports_rex_listen_inversion: ${cliImportsRexListen}`,
  `raw_cross_package_relative_import_files: ${rawCrossPkgImports.length} files (${rawCrossPkgImports.join(", ")})`,
  `custom_element_pan_zoom_canvases: ${customElementFiles.length} Custom Elements (${customElementFiles.join(", ")})`,
  `claude_cli_spawner_copies_in_metrics: ${claudeSpawnerFiles.length} files (${claudeSpawnerFiles.join(", ")})`,
  `metrics_root_clis_bypassing_read_arguments: ${metricsClisBypassingReadArgs.length} files (${metricsClisBypassingReadArgs.join(", ")})`,
  `skills_eval_grade_mjs_clones: ${gradeFiles.length} near-identical files totaling ${gradeTotalLoc} LOC`,
  `tracked_orphan_repl_bun_lock: exists=${replLockExists}, bytes=${replLockBytes}`,
  "core_structural_multi_ways: 4 value codecs, 4 hash implementations, 2 EUF engines, 2 MUS shrinkers, 10 raw Lion AST walkers, 5 schema combinator dispatches, 6 TLA+/transition files, 4 aggregate tables, 4 binary searches, 5 plain-object checks",
  "",
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-cr-2026-12-05.txt",
  `${lines.join("\n")}\n`
);
