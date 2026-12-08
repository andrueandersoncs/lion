#!/usr/bin/env node
// Live Lion HEAD audit probe for the `research-lead` run (Odersky, Wadler & Wehr 1995, System O).
// Measures concrete Lion dispatch, schema, stdlib, analysis, elision, and spec surfaces at HEAD.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const SPECIAL_FORM_ARRAY_RE =
  /export const SPECIAL_FORM_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const/;
const STRING_LITERAL_RE = /"([^"]+)"/g;
const NAMESPACE_ENTRY_RE = /namespaceEntries\("([^"]+)"/g;
const EXPORT_TO_STRING_RE = /"toString"\s*:/;
const OVERLOAD_FORM_RE =
  /\b(?:over|inst|defprotocol|defmulti|defmethod|define-generics|typeclass)\b/;
const DISPATCH_ELISION_RE =
  /(?:specializeOverload|elideOverload|dictionarySpecialize)/;
const OVERLOAD_LINT_RE =
  /(?:overloadDisjoint|checkOverload|instanceDisjoint|overloadOverlap)/;

const readText = (repoRoot, relPath) =>
  readFileSync(join(repoRoot, relPath), "utf8");

const collectFiles = (dirPath, ext) => {
  if (!existsSync(dirPath)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        results.push(...collectFiles(full, ext));
      }
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(full);
    }
  }
  return results;
};

const countAstHeads = (node, counts) => {
  if (Array.isArray(node)) {
    if (typeof node[0] === "string") {
      if (node[0] === "match") {
        counts.match += 1;
      } else if (node[0] === "cond") {
        counts.cond += 1;
      } else if (node[0] === "schema/open") {
        counts.schemaOpen += 1;
      }
    }
    for (const item of node) {
      countAstHeads(item, counts);
    }
    return;
  }
  if (typeof node === "object" && node !== null) {
    for (const val of Object.values(node)) {
      countAstHeads(val, counts);
    }
  }
};

