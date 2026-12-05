import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { join, relative, resolve } from "node:path";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");

const gitOut = (args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? "",
    },
  }).trim();

const commit = gitOut(["rev-parse", "--short", "HEAD"]);
const coreVersion = JSON.parse(
  readFileSync(resolve(root, "packages/core/package.json"), "utf8")
).version;

const walkFiles = (dir, pred, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (
      ent.name === "node_modules" ||
      ent.name === "dist" ||
      ent.name === ".git" ||
      ent.name === ".turbo"
    ) {
      continue;
    }
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, pred, out);
    } else if (ent.isFile() && pred(full, ent.name)) {
      out.push(full);
    }
  }
  return out;
};

// 1. Agent hooks & CLI hook infrastructure audit
const claudeSettingsPath = resolve(root, ".claude/settings.json");
const claudeSettings = existsSync(claudeSettingsPath)
  ? JSON.parse(readFileSync(claudeSettingsPath, "utf8"))
  : {};
const claudeHookEvents = Object.keys(claudeSettings.hooks ?? {}).sort();
const hasCodexHooks = existsSync(resolve(root, ".codex/hooks.json"));
const hasAntigravityHooks = existsSync(resolve(root, ".agents/hooks.json"));
const cliIndexSrc = readFileSync(
  resolve(root, "packages/cli/src/index.ts"),
  "utf8"
);
const cliHasHookCommand =
  /\bhookCommand\b|\bhooksCommand\b|Command\.make\(["']hooks?["']/.test(
    cliIndexSrc
  );
const cliFiles = walkFiles(resolve(root, "packages/cli/src"), (_, n) =>
  n.endsWith(".ts")
);
const metricsFiles = walkFiles(resolve(root, "packages/metrics/src"), (_, n) =>
  n.endsWith(".ts")
);
const HOOK_PIPELINE_RE =
  /HookContributor|createHookRunner|hook-said|SubagentStop/;
const hasComposableHookPipeline = [...cliFiles, ...metricsFiles].some((f) =>
  HOOK_PIPELINE_RE.test(readFileSync(f, "utf8"))
);

// 2. Mirrors / write-time advice / git-mined migration arrows / component boundaries
const qualityAnalysisSrc = readFileSync(
  resolve(root, "packages/metrics/src/quality-analysis.ts"),
  "utf8"
);
const qualityHasHandListDetector =
  /handList|hand_list|surprisal|RARITY_MIN|advice\.json/i.test(
    qualityAnalysisSrc
  );
const qualityHasMigrationArrows =
  /migrationArrow|migration_arrow|MIN_DIRECTIONALITY/i.test(qualityAnalysisSrc);
const qualityHasGravityWellsOrSplitClusters =
  /gravityWell|splitCluster|detectSplitClusters|GRAVITY_WELL_FAN_IN/i.test(
    qualityAnalysisSrc
  );
const hasAdviceSnapshot = existsSync(resolve(root, ".lion/advice.json"));

// Scan Lion's own non-test TS files for concrete repeated 3+ string-literal arrays (ignoring tests & generated fixtures)
const prodTsFiles = walkFiles(
  resolve(root, "packages"),
  (full, n) =>
    n.endsWith(".ts") &&
    !n.endsWith(".d.ts") &&
    !n.endsWith(".test.ts") &&
    !full.includes("/tests/") &&
    !full.includes("/e2e/")
);
const arrayLiteralByKey = new Map();
const ARRAY_RE =
  /\[\s*(?:"[^"\\\n]{2,40}"\s*,\s*){2,}"[^"\\\n]{2,40}"\s*,?\s*\]/g;
const STR_RE = /"([^"\\\n]{2,40})"/g;
const GENERIC_WORDS = new Set([
  "string",
  "number",
  "boolean",
  "object",
  "array",
  "null",
  "true",
  "false",
  "src",
  "dist",
  "utf8",
  "json",
  "GET",
  "POST",
  "OPTIONS",
  "PUT",
  "DELETE",
  "HEAD",
]);
for (const abs of prodTsFiles) {
  const rel = relative(root, abs).replaceAll("\\", "/");
  const txt = readFileSync(abs, "utf8");
  for (const m of txt.matchAll(ARRAY_RE)) {
    const items = [...m[0].matchAll(STR_RE)].map((x) => x[1]);
    const uniq = [...new Set(items)].sort();
    if (uniq.length < 3 || uniq.every((s) => GENERIC_WORDS.has(s))) {
      continue;
    }
    const key = JSON.stringify(uniq);
    if (!arrayLiteralByKey.has(key)) {
      arrayLiteralByKey.set(key, new Set());
    }
    arrayLiteralByKey.get(key).add(rel);
  }
}
const repeatedStringArraysCrossFile = [...arrayLiteralByKey.entries()]
  .filter(([, files]) => files.size >= 2)
  .map(([key, files]) => ({
    members: JSON.parse(key),
    files: [...files].sort(),
  }))
  .sort(
    (a, b) =>
      b.files.length - a.files.length ||
      a.members[0].localeCompare(b.members[0])
  );
