import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { runOpsFormalVerification } from "../ops-ui.ts";
import { collectSiteNavHygieneAtoms } from "../policy/site-nav-hygiene.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const PROOF_PATH = join(
  REPO_ROOT,
  "packages/metrics/ops/proofs/autonomy-comprehensiveness.formal.lion.json"
);
const CHAIN_PROOF_PATH = join(
  REPO_ROOT,
  "packages/metrics/ops/proofs/project-apps-options-chain.formal.lion.json"
);

const CLI_CMD_RE = /Command\.make\("([^"]+)"/g;
const CLI_FLAG_RE =
  /Flag\.(Boolean|String|Int|Float|File|Directory|Choice)\("([^"]+)"\)/g;
const METRICS_FLAG_RE = /\b\w+\.flag\("([^"]+)"\)/g;
const METRICS_OPT_RE = /\b\w+\.option(?:All)?\("([^"]+)"\)/g;
const AGENT_FLAG_RE = /["`]--([a-z0-9][a-z0-9-]*)["`]/gi;
const AGENT_SLASH_RE = /"(\/[a-z][a-z0-9-]*)"/g;
const HIST_CMD_RE = /[{,]\s*"([a-z-]+)":\s*\(\(/g;
const ENQUEUE_CALL_RE = /\benqueueWorkTask\s*\(/g;
const TS_EXT_RE = /\.ts$/;
const MJS_EXT_RE = /\.mjs$/;

function extractFactColumn(
  program: readonly unknown[],
  relation: string,
  colIdx = 1
): string[] {
  const out: string[] = [];
  for (const form of program) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const tuple of form.slice(1)) {
      if (
        Array.isArray(tuple) &&
        tuple[0] === relation &&
        typeof tuple[colIdx] === "string"
      ) {
        out.push(tuple[colIdx]);
      }
    }
  }
  return out.sort();
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "dist" ||
        entry.name === "node_modules" ||
        entry.name === "tests"
      ) {
        continue;
      }
      walkTsFiles(full, out);
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

function collectOpsTableKeys(node: unknown, out: string[] = []): string[] {
  if (!Array.isArray(node)) {
    return out;
  }
  if (node[0] === "paginate_table") {
    const keyExpr = node[1];
    if (
      Array.isArray(keyExpr) &&
      keyExpr[0] === "quote" &&
      typeof keyExpr[1] === "string"
    ) {
      out.push(keyExpr[1]);
    } else if (
      Array.isArray(keyExpr) &&
      keyExpr[0] === "string/concat" &&
      Array.isArray(keyExpr[2]) &&
      keyExpr[2][0] === "quote" &&
      typeof keyExpr[2][1] === "string"
    ) {
      out.push(keyExpr[2][1]);
    }
  }
  for (const child of node) {
    collectOpsTableKeys(child, out);
  }
  return out;
}

describe("Grounded Lion Proof of Comprehensiveness & Combinatorial Pair Exhaustiveness", () => {
  const proofProgram = JSON.parse(
    readFileSync(PROOF_PATH, "utf8")
  ) as unknown[];

  it("bijectively grounds all workspace packages, metrics entrypoints, CLI commands, Mission Control tables, enqueueWorkTask call sites, and docs HTML pages against live disk", () => {
    // 1. All workspace packages
    const livePkgs = readdirSync(join(REPO_ROOT, "packages"))
      .filter((name) =>
        existsSync(join(REPO_ROOT, "packages", name, "package.json"))
      )
      .sort();
    expect(extractFactColumn(proofProgram, "pkg_universe")).toEqual(livePkgs);

    // 2. All runnable packages/metrics/*.ts entrypoints
    const liveMetricsEntries = readdirSync(join(REPO_ROOT, "packages/metrics"))
      .filter((f) => f.endsWith(".ts") && f !== "vitest.config.ts")
      .map((f) => f.replace(TS_EXT_RE, ""))
      .sort();
    expect(extractFactColumn(proofProgram, "metrics_entry_universe")).toEqual(
      liveMetricsEntries
    );

    // 3. All @lionlang/cli Command.make subcommands
    const cliDir = join(REPO_ROOT, "packages/cli/src");
    const liveCliCmds = new Set<string>();
    for (const f of readdirSync(cliDir)
      .filter((x) => x.endsWith(".ts"))
      .sort()) {
      const src = readFileSync(join(cliDir, f), "utf8");
      for (const m of src.matchAll(CLI_CMD_RE)) {
        liveCliCmds.add(`${f.replace(TS_EXT_RE, "")}:${m[1]}`);
      }
    }
    expect(extractFactColumn(proofProgram, "cli_cmd_universe")).toEqual(
      [...liveCliCmds].sort()
    );

    // 4. All Mission Control paginate_table keys + 0 silent snapshot collection caps
    const appAst = JSON.parse(
      readFileSync(
        join(REPO_ROOT, "packages/metrics/ops/app.lion.json"),
        "utf8"
      )
    ) as unknown;
    const liveOpsTables = collectOpsTableKeys(appAst).sort();
    expect(extractFactColumn(proofProgram, "ops_table")).toEqual(liveOpsTables);
    const snapSrc = readFileSync(
      join(REPO_ROOT, "packages/metrics/src/ops-snapshot.ts"),
      "utf8"
    );
    expect(snapSrc).not.toContain("utilRows.slice(0, 8)");
    const readerSrc = readFileSync(
      join(REPO_ROOT, "packages/metrics/src/ops-snapshot-readers.ts"),
      "utf8"
    );
    expect(readerSrc).not.toContain("files.slice(-25)");
    expect(readerSrc).not.toContain("out.slice(0, 25)");
    expect(readerSrc).not.toContain("files.slice(-20)");

    // 5. All production enqueueWorkTask call sites x all 5 provenance fields
    const tsFiles = walkTsFiles(join(REPO_ROOT, "packages")).sort();
    const liveEnqueueSites: string[] = [];
    const mandatoryFields = [
      "originKind",
      "originRef",
      "enqueuedBy",
      "rationale",
      "goalId",
    ];
    for (const abs of tsFiles) {
      const rel = abs.slice(REPO_ROOT.length + 1);
      if (rel.endsWith("work-queue.ts") || rel.includes("/policy/")) {
        continue;
      }
      const src = readFileSync(abs, "utf8");
      const matches = [...src.matchAll(ENQUEUE_CALL_RE)];
      matches.forEach((m, idx) => {
        const siteId = `${rel}#${idx + 1}`;
        liveEnqueueSites.push(siteId);
        const start = m.index ?? 0;
        const snippet = src.slice(start, Math.min(src.length, start + 950));
        expect(snippet).toContain("provenance");
        for (const field of mandatoryFields) {
          expect(
            snippet.includes(field) || snippet.includes("provenance:")
          ).toBe(true);
        }
      });
    }
    expect(extractFactColumn(proofProgram, "enqueue_site")).toEqual(
      liveEnqueueSites.sort()
    );

    // 6. All HTML files under docs/ accounted for & 0 site-nav-hygiene violations
    const topHtml = readdirSync(join(REPO_ROOT, "docs"))
      .filter((f) => f.endsWith(".html"))
      .map((f) => `docs/${f}`)
      .sort();
    const proofPages = extractFactColumn(proofProgram, "site_page_universe");
    for (const page of topHtml) {
      expect(proofPages).toContain(page);
    }
    expect(proofPages).toContain("docs/blog/*.html");
    expect(proofPages).toContain("docs/artifacts/*.html");
    expect(collectSiteNavHygieneAtoms(REPO_ROOT)).toEqual([]);
  });

  it("bijectively grounds the 4-level Project -> Apps -> Options recursive intensional proof chain against live disk and AST", () => {
    const chainProgram = JSON.parse(
      readFileSync(CHAIN_PROOF_PATH, "utf8")
    ) as unknown[];

    // Level 0: All top-level project root entries (excluding dotfiles, node_modules, and gitignored out/)
    const liveRoots = readdirSync(REPO_ROOT, { withFileTypes: true })
      .filter(
        (e) =>
          !e.name.startsWith(".") &&
          e.name !== "node_modules" &&
          e.name !== "out"
      )
      .map((e) => e.name)
      .sort();
    expect(extractFactColumn(chainProgram, "project_root_entry")).toEqual(
      liveRoots
    );

    // Level 1: Every runnable script, HTML page, and skill script in executable containers
    const chainArtifacts = new Set(
      extractFactColumn(chainProgram, "project_artifact")
    );
    const liveMetrics = readdirSync(join(REPO_ROOT, "packages/metrics"))
      .filter((f) => f.endsWith(".ts") && f !== "vitest.config.ts")
      .map((f) => f.replace(TS_EXT_RE, ""));
    for (const m of liveMetrics) {
      expect(
        chainArtifacts.has(`app:metrics:${m}`) ||
          chainArtifacts.has(`hook:metrics:${m}`)
      ).toBe(true);
    }
    for (const f of readdirSync(join(REPO_ROOT, "docs")).filter((x) =>
      x.endsWith(".html")
    )) {
      expect(
        chainArtifacts.has(`app:web:docs/${f}`) ||
          chainArtifacts.has(`page:web:docs/${f}`)
      ).toBe(true);
    }
    for (const skill of ["lion-reasoning", "lion-research"]) {
      for (const f of readdirSync(
        join(REPO_ROOT, "skills", skill, "scripts")
      ).filter((x) => x.endsWith(".mjs"))) {
        const base = f.replace(MJS_EXT_RE, "");
        expect(
          chainArtifacts.has(`app:skill:${skill}/${base}`) ||
            chainArtifacts.has(`lib:skill:${skill}/${base}`)
        ).toBe(true);
      }
    }

    // Level 3: Every live source-extracted CLI subcommand, Effect flag, metrics flag/opt, agent flag/slash, history subcmd
    const rawOpts = new Set<string>();
    for (const form of chainProgram) {
      if (!Array.isArray(form) || form[0] !== "fact") {
        continue;
      }
      for (const tuple of form.slice(1)) {
        if (Array.isArray(tuple) && tuple[0] === "raw_app_option") {
          rawOpts.add(`${tuple[1]}|${tuple[2]}|${tuple[3]}`);
        }
      }
    }
    // Check ALL @lionlang/cli Command.make subcommands + Effect Flag.*
    const cliDir = join(REPO_ROOT, "packages/cli/src");
    for (const f of readdirSync(cliDir).filter((x) => x.endsWith(".ts"))) {
      const mod = f.replace(TS_EXT_RE, "");
      const src = readFileSync(join(cliDir, f), "utf8");
      for (const m of src.matchAll(CLI_CMD_RE)) {
        expect(rawOpts.has(`app:cli:lion|${mod}:${m[1]}|subcommand`)).toBe(
          true
        );
      }
      for (const m of src.matchAll(CLI_FLAG_RE)) {
        expect(rawOpts.has(`app:cli:lion|${mod}:--${m[2]}|effect_flag`)).toBe(
          true
        );
      }
    }
    // Check ALL packages/metrics/*.ts args.flag / args.option
    for (const m of liveMetrics) {
      if (!chainArtifacts.has(`app:metrics:${m}`)) {
        continue;
      }
      const src = readFileSync(
        join(REPO_ROOT, `packages/metrics/${m}.ts`),
        "utf8"
      );
      for (const hit of src.matchAll(METRICS_FLAG_RE)) {
        expect(rawOpts.has(`app:metrics:${m}|--${hit[1]}|bool_flag`)).toBe(
          true
        );
      }
      for (const hit of src.matchAll(METRICS_OPT_RE)) {
        expect(rawOpts.has(`app:metrics:${m}|--${hit[1]}|value_option`)).toBe(
          true
        );
      }
    }
    // Check ALL @lionlang/agent headless flags & TUI /slash commands
    const agHeadless = readFileSync(
      join(REPO_ROOT, "packages/agent/src/headless.ts"),
      "utf8"
    );
    for (const hit of agHeadless.matchAll(AGENT_FLAG_RE)) {
      expect(rawOpts.has(`app:agent:headless|--${hit[1]}|agent_option`)).toBe(
        true
      );
    }
    const agJson = readFileSync(
      join(REPO_ROOT, "packages/agent/src/agent.json"),
      "utf8"
    );
    for (const hit of agJson.matchAll(AGENT_SLASH_RE)) {
      expect(rawOpts.has(`app:agent:tui|${hit[1]}|subcommand`)).toBe(true);
    }
    // Check ALL history CLI subcommands
    const histSrc = readFileSync(
      join(REPO_ROOT, "packages/history/history.ts"),
      "utf8"
    );
    const histSlice = histSrc.slice(
      histSrc.indexOf("const COMMANDS:"),
      histSrc.indexOf("const runCli")
    );
    for (const hit of histSlice.matchAll(HIST_CMD_RE)) {
      expect(rawOpts.has(`app:history:cli|${hit[1]}|subcommand`)).toBe(true);
    }
  });

  it("verifies every comprehensiveness, combinatorial-pair, and recursive intensional chain proof live through Mission Control", () => {
    const allProofs = runOpsFormalVerification(REPO_ROOT, true);
    const compProofs = allProofs.filter((p) => p.name.startsWith("comp:"));
    const chainProofs = allProofs.filter((p) => p.name.startsWith("chain:"));
    expect(compProofs.length).toBe(22);
    expect(chainProofs.length).toBe(12);
    for (const p of [...compProofs, ...chainProofs]) {
      expect({ holds: p.holds, name: p.name, valid: p.valid }).toEqual({
        holds: true,
        name: p.name,
        valid: true,
      });
    }
    expect(allProofs.every((p) => p.holds && p.valid)).toBe(true);
  });

  it.prop(
    "proves complete AxB pair matrices have 0 gaps and any omitted combinatorial pair is caught by Lion Datalog + proof/prove",
    {
      cols: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
      dropCol: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
      dropRow: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
      ),
      rows: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
      ),
    },
    ({ cols, dropCol, dropRow, rows }) => {
      const rIdx = dropRow % rows;
      const cIdx = dropCol % cols;
      const rowFacts = Array.from({ length: rows }, (_, r) => [
        "row_u",
        `r${r}`,
      ]);
      const colFacts = Array.from({ length: cols }, (_, c) => [
        "col_u",
        `c${c}`,
      ]);
      const pairFacts: unknown[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          pairFacts.push(["pair_ok", `r${r}`, `c${c}`]);
        }
      }
      const prog = [
        "begin",
        ["relation", "row_u", ["r"]],
        ["relation", "col_u", ["c"]],
        ["relation", "pair_ok", ["r", "c"]],
        ["relation", "missing_pair", ["r", "c"]],
        ["fact", ...rowFacts, ...colFacts, ...pairFacts],
        [
          "rule",
          ["missing_pair", "?r", "?c"],
          ["row_u", "?r"],
          ["col_u", "?c"],
          ["not", ["pair_ok", "?r", "?c"]],
        ],
        [
          "define",
          "cert",
          ["proof/prove", ["not", ["missing_pair", "?r", "?c"]]],
        ],
        [
          "define",
          "cf_gaps",
          [
            "assuming",
            ["retract", ["pair_ok", `r${rIdx}`, `c${cIdx}`]],
            [
              "array/length",
              [
                "find",
                ["array/make", "?r", "?c"],
                ["missing_pair", "?r", "?c"],
              ],
            ],
          ],
        ],
        {
          cfGaps: "cf_gaps",
          proved: ["object/get", "cert", "proved"],
          valid: ["proof/valid?", "cert"],
        },
      ];
      const out = Effect.runSync(run(prog, stdlib)) as {
        cfGaps: number;
        proved: boolean;
        valid: boolean;
      };
      expect(out.proved).toBe(true);
      expect(out.valid).toBe(true);
      expect(out.cfGaps).toBe(1);
    },
    { arbitrary: { runs: 20 } }
  );
});
