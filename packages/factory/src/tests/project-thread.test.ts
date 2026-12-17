import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { Effect, Schema } from "effect";
import { loadFactoryDb, quoteFactExpr } from "../lion-runtime.ts";
import { projectTree } from "../project-studio.ts";
import { threadView } from "../project-thread.ts";

const id = "00000000-1111-7222-8333-444444444444";
const address = `thread://${id}?hostId=local`;
const source = (uri: string, detail = uri) =>
  Promise.resolve(
    loadFactoryDb([
      "begin",
      ["rel", "source", ["quote", ["any", "any", "any", "any", "any", "any"]]],
      ["rel", "project_kind", ["quote", ["any", "any"]]],
      ["rel", "project_link", ["quote", ["any", "any", "any", "any"]]],
      [
        "rel",
        "project_item",
        ["quote", ["any", "any", "any", "any", "any", "any"]],
      ],
      quoteFactExpr(["project_kind", "research", "Research"]),
      quoteFactExpr([
        "source",
        "chat",
        uri,
        "Sample <title>",
        "Codex",
        "primary",
        2026,
      ]),
      quoteFactExpr([
        "project_item",
        "research",
        "chat",
        "Sample <title>",
        "source",
        "Codex",
        detail,
      ]),
    ])
  );
const fixture = async (
  archive: boolean,
  run: (dir: string, file: string) => Promise<void>
) => {
  const dir = mkdtempSync(join(tmpdir(), "lion-thread-"));
  const folder = archive
    ? join(dir, "archived_sessions")
    : join(dir, "sessions", "2026", "12", "13");
  mkdirSync(folder, { recursive: true });
  try {
    await run(dir, join(folder, `rollout-2026-12-13T07-35-40-${id}.jsonl`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const message = (type: string, text: string, phase?: string, thread = id) => ({
  type: "event_msg",
  timestamp: "2026-12-13T10:30:00Z",
  payload: {
    type: "item_completed",
    thread_id: thread,
    turn_id: "a",
    item: {
      type,
      phase,
      content: [{ type: type === "UserMessage" ? "text" : "Text", text }],
    },
  },
});
const writeSession = (
  dir: string,
  file: string,
  events: unknown[],
  session = id
) => {
  writeFileSync(
    file,
    [{ type: "session_meta", payload: { id: session, cwd: dir } }, ...events]
      .map((v) => JSON.stringify(v))
      .join("\n")
  );
};
describe("Codex research sources", () => {
  it.effect.prop(
    "links the local source and renders only its public conversation, with escaped Markdown and a return link",
    { suffix: Schema.Int, archive: Schema.Boolean },
    ({ suffix, archive }) =>
      Effect.promise(() =>
        fixture(archive, async (dir, file) => {
          const db = await source(address);
          const selected = renderUiToHtml(
            await projectTree(db, new URLSearchParams({ kind: "research" }))
          );
          expect(selected).toContain(`href="/project/?thread=${id}"`);
          expect(selected).not.toContain("thread://");
          const inline = await source(
            address,
            `From (${address}) and https://example.org/a.`
          );
          const prose = renderUiToHtml(
            await projectTree(inline, new URLSearchParams({ kind: "research" }))
          );
          expect(prose).toContain(`href="/project/?thread=${id}"`);
          expect(prose).toContain('href="https://example.org/a"');
          const question = `Question ${suffix}`;
          writeSession(dir, file, [
            {
              type: "response_item",
              payload: {
                type: "message",
                role: "user",
                content: [{ type: "input_text", text: "private context" }],
              },
            },
            message(
              "UserMessage",
              `## Referenced chats with Codex:\nprivate metadata\n## My request:\n${question}`
            ),
            message(
              "UserMessage",
              `# Response annotations:\n<response-annotations>${JSON.stringify([{ text: `Selected ${suffix}`, annotation: `Correction ${suffix}`, source: { metadata: "private" } }])}</response-annotations>\n## My request:\nannotations`
            ),
            message("Reasoning", "private reasoning"),
            message("CommandExecution", "private output"),
            message("AgentMessage", "Working through this.", "commentary"),
            message("AgentMessage", "private phase", "internal"),
            message("UserMessage", "private other session", undefined, "other"),
            message(
              "AgentMessage",
              `## Answer ${suffix}\n\n**Done** [Risk-based checks](/Users/private/path) and \`code\`.\n\n| Item | Answer |\n| --- | --- |\n| A | B |\n\n- First\n- Second\n\n\`\`\`ts\n<example>\n\`\`\`\n\n<script>unsafe()</script>\n\n[site](https://example.org/paper) [bad](javascript:bad) ![tracking](https://example.org/image)\n\nBearer private-token`,
              "final_answer"
            ),
          ]);
          const { html, status } = await threadView(db, id, dir, dir);
          expect(status).toBe(200);
          expect(html).toContain("Sample &lt;title&gt;");
          expect(html).toContain("research%3Achat");
          expect(html).toContain(question);
          expect(html.indexOf(question)).toBeLessThan(
            html.indexOf(`Answer ${suffix}`)
          );
          for (const expected of [
            `Correction ${suffix}`,
            `Selected ${suffix}`,
            "<strong>Done</strong>",
            "Risk-based checks",
            "<code>code</code>",
            "<table>",
            "<ul>",
            "&lt;example&gt;",
            "<details",
            "Working through this.",
            'href="https://example.org/paper"',
          ]) {
            expect(html).toContain(expected);
          }
          for (const hidden of [
            "private",
            "<script",
            "<img",
            "javascript:",
            "response_item",
            "thread_id",
          ]) {
            expect(html).not.toContain(hidden);
          }
        })
      ),
    { arbitrary: { runs: 4 } }
  );
  it.effect.prop(
    "rejects unknown, foreign, mismatched and symlinked sessions even when a file exists",
    { suffix: Schema.Int },
    ({ suffix }) =>
      Effect.promise(() =>
        fixture(false, async (dir, file) => {
          const secret = `unrelated message ${suffix}`;
          const events = [message("UserMessage", secret)];
          const db = await source(address);
          writeSession(dir, file, events);
          for (const uri of [
            `thread://${id}?hostId=remote`,
            `${address}#suffix`,
            `https://example.org/${id}`,
          ]) {
            const other = await source(uri);
            const view = await threadView(other, id, dir, dir);
            expect(view.status).toBe(404);
            expect(view.html).not.toContain(secret);
          }
          for (const key of [`../${id}`, "", `${id}/test`]) {
            expect((await threadView(db, key, dir, dir)).status).toBe(404);
          }
          writeSession(dir, file, events, "wrong");
          expect((await threadView(db, id, dir, dir)).status).toBe(404);
          writeSession(join(dir, "other"), file, events);
          expect((await threadView(db, id, dir, dir)).status).toBe(404);
          rmSync(file);
          const missing = await threadView(db, id, dir, dir);
          expect(missing.status).toBe(404);
          expect(missing.html).toContain("research%3Achat");
          const outside = join(dir, "hidden");
          writeSession(dir, outside, events);
          symlinkSync(outside, file);
          expect((await threadView(db, id, dir, dir)).status).toBe(404);
        })
      ),
    { arbitrary: { runs: 2 } }
  );
});