const repeatedNonVarStringArrays = repeatedStringArraysCrossFile.filter(
  (x) => !x.members.some((m) => m.startsWith("?"))
);

// 2b. Live intra-package component SCC cycle & non-index gravity-well scan on Lion HEAD
const { analyzeTypeScriptCorpus } = await import(
  resolve(root, "packages/metrics/src/quality-analysis.ts")
);
const { listNonTestPackageTs } = await import(
  resolve(root, "packages/metrics/src/quality-inventory.ts")
);
const { countCyclicImportFiles } = await import(
  resolve(root, "packages/metrics/src/policy/quality-ratchet.ts")
);
const nonTestPkgTs = listNonTestPackageTs(root);
const tsCorpus = analyzeTypeScriptCorpus(root, nonTestPkgTs);
const fileLevelCyclicFiles = countCyclicImportFiles(
  nonTestPkgTs,
  tsCorpus.importEdges
);
const compOf = (rel) => {
  const parts = rel.split("/");
  if (parts[0] === "packages" && parts[2] === "src") {
    return parts.length >= 5 ? `${parts[1]}/${parts[3]}` : `${parts[1]}/(root)`;
  }
  return `${parts[1]}/(top)`;
};
const compAdj = new Map();
const extCallersByFile = new Map();
for (const [u, v] of tsCorpus.importEdges) {
  const cu = compOf(u);
  const cv = compOf(v);
  if (cu !== cv) {
    if (!compAdj.has(cu)) {
      compAdj.set(cu, new Set());
    }
    compAdj.get(cu).add(cv);
    if (!extCallersByFile.has(v)) {
      extCallersByFile.set(v, new Set());
    }
    extCallersByFile.get(v).add(cu);
  }
}
let sccIdx = 0;
const sccIndex = new Map();
const sccLow = new Map();
const sccOnStack = new Set();
const sccStack = [];
const compSccs = [];
const allComps = new Set([...compAdj.keys()]);
for (const vs of compAdj.values()) {
  for (const v of vs) {
    allComps.add(v);
  }
}
const tarjan = (v) => {
  sccIndex.set(v, sccIdx);
  sccLow.set(v, sccIdx);
  sccIdx += 1;
  sccStack.push(v);
  sccOnStack.add(v);
  for (const w of [...(compAdj.get(v) ?? [])].sort()) {
    if (!sccIndex.has(w)) {
      tarjan(w);
      sccLow.set(v, Math.min(sccLow.get(v), sccLow.get(w)));
    } else if (sccOnStack.has(w)) {
      sccLow.set(v, Math.min(sccLow.get(v), sccIndex.get(w)));
    }
  }
  if (sccLow.get(v) === sccIndex.get(v)) {
    const comp = [];
    while (sccStack.length > 0) {
      const w = sccStack.pop();
      sccOnStack.delete(w);
      comp.push(w);
      if (w === v) {
        break;
      }
    }
    if (comp.length >= 2) {
      compSccs.push(comp.sort());
    }
  }
};
for (const v of [...allComps].sort()) {
  if (!sccIndex.has(v)) {
    tarjan(v);
  }
}
const lionGravityWells = [...extCallersByFile.entries()]
  .filter(([f, callers]) => callers.size >= 3 && !f.endsWith("/index.ts"))
  .map(([file, callers]) => ({ file, count: callers.size }))
  .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));

