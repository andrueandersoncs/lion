import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { extractIntentsFromJsonl, openIntentDatabase } from "../index.ts";

const REPO_INTENT_DB_PATH = resolve(
  import.meta.dirname,
  "../../../../factory/intent/intent-db.json"
);

const toolArb = Arbitrary.schema(
  Schema.Literals(["antigravity", "claude-code", "codex"])
);

const secretMarkerArb = Arbitrary.schema(
  Schema.Literals([
    "sk-live-secret999",
    "ghp_secretToken1234",
    "Bearer supersecret",
    "BEGIN PRIVATE KEY",
  ])
);

const topicArb = Arbitrary.schema(
  Schema.Literals([
    "proof-soundness",
    "factory-dogfooding",
    "gate-domination",
    "mutation-hygiene",
  ])
);

const makeTranscriptLine = (
  tool: "antigravity" | "claude-code" | "codex",
  text: string
): string => {
  switch (tool) {
    case "antigravity":
      return JSON.stringify({
        content: text,
        created_at: "2026-12-10T18:00:00Z",
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
      });
    case "claude-code":
      return JSON.stringify({
        cwd: "/Users/example/lion",
        gitBranch: "main",
        isSidechain: false,
        message: { content: text, role: "user" },
        timestamp: "2026-12-10T18:00:00Z",
        type: "user",
      });
    case "codex":
      return JSON.stringify({
        payload: { message: text, type: "user_message" },
        timestamp: "2026-12-10T18:00:00Z",
        type: "event_msg",
      });
    default:
      throw new Error(`Unhandled tool ${String(tool)}`);
  }
};

describe("Agent-session User Intent Fact Database and non-vacuous coverage proofs", () => {
  it.prop(
    "extractIntentsFromJsonl parses Antigravity/Claude/Codex formats, strips system reminders and home paths, and blocks all secret-bearing text",
    { secret: secretMarkerArb, tool: toolArb, topic: topicArb },
    ({ secret, tool, topic }) => {
      const cleanLine = makeTranscriptLine(
        tool,
        `<system-reminder>ignore me</system-reminder> Always enforce non-vacuous Lion proofs for ${topic} in /Users/alice/lion`
      );
      const secretLine = makeTranscriptLine(
        tool,
        `Never commit ${secret} in Lion factory specs for ${topic}`
      );
      const extracted = extractIntentsFromJsonl(
        tool,
        `sess-${tool}`,
        `${tool}.jsonl`,
        `${cleanLine}\n${secretLine}\n`
      );
      expect(extracted.candidates.length).toBe(1);
      const first = extracted.candidates[0];
      expect(first?.statement).not.toContain("<system-reminder>");
      expect(first?.statement).not.toContain("/Users/alice");
      expect(first?.statement).toContain("~/lion");
      expect(first?.statement).not.toContain(secret);
    },
    { arbitrary: { runs: 24 } }
  );

  it.effect.prop(
    "intent DB resolves newer superseding polarity conflicts, verifies all 5 non-vacuous proofs, and round-trips losslessly on disk",
    { topic: topicArb },
    ({ topic }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-intent-db-"));
        try {
          const handle = await openIntentDatabase();
          const session = {
            cwd: "lion",
            gitBranch: "main",
            sessionId: `sess-${topic}`,
            sourcePath: "session:test",
            sourceTool: "factory" as const,
            startedAt: "2026-12-10T18:00:00Z",
          };
          await handle.recordIntent(
            session,
            {
              component: "factory/factory.yaml",
              excerpt: `Always require strict Lion checks on ${topic}`,
              locator: "turn:1",
              polarity: "must",
              recordedAt: "2026-12-10T18:00:00Z",
              revision: 1,
              scope: "verification",
              sessionId: session.sessionId,
              sourceFile: "session:test",
              sourceKind: "user_explicit",
              statement: `Always require strict Lion checks on ${topic}`,
              tags: ["verification", topic],
              topic,
            },
            { mechanism: "ofs-proofs.json", ruleId: `rule-${topic}-v1` }
          );
          // Newer conflicting must_not supersedes older must -> zero unresolved conflict!
          await handle.recordIntent(
            session,
            {
              component: "factory/factory.yaml",
              excerpt: `Never allow weak checks on ${topic}`,
              locator: "turn:2",
              polarity: "must_not",
              recordedAt: "2026-12-10T18:05:00Z",
              revision: 2,
              scope: "verification",
              sessionId: session.sessionId,
              sourceFile: "session:test",
              sourceKind: "gate_answer",
              statement: `Never allow weak checks on ${topic}`,
              tags: ["verification", topic],
              topic,
            },
            { mechanism: "ofs-proofs.json", ruleId: `rule-${topic}-v2` }
          );

          const verified = await handle.verify();
          expect(verified.ok).toBe(true);
          expect(verified.conflicts).toEqual([]);
          expect(verified.uncovered).toEqual([]);
          expect(
            verified.obligations.every((o) => o.proved && !o.vacuous && o.valid)
          ).toBe(true);

          const snapPath = join(tmpDir, "intent-db.json");
          handle.saveToFile(snapPath);
          const reloaded = await openIntentDatabase(snapPath);
          const verifiedReloaded = await reloaded.verify();
          expect(verifiedReloaded.ok).toBe(true);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "backfilled repository factory/intent/intent-db.json passes all 5 non-vacuous formal proofs and explains active intents via why",
    {
      probeTopic: Arbitrary.schema(
        Schema.Literals([
          "open-factory-spec",
          "lion-first-dogfooding",
          "non-vacuous-proofs",
          "intent-catalog-provenance",
        ])
      ),
    },
    ({ probeTopic }) =>
      Effect.promise(async () => {
        const handle = await openIntentDatabase(REPO_INTENT_DB_PATH);
        const report = await handle.verify();
        expect(report.ok).toBe(true);
        expect(report.obligations.length).toBe(5);
        expect(
          report.obligations.every((o) => o.proved && !o.vacuous && o.valid)
        ).toBe(true);

        const rows = await handle.queryIntents([
          "active_intent",
          "?id",
          probeTopic,
          "?scope",
          "?pol",
          "?stmt",
          "?conf",
        ]);
        expect(rows.length).toBeGreaterThanOrEqual(1);
        const first = rows[0] as Record<string, unknown>;
        const proofTree = (await handle.explain([
          "active_intent",
          first.id,
          probeTopic,
          first.scope,
          first.pol,
          first.stmt,
          first.conf,
        ])) as Record<string, unknown>;
        expect("fact" in proofTree).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );
});