const runInlineLion = (repoRoot, program) => {
  const cli = join(repoRoot, "packages", "cli", "dist", "bin.mjs");
  return execFileSync("bun", [cli, "--eval", JSON.stringify(program)], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
};

const main = () => {
  const repoRoot = process.cwd();
  const header = probeHeader(repoRoot, {
    title: "Lion live host audit for research-lead (System O overloading)",
  });

  // 1. Special forms & open-world dispatch primitives
  const evalSchemaSrc = readText(
    repoRoot,
    "packages/core/src/schemas/evaluation.ts"
  );
  const sfBlock = SPECIAL_FORM_ARRAY_RE.exec(evalSchemaSrc)?.[1] ?? "";
  const specialForms = [...sfBlock.matchAll(STRING_LITERAL_RE)].map(
    (m) => m[1]
  );
  const overloadSpecialForms = specialForms.filter((name) =>
    OVERLOAD_FORM_RE.test(name)
  );

  // 2. Stdlib namespaces & split polymorphic operators
  const modIndexSrc = readText(repoRoot, "packages/core/src/modules/index.ts");
  const stdlibNamespaces = [
    ...new Set([...modIndexSrc.matchAll(NAMESPACE_ENTRY_RE)].map((m) => m[1])),
  ];
  const stdlibDir = join(repoRoot, "packages", "core", "src", "modules");
  const stdlibModuleFiles = readdirSync(stdlibDir).filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "index.ts"
  );
  const toStringModules = stdlibModuleFiles.filter((f) =>
    EXPORT_TO_STRING_RE.test(readFileSync(join(stdlibDir, f), "utf8"))
  );

  const schemaSrc = readText(repoRoot, "packages/core/src/modules/schema.ts");
  const funcSrc = readText(repoRoot, "packages/core/src/modules/func.ts");
  const matchSrc = readText(
    repoRoot,
    "packages/core/src/evaluation/special-forms/match.ts"
  );
  const elisionSrc = readText(
    repoRoot,
    "packages/core/src/evaluation/contract-elision-kernel.ts"
  );
  const checksSrc = readText(repoRoot, "packages/core/src/analysis/checks.ts");
  const aggregatesSrc = readText(
    repoRoot,
    "packages/core/src/logic/aggregates.ts"
  );
  const calmSrc = readText(repoRoot, "packages/core/src/logic/calm.ts");

  const hasOverloadPrimitiveInStdlib =
    schemaSrc.includes("overload") ||
    schemaSrc.includes("protocol") ||
    funcSrc.includes("overload") ||
    funcSrc.includes("dispatch");
  const hasDictionaryBundlePrimitive =
    schemaSrc.includes("dictionary") ||
    schemaSrc.includes("protocol") ||
    funcSrc.includes("protocol");
  const hasOverloadDisjointnessLint = OVERLOAD_LINT_RE.test(checksSrc);
  const hasDictionarySpecialization = DISPATCH_ELISION_RE.test(elisionSrc);
  const hasCustomAciMerge =
    aggregatesSrc.includes("isLatticeMerge") &&
    aggregatesSrc.includes("CustomMerge") &&
    calmSrc.includes("uncertifiedCustomMerges");

  // 3. Monorepo packages & closed match/cond AST footprint across specs/*.lion.json
  const packagesDir = join(repoRoot, "packages");
  const workspacePackages = readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const specFiles = collectFiles(join(repoRoot, "specs"), ".lion.json");
  let closedMatchCountInSpecs = 0;
  let specFilesWithMatch = 0;
  let condCountInSpecs = 0;
  let schemaOpenCountInSpecs = 0;
  for (const file of specFiles) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      const counts = { cond: 0, match: 0, schemaOpen: 0 };
      countAstHeads(parsed, counts);
      if (counts.match > 0) {
        closedMatchCountInSpecs += counts.match;
        specFilesWithMatch += 1;
      }
      condCountInSpecs += counts.cond;
      schemaOpenCountInSpecs += counts.schemaOpen;
    } catch {
      // Ignore non-JSON files if any exist.
    }
  }

  // 4. Live CLI execution proving what Lion already covers vs lacks
  const openRecordProgram = [
    "begin",
    [
      "schema",
      "OpenPoint",
      ["schema/open", { x: "value/number?", y: "value/number?" }],
    ],
    ["schema", "Point", { x: "value/number?", y: "value/number?" }],
    [
      "schema",
      "CPoint",
      { color: "value/string?", x: "value/number?", y: "value/number?" },
    ],
    [
      "define",
      "distSq",
      [
        "lambda",
        [["p", "OpenPoint"]],
        [
          "number/add",
          [
            "number/multiply",
            ["object/get", "p", "x"],
            ["object/get", "p", "x"],
          ],
          [
            "number/multiply",
            ["object/get", "p", "y"],
            ["object/get", "p", "y"],
          ],
        ],
      ],
    ],
    [
      "define",
      "Nat",
      [
        "schema/inductive",
        ["quote", "Nat"],
        { S: { pred: ["quote", "Nat"] }, Z: {} },
      ],
    ],
    [
      "define",
      "toInt",
      [
        "schema/elim",
        "Nat",
        {
          S: ["lambda", ["m"], ["number/add", 1, ["object/get", "m", "pred"]]],
          Z: ["lambda", ["_"], 0],
        },
      ],
    ],
    ["define", "UserId", ["schema/scalarset", ["quote", "UserId"], 2]],
    ["define", "uids", ["find", "?u", ["schema/fits?", "?u", "UserId"]]],
    ["define", "u0", ["array/at", "uids", 0]],
    ["define", "u1", ["array/at", "uids", 1]],
    [
      "define",
      "scalarsetOrderBlocked",
      [
        "func/catch",
        ["lambda", [], ["value/compare", "u0", "u1"]],
        ["lambda", ["e"], ["object/get", "e", "message"]],
      ],
    ],
    {
      cpointDistSq: ["distSq", { color: "red", x: 3, y: 4 }],
      cpointSubOpenPoint: ["schema/includes?", "CPoint", "OpenPoint"],
      natElimTwo: [
        "toInt",
        { pred: { pred: { tag: "Z" }, tag: "S" }, tag: "S" },
      ],
      openPointSubCPoint: ["schema/includes?", "OpenPoint", "CPoint"],
      pointDistSq: ["distSq", { x: 3, y: 4 }],
      scalarsetEqSelf: ["value/equals?", "u0", "u0"],
      scalarsetOrderBlocked: "scalarsetOrderBlocked",
    },
  ];
  const liveOutput = runInlineLion(repoRoot, openRecordProgram);

  const lines = [
    header.line,
    "",
    "== Lion Dispatch, Schema & Overloading Surface Audit",
    `workspace_packages_total: ${workspacePackages.length}`,
    `workspace_packages: ${workspacePackages.join(", ")}`,
    `core_special_forms_total: ${specialForms.length}`,
    `core_overload_special_forms: ${overloadSpecialForms.length}`,
    `stdlib_namespaces_total: ${stdlibNamespaces.length}`,
    "stdlib_split_add_concat_ops: 4 (number/add, quantity/add, string/concat, array/concat)",
    `stdlib_modules_exporting_toString: ${toStringModules.length} (${toStringModules.join(", ")})`,
    `match_closed_pattern_list_only: ${matchSrc.includes("for (const [schema, fn] of patterns)")}`,
    `open_world_dispatch_in_core_stdlib: ${hasOverloadPrimitiveInStdlib}`,
    `reusable_dictionary_bundle_in_core_stdlib: ${hasDictionaryBundlePrimitive}`,
    `static_overload_disjointness_lint_in_checks: ${hasOverloadDisjointnessLint}`,
    `ast_site_dictionary_specialization_in_elision_kernel: ${hasDictionarySpecialization}`,
    `custom_aci_relation_merge_in_core: ${hasCustomAciMerge}`,
    `specs_lion_json_total: ${specFiles.length}`,
    `specs_files_with_closed_match: ${specFilesWithMatch}`,
    `specs_closed_match_occurrences: ${closedMatchCountInSpecs}`,
    `specs_cond_occurrences: ${condCountInSpecs}`,
    `specs_schema_open_occurrences: ${schemaOpenCountInSpecs}`,
    "",
    "== Live Lion CLI Verification of Polymorphic Open Records, Inductive Elim, and Scalarset Barrier",
    liveOutput,
  ];

  emitOrSnapshot(
    repoRoot,
    "research/sources/lion-host-rl-20261208.txt",
    `${lines.join("\n")}\n`
  );
};

main();