// 3. Living arch (.lion/) & specs & policy invariants & mutable ceilings across all policy modules
const dotLionFiles = walkFiles(resolve(root, ".lion"), () => true);
const dotLionBytes = dotLionFiles.reduce((acc, f) => acc + statSync(f).size, 0);
const dotLionModel = JSON.parse(
  readFileSync(resolve(root, ".lion/model.json"), "utf8")
);
const dotLionFacts = dotLionModel
  .filter((x) => Array.isArray(x) && x[0] === "fact")
  .flatMap((x) => x.slice(1));
const dotLionNodes = dotLionFacts.filter(
  (f) => Array.isArray(f) && f[0] === "node"
).length;
const dotLionEdges = dotLionFacts.filter(
  (f) => Array.isArray(f) && f[0] === "edge"
).length;
const dotLionForbidden = dotLionFacts.filter(
  (f) => Array.isArray(f) && f[0] === "forbidden_edge"
).length;
const dotLionHasExposes = dotLionFacts.some(
  (f) => Array.isArray(f) && (f[0] === "exposes" || f[0] === "exposed_file")
);

const specFiles = walkFiles(resolve(root, "specs"), (_, n) =>
  n.endsWith(".lion.json")
);
const coreProdTs = prodTsFiles.filter((f) =>
  relative(root, f).startsWith("packages/core/src/")
);
const coreSpecGenerated = coreProdTs.filter((f) =>
  readFileSync(f, "utf8").startsWith("// Generated from specs/")
);
const policyInvariantFiles = walkFiles(
  resolve(root, "policy/invariants"),
  (_, n) => n.endsWith(".json")
);
const ratchetSrc = readFileSync(
  resolve(root, "packages/metrics/src/policy/quality-ratchet.ts"),
  "utf8"
);
const ratchetCeilings = [
  ...ratchetSrc.matchAll(
    /export const ([A-Z0-9_]+_CEILING)\s*:\s*number\s*=\s*(\d+)/g
  ),
].map((m) => `${m[1]}=${m[2]}`);
const outerBoundaryInv = JSON.parse(
  readFileSync(
    resolve(root, "policy/invariants/outer-host-boundary.json"),
    "utf8"
  )
);
const outerBoundaryRatchetFacts = outerBoundaryInv
  .filter((x) => Array.isArray(x) && x[0] === "fact")
  .flatMap((x) => x.slice(1))
  .filter(
    (f) =>
      Array.isArray(f) &&
      [
        "package_pure_ceiling",
        "package_host_ceiling",
        "package_generated_floor",
        "package_host_loc_ceiling",
      ].includes(f[0])
  );
const policyModularitySrc = readFileSync(
  resolve(root, "packages/metrics/src/policy/policy-modularity.ts"),
  "utf8"
);
const policyModularityCeilings = [
  ...policyModularitySrc.matchAll(
    /export const ([A-Z0-9_]+_CEILING)\s*=\s*(\d+)/g
  ),
].map((m) => `${m[1]}=${m[2]}`);
const { LEGACY_TOOLING_FILE_CEILINGS } = await import(
  resolve(root, "packages/metrics/src/policy/tooling-file-size-ceiling.ts")
);
const legacyToolingFileCeilingsCount = Object.keys(
  LEGACY_TOOLING_FILE_CEILINGS
).length;
const totalMutablePolicyCeilings =
  ratchetCeilings.length +
  outerBoundaryRatchetFacts.length +
  policyModularityCeilings.length +
  legacyToolingFileCeilingsCount;
const SHRINK_BASELINE_RE =
  /boundaries-baseline|invariant_floor|invariantFloor|demote.*decision/i;
