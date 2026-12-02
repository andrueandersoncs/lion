import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { unexpectedNoArgCommandError } from "../../history.ts";
import {
  checkBuiltDistFreshness,
  evaluateDistFreshness,
} from "../dist-freshness.ts";
import {
  buildPlanScaffold,
  type CommitSummary,
  evaluatePlan,
  findAtRiskProbes,
  findDirectAtRiskProbes,
  findUnclaimedCommits,
  findUnquotedProbeBindingErrors,
  formatClaimScaffold,
  formatNotesSchemaError,
  formatPlanReport,
  formatSaysSchemaHint,
  PROBE_ALIAS_SUGGESTIONS,
  PROBE_BUILTIN_CHEATSHEET,
  parseAtRiskArgs,
  parseNewNoteArgs,
  probeFailureHint,
  probePathsOf,
  validateTopicFrictionLedger,
  validPlanAreas,
  writePlanScaffold,
} from "../plan.ts";
import type { Probe } from "../probes.ts";
import {
  claimsOf,
  type Notes,
  normalizeCommitReferences,
  noteCommitPrefixes,
  type Reference,
} from "../record.ts";
import {
  globBaseDir,
  REPO_PATH_OPS,
  REPO_READ_OPS,
  repositoryFunctions,
} from "../repo.ts";

const LESSON_ID_RE = /^[a-z][a-z0-9-]{2,10}$/;

const gateRefFor = (
  gateKind: "file" | "policy" | "probe",
  gateExists: boolean
): string => {
  if (gateKind === "probe") {
    return gateExists ? "probe:known-probe" : "probe:missing-probe";
  }
  if (gateKind === "policy") {
    return gateExists ? "policy:known-policy-kind" : "policy:missing-kind";
  }
  return gateExists ? "gate-file.ts" : "missing-file.ts";
};

const outcomeArb = Arbitrary.schema(
  Schema.Literals(["enabled", "disabled", "fast", "strict"])
);
const flagArb = Arbitrary.schema(Schema.Boolean);
const HEX_SUFFIX_RE = /^[0-9a-f]{8}$/;
const TOPIC_ARBITRARY_RE = /^[a-z][a-z0-9-]{2,12}$/;

