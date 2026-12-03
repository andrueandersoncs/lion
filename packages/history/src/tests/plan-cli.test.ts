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
import {
  needsFreshDistForCommand,
  unexpectedNoArgCommandError,
} from "../../history.ts";
import {
  checkBuiltDistFreshness,
  evaluateDistFreshness,
} from "../dist-freshness.ts";
import {
  buildPlanScaffold,
  type CommitSummary,
  evaluatePlan,
  findUnclaimedCommits,
  formatClaimScaffold,
  PROBE_BUILTIN_CHEATSHEET,
  parseNewNoteArgs,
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

const LESSON_ID_RE = /^[a-z][a-z0-9-]{2,10}$/;
const HEX_SUFFIX_RE = /^[0-9a-f]{8}$/;
const TOPIC_ARBITRARY_RE = /^[a-z][a-z0-9-]{2,12}$/;
const flagArb = Arbitrary.schema(Schema.Boolean);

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

describe("history CLI helpers, scaffolding, friction ledgers, and unclaimed commits", () => {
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

        const parsedWithFriction = parseNewNoteArgs([
          topic,
          "--area",
          area,
          "--friction",
        ]);
        expect(parsedWithFriction?.friction).toBe(true);
        const frictionDir = mkdtempSync(join(tmpdir(), "lion-new-note-fr-"));
        try {
          const created = writePlanScaffold(frictionDir, {
            area,
            friction: true,
            topic,
          });
          expect(created.ok).toBe(true);
          const frictionFile = join(
            frictionDir,
            "policy",
            "friction",
            `${topic}.json`
          );
          expect(existsSync(frictionFile)).toBe(true);
          expect(readFileSync(frictionFile, "utf8")).toContain(
            "friction_lesson"
          );
          const dup = writePlanScaffold(frictionDir, {
            area,
            friction: true,
            topic,
          });
          expect(dup.ok).toBe(false);
          expect(dup.text).toContain("Refusing to overwrite");
        } finally {
          rmSync(frictionDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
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
    "needsFreshDistForCommand requires fresh built dist/ for Lion-evaluating history commands and skips lightweight git/file commands",
    {
      command: Arbitrary.schema(
        Schema.Literals([
          "ask",
          "at-risk",
          "check",
          "merge-probes",
          "new-note",
          "plan",
          "unclaimed",
          "write",
        ])
      ),
    },
    ({ command }) => {
      const expected =
        command === "ask" ||
        command === "at-risk" ||
        command === "check" ||
        command === "plan" ||
        command === "write";
      expect(needsFreshDistForCommand(command)).toBe(expected);
    },
    { arbitrary: { runs: 24 } }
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
    "checkBuiltDistFreshness dynamically discovers all dist-producing packages and flags stale package.json manifests",
    {
      pkgName: Arbitrary.schema(
        Schema.Literals(["alpha", "beta", "sdk-runtime"])
      ),
      staleManifest: flagArb,
    },
    ({ pkgName, staleManifest }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-dist-dynamic-"));
      try {
        const baseSec = 1_700_000_000;
        const pkgDir = join(root, "packages", pkgName);
        mkdirSync(join(pkgDir, "src"), { recursive: true });
        mkdirSync(join(pkgDir, "dist"), { recursive: true });
        const pkgJson = join(pkgDir, "package.json");
        const srcFile = join(pkgDir, "src/index.ts");
        const distFile = join(pkgDir, "dist/index.mjs");
        writeFileSync(
          pkgJson,
          JSON.stringify({
            name: `@lionlang/${pkgName}`,
            scripts: { build: "tsdown" },
          })
        );
        writeFileSync(srcFile, "export const v = 1;\n");
        writeFileSync(distFile, "export const v = 1;\n");
        utimesSync(srcFile, baseSec, baseSec);
        utimesSync(distFile, baseSec + 10, baseSec + 10);
        const manifestSec = staleManifest ? baseSec + 20 : baseSec;
        utimesSync(pkgJson, manifestSec, manifestSec);

        const result = checkBuiltDistFreshness(root);
        expect(result.ok).toBe(!staleManifest);
        if (staleManifest) {
          expect(result.stale.join("\n")).toContain(`@lionlang/${pkgName}`);
          expect(result.stale.join("\n")).toContain("package.json");
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 16 } }
  );
});