const hasShrinkOnlyBaseline = [...policyInvariantFiles, ...metricsFiles].some(
  (f) => SHRINK_BASELINE_RE.test(readFileSync(f, "utf8"))
);
const hasLivingArchReflexionPolicy = existsSync(
  resolve(root, "packages/metrics/src/policy/living-arch-and-hook-hygiene.ts")
);
const hasSpecProofTrustPolicy = existsSync(
  resolve(root, "packages/metrics/src/policy/spec-proof-trust.ts")
);

// 4. Vocabulary / lexicon & reach / mutation / proof engine audit
const vocabSrc = readFileSync(
  resolve(root, "packages/metrics/src/vocabulary.ts"),
  "utf8"
);
const vocabHasRejectedNames = /rejected|renderCompactWithin|lastNamed/i.test(
  vocabSrc
);
const reachHealthSrc = readFileSync(
  resolve(root, "packages/metrics/src/reach-health.ts"),
  "utf8"
);
const hasUnreachedMassAndReadTraceCalibration =
  /unreachedMass|readTrace|calibrateSnapshot/i.test(
    reachHealthSrc + qualityAnalysisSrc
  );
const hasMutationRunner = existsSync(
  resolve(root, "packages/metrics/src/mutation.ts")
);
const proofModSrc = readFileSync(
  resolve(root, "packages/core/src/modules/proof.ts"),
  "utf8"
);
const coreProofPrimitives = [
  "prove",
  "bounds",
  "invariant",
  "bmc",
  "liveness",
  "refines",
  "valid?",
  "sensitivity",
].filter((p) => proofModSrc.includes(`"${p}"`));

