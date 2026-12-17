/**
 * Property-based tests for Lion's Agent Decision Documentation Protocol:
 * - Diff filtering (strips tests/docs/lockfiles, preserves source hunks).
 * - Deterministic verbatim grounding filter (rejects hallucinated excerpts/files).
 * - Decision ledger structural validation (hard-blocks `incidental`, requires provenance/tradeoffs).
 * - Cross-worktree telemetry aggregation (code-fix-after-blocker, model-override, reviewDue).
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  createKernel,
  decodeWire,
  encodeWire,
  type JsonExpr,
  type Val,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  type AuditTelemetryEntry,
  aggregateTelemetryStats,
  buildAuditPrompt,
  computeAuditCacheKey,
  DEFAULT_AUDIT_MODEL,
  filterAuditDiff,
  groundAuditFindings,
} from "../decision-audit.ts";
import {
  type AuditFinding,
  type DecisionRecord,
  indexLionDatabaseFacts,
  validateDecisionRecords,
  verifyResearchRefInIndex,
} from "../decision-schema.ts";
import {
  collectDecisionProtocolAtoms,
  selfComparison,
} from "../policy/decision-protocol.ts";
import { REPOSITORY } from "../sources.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{2,14}$/))
);

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 1 }))
);

const sampleDecision = (
  overrides: Partial<DecisionRecord> = {}
): DecisionRecord => ({
  anchors: [{ file: "packages/core/src/foo.ts", snippet: "export const foo" }],
  chosen: "Use deterministic recursive-descent parser",
  chosen_option: "deterministic-parser",
  expected_results: {
    negative_indicators: [
      "0 corrupted URLs inside JSON strings",
      "0 crashes on unbalanced quotes",
    ],
    positive_indicators: [
      "100% pass rate on escaped-string round-trip property tests",
      "< 2ms parse time",
    ],
  },
  goal: "Parse structured Lion input deterministically without string-quoting bugs",
  id: "DEC-TEST-1",
  implicit_choice: "How to parse input",
  mechanical_verification: {
    method: "Property-based parser round-trip tests and negative fuzzing.",
    negative_checks: [
      "Feed comment-like URLs inside quoted strings and verify they are preserved intact",
    ],
    positive_checks: [
      "Run escaped-string round-trip tests verifying lossless parse output",
    ],
  },
  mitigations: [
    {
      techniques: [
        "Add property-based round-trip tests covering escaped strings",
      ],
      tradeoff: "Slightly more code than a one-line regex",
    },
    {
      techniques: [
        "Benchmark parser on 10KB JSON documents to keep latency under 2ms",
      ],
      tradeoff: "Character-by-character scan allocates token slices",
    },
  ],
  options: [
    {
      id: "deterministic-parser",
      summary: "Use deterministic recursive-descent parser",
      tradeoffs: [
        "Slightly more code than a one-line regex",
        "Character-by-character scan allocates token slices",
      ],
    },
    {
      id: "naive-regex",
      summary: "Use naive regex parsing over raw source text",
      tradeoffs: ["Corrupts comment-like tokens inside string literals"],
    },
    {
      id: "external-dep",
      summary: "Pull in an external parser library dependency",
      tradeoffs: ["Increases bundle size and third-party maintenance surface"],
    },
  ],
  origin: "human_prompt",
  provenance: "User requested exact deterministic parsing",
  research_context:
    "Codebase analysis and property fuzzing showed regex stripping corrupts URLs inside JSON strings; a small scanner preserves exact syntax with zero dependencies.",
  research_refs: [
    {
      database: "factory/project.json",
      id: "rf_adr_contextual_tradeoffs",
      relation: "finding",
    },
  ],
  reversibility: "trivial",
  search_boundary: {
    file: "packages/core/src/foo.ts",
    reason:
      "Any other scanner preserving the same quoted tokens at the same cost leaves the round-trip check unchanged.",
  },
  status: "active",
  title: "Deterministic parsing",
  ...overrides,
});

describe("Agent Decision Documentation Protocol", () => {
  it.prop(
    "filterAuditDiff strips test, doc, and lockfile sections while preserving source files",
    [identArb, smallIntArb],
    ([sym, limit]) => {
      const diff = [
        `diff --git a/packages/core/src/${sym}.ts b/packages/core/src/${sym}.ts`,
        "--- a/packages/core/src/a.ts",
        `+++ b/packages/core/src/${sym}.ts`,
        "@@ -1,2 +1,3 @@",
        `+export const MAX_${sym.toUpperCase()} = ${limit};`,
        `diff --git a/packages/core/src/${sym}.test.ts b/packages/core/src/${sym}.test.ts`,
        `+expect(${limit}).toBe(${limit});`,
        "diff --git a/bun.lock b/bun.lock",
        "+lockfile line",
        "diff --git a/README.md b/README.md",
        "+readme line",
      ].join("\n");

      const filtered = filterAuditDiff(diff);
      expect(filtered.files).toEqual([`packages/core/src/${sym}.ts`]);
      expect(filtered.diff).toContain(`MAX_${sym.toUpperCase()} = ${limit}`);
      expect(filtered.diff).not.toContain("lockfile line");
      expect(filtered.diff).not.toContain("readme line");
      const project = filterAuditDiff(
        [
          "diff --git a/factory/project.json b/factory/project.json",
          `+    ["decision","${sym}","area",["quote",{"title":"hidden prose"}]],`,
          `+  ["rule",["project_item","${sym}"]]`,
        ].join("\n")
      );
      expect(project.diff).toContain("project_item");
      expect(project.diff).not.toContain("hidden prose");
    }
  );

  it.prop(
    "groundAuditFindings keeps verbatim excerpts and drops hallucinated files or snippets",
    [identArb, smallIntArb],
    ([sym, val]) => {
      const filePath = `packages/core/src/${sym}.ts`;
      const rawDiff = [
        `diff --git a/${filePath} b/${filePath}`,
        "@@ -1,1 +1,2 @@",
        `+export const limit_${sym} = ${val};`,
      ].join("\n");
      const filtered = filterAuditDiff(rawDiff);

      const validFinding: AuditFinding = {
        category: "omitted_decision",
        diff_excerpt: `limit_${sym} = ${val}`,
        explanation: "Magic limit introduced",
        file: filePath,
        severity: "blocker",
        symbol_or_line: `limit_${sym}`,
      };
      const hallucinatedSnippet: AuditFinding = {
        ...validFinding,
        diff_excerpt: `nonexistent_${sym}_999999`,
      };
      const hallucinatedFile: AuditFinding = {
        ...validFinding,
        file: `packages/core/src/other_${sym}.ts`,
      };

      const { dropped, grounded } = groundAuditFindings(filtered, [
        validFinding,
        hallucinatedSnippet,
        hallucinatedFile,
      ]);

      expect(grounded).toHaveLength(1);
      expect(grounded[0]?.file).toBe(filePath);
      expect(dropped).toHaveLength(2);
    }
  );

  it.prop(
    "validateDecisionRecords hard-blocks incidental origin and accepts well-formed human_prompt records",
    [identArb],
    ([idSuffix]) => {
      const clean = sampleDecision({ id: `DEC-${idSuffix}` });
      expect(validateDecisionRecords([clean])).toEqual([]);

      const incidental = sampleDecision({
        id: `DEC-INC-${idSuffix}`,
        origin: "incidental",
      });
      const issues = validateDecisionRecords([incidental]);
      expect(issues.some((i) => i.message.includes("incidental"))).toBe(true);
    }
  );

  it.prop(
    "validateDecisionRecords enforces all 8 GRPO decision fields (distinct informative options, per-option tradeoffs, positive + negative verification and expected results, research context, mitigations)",
    [identArb],
    ([idSuffix]) => {
      const base = sampleDecision({ id: `DEC-GRPO-${idSuffix}` });
      expect(validateDecisionRecords([base])).toEqual([]);

      const name = `values${idSuffix.replace(/[^a-z0-9]/giu, "")}`;
      expect(selfComparison(`expect(${name}).toEqual(${name})`)).toBe(true);
      expect(selfComparison(`expect(${name}).toEqual(expected)`)).toBe(false);
      expect(
        selfComparison(`expect(read(${name})).toEqual(read(${name}))`)
      ).toBe(true);
      expect(selfComparison(`expect(${name}).toContainEqual(${name}[0])`)).toBe(
        true
      );
      const claim = "The decision is correct.";
      const invalid = validateDecisionRecords([
        {
          ...base,
          mechanical_verification: {
            ...base.mechanical_verification,
            positive_checks: [claim, ""],
            negative_checks: [claim],
          },
        },
      ]);
      expect(invalid.map((x) => x.message)).toEqual([
        "mechanical_verification.positive_checks must list at least one positive verification check",
      ]);
      const conflict = validateDecisionRecords([
        {
          ...base,
          mechanical_verification: {
            ...base.mechanical_verification,
            positive_checks: [claim],
            negative_checks: [claim.toUpperCase()],
          },
        },
      ]);
      expect(conflict.map((x) => x.message)).toEqual([
        "mechanical_verification requires distinct positive and negative observations",
      ]);
      for (const change of [
        {
          mechanical_verification: {
            ...base.mechanical_verification,
            method: "Verify the decision by checking it.",
          },
        },
        {
          mitigations: base.mitigations.map((m) => ({
            ...m,
            techniques: ["We accept this tradeoff as is."],
          })),
        },
        {
          search_boundary: {
            ...base.search_boundary,
            reason: "We stopped because we reached the end.",
          },
        },
        {
          mechanical_verification: {
            method: "Verify the decision by checking it.",
            positive_checks: [claim],
            negative_checks: [claim.toUpperCase()],
          },
        },
        {
          expected_results: {
            positive_indicators: [idSuffix + claim],
            negative_indicators: [`${idSuffix + claim}!`],
          },
        },
        {
          mitigations: base.mitigations.map((m) => ({
            ...m,
            techniques: ["Accept this tradeoff."],
          })),
        },
        {
          search_boundary: {
            ...base.search_boundary,
            reason: "We are done because we stopped.",
          },
        },
      ]) {
        expect(
          validateDecisionRecords([{ ...base, ...change }]).length
        ).toBeGreaterThan(0);
      }

      // Qualitative/structural indicators without digits are valid when numbers are not applicable
      const qualitativeValid = sampleDecision({
        expected_results: {
          negative_indicators: [
            "No silent corruption of quoted string literals",
          ],
          positive_indicators: [
            "Escaped string literals round-trip losslessly",
          ],
        },
        id: `DEC-QUAL-${idSuffix}`,
      });
      expect(validateDecisionRecords([qualitativeValid])).toEqual([]);

      for (const count of [1, 2, 3]) {
        const options = base.options.slice(0, count);
        const record = { ...base, options };
        expect(validateDecisionRecords([record])).toEqual([]);
        const prompt = buildAuditPrompt({
          decisions: [record],
          diff: idSuffix,
        });
        expect(prompt).toContain(record.search_boundary.reason);
        expect(prompt).toContain("Flag padding");
        for (const search_boundary of [
          undefined,
          { ...base.search_boundary, reason: "TBD" },
          { ...base.search_boundary, reason: "No alternatives." },
          { ...base.search_boundary, file: `absent-${idSuffix}.ts` },
        ]) {
          expect(
            validateDecisionRecords([
              JSON.parse(JSON.stringify({ ...record, search_boundary })),
            ]).some((i) => i.message.includes("search_boundary"))
          ).toBe(true);
        }
      }
      expect(
        validateDecisionRecords([{ ...base, options: [] }]).some((i) =>
          i.message.includes("at least one")
        )
      ).toBe(true);
      const [first] = base.options;
      if (!first) {
        throw new Error("Missing parser option");
      }
      for (const summary of [
        `${first.summary.toUpperCase().replaceAll(" ", "   ")}.`,
        "Placeholder option",
      ]) {
        const padding = { ...first, id: `other-${idSuffix}`, summary };
        expect(
          validateDecisionRecords([
            { ...base, options: [...base.options, padding] },
          ]).some((i) => i.message.includes("summary"))
        ).toBe(true);
      }

      // Duplicate option summaries or ids rejected
      const dupOpt = sampleDecision({
        id: `DEC-DUP-${idSuffix}`,
        options: [
          base.options[0] as (typeof base.options)[number],
          {
            ...(base.options[0] as (typeof base.options)[number]),
            id: "dup-summary",
          },
          base.options[2] as (typeof base.options)[number],
        ],
      });
      expect(
        validateDecisionRecords([dupOpt]).some((i) =>
          i.message.includes("duplicates another option")
        )
      ).toBe(true);

      // Missing tradeoff on any option rejected
      const missingTradeoff = sampleDecision({
        id: `DEC-TRD-${idSuffix}`,
        options: [
          base.options[0] as (typeof base.options)[number],
          {
            ...(base.options[1] as (typeof base.options)[number]),
            tradeoffs: ["N/A"],
          },
          base.options[2] as (typeof base.options)[number],
        ],
      });
      expect(
        validateDecisionRecords([missingTradeoff]).some((i) =>
          i.message.includes("tradeoffs")
        )
      ).toBe(true);

      // chosen_option must match a declared option id
      const badChosen = sampleDecision({
        chosen_option: "nonexistent-option",
        id: `DEC-CHOSEN-${idSuffix}`,
      });
      expect(
        validateDecisionRecords([badChosen]).some((i) =>
          i.message.includes("chosen_option")
        )
      ).toBe(true);

      // Missing negative or positive checks / indicators rejected
      const missingIndicators = sampleDecision({
        expected_results: {
          negative_indicators: [],
          positive_indicators: ["N/A"],
        },
        id: `DEC-IND-${idSuffix}`,
        mechanical_verification: {
          method: "TBD",
          negative_checks: [],
          positive_checks: [],
        },
      });
      const indIssues = validateDecisionRecords([missingIndicators]);
      expect(
        indIssues.some((i) =>
          i.message.includes("mechanical_verification.method")
        )
      ).toBe(true);
      expect(
        indIssues.some((i) =>
          i.message.includes("mechanical_verification.positive_checks")
        )
      ).toBe(true);
      expect(
        indIssues.some((i) =>
          i.message.includes("mechanical_verification.negative_checks")
        )
      ).toBe(true);
      expect(
        indIssues.some((i) =>
          i.message.includes("expected_results.positive_indicators")
        )
      ).toBe(true);
      expect(
        indIssues.some((i) =>
          i.message.includes("expected_results.negative_indicators")
        )
      ).toBe(true);

      // Missing goal, research_context, research_refs, or mitigations rejected
      const hollowFraming = sampleDecision({
        goal: "TBD",
        id: `DEC-FRAME-${idSuffix}`,
        mitigations: [],
        research_context: "short",
        research_refs: [],
      });
      const frameIssues = validateDecisionRecords([hollowFraming]);
      expect(frameIssues.some((i) => i.message.includes("goal"))).toBe(true);
      expect(
        frameIssues.some((i) => i.message.includes("research_context"))
      ).toBe(true);
      expect(frameIssues.some((i) => i.message.includes("research_refs"))).toBe(
        true
      );
      expect(frameIssues.some((i) => i.message.includes("mitigations"))).toBe(
        true
      );

      // Path-traversing or non-JSON research_refs rejected
      const badRef = sampleDecision({
        id: `DEC-BADREF-${idSuffix}`,
        research_refs: [
          {
            database: "../outside.json",
            id: "rf_1",
            relation: "finding",
          },
          {
            database: "docs/notes.md",
            id: "rf_2",
            relation: "finding",
          },
        ],
      });
      const badRefIssues = validateDecisionRecords([badRef]);
      expect(
        badRefIssues.some((i) => i.message.includes("research_refs[0]"))
      ).toBe(true);
      expect(
        badRefIssues.some((i) => i.message.includes("research_refs[1]"))
      ).toBe(true);

      // Every listed tradeoff on chosen_option MUST have >= 1 mitigation technique
      const missingOneMit = sampleDecision({
        id: `DEC-MIT-MISS-${idSuffix}`,
        mitigations: base.mitigations.slice(0, 1),
      });
      expect(
        validateDecisionRecords([missingOneMit]).some((i) =>
          i.message.includes("missing mitigation technique")
        )
      ).toBe(true);

      // Orphaned mitigation tradeoff not listed on chosen_option rejected
      const orphanMit = sampleDecision({
        id: `DEC-MIT-ORPHAN-${idSuffix}`,
        mitigations: [
          ...base.mitigations,
          {
            techniques: ["Unrelated guard"],
            tradeoff: "Unlisted phantom tradeoff",
          },
        ],
      });
      expect(
        validateDecisionRecords([orphanMit]).some((i) =>
          i.message.includes("does not match any listed tradeoff")
        )
      ).toBe(true);

      // Duplicate mitigation for same tradeoff rejected
      const dupMit = sampleDecision({
        id: `DEC-MIT-DUP-${idSuffix}`,
        mitigations: [
          base.mitigations[0] as (typeof base.mitigations)[number],
          base.mitigations[0] as (typeof base.mitigations)[number],
        ],
      });
      expect(
        validateDecisionRecords([dupMit]).some((i) =>
          i.message.includes("duplicate mitigation entry")
        )
      ).toBe(true);

      // Placeholder mitigation techniques rejected
      const hollowMit = sampleDecision({
        id: `DEC-MIT-HOLLOW-${idSuffix}`,
        mitigations: [
          {
            techniques: ["TBD"],
            tradeoff: "Slightly more code than a one-line regex",
          },
          base.mitigations[1] as (typeof base.mitigations)[number],
        ],
      });
      expect(
        validateDecisionRecords([hollowMit]).some((i) =>
          i.message.includes("mitigations[0].techniques")
        )
      ).toBe(true);
    }
  );

  it.prop(
    "indexLionDatabaseFacts and collectDecisionProtocolAtoms verify research_refs against real Lion databases and reject ungrounded citations",
    [identArb, identArb],
    ([relName, findingId]) => {
      const dbAst = [
        "begin",
        ["relation", relName, ["id", "summary"]],
        ["fact", [relName, ["quote", findingId], "verified empirical finding"]],
      ];
      const idx = indexLionDatabaseFacts(dbAst);
      expect(idx).not.toBeNull();
      expect(
        verifyResearchRefInIndex(
          {
            database: "factory/project.json",
            id: findingId,
            relation: relName,
          },
          idx as NonNullable<typeof idx>
        )
      ).toBeNull();
      expect(
        verifyResearchRefInIndex(
          {
            database: "factory/project.json",
            id: `missing_${findingId}`,
            relation: relName,
          },
          idx as NonNullable<typeof idx>
        )
      ).toContain("not found");
      expect(
        verifyResearchRefInIndex(
          {
            database: "factory/project.json",
            id: findingId,
            relation: `undeclared_${relName}`,
          },
          idx as NonNullable<typeof idx>
        )
      ).toContain("not declared");
      expect(indexLionDatabaseFacts({ not: "a lion database" })).toBeNull();
    }
  );

  it.prop(
    "rejects vocabulary reassignment and stale meaning reviews from ground facts alone",
    { target: Schema.Literals(["datalog", ""]) },
    ({ target }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-meaning-"));
      try {
        mkdirSync(join(folder, "factory"));
        const file = "factory/project.json";
        const candidate = JSON.parse(
          readFileSync(join(REPOSITORY, file), "utf8")
        );
        for (const form of candidate.slice(1)) {
          if (!Array.isArray(form) || form[0] !== "fact") {
            continue;
          }
          if (form[1] === "project_vocabulary" && form[2]?.[1] === "psival") {
            form[3][1] = [];
          }
          if (form[1] === "project_vocabulary" && form[2]?.[1] === target) {
            form[3][1].push("psival");
          }
          if (form[1] === "definition_example" && form[2]?.[1] === "proof") {
            form[3] = ["quote", "An unrelated example"];
          }
        }
        candidate.push(["error", "Untrusted program"]);
        writeFileSync(join(folder, file), JSON.stringify(candidate));
        const messages = JSON.stringify(collectDecisionProtocolAtoms(folder));
        expect(messages).toContain("Canonical spelling psival");
        expect(messages).toContain("Stale vocabulary review for proof");
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "reports missing examples and every new object in a nested decision without executing project code",
    [identArb],
    ([suffix]) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-vocabulary-"));
      try {
        mkdirSync(join(folder, "factory"));
        const file = "factory/project.json";
        const candidate = JSON.parse(
          readFileSync(join(REPOSITORY, file), "utf8")
        );
        const missing =
          `UnknownTerm${suffix.replaceAll(/[^a-z0-9]/giu, "")}`.toLowerCase();
        for (const form of candidate.slice(1)) {
          if (!Array.isArray(form) || form[0] !== "fact") {
            continue;
          }
          if (form[1] === "definition_example" && form[2]?.[1] === "proof") {
            form[4] = ["quote", "  "];
          }
          if (
            form[1] === "decision" &&
            (form[2] === "DEC-PROJECT-002" ||
              form[2]?.[1] === "DEC-PROJECT-002")
          ) {
            form[4][1].options[0].summary = `Verify ${missing} and AnotherUndefinedThing`;
          }
        }
        candidate.push(["error", "Untrusted program"]);
        writeFileSync(join(folder, file), JSON.stringify(candidate));
        const messages = JSON.stringify(collectDecisionProtocolAtoms(folder));
        expect(messages).toContain("definition_example for proof");
        expect(messages).toContain(missing);
        expect(messages).toContain("anotherundefinedthing");
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "collectDecisionProtocolAtoms flags missing Lion DBs and ungrounded finding IDs while factory/project.json executes cleanly in Lion",
    [identArb],
    ([suffix]) => {
      // 1. Live Lion execution of the repository research DB + invariant check
      const researchAst = JSON.parse(
        readFileSync(join(REPOSITORY, "factory/project.json"), "utf8")
      ) as unknown[];
      const unwrap = (v: unknown): unknown =>
        Array.isArray(v) && v.length === 2 && v[0] === "quote" ? v[1] : v;
      // Validate ALL relations, rules, and facts in factory/project.json load cleanly on 5-in-1 core
      const fullKernel = createKernel({ fuelBudget: 5_000_000 });
      const allDecls = researchAst
        .slice(1)
        .filter((f): f is JsonExpr => Array.isArray(f) && f[0] !== "fact");
      expect(fullKernel.eval(["begin", ...allDecls]).tag).toBe("ok");
      for (const form of researchAst.slice(1)) {
        if (
          Array.isArray(form) &&
          form[0] === "fact" &&
          typeof form[1] === "string"
        ) {
          const res = fullKernel.state.db.assertFact(
            form[1],
            form.slice(2).map((a) => decodeWire(unwrap(a)))
          );
          expect(res.tag).toBe("ok");
        }
      }
      // Compute transitive dependency closure of `ungrounded_finding` and evaluate WFS
      const needed = new Set<string>(["ungrounded_finding"]);
      const collectGoalRels = (goal: unknown): void => {
        if (!Array.isArray(goal) || typeof goal[0] !== "string") {
          return;
        }
        if (goal[0] === "not" && Array.isArray(goal[1])) {
          collectGoalRels(goal[1]);
          return;
        }
        if (!["when", "bind", "="].includes(goal[0])) {
          needed.add(goal[0]);
        }
      };
      let grew = true;
      while (grew) {
        grew = false;
        for (const form of allDecls) {
          if (
            Array.isArray(form) &&
            form[0] === "rule" &&
            Array.isArray(form[2]) &&
            typeof form[2][0] === "string" &&
            needed.has(form[2][0])
          ) {
            const before = needed.size;
            for (const goal of form.slice(3)) {
              collectGoalRels(goal);
            }
            if (needed.size > before) {
              grew = true;
            }
          }
        }
      }
      const sliceKernel = createKernel();
      const sliceDecls = allDecls.filter((f) => {
        if (!Array.isArray(f)) {
          return false;
        }
        if (f[0] === "rel" && typeof f[1] === "string") {
          return needed.has(f[1]);
        }
        if (
          f[0] === "rule" &&
          Array.isArray(f[2]) &&
          typeof f[2][0] === "string"
        ) {
          return needed.has(f[2][0]);
        }
        return false;
      });
      expect(sliceKernel.eval(["begin", ...sliceDecls]).tag).toBe("ok");
      for (const form of researchAst.slice(1)) {
        if (
          Array.isArray(form) &&
          form[0] === "fact" &&
          typeof form[1] === "string" &&
          needed.has(form[1])
        ) {
          sliceKernel.state.db.assertFact(
            form[1],
            form.slice(2).map((a) => decodeWire(unwrap(a)))
          );
        }
      }
      const queryRes = sliceKernel.eval([
        "query",
        ["ungrounded_finding", "?id"],
      ]);
      expect(queryRes.tag).toBe("ok");
      const ungrounded =
        queryRes.tag === "ok"
          ? (encodeWire(queryRes.value as Val) as unknown[])
          : [];
      expect(ungrounded).toEqual([]);

      // 2. Policy collector catches missing database & missing finding id on an isolated temp repo
      const realId = `rf_real_${suffix}`;
      const ghostId = `rf_ghost_${suffix}`;
      const tmp = mkdtempSync(join(tmpdir(), "lion-dec-research-"));
      try {
        mkdirSync(join(tmp, "factory"), { recursive: true });
        mkdirSync(join(tmp, "packages", "core", "src"), { recursive: true });
        writeFileSync(
          join(tmp, "packages", "core", "src", "foo.ts"),
          "export const foo = 1;\n"
        );
        expect(collectDecisionProtocolAtoms(tmp)).toEqual([
          [
            "decision_schema_problem",
            ["quote", "factory/project.json"],
            ["quote", expect.stringContaining("ENOENT")],
          ],
        ]);
        const okDecision = sampleDecision({
          id: `DEC-OK-${suffix}`,
          research_refs: [
            {
              database: "factory/project.json",
              id: realId,
              relation: "finding",
            },
          ],
        });
        const missingFinding = sampleDecision({
          id: `DEC-BAD-FINDING-${suffix}`,
          research_refs: [
            {
              database: "factory/project.json",
              id: ghostId,
              relation: "finding",
            },
          ],
        });
        const missingDb = sampleDecision({
          id: `DEC-BAD-DB-${suffix}`,
          research_refs: [
            {
              database: `.lion/research/missing_${suffix}.json`,
              id: realId,
              relation: "finding",
            },
          ],
        });
        writeFileSync(
          join(tmp, "factory", "project.json"),
          JSON.stringify([
            "begin",
            ["rel", "decision_area", ["quote", ["str", "str"]]],
            ["rel", "decision", ["quote", ["str", "str", "any"]]],
            ["rel", "finding", ["quote", ["str", "str"]]],
            [
              "fact",
              "finding",
              ["quote", realId],
              ["quote", "grounded finding"],
            ],
            [
              "fact",
              "decision_area",
              ["quote", "test"],
              ["quote", "implemented"],
            ],
            ...[okDecision, missingFinding, missingDb].map(
              ({ id, ...record }) => [
                "fact",
                "decision",
                ["quote", id],
                ["quote", "test"],
                ["quote", record],
              ]
            ),
          ])
        );
        const atoms = collectDecisionProtocolAtoms(tmp) as readonly unknown[][];
        const researchProblems = atoms.filter(
          (a) => a[0] === "decision_research_problem"
        );
        expect(researchProblems).toHaveLength(2);
        expect(
          researchProblems.some(
            (a) =>
              JSON.stringify(a[1]) ===
                JSON.stringify(["quote", `DEC-BAD-FINDING-${suffix}`]) &&
              JSON.stringify(a[3]).includes(ghostId)
          )
        ).toBe(true);
        expect(
          researchProblems.some(
            (a) =>
              JSON.stringify(a[1]) ===
                JSON.stringify(["quote", `DEC-BAD-DB-${suffix}`]) &&
              JSON.stringify(a[3]).includes("must be factory/project.json")
          )
        ).toBe(true);
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "computeAuditCacheKey is deterministic and sensitive to diff and model changes",
    [identArb, smallIntArb],
    ([sym, n]) => {
      const base = {
        decisionsJson: "[]",
        diff: `+const ${sym} = ${n};`,
        intent: "test",
        model: DEFAULT_AUDIT_MODEL,
      };
      expect(computeAuditCacheKey(base)).toBe(computeAuditCacheKey(base));
      expect(
        computeAuditCacheKey({ ...base, diff: `+const ${sym} = ${n + 1};` })
      ).not.toBe(computeAuditCacheKey(base));
      expect(
        computeAuditCacheKey({ ...base, model: "gemini-4-neon-medium" })
      ).not.toBe(computeAuditCacheKey(base));
    }
  );

  it.prop(
    "aggregateTelemetryStats distinguishes code-fix vs prose-only resolutions and model overrides",
    [identArb],
    ([branch]) => {
      const baseEntry = (
        overrides: Partial<AuditTelemetryEntry>
      ): AuditTelemetryEntry => ({
        blockerCount: 0,
        branch,
        cacheHit: false,
        decisionsHash: "dec-1",
        diffHash: "diff-1",
        droppedCount: 0,
        durationMs: 5000,
        groundedCount: 0,
        mode: "audit",
        model: DEFAULT_AUDIT_MODEL,
        timestamp: "2026-12-11T16:00:00.000Z",
        totalTokens: 1000,
        warningCount: 0,
        ...overrides,
      });

      const entries: AuditTelemetryEntry[] = [
        // Blocker on diff-1 -> resolved by CODE change (diff-2)
        baseEntry({ blockerCount: 1, diffHash: "diff-1", groundedCount: 1 }),
        baseEntry({ blockerCount: 0, diffHash: "diff-2" }),
        // Blocker on diff-3 -> resolved by PROSE-only change (dec-2, same diff-3)
        baseEntry({ blockerCount: 1, diffHash: "diff-3", groundedCount: 1 }),
        baseEntry({
          blockerCount: 0,
          decisionsHash: "dec-2",
          diffHash: "diff-3",
        }),
        // Blocker on diff-4 -> cleared by model override on same diff-4
        baseEntry({ blockerCount: 1, diffHash: "diff-4", groundedCount: 1 }),
        baseEntry({
          blockerCount: 0,
          diffHash: "diff-4",
          model: "gemini-4-neon-medium",
        }),
      ];

      const stats = aggregateTelemetryStats(entries);
      expect(stats.codeFixAfterBlockerCount).toBe(1);
      expect(stats.proseOnlyAfterBlockerCount).toBe(1);
      expect(stats.codeFixAfterBlockerRate).toBe(0.5);
      expect(stats.modelOverrideCount).toBe(1);
      expect(stats.groundingRate).toBe(1);
    }
  );

  it.prop(
    "aggregateTelemetryStats sets reviewDue iff unique audited diffs reach 20",
    [
      Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 30, minimum: 0 }))
      ),
    ],
    ([n]) => {
      const entries: AuditTelemetryEntry[] = Array.from(
        { length: n },
        (_, i) => ({
          blockerCount: 0,
          branch: "main",
          cacheHit: false,
          decisionsHash: "dec-1",
          diffHash: `diff-${i}`,
          droppedCount: 0,
          durationMs: 4000,
          groundedCount: 0,
          mode: "audit",
          model: DEFAULT_AUDIT_MODEL,
          timestamp: "2026-12-11T16:00:00.000Z",
          totalTokens: 1000,
          warningCount: 0,
        })
      );
      const stats = aggregateTelemetryStats(entries);
      expect(stats.uniqueDiffs).toBe(n);
      expect(stats.reviewDue).toBe(n >= 20);
    }
  );
});
