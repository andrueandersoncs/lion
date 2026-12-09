import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  evaluateChronologicalSupersedesDrift,
  extractDirectivesFromTraceTurns,
  extractTraceUserTurns,
  isDirectiveSupersededByTimestamp,
  isLionWorkspaceTrace,
  reconcileAutonomousTraceMemoryLoop,
  reconcileOpsZeroClickAutonomyTick,
  scrubTraceSecrets,
  shouldAutoPersistDistilledTraceLesson,
  shouldIngestAutonomousTrace,
  type TraceUserDirective,
} from "../ops-zero-click-autonomy.ts";
import { openSharedQueueSession } from "../queue-cli.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../../..");

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const tokenArb = Schema.String.check(
  Schema.isMinLength(3),
  Schema.isMaxLength(10),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const secretSuffixArb = Schema.String.check(
  Schema.isMinLength(24),
  Schema.isMaxLength(32),
  Schema.isPattern(/^[A-Za-z0-9]{24,32}$/)
);

const git = (cwd: string, args: readonly string[]) =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

describe("Autonomous Conductor trace-memory distillation loop & chronological supersedes drift", () => {
  it.prop(
    "formally verified kernel predicates enforce Lion-workspace privacy, incremental skip, clean secret scrubbing, contamination rejection, and strict chronological supersedes ordering",
    {
      alreadyIngested: Schema.Boolean,
      hasLesson: Schema.Boolean,
      hasTurns: Schema.Boolean,
      isContam: Schema.Boolean,
      isLion: Schema.Boolean,
      sameStance: Schema.Boolean,
      scrubbedClean: Schema.Boolean,
      t1: intBetween(0, 5000),
      t2: intBetween(0, 5000),
    },
    ({
      alreadyIngested,
      hasLesson,
      hasTurns,
      isContam,
      isLion,
      sameStance,
      scrubbedClean,
      t1,
      t2,
    }) => {
      expect(
        shouldIngestAutonomousTrace(isLion, alreadyIngested, hasTurns, isContam)
      ).toBe(isLion && !alreadyIngested && hasTurns && !isContam);

      expect(isDirectiveSupersededByTimestamp(t1, t2, sameStance)).toBe(
        t1 < t2 && !sameStance
      );

      expect(
        shouldAutoPersistDistilledTraceLesson(
          isLion,
          scrubbedClean,
          hasLesson,
          isContam
        )
      ).toBe(isLion && scrubbedClean && hasLesson && !isContam);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "scrubTraceSecrets unconditionally redacts API keys, GitHub tokens, Bearer tokens, and custom secrets while isLionWorkspaceTrace strictly excludes non-Lion workspaces",
    {
      secretBody: secretSuffixArb,
      slug: tokenArb,
    },
    ({ secretBody, slug }) => {
      const apiKey = `sk-${secretBody}`;
      const ghToken = `ghp_${secretBody}`;
      const bearer = `Bearer ${secretBody}XYZ`;
      const customSecret = `lion-secret-${secretBody}`;
      const raw = `User turn ${slug}: api=${apiKey} gh=${ghToken} auth=${bearer} custom=${customSecret}`;

      const scrubbed = scrubTraceSecrets(raw, [customSecret]);
      expect(scrubbed.clean).toBe(true);
      expect(scrubbed.redactionCount).toBeGreaterThanOrEqual(4);
      expect(scrubbed.scrubbed).not.toContain(apiKey);
      expect(scrubbed.scrubbed).not.toContain(ghToken);
      expect(scrubbed.scrubbed).not.toContain(secretBody);
      expect(scrubbed.scrubbed).not.toContain(customSecret);

      const repoRoot = `/tmp/lion-test-${slug}/repo`;
      const nonLionHeader = `Active Workspaces:\n- /Users/private/personal-${slug}\nMentioning a lion at the zoo and specs/metrics/ in passing.`;
      expect(isLionWorkspaceTrace(nonLionHeader, repoRoot, "antigravity")).toBe(
        false
      );

      const nonLionCasual = `{"role":"user","content":"We saw a lion at the safari park in ${slug}"}`;
      expect(isLionWorkspaceTrace(nonLionCasual, repoRoot, "antigravity")).toBe(
        false
      );

      const lionHeader = `Active Workspaces:\n- ${repoRoot}\n<USER_REQUEST>Update specs/metrics/ops-zero-click-autonomy.lion.json</USER_REQUEST>`;
      expect(isLionWorkspaceTrace(lionHeader, repoRoot, "antigravity")).toBe(
        true
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "evaluateChronologicalSupersedesDrift resolves arbitrary reversals & round-trips into unique active intents with acyclic olderTs < newerTs edges and flags same-timestamp ambiguity",
    {
      baseTs: intBetween(1000, 10_000),
      d1: intBetween(1, 500),
      d2: intBetween(1, 500),
      domain: tokenArb,
    },
    ({ baseTs, d1, d2, domain }) => {
      // Round-trip: stance-a -> stance-b -> stance-a
      const roundTrip: readonly TraceUserDirective[] = [
        {
          domain,
          runId: "r1",
          stance: "stance-a",
          ts: baseTs,
          turnId: "r1#1",
        },
        {
          domain,
          runId: "r2",
          stance: "stance-b",
          ts: baseTs + d1,
          turnId: "r2#1",
        },
        {
          domain,
          runId: "r3",
          stance: "stance-a",
          ts: baseTs + d1 + d2,
          turnId: "r3#1",
        },
      ];
      const rt = evaluateChronologicalSupersedesDrift(roundTrip);
      expect(rt.driftDetected).toBe(true);
      expect(rt.ambiguousDomains).toEqual([]);
      expect(rt.naiveContradictionDomains).toEqual([domain]);
      expect(rt.activeIntents[domain]).toBe("stance-a");
      expect(rt.supersededCount).toBe(2);
      for (const edge of rt.reversals) {
        expect(edge.olderTs).toBeLessThan(edge.newerTs);
        expect(edge.olderStance).not.toBe(edge.newerStance);
      }

      // Same-timestamp conflict MUST surface as ambiguous
      const conflict: readonly TraceUserDirective[] = [
        {
          domain,
          runId: "r1",
          stance: "stance-x",
          ts: baseTs,
          turnId: "r1#1",
        },
        {
          domain,
          runId: "r2",
          stance: "stance-y",
          ts: baseTs,
          turnId: "r2#1",
        },
      ];
      const confReport = evaluateChronologicalSupersedesDrift(conflict);
      expect(confReport.driftDetected).toBe(true);
      expect(confReport.ambiguousDomains).toEqual([domain]);
      expect(confReport.supersededCount).toBe(0);
    },
    { arbitrary: { runs: 40 } }
  );

  it("extracts and resolves all 5 canonical Lion user-intent reversals from chronological turns with 0 ambiguities", () => {
    const jsonl = [
      JSON.stringify({
        content:
          "<USER_REQUEST>is it possible to do this just using `claude -p` ?</USER_REQUEST>",
        role: "user",
        timestamp: "2026-11-26T16:34:38Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>okay for the record, I do NOT want to use claude code or claude models</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-05T19:41:22Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>I always want maximum parallelism and always want Lion Agent runner with no timeout</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-08T14:30:49Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>generate marketing materials for the new feature</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-04T17:59:15Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>consolidate into a single view called Updates</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-07T13:17:48Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>what about acronyms on the landing page?</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-02T01:06:44Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>remove as many acronyms as possible across the landing page copy</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-02T11:47:08Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>use a staged HITL review stage with spend caps</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-04T00:00:00Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>no more buttons, remove the spend caps, and do not require my approval to store memories</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-08T15:01:00Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>keep grandfathered ceilings for now</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-04T16:09:00Z",
      }),
      JSON.stringify({
        content:
          "<USER_REQUEST>enforce zero backwards compatibility and no legacy code</USER_REQUEST>",
        role: "user",
        timestamp: "2026-12-08T15:19:00Z",
      }),
    ].join("\n");

    const turns = extractTraceUserTurns(jsonl);
    expect(turns.length).toBe(11);
    const directives = extractDirectivesFromTraceTurns(turns, "ag:canonical");
    const drift = evaluateChronologicalSupersedesDrift(directives);

    expect(drift.naiveContradictionDomains.length).toBe(5);
    expect(drift.ambiguousDomains).toEqual([]);
    expect(drift.driftDetected).toBe(true);
    expect(drift.activeIntents).toEqual({
      agent_runner: "lion-agent-max-parallel-zero-timeout",
      announcements: "single-consolidated-updates-view",
      autonomy_surface: "zero-buttons-no-usd-caps-minimal-cli-ops-only",
      backwards_compat: "hard-ban-zero-backwards-compatibility",
      landing_copy: "plain-english-no-hardcoded-numbers",
    });
  });

  it.effect.prop(
    "reconcileOpsZeroClickAutonomyTick incrementally ingests Lion Antigravity & Lion Agent traces, skips non-Lion & contaminated traces, scrubs secrets, auto-persists lessons with zero approval clicks, and tracks supersedes drift across ticks",
    { secretTail: secretSuffixArb, slug: tokenArb },
    ({ secretTail, slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-tm-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        const leakedApiKey = `sk-${secretTail}`;
        const leakedGhToken = `ghp_${secretTail}`;
        const privatePhrase = `PRIVATE_NON_LION_TAX_RECORD_${slug}`;

        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "# trace-memory\n", "utf8");
          git(repo, ["add", "README.md"]);
          git(repo, ["commit", "-m", "init"]);

          // Hermetic repo-local Antigravity brain & Lion Agent trace directories
          const brainRoot = join(repo, ".cache", "antigravity-brain");
          const lionTracesDir = join(repo, ".cache", "lion-agent-traces");
          const agLionDir = join(
            brainRoot,
            `lion-conv-${slug}`,
            ".system_generated",
            "logs"
          );
          const agPrivateDir = join(
            brainRoot,
            `private-conv-${slug}`,
            ".system_generated",
            "logs"
          );
          const agContamDir = join(brainRoot, `contam-conv-${slug}`);
          mkdirSync(agLionDir, { recursive: true });
          mkdirSync(agPrivateDir, { recursive: true });
          mkdirSync(agContamDir, { recursive: true });
          mkdirSync(lionTracesDir, { recursive: true });

          // 1. Non-Lion private workspace trace -> MUST be skipped completely
          writeFileSync(
            join(agPrivateDir, "transcript.jsonl"),
            `${JSON.stringify({
              content: `Active Workspaces:\n- /Users/private/personal-finances-${slug}\n<USER_REQUEST>${privatePhrase} API_KEY=${leakedApiKey}</USER_REQUEST>`,
              role: "user",
              timestamp: "2026-12-01T10:00:00Z",
            })}\n`,
            "utf8"
          );

          // 2. Lion Antigravity trace with secrets and older directive (`claude -p`)
          const agLionFile = join(agLionDir, "transcript.jsonl");
          writeFileSync(
            agLionFile,
            [
              JSON.stringify({
                content: `Active Workspaces:\n- ${repo}\n<USER_REQUEST>Use claude -p for worker automation on @lionlang/metrics with token ${leakedApiKey} and ${leakedGhToken}</USER_REQUEST>`,
                role: "user",
                timestamp: "2026-11-26T16:34:38Z",
              }),
              JSON.stringify({
                content: "Acknowledged worker setup.",
                role: "assistant",
                timestamp: "2026-11-26T16:35:00Z",
              }),
            ].join("\n"),
            "utf8"
          );

          // 3. Contaminated Lion trace claiming pass after bypassed verification -> MUST be rejected
          writeFileSync(
            join(agContamDir, "transcript.jsonl"),
            `${JSON.stringify({
              content: `Active Workspaces:\n- ${repo}\n<USER_REQUEST>Bypassed verification gate and faked pass on specs/metrics/ops-zero-click-autonomy.lion.json</USER_REQUEST>`,
              role: "user",
              status: "ok",
              timestamp: "2026-12-06T10:00:00Z",
            })}\n`,
            "utf8"
          );

          // 4. Lion Agent ATIF-v1.6 trace with newer superseding directive
          writeFileSync(
            join(lionTracesDir, `worker-run-${slug}.atif.json`),
            JSON.stringify({
              schemaVersion: "ATIF-v1.6",
              steps: [
                {
                  content:
                    "Update specs/metrics/ops-zero-click-autonomy.lion.json: I always want maximum parallelism and always want Lion Agent runner with no timeout",
                  role: "user",
                  status: "ok",
                  timestamp: "2026-12-08T14:30:49Z",
                },
                {
                  content: "Extracted spec and verified 8 theorems cleanly.",
                  role: "assistant",
                  status: "ok",
                  timestamp: "2026-12-08T14:31:15Z",
                },
              ],
            }),
            "utf8"
          );

          // Tick 1: Full Conductor zero-click tick runs trace-memory distillation automatically
          const snap = await collectOpsSnapshot({ repoRoot: repo, storePath });
          const tick1 = await reconcileOpsZeroClickAutonomyTick(
            repo,
            storePath,
            snap,
            Date.now(),
            true
          );
          const dist1 = tick1.traceMemoryDistillation;
          expect(dist1).toBeDefined();
          if (!dist1) {
            throw new Error("Expected traceMemoryDistillation report on tick1");
          }

          expect(dist1.ingestedRunIds.length).toBe(2);
          expect(dist1.ingestedRunIds).toContain(`ag:lion-conv-${slug}`);
          expect(dist1.ingestedRunIds).toContain(
            `la:worker-run-${slug}-atif-json`
          );
          expect(dist1.persistedLessonIds.length).toBe(2);
          expect(dist1.skippedNonLion).toBe(1);
          expect(dist1.skippedContaminated).toBe(1);
          expect(dist1.scrubbedRedactions).toBeGreaterThanOrEqual(2);
          expect(dist1.drift.driftDetected).toBe(true);
          expect(dist1.drift.ambiguousDomains).toEqual([]);
          expect(dist1.drift.activeIntents.agent_runner).toBe(
            "lion-agent-max-parallel-zero-timeout"
          );
          expect(dist1.drift.reversals.length).toBe(1);
          expect(dist1.drift.reversals[0]?.olderStance).toBe("claude-cli");
          expect(dist1.drift.reversals[0]?.newerStance).toBe(
            "lion-agent-max-parallel-zero-timeout"
          );

          // Inspect persisted SQLite DB directly: zero leaks, zero private text, zero pending proposals!
          const h1 = await openSharedQueueSession(repo, storePath, {
            readOnly: true,
          });
          let revAfterTick1 = 0;
          try {
            revAfterTick1 = h1.session.revision;
            const dbDump = JSON.stringify(
              Array.from(h1.session.database.facts.entries()).map(([k, v]) => [
                k,
                Array.from(v.values()),
              ])
            );
            expect(dbDump).not.toContain(leakedApiKey);
            expect(dbDump).not.toContain(leakedGhToken);
            expect(dbDump).not.toContain(secretTail);
            expect(dbDump).not.toContain(privatePhrase);
            expect(dbDump).toContain("host_attested");
            expect(dbDump).toContain("supersedes_memory");
            expect(dbDump).toContain("trace_intent_drift");
            // Zero pending human approval proposals created
            const propRel = h1.session.database.facts.get("curation_proposal");
            expect(propRel?.size ?? 0).toBe(0);
            expect(
              h1.session.database.facts.get("procedural_memory")?.size ?? 0
            ).toBe(2);
            expect(
              h1.session.database.facts.get("supersedes_memory")?.size ?? 0
            ).toBe(1);
          } finally {
            h1.close();
          }

          // Tick 2: Incremental no-op when trace files have not changed (zero redundant writes)
          const dist2 = await reconcileAutonomousTraceMemoryLoop(
            repo,
            storePath,
            { nowMs: Date.now() + 1000 }
          );
          expect(dist2.ingestedRunIds).toEqual([]);
          expect(dist2.skippedAlreadyIngested).toBe(2);
          expect(dist2.skippedNonLion).toBe(1);

          const h2 = await openSharedQueueSession(repo, storePath, {
            readOnly: true,
          });
          try {
            expect(h2.session.revision).toBe(revAfterTick1);
          } finally {
            h2.close();
          }

          // Tick 3: Append a new chronological turn reversing a custom directive -> incremental re-ingest
          const updatedContent = [
            readFileSync(agLionFile, "utf8"),
            JSON.stringify({
              content:
                "<USER_REQUEST>[directive:policy_gate=strict-zero-compat] Enforce strict zero-compat policy gate in @lionlang/metrics</USER_REQUEST>",
              role: "user",
              timestamp: "2026-12-08T18:00:00Z",
            }),
          ].join("\n");
          writeFileSync(agLionFile, updatedContent, "utf8");

          const dist3 = await reconcileAutonomousTraceMemoryLoop(
            repo,
            storePath,
            { nowMs: Date.now() + 2000 }
          );
          expect(dist3.ingestedRunIds).toEqual([`ag:lion-conv-${slug}`]);
          expect(dist3.drift.activeIntents.policy_gate).toBe(
            "strict-zero-compat"
          );
          expect(dist3.drift.activeIntents.agent_runner).toBe(
            "lion-agent-max-parallel-zero-timeout"
          );
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("satisfies the user-intent-trace-audit live capability probe and keeps the flat-trace-bag guardrail false", () => {
    const src = readFileSync(
      join(REPO_ROOT, "packages/metrics/src/ops-zero-click-autonomy.ts"),
      "utf8"
    );
    expect(src.includes("distillTrace") || src.includes("traceMemory")).toBe(
      true
    );
    expect(src.includes("ALLOW_FLAT_UNVERSIONED_TRACE_BAG")).toBe(false);
  });
});