// 5. Complete loopback HTTP security audit across ALL 4 Lion HTTP servers (static + LIVE)
const opsServerSrc = readFileSync(
  resolve(root, "packages/metrics/src/ops-server.ts"),
  "utf8"
);
const cliServerSrc = readFileSync(
  resolve(root, "packages/cli/src/server.ts"),
  "utf8"
);
const rexBridgeSrc = readFileSync(
  resolve(root, "packages/rex/src/bridge.ts"),
  "utf8"
);
const replServerSrc = readFileSync(
  resolve(root, "packages/cli/src/ui-commands.ts"),
  "utf8"
);
const opsHasHostCheck = /req\.headers\[["']host["']\]|headers\.host/i.test(
  opsServerSrc
);
const opsHasBearerToken = /authorization|bearer|timingSafeEqual/i.test(
  opsServerSrc
);
const opsHasSecFetchSite = /sec-fetch-site/i.test(opsServerSrc);
const opsHasHttpTimeouts = /headersTimeout|requestTimeout|maxConnections/.test(
  opsServerSrc
);
const opsSpawnActions = [
  ...opsServerSrc.matchAll(/spawnManaged\("([^"]+)"/g),
].map((m) => m[1]);
const cliServerWildcardCors = /"access-control-allow-origin":\s*"\*"/.test(
  cliServerSrc
);
const cliServerHasHostCheck =
  /req\.headers\[["']host["']\]|headers\.host/i.test(cliServerSrc);
const cliServerHasSecFetchSite = /sec-fetch-site/i.test(cliServerSrc);
const cliServerHasHttpTimeouts =
  /headersTimeout|requestTimeout|maxConnections/.test(cliServerSrc);
const cliServerDefaultLoopbackAuth = !/!isLoopbackHost\(host\)/.test(
  cliServerSrc
);
const rexBridgeHasTimingSafeBearer =
  /timingSafeEqual/.test(rexBridgeSrc) &&
  /randomBytes\(24\)/.test(rexBridgeSrc);
const rexBridgeWildcardCors = /"access-control-allow-origin":\s*"\*"/.test(
  rexBridgeSrc
);
const rexBridgeAcceptsQueryTokenOnApi =
  /url\.searchParams\.get\("token"\)/.test(rexBridgeSrc);
const rexBridgeHasHostOrFetchMetadata =
  /headers\.host|headers\[["']host["']\]|sec-fetch-site/i.test(rexBridgeSrc);
const rexBridgeHasHttpTimeouts =
  /headersTimeout|requestTimeout|maxConnections/.test(rexBridgeSrc);
const replServerHasHostOrFetchMetadata =
  /headers\.host|headers\[["']host["']\]|sec-fetch-site/i.test(replServerSrc);
const replServerHasHttpTimeouts =
  /headersTimeout|requestTimeout|maxConnections/.test(replServerSrc);
const replProxySection = replServerSrc.slice(
  replServerSrc.indexOf("proxyTypesafeRequest"),
  replServerSrc.indexOf("serveBuiltRepl")
);
const replProxyHasBodySizeCap = /maxBody|exceeded|262_144|byteLength\s*>/i.test(
  replProxySection
);

const rawReq = (port, method, path, headers, body) =>
  new Promise((res, rej) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        headers: { ...headers, Connection: "close" },
        agent: false,
      },
      (r) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () =>
          res({
            status: r.statusCode ?? 0,
            headers: r.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          })
        );
      }
    );
    req.on("error", rej);
    if (body) {
      req.write(body);
    }
    req.end();
  });

// Live test 5a: ops-server.ts DNS rebinding + cross-port localhost CORS reflection
let opsLiveDnsRebindGetStatus = -1;
let opsLiveDnsRebindPostStatus = -1;
let opsLiveNoTokenSnapshotBytes = 0;
let opsLiveCrossPortCorsOrigin = "none";
let opsLiveCrossPortCorsHeaders = "none";
try {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const tmpStoreDir = mkdtempSync(join(tmpdir(), "lion-poco-ops-"));
  const { startOpsServer } = await import(
    resolve(root, "packages/metrics/src/ops-server.ts")
  );
  const handle = await startOpsServer({
    host: "127.0.0.1",
    port: 0,
    pollIntervalMs: 0,
    repoRoot: root,
    storePath: join(tmpStoreDir, "queue.sqlite"),
  });
  try {
    const getRes = await rawReq(handle.port, "GET", "/api/ops/snapshot", {
      Host: `evil-rebind.example:${handle.port}`,
      Origin: "http://evil-rebind.example",
      "Sec-Fetch-Site": "cross-site",
    });
    opsLiveDnsRebindGetStatus = getRes.status;
    opsLiveNoTokenSnapshotBytes = Buffer.byteLength(getRes.body);
    const postRes = await rawReq(
      handle.port,
      "POST",
      "/api/ops/action",
      {
        Host: `evil-rebind.example:${handle.port}`,
        Origin: "http://evil-rebind.example",
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
        "X-Lion-Ops": "1",
      },
      JSON.stringify({ action: { type: "clear-toast" } })
    );
    opsLiveDnsRebindPostStatus = postRes.status;
    const corsRes = await rawReq(handle.port, "OPTIONS", "/api/ops/action", {
      Host: `127.0.0.1:${handle.port}`,
      Origin: "http://localhost:9999",
      "Sec-Fetch-Site": "same-site",
    });
    opsLiveCrossPortCorsOrigin = String(
      corsRes.headers["access-control-allow-origin"] ?? "none"
    );
    opsLiveCrossPortCorsHeaders = String(
      corsRes.headers["access-control-allow-headers"] ?? "none"
    );
  } finally {
    await handle.close();
    rmSync(tmpStoreDir, { recursive: true, force: true });
  }
} catch {
  opsLiveDnsRebindGetStatus = -2;
  opsLiveDnsRebindPostStatus = -2;
}

// Live test 5b: packages/cli/src/server.ts (lion serve) default loopback unauthenticated cross-site eval
let cliServerLiveCrossSiteEvalStatus = -1;
let cliServerLiveCrossSiteAcao = "none";
let cliServerLiveCrossSiteEvalValue = "none";
try {
  const { startLionServer } = await import(
    resolve(root, "packages/cli/src/server.ts")
  );
  const srv = await startLionServer({ host: "127.0.0.1", port: 0 });
  try {
    const evalRes = await rawReq(
      srv.port,
      "POST",
      "/v1/eval",
      {
        Host: `evil-rebind.example:${srv.port}`,
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      JSON.stringify({ program: ["number/add", 2, 3] })
    );
    cliServerLiveCrossSiteEvalStatus = evalRes.status;
    cliServerLiveCrossSiteAcao = String(
      evalRes.headers["access-control-allow-origin"] ?? "none"
    );
    cliServerLiveCrossSiteEvalValue = String(
      JSON.parse(evalRes.body).value ?? "none"
    );
  } finally {
    await srv.close();
  }
} catch {
  cliServerLiveCrossSiteEvalStatus = -2;
}

const lines = [
  `# Lion PostHog/coherence host audit (${commit}, @lionlang/core ${coreVersion})`,
  `claude_configured_hook_events_count=${claudeHookEvents.length}`,
  `claude_configured_hook_events=${claudeHookEvents.join(",")}`,
  `claude_has_session_start_hook=${claudeHookEvents.includes("SessionStart")}`,
  `claude_has_pre_tool_use_hook=${claudeHookEvents.includes("PreToolUse")}`,
  `claude_has_stop_or_subagent_stop_hook=${claudeHookEvents.includes("Stop") || claudeHookEvents.includes("SubagentStop")}`,
  `has_codex_hooks_json=${hasCodexHooks}`,
  `has_antigravity_hooks_json=${hasAntigravityHooks}`,
  `cli_has_hook_command=${cliHasHookCommand}`,
  `has_composable_hook_pipeline=${hasComposableHookPipeline}`,
  `quality_has_hand_list_detector=${qualityHasHandListDetector}`,
  `quality_has_git_migration_arrows=${qualityHasMigrationArrows}`,
  `quality_has_gravity_wells_or_split_clusters=${qualityHasGravityWellsOrSplitClusters}`,
  `has_precomputed_advice_snapshot=${hasAdviceSnapshot}`,
  `lion_prod_ts_files_count=${prodTsFiles.length}`,
  `lion_non_test_pkg_ts_files_count=${nonTestPkgTs.length}`,
  `lion_runtime_import_edges_count=${tsCorpus.importEdges.length}`,
  `lion_file_level_cyclic_import_files=${fileLevelCyclicFiles}`,
  `lion_component_scc_cycles_count=${compSccs.length}`,
  `lion_component_scc_cycles=${compSccs.map((c) => c.join("|")).join(" ; ")}`,
  `lion_non_index_gravity_wells_count=${lionGravityWells.length}`,
  `lion_top_gravity_wells=${lionGravityWells
    .slice(0, 4)
    .map((g) => `${g.file}@${g.count}`)
    .join(" | ")}`,
  `lion_repeated_cross_file_string_arrays_count=${repeatedStringArraysCrossFile.length}`,
  `lion_repeated_non_var_string_arrays_count=${repeatedNonVarStringArrays.length}`,
  `lion_top_repeated_non_var_arrays=${repeatedNonVarStringArrays
    .slice(0, 5)
    .map((x) => `${JSON.stringify(x.members)}@${x.files.length}files`)
    .join(" | ")}`,
  `dot_lion_committed_files_count=${dotLionFiles.length}`,
  `dot_lion_committed_bytes=${dotLionBytes}`,
  `dot_lion_model_nodes=${dotLionNodes}`,
  `dot_lion_model_edges=${dotLionEdges}`,
  `dot_lion_model_forbidden_edges=${dotLionForbidden}`,
  `dot_lion_model_has_component_exposes=${dotLionHasExposes}`,
  `lion_has_living_arch_reflexion_policy=${hasLivingArchReflexionPolicy}`,
  `lion_has_verified_kernel_proof_trust_policy=${hasSpecProofTrustPolicy}`,
  `lion_specs_total_count=${specFiles.length}`,
  `lion_core_prod_ts_count=${coreProdTs.length}`,
  `lion_core_spec_generated_count=${coreSpecGenerated.length}`,
  `lion_modular_policy_invariants_count=${policyInvariantFiles.length}`,
  `lion_quality_ratchet_hardcoded_ceilings_count=${ratchetCeilings.length}`,
  `lion_quality_ratchet_hardcoded_ceilings=${ratchetCeilings.join(",")}`,
  `lion_outer_host_boundary_mutable_ratchets_count=${outerBoundaryRatchetFacts.length}`,
  `lion_policy_modularity_mutable_ceilings_count=${policyModularityCeilings.length}`,
  `lion_tooling_file_size_legacy_ceilings_count=${legacyToolingFileCeilingsCount}`,
  `lion_policy_total_mutable_ceilings_count=${totalMutablePolicyCeilings}`,
  `lion_has_shrink_only_baseline_or_invariant_floor=${hasShrinkOnlyBaseline}`,
  `lion_vocabulary_has_rejected_names_and_budgeted_injection=${vocabHasRejectedNames}`,
  `lion_has_unreached_mass_and_read_trace_calibration=${hasUnreachedMassAndReadTraceCalibration}`,
  `lion_has_automated_mutation_runner=${hasMutationRunner}`,
  `lion_core_proof_primitives_count=${coreProofPrimitives.length}`,
  `lion_core_proof_primitives=${coreProofPrimitives.join(",")}`,
  "lion_loopback_http_servers_count=4",
  `ops_server_has_host_check=${opsHasHostCheck}`,
  `ops_server_has_bearer_token=${opsHasBearerToken}`,
  `ops_server_has_sec_fetch_site_check=${opsHasSecFetchSite}`,
  `ops_server_has_http_timeouts=${opsHasHttpTimeouts}`,
  `ops_server_spawn_actions_count=${opsSpawnActions.length}`,
  `ops_server_spawn_actions=${opsSpawnActions.join(",")}`,
  `ops_server_live_dns_rebind_get_status=${opsLiveDnsRebindGetStatus}`,
  `ops_server_live_dns_rebind_post_status=${opsLiveDnsRebindPostStatus}`,
  `ops_server_live_no_token_snapshot_bytes=${opsLiveNoTokenSnapshotBytes}`,
  `ops_server_live_cross_port_cors_origin=${opsLiveCrossPortCorsOrigin}`,
  `ops_server_live_cross_port_cors_headers=${opsLiveCrossPortCorsHeaders}`,
  `cli_server_sets_wildcard_cors=${cliServerWildcardCors}`,
  `cli_server_has_host_check=${cliServerHasHostCheck}`,
  `cli_server_has_sec_fetch_site_check=${cliServerHasSecFetchSite}`,
  `cli_server_has_http_timeouts=${cliServerHasHttpTimeouts}`,
  `cli_server_requires_loopback_auth_by_default=${cliServerDefaultLoopbackAuth}`,
  `cli_server_live_cross_site_eval_status=${cliServerLiveCrossSiteEvalStatus}`,
  `cli_server_live_cross_site_acao=${cliServerLiveCrossSiteAcao}`,
  `cli_server_live_cross_site_eval_value=${cliServerLiveCrossSiteEvalValue}`,
  `rex_bridge_has_timing_safe_bearer_token=${rexBridgeHasTimingSafeBearer}`,
  `rex_bridge_sets_wildcard_cors=${rexBridgeWildcardCors}`,
  `rex_bridge_accepts_query_token_on_api=${rexBridgeAcceptsQueryTokenOnApi}`,
  `rex_bridge_has_host_or_sec_fetch_site_check=${rexBridgeHasHostOrFetchMetadata}`,
  `rex_bridge_has_http_timeouts=${rexBridgeHasHttpTimeouts}`,
  `repl_server_has_host_or_sec_fetch_site_check=${replServerHasHostOrFetchMetadata}`,
  `repl_server_has_http_timeouts=${replServerHasHttpTimeouts}`,
  `repl_server_proxy_has_body_size_cap=${replProxyHasBodySizeCap}`,
];

emitOrSnapshot(
  root,
  "research/sources/lion-host-poco-20261205.txt",
  `${lines.join("\n")}\n`
);
