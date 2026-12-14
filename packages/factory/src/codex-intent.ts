/** Local project adapter. Prepare in the current Codex session. Only the trusted
 * UserPromptSubmit hook should supply the user response. */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSanitizedGitEnv } from "./harness.ts";
import { readBrief, resolveBrief, saveBrief } from "./intent-brief.ts";
import { digest, requireCondition } from "./plan-world.ts";

function checkout(cwd: string, session: string | undefined) {
  requireCondition(session?.trim(), "Missing Codex session");
  const git = (...args: string[]) =>
    execFileSync("git", ["rev-parse", ...args], {
      cwd,
      env: buildSanitizedGitEnv(),
      encoding: "utf8",
    }).trim();
  const root = git("--show-toplevel");
  const head = git("HEAD");
  return {
    head,
    root,
    branch: git("--abbrev-ref", "HEAD"),
    binding: digest([root, session, head]),
    path: join(root, "factory/intent/intent-db.json"),
    pending: join(
      git("--absolute-git-dir"),
      `lion-intent-${digest(session)}.json`
    ),
  };
}
export async function prepareCodexBrief(
  raw: unknown,
  cwd = process.cwd(),
  session = process.env.CODEX_THREAD_ID
) {
  const { path, pending, binding } = checkout(cwd, session);
  const view = await resolveBrief(path, readBrief(raw), binding);
  rmSync(pending, { force: true });
  if (!view.selected) {
    writeFileSync(
      pending,
      JSON.stringify({
        brief: view.brief,
        startedAt: new Date().toISOString(),
      }),
      { flag: "wx", mode: 0o600 }
    );
  }
  return {
    ...view,
    replies: view.selected
      ? []
      : view.brief.options.map((_, i) => `intent ${view.id} ${i + 1}`),
  };
}

export async function submitCodexBrief(event: {
  hook_event_name: string;
  prompt?: string | undefined;
  cwd: string;
  session_id: string;
  turn_id: string;
}) {
  const match =
    event.hook_event_name === "UserPromptSubmit" &&
    /^intent ([a-f0-9]{64}) ([1-9]\d*)$/.exec(event.prompt ?? "");
  if (!match) {
    return;
  }
  const { session_id: sessionId, cwd, turn_id: turn } = event;
  requireCondition(turn.trim() && match[1], "Missing turn evidence");
  const { path, pending, binding, head, branch, root } = checkout(
    cwd,
    sessionId
  );
  const raw = readFileSync(pending, "utf8");
  const { brief, startedAt } = JSON.parse(raw);
  const after = await saveBrief(
    path,
    readBrief(brief),
    binding,
    { decision: "answer", id: match[1], option: Number(match[2]) },
    {
      session: {
        sessionId,
        sourceTool: "codex",
        cwd: root,
        sourcePath: `codex:${sessionId}`,
        startedAt,
        gitBranch: branch,
      },
      locator: `turn:${turn}@${head}`,
    },
    () =>
      checkout(cwd, sessionId).binding === binding &&
      readFileSync(pending, "utf8") === raw
  );
  rmSync(pending, { force: true });
  return after;
}
