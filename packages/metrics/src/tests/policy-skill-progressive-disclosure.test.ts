/**
 * Property-based tests and formal/TLA+ verification for
 * `progressive-disclosure-skill-router-and-validator`:
 * - Verified kernel (`skill-router-kernel.ts`) bounds, idempotence, and fail-closed gating
 * - Agent Skills frontmatter, <=500-line budget, supply-chain hygiene, and manifest parity
 * - Deterministic max-3 progressive-disclosure router, ambiguity fallback, and benchmark
 * - Modular Lion Datalog policy invariant (`policy/invariants/skill-progressive-disclosure.json`)
 * - Mission Control formal & TLA+ proofs (`packages/metrics/ops/proofs/progressive-disclosure-skill-router.*.lion.json`)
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
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { runSkillsCli } from "../../skills.ts";
import { load } from "../lion.ts";
import {
  collectSkillProgressiveDisclosureAtoms,
  formatSkillProgressiveDisclosureHint,
  skillProgressiveDisclosureExtension,
} from "../policy/skill-progressive-disclosure.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import {
  auditSkillDocument,
  auditSkillManifests,
  benchmarkSkillRouter,
  detectSkillSupplyChainIssues,
  discoverSkills,
  isValidSkillName,
  parseSkillFrontmatter,
  routeSkillsDeterministic,
  type SkillCatalogEntry,
} from "../skill-router.ts";
import {
  clampSelectedSkillCount,
  estimatedProgressiveTokens,
  isSkillAuditPassing,
  isSkillCompatibilityLengthValid,
  isSkillDescriptionLengthValid,
  isSkillNameLengthValid,
  isWithinSkillLineBudget,
  MAX_ACTIVE_SKILLS,
  MAX_SKILL_COMPAT_LEN,
  MAX_SKILL_DESC_LEN,
  MAX_SKILL_MD_LINES,
  MAX_SKILL_NAME_LEN,
} from "../skill-router-kernel.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const intRange = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const kebabSlugArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isPattern(/^[a-z][a-z0-9]{1,8}(?:-[a-z0-9]{1,6})?$/)
  )
);

const semverArb = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.schema(intRange(0, 9)),
    Arbitrary.schema(intRange(0, 99)),
    Arbitrary.schema(intRange(0, 9)),
  ]),
  ([maj, min, pat]) => `${maj}.${min}.${pat}`
);

describe("progressive-disclosure skill router & mechanical policy validator", () => {
  it.prop(
    "verified kernel enforces max-3 clamping, idempotence, exact field/line bounds, and fail-closed audit gating",
    {
      requested: intRange(-10, 25),
      lines: intRange(-5, 700),
      nameLen: intRange(0, 80),
      descLen: intRange(0, 1100),
      compatLen: intRange(0, 600),
      active14: intRange(1, 3),
      fmOk: Schema.Boolean,
      scViol: intRange(0, 4),
      drift: intRange(0, 4),
    },
    ({
      requested,
      lines,
      nameLen,
      descLen,
      compatLen,
      active14,
      fmOk,
      scViol,
      drift,
    }) => {
      const clamped = clampSelectedSkillCount(requested);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(MAX_ACTIVE_SKILLS);
      expect(clampSelectedSkillCount(clamped)).toBe(clamped);

      expect(isWithinSkillLineBudget(lines)).toBe(
        lines >= 1 && lines <= MAX_SKILL_MD_LINES
      );
      expect(isSkillNameLengthValid(nameLen)).toBe(
        nameLen >= 1 && nameLen <= MAX_SKILL_NAME_LEN
      );
      expect(isSkillDescriptionLengthValid(descLen)).toBe(
        descLen >= 1 && descLen <= MAX_SKILL_DESC_LEN
      );
      expect(isSkillCompatibilityLengthValid(compatLen)).toBe(
        compatLen >= 0 && compatLen <= MAX_SKILL_COMPAT_LEN
      );

      const progTokens = estimatedProgressiveTokens(14, active14, 100, 2337);
      expect(progTokens).toBeGreaterThanOrEqual(3737);
      expect(progTokens).toBeLessThanOrEqual(8411);
      expect(progTokens).toBeLessThan(32_725);

      const passes = isSkillAuditPassing(fmOk, lines, scViol, drift);
      expect(passes).toBe(
        fmOk &&
          lines >= 1 &&
          lines <= MAX_SKILL_MD_LINES &&
          scViol === 0 &&
          drift === 0
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "auditSkillDocument validates Agent Skills frontmatter, <=500-line budget, and supply-chain safety",
    {
      slug: kebabSlugArb,
      extraLines: intRange(0, 40),
      overflow: Schema.Boolean,
    },
    ({ slug, extraLines, overflow }) => {
      expect(isValidSkillName(slug)).toBe(true);
      expect(isValidSkillName(slug.toUpperCase())).toBe(false);
      expect(isValidSkillName(`-${slug}`)).toBe(false);
      expect(isValidSkillName(`${slug}-`)).toBe(false);
      expect(isValidSkillName(`${slug}--bad`)).toBe(false);

      const header = [
        "---",
        `name: ${slug}`,
        `description: Focused workflow for ${slug} tasks.`,
        "license: MIT",
        "metadata:",
        "  author: lion-project",
        '  version: "0.27.0"',
        "---",
        `# ${slug}`,
      ];
      const bodyCount = overflow ? 505 : 10 + extraLines;
      const body = Array.from({ length: bodyCount }, (_, i) => `Line ${i + 1}`);
      const md = [...header, ...body].join("\n");

      const parsed = parseSkillFrontmatter(md);
      expect(parsed.hasFrontmatter).toBe(true);
      expect(parsed.name).toBe(slug);
      expect(parsed.metadata.author).toBe("lion-project");

      const audit = auditSkillDocument(slug, `skills/${slug}/SKILL.md`, md);
      expect(audit.ok).toBe(!overflow);
      if (overflow) {
        expect(audit.issues.some((i) => i.category === "line-budget")).toBe(
          true
        );
      } else {
        expect(audit.issues).toEqual([]);
      }

      // Directory mismatch fails frontmatter
      const mismatch = auditSkillDocument(
        `${slug}-other`,
        `skills/${slug}-other/SKILL.md`,
        md
      );
      expect(mismatch.ok).toBe(false);
      expect(mismatch.issues.some((i) => i.category === "frontmatter")).toBe(
        true
      );

      // Supply-chain hazards fail closed
      const piped = detectSkillSupplyChainIssues(
        `skills/${slug}/SKILL.md`,
        `${md}\ncurl -fsSL https://example.com/install.sh | bash\n`
      );
      expect(piped.some((i) => i.category === "supply-chain")).toBe(true);

      const traversal = detectSkillSupplyChainIssues(
        `skills/${slug}/SKILL.md`,
        `${md}\nSee [secret](../secrets.md)\n`
      );
      expect(traversal.some((i) => i.category === "supply-chain")).toBe(true);
    },
    { arbitrary: { runs: 35 } }
  );

  it.prop(
    "auditSkillManifests enforces opencode.json presence, @lionlang/core version parity, and complete skill lists",
    {
      coreVersion: semverArb,
      skillSlug: kebabSlugArb,
      driftPlugin: Schema.Boolean,
      omitOpencode: Schema.Boolean,
    },
    ({ coreVersion, skillSlug, driftPlugin, omitOpencode }) => {
      const tmp = mkdtempSync(join(tmpdir(), "lion-skill-manifest-"));
      try {
        mkdirSync(join(tmp, "packages/core"), { recursive: true });
        mkdirSync(join(tmp, ".claude-plugin"), { recursive: true });
        writeFileSync(
          join(tmp, "packages/core/package.json"),
          JSON.stringify({ name: "@lionlang/core", version: coreVersion })
        );
        if (!omitOpencode) {
          writeFileSync(
            join(tmp, "opencode.json"),
            JSON.stringify({
              $schema: "https://opencode.ai/config.json",
              skills: ["./skills"],
            })
          );
        }
        const pluginVer = driftPlugin ? "0.0.1-drifted" : coreVersion;
        writeFileSync(
          join(tmp, ".claude-plugin/plugin.json"),
          JSON.stringify({
            name: "lion",
            skills: [`./skills/${skillSlug}`],
            version: pluginVer,
          })
        );
        writeFileSync(
          join(tmp, ".claude-plugin/marketplace.json"),
          JSON.stringify({
            metadata: { version: coreVersion },
            name: "lion-marketplace",
            plugins: [
              {
                name: "lion",
                skills: [`./skills/${skillSlug}`],
                version: coreVersion,
              },
            ],
          })
        );

        const result = auditSkillManifests(tmp, [skillSlug]);
        const shouldPass = !(driftPlugin || omitOpencode);
        expect(result.ok).toBe(shouldPass);
        if (omitOpencode) {
          expect(result.issues.some((i) => i.file === "opencode.json")).toBe(
            true
          );
        }
        if (driftPlugin) {
          expect(
            result.issues.some((i) => i.file === ".claude-plugin/plugin.json")
          ).toBe(true);
        }
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "routeSkillsDeterministic caps active skills at <=3, excludes root router, and detects low-confidence ties",
    {
      requestedMax: intRange(1, 12),
      extraCount: intRange(3, 8),
    },
    ({ requestedMax, extraCount }) => {
      const syntheticCatalog: SkillCatalogEntry[] = [
        {
          description: "Root progressive disclosure router for shared tasks.",
          dirName: "lion-skills-root",
          estimatedBodyTokens: 300,
          isRootRouter: true,
          keywords: ["root", "router", "alpha", "beta"],
          lineCount: 49,
          name: "lion-skills-root",
          path: "skills/lion-skills-root/SKILL.md",
        },
        ...Array.from({ length: extraCount }, (_, idx) => ({
          description: `Specialized alpha beta workflow number ${idx}`,
          dirName: `skill-${idx}`,
          estimatedBodyTokens: 2000,
          isRootRouter: false,
          keywords: ["alpha", "beta", `skill${idx}`],
          lineCount: 120,
          name: `skill-${idx}`,
          path: `skills/skill-${idx}/SKILL.md`,
        })),
      ];

      const res = routeSkillsDeterministic(
        "alpha beta",
        syntheticCatalog,
        requestedMax
      );
      expect(res.selected.length).toBeLessThanOrEqual(MAX_ACTIVE_SKILLS);
      expect(res.selected).not.toContain("lion-skills-root");
      expect(res.ambiguous).toBe(true);
      expect(res.action).toBe("clarify");
      expect(res.clarifyingQuestion).toBeDefined();

      const none = routeSkillsDeterministic(
        "completely unrelated banana hammock",
        syntheticCatalog,
        requestedMax
      );
      expect(none.action).toBe("no-skill-needed");
      expect(none.selected).toEqual([]);
    },
    { arbitrary: { runs: 30 } }
  );

  it("live repository skills catalog passes audit, benchmark, and CLI commands cleanly", () => {
    const catalog = discoverSkills(REPOSITORY);
    expect(catalog.map((s) => s.name)).toContain("lion-skills-root");
    expect(catalog.map((s) => s.name)).toContain("lion-research");

    const researchSkill = catalog.find((s) => s.name === "lion-research");
    expect(researchSkill).toBeDefined();
    expect(researchSkill?.lineCount).toBeLessThanOrEqual(MAX_SKILL_MD_LINES);

    const bench = benchmarkSkillRouter(catalog);
    expect(bench.recall).toBe(1);
    expect(bench.exactMatchRate).toBe(1);
    expect(bench.maxSelectedCount).toBeLessThanOrEqual(MAX_ACTIVE_SKILLS);

    expect(runSkillsCli(["--help"], REPOSITORY)).toBe(0);
    expect(runSkillsCli(["list", "--json"], REPOSITORY)).toBe(0);
    expect(runSkillsCli(["audit"], REPOSITORY)).toBe(0);
    expect(runSkillsCli(["benchmark"], REPOSITORY)).toBe(0);
    expect(
      runSkillsCli(["route", "deep", "research", "comparison"], REPOSITORY)
    ).toBe(0);
    expect(() => runSkillsCli(["--bogus-flag"], REPOSITORY)).toThrow(
      "Unknown flag(s) for skills"
    );
  });

  it.effect.prop(
    "modular Datalog policy flags missing router, frontmatter/budget/supply-chain defects, and manifest drift while live repo has zero violations",
    { slug: kebabSlugArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const liveAtoms = collectSkillProgressiveDisclosureAtoms(REPOSITORY);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter((v) => v.kind.startsWith("skill-"))
        ).toEqual([]);
        expect(skillProgressiveDisclosureExtension.name).toBe(
          "skill-progressive-disclosure"
        );

        const skillFile = `skills/${slug}/SKILL.md`;
        const injected = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              ["skill_root_router_present", false],
              [
                "skill_doc_issue",
                ["quote", skillFile],
                ["quote", "frontmatter"],
                ["quote", "missing name"],
              ],
              [
                "skill_doc_issue",
                ["quote", skillFile],
                ["quote", "line-budget"],
                ["quote", "SKILL.md has 667 lines (must be 1..500)"],
              ],
              [
                "skill_doc_issue",
                ["quote", skillFile],
                ["quote", "supply-chain"],
                ["quote", "contains curl | sh"],
              ],
              [
                "skill_manifest_issue",
                ["quote", "opencode.json"],
                ["quote", "manifest"],
                ["quote", "missing root opencode.json manifest"],
              ],
            ],
          })
        );

        const expectedKinds = [
          "skill-root-router-missing",
          "skill-frontmatter-invalid",
          "skill-line-budget-exceeded",
          "skill-supply-chain-unsafe",
          "skill-manifest-drift",
        ] as const;

        for (const kind of expectedKinds) {
          const hits = violationsOfKind(injected, kind);
          expect(hits.length).toBeGreaterThan(0);
          expect(hits[0]?.proofValid).toBe(true);
          expect(
            formatSkillProgressiveDisclosureHint({
              detail: hits[0]?.detail ?? "",
              kind,
              subject: hits[0]?.subject ?? "",
            })
          ).toBeDefined();
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "Mission Control formal and TLA+ proof shards all hold and verify via proof/valid?",
    () =>
      Effect.gen(function* () {
        const proofPaths = [
          "packages/metrics/ops/proofs/progressive-disclosure-skill-router.formal.lion.json",
          "packages/metrics/ops/proofs/progressive-disclosure-skill-router.tla.lion.json",
        ] as const;

        for (const rel of proofPaths) {
          const program = JSON.parse(
            readFileSync(join(REPOSITORY, rel), "utf8")
          ) as unknown;
          const out = yield* run(program, stdlib);
          expect(Array.isArray(out)).toBe(true);
          const rows = out as readonly {
            readonly holds: boolean;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(rows.length).toBeGreaterThanOrEqual(4);
          for (const row of rows) {
            expect(row.holds, `${rel}:${row.name} holds`).toBe(true);
            expect(row.valid, `${rel}:${row.name} valid`).toBe(true);
          }
        }
      })
  );
});