describe("plan evaluation in Lion", () => {
  it.effect.prop(
    "derives plan_complete iff every expected behavior, feature, and active rule prediction matches its live probe",
    {
      actualBehavior: outcomeArb,
      actualFeature: flagArb,
      expectedBehavior: outcomeArb,
      expectedFeature: flagArb,
      includeFeatureProbe: flagArb,
      ruleHolds: flagArb,
    },
    ({
      actualBehavior,
      actualFeature,
      expectedBehavior,
      expectedFeature,
      includeFeatureProbe,
      ruleHolds,
    }) =>
      Effect.gen(function* () {
        const prose = "The pipeline uses the configured behavior and feature.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "build",
                because: "test fixture records a decision",
                chose: "configured-behavior",
                decision: "plan-test-decision",
                over: ["default-behavior"],
              },
            },
            {
              quote: prose,
              says: {
                area: "build",
                holds: ruleHolds,
                predicts: [
                  {
                    behavior: "plan-test-behavior",
                    is: expectedBehavior,
                  },
                ],
                rule: "plan-test-rule",
                statement: "Plan test rule",
              },
            },
            {
              quote: prose,
              says: {
                feature: "plan-test-feature",
                kind: "tool",
                present: expectedFeature,
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Plan test decision",
        };

        const probes: Probe[] = [
          {
            area: "build",
            case: "plan-test-behavior",
            program: ["quote", actualBehavior],
          },
          ...(includeFeatureProbe
            ? [
                {
                  feature: "plan-test-feature",
                  kind: "tool",
                  program: actualFeature,
                } satisfies Probe,
              ]
            : []),
        ];

        const report = yield* evaluatePlan(notes, probes);

        const behaviorOk = !ruleHolds || actualBehavior === expectedBehavior;
        const featureOk =
          includeFeatureProbe && actualFeature === expectedFeature;
        expect(report.complete).toBe(behaviorOk && featureOk);
        expect(report.quoteErrors).toEqual([]);

        if (!includeFeatureProbe) {
          expect(report.unprobed).toContainEqual({
            kind: "feature",
            subject: "plan-test-feature",
          });
        } else if (actualFeature !== expectedFeature) {
          expect(report.pending).toContainEqual({
            actual: String(actualFeature),
            expected: expectedFeature,
            kind: "feature",
            subject: "plan-test-feature",
          });
        }

        if (ruleHolds && actualBehavior !== expectedBehavior) {
          expect(report.pending).toContainEqual({
            actual: actualBehavior,
            expected: expectedBehavior,
            kind: "behavior",
            subject: "plan-test-behavior",
          });
        }
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "rejects plans whose claim quote is absent from the note prose",
    { expected: outcomeArb },
    ({ expected }) =>
      Effect.gen(function* () {
        const notes: Notes = {
          claims: [
            {
              quote: "unquoted sentence not in prose",
              says: {
                area: "build",
                behavior: "plan-quote-case",
                is: expected,
              },
            },
          ],
          context: "Actual prose text.",
          decision: "Actual decision text.",
          title: "Quote check test",
        };
        const probes: Probe[] = [
          {
            area: "build",
            case: "plan-quote-case",
            program: ["quote", expected],
          },
        ];
        const report = yield* evaluatePlan(notes, probes);
        expect(report.complete).toBe(false);
        expect(report.quoteErrors).toEqual(["unquoted sentence not in prose"]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "validates plan claims and referenced probes against 01-frame.src.json (Says, Area, FeatureKind)",
    {
      claimArea: Arbitrary.schema(
        Schema.Literals(["record", "build", "ui", "bogus-area"])
      ),
      featureKind: Arbitrary.schema(
        Schema.Literals(["capability", "tool", "widget"])
      ),
      probeArea: Arbitrary.schema(
        Schema.Literals(["record", "packages", "ui"])
      ),
    },
    ({ claimArea, featureKind, probeArea }) =>
      Effect.gen(function* () {
        const prose = "The plan checks schemas early.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "schema-check",
                decision: "schema-validation-decision",
                over: ["skip-schema-check"],
              },
            },
            {
              quote: prose,
              says: {
                area: claimArea,
                holds: true,
                predicts: [{ behavior: "schema-case", is: "ok" }],
                rule: "schema-rule",
                statement: "Schema rule statement",
              },
            },
            {
              quote: prose,
              says: {
                feature: "schema-feat",
                kind: featureKind,
                present: true,
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Schema validation test",
        };
        const probes: Probe[] = [
          {
            area: probeArea,
            case: "schema-case",
            program: ["quote", "ok"],
          },
          {
            feature: "schema-feat",
            kind: featureKind,
            program: true,
          },
        ];

        const report = yield* evaluatePlan(notes, probes);
        const validAreas = new Set(["record", "build", "packages"]);
        const validKinds = new Set(["capability", "tool"]);
        const expectedValid =
          validAreas.has(claimArea) &&
          validKinds.has(featureKind) &&
          validAreas.has(probeArea);

        expect(report.schemaErrors.length === 0).toBe(expectedValid);
        expect(report.complete).toBe(expectedValid);
        if (!validAreas.has(claimArea)) {
          expect(
            report.schemaErrors.some((e) => e.includes("expected shape:"))
          ).toBe(true);
        }
        if (!validKinds.has(featureKind)) {
          expect(
            report.schemaErrors.some((e) => e.includes("valid FeatureKind:"))
          ).toBe(true);
        }
        if (!validAreas.has(probeArea)) {
          expect(
            report.schemaErrors.some((e) => e.includes("valid Area:"))
          ).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "formatSaysSchemaHint emits the matching minimal valid JSON shape for every Says claim kind",
    {
      kind: Arbitrary.schema(
        Schema.Literals(["rule", "behavior", "feature", "decision", "measured"])
      ),
    },
    ({ kind }) => {
      const hint = formatSaysSchemaHint({ [kind]: "example" });
      expect(hint).toContain("expected shape:");
      expect(hint).toContain(`"${kind}"`);
      if (kind === "rule") {
        expect(hint).toContain('"holds": true');
        expect(hint).toContain('"predicts"');
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "findUnquotedProbeBindingErrors flags unquoted non-string env bindings inside string ops while allowing quoted literals and shadowed locals",
    {
      envSymbol: Arbitrary.schema(
        Schema.Literals([
          "repo/includes-normalized?",
          "repo/includes-tokens?",
          "string/includes",
          "number/add",
        ])
      ),
      op: Arbitrary.schema(
        Schema.Literals([
          "string/includes",
          "repo/includes-normalized?",
          "string/startsWith",
        ])
      ),
      quoted: flagArb,
      shadowed: flagArb,
    },
    ({ envSymbol, op, quoted, shadowed }) => {
      const env: Record<string, unknown> = {
        [envSymbol]: () => true,
        plainText: "ok",
      };
      const arg = quoted ? ["quote", envSymbol] : envSymbol;
      const program = shadowed
        ? ["begin", ["define", envSymbol, ["quote", "local"]], [op, "src", arg]]
        : ["begin", ["define", "src", ["quote", "hello"]], [op, "src", arg]];
      const probe: Probe = {
        area: "record",
        case: "lint-binding-case",
        program,
      };
      const errors = findUnquotedProbeBindingErrors([probe], env);
      const shouldFlag = !(quoted || shadowed);
      expect(errors.length === 1).toBe(shouldFlag);
      if (shouldFlag) {
        expect(errors[0]).toContain(`["quote", "${envSymbol}"]`);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "findUnclaimedCommits selects only feat/fix commits not covered by explicit prefixes or note-touching commits, and formatClaimScaffold includes short hash",
    {
      claimedByNote: flagArb,
      claimedByPrefix: flagArb,
      commitType: Arbitrary.schema(
        Schema.Literals(["feat", "fix", "chore", "docs", "refactor", "perf"])
      ),
      hexSuffix: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(HEX_SUFFIX_RE))
      ),
      scoped: flagArb,
    },
    ({ claimedByNote, claimedByPrefix, commitType, hexSuffix, scoped }) => {
      const hash = `abc${hexSuffix}0123456789`;
      const subject = `${commitType}${scoped ? "(metrics)" : ""}: sample change`;
      const commits: CommitSummary[] = [{ hash, subject }];
      const prefixes = new Set<string>(
        claimedByPrefix ? [hash.slice(0, 7)] : []
      );
      const noteTouched = new Set<string>(claimedByNote ? [hash] : []);
      const unclaimed = findUnclaimedCommits(commits, prefixes, noteTouched);
      const isFeatOrFix = commitType === "feat" || commitType === "fix";
      const expectedUnclaimed =
        isFeatOrFix && !claimedByPrefix && !claimedByNote;
      expect(unclaimed.length === 1).toBe(expectedUnclaimed);
      const scaffold = formatClaimScaffold(commits[0] as CommitSummary);
      expect(scaffold).toContain(hash.slice(0, 7));
      expect(scaffold).toContain('"commits"');
      expect(scaffold).toContain("<copy exact sentence from note prose>");
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "rejects plan notes with disallowed top-level fields against history/core.json Notes schema and names the unexpected key",
    {
      badKey: Arbitrary.schema(
        Schema.Literals(["date", "author", "status", "summary"])
      ),
    },
    ({ badKey }) =>
      Effect.gen(function* () {
        const prose = "The plan checks the outer Notes schema.";
        const baseNotes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "check-notes-schema",
                decision: "outer-notes-decision",
                over: ["skip-notes-schema"],
              },
            },
            {
              quote: prose,
              says: {
                area: "record",
                behavior: "outer-notes-case",
                is: "ok",
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Outer Notes schema test",
        };
        const badNotes = {
          ...baseNotes,
          [badKey]: "2026-12-02",
        } as unknown as Notes;
        const probes: Probe[] = [
          {
            area: "record",
            case: "outer-notes-case",
            program: ["quote", "ok"],
          },
        ];

        const okReport = yield* evaluatePlan(baseNotes, probes);
        expect(okReport.schemaErrors).toEqual([]);
        expect(okReport.complete).toBe(true);

        const badReport = yield* evaluatePlan(badNotes, probes);
        expect(badReport.complete).toBe(false);
        expect(
          badReport.schemaErrors.some(
            (e) =>
              e.includes(`unexpected field(s): ${JSON.stringify(badKey)}`) &&
              e.includes("allowed Notes fields:")
          )
        ).toBe(true);
        expect(formatNotesSchemaError(badNotes)).toContain(
          JSON.stringify(badKey)
        );
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "surfaces runtime probe error lines and literal-substring string/includes hints on failing probes in evaluatePlan and formatPlanReport",
    {
      badFn: Arbitrary.schema(
        Schema.Literals(["missing-fn-a", "missing-fn-b", "nope/op"])
      ),
      usesRegex: flagArb,
    },
    ({ badFn, usesRegex }) =>
      Effect.gen(function* () {
        const prose = "The plan surfaces probe error lines and regex hints.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "surface-probe-hints",
                decision: "probe-hint-decision",
                over: ["hide-probe-hints"],
              },
            },
            {
              quote: prose,
              says: {
                area: "record",
                behavior: "err-probe-case",
                is: "works",
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Probe hint test",
        };
        const errProbe: Probe = {
          area: "record",
          case: "err-probe-case",
          program: [badFn, 1],
        };
        const report = yield* evaluatePlan(notes, [errProbe]);
        expect(report.complete).toBe(false);
        expect(report.pending).toHaveLength(1);
        expect(report.pending[0]?.actual).toBe("error");
        expect(report.pending[0]?.hint).toContain("error:");
        expect(formatPlanReport("probe-hint-test", report)).toContain(
          "hint: error:"
        );

        const fileProbe: Probe = {
          area: "record",
          case: "file-probe-case",
          program: [
            "begin",
            ["define", "txt", ["repo/read", ".gitattributes"]],
            [
              usesRegex ? "string/matches?" : "string/includes",
              "txt",
              ["quote", "policy/friction.json"],
            ],
          ],
        };
        const hint = probeFailureHint(fileProbe, "missing");
        if (usesRegex) {
          expect(hint).toContain("string/includes");
        } else {
          expect(hint).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "buildPlanScaffold and writePlanScaffold generate schema-valid [TODO] plans for any valid topic/area and refuse invalid areas or overwrites",
    {
      area: Arbitrary.schema(
        Schema.Literals(["build", "logic", "metrics", "record", "schemas"])
      ),
      badArea: Arbitrary.schema(Schema.Literals(["tooling", "unknown-area"])),
      topic: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(TOPIC_ARBITRARY_RE))
      ),
    },
    ({ area, badArea, topic }) =>
      Effect.gen(function* () {
        expect(validPlanAreas()).toContain(area);
        expect(validPlanAreas()).not.toContain(badArea);

        const rejected = buildPlanScaffold({ area: badArea, topic });
        expect(rejected.ok).toBe(false);
        if (!rejected.ok) {
          expect(rejected.error).toContain("Valid Area values");
        }

        const parsed = parseNewNoteArgs([
          topic,
          "--area",
          area,
          "--behavior",
          `${topic}-ok`,
        ]);
        expect(parsed).toEqual({
          area,
          behavior: `${topic}-ok`,
          title: undefined,
          topic,
        });

        const built = buildPlanScaffold(parsed ?? { area, topic });
        expect(built.ok).toBe(true);
        if (!built.ok) {
          return;
        }
        const report = yield* evaluatePlan(
          built.scaffold.note,
          built.scaffold.probes
        );
        expect(report.quoteErrors).toEqual([]);
        expect(report.schemaErrors).toEqual([]);
        expect(report.unprobed).toEqual([]);
        expect(report.pending).toHaveLength(1);
        expect(report.complete).toBe(false);

        const dir = mkdtempSync(join(tmpdir(), "lion-new-note-"));
        try {
          const first = writePlanScaffold(dir, { area, topic });
          expect(first.ok).toBe(true);
          expect(first.text).toContain(PROBE_BUILTIN_CHEATSHEET);
          expect(
            existsSync(join(dir, "history", "notes", `${topic}.json`))
          ).toBe(true);
          expect(
            existsSync(
              join(dir, "history", "research", "probes", `${topic}.json`)
            )
          ).toBe(true);
          const writtenText = readFileSync(
            join(dir, "history", "notes", `${topic}.json`),
            "utf8"
          );
          const second = writePlanScaffold(dir, { area, topic });
          expect(second.ok).toBe(false);
          expect(second.text).toContain("Refusing to overwrite");
          expect(
            readFileSync(join(dir, "history", "notes", `${topic}.json`), "utf8")
          ).toBe(writtenText);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "probeFailureHint maps every PROBE_ALIAS_SUGGESTIONS mistake to its canonical stdlib builtin, hints variadic and/or on binary arity errors, and appends PROBE_BUILTIN_CHEATSHEET on generic unbound names",
    {
      aliasKey: Arbitrary.schema(
        Schema.Literals(
          Object.keys(PROBE_ALIAS_SUGGESTIONS) as [string, ...string[]]
        )
      ),
      boolOp: Arbitrary.schema(Schema.Literals(["boolean/and", "boolean/or"])),
    },
    ({ aliasKey, boolOp }) => {
      const replacement = PROBE_ALIAS_SUGGESTIONS[aliasKey];
      const aliasProbe: Probe = {
        area: "record",
        case: "alias-case",
        program: ["begin", [aliasKey, 1, 2]],
      };
      const aliasHint = probeFailureHint(
        aliasProbe,
        "error",
        `error: Nothing is bound to "${aliasKey}".`
      );
      expect(aliasHint).toContain(replacement);
      expect(aliasHint).toContain(aliasKey);

      const quotedProbe: Probe = {
        area: "record",
        case: "quoted-case",
        program: ["begin", ["quote", [aliasKey, 1, 2]], ["foo/missing", 1]],
      };
      const genericHint = probeFailureHint(
        quotedProbe,
        "error",
        'error: Nothing is bound to "foo/missing".'
      );
      expect(genericHint).toContain(PROBE_BUILTIN_CHEATSHEET);

      const arityProbe: Probe = {
        area: "record",
        case: "arity-case",
        program: [boolOp, true, true, true],
      };
      const arityHint = probeFailureHint(
        arityProbe,
        "error",
        `error: "${boolOp}" takes 2 arguments but got 3.`
      );
      expect(arityHint).toContain('["and", ...]');
      expect(arityHint).toContain('["or", ...]');
    },
    { arbitrary: { runs: 28 } }
  );

  it.prop(
    "validateTopicFrictionLedger checks source, status, cross-file duplicate IDs, and promoted gate backing",
    {
      dupMode: Arbitrary.schema(
        Schema.Literals(["none", "self", "legacy", "peer"])
      ),
      gateExists: flagArb,
      gateKind: Arbitrary.schema(Schema.Literals(["probe", "policy", "file"])),
      id: Arbitrary.schema(Schema.String.check(Schema.isPattern(LESSON_ID_RE))),
      source: Arbitrary.schema(Schema.Literals(["human", "agent", "bot"])),
      status: Arbitrary.schema(
        Schema.Literals(["open", "promoted", "wontfix", "retired"])
      ),
    },
    ({ dupMode, gateExists, gateKind, id, source, status }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-plan-friction-"));
      try {
        mkdirSync(join(root, "policy/friction"), { recursive: true });
        writeFileSync(
          join(root, "policy/repo-invariants.json"),
          JSON.stringify([
            "begin",
            [
              "rule",
              ["policy_violation", "known-policy-kind", "?s", "?d"],
              ["fact", "x"],
            ],
          ])
        );
        if (gateKind === "file" && gateExists) {
          writeFileSync(join(root, "gate-file.ts"), "export const ok = 1;\n");
        }
        const gateRef = gateRefFor(gateKind, gateExists);

        const lesson = [
          "friction_lesson",
          id,
          source,
          "process",
          status,
          "packages/history/src/plan.ts",
          gateRef,
        ];
        const topicAtoms = dupMode === "self" ? [lesson, lesson] : [lesson];
        writeFileSync(
          join(root, "policy/friction/demo-topic.json"),
          JSON.stringify(["begin", ["fact", ...topicAtoms]])
        );
        if (dupMode === "legacy") {
          writeFileSync(
            join(root, "policy/friction.json"),
            JSON.stringify(["begin", ["fact", lesson]])
          );
        } else if (dupMode === "peer") {
          writeFileSync(
            join(root, "policy/friction/other-topic.json"),
            JSON.stringify(["begin", ["fact", lesson]])
          );
        }

        const probes: Probe[] = [
          {
            area: "process",
            case: "known-probe",
            program: ["quote", "ok"],
          },
        ];

        expect(
          validateTopicFrictionLedger(root, "absent-topic", probes)
        ).toEqual([]);

        const errors = validateTopicFrictionLedger(root, "demo-topic", probes);
        const validSource = source === "human" || source === "agent";
        const validStatus =
          status === "open" || status === "promoted" || status === "wontfix";
        const hasDup = dupMode !== "none";
        const unbackedPromoted = status === "promoted" && !gateExists;

        expect(errors.some((e) => e.includes("invalid source"))).toBe(
          !validSource
        );
        expect(errors.some((e) => e.includes("invalid status"))).toBe(
          !validStatus
        );
        expect(
          errors.some((e) => e.includes("duplicate friction_lesson"))
        ).toBe(hasDup);
        expect(errors.some((e) => e.includes("unbacked gate"))).toBe(
          unbackedPromoted
        );
        if (validSource && validStatus && !hasDup && !unbackedPromoted) {
          expect(errors).toEqual([]);
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "validateTopicFrictionLedger rejects malformed JSON, non-begin programs, and malformed friction_lesson atoms",
    {
      badBody: Arbitrary.schema(
        Schema.Literals([
          "{not json",
          '{"not": "an array"}',
          '["begin", ["rule", ["x"]]]',
          '["begin", ["fact", ["friction_lesson", "short"]]]',
        ])
      ),
    },
    ({ badBody }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-plan-friction-bad-"));
      try {
        mkdirSync(join(root, "policy/friction"), { recursive: true });
        writeFileSync(join(root, "policy/friction/bad-topic.json"), badBody);
        const errors = validateTopicFrictionLedger(root, "bad-topic", []);
        expect(errors.length).toBeGreaterThan(0);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "REPO_READ_OPS matches repositoryFunctions keys and probePathsOf / findAtRiskProbes match exact files and repo/files globs",
    {
      stem: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      touchesTarget: flagArb,
    },
    ({ stem, touchesTarget }) => {
      const fns = repositoryFunctions(tmpdir(), {});
      expect(Object.keys(fns).sort()).toEqual([...REPO_READ_OPS].sort());
      for (const op of REPO_PATH_OPS) {
        expect(REPO_READ_OPS).toContain(op);
      }

      const targetFile = `packages/metrics/src/${stem}.ts`;
      const globFile = `policy/friction/${stem}.json`;
      const probes = [
        {
          file: "history/research/probes/a.json",
          probe: {
            area: "metrics",
            case: "exact-probe",
            program: ["repo/read", targetFile],
          } satisfies Probe,
        },
        {
          file: "history/research/probes/b.json",
          probe: {
            area: "metrics",
            case: "glob-probe",
            program: ["repo/files", "policy/friction/*.json"],
          } satisfies Probe,
        },
      ];
      expect(probePathsOf(probes[0]?.probe.program)).toEqual([targetFile]);
      expect(probePathsOf(probes[1]?.probe.program)).toEqual([
        "policy/friction",
      ]);

      const changed = touchesTarget
        ? [targetFile, globFile]
        : ["packages/core/src/unrelated.ts"];
      const hit = findAtRiskProbes(probes, changed);
      expect(hit.map((h) => h.file)).toEqual(
        touchesTarget
          ? ["history/research/probes/a.json", "history/research/probes/b.json"]
          : []
      );
    }
  );

  it.effect.prop(
    "evaluates history/core.json undecided_record and unknown_decision rules directly during evaluatePlan",
    {
      hasDecisionClaim: flagArb,
      hasTitle: flagArb,
      refKnown: flagArb,
      refTarget: Arbitrary.schema(
        Schema.Literals(["existing-rec", "other-rec", "missing-rec"])
      ),
    },
    ({ hasDecisionClaim, hasTitle, refKnown, refTarget }) =>
      Effect.gen(function* () {
        const prose = "The plan checks history/core.json record invariants.";
        const notes: Notes = {
          claims: [
            ...(hasDecisionClaim
              ? [
                  {
                    quote: prose,
                    says: {
                      area: "record",
                      because: "keeps record decided",
                      chose: "core-rules",
                      decision: "core-rules-check",
                      over: ["ad-hoc"],
                    },
                  },
                ]
              : []),
            {
              decisions: [refTarget],
              quote: prose,
              says: {
                area: "record",
                behavior: "core-invariant-case",
                is: "works",
              },
            },
          ],
          context: prose,
          decision: prose,
          ...(hasTitle ? { title: "Core rules invariant test" } : {}),
        };
        const probes: Probe[] = [
          {
            area: "record",
            case: "core-invariant-case",
            program: ["quote", "works"],
          },
        ];
        const knownRecordIds = new Set<string>(refKnown ? [refTarget] : []);
        const report = yield* evaluatePlan(notes, probes, undefined, {
          knownRecordIds,
          notePath: "history/notes/core-rules-demo.json",
        });

        const expectUndecided = hasTitle && !hasDecisionClaim;
        const expectUnknownDecision = !refKnown;
        expect(
          report.schemaErrors.some((e) => e.includes("undecided_record"))
        ).toBe(expectUndecided);
        expect(
          report.schemaErrors.some((e) => e.includes("unknown_decision"))
        ).toBe(expectUnknownDecision);
        expect(report.complete).toBe(
          !(expectUndecided || expectUnknownDecision)
        );
      }),
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "unexpectedNoArgCommandError rejects stray positional args on check/write with a bunx vitest run hint and permits other commands",
    {
      arg: Arbitrary.schema(
        Schema.Literals(["src/tests/plan.test.ts", "foo", "--watch"])
      ),
      command: Arbitrary.schema(
        Schema.Literals(["check", "write", "plan", "ask", "merge-probes"])
      ),
      hasArgs: flagArb,
    },
    ({ arg, command, hasArgs }) => {
      const err = unexpectedNoArgCommandError(command, hasArgs ? [arg] : []);
      if ((command === "check" || command === "write") && hasArgs) {
        expect(err).toBeDefined();
        expect(err).toContain(arg);
        expect(err).toContain("bunx vitest run");
      } else {
        expect(err).toBeUndefined();
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "evaluateDistFreshness and checkBuiltDistFreshness fail fast iff non-test src/ is newer than dist/ (or dist/ is missing)",
    {
      distOffsetSec: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 }))
      ),
      distPresent: flagArb,
      srcPresent: flagArb,
      testNewer: flagArb,
    },
    ({ distOffsetSec, distPresent, srcPresent, testNewer }) => {
      const baseMs = 1_700_000_000_000;
      const srcMtimeMs = srcPresent ? baseMs : undefined;
      const distMtimeMs = distPresent
        ? baseMs + distOffsetSec * 1000
        : undefined;
      const pure = evaluateDistFreshness([
        {
          distMtimeMs,
          name: "@lionlang/core",
          newestSrcFile: "packages/core/src/a.ts",
          srcMtimeMs,
        },
      ]);
      const expectStale = srcPresent && (!distPresent || distOffsetSec < 0);
      expect(pure.ok).toBe(!expectStale);
      if (expectStale) {
        expect(pure.message).toContain("bun run build");
      }

      const root = mkdtempSync(join(tmpdir(), "lion-dist-fresh-"));
      try {
        if (srcPresent) {
          mkdirSync(join(root, "packages/core/src/tests"), { recursive: true });
          const srcFile = join(root, "packages/core/src/a.ts");
          writeFileSync(srcFile, "export const x = 1;\n");
          utimesSync(srcFile, baseMs / 1000, baseMs / 1000);
          if (testNewer) {
            const testFile = join(root, "packages/core/src/tests/a.test.ts");
            writeFileSync(testFile, "export {};\n");
            utimesSync(
              testFile,
              (baseMs + 60_000) / 1000,
              (baseMs + 60_000) / 1000
            );
          }
        }
        if (distPresent) {
          mkdirSync(join(root, "packages/core/dist"), { recursive: true });
          const distFile = join(root, "packages/core/dist/a.mjs");
          writeFileSync(distFile, "export const x = 1;\n");
          const distSec = (baseMs + distOffsetSec * 1000) / 1000;
          utimesSync(distFile, distSec, distSec);
        }
        const disk = checkBuiltDistFreshness(root, [
          {
            distDir: "packages/core/dist",
            name: "@lionlang/core",
            srcDir: "packages/core/src",
          },
        ]);
        expect(disk.ok).toBe(!expectStale);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "parseAtRiskArgs selects staged vs ref mode and globBaseDir normalizes leading ./ and glob suffixes identically",
    {
      dir: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      hasLeadingDot: flagArb,
      ref: Arbitrary.schema(Schema.Literals(["HEAD", "main", "HEAD~1"])),
      staged: flagArb,
    },
    ({ dir, hasLeadingDot, ref, staged }) => {
      expect(parseAtRiskArgs(staged ? ["--staged"] : [ref])).toEqual(
        staged ? { kind: "staged" } : { kind: "ref", ref }
      );
      expect(parseAtRiskArgs([])).toEqual({ kind: "ref", ref: "HEAD" });
      const prefix = hasLeadingDot ? "./" : "";
      expect(globBaseDir(`${prefix}policy/${dir}/*.json`)).toBe(
        `policy/${dir}`
      );
      expect(globBaseDir(`${prefix}*.json`)).toBe(".");
      expect(globBaseDir(`${prefix}packages/${dir}`)).toBe(`packages/${dir}`);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "noteCommitPrefixes honors top-level notes.commits, per-claim overrides, and both string and { commit, quote } References identically to record.ts claimsOf",
    {
      claimHash: Arbitrary.schema(
        Schema.Literals([
          "20bcc0f481a3e0ba8eddafa64f6cb6041fe41328",
          "9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d",
        ])
      ),
      claimOverridesTopLevel: flagArb,
      claimUsesObjectRef: flagArb,
      topLevelHash: Arbitrary.schema(
        Schema.Literals([
          "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
          "abcdef0123456789abcdef0123456789abcdef01",
        ])
      ),
      topLevelUsesObjectRef: flagArb,
    },
    ({
      claimHash,
      claimOverridesTopLevel,
      claimUsesObjectRef,
      topLevelHash,
      topLevelUsesObjectRef,
    }) => {
      const topPrefix = topLevelHash.slice(0, 7);
      const claimPrefix = claimHash.slice(0, 7);
      const topRef: Reference = topLevelUsesObjectRef
        ? { commit: topPrefix, quote: "quoted subject" }
        : topPrefix;
      const claimRef: Reference = claimUsesObjectRef
        ? { commit: claimPrefix, quote: "claim quote" }
        : claimPrefix;
      const notes: Notes = {
        claims: [
          {
            ...(claimOverridesTopLevel ? { commits: [claimRef] } : {}),
            quote: "Example claim.",
            says: { area: "record", behavior: "demo", is: "works" },
          },
        ],
        commits: [topRef],
      };

      const extracted = new Set(noteCommitPrefixes(notes));
      const fromClaimsOf = new Set(
        claimsOf("history/notes/demo.json", notes).flatMap((claim) =>
          normalizeCommitReferences(claim.commits).map((ref) => ref.prefix)
        )
      );
      expect(extracted).toEqual(fromClaimsOf);

      const activeHash = claimOverridesTopLevel ? claimHash : topLevelHash;
      const unclaimed = findUnclaimedCommits(
        [{ hash: activeHash, subject: "feat(agent): cited commit" }],
        extracted,
        new Set()
      );
      expect(unclaimed).toEqual([]);
    },
    { arbitrary: { runs: 32 } }
  );

  it.prop(
    "findDirectAtRiskProbes selects only non-repo/run probes directly reading changedFiles, respects excludeKeys, deduplicates by probeKey, and formatPlanReport prints [AT-RISK]",
    {
      excludeDirect: flagArb,
      targetFile: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/merge-generated.ts",
          "packages/history/src/plan.ts",
        ])
      ),
      touchesTarget: flagArb,
    },
    ({ excludeDirect, targetFile, touchesTarget }) => {
      const directProbe: Probe = {
        area: "metrics",
        case: "direct-file-probe",
        program: ["string/includes", ["repo/read", targetFile], "export"],
      };
      const repoRunProbe: Probe = {
        area: "metrics",
        case: "slow-run-probe",
        program: [
          "begin",
          ["repo/read", targetFile],
          ["repo/run", "docs-check"],
        ],
      };
      const globProbe: Probe = {
        area: "metrics",
        case: "repo-wide-glob",
        program: ["repo/files", "*.json"],
      };
      const located = [
        { file: "history/research/probes/a.json", probe: directProbe },
        { file: "history/research/probes/dup.json", probe: directProbe },
        { file: "history/research/probes/run.json", probe: repoRunProbe },
        { file: "history/research/probes/glob.json", probe: globProbe },
      ];
      const changed = touchesTarget ? [targetFile] : ["unrelated.ts"];
      const exclude = new Set<string>(
        excludeDirect ? ["behavior:direct-file-probe"] : []
      );
      const selected = findDirectAtRiskProbes(located, changed, exclude);
      const expectHit = touchesTarget && !excludeDirect;
      expect(selected.map((s) => s.file)).toEqual(
        expectHit ? ["history/research/probes/a.json"] : []
      );

      const formatted = formatPlanReport("demo-plan", {
        atRiskErrors: ["behavior:direct-file-probe (a.json): regressed"],
        complete: false,
        pending: [],
        quoteErrors: [],
        satisfied: [],
        schemaErrors: [],
        unprobed: [],
      });
      expect(formatted).toContain("[AT-RISK] behavior:direct-file-probe");
      expect(formatted).toContain("1 at-risk regressions");
    },
    { arbitrary: { runs: 24 } }
  );
});
