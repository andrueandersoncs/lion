/**
 * Property-based tests and formal Lion/TLA+ verification for Pillar 10
 * (`skills-dedup-and-grounded-text-primitives`):
 * - Shared `skills/lion-research/evals/grade-lib.mjs` collapsing 5 copy-pasted graders
 * - Standalone `skills/lion-research` (`check-report.mjs` symlink `isMain`, 15-var `cleanGitEnv`)
 * - Unified `research/probes/safe-runner.mjs` (`probeHeader`, `measureMs`, `measureMsAsync`)
 * - 5-way typographic quote normalization parity across core, both skills, agent, and site-runtime
 * - Formal Lion proofs (`proof/prove`, `proof/smt`, `proof/bounds`, `proof/valid?`) and
 *   TLA+ behavioral protocol (`proof/invariant`, negative `proof/bmc`, `proof/liveness`, `proof/refines`)
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  normalizeGroundingQuote,
  stripCitationMarkers,
} from "@lionlang/agent/grounding";
import { normalizeText } from "@lionlang/core/modules/string";
import { Arbitrary, Effect, Schema } from "effect";
import {
  measureMs,
  measureMsAsync,
  probeHeader,
} from "../../../../research/probes/safe-runner.mjs";
import { normalizeResearchText } from "../../../site-runtime/src/research-markdown.ts";
import { evaluate, load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const RESEARCH_SKILL = join(REPOSITORY, "skills/lion-research");
const REASONING_SKILL = join(REPOSITORY, "skills/lion-reasoning");

const EVAL_CASES = [
  "audits-merger-bounds",
  "audits-orbital-portfolio",
  "investigates-incident-sla",
  "reconciles-coupled-ledger",
  "verifies-company-figures",
] as const;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const TYPOGRAPHIC_TOKENS = [
  "alpha",
  "beta",
  "42%",
  "\u2018quoted\u2019",
  "\u201aalt\u201b",
  "5\u2032",
  "\u201cdouble\u201d",
  "\u201ealt2\u201f",
  "9\u2033",
  "a\u2010b",
  "c\u2013d",
  "e\u2014f",
  "g\u2015h",
  "x\u2212y",
  "wait\u2026",
  "\ufb01gure",
  "  \t\n  ",
] as const;

const typographicTextArb = Arbitrary.map(
  Arbitrary.array(intBetween(0, TYPOGRAPHIC_TOKENS.length - 1), {
    maxLength: 14,
    minLength: 1,
  }),
  (indices) => indices.map((i) => TYPOGRAPHIC_TOKENS[i] ?? "x").join(" ")
);

const CITATION_ID_RE = /^[a-z0-9_]{3,10}$/;
const CUSTOM_KEY_RE = /^USER_VAR_[A-Z]{3,8}$/;
const CUSTOM_VAL_RE = /^[a-z0-9_-]{2,12}$/;

describe("skills-dedup-and-grounded-text-primitives", () => {
  it.effect.prop(
    "5-way typographic quote normalizer parity and idempotence across core, skills, agent, and site-runtime",
    {
      citationId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(CITATION_ID_RE))
      ),
      text: typographicTextArb,
    },
    ({ citationId, text }) =>
      Effect.promise(async () => {
        const researchQuotes = (await import(
          join(RESEARCH_SKILL, "scripts/check-quotes.mjs")
        )) as { readonly normalize: (s: string) => string };
        const reasoningLib = (await import(
          join(REASONING_SKILL, "scripts/lib.mjs")
        )) as { readonly normalize: (s: string) => string };

        const fromCore = normalizeText(text);
        const fromResearchSkill = researchQuotes.normalize(text);
        const fromReasoningSkill = reasoningLib.normalize(text);
        const fromAgent = normalizeGroundingQuote(text);
        const fromSiteRuntime = normalizeResearchText(text);

        expect(fromResearchSkill).toBe(fromCore);
        expect(fromReasoningSkill).toBe(fromCore);
        expect(fromAgent).toBe(fromCore);
        expect(fromSiteRuntime).toBe(fromCore);
        expect(stripCitationMarkers(`${text} [^${citationId}]`)).toBe(fromCore);
        expect(normalizeText(fromCore)).toBe(fromCore);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "grade-lib.mjs collapses all 5 eval graders cleanly and preserves stage verdicts",
    {
      caseIdx: intBetween(0, EVAL_CASES.length - 1),
      missingQuotes: intBetween(0, 3),
    },
    ({ caseIdx, missingQuotes }) =>
      Effect.promise(async () => {
        const caseName = EVAL_CASES[caseIdx] ?? EVAL_CASES[0];
        const mod = (await import(
          join(RESEARCH_SKILL, "evals", caseName, "grade.mjs")
        )) as {
          readonly STAGES: readonly string[];
          readonly answers: () => readonly Record<string, unknown>[];
          readonly queriesOf: (
            checks: readonly Record<string, unknown>[]
          ) => Record<string, unknown>;
          readonly verdicts: (
            checks: readonly Record<string, unknown>[],
            found: Record<string, unknown>
          ) => readonly { readonly check: string; readonly pass: boolean }[];
        };

        expect(mod.STAGES).toEqual([
          "reading",
          "framing",
          "conclusions",
          "page",
          "report",
        ]);
        const checks = mod.answers();
        expect(checks.length).toBeGreaterThan(0);
        expect(Object.keys(mod.queriesOf(checks)).length).toBeGreaterThan(0);

        const sample = mod.verdicts(
          [{ check: "quotes-check", quotes: true, stage: "reading" }],
          { files: [], quotes: { missing: missingQuotes } }
        );
        expect(sample[0]?.pass).toBe(missingQuotes === 0);

        const totalLoc =
          readFileSync(
            join(RESEARCH_SKILL, "evals/grade-lib.mjs"),
            "utf8"
          ).split("\n").length +
          EVAL_CASES.reduce(
            (sum, name) =>
              sum +
              readFileSync(
                join(RESEARCH_SKILL, "evals", name, "grade.mjs"),
                "utf8"
              ).split("\n").length,
            0
          );
        expect(totalLoc).toBeLessThan(400);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "replay.mjs cleanGitEnv strips all 15 git repo-override env vars while keeping arbitrary user env vars",
    {
      customKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(CUSTOM_KEY_RE))
      ),
      customVal: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(CUSTOM_VAL_RE))
      ),
    },
    ({ customKey, customVal }) =>
      Effect.promise(async () => {
        const replayMod = (await import(
          join(RESEARCH_SKILL, "scripts/replay.mjs")
        )) as {
          readonly REPO_GIT_ENV_KEYS: ReadonlySet<string>;
          readonly cleanGitEnv: (
            env?: Record<string, string | undefined>
          ) => Record<string, string | undefined>;
        };
        expect(replayMod.REPO_GIT_ENV_KEYS.size).toBe(15);
        expect(replayMod.REPO_GIT_ENV_KEYS.has("GIT_IMPLICIT_WORK_TREE")).toBe(
          true
        );
        const syntheticEnv: Record<string, string> = {
          [customKey]: customVal,
        };
        for (const k of replayMod.REPO_GIT_ENV_KEYS) {
          syntheticEnv[k] = "/poisoned/git";
        }
        const cleaned = replayMod.cleanGitEnv(syntheticEnv);
        expect(cleaned[customKey]).toBe(customVal);
        for (const k of replayMod.REPO_GIT_ENV_KEYS) {
          expect(cleaned[k]).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it("check-report.mjs runs cleanly when invoked through a symlink via shared isMain", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-check-report-link-"));
    try {
      const linkPath = join(dir, "check-report.mjs");
      symlinkSync(join(RESEARCH_SKILL, "scripts/check-report.mjs"), linkPath);
      const ran = spawnSync(process.execPath, [linkPath], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(ran.status).toBe(2);
      expect(ran.stderr).toContain("Usage: node check-report.mjs");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.effect.prop(
    "safe-runner.mjs probeHeader, measureMs, and measureMsAsync maintain timing and metadata invariants",
    {
      runs: intBetween(1, 5),
      seed: intBetween(1, 1000),
    },
    ({ runs, seed }) =>
      Effect.promise(async () => {
        const liveHeader = probeHeader(REPOSITORY, {
          day: "2026-12-06",
          title: "Test Audit",
        });
        expect(liveHeader.commit).not.toBe("unknown");
        expect(liveHeader.coreVersion).not.toBe("unknown");
        expect(liveHeader.day).toBe("2026-12-06");
        expect(liveHeader.line).toContain("Test Audit");

        const timed = measureMs((i) => seed + i, runs);
        expect(timed.samples).toHaveLength(runs);
        expect(timed.minMs).toBeLessThanOrEqual(timed.medianMs);
        expect(timed.medianMs).toBeLessThanOrEqual(timed.maxMs);
        expect(timed.ms).toBe(Number(timed.medianMs.toFixed(2)));
        expect(timed.result).toBe(seed + runs - 1);

        const timedAsync = await measureMsAsync(
          async (i) => seed * 2 + i,
          runs
        );
        expect(timedAsync.samples).toHaveLength(runs);
        expect(timedAsync.minMs).toBeLessThanOrEqual(timedAsync.medianMs);
        expect(timedAsync.medianMs).toBeLessThanOrEqual(timedAsync.maxMs);
        expect(timedAsync.result).toBe(seed * 2 + runs - 1);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "formal Lion proofs (prove, smt, bounds, valid?) and TLA+ sync/isolation protocol (invariant, negative bmc, liveness, refines) verify cleanly",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const formalProgram = [
          "begin",
          // 1. proof/bounds: collapsing 5 copy-pasted 207-LOC graders saves >= 673 LOC
          [
            "define",
            "grader_savings",
            [
              "proof/bounds",
              "?saved",
              [
                "and",
                ["schema/fits?", "?lib_loc", "value/integer?"],
                ["schema/fits?", "?wrapper_loc", "value/integer?"],
                ["number/greaterThanOrEqualTo", "?lib_loc", 180],
                ["number/lessThanOrEqualTo", "?lib_loc", 240],
                ["number/greaterThanOrEqualTo", "?wrapper_loc", 15],
                ["number/lessThanOrEqualTo", "?wrapper_loc", 25],
                [
                  "=",
                  "?saved",
                  [
                    "number/subtract",
                    1038,
                    [
                      "number/add",
                      "?lib_loc",
                      ["number/multiply", 5, "?wrapper_loc"],
                    ],
                  ],
                ],
              ],
            ],
          ],
          // 2. proof/prove + proof/smt: zero drift across all 5 surfaces iff synced == 5
          [
            "define",
            "zero_drift_prove",
            [
              "proof/prove",
              [
                "not",
                [
                  "exists",
                  ["?synced", "?drifted"],
                  [
                    "and",
                    ["schema/fits?", "?synced", "value/integer?"],
                    ["schema/fits?", "?drifted", "value/integer?"],
                    ["number/greaterThanOrEqualTo", "?synced", 0],
                    ["number/lessThanOrEqualTo", "?synced", 5],
                    ["=", "?drifted", ["number/subtract", 5, "?synced"]],
                    ["=", "?synced", 5],
                    ["not", ["=", "?drifted", 0]],
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "zero_drift_smt",
            [
              "proof/smt",
              {
                formula: [
                  "quote",
                  [
                    "and",
                    ["=", "?synced", 5],
                    ["=", "?drifted", ["number/subtract", 5, "?synced"]],
                    ["not", ["=", "?drifted", 0]],
                  ],
                ],
                vars: {
                  drifted: "value/integer?",
                  synced: "value/integer?",
                },
              },
            ],
          ],
          // 3. TLA+ Inductive Invariant: safe sync transitions keep workspaceImports == 0 and synced in [0, 5]
          [
            "define",
            "sync_invariant",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "ws"], 0],
                    ["=", ["object/get", "s", "synced"], 5],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "ws"], 0],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "synced"],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "synced"],
                      5,
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    [
                      "and",
                      ["number/greaterThan", ["object/get", "s", "synced"], 0],
                      [
                        "=",
                        ["object/get", "s2", "ws"],
                        ["object/get", "s", "ws"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "synced"],
                        ["number/subtract", ["object/get", "s", "synced"], 1],
                      ],
                    ],
                    [
                      "and",
                      ["number/lessThan", ["object/get", "s", "synced"], 5],
                      [
                        "=",
                        ["object/get", "s2", "ws"],
                        ["object/get", "s", "ws"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "synced"],
                        ["number/add", ["object/get", "s", "synced"], 1],
                      ],
                    ],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "ws"],
                        ["object/get", "s", "ws"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "synced"],
                        ["object/get", "s", "synced"],
                      ],
                    ],
                  ],
                ],
                vars: { synced: "value/integer?", ws: "value/integer?" },
              },
            ],
          ],
          // 4. Negative proof/bmc: injected buggy action importing @lionlang/* violates ws == 0
          [
            "define",
            "buggy_import_bmc",
            [
              "proof/bmc",
              {
                bound: 3,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "ws"], 0],
                    ["=", ["object/get", "s", "synced"], 5],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "ws"],
                      ["number/add", ["object/get", "s", "ws"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "synced"],
                      ["object/get", "s", "synced"],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", "ws"], 0],
                ],
                vars: { synced: "value/integer?", ws: "value/integer?" },
              },
            ],
          ],
          // 5. Liveness with weak fairness (wf): stuttering blocks convergence without WF, WF(sync_one) proves convergence to synced == 5
          [
            "define",
            "sync_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "s"],
                [
                  [
                    "and",
                    ["=", "act", "sync_one"],
                    ["number/lessThan", "s", 5],
                  ],
                  ["number/add", "s", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "live_no_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "sync_one"],
                init: ["array/make", 3],
                p: ["lambda", ["s"], ["=", "s", 3]],
                q: ["lambda", ["s"], ["=", "s", 5]],
                step: "sync_step",
              },
            ],
          ],
          [
            "define",
            "live_with_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "sync_one"],
                init: ["array/make", 3],
                p: ["lambda", ["s"], ["=", "s", 3]],
                q: ["lambda", ["s"], ["=", "s", 5]],
                step: "sync_step",
                wf: ["array/make", "sync_one"],
              },
            ],
          ],
          // 6. Refinement: concrete 5-surface sync protocol refines abstract 2-state {0=drifted, 1=synced}
          [
            "define",
            "abs_step",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "a"],
                [["and", ["=", "act", "converge"], ["=", "a", 0]], 1],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "sync_refines",
            [
              "proof/refines",
              {
                abstract: {
                  actions: ["array/make", "stutter", "converge"],
                  init: ["array/make", 0],
                  step: "abs_step",
                },
                concrete: {
                  actions: ["array/make", "stutter", "sync_one"],
                  init: ["array/make", 3],
                  step: "sync_step",
                },
                map: [
                  "lambda",
                  ["s"],
                  ["cond", [["=", "s", 5], 1], ["else", 0]],
                ],
              },
            ],
          ],
          {
            boundsValid: ["proof/valid?", "grader_savings", { atLeast: 673 }],
            buggyBmcProved: ["object/get", "buggy_import_bmc", "proved"],
            invariantProved: ["object/get", "sync_invariant", "proved"],
            invariantValid: ["proof/valid?", "sync_invariant"],
            liveNoWfHolds: ["object/get", "live_no_wf", "holds"],
            liveWithWfHolds: ["object/get", "live_with_wf", "holds"],
            liveWithWfValid: ["proof/valid?", "live_with_wf"],
            proveOk: ["object/get", "zero_drift_prove", "proved"],
            proveValid: ["proof/valid?", "zero_drift_prove"],
            refinesHolds: ["object/get", "sync_refines", "refines"],
            refinesValid: ["proof/valid?", "sync_refines"],
            smtProved: ["object/get", "zero_drift_smt", "proved"],
            smtSatisfiable: ["object/get", "zero_drift_smt", "satisfiable"],
            smtValid: ["proof/valid?", "zero_drift_smt"],
          },
        ];

        const res = yield* evaluate(lion, formalProgram);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.value).toEqual({
            boundsValid: true,
            buggyBmcProved: false,
            invariantProved: true,
            invariantValid: true,
            liveNoWfHolds: false,
            liveWithWfHolds: true,
            liveWithWfValid: true,
            proveOk: true,
            proveValid: true,
            refinesHolds: true,
            refinesValid: true,
            smtProved: true,
            smtSatisfiable: false,
            smtValid: true,
          });
        }
      })
  );
});
